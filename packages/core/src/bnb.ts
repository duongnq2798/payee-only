// BNB Chain helpers over a viem PublicClient. Browser-safe.
// Settlement is read from contract storage with eth_call. The event history is detail, read block by block
// (SPEC section 5, rule 9). Nothing here asks for logs over a range of blocks: the public RPC refuses that.
import { decodeEventLog, parseAbi, parseAbiItem, toEventSelector, zeroAddress, type Address, type Hex, type PublicClient } from 'viem';
import { BNB_CHAIN_ID, MAX_HISTORY_HOPS, SANCTIONS_ORACLE } from './constants.js';
import { invoiceId as deriveInvoiceId } from './invoice.js';
import { refHash, type Terms } from './terms.js';
import { errorText, own, remoteText } from './errors.js';

/**
 * The slice of a viem PublicClient these helpers use; a PublicClient can be passed as it is, and a test can fake it.
 * getChainId is asked once by verifyReceipt: a reader of another chain is never read (the factory has the same address
 * on every chain that has the deterministic deployer).
 * getBlockReceipts (eth_getBlockReceipts) and getLogs are only used by the history reader, and getLogs only for one block.
 */
export type BnbReader = Pick<PublicClient, 'getChainId' | 'getTransactionReceipt' | 'getTransaction' | 'getBlock' | 'readContract' | 'getCode'> &
  Partial<Pick<PublicClient, 'getBlockReceipts' | 'getLogs'>>;

const transferEvent = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const TRANSFER_TOPIC = toEventSelector(transferEvent);

/** SPEC section 5, InvoiceFactory.Status. */
export const SETTLEMENT_STATUS = ['None', 'Partial', 'Paid', 'Overpaid'] as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUS)[number];

export const invoiceSettledEvent = parseAbiItem(
  'event InvoiceSettled(bytes32 indexed invoiceId, address indexed payee, address indexed token, uint256 amountDue, uint256 amountSwept, uint256 totalPaid, uint8 status, uint64 expiry, bytes32 refHash, address vault, uint64 previousSettledBlock)',
);
/** topic0 of InvoiceSettled. */
export const INVOICE_SETTLED_TOPIC: Hex = toEventSelector(invoiceSettledEvent);

/** The InvoiceFactory interface of SPEC section 5. A test compares it with contracts/abi/InvoiceFactory.json. */
export const invoiceFactoryAbi = parseAbi([
  'struct Terms { address token; address payee; uint256 amount; uint64 expiry; bytes32 refHash; }',
  'function vaultImplementation() view returns (address)',
  'function invoiceId(Terms t) view returns (bytes32)',
  'function vaultOf(Terms t) view returns (address)',
  'function settle(Terms t) returns (uint256 swept)',
  'function recover(Terms t, address asset) returns (uint256 amount)',
  'function invoices(bytes32 id) view returns (uint256 totalPaid, uint64 firstSettledBlock, uint64 lastSettledBlock, uint64 settlements)',
  'function statusOf(Terms t) view returns (uint8 status, uint256 totalPaid, uint256 pending)',
  'event InvoiceSettled(bytes32 indexed invoiceId, address indexed payee, address indexed token, uint256 amountDue, uint256 amountSwept, uint256 totalPaid, uint8 status, uint64 expiry, bytes32 refHash, address vault, uint64 previousSettledBlock)',
  'event AssetRecovered(bytes32 indexed invoiceId, address indexed payee, address indexed asset, uint256 amount, address vault)',
  'error InvalidTerms()',
  'error NothingToSettle()',
  'error NotRecoverable()',
]);

