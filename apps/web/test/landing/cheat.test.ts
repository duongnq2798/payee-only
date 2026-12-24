import { expect, test } from 'vitest';
import { cheatView, type CheatSnapshot } from '../../src/landing/cheat.ts';
import { TYPED } from '../../src/landing/hero.ts';
import { look } from '../../src/landing/look.ts';
import { CHEATS } from '../../src/landing/stages.ts';

const made = new Map<string, CheatSnapshot>(await Promise.all(CHEATS.map(async ({ name, make }) => [name, await make()] as const)));

test.each([
  ['cheat', 'waiting', 'Not checked yet'],
  ['cheat-same', 'waiting', 'Nothing is changed yet'],
  ['cheat-wrong', 'waiting', 'Not checked yet'],
  ['cheat-checking', 'now', 'Checking'],
  ['cheat-refused', 'refused', 'Not verifiable'],
  ['cheat-failed', 'unknown', 'Could not load'],
])('%s', (name, mark, word) => {
  const view = cheatView(made.get(name)!);
  expect([view.mark, view.word]).toEqual([mark, word]);
  expect(view.by === null).toBe(name !== 'cheat-refused');
  expect(view.problem === null).toBe(name !== 'cheat-wrong');
});

test('the same amount in another writing is no change', () => {
  const word = (typed: string): string => cheatView({ typed, looked: look({ ...TYPED, amount: typed }), said: false, at: 'untouched', receipt: null }).word;
  expect(word('48.5')).toBe('Nothing is changed yet');
  expect(word('48.51')).toBe('Not checked yet');
});
