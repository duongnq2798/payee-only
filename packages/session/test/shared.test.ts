// src/live.ts, src/links.ts and src/invoices.ts: shared by every session.
import { TermsError, encodeReceiptLink, invoiceAddress, invoiceId, refHash, type Terms } from '@zecpay/core';
import { encodeAbiParameters, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { checkPayee, invoiceStatus, readInvoice, readInvoices } from '../src/invoices.js';
import { factsOf, linkRefusal, readPayLink } from '../src/links.js';
import { createLive, sameContent } from '../src/live.js';
import { LINK_REFUSED } from '../src/texts.js';
import { testClock } from './clock.js';
import { DEPLOYMENT, ORIGIN, PAYEE, fakeChain, hashOf, syntheticAddress, terms, usdt } from './payee/world.js';

describe('sameContent', () => {
  it('compares plain values by content', () => {
    expect(sameContent({ a: [1n, { b: null }] }, { a: [1n, { b: null }] })).toBe(true);
    expect(sameContent(Number.NaN, Number.NaN)).toBe(true);
    for (const [a, b] of [[{ a: 1 }, { a: 1n }], [{ a: 1 }, { a: 1, b: 2 }], [{ a: undefined }, { b: undefined }], [[], {}], [null, {}], [[1, 2], [2, 1]]]) expect(sameContent(a, b)).toBe(false);
  });
});

describe('createLive', () => {
  it('replaces the snapshot on a change and keeps the same object without one', () => {
    const live = createLive({ a: { n: 1 }, b: 1 });
    const first = live.get();
    let told = 0;
    live.subscribe(() => told++);
    live.set({ a: { n: 1 }, b: 1 });
    expect([live.get() === first, told]).toEqual([true, 0]);
    live.set({ b: 2 });
    expect(live.get()).toEqual({ a: { n: 1 }, b: 2 });
    expect([live.get().a === first.a, first.b, told]).toEqual([true, 1, 1]);
  });
  it('computes derived fields at the start and after a change, and tells once', () => {
    const live = createLive({ n: 1, double: 0 }, (s) => ({ double: s.n * 2 }));
    let told = 0;
    live.subscribe(() => told++);
    expect(live.get().double).toBe(2);
    live.set({ n: 2 });
    expect([live.get().double, told]).toEqual([4, 1]);
  });
  it('a listener that throws stops nobody; the same one may subscribe twice and leave once', () => {
    const live = createLive({ n: 0 });
    let told = 0;
    const count = (): void => void told++;
    live.subscribe(() => {
      throw new Error('render failed');
    });
    const leave = live.subscribe(count);
    live.subscribe(count);
    live.set({ n: 1 });
    expect(told).toBe(2);
    leave();
    leave();
    live.set({ n: 2 });
    expect(told).toBe(3);
  });
});

describe('links', () => {
  it('factsOf derives everything from the terms and the pinned deployment, and readPayLink gives the same back', () => {
    const f = factsOf(terms(), DEPLOYMENT, ORIGIN);
    expect(f).toMatchObject({ terms: terms(), refHash: refHash(terms()), invoiceId: invoiceId(terms(), DEPLOYMENT.factory), invoiceAddress: invoiceAddress(terms(), DEPLOYMENT) });
    expect(readPayLink(f.payLink, DEPLOYMENT, ORIGIN)).toEqual({ at: 'ok', ...f });
    expect(readPayLink(f.payLink.slice(f.payLink.indexOf('#')), DEPLOYMENT, ORIGIN)).toEqual({ at: 'ok', ...f });
  });
  it('a refused link has the code of the library and the words of this app', () => {
    const receipt = encodeReceiptLink(ORIGIN, { terms: terms(), depositAddress: syntheticAddress('shared test'), zcashTxid: 'ab'.repeat(32) }, DEPLOYMENT);
    expect(readPayLink(receipt, DEPLOYMENT, ORIGIN)).toMatchObject({ at: 'refused', code: 'BAD_LINK' });
    expect(readPayLink('#v2.x', DEPLOYMENT, ORIGIN)).toEqual({ at: 'refused', code: 'UNKNOWN_VERSION', text: LINK_REFUSED.UNKNOWN_VERSION });
    expect(linkRefusal(new TermsError('BAD_LINK', 'no fragment'))).toEqual({ at: 'refused', code: 'BAD_LINK', text: LINK_REFUSED.BAD_LINK });
    expect(linkRefusal(new Error('x'))).toMatchObject({ code: 'UNREADABLE' });
  });
});

describe('invoiceStatus', () => {
  it('has one name for every state', () => {
    const rows: Array<[bigint, bigint, string]> = [[0n, 0n, 'open'], [0n, 9n, 'part'], [4n, 5n, 'part'], [9n, 0n, 'part'], [0n, 10n, 'arrived'], [0n, 11n, 'arrived'], [4n, 6n, 'arrived'], [10n, 0n, 'paid'], [10n, 1n, 'overpaid'], [11n, 0n, 'overpaid']];
    for (const [totalPaid, pending, status] of rows) expect(invoiceStatus(10n, totalPaid, pending)).toBe(status);
  });
});

describe('readInvoices', () => {
  const many = (n: number): Terms[] => Array.from({ length: n }, (_, i) => terms({ salt: hashOf(i + 1) }));
  function setup() {
    const chain = fakeChain();
    const ports = { bnb: chain.bnb, clock: testClock() };
    return { chain, ports, read: (t: Terms[]) => readInvoices(ports, DEPLOYMENT, t) };
  }
  /** Makes the multicall answer with this, whatever was asked. */
  const answer = (w: ReturnType<typeof setup>, v: unknown): void => void (w.chain.raw.readContract = async () => v);
  const statusData = (status: number, totalPaid: bigint, pending: bigint): Hex => encodeAbiParameters([{ type: 'uint8' }, { type: 'uint256' }, { type: 'uint256' }], [status, totalPaid, pending]);

  it('gives the state of each request, in order, 100 per call', async () => {
    const w = setup();
    const all = many(201).map(w.chain.learn);
    w.chain.deliver(all[150] as Terms, usdt('30'));
    const r = await w.read(all);
    expect(w.chain.multicalls).toEqual([100, 100, 1]);
    expect(r.map((x) => x.state?.invoiceId)).toEqual(all.map((t) => invoiceId(t, DEPLOYMENT.factory)));
    expect(r[150]?.state).toEqual({ invoiceId: invoiceId(all[150] as Terms, DEPLOYMENT.factory), amount: usdt('25'), totalPaid: 0n, pending: usdt('30'), status: 'arrived', covered: true, readAt: w.ports.clock.now() });
    expect(r.filter((x) => x.state?.status === 'open')).toHaveLength(200);
  });
  it('asks nobody for nothing', async () => {
    const w = setup();
    w.chain.fault.down = 'must not be asked';
    expect(await w.read([])).toEqual([]);
  });
  it('another chain or a failed call is an error for each one, never a state', async () => {
    const w = setup();
    w.chain.fault.chainId = 97;
    expect((await w.read(many(2))).map((x) => [x.state, x.error?.includes('chain id 97')])).toEqual([[null, true], [null, true]]);
    w.chain.fault.chainId = undefined;
    for (const wrong of [null, [], [{ success: true, returnData: statusData(0, 0n, 0n) }]]) {
      answer(w, wrong);
      expect((await w.read(many(2))).every((x) => x.state === null && x.error?.startsWith('BNB Chain could not be read') === true)).toBe(true);
    }
  });
  it('one refused or unreadable answer does not touch the others', async () => {
    const w = setup();
    const good = { success: true, returnData: statusData(1, 5n, 0n) };
    answer(w, [{ success: false, returnData: '0x' }, good, { success: true, returnData: '0x12' }, { success: true, returnData: statusData(2, 5n, 0n) }, null]);
    const r = await w.read(many(5));
    expect(r.map((x) => x.state?.totalPaid ?? null)).toEqual([null, 5n, null, null, null]);
    expect(r[3]?.error).toContain('does not fit its total');
  });
  it('readInvoice reads one', async () => {
    const w = setup();
    expect(await readInvoice(w.ports, DEPLOYMENT, w.chain.learn(terms()))).toMatchObject({ state: { status: 'open', covered: false }, error: null });
  });
});

describe('checkPayee', () => {
  it('ok, without the factory, flagged, and unread', async () => {
    const chain = fakeChain();
    const check = () => checkPayee({ bnb: chain.bnb }, DEPLOYMENT, PAYEE);
    expect(await check()).toEqual({ at: 'ok' });
    chain.flagged.add(PAYEE);
    expect(await check()).toEqual({ at: 'flagged' });
    chain.fault.noCode = true;
    expect(await check()).toEqual({ at: 'no-factory' });
    chain.fault.chainId = 97;
    expect(await check()).toMatchObject({ at: 'unread' });
    chain.fault.chainId = undefined;
    chain.fault.down = 'rpc down';
    expect(await check()).toMatchObject({ at: 'unread', text: expect.stringContaining('rpc down') });
  });
  it('T2 an answer of another shape concludes nothing: neither "in place" nor "not on the list"', async () => {
    for (const [method, answers] of [['getCode', [null, 5, '', 'x', '0xzz', {}]], ['readContract', [undefined, null, 0, 'false', {}]]] as const) {
      for (const answer of answers) {
        const chain = fakeChain();
        chain.raw[method] = async () => answer;
        expect(await checkPayee({ bnb: chain.bnb }, DEPLOYMENT, PAYEE), `${method} ${String(answer)}`).toMatchObject({ at: 'unread' });
      }
    }
  });
});