const same = (a: unknown, b: string): boolean => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
/** The text of an error of a BNB Chain node or of its transport: a remote value, shown through remoteText (SPEC section 7). */
const errText = (e: unknown): string => errorText(e);
/** An error written by this library: its message holds the library's own words only, and is shown whole. */
const problem = (message: string): Error => own(new Error(message));
const isUint = (v: unknown): v is bigint => typeof v === 'bigint' && v >= 0n;
const MAX_UINT256 = (1n << 256n) - 1n;
const MAX_UINT64 = (1n << 64n) - 1n;
const isUint256 = (v: unknown): v is bigint => isUint(v) && v <= MAX_UINT256;
const isUint64 = (v: unknown): v is bigint => isUint(v) && v <= MAX_UINT64;
const TX_HASH_RE = /^0x[0-9a-f]{64}$/;
/** A position inside a block (a log index or a transaction index) as viem reports it; null for anything else. */
const positionOf = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);
/** InvoiceFactory._status: the status that belongs to a running total. */
const statusIndexOf = (totalPaid: bigint, amountDue: bigint): number => (totalPaid === 0n ? 0 : totalPaid < amountDue ? 1 : totalPaid === amountDue ? 2 : 3);

/**
 * Null when the reader reports chain id 56 (BNB Chain mainnet); otherwise why its answers cannot be used (SPEC
 * section 7: every BNB Chain check is then "unavailable"). Never throws.
 */
export async function chainIdProblem(client: Pick<BnbReader, 'getChainId'>): Promise<string | null> {
  try {
    if (typeof client?.getChainId !== 'function') return 'the BNB Chain reader cannot report its chain id';
    const id: unknown = await client.getChainId();
    if (id === BNB_CHAIN_ID || id === BigInt(BNB_CHAIN_ID)) return null;
    const shown = typeof id === 'number' || typeof id === 'bigint' ? remoteText(id) : 'of an unexpected shape';
    return `the BNB Chain reader reports chain id ${shown}, not ${BNB_CHAIN_ID}`;
  } catch (e) {
    return `the chain id of the BNB Chain reader could not be read: ${errText(e)}`;
  }
}

/** The Terms struct as the contract takes it (the reference and the salt are replaced by their hash). */
export function toContractTerms(terms: Terms): { token: Address; payee: Address; amount: bigint; expiry: bigint; refHash: Hex } {
  return { token: terms.token, payee: terms.payee, amount: terms.amount, expiry: terms.expiry, refHash: refHash(terms) };
}

// ---- Transfers into the invoice address ----

export interface TransferFound {
  kind: 'erc20' | 'native';
  /** Sum of matching transfers to the invoice address within the transaction. */
  amount: bigint;
  blockNumber: bigint;
  /** Block timestamp, unix seconds. */
  blockTime: number;
  /**
   * Where in the block the value arrived, for the order rule of SPEC section 7 (row settlement).
   * ERC-20: the log index of the LAST Transfer log of the token that moves a value above zero to the invoice address.
   * Null when no such log exists, when one of them carries no usable log index, and for native transfers (a plain
   * transfer has no log; its place in the block is `transactionIndex`).
   */
  logIndex: number | null;
  /** The index of the transaction in its block, as the receipt states it; null when the receipt states none. */
  transactionIndex: number | null;
}

export type DestinationTx =
  /** The RPC does not know the transaction (yet). */
  | { state: 'not-found' }
  /** It is in a block above the last final one (`finalBlock`), which can still be replaced. Nothing more is read of it. */
  | { state: 'not-final'; blockNumber: bigint }
  | { state: 'reverted'; blockNumber: bigint }
  /** `amount` is what the transaction moved to the invoice address; it can be zero. */
  | ({ state: 'success' } & TransferFound);

/**
 * Looks inside one BNB Chain transaction for value arriving at the invoice address.
 * ERC-20: Transfer logs of `token` with `to == invoiceAddress`. Native (token == address(0)): the transaction's own
 * value when `to == invoiceAddress`; transfers made by contract calls (internal transfers) are not visible without
 * traces, so a zero amount for native does not prove that nothing arrived.
 * The receipt must be the receipt of the hash asked for, and the block must be the block that the receipt names (its number
 * and its hash are compared): an RPC that answers with the receipt of another transaction, or with another block, is an
 * RPC that failed. Throws when the RPC fails or answers with an unexpected shape.
 */
