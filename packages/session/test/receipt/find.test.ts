// The receipt that finds itself (docs/SESSION.md section 9.1). SIMULATED: the ports of the simulation, no network.
import { ZECBLOCK_API_URL, decodeReceiptLink } from '@zecpay/core';
import { describe, expect, test } from 'vitest';
import { finderPorts } from '../../src/browser/find.js';
import { LIMITS } from '../../src/config.js';
import { factsOf } from '../../src/links.js';
import type { Ports, ReceiptHint } from '../../src/ports.js';
import { createReceiptFinder } from '../../src/receipt/find.js';
import { fakeWindow } from '../browser/fakes.js';
import { later, tAddress } from '../pay/world.js';
import { DEPLOYMENT, MINUTE, pay, setUp, type Setup } from '../sim/setup.js';

const ORIGIN = 'https://pay.example';
async function paid(s: Setup = setUp()) {
  const payment = await pay(s, s.terms());
  await s.clock.advance(9 * MINUTE);
  return { s, payment };
}
const finder = (s: Setup, terms: ReturnType<Setup['terms']>, change: Partial<Ports> = {}) =>
  createReceiptFinder({ request: factsOf(terms, DEPLOYMENT, ORIGIN), deployment: DEPLOYMENT, ports: { ...s.ports, ...change } });

describe('the receipt of a paid request', () => {
  test('is found, passes the check, and is the one that the payer has', async () => {
    const { s, payment } = await paid();
    const f = finder(s, payment.terms);
    await f.look();
    const { find, simulated } = f.getSnapshot();
    expect(simulated).toBe(true);
    if (find.at !== 'found') throw new Error(find.at);
    expect(find.code).toBe('AWAITING_SETTLEMENT');
    expect(decodeReceiptLink(find.receiptLink, DEPLOYMENT)).toEqual({ terms: payment.terms, depositAddress: payment.depositAddress, zcashTxid: payment.zcashTxid });
  });

  test('P5 nothing has arrived: the index does not hear of the request', async () => {
    const s = setUp();
    const f = finder(s, s.terms());
    f.start();
    await s.clock.advance(MINUTE);
    expect(f.getSnapshot().find).toMatchObject({ at: 'none', note: { code: 'FIND_UNPAID' } });
    expect(s.control.calls().index).toBe(0);
  });
  test('P5 the page has seen the money, and a node shows none: the search goes on, and the index hears nothing until it does', async () => {
    const { s, payment } = await paid();
    const early = setUp({ clock: s.clock });
    let isBehind = true;
    const bnb = { ...s.ports.bnb, readContract: (a: never) => (isBehind ? early : s).ports.bnb.readContract(a) } as Ports['bnb'];
    const request = factsOf(payment.terms, DEPLOYMENT, ORIGIN);
    const f = createReceiptFinder({ request, deployment: DEPLOYMENT, ports: { ...s.ports, bnb }, arrived: true });
    f.start();
    await s.clock.advance(2 * MINUTE);
    expect([f.getSnapshot().find.at, s.control.calls().index]).toEqual(['looking', 0]);
    isBehind = false;
    await s.clock.advance(LIMITS.findAgainMs);
    expect(f.getSnapshot().find.at).toBe('found');
    // It never says that nothing has arrived.
    isBehind = true;
    void f.look();
    await s.clock.advance(LIMITS.findForMs + MINUTE);
    expect(f.getSnapshot().find).toMatchObject({ at: 'none', note: { code: 'FIND_UNREAD' } });
  });
  test('P5 nobody is asked before it is started', async () => {
    const { s, payment } = await paid();
    const f = finder(s, payment.terms);
    await s.clock.advance(MINUTE);
    expect([f.getSnapshot().find.at, s.control.calls().index]).toEqual(['idle', 0]);
  });

  test('the index is behind: it is asked again, and then the receipt is there', async () => {
    const { s, payment } = await paid();
    let known = false;
    const f = finder(s, payment.terms, { hints: async (a) => (known ? ((await s.ports.hints?.(a)) as ReceiptHint[]) : []) });
    f.start();
    await s.clock.advance(3 * MINUTE);
    expect(f.getSnapshot().find.at).toBe('looking');
    known = true;
    await s.clock.advance(LIMITS.findAgainMs);
    expect(f.getSnapshot().find.at).toBe('found');
  });
  test('money that came past the route: no receipt, after a while, and the timer ends', async () => {
    const s = setUp();
    const terms = s.terms();
    s.control.transfer(factsOf(terms, DEPLOYMENT, ORIGIN).invoiceAddress, terms.amount);
    const f = finder(s, terms);
    f.start();
    await s.clock.advance(LIMITS.findForMs + MINUTE);
    expect(f.getSnapshot().find).toMatchObject({ at: 'none', note: { code: 'FIND_NOTHING' } });
    const asked = s.control.calls().index;
    expect(asked).toBeLessThanOrEqual(LIMITS.findForMs / LIMITS.findAgainMs + 1);
    await s.clock.advance(60 * MINUTE);
    expect(s.control.calls().index).toBe(asked);
    expect(s.clock.timers()).toBe(0);
  });
  test('an index or a chain that does not answer is not called "nothing found"', async () => {
    for (const fault of ['index-down', 'chain-unreadable'] as const) {
      const { s, payment } = await paid();
      s.control.set(fault);
      const f = finder(s, payment.terms);
      f.start();
      await s.clock.advance(LIMITS.findForMs + MINUTE);
      expect(f.getSnapshot().find).toMatchObject({ at: 'none', note: { code: 'FIND_UNREAD' } });
      s.control.clear();
      await f.look();
      expect(f.getSnapshot().find.at).toBe('found');
    }
  });
});

