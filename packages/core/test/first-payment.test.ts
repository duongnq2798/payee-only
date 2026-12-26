// Which transaction paid the deposit address first, said by a source that lists transactions without their ids, and the
// one repeat of a question that failed. The ChainSafe answers are recorded: the payment of the real sale of 2026-12-26
// (public data, test/fixtures/first-payment-chainsafe.json). What is changed in them is SIMULATED. No network.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lightwalletdSource, type LightwalletdClient, type LightwalletdRawTx, type LightwalletdStream } from '../src/node/index.js';
import { LISTED_MAX, isFirstToPay } from '../src/zcash/first.js';
import { parseTransparentPrefix } from '../src/zcash/tx.js';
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
/** Another transaction that pays the same: the last byte, inside the shielded part, differs. */
const TWIN = REAL.slice(0, -2) + (REAL.endsWith('00') ? '01' : '00');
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

describe('both lightwalletd sources say whether a transaction was the first payment', () => {
  const both = (txs: Array<[string, number]>): Array<[string, Promise<boolean | null>]> => [
    ['proxy', proxy(listOf(...txs)).isFirstPaymentTo!(real.address, real.txid)],
    ['node', node(txs.map(([hex, h]) => entry(hex, h))).isFirstPaymentTo!(real.address, real.txid)],
  ];
  it('the recorded answer: the payment of the real sale was the first, and the requests are the recorded ones byte for byte', async () => {
    const calls: Call[] = [];
    expect(await proxy(b64(real.list.bodyBase64), calls).isFirstPaymentTo!(real.address, real.txid)).toBe(true);
    expect(calls.map((c) => [c.method, c.body.toString('base64')])).toEqual([['GetTransaction', real.transaction.requestBase64], ['GetTaddressTxids', real.list.requestBase64]]);
    const seen: unknown[] = [];
    expect(await node([entry(REAL, H)], seen).isFirstPaymentTo!(real.address, real.txid)).toBe(true);
    expect(seen).toEqual([{ address: real.address, range: { start: { height: '1' }, end: { height: String(H) } } }]);
  });
  it.each<[string, Array<[string, number]>, boolean]>([
    ['another transaction paid in an earlier block', [[TWIN, H - 1], [REAL, H]], false],
    ['the same in the other order', [[REAL, H], [TWIN, H - 1]], false],
    ['two others in one earlier block: which of them does not matter', [[TWIN, H - 9], [TWIN, H - 9], [REAL, H]], false],
    ['an earlier transaction of the address that pays it nothing', [[FOREIGN.rawHex, H - 5], [REAL, H]], true],
  ])('%s', async (_, txs, is) => {
    for (const [who, answer] of both(txs)) expect(await answer, who).toBe(is);
  });
  it.each<[string, Array<[string, number]>, RegExp]>([
    ['an empty list', [], /does not hold this transaction/],
    ['a list without the transaction: an index that is behind says nothing about what came before', [[TWIN, H - 1]], /does not hold this transaction/],
    ['the same bytes at another height', [[REAL, H - 1]], /does not hold this transaction/],
    ['two payments in the first block', [[TWIN, H], [REAL, H]], /several payments in the first block/],
    ['a block behind the one asked for', [[REAL, H], [TWIN, H + 1]], /a block that was not asked for/],
    ['a transaction in no block', [[REAL, H], [TWIN, 0]], /a block that was not asked for/],
    ['bytes that are no transaction', [[REAL, H], ['00ff', H - 1]], /is not readable/],
    ['more than it reads', [...Array.from({ length: LISTED_MAX }, (): [string, number] => [FOREIGN.rawHex, H - 1]), [REAL, H]], /more than 100 transactions/],
  ])('gives no answer for %s', async (_, txs, why) => {
    for (const [who, answer] of both(txs)) await expect(answer, who).rejects.toThrow(why);
  });
  it('stops a node that lists without end', async () => {
    const seen: unknown[] = [];
    await expect(node(Array.from({ length: 5_000 }, () => entry(FOREIGN.rawHex, H)), seen).isFirstPaymentTo!(real.address, real.txid)).rejects.toThrow(/more than 100/);
    expect(seen).toContain('cancelled');
  });
  it('an answer that is cut or carries an error is no answer', async () => {
    const whole = listOf([TWIN, H - 1], [REAL, H]);
    const cutBehindTheSecond = whole.subarray(0, whole.length - OK.length);
    await expect(proxy(cutBehindTheSecond).isFirstPaymentTo!(real.address, real.txid)).rejects.toThrow(/no gRPC status/);
    await expect(proxy(Buffer.concat([message(REAL, H), frame(0x80, Buffer.from('grpc-status: 4\r\n'))])).isFirstPaymentTo!(real.address, real.txid)).rejects.toThrow(/gRPC status/);
    await expect(proxy(frame(0x80, Buffer.from('grpc-status: 5\r\n'))).isFirstPaymentTo!(real.address, real.txid)).rejects.toThrow(/address is not known/);
    await expect(node(new Error('14 UNAVAILABLE')).isFirstPaymentTo!(real.address, real.txid)).rejects.toThrow(/lightwalletd: /);
  });
  it('null for a transaction that it does not know in a block', async () => {
    expect(await proxy(OK, [], frame(0x80, Buffer.from('grpc-status: 5\r\n'))).isFirstPaymentTo!(real.address, real.txid)).toBeNull();
    expect(await proxy(OK, [], Buffer.concat([message(REAL, 0), OK])).isFirstPaymentTo!(real.address, real.txid)).toBeNull();
    expect(await node([], [], null).isFirstPaymentTo!(real.address, real.txid)).toBeNull();
    expect(await node([], [], entry(REAL, '18446744073709551615')).isFirstPaymentTo!(real.address, real.txid)).toBeNull();
  });
  it('a version 4 transaction must be the one asked for', async () => {
    const v4 = others.find((t) => t.version === 4) as (typeof others)[number];
    const tx = Buffer.concat([message(v4.rawHex, v4.height), OK]);
    await expect(proxy(OK, [], tx).isFirstPaymentTo!(real.address, real.txid)).rejects.toThrow(/do not hash/);
  });
  it('asks nothing about a text that is no address or no id', async () => {
    for (const s of [proxy(OK), node([])]) {
      await expect(s.isFirstPaymentTo!('t1x', real.txid)).rejects.toThrow('not a mainnet transparent address');
      await expect(s.isFirstPaymentTo!(real.address, 'x')).rejects.toThrow('invalid transaction id');
    }
  });
  it('the real bytes pay the address: what these tests rest on', () => {
    const pays = (hex: string): bigint[] => parseTransparentPrefix(hex).outputs.filter((o) => o.address === real.address).map((o) => o.valueZat);
    expect([pays(REAL), pays(TWIN), pays(FOREIGN.rawHex)]).toEqual([[192604n], [192604n], []]);
    expect(isFirstToPay(real.address, { rawHex: REAL, height: H }, [{ rawHex: REAL, height: H }], Error)).toBe(true);
  });
});