export async function readDestinationTx(client: BnbReader, args: { txHash: Hex; token: Address; invoiceAddress: Address; finalBlock?: bigint }): Promise<DestinationTx> {
  const { txHash, token, invoiceAddress, finalBlock } = args;
  let receipt: unknown;
  try {
    receipt = await client.getTransactionReceipt({ hash: txHash });
  } catch (e) {
    if (e instanceof Error && e.name === 'TransactionReceiptNotFoundError') return { state: 'not-found' };
    throw e;
  }
  if (receipt === null || receipt === undefined) return { state: 'not-found' };
  const r = receipt as { status?: unknown; blockNumber?: unknown; blockHash?: unknown; logs?: unknown; transactionHash?: unknown; transactionIndex?: unknown };
  if ((r.status !== 'success' && r.status !== 'reverted') || !isUint(r.blockNumber) || !Array.isArray(r.logs)) throw problem('unexpected receipt shape');
  if (!same(r.transactionHash, txHash)) throw problem('the receipt returned is not the receipt of the transaction asked for');
  if (finalBlock !== undefined && r.blockNumber > finalBlock) return { state: 'not-final', blockNumber: r.blockNumber };
  if (r.status === 'reverted') return { state: 'reverted', blockNumber: r.blockNumber };
  let amount = 0n;
  let kind: TransferFound['kind'];
  /** The highest log index among the transfers found; `positionKnown` turns false when one of them carries none. */
  let lastLog: number | null = null;
  let positionKnown = true;
  if (token === zeroAddress) {
    kind = 'native';
    const tx = (await client.getTransaction({ hash: txHash })) as { to?: unknown; value?: unknown; hash?: unknown } | null;
    if (!tx || !isUint(tx.value)) throw problem('unexpected transaction shape');
    if (tx.hash !== undefined && !same(tx.hash, txHash)) throw problem('the transaction returned is not the transaction asked for');
    if (same(tx.to, invoiceAddress)) amount = tx.value;
  } else {
    kind = 'erc20';
    for (const raw of r.logs as Array<{ address?: unknown; topics?: unknown; data?: unknown; logIndex?: unknown }>) {
      if (!raw || !same(raw.address, token) || !Array.isArray(raw.topics) || !same(raw.topics[0], TRANSFER_TOPIC)) continue;
      try {
        const ev = decodeEventLog({ abi: [transferEvent], topics: raw.topics as [Hex, ...Hex[]], data: raw.data as Hex, strict: true });
        if (same(ev.args.to, invoiceAddress)) {
          amount += ev.args.value;
          if (ev.args.value > 0n) {
            const at = positionOf(raw.logIndex);
            if (at === null) positionKnown = false;
            else if (lastLog === null || at > lastLog) lastLog = at;
          }
        }
      } catch {
        // Not a standard Transfer log: it cannot count as a transfer to the invoice address.
      }
    }
  }
  const block = (await client.getBlock({ blockNumber: r.blockNumber })) as { timestamp?: unknown; number?: unknown; hash?: unknown } | null;
  if (!block || !isUint(block.timestamp) || block.timestamp === 0n || block.timestamp > 0xffffffffffn) throw problem('unexpected block shape');
  // The time of this block decides "on time" and the two-hour rule: it must be the block asked for (SPEC section 7).
  const isBlockAskedFor = block.number === r.blockNumber || (positionOf(block.number) !== null && BigInt(block.number as number) === r.blockNumber);
  if (!isBlockAskedFor) throw problem('the block returned is not the block asked for');
  // Two servers can stand on two forks: the time of a block with the same number and another hash is not the time of this receipt.
  if (typeof block.hash !== 'string' || !same(r.blockHash, block.hash)) throw problem('the block returned has another hash than the block of the receipt');
  return {
    state: 'success', kind, amount, blockNumber: r.blockNumber, blockTime: Number(block.timestamp),
    logIndex: positionKnown ? lastLog : null, transactionIndex: positionOf(r.transactionIndex),
  };
}

