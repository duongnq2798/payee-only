// Amounts, times and addresses as a person reads them, for the sessions and for the screens. Month names and time zone
// are this file's own and not the browser's: a page that was rendered elsewhere and the first render must agree.
import { USDT_DECIMALS, formatZatoshi } from '@zecpay/core';
import { formatUnits } from 'viem';

/** "48.50": at least two decimals, never rounded. No separators between the thousands, because an amount is copied by hand. */
export function usdt(v: bigint): string {
  const [whole, part = ''] = formatUnits(v, USDT_DECIMALS).split('.');
  return `${whole}.${part.padEnd(2, '0')}`;
}

/** "0.06920000" is "0.0692": the same value without the zeros at its end. A text that is no decimal number stays as it is. */
export const zec = (text: string): string => (/^\d+\.\d+$/.test(text) ? text.replace(/\.?0+$/, '') : text);

/** A space at which no line breaks: a number stands beside its unit, and a day beside its month. */
const NEXT_TO = '\u00a0';
/** "48.50 USDT" */
export const inUsdt = (v: bigint): string => `${usdt(v)}${NEXT_TO}USDT`;
/** "0.0692 ZEC" */
export const inZec = (zat: bigint): string => `${zec(formatZatoshi(zat))}${NEXT_TO}ZEC`;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number): string => String(n).padStart(2, '0');

/** "5 Jan 2027", in UTC. */
export function day(ms: number): string {
  const d = new Date(ms);
  return [d.getUTCDate(), MONTHS[d.getUTCMonth()], d.getUTCFullYear()].join(NEXT_TO);
}

/** "12:00 UTC" */
export function clock(ms: number): string {
  const d = new Date(ms);
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}${NEXT_TO}UTC`;
}

/** "5 Jan 2027, 12:00 UTC" */
export const moment = (ms: number): string => `${day(ms)}, ${clock(ms)}`;

/** "0xb0Ea…829d", for an address, an id or a hash that is named and not compared. */
export const shortHex = (text: string): string => (text.length > 12 ? `${text.slice(0, 6)}…${text.slice(-4)}` : text);

/** An error text as a part of a sentence that has its own end. */
export const withoutStop = (t: string): string => t.replace(/\.$/, '');
