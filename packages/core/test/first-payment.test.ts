// Which transaction completed the quoted amount at the deposit address, also said by a source that lists transactions
// without their ids, and the one repeat of a question that failed. The ChainSafe answers are recorded: the payment of the real sale of 2026-12-26
// (public data, test/fixtures/first-payment-chainsafe.json). What is changed in them is SIMULATED. No network.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lightwalletdSource, type LightwalletdClient, type LightwalletdRawTx, type LightwalletdStream } from '../src/node/index.js';
import { LISTED_MAX, coveringPayment, type PaymentTo } from '../src/zcash/first.js';
import { parseTransparentPrefix, parseTx } from '../src/zcash/tx.js';
import { blockchairSource, chainsafeLightwalletdSource, zecblockSource, type ZcashSource } from '../src/zcash/sources.js';
import { DEPOSIT, TXID } from './helpers.js';
import { QUOTED, routeRec, run, sources, zinfo } from './review/harness.js';

const read = (name: string): never => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as never;
interface Answer { requestBase64: string; bodyBase64: string }
const real = read('first-payment-chainsafe.json') as { address: string; txid: string; height: number; transaction: Answer; list: Answer };
const others = read('zcash-tx.json') as Array<{ label: string; txid: string; height: number; version: number; rawHex: string }>;
const b64 = (s: string): Buffer => Buffer.from(s, 'base64');

const varint = (n: number): number[] => (n < 128 ? [n] : [(n % 128) + 128, ...varint(Math.floor(n / 128))]);
const frame = (flag: number, p: Buffer): Buffer => { const h = Buffer.alloc(5); h[0] = flag; h.writeUInt32BE(p.length, 1); return Buffer.concat([h, p]); };
const OK = frame(0x80, Buffer.from('grpc-status: 0\r\n'));
const message = (rawHex: string, height: number): Buffer => frame(0, Buffer.concat([Buffer.from([0x0a, ...varint(rawHex.length / 2)]), Buffer.from(rawHex, 'hex'), Buffer.from([0x10, ...varint(height)])]));
/** The bytes of the real payment, out of the recorded answer. */
const REAL = (() => {
  const body = b64(real.transaction.bodyBase64);
  const m = body.subarray(5, 5 + body.readUInt32BE(1));
  const [len, at] = [(m[1] as number) - 128 + (m[2] as number) * 128, 3];
  return m.subarray(at, at + len).toString('hex');
})();
const FOREIGN = others.find((t) => t.version === 5) as (typeof others)[number];

interface Call { method: string; body: Buffer }
const proxy = (list: Buffer | (() => Response), calls: Call[] = [], transaction: Buffer = b64(real.transaction.bodyBase64)): ZcashSource =>
  chainsafeLightwalletdSource((async (url: string, init: RequestInit) => {
    const method = url.split('/').at(-1) as string;
    calls.push({ method, body: Buffer.from(init.body as Uint8Array) });
    if (method === 'GetTaddressTxids' && typeof list === 'function') return list();
    return new Response((method === 'GetTransaction' ? transaction : list) as never, { headers: { 'content-type': 'application/grpc-web+proto' } });
  }) as unknown as typeof fetch);
const listOf = (...txs: Array<[string, number]>): Buffer => Buffer.concat([...txs.map(([hex, h]) => message(hex, h)), OK]);
const node = (txs: LightwalletdRawTx[] | Error, seen: unknown[] = [], tx: LightwalletdRawTx | null = { data: Buffer.from(REAL, 'hex'), height: String(real.height) }): ZcashSource => {
  const client: LightwalletdClient = {
    GetTransaction: (_req, _o, cb) => (tx === null ? cb({ code: 5, message: 'not found' } as never, undefined as never) : cb(null, tx)),
    GetBlock: () => { throw new Error('not asked here'); },
    GetTaddressTxids(req) {
      seen.push(req);
      const on: Record<string, (x?: never) => void> = {};
      let cancelled = false;
      queueMicrotask(() => {
        if (txs instanceof Error) return on['error']?.(txs as never);
        for (const t of txs) if (!cancelled) on['data']?.(t as never);
        if (cancelled) on['error']?.(new Error('1 CANCELLED') as never);
        else on['end']?.();
      });
      return { on: (e: string, f: never) => { on[e] = f; }, cancel: () => { cancelled = true; seen.push('cancelled'); } } as unknown as LightwalletdStream;
    },
    close() {},
  };
  return lightwalletdSource({ client });
};
const entry = (hex: string, height: number | string): LightwalletdRawTx => ({ data: Buffer.from(hex, 'hex'), height: String(height) });
const H = real.height;

