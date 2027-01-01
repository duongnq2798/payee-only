// "One cent more is another address" as rules: a term of a receipt that was paid is changed, and the six checks run again. From the
// terms and what the checks said to the words and what can be pressed. Nothing here knows the checks: play.ts does.
import type { CheckWords } from '@payeeonly/session';
import { day } from '../ground/format.ts';
import type { MarkState } from '../kit/index.ts';
import { GATE_NAMES } from '../path/index.ts';
import { FIRST, OTHER_PAYEE } from './first.ts';
import { TYPED, type Looked, type Typed } from './run.ts';

/** What the checks said of a receipt. */
export interface Verdict {
  /** The address that its terms give. */
  address: string;
  headline: string;
  checks: Record<CheckWords['id'], CheckWords['status']>;
  /** The check that refuses it, and what it found. */
  by: { id: CheckWords['id']; found: string } | null;
}

export interface CheatSnapshot {
  /** The terms of the example, with what was changed in them. */
  typed: Typed;
  /** The rules of the app about them, and their address. Null: the rules are still on their way to this page. */
  looked: Looked | null;
  /** The last answer of the checks. It can be about the terms before these. */
  verdict: Verdict;
  failed: boolean;
}

export interface CheatView {
  state: 'paid' | 'refused' | 'checking' | 'problem' | 'failed';
  mark: MarkState;
  headline: string;
  why: string;
  /** What a reader hears of it: what was changed, and what that makes. Two presses are never the same sentence. */
  said: string;
  /** The checks have not answered for the terms that stand there now. */
  busy: boolean;
  /** The field of the amount holds something that is no amount for a request. */
  wrong: boolean;
  changed: { amount: boolean; payee: boolean; expiry: boolean; any: boolean };
}

const CENT = 100;
const DAY = 86_400_000;

/** One cent more or less. From a text that is no amount it goes back to the amount of the example. */
export const cents = (typed: string, by: 1 | -1): string => {
  const now = /^\d{1,9}(?:\.\d*)?$/.test(typed.trim()) ? Math.round(Number(typed) * CENT) : NaN;
  return Number.isNaN(now) ? TYPED.amount : (Math.max(0, now + by) / CENT).toFixed(2);
};
export const days = (typed: string, by: 1 | -1): string => new Date(Date.parse(`${typed}Z`) + by * DAY).toISOString().slice(0, 16);
export const otherPayee = (typed: string): string => (typed === TYPED.payee ? OTHER_PAYEE : TYPED.payee);

type Unsaid = Omit<CheatView, 'said'>;

export function cheatView(s: CheatSnapshot): CheatView {
  const v = viewOf(s);
  const { amount, payee, expiry } = v.changed;
  const what = [amount && `${s.typed.amount} USDT`, payee && 'Another payee', expiry && `Expires ${day(Date.parse(`${s.typed.expiry}Z`))}`, v.headline, v.why];
  // The name of the check is enough to hear. What it found stands there to read.
  return { ...v, said: what.filter(Boolean).join('. ').replace(/(Refused by this check: [^.]+\.).*/, '$1') };
}

function viewOf({ typed, looked, verdict, failed }: CheatSnapshot): Unsaid {
  const address = looked?.address ?? null;
  const changed = {
    // "48.5" is the same amount. Without right terms there is only the text.
    amount: looked?.amount ? looked.amount !== FIRST.amount : typed.amount !== TYPED.amount,
    payee: typed.payee !== TYPED.payee,
    expiry: typed.expiry !== TYPED.expiry,
    any: typed.amount !== TYPED.amount || typed.payee !== TYPED.payee || typed.expiry !== TYPED.expiry,
  };
  const base = { busy: false, wrong: false, changed };
  const problem = looked && (looked.problems.amount ?? looked.problems.expiry ?? looked.problems.payee);
  if (failed) {
    return { ...base, state: 'failed', mark: 'unknown', headline: 'Could not load', why: 'The checks did not load. Check your internet connection, then change a term again.' };
  }
  if (problem) {
    return { ...base, wrong: looked.problems.amount !== undefined, state: 'problem', mark: 'waiting', headline: 'Nothing to check', why: problem };
  }
  const { headline, by } = verdict;
  // What the checks said before stays until they answer.
  const busy = address !== verdict.address;
  // One refusal follows the other: between them other words would only flicker.
  if (by) return { ...base, busy, state: 'refused', mark: 'refused', headline, why: `Refused by this check: ${GATE_NAMES[by.id]}. ${by.found}` };
  if (busy) return { ...base, busy, state: 'checking', mark: 'now', headline: 'Checking the changed receipt', why: 'It goes through the same six checks as the real one.' };
  return { ...base, state: 'paid', mark: 'done', headline, why: 'All six checks pass. Change a term, and see where it breaks.' };
}
