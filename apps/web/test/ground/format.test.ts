import { SIMULATION_PREFIX } from '@payeeonly/session';
import { describe, expect, test } from 'vitest';
import { groups, shownReference, span } from '../../src/ground/format.ts';

describe('a span is for people', () => {
  const [s, m, h, d] = [1000, 60_000, 3_600_000, 86_400_000];
  test.each([
    [0, 'less than a second'],
    [-5 * m, 'less than a second'],
    [Number.NaN, 'less than a second'],
    [999, 'less than a second'],
    [s, '1 second'],
    [59 * s + 999, '59 seconds'],
    [m, '1 minute'],
    [8 * m + 59 * s, '8 minutes'],
    [h, '1 hour'],
    [h + 5 * m, '1 hour 5 minutes'],
    [h + 59 * s, '1 hour'],
    [2 * h + m, '2 hours 1 minute'],
    [d - 1, '23 hours 59 minutes'],
    [d, '1 day'],
    [d + 59 * m, '1 day'],
    [2 * d, '2 days'],
    [90 * d + 3 * h, '90 days 3 hours'],
    [100_000_000 * d, '100000000 days'],
  ])('%d ms', (ms, text) => expect(span(ms)).toBe(text));
});

test('an address is whole where it is compared, in pieces of four', () => {
  const payee = '0xb0Ea289CBD32aD4c1d9F9d2Dc0F0B4c1BdD9829d';
  expect(groups(payee)).toEqual(['0xb0Ea', '289C', 'BD32', 'aD4c', '1d9F', '9d2D', 'c0F0', 'B4c1', 'BdD9', '829d']);
  expect(groups('t1abcdefg')).toEqual(['t1ab', 'cdef', 'g']);
  expect(groups('0x')).toEqual(['0x']);
  expect(groups('')).toEqual([]);
  expect(groups(payee).join('')).toBe(payee);
});

describe('the mark of a simulated reference', () => {
  test('is left out under the band that says the same', () => expect(shownReference(`${SIMULATION_PREFIX}Logo design`, true)).toBe('Logo design'));
  test('is shown on a real page: such a request is refused there, and the reader sees why', () => expect(shownReference(`${SIMULATION_PREFIX}Logo design`, false)).toBe(`${SIMULATION_PREFIX}Logo design`));
  test('is all there is when nobody wrote a reference, and then nothing is shown', () => {
    expect(shownReference(SIMULATION_PREFIX.trimEnd(), true)).toBe('');
    expect(shownReference(SIMULATION_PREFIX.trimEnd(), false)).toBe(SIMULATION_PREFIX.trimEnd());
  });
  test('is taken off once, and only at the start', () => {
    expect(shownReference(`${SIMULATION_PREFIX}${SIMULATION_PREFIX}x`, true)).toBe(`${SIMULATION_PREFIX}x`);
    expect(shownReference(`x ${SIMULATION_PREFIX}`, true)).toBe(`x ${SIMULATION_PREFIX}`);
    expect(shownReference('Logo design', true)).toBe('Logo design');
  });
});
