// Review 4 harness. EVERYTHING HERE IS SIMULATED: synthetic transaction bytes, synthetic HTTP answers, a fake chain.
// No network: the fetch below answers three URL prefixes from memory and throws for anything else.
//
// It is written apart from the harness of the earlier rounds (test/review/harness.ts, test/fake-chain.ts) on purpose,
// and it goes through the code an application runs:
//   - the route record is served over a SIMULATED HTTP answer to the library's own RouteClient;
//   - the Zcash facts are served as SIMULATED ZecBlock and Blockchair answers to the library's own sources, so the
//     bytes are parsed and every cross-check of one answer runs;
//   - the BNB Chain side is a small model of what the InvoiceFactory records (storage record, one InvoiceSettled log
//     per settle, previousSettledBlock chain), encoded with viem from the event signature of SPEC section 5.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { encodeAbiParameters, encodeEventTopics, getAddress, parseAbiItem, type Address, type Hex } from 'viem';
import type { BnbReader } from '../../src/bnb.js';
import { invoiceAddress, invoiceId } from '../../src/invoice.js';
import { RouteClient } from '../../src/route.js';
import { refHash, type Terms } from '../../src/terms.js';
import { verifyReceipt, type VerifyResult, type VerifySources } from '../two-nodes.js';
import { FINAL_BLOCK, blockHashOf } from '../fake-chain.js';
import { scriptToAddress } from '../../src/zcash/address.js';
import { blockchairSource, zecblockSource, type ZcashSource } from '../../src/zcash/sources.js';
import { parseTx } from '../../src/zcash/tx.js';

// ---- pinned deployment and terms ----

const predicted = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../contracts/deployments/predicted.json', import.meta.url)), 'utf8')) as { factory: string; vaultImplementation: string };
export const FACTORY: Address = getAddress(predicted.factory);
export const VAULT_IMPL: Address = getAddress(predicted.vaultImplementation);
export const PIN = { factory: FACTORY, vaultImplementation: VAULT_IMPL } as const;
/** SPEC section 3. */
export const USDT: Address = getAddress('0x55d398326f99059fF775485246999027B3197955');
export const ASSET_USDT = 'nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near';
export const ASSET_ZEC = 'nep141:zec.omft.near';
export const PAYEE: Address = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
export const EXPIRY = 1_800_000_000;
export const TERMS: Terms = { chainId: 56, token: USDT, payee: PAYEE, amount: 25n * 10n ** 18n, expiry: BigInt(EXPIRY), reference: 'R4 SIMULATED invoice 0042', salt: `0x${'5a'.repeat(32)}` };
export const VAULT: Address = invoiceAddress(TERMS, PIN);
export const ID: Hex = invoiceId(TERMS, FACTORY);
export const RH: Hex = refHash(TERMS);

// ---- SIMULATED Zcash side ----

const p2pkh = (byte: string): string => `76a914${byte.repeat(20)}88ac`;
/** Three SIMULATED mainnet t1 addresses (hash160 of one repeated byte: no key exists for them). */
export const DEPOSIT = scriptToAddress(p2pkh('d1')) as string;
export const CHANGE_T = scriptToAddress(p2pkh('c2')) as string;
export const REFUND_T = scriptToAddress(p2pkh('e3')) as string;
export const scriptOf: Record<string, string> = { [DEPOSIT]: p2pkh('d1'), [CHANGE_T]: p2pkh('c2'), [REFUND_T]: p2pkh('e3') };
export const QUOTED = 1_650_000n;
export const DEST: Hex = `0x${'d7'.repeat(32)}`;

const le = (n: bigint, bytes: number): string => {
  let out = '';
  let x = n;
  for (let i = 0; i < bytes; i++) {
    out += (x & 0xffn).toString(16).padStart(2, '0');
    x >>= 8n;
  }
  return out;
};
const compact = (n: number): string => (n < 253 ? le(BigInt(n), 1) : `fd${le(BigInt(n), 2)}`);

