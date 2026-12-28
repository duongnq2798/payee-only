// What stands on the page, from what was read. Rules only; the screen draws them.
import type { ReceiptSnapshot } from '@payeeonly/session';
import { inUsdt, inZec } from '../ground/format.ts';
import type { MarkState } from '../kit/mark.tsx';
import { receiptView } from '../receipt/view.ts';
import type { Level } from './read.ts';

const ZAT = 100_000_000n;
/** "142,496 ZEC": whole ZEC, rounded down. */
export const wholeZec = (zat: bigint): string => `${(zat / ZAT).toLocaleString('en-US')}\u00a0ZEC`;
/** "+385 ZEC" */
export function changeOf(day: readonly Level[]): string {
  const [first, last] = [day[0], day.at(-1)];
  if (first === undefined || last === undefined) return '';
  const change = last.zat - first.zat;
  return change < 0n ? `\u2212${wholeZec(-change)}` : `+${wholeZec(change)}`;
}

export interface Scale {
  /** From 0 at the lower edge to 1 at the upper one. */
  at(value: number): number;
  ticks: number[];
}
const STEPS = [1, 2, 2.5, 5, 10];
/** Whole, round numbers around the values, `most` lines at the most. */
export function scaleOf(values: readonly number[], most = 4): Scale {
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const rough = Math.max(high - low, 1) / (most - 1);
  const power = 10 ** Math.floor(Math.log10(rough));
  for (const step of [...STEPS, 20].map((s) => s * power)) {
    const [from, to] = [Math.floor(low / step) * step, Math.ceil(high / step) * step];
    const count = Math.round((to - from) / step);
    if (!Number.isInteger(step) || step < rough * 0.999 || count > most) continue;
    const lines = Math.max(count, 1);
    return { at: (v) => (v - from) / (lines * step), ticks: Array.from({ length: lines + 1 }, (_, i) => from + i * step) };
  }
  throw new Error('no scale fits');
}

export interface ReceiptRow {
  /** On time, in full and from shielded funds, with both Zcash sources: only this counts as passed, and only this is gold. */
  passed: boolean;
  amount: string | null;
  zec: string | null;
  seconds: number | null;
  mark: MarkState;
  word: string;
}
/** Everything in the row is an answer to a question of this page. Null: it is not known yet, or nobody said. */
export function rowOf(receipt: ReceiptSnapshot | null): ReceiptRow {
  const facts = receipt?.check.at === 'done' ? receipt.check.publicFacts : null;
  const sent = facts?.sent.at === 'yes' ? facts.sent : null;
  const arrived = facts?.arrived.at === 'yes' ? facts.arrived : null;
  const { verdict } = receiptView(receipt, { now: null, settles: 'no' });
  return {
    passed: receipt?.check.at === 'done' && receipt.check.result.verdict.code === 'PAID_ON_TIME_SHIELDED',
    amount: arrived ? inUsdt(arrived.amount) : null,
    zec: sent?.zat == null ? null : inZec(sent.zat),
    seconds: sent?.time == null || arrived?.time == null ? null : Math.round((arrived.time - sent.time) / 1000),
    mark: verdict?.mark ?? 'waiting',
    // The receipt page has room for the reasons. Here the word itself says that a service was silent, not the payment wrong.
    word: verdict === null ? 'Waiting' : verdict.mark === 'unknown' ? 'No answer yet' : verdict.headline,
  };
}
