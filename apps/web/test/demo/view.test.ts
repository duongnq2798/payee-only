import { beforeAll, describe, expect, test } from 'vitest';
import type { StageSnapshot } from '../../src/demo/stage.ts';
import { others, payments } from '../../src/demo/stages.ts';
import { TROUBLES } from '../../src/demo/troubles.ts';
import { bandOf, offerOf, sideOf, walletOf } from '../../src/demo/view.ts';

let pay: Awaited<ReturnType<typeof payments>>;
let other: Awaited<ReturnType<typeof others>>;
beforeAll(async () => {
  [pay, other] = await Promise.all([payments(), others()]);
});

/** The stage of a page on which nothing is under way. */
const pageless: Omit<StageSnapshot, 'page'> = { site: 'localhost:5175', question: null, requests: 0, request: null, receipt: null, ended: false, arrived: false, shop: null, on: [], time: 'off', wait: null, filled: false, making: false, failed: false };

/** One line for what stands there: where the tour leads, what the time says, and what the wallet asks. */
function lineOf(s: StageSnapshot): string[] {
  const { tour, time } = bandOf(s.page, s);
  const { wallet, wait, settle, on } = sideOf(s.page, s);
  return [
    tour.map((t) => (t.href ? (t.current ? 'HERE' : t.next ? 'NEXT' : 'link') : t.none ? (t.current ? 'HERE, none' : 'none') : 'unknown')).join(' '),
    time?.press ?? '',
    wallet.at === 'asks' ? wallet.asks : '',
    wait?.press ?? settle?.press ?? '',
    on.join(', '),
  ];
}

test('what stands in the band and beside the sheet', () => {
  const rows = Object.fromEntries([...Object.entries(other), ...Object.entries(pay)].map(([name, s]) => [name, lineOf(s)]));
  expect(rows).toEqual({
    new: ['HERE none none', '', '', '', ''],
    requests: ['HERE none none', '', '', '', ''],
    r: ['link none HERE, none', '', '', '', ''],
    settle: ['HERE link link', '', 'Send this call on BNB Chain?', '', ''],
    open: ['link HERE none', '', '', '', ''],
    connect: ['link HERE none', '', 'Connect to this site?', '', ''],
    asked: ['link HERE none', '', 'Send this payment?', '', ''],
    declining: ['link HERE none', '', 'Send this payment?', '', 'the payer declines'],
    running: ['link HERE link', 'Stop', '', '', ''],
    stopped: ['link HERE link', 'Go on faster', '', '', ''],
    switched: ['link HERE link', 'Stop', '', '', 'the bridge stands still, one Zcash source is down'],
    arrived: ['link HERE NEXT', '', '', 'Settle it as the payee', ''],
    lost: ['link HERE none', '', '', 'Let time run faster', 'the answer of the wallet gets lost'],
    unmined: ['link HERE link', '', '', 'Move the time to 12:00\u00a0UTC', 'no block takes the payment'],
  });
});

