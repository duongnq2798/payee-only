// The first view shows values that were worked out beforehand (src/landing/first.ts). Here the app works them out again.
import { expect, test } from 'vitest';
import { CHECKS, FIRST, OTHER_PAYEE, PAID, SEEN } from '../../src/landing/first.ts';
import { TYPED } from '../../src/landing/run.ts';
import { START, draftOf, look } from '../../src/landing/look.ts';
import { WRONG_CHARACTER } from '../../src/landing/stages.ts';
import { bandOf } from '../../src/shared/Everyone.tsx';
import { checksOf } from '../../src/shared/SixChecks.tsx';
import { checked, paid } from '../../src/shared/stages.ts';
import { played } from './played.ts';

test('the terms of the example', () => expect(FIRST).toEqual(look(TYPED)));
test('one character that is wrong in the address of the payee is refused, and says why', () => {
  const { problems, address } = look({ ...TYPED, payee: WRONG_CHARACTER });
  expect(problems).toEqual({ payee: expect.stringMatching(/^The capital and small letters of this address do not fit together/) });
  expect(address).toBeNull();
  expect([...WRONG_CHARACTER].filter((c, i) => c !== TYPED.payee[i])).toHaveLength(1);
});
test('the six checks', () => expect(CHECKS).toEqual(checksOf(null).map((c) => c.what)));
test('the other payee differs in the last digit only', () => {
  const [a, b] = [TYPED.payee.toLowerCase(), OTHER_PAYEE.toLowerCase()];
  expect([b.slice(0, -1), b.at(-1) === a.at(-1)]).toEqual([a.slice(0, -1), false]);
  expect(look({ ...TYPED, payee: OTHER_PAYEE }).problems).toEqual({});
  // The moment of the example is long past for whoever reads it, so "now" would be wrong.
  const early = look({ ...TYPED, expiry: '2027-01-04T09:30' }).problems.expiry?.replaceAll('\u00a0', ' ');
  expect(early).toMatch(/^In this example it is 4 Jan 2027, 09:00 UTC\. /);
  expect(early).not.toContain('now');
});
test('the receipt of the example: what the six checks say', async () => {
  const example = played();
  // The same terms again: the checks run over the receipt as it is.
  expect(await example.cheat(TYPED)).toEqual(PAID);
  example.stop();
});
test('the receipt of the example: what everyone sees', async () => {
  const last = (await checked(await paid({ startsAt: START, draft: draftOf(TYPED) }))).at(-1) ?? null;
  const band = bandOf({ receipt: last });
  expect(band?.title).toBe('Everyone can see');
  // `when` is for a fact that is not there yet.
  expect(band?.cells.map(({ when: _, ...fact }) => fact)).toEqual(SEEN);
});
