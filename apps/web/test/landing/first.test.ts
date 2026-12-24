// The first view shows values that were worked out beforehand (src/landing/first.ts). Here the app works them out again.
import { expect, test } from 'vitest';
import { CHECKS, FIRST, NOT_CHECKED, NOT_PAID, TENFOLD, WRONG_CHARACTER } from '../../src/landing/first.ts';
import { TYPED } from '../../src/landing/hero.ts';
import { look } from '../../src/landing/look.ts';
import { bandOf } from '../../src/shared/Everyone.tsx';
import { checksOf } from '../../src/shared/SixChecks.tsx';

test('the terms of the example', () => expect(FIRST).toEqual(look(TYPED)));
test('ten times the amount', () => expect(TENFOLD).toEqual(look({ ...TYPED, amount: '485.00' })));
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
