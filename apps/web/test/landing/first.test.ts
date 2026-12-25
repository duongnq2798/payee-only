// The first view shows values that were worked out beforehand (src/landing/first.ts). Here the app works them out again.
import { expect, test } from 'vitest';
import { LINK_REFUSED, TEXTS } from '@payeeonly/session';
import { CHECKS, FIRST, NOT_CHECKED, NOT_PAID, OTHER_PAYEE, PAID, REFUSED, SEEN, WRONG_CHARACTER } from '../../src/landing/first.ts';
import { TYPED } from '../../src/landing/run.ts';
import { look } from '../../src/landing/look.ts';
import type { ShownReceipt } from '../../src/landing/run.ts';
import { bandOf } from '../../src/shared/Everyone.tsx';
import { checksOf } from '../../src/shared/SixChecks.tsx';
import { played } from './played.ts';

test('the terms of the example', () => expect(FIRST).toEqual(look(TYPED)));
test('one character that is wrong', () => {
  expect(look({ ...TYPED, payee: WRONG_CHARACTER.address }).problems).toEqual({ payee: WRONG_CHARACTER.text });
  expect([...WRONG_CHARACTER.address].filter((c, i) => c !== TYPED.payee[i])).toHaveLength(1);
});
test('the six checks', () => expect(CHECKS).toEqual(checksOf(null).map((c) => c.what)));
test('what everyone can see before anything has happened', () => {
  expect(NOT_PAID).toEqual({ title: 'Everyone will see', facts: bandOf({ payment: null })?.cells });
  expect(bandOf({ payment: null })?.title).toBe(NOT_PAID.title);
  expect(NOT_CHECKED).toEqual({ title: bandOf({ receipt: null })?.title, facts: bandOf({ receipt: null })?.cells });
});
test('what is refused is said in the sentences of the sessions', () => {
  expect(REFUSED).toEqual({ price: TEXTS.PRICE_MOVED(), asked: TEXTS.NOT_NOW(false, false), hidden: LINK_REFUSED.REFERENCE_HIDDEN_CHARACTER });
});
test('the other payee differs in the last digit only', () => {
  const [a, b] = [TYPED.payee.toLowerCase(), OTHER_PAYEE.toLowerCase()];
  expect([b.slice(0, -1), b.at(-1) === a.at(-1)]).toEqual([a.slice(0, -1), false]);
  expect(look({ ...TYPED, payee: OTHER_PAYEE }).problems).toEqual({});
});
test('the receipt of the example: what the six checks say, and what everyone sees', async () => {
  let receipt: ShownReceipt | null = null;
  const example = played((now) => void (receipt = now.receipt ?? receipt));
  // The same terms again: the checks run over the receipt as it is.
  expect(await example.cheat(TYPED)).toEqual(PAID);
  example.stop();
  const { title, facts } = (receipt as ShownReceipt | null)?.band ?? NOT_PAID;
  expect(title).toBe('Everyone can see');
  // `when` is for a fact that is not there yet.
  expect(facts.map(({ when: _, ...fact }) => fact)).toEqual(SEEN);
});