/** readDestinationTx reduced to "a transfer was found": null when the transaction is unknown, failed, or moved nothing there. */
export async function findTransferToInvoice(client: BnbReader, args: { txHash: Hex; token: Address; invoiceAddress: Address }): Promise<TransferFound | null> {
  const d = await readDestinationTx(client, args);
  if (d.state !== 'success' || d.amount === 0n) return null;
  return { kind: d.kind, amount: d.amount, blockNumber: d.blockNumber, blockTime: d.blockTime, logIndex: d.logIndex, transactionIndex: d.transactionIndex };
}

// ---- Settlement record (contract storage) ----

export interface SettlementRecord {
  /** invoices(id): everything settle has moved to the payee so far. The verdict rests on this number only. */
  totalPaid: bigint;
  firstSettledBlock: bigint;
  lastSettledBlock: bigint;
  /** Number of settle calls that moved funds. */
  settlements: bigint;
  /** statusOf(terms).pending: the unswept balance at the invoice address; null when statusOf could not be used. */
  pending: bigint | null;
  /** Why `pending` is null, otherwise null. */
  pendingNote: string | null;
}

/**
 * Reads the record of an invoice from the pinned factory with eth_call: invoices(invoiceId), which reads storage only,
 * and statusOf(terms), which also asks the token for the unswept balance. Throws when invoices(id) cannot be read or is
 * not a plausible record (for example when the factory has no code, or a number is outside uint256 / uint64).
 * statusOf is checked against the record and against itself: another total, a number out of range, or a status that
 * does not fit the total (InvoiceFactory.Status) leaves `pending` null with the reason in `pendingNote`.
 */
export async function readSettlementRecord(client: BnbReader, args: { factory: Address; terms: Terms }): Promise<SettlementRecord> {
  const { factory, terms } = args;
  const id = deriveInvoiceId(terms, factory);
  const rec: unknown = await client.readContract({ address: factory, abi: invoiceFactoryAbi, functionName: 'invoices', args: [id] });
  if (!Array.isArray(rec) || rec.length !== 4 || !rec.every(isUint)) throw problem('invoices(id) answered with an unexpected shape');
  const [totalPaid, firstSettledBlock, lastSettledBlock, settlements] = rec as [bigint, bigint, bigint, bigint];
  if (!isUint256(totalPaid) || !isUint64(firstSettledBlock) || !isUint64(lastSettledBlock) || !isUint64(settlements)) {
    throw problem('invoices(id) answered with a number outside the range of its type (uint256, uint64)');
  }
  const empty = settlements === 0n;
  if (empty ? totalPaid !== 0n || firstSettledBlock !== 0n || lastSettledBlock !== 0n : totalPaid === 0n || firstSettledBlock === 0n || firstSettledBlock > lastSettledBlock) {
    throw problem('invoices(id) answered with a record that no settle can produce');
  }
  let pending: bigint | null = null;
  let pendingNote: string | null = null;
  try {
    const st: unknown = await client.readContract({ address: factory, abi: invoiceFactoryAbi, functionName: 'statusOf', args: [toContractTerms(terms)] });
    /** The status that belongs to the total statusOf itself reports; uint8 comes back as a number. */
    const fits = (status: unknown, total: bigint): boolean => status === statusIndexOf(total, terms.amount) || status === BigInt(statusIndexOf(total, terms.amount));
    if (!Array.isArray(st) || st.length !== 3 || !isUint(st[1]) || !isUint(st[2])) pendingNote = 'statusOf answered with an unexpected shape';
    else if (!isUint256(st[1]) || !isUint256(st[2])) pendingNote = 'statusOf answered with a number outside uint256';
    else if (st[1] !== totalPaid) pendingNote = 'statusOf and invoices(id) report different totals (the record changed between the two reads, or the RPC is inconsistent)';
    else if (!fits(st[0], st[1])) pendingNote = `statusOf reports status ${remoteText(st[0])}, which does not fit its total (${SETTLEMENT_STATUS[statusIndexOf(st[1], terms.amount)]} expected)`;
    else pending = st[2];
  } catch (e) {
    pendingNote = `statusOf failed: ${errText(e)}`;
  }
  return { totalPaid, firstSettledBlock, lastSettledBlock, settlements, pending, pendingNote };
}

// ---- Settlement history (events, block by block) ----

