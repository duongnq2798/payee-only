// What the route alone says, and how a receipt is tied to its record (SPEC section 7, row route): the signature on the
// quote in the record, a list of several Zcash transactions, and the sentence about the link between the two payments.
// Everything here is SIMULATED (./review/harness.ts), the key is made for the test, no network.
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { base58 } from '@scure/base';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StatusResponse } from '../src/route.js';
import { ROUTE_LISTS_SEVERAL_ZCASH_TX, type VerifyResult } from '../src/verify.js';
import type { ZcashSource } from '../src/zcash/sources.js';
import { DEPOSIT, TXID } from './helpers.js';
import { QUOTED, line, routeRec, run, sources, st, zinfo, zsrc } from './review/harness.js';

const actual = (r: VerifyResult, id: string): string => r.checks.find((c) => c.id === id)!.actual;
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const KEY = `ed25519:${base58.encode(new Uint8Array(publicKey.export({ type: 'spki', format: 'der' }).subarray(-32)))}`;

/** The record of the harness with what a real answer carries besides, signed over the fields that the route signs. */
function signed(change: (answer: any) => void = () => {}): StatusResponse {
  const rec = routeRec() as any;
  const a = rec.quoteResponse;
  a.timestamp = '2026-12-24T10:00:00.000Z';
  Object.assign(a.quoteRequest, { dry: false, slippageTolerance: 100, depositType: 'ORIGIN_CHAIN', refundType: 'ORIGIN_CHAIN', recipientType: 'DESTINATION_CHAIN', deadline: '2026-12-24T12:00:00.000Z' });
  Object.assign(a.quote, { minAmountIn: '1', minAmountOut: '1', amountInUsd: '1', amountOutFormatted: '25', amountOutUsd: '25', deadline: '2026-12-27T10:00:00.000Z' });
  const text: Record<string, unknown> = { ...a.quoteRequest, ...a.quote, timestamp: a.timestamp };
  const hash = base58.encode(new Uint8Array(createHash('sha256').update(JSON.stringify(text, Object.keys(text).sort())).digest()));
  a.signature = `ed25519:${base58.encode(new Uint8Array(sign(null, Buffer.from(hash), privateKey)))}`;
  change(a);
  return rec as StatusResponse;
}
const check = (route: StatusResponse, zcash?: ZcashSource[]): Promise<VerifyResult> => run({ ...sources({ route, ...(zcash ? { zcash } : {}) }), routeKeys: [KEY] });

describe('the signature on the quote inside the record', () => {
  afterEach(() => void vi.unstubAllGlobals());
  it('valid: the check says so', async () => {
    const r = await check(signed());
    expect(r.verdict.code, line(r)).toBe('PAID_ON_TIME_SHIELDED');
    expect(actual(r, 'route')).toBe('status SUCCESS; the quote in the record carries a valid signature of the route');
  });
  it.each<[string, (a: any) => void]>([
    ['a field was changed after it was signed', (a) => { a.quote.amountInUsd = '2'; }],
    ['a signature of somebody else', (a) => { a.signature = `ed25519:${base58.encode(new Uint8Array(64).fill(7))}`; }],
  ])('not verifiable: %s', async (_, change) => {
    const r = await check(signed(change));
    expect([r.verdict.code, st(r, 'route')]).toEqual(['NOT_VERIFIABLE', 'fail']);
    expect(r.verdict.reason).toMatch(/the signature on the quote in the record is not one of the route/);
    // A key that the route has changed looks the same from here, so the text names it as a possible reason.
    expect(r.verdict.reason).toMatch(/or the route has a new key that this version does not know/);
  });
  it('a record without the waiting time that its wallet had asked for: the receipt passes, and a changed amount does not', async () => {
    // The route signs quoteWaitingTimeMs and leaves it out of the record (Zodl and Vizor send 3000).
    const left = (change: (a: any) => void = () => {}) => {
      const rec = signed() as any;
      const a = rec.quoteResponse;
      const text: Record<string, unknown> = { ...a.quoteRequest, ...a.quote, timestamp: a.timestamp, quoteWaitingTimeMs: 3000 };
      const hash = base58.encode(new Uint8Array(createHash('sha256').update(JSON.stringify(text, Object.keys(text).sort())).digest()));
      a.signature = `ed25519:${base58.encode(new Uint8Array(sign(null, Buffer.from(hash), privateKey)))}`;
      change(a);
      return rec as StatusResponse;
    };
    const r = await check(left());
    expect(r.verdict.code, line(r)).toBe('PAID_ON_TIME_SHIELDED');
    expect(actual(r, 'route')).toMatch(/carries a valid signature of the route$/);
    expect((await check(left((a) => { a.quote.amountInUsd = '2'; }))).verdict.code).toBe('NOT_VERIFIABLE');
  });
  it('the key of the route is the default: a quote signed with another key is refused', async () => {
    expect((await run(sources({ route: signed() }))).verdict.code).toBe('NOT_VERIFIABLE');
  });
  it('missing, unreadable, or a browser that cannot check it: said in the check, and the verdict stays', async () => {
    const said = async (change: (a: any) => void): Promise<string> => {
      const r = await check(signed(change));
      expect(r.verdict, line(r)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: [], reason: null });
      return actual(r, 'route');
    };
    expect(await said((a) => { delete a.signature; })).toMatch(/; the quote in the record carries no signature of the route$/);
    expect(await said((a) => { a.signature = 'simulated'; })).toMatch(/; the signature of the quote in the record cannot be read$/);
    vi.stubGlobal('crypto', { subtle: { digest: crypto.subtle.digest.bind(crypto.subtle), importKey: async () => { throw new Error('Unrecognized algorithm'); } } });
    expect(await said(() => {})).toMatch(/; the signature of the quote in the record cannot be checked here$/);
  });
});