export interface ZFacts {
  /** Null: not mined. */
  height: number | null;
  blockTime: number;
  transparentInputs: number;
  outputs: Array<{ address: string; value: bigint }>;
  /** Orchard actions in the SIMULATED shielded part. Default 2. */
  orchardActions?: number;
}

/** SIMULATED bytes of a version 5 transaction (ZIP 225 layout): header, transparent bundle, no Sapling, n Orchard actions. */
export function simV5Hex(f: ZFacts): string {
  let h = `05000080${'0a27a726'}${'f04dec4d'}00000000${le(3_702_900n, 4)}`;
  h += compact(f.transparentInputs);
  for (let i = 0; i < f.transparentInputs; i++) h += `${'ab'.repeat(32)}${le(BigInt(i), 4)}00ffffffff`;
  h += compact(f.outputs.length);
  for (const o of f.outputs) {
    const script = scriptOf[o.address] as string;
    h += `${le(o.value, 8)}${compact(script.length / 2)}${script}`;
  }
  const actions = f.orchardActions ?? 2;
  h += '0000'; // no Sapling spends, no Sapling outputs
  h += compact(actions);
  if (actions > 0) {
    h += '00'.repeat(actions * 820); // actions
    h += '00'.repeat(1 + 8 + 32); // flags, value balance, anchor
    h += `${compact(4)}${'00'.repeat(4)}`; // proof
    h += '00'.repeat(actions * 64 + 64); // signatures
  }
  return h;
}

/** SIMULATED ZecBlock answer in the shape of the recorded one (test/fixtures/spike05-cipherscan-tx-v5.json). */
export function zecblockBody(txid: string, f: ZFacts): Record<string, any> {
  const hex = simV5Hex(f);
  const mined = f.height !== null;
  return {
    data: {
      txid,
      hex,
      decoded: {
        in_active_chain: mined ? true : undefined,
        hex,
        height: mined ? f.height : null,
        confirmations: mined ? 12 : 0,
        vin: Array.from({ length: f.transparentInputs }, (_x, i) => ({ txid: 'ab'.repeat(32), vout: i })),
        vout: f.outputs.map((o, n) => ({ value: Number(o.value) / 1e8, valueZat: Number(o.value), n, scriptPubKey: { hex: scriptOf[o.address], type: 'pubkeyhash', addresses: [o.address] } })),
        txid,
        overwintered: true,
        version: 5,
        versiongroupid: '26a7270a',
        blockhash: mined ? `0000000000${'7b'.repeat(27)}` : null,
        blocktime: mined ? f.blockTime : null,
      },
    },
    meta: { network: 'mainnet', indexedHeight: 3_702_950 },
  };
}

/** SIMULATED Blockchair answer (dashboards/transaction). Its real shape for Zcash was not recorded: SPEC section 10. */
export function blockchairBody(txid: string, f: ZFacts): Record<string, any> {
  const mined = f.height !== null;
  return {
    data: {
      [txid]: {
        transaction: {
          hash: txid, version: 5, block_id: mined ? f.height : -1, time: new Date(f.blockTime * 1000).toISOString().slice(0, 19).replace('T', ' '),
          input_count: f.transparentInputs, output_count: f.outputs.length, is_coinbase: false,
        },
        inputs: Array.from({ length: f.transparentInputs }, (_x, i) => ({ transaction_hash: 'ab'.repeat(32), index: i, recipient: REFUND_T, value: 1 })),
        outputs: f.outputs.map((o, index) => ({ transaction_hash: txid, index, value: Number(o.value), recipient: o.address })),
      },
    },
    context: { code: 200, state: 3_702_950, results: 1 },
  };
}

// ---- SIMULATED route record ----

