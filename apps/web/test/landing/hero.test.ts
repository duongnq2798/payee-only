import { describe, expect, test } from 'vitest';
import { EXAMPLE, makeRequest } from '../../src/example/example.ts';
import { WRONG_CHARACTER } from '../../src/landing/first.ts';
import { TYPED, heroView, saidOf, type HeroSnapshot } from '../../src/landing/hero.ts';
import { SALT, START, draftOf, look } from '../../src/landing/look.ts';
import { HEROES } from '../../src/landing/stages.ts';
import { stagedWorld } from '../../src/shared/stages.ts';

const made = new Map<string, HeroSnapshot>(await Promise.all(HEROES.map(async ({ name, make }) => [name, await make()] as const)));
const of = (name: string): HeroSnapshot => {
  const s = made.get(name);
  if (!s) throw new Error(name);
  return s;
};

// name, title, state, the button, what it does, its kind, and its word while it is busy
const TABLE: ReadonlyArray<[string, string, string | null, string, string, string, string | null]> = [
  ['request', 'New request', null, 'Fix the terms', 'fix', 'ink', null],
  ['request-typed', 'New request', null, 'Fix the terms', 'fix', 'ink', null],
  ['request-loading', 'New request', null, 'Fix the terms', 'fix', 'ink', 'Checking'],
  ['request-wrong', 'New request', null, 'Fix the terms', 'fix', 'ink', null],
  ['request-fixed', 'Request', 'Terms fixed', 'Pay from shielded ZEC', 'pay', 'public', null],
  ['payment-loading', 'Request', null, 'Pay from shielded ZEC', 'pay', 'public', null],
  ['payment-ready', 'Request', null, 'Pay from shielded ZEC', 'pay', 'public', null],
  ['payment-wallet', 'Request', 'At the wallet', 'Pay from shielded ZEC', 'pay', 'public', 'Paying'],
  ['payment-sent', 'Request', 'Sent', 'Pay from shielded ZEC', 'pay', 'public', 'Paying'],
  ['payment-seen', 'Request', 'Seen on Zcash', 'Pay from shielded ZEC', 'pay', 'public', 'Paying'],
  ['payment-converting', 'Request', 'Converting', 'Pay from shielded ZEC', 'pay', 'public', 'Paying'],
  ['payment-arrived', 'Request', 'Arrived', 'Pay from shielded ZEC', 'pay', 'public', 'Paying'],
  ['payment-settled', 'Request', 'Settled', 'Check the receipt', 'check', 'ink', null],
  ['receipt-checking', 'Receipt', 'Checking', 'Start again', 'again', 'outline', 'Checking'],
  ['receipt-done', 'Receipt', '6 of 6 pass', 'Start again', 'again', 'outline', null],
  ['failed', 'Request', 'Could not load', 'Try again', 'retry', 'ink', null],
];

describe('what stands on the sheet', () => {
  test('the table has every state', () => expect(TABLE.map(([name]) => name)).toEqual([...made.keys()]));
  test.each(TABLE)('%s', (name, title, state, text, press, kind, busy) => {
    const view = heroView(of(name));
    expect([view.title, view.state?.word ?? null, view.action.text, view.action.press, view.action.kind, view.action.busy]).toEqual([title, state, text, press, kind, busy]);
  });
});

// What a reader hears of each state. The busy word of the button is said by the button.
const HEARD: Record<string, string | null> = {
  'request-fixed': 'Terms fixed',
  'payment-wallet': 'At the wallet',
  'payment-sent': 'Sent',
  'payment-seen': 'Seen on Zcash',
  'payment-converting': 'Converting',
  'payment-arrived': 'Arrived',
  'payment-settled': 'Settled',
  'receipt-done': '6 of 6 pass. Paid on time from shielded funds',
  failed: 'Could not load',
};
test.each(TABLE.map(([name]) => name))('what is read out: %s', (name) => expect(saidOf(of(name))).toBe(HEARD[name] ?? null));

describe('what is wrong with the fields', () => {
  const wrong = { ...TYPED, amount: '0', payee: WRONG_CHARACTER.address };
  test('is not said while somebody types', () => expect(heroView({ ...of('request'), typed: wrong, looked: look(wrong) }).problems).toEqual({}));
  test('is said when the field is left', () => expect(Object.keys(heroView(of('request-wrong')).problems).sort()).toEqual(['amount', 'payee']));
  test('leaves no address', () => expect(of('request-wrong').looked?.address).toBeNull());
});

describe('the example', () => {
  test('is the same as on the other pages', () => {
    expect(draftOf(TYPED)).toEqual({ ...EXAMPLE, expiry: Date.UTC(2027, 0, 5, 12) / 1000 });
  });
  test('every field changes the address', () => {
    const others = [{ reference: 'Server rent, Januar' }, { amount: '48.51' }, { payee: '0x000000000000000000000000000000000000dEaD' }, { expiry: '2027-01-05T12:01' }];
    const addresses = [{}, ...others].map((x) => look({ ...TYPED, ...x }).address);
    expect(addresses).not.toContain(null);
    expect(new Set(addresses).size).toBe(5);
  });
  test('the address of the first view is the one that the app makes from the same terms and salt', async () => {
    const at = stagedWorld(START);
    const facts = await makeRequest({ ...at, ports: { ...at.ports, salt: () => SALT } }, draftOf(TYPED));
    expect(look(TYPED).address).toBe(facts.invoiceAddress);
  });
});
