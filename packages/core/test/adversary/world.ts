// EVERYTHING HERE IS SIMULATED. No network. A ledger says what really happened; honest services answer from it. The
// library runs on top as in an app: its own route client and Zcash sources over a fetch, viem over a JSON-RPC transport.
import { createPublicClient, custom, decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionResult, parseAbi, parseAbiItem, toHex, type Address, type Hex } from 'viem';
import { parseTx } from '../../src/zcash/tx.js';
import { CHANGE_T, DEPOSIT, EXPIRY, FACTORY, ID, QUOTED, RH, TERMS, USDT, VAULT, VAULT_IMPL, blockchairBody, routeBody, simV5Hex, zecblockBody, type ZFacts } from '../review4/sim.js';

export { DEPOSIT, EXPIRY, QUOTED, TERMS, VAULT };

/** The independent parties. A node is one operator; `net` is somebody on the line who can cut others off. */
export const ZCASH = ['zecblock', 'blockchair', 'zecrocks'] as const;
export const NODES = ['node1', 'node2', 'node3', 'node4'] as const;
export const SERVICES = ['route', ...ZCASH, ...NODES] as const;
export type Service = (typeof SERVICES)[number];

// ---- the ledger ----
export interface ZTx { txid: string; f: ZFacts }
export interface Delivery { to: Address; amount: bigint; block: bigint; time: number; log: number; index: number }
export interface Settle { block: bigint; time: number; swept: bigint; log: number; index: number }
export interface Ledger {
  /** In the order of the chain. */
  ztxs: ZTx[];
  /** What the route's own books say. Null: no record. */
  route: { status: string; origin: string[]; delivered: boolean; recipient: Address } | null;
  deliveries: Delivery[];
  settles: Settle[];
}
export const ztx = (f: ZFacts): ZTx => ({ txid: parseTx(simV5Hex(f)).txid, f });
export const D1: Hex = `0x${'d7'.repeat(32)}`;
/** The last final block of the chain and its head. What lies above the first one can still be replaced. */
export const FINAL = 60_100_000n;
export const HEAD = FINAL + 2n;
export const B0 = FINAL - 1_000n;
export const BS = B0 + 10n;
export const SOMEONE: Address = '0x00000000000000000000000000000000000000AA';

/** One shielded payment that did everything right, delivered at `time`. */
export function paid(time: number, zcashTime = time - 80): Ledger {
  const z = ztx({ height: 3_702_800, blockTime: zcashTime, transparentInputs: 0, outputs: [{ address: DEPOSIT, value: QUOTED }, { address: CHANGE_T, value: 12_345n }] });
  return {
    ztxs: [z],
    route: { status: 'SUCCESS', origin: [z.txid], delivered: true, recipient: VAULT },
    deliveries: [{ to: VAULT, amount: TERMS.amount, block: B0, time, log: 4, index: 2 }],
    settles: [{ block: BS, time: time + 5, swept: TERMS.amount, log: 9, index: 3 }],
  };
}

// ---- a BNB Chain node ----
const abi = parseAbi(['struct T { address token; address payee; uint256 amount; uint64 expiry; bytes32 refHash; }', 'function invoices(bytes32 id) view returns (uint256,uint64,uint64,uint64)', 'function statusOf(T t) view returns (uint8,uint256,uint256)']);
const settledEvent = parseAbiItem('event InvoiceSettled(bytes32 indexed invoiceId, address indexed payee, address indexed token, uint256 amountDue, uint256 amountSwept, uint256 totalPaid, uint8 status, uint64 expiry, bytes32 refHash, address vault, uint64 previousSettledBlock)');
const transferEvent = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const hashOf = (n: bigint | number, tag = 'b0'): Hex => `0x${tag.repeat(4)}${BigInt(n).toString(16).padStart(56, '0')}`;
const statusIndex = (total: bigint): number => (total === 0n ? 0 : total < TERMS.amount ? 1 : total === TERMS.amount ? 2 : 3);

const receipt = (hash: string, block: bigint, index: number, log: { address: string; topics: unknown; data: string; at: number }): object => ({
  transactionHash: hash, transactionIndex: toHex(index), blockHash: hashOf(block), blockNumber: toHex(block), from: SOMEONE, to: USDT, cumulativeGasUsed: '0x1', gasUsed: '0x1', contractAddress: null, status: '0x1', type: '0x0',
  logs: [{ address: log.address, topics: log.topics, data: log.data, blockNumber: toHex(block), blockHash: hashOf(block), transactionHash: hash, transactionIndex: toHex(index), logIndex: toHex(log.at), removed: false }],
});
const deliveryReceipt = (d: Delivery): object =>
  receipt(D1, d.block, d.index, { address: USDT, topics: encodeEventTopics({ abi: [transferEvent], eventName: 'Transfer', args: { from: SOMEONE, to: d.to } }), data: encodeAbiParameters([{ type: 'uint256' }], [d.amount]), at: d.log });
