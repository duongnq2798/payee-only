import { formatZatoshi } from '@zecpay/core';
import { parseUnits } from 'viem';
import { describe, expect, test } from 'vitest';
import { clock, day, inUsdt, inZec, moment, shortHex, usdt, zec } from '../src/format.js';

const at = (iso: string): number => Date.parse(iso);
/** With the spaces at which no line breaks. */
const fixed = (text: string): string => text.replaceAll(' ', '\u00a0');

describe('an amount in USDT', () => {
  test.each([
    [0n, '0.00'],
    [1n, '0.000000000000000001'],
    [10n ** 17n, '0.10'],
    [48_500000000000000000n, '48.50'],
    [500n * 10n ** 18n, '500.00'],
    [123456789_123456789123456789n, '123456789.123456789123456789'],
    [1234567n * 10n ** 18n, '1234567.00'],
    [999_999999999999999999n, '999.999999999999999999'],
  ])('%s', (v, text) => {
    expect(usdt(v)).toBe(text);
    expect(inUsdt(v)).toBe(fixed(`${text} USDT`));
    // What is copied by hand is the amount itself: nothing was rounded, and no separator is in the way.
    expect(parseUnits(usdt(v), 18)).toBe(v);
  });
});

describe('an amount in ZEC keeps its value', () => {
  test.each([
    ['0.06920000', '0.0692'],
    ['1.00000000', '1'],
    ['0.00000000', '0'],
    ['0.00000001', '0.00000001'],
    ['10', '10'],
    ['100.10', '100.1'],
    ['21000000.00000000', '21000000'],
    ['', ''],
    ['about 1.50', 'about 1.50'],
    ['1.50.20', '1.50.20'],
    ['1e3', '1e3'],
  ])('%j', (text, shown) => expect(zec(text)).toBe(shown));

  test('of every size the core writes', () => {
    for (const zat of [0n, 1n, 10n, 6_920_000n, 100_000_000n, 1_000_000_000n, 123_456_789_012n]) {
      expect(Number(zec(formatZatoshi(zat)))).toBe(Number(zat) / 1e8);
      expect(inZec(zat)).toBe(fixed(`${zec(formatZatoshi(zat))} ZEC`));
    }
  });
});

describe('a time is in UTC and in our own words', () => {
  test.each([
    ['2027-01-05T12:00:00Z', '5 Jan 2027, 12:00 UTC'],
    ['2028-02-29T23:59:59.999Z', '29 Feb 2028, 23:59 UTC'],
    ['2026-12-31T23:59:59Z', '31 Dec 2026, 23:59 UTC'],
    ['2027-01-01T00:00:00Z', '1 Jan 2027, 00:00 UTC'],
    ['2026-07-01T01:30:00+07:00', '30 Jun 2026, 18:30 UTC'],
  ])('%s', (iso, text) => {
    // A line may end between the day and the time, and nowhere else.
    const [date = '', time = ''] = text.split(', ');
    expect(moment(at(iso))).toBe(`${fixed(date)}, ${fixed(time)}`);
    expect([day(at(iso)), clock(at(iso))]).toEqual([fixed(date), fixed(time)]);
  });
  test('the last second a link may name', () => expect(moment(8_640_000_000_000_000)).toBe(`${fixed('13 Sep 275760')}, ${fixed('00:00 UTC')}`));
});

test.each([
  ['0xb0Ea000000000000000000000000000000829d', '0xb0Ea…829d'],
  [`0x${'ab'.repeat(32)}`, '0xabab…abab'],
  ['0x1234567890', '0x1234567890'],
  ['0x12345678901', '0x1234…8901'],
  ['', ''],
])('%s in short is %s', (text, short) => expect(shortHex(text)).toBe(short));