export interface Settlement {
  invoiceId: Hex;
  payee: Address;
  token: Address;
  amountDue: bigint;
  amountSwept: bigint;
  totalPaid: bigint;
  status: SettlementStatus;
  expiry: bigint;
  refHash: Hex;
  vault: Address;
  /** Block of the previous settle of this invoice, 0 for the first. */
  previousSettledBlock: bigint;
  blockNumber: bigint;
  txHash: Hex | null;
  /** The position of the log in its block; null when the log carries no usable log index. */
  logIndex: number | null;
  /** The index of the log's transaction in its block; null when the log does not state one. */
  transactionIndex: number | null;
}

export type HistoryStatus = 'complete' | 'partial' | 'unavailable';

export interface SettlementHistory {
  /**
   * complete: as many events as `settlements`, whose amountSwept sum to totalPaid, whose running totals add up, the
   * last of which carries the record's total, and exactly one of which is a first settle (previousSettledBlock 0).
   * partial: some events. unavailable: none.
   */
  status: HistoryStatus;
  /** Oldest first. Every event here passed the re-check (emitter, topic, invoice id, terms). */
  events: Settlement[];
  /** Why the history is not complete; null when it is. */
  reason: string | null;
  /** Number of blocks asked for. */
  blocksRead: number;
  /** Logs that carried this invoice id or came from the factory but failed a re-check. They are never used. */
  ignoredLogs: number;
}

export interface HistoryArgs {
  factory: Address;
  invoiceId: Hex;
  /**
   * The record of the invoice. With `firstSettledBlock` given, a walk that stops at the bound also reads that block
   * (SPEC section 5, rule 9); the status stays partial. The reason says that the first settlement was read only when
   * an event with previousSettledBlock 0 was found there.
   */
  record: Pick<SettlementRecord, 'totalPaid' | 'lastSettledBlock' | 'settlements'> & Partial<Pick<SettlementRecord, 'firstSettledBlock'>>;
  /** When given, an event whose fields differ from these is ignored. */
  expect?: { payee: Address; token: Address; amountDue: bigint; expiry: bigint; refHash: Hex; vault: Address };
  /** Default 25. */
  maxHops?: number;
}

interface RawLog {
  address?: unknown;
  topics?: unknown;
  data?: unknown;
  blockNumber?: unknown;
  transactionHash?: unknown;
  transactionIndex?: unknown;
  logIndex?: unknown;
  removed?: unknown;
}

/** Logs of one block: eth_getBlockReceipts first, then eth_getLogs for exactly that block. */
async function logsOfBlock(client: BnbReader, factory: Address, invoiceId: Hex, block: bigint): Promise<{ logs: RawLog[] } | { error: string }> {
  const errors: string[] = [];
  if (client.getBlockReceipts) {
    try {
      const receipts: unknown = await client.getBlockReceipts({ blockNumber: block });
      if (Array.isArray(receipts)) {
        const logs: RawLog[] = [];
        for (const rc of receipts as Array<{ blockNumber?: unknown; logs?: unknown } | null>) {
          if (!rc || !Array.isArray(rc.logs)) continue;
          if (rc.blockNumber !== undefined && rc.blockNumber !== block) continue;
          for (const l of rc.logs as RawLog[]) if (l) logs.push(l);
        }
        return { logs };
      }
      errors.push('eth_getBlockReceipts returned no block');
    } catch (e) {
      errors.push(`eth_getBlockReceipts: ${errText(e)}`);
    }
  }
  if (client.getLogs) {
    try {
      const logs: unknown = await client.getLogs({ address: factory, event: invoiceSettledEvent, args: { invoiceId }, fromBlock: block, toBlock: block });
      if (Array.isArray(logs)) return { logs: (logs as RawLog[]).filter((l) => !!l) };
      errors.push('eth_getLogs returned no list');
    } catch (e) {
      errors.push(`eth_getLogs: ${errText(e)}`);
    }
  }
  return { error: errors.length > 0 ? errors.join('; ') : 'the client can read neither block receipts nor logs' };
}