describe('a record that lists several Zcash transactions', () => {
  const EARLIER = '5e'.repeat(32);
  const says = (name: string, id: string | null): ZcashSource => ({ ...zsrc(name, zinfo()), coveringPaymentTo: async (address, amount) => { expect([address, amount]).toEqual([DEPOSIT, QUOTED]); return id; } });
  const record = routeRec({ origin: [EARLIER, TXID] });
  // VER-2: an earlier payment from transparent funds was swapped; the shielded one came after it.
  it('is refused when the amount was complete before this transaction', async () => {
    const r = await run(sources({ route: record, zcash: [says('source-a', EARLIER), says('source-b', EARLIER)] }));
    expect([r.verdict.code, st(r, 'route')]).toEqual(['NOT_VERIFIABLE', 'fail']);
    expect(r.verdict.reason).toMatch(/source-a and source-b name another transaction as the one that completed the quoted amount/);
  });
  it('one source is enough to refuse it, and one alone to confirm it gives the verdict of one source', async () => {
    expect((await run(sources({ route: record, zcash: [says('source-a', TXID), says('source-b', EARLIER)] }))).verdict.code).toBe('NOT_VERIFIABLE');
    const one = await run(sources({ route: record, zcash: [says('source-a', TXID), says('source-b', null)] }));
    expect(one.verdict).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED_ONE_SOURCE', flags: ['SINGLE_ZCASH_SOURCE'] });
  });
  it('is confirmed when both sources name this one', async () => {
    const r = await run(sources({ route: record, zcash: [says('source-a', TXID), says('source-b', TXID)] }));
    expect(r.verdict).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: [] });
    expect(actual(r, 'route')).toContain(ROUTE_LISTS_SEVERAL_ZCASH_TX);
  });
  it('nobody can say it: the check is unavailable, nothing is stated', async () => {
    const r = await run(sources({ route: record, zcash: [says('source-a', null), says('source-b', null)] }));
    expect([r.verdict.code, st(r, 'route')]).toEqual(['NOT_VERIFIABLE', 'unavailable']);
  });
  it('one id in two spellings is one transaction: nobody is asked', async () => {
    const ask = vi.fn(async () => EARLIER);
    const zcash = ['source-a', 'source-b'].map((n): ZcashSource => ({ ...zsrc(n, zinfo()), coveringPaymentTo: ask }));
    expect((await run(sources({ route: routeRec({ origin: [TXID, `0x${TXID.toUpperCase()}`] }), zcash }))).verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    expect(ask).not.toHaveBeenCalled();
  });
});

describe('VER-6: who says that this ZEC paid for this USDT', () => {
  const SENTENCE = 'That this ZEC paid for this USDT is said by the route alone.';
  it('stands on every receipt whose record is finished and whose Zcash transaction is in a block', async () => {
    expect((await run(sources())).trust.statement.endsWith(SENTENCE)).toBe(true);
    expect((await run(sources({ bnb: { settle: [] } }))).trust.statement).toContain(SENTENCE);
  });
  it('and not where the route says nothing of the kind', async () => {
    for (const o of [{ route: routeRec({ status: 'PROCESSING' }) }, { route: new Error('down') }, { a: null, b: null }]) expect((await run(sources(o))).trust.statement).not.toContain(SENTENCE);
  });
});
