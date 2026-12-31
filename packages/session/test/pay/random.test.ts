// Short random runs against the payer's session: presses, wallet answers of every kind at every moment, reloads, a second
// tab, a store that fails, a route, a bridge and two chains that fail or change, clock jumps, giving up, typed ids, forgetting. The
// rules are checked inside the fake wallet, at the moment it is asked (arena.ts). A run is named by its seed (runs.ts).
import { beforeAll, describe, expect, test } from 'vitest';
import { done, found, run, type Kind } from './runs.js';

/** Runs of each kind. To look further, raise the numbers and the time below: the seeds of a kind go on from the ones before. */
const RUNS: Record<Kind, number> = { plain: 300, 'store-fails': 200, 'clock-jumps': 150, 'data-cleared': 250, silent: 300, expired: 200, 'second-open': 150, 'by-hand': 100, 'other-wallet': 300 };

beforeAll(async () => {
  let seed = 1;
  for (const kind of ALL) for (let i = 0; i < RUNS[kind]; i++) await run(kind, seed++);
}, 300_000);

/** The runs in which a rule broke, the first three of them told. */
const against = (rule: string, kinds: readonly Kind[]): string[] => {
  const list = found.filter((f) => f.rule === rule && kinds.includes(f.kind));
  return list.slice(0, 3).map((f) => `${list.length} times, seed ${f.seed} (${f.kind}): ${f.what} << ${f.story}`);
};
const ALL = Object.keys(RUNS) as Kind[];

test('the runs reach what they are meant to reach', () => {
  expect(done.runs).toBe(Object.values(RUNS).reduce((a, b) => a + b));
  // Payments, second payments of one request, ids, attempts given up and payments forgotten all happen often.
  expect(done.asks).toBeGreaterThan(done.runs / 2);
  for (const n of [done.twice, done.ids, done.gaveUp]) expect(n).toBeGreaterThan(100);
  expect(done.forgotten).toBeGreaterThan(10);
  // Payments past a bridge that stands still, and payments given up while only the bridge could say something.
  expect(done.paidWhileStill).toBeGreaterThan(50);
  expect(done.gaveUpByBridge).toBeGreaterThan(5);
  // Payments after a transaction whose id was named and that nobody knew in time.
  expect(done.paidAfterExpired).toBeGreaterThan(15);
  // Ids that the payer typed, payments that the wallet sent a second time, payments in a block, and those that no block took.
  for (const n of [done.typed, done.again, done.mined, done.expired]) expect(n).toBeGreaterThan(50);
  // Screens that show an earlier payment, ids of such a one that the payer typed, and declines of what the payer had sent by hand.
  expect(done.showedEarlier).toBeGreaterThan(100);
  for (const n of [done.typedEarlier, done.declinedByHand]) expect(n).toBeGreaterThan(5);
  // Payers who said that another wallet has paid, and those who took it back.
  for (const n of [done.said, done.tookBack]) expect(n).toBeGreaterThan(100);
});

describe('at the moment the wallet is asked', () => {
  test.each([
    'M1 stored before the wallet is asked, as the only open attempt',
    'M1 once per deposit address',
    'M3 address of a quote of this page load',
    'M3 address of a validated quote',
    'M4 amount of the quote',
    'M5 not above what the payer accepted',
    'M5 not above 110 percent',
    'M6 not when the last read of BNB Chain said covered',
    'M3 the quote names the refund address in use',
    'M7 the route was asked in this press about what was given up',
    'M7 what was given up was looked for in this press, and nobody knew of a deposit',
    'M8 the account that was named last is the connected one',
    'M9 enough time by the clock of this computer',
    'M10 the lock is held at the wallet',
    'M16 no payment while another wallet is said to have paid',
    'M13 the bridge was looked at in this press or shortly before it',
    'M13 the press waited for the look',
    'M13 the payer accepted that the bridge stands still',
  ])('%s', (rule) => expect(against(rule, ALL)).toEqual([]));

  test('M2 no payment while another attempt is open, also when the data of the browser was cleared under the page', () => expect(against('M2 no payment while another attempt is open', ALL)).toEqual([]));
  test('M2 no payment after a declined one that public data has shown', () => expect(against('M2 no payment after a declined one that public data has shown', ALL)).toEqual([]));
  test('M7 no payment after an id of an earlier one was named, before nobody knew it in time and the payer gave it up', () => expect(against('no payment after an id of an earlier one was named', ALL)).toEqual([]));
  test('M2 no payment while the record holds a transaction', () => expect(against('M2 no payment while the record holds a transaction', ALL)).toEqual([]));
  test('M9 no quote from the future: the clock was set back since', () => expect(against('M9 no quote that was asked for in the future', ALL)).toEqual([]));
});

describe('all the time', () => {
  test.each(['M10 every write under the lock', 'M11 unreadable data is not overwritten', 'M16 only the payer takes it back, and not once the amount is there', 'M12 no other request while the wallet has the payment', 'M12 no other request while the wallet has a question', 'forget only what came to its end', 'one look at the bridge at a time', 'given up only when nobody knew of a deposit at that moment', 'a payment that was removed does not come back', 'nothing is written again and again'])('%s', (rule) =>
    expect(against(rule, ALL)).toEqual([]));
  test.each(['an id that was named is not lost', 'M11 the app can read what it wrote', 'one screen tells one story'])('%s', (rule) => expect(against(rule, ALL)).toEqual([]));
});

describe('when everybody tells the truth in the end', () => {
  test.each(['in the end the screen names the transaction that went out', 'in the end the payer can give up what never went out', 'in the end the screen names every earlier payment that has an id'])('%s', (rule) =>
    expect(against(rule, ALL)).toEqual([]));
});
