// SIMULATED BNB Chain for tests: a fake BnbReader over a small model of the factory's storage and logs. No network.
// It models what the real contract does (record in storage, one InvoiceSettled log per settle, previousSettledBlock
// chain) and lets a test break any part of it, including an RPC that lies.
import { encodeAbiParameters, encodeEventTopics, parseAbiItem, type Address, type Hex } from 'viem';
import { invoiceSettledEvent, type BnbReader } from '../src/bnb.js';

const transferEvent = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
/** The hash of a SIMULATED block: its number. */
export const blockHashOf = (block: bigint): Hex => `0x${block.toString(16).padStart(64, '0')}`;
/** The last final block of a SIMULATED chain that names none: above every block of these tests. */
export const FINAL_BLOCK = 900_000_000n;
const SOMEONE: Address = '0x1111111111111111111111111111111111111111';

export interface FakeTransferTx {
  status?: 'success' | 'reverted';
  block?: bigint;
  time?: number;
  /** ERC-20 Transfer logs of the transaction. Default: one transfer of the full amount to the invoice address. */
  logs?: Array<{ token?: Address; to?: Address; value?: bigint }>;
  /** The receipt read fails (RPC error). */
  throwReceipt?: boolean;
  /** The RPC does not know the transaction. */
  missing?: boolean;
  /** Native transfers: the transaction's own `to` and `value`. */
  nativeTo?: Address;
  nativeValue?: bigint;
  /**
   * Round 3 (R4-F8), positions inside the block. The Transfer logs carry the log indexes `firstLogIndex`,
   * `firstLogIndex + 1`, ... (default 0, 1, ...); null: the logs carry no log index at all.
   */
  firstLogIndex?: number | null;
  /** The transaction index the receipt states. Default 0; null: the receipt states none. */
  transactionIndex?: number | null;
}

export interface FakeLogFields {
  emitter: Address;
  invoiceId: Hex;
  payee: Address;
  token: Address;
  amountDue: bigint;
  amountSwept: bigint;
  totalPaid: bigint;
  status: number;
  expiry: bigint;
  refHash: Hex;
  vault: Address;
  previousSettledBlock: bigint;
  removed: boolean;
}

export interface FakeSettlement {
  /** Default: 5001 + index. Two settlements may share a block. */
  block?: bigint;
  /** Amount this settle moved. Default: the amount due. Ignored when `totalPaid` is given. */
  swept?: bigint;
  /** Running total after this settle. */
  totalPaid?: bigint;
  /** Overrides of the emitted log; null: the RPC returns no log for this settle. */
  log?: Partial<FakeLogFields> | null;
  /**
   * Round 3 (R4-F8): the log index of the InvoiceSettled log. Default 100 + index, so that by default a settle comes
   * after the Transfer logs of a destination transaction in the same block; null: the log carries no log index.
   */
  logIndex?: number | null;
  /** The transaction index the log states. Default 1 + index; null: the log states none. */
  transactionIndex?: number | null;
}

export interface FakeChainCalls {
  /** How often the chain id was asked. */
  chainId?: number;
  contract: string[];
  blockReceipts: bigint[];
  getLogs: Array<{ address: unknown; fromBlock: unknown; toBlock: unknown }>;
}

export interface FakeChainOptions {
  factory: Address;
  invoiceId: Hex;
  vault: Address;
  token: Address;
  payee: Address;
  amountDue: bigint;
  expiry: bigint;
  refHash: Hex;
  /** Block time used when a transaction gives none. */
  defaultTime: number;
  /** Per destination hash (lowercase, 0x-prefixed); falls back to `tx`. */
  txs?: Record<string, FakeTransferTx>;
  tx?: FakeTransferTx;
  throwBlock?: boolean;
  /** The settles the contract recorded, oldest first. Default: none. */
  settlements?: FakeSettlement[];
  /** invoices(id): 'throw' makes the eth_call fail; any other value is returned as it is instead of the model's record. */
  record?: unknown;
  /** statusOf(terms): 'throw' makes the eth_call fail; any other value is returned as it is. */
  statusOf?: unknown;
  /** The unswept balance statusOf reports. Default 0. */
  pending?: bigint;
  /** eth_getBlockReceipts: served, not offered by the client, failing, or answering null. Default 'ok'. */
  blockReceipts?: 'ok' | 'unsupported' | 'throw' | 'null';
  /** eth_getLogs (one block only): served with the filter applied, served WITHOUT applying the filter, not offered, or failing. Default 'ok'. */
  getLogs?: 'ok' | 'unfiltered' | 'unsupported' | 'throw';
  /** Blocks the RPC cannot serve at all: null receipts and a failing log query. */
  missingBlocks?: bigint[];
  /** Further raw logs to place in blocks (for example an InvoiceSettled log of another invoice or from another contract). */
  extraLogs?: Array<{ block: bigint } & Partial<FakeLogFields>>;
  /** The last final block (`blockTag: 'finalized'`). Default FINAL_BLOCK. */
  finalBlock?: bigint;
  /** Filled with every read, to assert which RPC methods were used. */
  calls?: FakeChainCalls;
  /** eth_chainId: default 56. 'throw' makes the call fail; any other value is returned as it is. */
  chainId?: unknown;
  /** The transactionHash the receipt of a destination transaction carries. Default: the hash asked for. */
  receiptHash?: Hex;
}