describe('T1 the index is a hint and no fact', () => {
  test('wrong candidates before the right one are refused by the check, and not checked again', async () => {
    const { s, payment } = await paid();
    const other = await pay(s, s.terms());
    await s.clock.advance(9 * MINUTE);
    const wrong = [
      { depositAddress: other.depositAddress, zcashTxid: other.zcashTxid },
      { depositAddress: payment.depositAddress, zcashTxid: other.zcashTxid },
      { depositAddress: 'nonsense', zcashTxid: 'nonsense' },
    ];
    let list: ReceiptHint[] = wrong;
    const f = finder(s, payment.terms, { hints: async () => list });
    f.start();
    await s.clock.advance(MINUTE / 2);
    expect(f.getSnapshot().find.at).toBe('looking');
    // Twice, because one answer can be a faulty one. Then not again.
    await s.clock.advance(LIMITS.findAgainMs);
    const asked = s.control.calls().routeStatus;
    await s.clock.advance(2 * LIMITS.findAgainMs);
    expect(s.control.calls().routeStatus).toBe(asked);
    list = [...wrong, payment];
    await s.clock.advance(LIMITS.findAgainMs);
    const { find } = f.getSnapshot();
    expect(find.at === 'found' && decodeReceiptLink(find.receiptLink, DEPLOYMENT).zcashTxid).toBe(payment.zcashTxid);
  });
  test.each<[string, (r: any) => unknown]>([
    ['a broken signature', (r) => ({ ...r, quoteResponse: { ...r.quoteResponse, quote: { ...r.quoteResponse.quote, amountInUsd: '1' } } })],
    ['another transaction', (r) => ({ ...r, swapDetails: { ...r.swapDetails, originChainTxHashes: [{ hash: '09'.repeat(32), explorerUrl: '' }] } })],
    ['REFUNDED', (r) => ({ ...r, status: 'REFUNDED' })],
  ])('one faulty answer of the route, %s, does not lose the right receipt', async (_name, change) => {
    const { s, payment } = await paid();
    let faulty = 1;
    const route = { status: async (a: string) => { const r = await s.ports.route.status(a); return faulty-- > 0 ? change(r) : r; } } as unknown as Ports['route'];
    const f = finder(s, payment.terms, { route });
    f.start();
    await s.clock.advance(MINUTE / 2);
    expect(f.getSnapshot().find.at).toBe('looking');
    await s.clock.advance(LIMITS.findAgainMs);
    expect(f.getSnapshot().find.at).toBe('found');
  });
  test('a new search starts without what the last one refused', async () => {
    const { s, payment } = await paid();
    let faulty = true;
    const route = { status: async (a: string) => { const r = (await s.ports.route.status(a)) as object; return faulty ? { ...r, status: 'REFUNDED' } : r; } } as unknown as Ports['route'];
    const f = finder(s, payment.terms, { route });
    f.start();
    await s.clock.advance(LIMITS.findForMs + MINUTE);
    expect(f.getSnapshot().find.at).toBe('none');
    faulty = false;
    await f.look();
    expect(f.getSnapshot().find.at).toBe('found');
  });
  test('no more than five candidates are checked, however many it names', async () => {
    const { s, payment } = await paid();
    const checked = new Set<string>();
    const route = { status: async (a: string) => (checked.add(a), s.ports.route.status(a)) } as unknown as Ports['route'];
    const hints = async () => Array.from({ length: 40 }, (_x, i) => ({ depositAddress: tAddress(100 + i), zcashTxid: 'ab'.repeat(32) }));
    await finder(s, payment.terms, { hints, route }).look();
    expect(checked.size).toBe(LIMITS.findCandidates);
  });
  test('an answer that comes after the end of the page changes nothing', async () => {
    const { s, payment } = await paid();
    const slow = later<ReceiptHint[]>();
    const f = finder(s, payment.terms, { hints: () => slow.promise });
    f.start();
    await s.clock.advance(1000);
    f.stop();
    expect(f.getSnapshot().find.at).toBe('idle');
    slow.resolve([payment]);
    await s.clock.advance(5 * MINUTE);
    expect(f.getSnapshot().find.at).toBe('idle');
    expect(s.clock.timers()).toBe(0);
  });
});