export function routeBody(over: { status?: string; origin?: unknown[]; dest?: unknown; quote?: Record<string, unknown>; request?: Record<string, unknown> } = {}): Record<string, any> {
  return {
    status: over.status ?? 'SUCCESS',
    updatedAt: '2027-01-14T10:00:00.000Z',
    swapDetails: {
      originChainTxHashes: over.origin ?? [{ hash: TXID, explorerUrl: '' }],
      destinationChainTxHashes: over.dest ?? [{ hash: DEST, explorerUrl: '' }],
      refundedAmount: '0',
    },
    quoteResponse: {
      timestamp: '2027-01-14T09:40:00.000Z',
      quoteRequest: {
        dry: false, swapType: 'EXACT_OUTPUT', depositMode: 'SIMPLE', slippageTolerance: 100, originAsset: ASSET_ZEC, depositType: 'ORIGIN_CHAIN',
        destinationAsset: ASSET_USDT, amount: TERMS.amount.toString(), refundTo: REFUND_T, refundType: 'ORIGIN_CHAIN', recipient: VAULT, recipientType: 'DESTINATION_CHAIN',
        deadline: '2027-01-14T11:40:00.000Z', appFees: [], confidentiality: 'public', ...over.request,
      },
      quote: { amountIn: QUOTED.toString(), amountInFormatted: '0.0165', minAmountIn: '1633500', amountOut: TERMS.amount.toString(), minAmountOut: TERMS.amount.toString(), depositAddress: DEPOSIT, deadline: '2027-01-17T09:40:00.000Z', ...over.quote },
    },
  };
}

// ---- SIMULATED BNB Chain ----

/** The events of SPEC section 5, written out here from the SPEC text (enum Status is uint8 on the wire). */
const settledEvent = parseAbiItem(
  'event InvoiceSettled(bytes32 indexed invoiceId, address indexed payee, address indexed token, uint256 amountDue, uint256 amountSwept, uint256 totalPaid, uint8 status, uint64 expiry, bytes32 refHash, address vault, uint64 previousSettledBlock)',
);
const transferEvent = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const BRIDGE: Address = getAddress('0x00000000000000000000000000000000000b71d9');

export interface SimTx {
  /** 'unknown': the RPC does not know the transaction. */
  status: 'success' | 'reverted' | 'unknown';
  block: bigint;
  /** Token transfers inside the transaction. */
  transfers: Array<{ token?: Address; to?: Address; value: bigint }>;
}
export interface SimSettle {
  block: bigint;
  /** What this settle swept to the payee. */
  swept: bigint;
}
export interface SimChain {
  chainId: unknown;
  txs: Record<string, SimTx>;
  /** Unix seconds of a block. */
  timeOf: (block: bigint) => number;
  /** The settles of THIS invoice the contract recorded, oldest first. */
  settles: SimSettle[];
  /** Unswept token balance at the invoice address (statusOf.pending). */
  pending: bigint;
  /** false: the RPC offers neither eth_getBlockReceipts nor eth_getLogs. */
  serveHistory: boolean;
  /** 'throw': invoices(id) cannot be read. */
  record: 'model' | 'throw';
  /** Every read, in order. */
  calls: string[];
}

export const B_TRANSFER = 60_000_100n;
export const B_SETTLE = 60_000_105n;
/** The SIMULATED BNB Chain block of the transfer is one hour before the expiry; later blocks are 3 s apart. */
export const T_TRANSFER = EXPIRY - 3600;
export const timeOfBlock = (block: bigint): number => T_TRANSFER + Number(block - B_TRANSFER) * 3;

