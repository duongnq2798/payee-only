import { describe, expect, test } from 'vitest';
import { cents, cheatView, days, otherPayee, type CheatSnapshot } from '../../src/landing/cheat.ts';
import { FIRST, PAID } from '../../src/landing/first.ts';
import { look } from '../../src/landing/look.ts';
import { TYPED } from '../../src/landing/run.ts';
import { CHEATS, paidVerdict } from '../../src/landing/stages.ts';
import { played } from './played.ts';

const made = new Map<string, CheatSnapshot>(await Promise.all(CHEATS.map(async ({ name, make }) => [name, await make()] as const)));

const PASS = 'Paid on time from shielded funds';
// name, state, mark, headline, whether an answer is still to come
const TABLE: ReadonlyArray<[string, string, string, string, boolean]> = [
  ['cheat', 'paid', 'done', PASS, false],
  ['cheat-same', 'paid', 'done', PASS, false],
  ['cheat-loading', 'checking', 'now', 'Checking the changed receipt', true],
  ['cheat-checking', 'checking', 'now', 'Checking the changed receipt', true],
  ['cheat-amount', 'refused', 'refused', 'Not verifiable', false],
  ['cheat-payee', 'refused', 'refused', 'Not verifiable', false],
  ['cheat-expiry', 'refused', 'refused', 'Not verifiable', false],
  ['cheat-again', 'refused', 'refused', 'Not verifiable', true],
  ['cheat-wrong', 'problem', 'waiting', 'Nothing to check', false],
  ['cheat-early', 'problem', 'waiting', 'Nothing to check', false],
  ['cheat-failed', 'failed', 'unknown', 'Could not load', false],
];
test('the table has every state', () => expect(TABLE.map(([name]) => name)).toEqual([...made.keys()]));
test.each(TABLE)('%s', (name, state, mark, headline, busy) => {
  const view = cheatView(made.get(name)!);
  expect([view.state, view.mark, view.headline, view.busy]).toEqual([state, mark, headline, busy]);
  expect(view.wrong).toBe(name === 'cheat-wrong');
  // Only what the checks passed is shown as open.
  if (state === 'paid') expect(view.path.checks).toEqual(PAID.checks);
  if (state === 'refused') expect(Object.values(view.path.checks ?? {})).toContain('fail');
  if (state === 'problem' || state === 'failed') expect(view.path.checks).toEqual({});
});

test('only the term that was changed is marked', () => {
  const marked = (name: string): string[] => Object.entries(cheatView(made.get(name)!).changed).flatMap(([term, is]) => (is && term !== 'any' ? [term] : []));
  expect(['cheat', 'cheat-same', 'cheat-amount', 'cheat-payee', 'cheat-expiry', 'cheat-wrong', 'cheat-early'].map(marked)).toEqual([[], [], ['amount'], ['payee'], ['expiry'], ['amount'], ['expiry']]);
});

test('the verdict on the example is that of the checks', async () => {
  const { address: _, ...known } = PAID;
  expect(await paidVerdict()).toMatchObject(known);
});

describe('one changed term, through the checks of the app', async () => {
  const example = played();
  test.each([
    ['amount', { amount: '48.51' }],
    ['payee', { payee: otherPayee(TYPED.payee) }],
    ['expiry', { expiry: days(TYPED.expiry, 1) }],
  ])('%s', async (_, change) => {
    const typed = { ...TYPED, ...change };
    const looked = look(typed);
    const verdict = await example.cheat(typed);
    expect(verdict.address).toBe(looked.address);
    expect(verdict.address).not.toBe(FIRST.address);
    const view = cheatView({ typed, looked, verdict, failed: false });
    expect([view.state, view.busy, view.path.address, view.path.paidTo]).toEqual(['refused', false, looked.address, FIRST.address]);
    expect(view.why).toMatch(/^Refused by this check: /);
  });
});

test('the steps of the three terms', () => {
  expect([cents('48.50', 1), cents('48.5', -1), cents('0', -1), cents('much', 1), cents('', -1)]).toEqual(['48.51', '48.49', '0.00', '48.50', '48.50']);
  expect([days('2027-01-05T12:00', 1), days('2027-01-05T12:00', -1), days('2027-01-31T12:00', 1)]).toEqual(['2027-01-06T12:00', '2027-01-04T12:00', '2027-02-01T12:00']);
  expect(otherPayee(otherPayee(TYPED.payee))).toBe(TYPED.payee);
});