function settleReceipts(l: Ledger): Array<{ block: bigint; receipt: object }> {
  let total = 0n;
  let previous = 0n;
  return l.settles.map((s, i) => {
    total += s.swept;
    const topics = encodeEventTopics({ abi: [settledEvent], eventName: 'InvoiceSettled', args: { invoiceId: ID, payee: TERMS.payee, token: TERMS.token } });
    const data = encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint8' }, { type: 'uint64' }, { type: 'bytes32' }, { type: 'address' }, { type: 'uint64' }],
      [TERMS.amount, s.swept, total, statusIndex(total), TERMS.expiry, RH, VAULT, previous],
    );
    previous = s.block;
    return { block: s.block, receipt: receipt(hashOf(i, 'e0'), s.block, s.index, { address: FACTORY, topics, data, at: s.log }) };
  });
}
const timeOf = (l: Ledger, block: bigint): number => [...l.deliveries, ...l.settles].find((x) => x.block === block)?.time ?? EXPIRY - 7200 + Number(block - B0) / 2;
const blockOf = (tag: unknown): bigint => (tag === 'finalized' ? FINAL : typeof tag === 'string' && tag.startsWith('0x') ? BigInt(tag) : HEAD);
function nodeAnswer(l: Ledger, method: string, params: any[]): unknown {
  if (method === 'eth_chainId') return '0x38';
  if (method === 'eth_getTransactionReceipt') return String(params[0]).toLowerCase() === D1 && l.deliveries[0] ? deliveryReceipt(l.deliveries[0]) : null;
  if (method === 'eth_getBlockByNumber') {
    const b = blockOf(params[0]);
    return { number: toHex(b), hash: hashOf(b), parentHash: hashOf(b - 1n), timestamp: toHex(Math.floor(timeOf(l, b))), transactions: [], gasLimit: '0x1', gasUsed: '0x1', size: '0x1' };
  }
  if (method === 'eth_getBlockReceipts') {
    const b = blockOf(params[0]);
    return [...l.deliveries.filter((d) => d.block === b).map(deliveryReceipt), ...settleReceipts(l).filter((s) => s.block === b).map((s) => s.receipt)];
  }
  if (method === 'eth_getLogs') return settleReceipts(l).filter((s) => s.block === BigInt(params[0].fromBlock)).flatMap((s) => (s.receipt as { logs: object[] }).logs);
  if (method === 'eth_call') {
    const at = blockOf(params[1]);
    const settles = l.settles.filter((s) => s.block <= at);
    const total = settles.reduce((n, s) => n + s.swept, 0n);
    const { functionName } = decodeFunctionData({ abi, data: params[0].data });
    if (functionName === 'invoices') return encodeFunctionResult({ abi, functionName, result: [total, settles[0]?.block ?? 0n, settles.at(-1)?.block ?? 0n, BigInt(settles.length)] });
    const arrived = l.deliveries.filter((d) => d.to === VAULT && d.block <= at).reduce((n, d) => n + d.amount, 0n);
    return encodeFunctionResult({ abi, functionName: 'statusOf', result: [statusIndex(total), total, arrived > total ? arrived - total : 0n] });
  }
  throw new Error(`SIMULATED node: ${method}`);
}