export function simReader(c: SimChain, terms: Terms = TERMS): BnbReader {
  const vault = invoiceAddress(terms, PIN);
  const id = invoiceId(terms, FACTORY);
  const rh = refHash(terms);
  const statusIndex = (total: bigint): number => (total === 0n ? 0 : total < terms.amount ? 1 : total === terms.amount ? 2 : 3);
  const model = (): { total: bigint; first: bigint; last: bigint; logs: Map<bigint, unknown[]> } => {
    let total = 0n;
    let first = 0n;
    let last = 0n;
    const logs = new Map<bigint, unknown[]>();
    c.settles.forEach((s, n) => {
      total += s.swept;
      const topics = encodeEventTopics({ abi: [settledEvent], eventName: 'InvoiceSettled', args: { invoiceId: id, payee: terms.payee, token: terms.token } });
      const data = encodeAbiParameters(
        [{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint8' }, { type: 'uint64' }, { type: 'bytes32' }, { type: 'address' }, { type: 'uint64' }],
        [terms.amount, s.swept, total, statusIndex(total), terms.expiry, rh, vault, last],
      );
      const log = { address: FACTORY, topics, data, blockNumber: s.block, transactionHash: `0x${(0x5e77000 + n).toString(16).padStart(64, '0')}`, logIndex: 3 + n, removed: false };
      logs.set(s.block, [...(logs.get(s.block) ?? []), log]);
      if (first === 0n) first = s.block;
      last = s.block;
    });
    return { total, first, last, logs };
  };
  const reader: Record<string, unknown> = {
    getChainId: async () => {
      c.calls.push('eth_chainId');
      if (c.chainId === 'throw') throw new Error('SIMULATED rpc failure');
      return c.chainId;
    },
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
      c.calls.push(`receipt ${hash}`);
      const t = c.txs[hash.toLowerCase()];
      if (!t || t.status === 'unknown') throw Object.assign(new Error(`Transaction receipt with hash "${hash}" could not be found.`), { name: 'TransactionReceiptNotFoundError' });
      const logs = t.transfers.map((x, i) => ({
        address: x.token ?? terms.token,
        topics: encodeEventTopics({ abi: [transferEvent], eventName: 'Transfer', args: { from: BRIDGE, to: x.to ?? vault } }),
        data: encodeAbiParameters([{ type: 'uint256' }], [x.value]),
        blockNumber: t.block, transactionHash: hash, logIndex: i, removed: false,
      }));
      return { status: t.status, blockNumber: t.block, blockHash: blockHashOf(t.block), transactionHash: hash, logs };
    },
    getTransaction: async ({ hash }: { hash: Hex }) => ({ hash, to: terms.token, value: 0n }),
    getBlock: async ({ blockNumber, blockTag }: { blockNumber: bigint; blockTag?: string }) => {
      if (blockTag === 'finalized') return { number: FINAL_BLOCK };
      c.calls.push(`block ${blockNumber}`);
      return { number: blockNumber, hash: blockHashOf(blockNumber), timestamp: BigInt(c.timeOf(blockNumber)) };
    },
    readContract: async (a: { address: Address; functionName: string; args: readonly unknown[] }) => {
      c.calls.push(`eth_call ${a.functionName}`);
      if (a.address.toLowerCase() !== FACTORY.toLowerCase()) throw new Error('SIMULATED: no contract at this address');
      const m = model();
      if (a.functionName === 'invoices') {
        if (c.record === 'throw') throw new Error('SIMULATED rpc failure');
        // another invoice id has no record
        if (String(a.args[0]).toLowerCase() !== id.toLowerCase()) return [0n, 0n, 0n, 0n];
        return [m.total, m.first, m.last, BigInt(c.settles.length)];
      }
      if (a.functionName === 'statusOf') return [statusIndex(m.total), m.total, c.pending];
      throw new Error(`SIMULATED: unexpected call ${a.functionName}`);
    },
    getCode: async () => '0x60',
  };
  if (c.serveHistory) {
    reader.getBlockReceipts = async ({ blockNumber }: { blockNumber: bigint }) => {
      c.calls.push(`blockReceipts ${blockNumber}`);
      return (model().logs.get(blockNumber) ?? []).map((l) => ({ blockNumber, status: 'success', transactionHash: (l as { transactionHash: Hex }).transactionHash, logs: [l] }));
    };
  }
  return reader as unknown as BnbReader;
}

// ---- the SIMULATED world of one receipt ----

export interface World {
  terms: Terms;
  /** The id of the transaction of this world: it follows from what the transaction does (setZcash). */
  txid: string;
  /** What the route's status endpoint answers (HTTP status and JSON body). */
  route: { http: number; body: unknown };
  zecblock: { http: number; body: unknown };
  blockchair: { http: number; body: unknown };
  chain: SimChain;
  /** URLs asked, in order. */
  requests: string[];
}

export const honestFacts = (): ZFacts => ({ height: 3_702_800, blockTime: T_TRANSFER - 600, transparentInputs: 0, outputs: [{ address: DEPOSIT, value: QUOTED }, { address: CHANGE_T, value: 12_345n }] });

/** The id of the SIMULATED honest transaction, recomputed from its bytes as the library does it. */
export const TXID = parseTx(simV5Hex(honestFacts())).txid;

/** Sets what the transaction does, and with it its id, and that both SIMULATED Zcash services report it so. */
export function setZcash(w: World, f: ZFacts): void {
  w.txid = parseTx(simV5Hex(f)).txid;
  w.zecblock = { http: 200, body: zecblockBody(w.txid, f) };
  w.blockchair = { http: 200, body: blockchairBody(w.txid, f) };
}

/**
 * An honest payment, SIMULATED: the payer's shielded transaction pays the deposit address the quoted amount ten minutes
 * before the route delivers the full amount to the invoice address (one hour before the expiry); the invoice is settled
 * five blocks later in one settle; both Zcash services report the same; the route record matches the terms.
 */
export function honestWorld(): World {
  const w: World = {
    terms: TERMS,
    txid: TXID,
    route: { http: 200, body: routeBody() },
    zecblock: { http: 200, body: null },
    blockchair: { http: 200, body: null },
    chain: {
      chainId: 56,
      txs: { [DEST]: { status: 'success', block: B_TRANSFER, transfers: [{ value: TERMS.amount }] } },
      timeOf: timeOfBlock,
      settles: [{ block: B_SETTLE, swept: TERMS.amount }],
      pending: 0n,
      serveHistory: true,
      record: 'model',
      calls: [],
    },
    requests: [],
  };
  setZcash(w, honestFacts());
  return w;
}

/** SIMULATED fetch: answers the three public endpoints from the world and nothing else. */
export function simFetch(w: World): typeof fetch {
  return (async (input: unknown) => {
    const url = String(input);
    w.requests.push(url);
    const answer = (x: { http: number; body: unknown }): Response => new Response(JSON.stringify(x.body), { status: x.http, headers: { 'content-type': 'application/json' } });
    if (url.startsWith('https://1click.chaindefuser.com/v0/status?depositAddress=')) return answer({ ...w.route, body: JSON.parse(JSON.stringify(w.route.body ?? null).replaceAll(TXID, w.txid)) }); // the record names the transaction of this world
    if (url.startsWith('https://api.zecblock.com/v1/transactions/')) return answer(w.zecblock);
    if (url.startsWith('https://api.blockchair.com/zcash/dashboards/transaction/')) return answer(w.blockchair);
    throw new Error(`SIMULATED fetch: no answer for ${url}`);
  }) as unknown as typeof fetch;
}

export function sourcesOf(w: World, zcash?: ZcashSource[]): VerifySources & { bnb: BnbReader } {
  const f = simFetch(w);
  return { route: new RouteClient({ fetch: f }), zcash: zcash ?? [zecblockSource(f), blockchairSource(f)], bnb: simReader(w.chain, w.terms), factory: FACTORY, vaultImplementation: VAULT_IMPL };
}

export const verifyWorld = (w: World, zcash?: ZcashSource[]): Promise<VerifyResult> => verifyReceipt({ terms: w.terms, depositAddress: DEPOSIT, zcashTxid: w.txid }, sourcesOf(w, zcash));

export const line = (r: VerifyResult): string => `${r.verdict.code} [${r.checks.map((c) => `${c.id}:${c.status}`).join(' ')}] {${r.verdict.flags.join(',')}}${r.verdict.reason ? ` reason: ${r.verdict.reason}` : ''}`;
export const statusOf = (r: VerifyResult, id: string): string => (r.checks.find((c) => c.id === id) as { status: string }).status;
export const actualOf = (r: VerifyResult, id: string): string => (r.checks.find((c) => c.id === id) as { actual: string }).actual;
export const jsonFetch = (body: unknown, status = 200): typeof fetch => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