export const newCalls = (): FakeChainCalls => ({ contract: [], blockReceipts: [], getLogs: [] });

interface RawLog {
  address: Address;
  topics: Hex[];
  data: Hex;
  blockNumber: bigint;
  transactionHash: Hex;
  logIndex?: number;
  transactionIndex?: number;
  removed: boolean;
}

/** `n` numbers the transaction hash; the log index is 100 + n and the transaction index 1 + n unless `at` says otherwise. */
export function settledLog(f: FakeLogFields, block: bigint, n: number, at: { logIndex?: number | null; transactionIndex?: number | null } = {}): RawLog {
  const topics = encodeEventTopics({ abi: [invoiceSettledEvent], eventName: 'InvoiceSettled', args: { invoiceId: f.invoiceId, payee: f.payee, token: f.token } }) as Hex[];
  const data = encodeAbiParameters(
    [{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint8' }, { type: 'uint64' }, { type: 'bytes32' }, { type: 'address' }, { type: 'uint64' }],
    [f.amountDue, f.amountSwept, f.totalPaid, f.status, f.expiry, f.refHash, f.vault, f.previousSettledBlock],
  );
  const logIndex = at.logIndex === undefined ? 100 + n : at.logIndex;
  const transactionIndex = at.transactionIndex === undefined ? 1 + n : at.transactionIndex;
  return {
    address: f.emitter, topics, data, blockNumber: block, transactionHash: `0x${(0x2200 + n).toString(16).padStart(64, '0')}`,
    ...(logIndex === null ? {} : { logIndex }), ...(transactionIndex === null ? {} : { transactionIndex }), removed: f.removed,
  };
}

export function fakeChain(o: FakeChainOptions): BnbReader {
  const times = new Map<bigint, number>();
  const txOf = (hash: string): FakeTransferTx => o.txs?.[hash.toLowerCase()] ?? o.tx ?? {};

  // The model: the record and one log per settle.
  const logsByBlock = new Map<bigint, RawLog[]>();
  const put = (l: RawLog): void => void logsByBlock.set(l.blockNumber, [...(logsByBlock.get(l.blockNumber) ?? []), l]);
  let total = 0n;
  let first = 0n;
  let last = 0n;
  let n = 0;
  for (const s of o.settlements ?? []) {
    const block = s.block ?? 5001n + BigInt(n);
    const after = s.totalPaid ?? total + (s.swept ?? o.amountDue);
    const swept = after - total;
    const base: FakeLogFields = {
      emitter: o.factory, invoiceId: o.invoiceId, payee: o.payee, token: o.token, amountDue: o.amountDue, amountSwept: swept, totalPaid: after,
      status: after < o.amountDue ? 1 : after === o.amountDue ? 2 : 3, expiry: o.expiry, refHash: o.refHash, vault: o.vault, previousSettledBlock: last, removed: false,
    };
    if (s.log !== null) put(settledLog({ ...base, ...s.log }, block, n, { logIndex: s.logIndex, transactionIndex: s.transactionIndex }));
    total = after;
    if (first === 0n) first = block;
    last = block;
    n++;
  }
  for (const x of o.extraLogs ?? []) {
    const { block, ...over } = x;
    const base: FakeLogFields = {
      emitter: o.factory, invoiceId: o.invoiceId, payee: o.payee, token: o.token, amountDue: o.amountDue, amountSwept: 1n, totalPaid: 1n,
      status: 1, expiry: o.expiry, refHash: o.refHash, vault: o.vault, previousSettledBlock: 0n, removed: false,
    };
    put(settledLog({ ...base, ...over }, block, 900 + n++));
  }
  const missing = (b: bigint): boolean => (o.missingBlocks ?? []).includes(b);

  const reader: Record<string, unknown> = {
    getChainId: async () => {
      if (o.calls) o.calls.chainId = (o.calls.chainId ?? 0) + 1;
      if (o.chainId === 'throw') throw new Error('rpc down');
      return o.chainId !== undefined ? o.chainId : 56;
    },
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
      const t = txOf(hash);
      if (t.throwReceipt) throw new Error('rpc down');
      if (t.missing) throw Object.assign(new Error(`Transaction receipt with hash "${hash}" could not be found.`), { name: 'TransactionReceiptNotFoundError' });
      const block = t.block ?? 5000n;
      times.set(block, t.time ?? o.defaultTime);
      const firstLogIndex = t.firstLogIndex === undefined ? 0 : t.firstLogIndex;
      const logs = (t.logs ?? [{}]).map((l, i) => ({
        address: l.token ?? o.token,
        topics: encodeEventTopics({ abi: [transferEvent], eventName: 'Transfer', args: { from: SOMEONE, to: l.to ?? o.vault } }),
        data: encodeAbiParameters([{ type: 'uint256' }], [l.value ?? o.amountDue]),
        ...(firstLogIndex === null ? {} : { logIndex: firstLogIndex + i }),
      }));
      const transactionIndex = t.transactionIndex === undefined ? 0 : t.transactionIndex;
      return { status: t.status ?? 'success', blockNumber: block, blockHash: blockHashOf(block), logs, transactionHash: o.receiptHash ?? hash, ...(transactionIndex === null ? {} : { transactionIndex }) };
    },
    getTransaction: async ({ hash }: { hash: Hex }) => {
      const t = txOf(hash);
      return { to: t.nativeTo ?? o.vault, value: t.nativeValue ?? 0n, hash };
    },
    getBlock: async ({ blockNumber, blockTag }: { blockNumber: bigint; blockTag?: string }) => {
      if (blockTag === 'finalized') return { number: o.finalBlock ?? FINAL_BLOCK };
      if (o.throwBlock) throw new Error('rpc down');
      // round 3 (R4-F6): a block answer names its number; readDestinationTx compares it with the block asked for
      return { number: blockNumber, hash: blockHashOf(blockNumber), timestamp: BigInt(times.get(blockNumber) ?? o.defaultTime) };
    },
    readContract: async ({ functionName }: { functionName: string }) => {
      o.calls?.contract.push(functionName);
      if (functionName === 'invoices') {
        if (o.record === 'throw') throw new Error('execution reverted');
        return o.record !== undefined ? o.record : [total, first, last, BigInt(o.settlements?.length ?? 0)];
      }
      if (functionName === 'statusOf') {
        if (o.statusOf === 'throw') throw new Error('execution reverted');
        if (o.statusOf !== undefined) return o.statusOf;
        return [total === 0n ? 0 : total < o.amountDue ? 1 : total === o.amountDue ? 2 : 3, total, o.pending ?? 0n];
      }
      return false; // isSanctioned
    },
    getCode: async () => '0x',
  };
  const receiptsMode = o.blockReceipts ?? 'ok';
  if (receiptsMode !== 'unsupported') {
    reader.getBlockReceipts = async ({ blockNumber }: { blockNumber: bigint }) => {
      o.calls?.blockReceipts.push(blockNumber);
      if (receiptsMode === 'throw') throw new Error('the method eth_getBlockReceipts does not exist/is not available');
      if (receiptsMode === 'null' || missing(blockNumber)) return null;
      // One receipt per log, plus an unrelated transaction, as a real block has.
      const unrelated = { blockNumber, transactionHash: `0x${'99'.repeat(32)}`, status: 'success', logs: [{ address: o.token, topics: encodeEventTopics({ abi: [transferEvent], eventName: 'Transfer', args: { from: SOMEONE, to: SOMEONE } }), data: encodeAbiParameters([{ type: 'uint256' }], [1n]), blockNumber, logIndex: 0, removed: false }] };
      return [unrelated, ...(logsByBlock.get(blockNumber) ?? []).map((l) => ({ blockNumber, transactionHash: l.transactionHash, status: 'success', logs: [l] }))];
    };
  }
  const logsMode = o.getLogs ?? 'ok';
  if (logsMode !== 'unsupported') {
    reader.getLogs = async (args: { address?: Address; args?: { invoiceId?: Hex }; fromBlock?: bigint; toBlock?: bigint }) => {
      o.calls?.getLogs.push({ address: args.address, fromBlock: args.fromBlock, toBlock: args.toBlock });
      if (typeof args.fromBlock !== 'bigint' || args.fromBlock !== args.toBlock) throw new Error('FAKE CHAIN: eth_getLogs over a range of blocks is not allowed');
      if (logsMode === 'throw' || missing(args.fromBlock)) throw new Error('limit exceeded');
      const all = logsByBlock.get(args.fromBlock) ?? [];
      if (logsMode === 'unfiltered') return all;
      return all.filter((l) => l.address.toLowerCase() === args.address?.toLowerCase() && l.topics[1]?.toLowerCase() === args.args?.invoiceId?.toLowerCase());
    };
  }
  return reader as unknown as BnbReader;
}