/**
 * Reads the InvoiceSettled events of one invoice by following the chain of blocks: the record's lastSettledBlock, then
 * the previousSettledBlock of each event, at most `maxHops` blocks. When the walk stops at that bound and the record
 * names its firstSettledBlock, that one block is read as well; the history is then still partial, and the reason claims
 * the first settlement only when an event with previousSettledBlock 0 was found in that block (otherwise it says that
 * the block named as first holds no first settlement). Every log is re-checked here (the emitter is the pinned factory, topic0 is InvoiceSettled, the invoice
 * id, the terms when given, and a status that fits the log's own total), whatever the RPC filtered.
 * It never throws and never decides whether an invoice is paid: that is the record's job.
 */
export async function readSettlementHistory(client: BnbReader, args: HistoryArgs): Promise<SettlementHistory> {
  const { factory, invoiceId, record, expect } = args;
  const maxHops = args.maxHops ?? MAX_HISTORY_HOPS;
  const events: Settlement[] = [];
  const seen = new Set<string>();
  let ignoredLogs = 0;
  let blocksRead = 0;
  let reason: string | null = null;
  let block = record.lastSettledBlock;

  /** The events of this invoice in one block that pass every re-check, in the order of their running totals. */
  const eventsOf = async (at: bigint): Promise<{ here: Settlement[] } | { error: string }> => {
    blocksRead++;
    const got = await logsOfBlock(client, factory, invoiceId, at);
    if ('error' in got) return got;
    const here: Settlement[] = [];
    for (const raw of got.logs) {
      const topics = Array.isArray(raw.topics) ? (raw.topics as unknown[]) : [];
      const isEvent = same(topics[0], INVOICE_SETTLED_TOPIC);
      const isId = same(topics[1], invoiceId);
      const fromFactory = same(raw.address, factory);
      if (!isEvent || !isId) continue; // another event, or another invoice
      if (!fromFactory || raw.removed === true || (raw.blockNumber !== undefined && raw.blockNumber !== at)) {
        ignoredLogs++;
        continue;
      }
      let l;
      try {
        l = decodeEventLog({ abi: [invoiceSettledEvent], topics: topics as [Hex, ...Hex[]], data: raw.data as Hex, strict: true });
      } catch {
        ignoredLogs++;
        continue;
      }
      const statusName = SETTLEMENT_STATUS[Number(l.args.status)];
      const a = l.args;
      const matches =
        statusName !== undefined &&
        // the status of an event is the status of its own running total
        a.status === statusIndexOf(a.totalPaid, a.amountDue) &&
        (!expect ||
          (same(a.payee, expect.payee) && same(a.token, expect.token) && a.amountDue === expect.amountDue && a.expiry === expect.expiry && same(a.refHash, expect.refHash) && same(a.vault, expect.vault)));
      if (!matches || a.previousSettledBlock > at) {
        ignoredLogs++;
        continue;
      }
      // A transaction hash that is not 0x + 64 lowercase hex is not passed on: a reader builds a link from it.
      const txHash = typeof raw.transactionHash === 'string' && TX_HASH_RE.test(raw.transactionHash) ? (raw.transactionHash as Hex) : null;
      const logIndex = positionOf(raw.logIndex);
      const key = `${at}:${txHash ?? '-'}:${logIndex ?? '-'}:${a.totalPaid}`;
      if (seen.has(key)) continue;
      seen.add(key);
      here.push({
        invoiceId: a.invoiceId, payee: a.payee, token: a.token, amountDue: a.amountDue, amountSwept: a.amountSwept, totalPaid: a.totalPaid,
        status: statusName as SettlementStatus, expiry: a.expiry, refHash: a.refHash, vault: a.vault, previousSettledBlock: a.previousSettledBlock,
        blockNumber: at, txHash, logIndex, transactionIndex: positionOf(raw.transactionIndex),
      });
    }
    // Within one block the running total gives the order.
    here.sort((x, y) => (x.totalPaid < y.totalPaid ? -1 : x.totalPaid > y.totalPaid ? 1 : (x.logIndex ?? 0) - (y.logIndex ?? 0)));
    return { here };
  };

  try {
    while (block > 0n) {
      if (blocksRead >= maxHops) {
        reason = `stopped after ${maxHops} blocks; older settlements were not read`;
        // SPEC section 5, rule 9: at the bound, the block of the first settlement is read too.
        const first = record.firstSettledBlock;
        if (typeof first === 'bigint' && first > 0n && first <= block) {
          const got = await eventsOf(first);
          if ('error' in got) reason += `; the block of the first settlement (${first}) could not be read: ${got.error}`;
          else if (got.here.length === 0) reason += `; the block named as first (${first}) holds no first settlement: no InvoiceSettled event of this invoice there passes the checks`;
          else {
            events.unshift(...got.here);
            // The first settlement is claimed only when it was found: an event with previousSettledBlock 0 in that block.
            reason += got.here.some((e) => e.previousSettledBlock === 0n)
              ? `; the block of the first settlement (${first}) was read as well`
              : `; the block named as first (${first}) holds no first settlement: no event of this invoice there has previousSettledBlock 0`;
          }
        }
        break;
      }
      const got = await eventsOf(block);
      if ('error' in got) {
        reason = `block ${block} could not be read: ${got.error}`;
        break;
      }
      const here = got.here;
      if (here.length === 0) {
        reason = `block ${block} holds no InvoiceSettled event of this invoice that passes the checks`;
        break;
      }
      events.unshift(...here);
      // The first settle in a block points at the earlier block; a second settle in the same block points at this block.
      const earlier = here.map((e) => e.previousSettledBlock).filter((p) => p < block);
      if (earlier.length === 0) {
        reason = `the chain of previous blocks breaks at block ${block}`;
        break;
      }
      block = earlier.reduce((m, p) => (p < m ? p : m));
    }
  } catch (e) {
    reason = `history read failed: ${errText(e)}`;
  }
  // Complete (SPEC section 5, rule 9): as many events as the record counts, sweeping what the record holds, whose
  // running totals add up (each total is the one before plus what was swept; a total that saturates stays at the
  // maximum), the last of which carries the record's total, and exactly one of which is a first settle.
  const swept = events.reduce((n, e) => n + e.amountSwept, 0n);
  let running = 0n;
  let totalsAddUp = true;
  for (const e of events) {
    const sum = running + e.amountSwept;
    if (e.totalPaid !== (sum > MAX_UINT256 ? MAX_UINT256 : sum)) totalsAddUp = false;
    running = e.totalPaid;
  }
  const firsts = events.filter((e) => e.previousSettledBlock === 0n).length;
  const walked = reason === null && block === 0n;
  const counted = BigInt(events.length) === record.settlements && (swept === record.totalPaid || (record.totalPaid === MAX_UINT256 && swept > MAX_UINT256));
  let complete = false;
  if (walked && !counted) reason = `found ${events.length} of ${record.settlements} events, sweeping ${swept} of ${record.totalPaid}`;
  else if (walked && !totalsAddUp) reason = 'the running totals of the events do not add up (a total is not the one before plus the amount swept)';
  else if (walked && running !== record.totalPaid) reason = `the last event carries the total ${running}, the record ${record.totalPaid}`;
  else if (walked && events.length > 0 && firsts !== 1) reason = `${firsts} events say they are the first settlement (previousSettledBlock 0); exactly one can be`;
  else if (walked) complete = true;
  return { status: complete ? 'complete' : events.length > 0 ? 'partial' : 'unavailable', events, reason: complete ? null : reason, blocksRead, ignoredLogs };
}

// ---- Other reads of the payer flow ----

export async function isSanctioned(client: Pick<BnbReader, 'readContract'>, address: Address): Promise<boolean> {
  return (await client.readContract({
    address: SANCTIONS_ORACLE,
    abi: [parseAbiItem('function isSanctioned(address addr) view returns (bool)')],
    functionName: 'isSanctioned',
    args: [address],
  })) as boolean;
}

export async function hasCode(client: BnbReader, address: Address): Promise<boolean> {
  const code = await client.getCode({ address });
  return code !== undefined && code !== '0x';
}