describe('verifyReceipt counts such a source like any other', () => {
  const src = (name: string, first?: Partial<ZcashSource>): ZcashSource => ({ name, getTx: async () => zinfo(), ...first });
  const named = (id: string | null | Error): Partial<ZcashSource> => ({ coveringPaymentTo: async (address, amountZat) => { expect([address, amountZat]).toEqual([DEPOSIT, QUOTED]); if (id instanceof Error) throw id; return id as string; } });
  const check = (...zcash: ZcashSource[]) => run(sources({ route: routeRec({ origin: [], depositedAmount: QUOTED.toString() }), zcash }));
  const busy = new Error('HTTP 430');
  it('one source blocked, as on 2026-12-26: the third one confirms, and the verdict is the full one', async () => {
    const r = await check(src('zecblock', named(TXID)), { ...src('blockchair', named(busy)), getTx: async () => { throw busy; } }, src('proxy', named(TXID)));
    expect([r.verdict.code, r.verdict.flags]).toEqual(['PAID_ON_TIME_SHIELDED', []]);
    expect(r.checks.find((c) => c.id === 'route')!.actual).toMatch(/\(proxy and zecblock\); the quote/);
  });
  it('when it names another one, that is a contradiction', async () => {
    const r = await check(src('zecblock', named(TXID)), src('blockchair', named(TXID)), src('proxy', named('5e'.repeat(32))));
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(r.checks.find((c) => c.id === 'route')!.actual).toContain('proxy names another transaction as the one that completed');
  });
  it('null, a failure or nonsense is no confirmation, and the text says why nobody else confirmed', async () => {
    for (const [is, why] of [[null, 'names no transaction'], [new Error('HTTP 503'), 'HTTP 503'], ['yes' as never, 'names no transaction']] as Array<[string | null | Error, string]>) {
      const r = await check(src('zecblock', named(TXID)), src('proxy', named(is)));
      expect(r.verdict.code).toBe('PAID_ON_TIME_SHIELDED_ONE_SOURCE');
      const b = r.checks.find((c) => c.id === 'zcash-b')!;
      expect([b.status, b.actual]).toEqual(['unavailable', expect.stringMatching(new RegExp(`is said by zecblock alone \\(proxy: ${why}\\)$`))]);
    }
  });
});

it('every host of one operator is one source', () => {
  const operator = (host: string): string | undefined => lightwalletdSource({ host }).operator;
  for (const host of ['zec.rocks:443', 'ZEC.ROCKS:443', 'na.zec.rocks:443', 'zcash-mainnet.chainsafe.dev:443']) expect(operator(host), host).toBe(chainsafeLightwalletdSource().operator);
  for (const host of ['lwd.example:443', 'notzec.rocks:443', 'zec.rocks.example:443']) expect(operator(host)).toBe(host);
});

