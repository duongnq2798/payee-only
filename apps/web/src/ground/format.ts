// Amounts, times and addresses as a person reads them. What the sessions write into their own sentences comes from them, so
// that a number looks the same in a sentence and beside it.
import { SIMULATION_PREFIX } from '@payeeonly/session';

export { clock, day, inUsdt, inZec, moment, shortHex, usdt, zec } from '@payeeonly/session/format';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const count = (ms: number, unit: number, name: string): string => {
  const n = Math.floor(ms / unit);
  return `${n} ${name}${n === 1 ? '' : 's'}`;
};

/**
 * "45 seconds", "8 minutes", "1 hour 5 minutes", "2 days". Rounded down: nobody is told that more time is left, or that
 * more has passed, than is true. A span below zero (a clock that was set back) is none.
 */
export function span(ms: number): string {
  if (!(ms >= SECOND)) return 'less than a second';
  if (ms < MINUTE) return count(ms, SECOND, 'second');
  if (ms < HOUR) return count(ms, MINUTE, 'minute');
  const [whole, rest] = ms < DAY ? [count(ms, HOUR, 'hour'), count(ms % HOUR, MINUTE, 'minute')] : [count(ms, DAY, 'day'), count(ms % DAY, HOUR, 'hour')];
  return rest.startsWith('0 ') ? whole : `${whole} ${rest}`;
}

/** ["0xb0Ea", "289C", …]: the whole text in pieces of four, to compare by eye. A leading 0x stands with the first piece. */
export const groups = (text: string): string[] => text.match(/^0x.{1,4}|.{1,4}/g) ?? [];

/**
 * The reference as a person reads it. In a simulated world it starts with a mark that no real page accepts, and there the
 * band over the page says the same. Without a reference only that mark is left, without its space, and this is empty. A real
 * page shows a reference exactly as it is.
 */
export function shownReference(reference: string, simulated: boolean): string {
  if (!simulated) return reference;
  if (reference === SIMULATION_PREFIX.trimEnd()) return '';
  return reference.startsWith(SIMULATION_PREFIX) ? reference.slice(SIMULATION_PREFIX.length) : reference;
}