describe('verifyReceipt counts such a source like any other', () => {
  const src = (name: string, first?: Partial<ZcashSource>): ZcashSource => ({ name, getTx: async () => zinfo(), ...first });
  const named = (id: string | Error): Partial<ZcashSource> => ({ firstPaymentTo: async () => { if (id instanceof Error) throw id; return id; } });
  const said = (is: boolean | null | Error): Partial<ZcashSource> => ({
    isFirstPaymentTo: async (address, txid) => {
      expect([address, txid]).toEqual([DEPOSIT, TXID]);
      if (is instanceof Error) throw is;
      return is;
    },
  });
  const check = (...zcash: ZcashSource[]) => run(sources({ route: routeRec({ origin: [], depositedAmount: QUOTED.toString() }), zcash }));
  const busy = new Error('HTTP 430');
  it('one source blocked, as on 2026-12-26: the third one confirms, and the verdict is the full one', async () => {
    const r = await check(src('zecblock', named(TXID)), { ...src('blockchair', named(busy)), getTx: async () => { throw busy; } }, src('proxy', said(true)));
    expect([r.verdict.code, r.verdict.flags]).toEqual(['PAID_ON_TIME_SHIELDED', []]);
    expect(r.checks.find((c) => c.id === 'route')!.actual).toMatch(/is the first payment to it \(proxy and zecblock\)$/);
  });
  it('when it says another one was first, that is a contradiction', async () => {
    const r = await check(src('zecblock', named(TXID)), src('blockchair', named(TXID)), src('proxy', said(false)));
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(r.checks.find((c) => c.id === 'route')!.actual).toContain('proxy names another transaction as the first payment');
  });
  it('null, a failure or nonsense is no confirmation, and the text says why nobody else confirmed', async () => {
    for (const [is, why] of [[null, 'names no transaction'], [new Error('HTTP 503'), 'HTTP 503'], ['yes' as never, 'names no transaction']] as Array<[boolean | null | Error, string]>) {
      const r = await check(src('zecblock', named(TXID)), src('proxy', said(is)));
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
    const answer = s.firstPaymentTo!(DEPOSIT).catch((e: Error) => e.message);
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
      const answer = s.firstPaymentTo!(DEPOSIT).catch((e: Error) => e.message);
      await vi.runAllTimersAsync();
      expect([asked, await answer]).toEqual([1, expect.stringMatching(/^zecblock: /)]);
    }
  });
  it('the proxy is asked again as well, with the same request', async () => {
    const calls: Call[] = [];
    let n = 0;
    const s = proxy(() => (n++ === 0 ? new Response('', { status: 503 }) : new Response(b64(real.list.bodyBase64) as never, { headers: { 'content-type': 'application/grpc-web+proto' } })), calls);
    const answer = s.isFirstPaymentTo!(real.address, real.txid);
    await vi.runAllTimersAsync();
    expect(await answer).toBe(true);
    expect(calls.map((c) => c.method)).toEqual(['GetTransaction', 'GetTaddressTxids', 'GetTaddressTxids']);
    expect(calls[1]!.body.equals(calls[2]!.body)).toBe(true);
  });
});