describe('the way on after the payment', () => {
  const next = (s: StageSnapshot): Array<string | null> => bandOf(s.page, s).tour.filter((t) => t.next).map((t) => t.href);
  test('the receipt of the payment on the page, and only once it has come to its end', () => {
    expect(next(pay.arrived)).toEqual([expect.stringMatching(/^\/demo\/r#v1\./)]);
    for (const s of [pay.open, pay.asked, pay.running, pay.stopped, pay.lost, pay.unmined, ...Object.values(other)]) expect(next(s)).toEqual([]);
  });
});

test('a payment that has arrived leads to the list, where the payee settles it', () => expect(sideOf('demo/pay', pay.arrived).settle?.href).toBe('/demo/requests'));

test('beside a receipt that is settled nothing is left to come: one gold way, to a real request', () => {
  const { wallet, settle } = sideOf('demo/r', { ...other.settle, page: 'demo/r', question: null }, true);
  expect(wallet).toMatchObject({ says: 'This payment is done. Nothing is left to approve.' });
  expect(settle).toMatchObject({ press: 'Request a payment', href: '/new', gold: true });
  expect(JSON.stringify({ wallet, settle })).not.toMatch(/once|when the payee settles/i);
  expect(sideOf('demo/r', { ...other.r }).settle).toBeNull();
});

describe('the order of the example shop', () => {
  const shop = { ...pageless, page: 'demo/shop' } as const;
  test('on the page of the payer nobody is told to settle it: the shop does, and the way back to it stands there', () => {
    const arrived = sideOf('demo/pay', { ...pay.arrived, shop: 'waits' }).settle;
    expect(arrived).toMatchObject({ says: expect.stringContaining('The shop settles this by itself'), href: '/demo/shop' });
    expect(arrived?.press).not.toMatch(/settle/i);
    // Settled and shipped: the way back stays, also when the page of the payer has not read the record yet.
    for (const s of [pay.arrived, pay.running, { ...pay.arrived, arrived: false }]) expect(sideOf('demo/pay', { ...s, shop: 'shipped' }).settle).toMatchObject({ says: expect.stringContaining('The shop has been paid'), href: '/demo/shop' });
    expect(sideOf('demo/pay', { ...pay.running, shop: 'waits' }).settle).toBeNull();
    expect(sideOf('demo/shop', { ...shop, shop: 'shipped' }).settle).toBeNull();
  });
  test('the payee who asks is the shop there', () => {
    expect(bandOf('demo/pay', { ...pay.open, shop: 'waits' }).tour[0]?.href).toBe('/demo/shop');
    expect(bandOf('demo/pay', pay.open).tour[0]?.href).toBe('/demo/new');
    expect(bandOf('demo/shop', null).tour[0]).toMatchObject({ href: '/demo/shop', current: true });
  });
  test('a part can be paid only while an order waits for its money, and the sentence is that of the button', () => {
    const part = (s: StageSnapshot | null, page: 'demo/shop' | 'demo/pay' = 'demo/shop') => sideOf(page, s).troubles.find((t) => t.id === 'part');
    expect(part(null)?.off).toBe('Order the print first.');
    expect(part({ ...shop, shop: null })?.off).toBe('Order the print first.');
    expect(part({ ...shop, shop: 'shipped' })?.off).toBe('Order the print first.');
    expect(part({ ...shop, shop: 'waits' })).toMatchObject({ off: null, rule: 'The button says so and takes the press away.' });
    expect(part(pay.open, 'demo/pay')).toMatchObject({ off: null, rule: 'The page says what has arrived before anybody pays more.' });
  });
});

describe('two things at once', () => {
  test('a question of the wallet and time to wait for: the question alone', () => {
    expect(sideOf('demo/pay', { ...pay.unmined, question: pay.connect.question })).toMatchObject({ wallet: { at: 'asks' }, wait: null });
  });
  test('an empty list while time runs for a payment of another browser window: both', () => {
    const s = { ...other.requests, time: 'running' } as const;
    expect([bandOf('demo/requests', s).time?.press, offerOf('demo/requests', s).press]).toEqual(['Stop', 'Fill the list with examples']);
  });
  test('an example that failed and is made again: the reason goes only when it is there', () => {
    expect(offerOf('demo/r', { ...other.r, making: true, failed: true })).toMatchObject({ busy: true, failed: expect.stringContaining('could not be made') });
  });
  test('a request and no receipt, or a receipt whose request was taken from the list', () => {
    expect(bandOf('demo/new', { ...pay.running, request: null }).tour.map((t) => [t.href !== null, t.none !== null])).toEqual([[true, false], [false, true], [true, false]]);
  });
});

test('the wallet names what the page tells the person to compare, and the fee as the simulation gives it', () => {
  const asked = walletOf('demo/pay', pay.asked);
  expect(asked).toMatchObject({
    facts: [{ name: 'Amount', value: expect.stringMatching(/^0\.\d+ ZEC$/) }, { name: 'To', value: expect.stringMatching(/^t1/), address: true }],
    also: [{ name: 'Site', value: 'localhost:5175' }, { name: 'From', value: 'shielded funds' }, { name: 'Fee', value: '0.0002 ZEC' }],
  });
  const { question } = pay.asked;
  if (question?.ask !== 'pay') throw new Error('no payment');
  expect(walletOf('demo/pay', { ...pay.asked, question: { ...question, fee: null } })).toMatchObject({ also: [{ name: 'Site' }, { name: 'From' }] });
});

test('the question leaves the checks of a receipt in sight, and says what the resting wallet says for its place', () => {
  const on = (page: 'demo/r' | 'demo/requests') => walletOf(page, { ...other.settle, page });
  expect(on('demo/r')).toMatchObject({ at: 'asks', slim: true });
  expect(on('demo/requests')).toMatchObject({ at: 'asks', slim: false });
  expect(on('demo/r').says).toBe(walletOf('demo/r', other.r).says);
});

test('before the simulation is there nothing leads anywhere, and nothing is offered', () => {
  for (const page of ['demo/new', 'demo/pay', 'demo/r', 'demo/requests', 'demo/shop'] as const) {
    expect(bandOf(page, null).tour.map((t) => t.href)).toEqual([page === 'demo/shop' ? '/demo/shop' : '/demo/new', null, null]);
    expect(sideOf(page, null)).toMatchObject({ wait: null, on: [], wallet: { at: 'idle' } });
  }
});

test('the links are those of this site', () => {
  const [, payer, anyone] = bandOf('demo/pay', pay.running).tour;
  expect([payer?.href, anyone?.href]).toEqual([expect.stringMatching(/^\/demo\/pay#v1\./), expect.stringMatching(/^\/demo\/r#v1\./)]);
});

test('every trouble has a place where it can be seen, and the page of the payer has ten of them', () => {
  expect(TROUBLES.filter((t) => t.on.length === 0)).toEqual([]);
  expect(sideOf('demo/pay', pay.open).troubles.map((t) => t.id)).toEqual(['transparent', 'price', 'declines', 'lost', 'bridge', 'refund', 'unmined', 'part', 'sanctions', 'source']);
  expect(sideOf('demo/shop', null).troubles.map((t) => t.id)).toEqual(['part', 'nodes']);
  for (const t of TROUBLES) expect(t.rule, t.id).toMatch(/^[A-Z].*\.$/);
});