describe('a question that failed is put once more', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const GOOD = (): Response => new Response(JSON.stringify({ data: { address: DEPOSIT, firstFunding: { txid: TXID } }, meta: { network: 'mainnet' } }));
  const status = (n: number) => (): Response => new Response('{}', { status: n });
  const fails = (name: string) => (): Response => { throw Object.assign(new Error('no'), { name }); };
  const play = async (steps: Array<() => Response>, make = zecblockSource): Promise<{ asked: number; answer: unknown }> => {
    let asked = 0;
    const s = make((async () => (steps[asked++] as () => Response)()) as unknown as typeof fetch);
    s.getTx = async () => zinfo(); // what the payment pays is another question
    const answer = s.coveringPaymentTo!(DEPOSIT, 1n).catch((e: Error) => e.message);
    await vi.runAllTimersAsync();
    return { answer: await answer, asked };
  };
  it.each([['a connection that failed', fails('TypeError')], ['500', status(500)], ['502', status(502)], ['503', status(503)], ['504', status(504)]])('%s', async (_, first) => {
    expect(await play([first, GOOD])).toEqual({ answer: TXID, asked: 2 });
    expect((await play([first, first, GOOD])).asked).toBe(2);
  });
  it('never after "too many questions", a refusal or a time limit', async () => {
    for (const n of [429, 430, 403, 400]) expect(await play([status(n), GOOD], blockchairSource)).toEqual({ answer: `blockchair: HTTP ${n}`, asked: 1 });
    for (const name of ['TimeoutError', 'AbortError']) expect((await play([fails(name), GOOD])).asked).toBe(1);
  });
  it('never after a failure that took long: Node reports its own time limit as a plain error of the connection', async () => {
    for (const end of [() => { throw new TypeError('fetch failed'); }, status(504)]) {
      let asked = 0;
      const s = zecblockSource((async () => { asked++; await new Promise((done) => setTimeout(done, 5_001)); return end(); }) as unknown as typeof fetch);
      const answer = s.coveringPaymentTo!(DEPOSIT, 1n).catch((e: Error) => e.message);
      await vi.runAllTimersAsync();
      expect([asked, await answer]).toEqual([1, expect.stringMatching(/^zecblock: /)]);
    }
  });
  it('the proxy is asked again as well, with the same request', async () => {
    const calls: Call[] = [];
    let n = 0;
    const s = proxy(() => (n++ === 0 ? new Response('', { status: 503 }) : new Response(b64(real.list.bodyBase64) as never, { headers: { 'content-type': 'application/grpc-web+proto' } })), calls);
    const answer = s.coveringPaymentTo!(real.address, 192_604n);
    await vi.runAllTimersAsync();
    expect(await answer).toBe(real.txid);
    expect(calls.map((c) => c.method)).toEqual(['GetTaddressTxids', 'GetTaddressTxids']);
    expect(calls[0]!.body.equals(calls[1]!.body)).toBe(true);
  });
});