describe('the reader of the index in a browser', () => {
  const INVOICE = '0x2DfF93dD8A2397A3134F75A52F68cb6B29a3F869';
  const [A, B] = [tAddress(1), tAddress(2)];
  const id = (n: number): string => n.toString(16).padStart(2, '0').repeat(32);
  function reader(answers: Record<string, unknown>) {
    const asked: string[] = [];
    const fetch = async (url: string): Promise<Response> => {
      asked.push(url.replace(`${ZECBLOCK_API_URL}/`, ''));
      const key = Object.keys(answers).find((k) => url.includes(k));
      return key === undefined ? new Response('{}', { status: 404 }) : new Response(JSON.stringify(answers[key]));
    };
    return { asked, hints: () => finderPorts(fakeWindow({ fetch })).hints(INVOICE) };
  }
  const swaps = (...addresses: unknown[]) => ({ data: { swaps: addresses.map((depositAddress) => ({ depositAddress, status: 'SUCCESS' })) } });

  test('asks for the address as it is written, then for each deposit address, and names the first payment to each before the others', async () => {
    const { asked, hints } = reader({
      'crosschain/swaps': swaps(A, B, A),
      [`addresses/${A}`]: { data: { firstFunding: { txid: id(2) }, transactions: [{ txid: id(1) }, { txid: id(2) }, { txid: 'x' }] } },
      [`addresses/${B}`]: { data: { firstFunding: null, transactions: [{ txid: id(3) }] } },
    });
    expect(await hints()).toEqual([{ depositAddress: A, zcashTxid: id(2) }, { depositAddress: B, zcashTxid: id(3) }, { depositAddress: A, zcashTxid: id(1) }]);
    expect(asked).toEqual([`crosschain/swaps?limit=5&period=all&status=SUCCESS&search=${INVOICE}`, `addresses/${A}`, `addresses/${B}`]);
  });
  test('dust does not make it ask or name more than five', async () => {
    const { asked, hints } = reader({
      'crosschain/swaps': swaps(A, B),
      [`addresses/${A}`]: { data: { firstFunding: { txid: id(9) }, transactions: Array.from({ length: 25 }, (_x, i) => ({ txid: id(10 + i) })) } },
      [`addresses/${B}`]: { data: { firstFunding: null, transactions: [] } },
    });
    const found = await hints();
    expect([found.length, found[0]?.zcashTxid, asked.length]).toEqual([LIMITS.findCandidates, id(9), 3]);
  });
  test('a swap of a stranger with much dust behind it does not take every place', async () => {
    const { hints } = reader({
      'crosschain/swaps': swaps(A, B),
      [`addresses/${A}`]: { data: { firstFunding: { txid: id(9) }, transactions: Array.from({ length: 25 }, (_x, i) => ({ txid: id(10 + i) })) } },
      [`addresses/${B}`]: { data: { firstFunding: { txid: id(5) }, transactions: [{ txid: id(5) }] } },
    });
    expect((await hints()).slice(0, 2)).toEqual([{ depositAddress: A, zcashTxid: id(9) }, { depositAddress: B, zcashTxid: id(5) }]);
  });
  test('more deposit addresses than it asked for are not all looked up', async () => {
    const { asked, hints } = reader({ 'crosschain/swaps': swaps(...Array.from({ length: 40 }, (_x, i) => tAddress(200 + i))), addresses: { data: {} } });
    await hints();
    expect(asked).toHaveLength(1 + LIMITS.findCandidates);
  });
  test('texts that are no address are never put into a question', async () => {
    const { asked, hints } = reader({ 'crosschain/swaps': swaps('../../x', null, 7, `${A}?a=b`, 'zs1abc') });
    expect(await hints()).toEqual([]);
    expect(asked).toHaveLength(1);
  });
  test.each([[{}], [{ data: null }], [{ data: { swaps: 'x' } }], [null], [[]]])('an answer of another shape throws: %j', async (answer) => {
    await expect(reader({ 'crosschain/swaps': answer }).hints()).rejects.toThrow();
  });
  test('an error of the service throws', async () => {
    await expect(reader({}).hints()).rejects.toThrow('404');
  });
});