// ---- the route and the Zcash services ----
export interface Answer { http: number; json?: unknown; bytes?: Uint8Array }
const paysTo = (t: ZTx, a: string): bigint => t.f.outputs.reduce((n, o) => (o.address === a ? n + o.value : n), 0n);
function routeAnswer(l: Ledger): Answer {
  if (l.route === null) return { http: 404, json: { message: 'not found' } };
  const { status, origin, delivered, recipient } = l.route;
  return { http: 200, json: routeBody({ status, origin: origin.map((hash) => ({ hash })), dest: delivered ? [{ hash: D1 }] : [], request: { recipient } }) };
}
function zecblockAnswer(l: Ledger, url: string): Answer {
  const [, kind, key] = /\/(transactions|addresses)\/([^/?]+)/.exec(url) as unknown as [string, string, string];
  if (kind === 'transactions') {
    const t = l.ztxs.find((x) => x.txid === key);
    return t ? { http: 200, json: zecblockBody(t.txid, t.f) } : { http: 404, json: {} };
  }
  const first = l.ztxs.find((t) => t.f.height !== null && paysTo(t, key) > 0n);
  return { http: 200, json: { data: { address: key, firstFunding: first ? { txid: first.txid } : null }, meta: { network: 'mainnet' } } };
}
function blockchairAnswer(l: Ledger, url: string): Answer {
  const [, kind, key] = /dashboards\/(transaction|address)\/([^/?]+)/.exec(url) as unknown as [string, string, string];
  if (kind === 'transaction') {
    const t = l.ztxs.find((x) => x.txid === key);
    return { http: 200, json: t ? blockchairBody(t.txid, t.f) : { data: {}, context: { code: 200 } } };
  }
  const rows = l.ztxs.filter((t) => paysTo(t, key) > 0n).reverse().map((t) => ({ hash: t.txid, block_id: t.f.height ?? -1, balance_change: Number(paysTo(t, key)) }));
  return { http: 200, json: { data: { [key]: { address: { transaction_count: rows.length }, transactions: rows } }, context: { code: 200 } } };
}
const varint = (n: number): number[] => (n < 128 ? [n] : [(n % 128) + 128, ...varint(Math.floor(n / 128))]);
const frame = (flag: number, b: ArrayLike<number>): Uint8Array => { const o = new Uint8Array(5 + b.length); o[0] = flag; new DataView(o.buffer).setUint32(1, b.length); o.set(b, 5); return o; };
const grpc = (messages: Uint8Array[], status = 0): Answer => ({ http: 200, bytes: Buffer.concat([...messages.map((m) => frame(0, m)), frame(0x80, new TextEncoder().encode(`grpc-status:${status}\r\n`))]) });
const rawMessage = (t: ZTx): Uint8Array => { const b = Buffer.from(simV5Hex(t.f), 'hex'); return Uint8Array.from([0x0a, ...varint(b.length), ...b, 0x10, ...varint(t.f.height ?? 0)]); };
function lightwalletdAnswer(l: Ledger, url: string, body: Uint8Array): Answer {
  const m = body.subarray(5);
  if (url.endsWith('GetTransaction')) {
    const id = Buffer.from(m.subarray(2)).reverse().toString('hex');
    const t = l.ztxs.find((x) => x.txid === id);
    return t ? grpc([rawMessage(t)]) : grpc([], 5);
  }
  if (url.endsWith('GetBlock')) {
    const height = [...m.subarray(1)].reduce((n, b, i) => n + (b & 127) * 128 ** i, 0);
    const t = l.ztxs.find((x) => x.f.height === height);
    return t ? grpc([Uint8Array.from([0x10, ...varint(height), 0x28, ...varint(t.f.blockTime)])]) : grpc([], 5);
  }
  const address = new TextDecoder().decode(m.subarray(2, 2 + (m[1] as number)));
  return grpc(l.ztxs.filter((t) => t.f.height !== null && paysTo(t, address) > 0n).map(rawMessage));
}

/** What an honest service answers from this ledger. */
export function honest(l: Ledger, who: Service, url: string, body: any): Answer {
  if (who === 'route') return routeAnswer(l);
  if (who === 'zecblock') return zecblockAnswer(l, url);
  if (who === 'blockchair') return blockchairAnswer(l, url);
  if (who === 'zecrocks') return lightwalletdAnswer(l, url, body);
  return { http: 200, json: nodeAnswer(l, body.method, body.params ?? []) };
}

// ---- the library on top of it ----
/** Decides what a service answers. Null: the connection fails. */
export type Answers = (who: Service, url: string, body: any) => Answer | null;
const HOSTS: Record<string, Service> = { '1click.chaindefuser.com': 'route', 'api.zecblock.com': 'zecblock', 'api.blockchair.com': 'blockchair', 'zcash-mainnet.chainsafe.dev': 'zecrocks' };
export const fetchOver = (answers: Answers): typeof fetch =>
  (async (url: string, init?: RequestInit) => {
    const who = HOSTS[new URL(url).hostname];
    if (who === undefined) throw new Error(`SIMULATED fetch: no answer for ${url}`);
    const a = answers(who, url, init?.body);
    if (a === null) throw new TypeError('fetch failed');
    if (a.bytes) return new Response(a.bytes as never, { status: a.http, headers: { 'content-type': 'application/grpc-web+proto' } });
    return new Response(JSON.stringify(a.json ?? null), { status: a.http, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
/** A client that asks these nodes in turn, the next one when one fails, as `fallback` of viem does. */
export const clientOver = (answers: Answers, nodes: readonly Service[]) =>
  createPublicClient({
    transport: custom({
      request: async ({ method, params }) => {
        for (const n of nodes) {
          const a = answers(n, '', { method, params });
          if (a !== null) return JSON.parse(JSON.stringify(a.json ?? null)) as unknown;
        }
        throw new Error('fetch failed');
      },
    }, { retryCount: 0 }),
  });
export const DEPLOYMENT = { factory: FACTORY, vaultImplementation: VAULT_IMPL };