describe('coveringPaymentTo: with which transaction the running total first reached the amount', () => {
  const QUOTE = 192_604n; // what the real payment paid
  /** SIMULATED: the real payment with another amount, and so with another id. */
  const paying = (zat: bigint): string => { const v = Buffer.alloc(8); v.writeBigUInt64LE(zat); return REAL.slice(0, 44) + v.toString('hex') + REAL.slice(60); };
  const idOf = (rawHex: string): string => parseTx(rawHex).txid;
  const HALF = paying(QUOTE / 2n);
  const HALF2 = paying(QUOTE / 2n + 1n);
  const DUST = paying(1_000n);
  const MORE = paying(QUOTE * 2n);

  it.each<[string, Array<[string, number]>, string | null]>([
    ['one payment of the whole amount', [[REAL, H]], REAL],
    ['dust one block earlier does not change it', [[DUST, H - 1], [REAL, H]], REAL],
    ['dust in the same block does not change it', [[DUST, H], [REAL, H]], REAL],
    ['whatever comes later does not change it', [[REAL, H], [MORE, H + 1], ['00ff', H + 2]], REAL],
    ['two halves complete it, the full payment after them does not', [[HALF, H - 2], [HALF2, H - 1], [REAL, H]], HALF2],
    ['the list in another order', [[REAL, H], [HALF2, H - 1], [HALF, H - 2]], HALF2],
    ['two halves in one block: their order is not known', [[HALF, H], [HALF2, H]], null],
    ['two full payments in one block', [[REAL, H], [MORE, H]], null],
    ['a half and a full payment in one block', [[HALF, H], [REAL, H]], REAL],
    ['a half before, then a half and a full payment in one block', [[HALF, H - 1], [HALF2, H], [REAL, H]], null],
    ['not enough yet', [[HALF, H]], null],
    ['none', [], null],
    ['a transaction that pays another address', [[FOREIGN.rawHex, H - 1]], null],
    ['one that is not in a block does not count', [[REAL, 0]], null],
  ])('lightwalletd: %s', async (_, txs, want) => {
    for (const s of [proxy(listOf(...txs)), node(txs.map(([hex, h]) => entry(hex, h)))]) expect(await s.coveringPaymentTo!(real.address, QUOTE), s.name).toBe(want === null ? null : idOf(want));
  });
  it('lightwalletd: the recorded list of the real payment, asked for without an end', async () => {
    const calls: Call[] = [];
    expect(await proxy(b64(real.list.bodyBase64), calls).coveringPaymentTo!(real.address, QUOTE)).toBe(real.txid);
    expect(calls.map((c) => c.method)).toEqual(['GetTaddressTxids']);
    // the recorded request without its last part, "end" (2 bytes and a height of 4): the lengths around it are 6 lower
    const asked = b64(real.list.requestBase64);
    expect(calls[0]!.body.length).toBe(asked.length - 7);
    const seen: unknown[] = [];
    expect(await node([entry(REAL, H)], seen).coveringPaymentTo!(real.address, QUOTE)).toBe(real.txid);
    expect(seen).toEqual([{ address: real.address, range: { start: { height: '1' } } }]);
  });
  it('the real bytes pay the address: what these tests rest on', () => {
    const pays = (hex: string): bigint[] => parseTransparentPrefix(hex).outputs.filter((o) => o.address === real.address).map((o) => o.valueZat);
    expect([pays(REAL), pays(FOREIGN.rawHex)]).toEqual([[QUOTE], []]);
  });
  it('lightwalletd: a node that lists without end is stopped, and its oldest transactions must come first', async () => {
    const many = (from: number, step: number): LightwalletdRawTx[] => Array.from({ length: 5_000 }, (_, i) => entry(FOREIGN.rawHex, from + step * i));
    const seen: unknown[] = [];
    await expect(node(many(H, 0), seen).coveringPaymentTo!(real.address, QUOTE)).rejects.toThrow(/more than 100/);
    expect(seen).toContain('cancelled');
    expect(await node([entry(REAL, H - 1), ...many(H, 1)]).coveringPaymentTo!(real.address, QUOTE)).toBe(real.txid);
    await expect(node([entry(REAL, H), ...many(H - 1, -1)]).coveringPaymentTo!(real.address, QUOTE)).rejects.toThrow(/the oldest do not come first/);
  });
  it('lightwalletd: an answer that is cut or carries an error is no answer', async () => {
    const whole = listOf([DUST, H - 1], [REAL, H]);
    await expect(proxy(whole.subarray(0, whole.length - OK.length)).coveringPaymentTo!(real.address, QUOTE)).rejects.toThrow(/no gRPC status/);
    await expect(proxy(Buffer.concat([message(REAL, H), frame(0x80, Buffer.from('grpc-status: 4\r\n'))])).coveringPaymentTo!(real.address, QUOTE)).rejects.toThrow(/gRPC status/);
    await expect(node(new Error('14 UNAVAILABLE')).coveringPaymentTo!(real.address, QUOTE)).rejects.toThrow(/lightwalletd: /);
  });
  it('lightwalletd: what cannot be read is an error, and not more than 100 are read', async () => {
    await expect(proxy(listOf(['00ff', H - 1], [REAL, H])).coveringPaymentTo!(real.address, QUOTE)).rejects.toThrow(/is not readable/);
    const dust = (n: number): Array<[string, number]> => Array.from({ length: n }, () => [FOREIGN.rawHex, H - 1]);
    await expect(proxy(listOf(...dust(LISTED_MAX), [REAL, H])).coveringPaymentTo!(real.address, QUOTE)).rejects.toThrow(/more than 100 transactions/);
    // behind the payment there may be as many as there are
    expect(await proxy(listOf([REAL, H - 2], ...dust(LISTED_MAX + 5))).coveringPaymentTo!(real.address, QUOTE)).toBe(real.txid);
    await expect(proxy(frame(0x80, Buffer.from('grpc-status: 5\r\n'))).coveringPaymentTo!(real.address, QUOTE)).rejects.toThrow(/address is not known/);
  });

  const json = (body: unknown): typeof fetch => (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch;
  const chair = (rows: Array<[string, number, number]>, count = rows.length): ZcashSource =>
    blockchairSource(json({ data: { [real.address]: { address: { transaction_count: count }, transactions: rows.map(([hash, block_id, balance_change]) => ({ hash, block_id, balance_change, time: '' })) } }, context: { code: 200 } }));
  const [A, B, C] = ['aa', 'bb', 'cc'].map((x) => x.repeat(32)) as [string, string, string];
  it.each<[string, Array<[string, number, number]>, string | null]>([
    ['dust first', [[A, 7, 50], [B, 5, 1]], A],
    ['two halves, then a full one', [[C, 9, 50], [B, 7, 30], [A, 5, 20]], B],
    ['money that leaves the address is no payment', [[C, 9, 50], [B, 7, -30], [A, 5, 30]], C],
    ['the mempool does not count', [[C, -1, 50], [A, 5, 20]], null],
    ['two in one block', [[A, 5, 50], [B, 5, 50]], null],
  ])('Blockchair: %s', async (_, rows, want) => {
    expect(await chair(rows).coveringPaymentTo!(real.address, 50n)).toBe(want);
  });
  it('Blockchair: a list that is cut is no answer', async () => {
    await expect(chair([[A, 5, 50]], 2).coveringPaymentTo!(real.address, 50n)).rejects.toThrow(/lists 1 of the 2 transactions/);
  });

  const block = (first: string | null, rawHex = REAL, mined = true): ZcashSource =>
    zecblockSource((async (url: string) => {
      const data = url.includes('/addresses/')
        ? { address: real.address, firstFunding: first === null ? null : { txid: first } }
        : { txid: first, hex: rawHex, decoded: { txid: first, hex: rawHex, ...(mined ? { in_active_chain: true, height: H, blocktime: 1_798_259_688 } : {}) } };
      return new Response(JSON.stringify({ data, meta: { network: 'mainnet' } }));
    }) as unknown as typeof fetch);
  it('ZecBlock knows the first payment only: an answer when that one alone reaches the amount', async () => {
    expect(await block(real.txid).coveringPaymentTo!(real.address, QUOTE)).toBe(real.txid);
    expect(await block(idOf(DUST), DUST).coveringPaymentTo!(real.address, QUOTE)).toBeNull();
    expect(await block(null).coveringPaymentTo!(real.address, QUOTE)).toBeNull();
    expect(await block(real.txid, REAL, false).coveringPaymentTo!(real.address, QUOTE)).toBeNull();
    // the amount is read from the bytes, which must be those of the id it names
    await expect(block(idOf(DUST), REAL).coveringPaymentTo!(real.address, QUOTE)).rejects.toThrow(/do not hash/);
  });
  it('no source asks about a text that is no address, and none names a payment for an amount of nothing', async () => {
    for (const s of [proxy(listOf([REAL, H])), node([entry(REAL, H)]), chair([[A, 5, 50]]), block(real.txid)]) {
      await expect(s.coveringPaymentTo!('t1x', 1n), s.name).rejects.toThrow('not a mainnet transparent address');
      expect(await s.coveringPaymentTo!(real.address, 0n), s.name).toBeNull();
    }
  });
  it('coveringPayment names a payment only when every order inside the block gives the same one', () => {
    /** Every order of the list, by the definition: the payment at which the running total first reaches the amount. */
    const orders = <T,>(l: readonly T[]): T[][] => (l.length < 2 ? [[...l]] : l.flatMap((x, i) => orders([...l.slice(0, i), ...l.slice(i + 1)]).map((r) => [x, ...r])));
    const reached = (l: readonly PaymentTo[], amount: bigint): string | null => { let sum = 0n; for (const p of l) { sum += p.valueZat; if (sum >= amount) return p.txid; } return null; };
    let named = 0;
    for (let n = 0; n < 4 ** 4; n++) {
      const values = [n & 3, (n >> 2) & 3, (n >> 4) & 3, (n >> 6) & 3].map((v) => BigInt(v * 2));
      const payments = values.map((valueZat, i): PaymentTo => ({ txid: `${i}`, height: i === 0 ? 1 : 2, valueZat }));
      for (const amount of [1n, 3n, 4n, 6n, 9n]) {
        const [before, ...same] = payments as [PaymentTo, ...PaymentTo[]];
        const all = new Set(orders(same).map((o) => reached([before, ...o], amount)));
        const got = coveringPayment([...same, before], amount);
        expect(got, `${values} for ${amount}`).toBe(all.size === 1 ? [...all][0] : null);
        if (got !== null) named++;
      }
    }
    expect(named).toBeGreaterThan(100);
  });
});
