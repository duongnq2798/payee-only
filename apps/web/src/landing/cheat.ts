// The instrument of the hero as rules: a term of a receipt that was paid is changed, and the six checks run again. From the
// terms and what the checks said to the words, the picture and what can be pressed. Nothing here knows the checks: play.ts does.
import type { CheckWords } from '@payeeonly/session';
import type { MarkState } from '../kit/index.ts';
import { GATE_NAMES, type PaymentPathProps } from '../path/index.ts';
import { FIRST, OTHER_PAYEE, PAID } from './first.ts';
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
  /** The checks have not answered for the terms that stand there now. */
  busy: boolean;
  /** The field of the amount holds something that is no amount for a request. */
  wrong: boolean;
  changed: { amount: boolean; payee: boolean; expiry: boolean; any: boolean };
  path: Pick<PaymentPathProps, 'checks' | 'address' | 'paidTo' | 'words'>;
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

/** Under every gate, while they run. */
const CHECKING = Object.fromEntries(Object.keys(PAID.checks).map((id) => [id, 'Checking'])) as Record<CheckWords['id'], string>;

export function cheatView({ typed, looked, verdict, failed }: CheatSnapshot): CheatView {
  const address = looked?.address ?? null;
  const changed = {
    // "48.5" is the same amount. Without right terms there is only the text.
    amount: looked?.amount ? looked.amount !== FIRST.amount : typed.amount !== TYPED.amount,
    payee: typed.payee !== TYPED.payee,
    expiry: typed.expiry !== TYPED.expiry,
    any: typed.amount !== TYPED.amount || typed.payee !== TYPED.payee || typed.expiry !== TYPED.expiry,
  };
  const paidTo = FIRST.address;
  const base = { busy: false, wrong: false, changed };
  const problem = looked && (looked.problems.amount ?? looked.problems.expiry ?? looked.problems.payee);
  if (failed) {
    return { ...base, state: 'failed', mark: 'unknown', headline: 'Could not load', why: 'The checks did not load. Check your internet connection, then change a term again.', path: { checks: {}, address, paidTo } };
  }
  if (problem) {
    return { ...base, wrong: looked.problems.amount !== undefined, state: 'problem', mark: 'waiting', headline: 'Nothing to check', why: problem, path: { checks: {}, address: null, paidTo } };
  }
  const { headline, by, checks } = verdict;
  // The block is at its new place as soon as the address is known. What the checks said before stays until they answer.
  const busy = address !== verdict.address;
  const path = { checks, address: address ?? verdict.address, paidTo };
  // One refusal follows the other: between them other words would only flicker.
  if (by) return { ...base, busy, state: 'refused', mark: 'refused', headline, why: `Refused by this check: ${GATE_NAMES[by.id]}. ${by.found}`, path };
  if (busy) return { ...base, busy, state: 'checking', mark: 'now', headline: 'Checking the changed receipt', why: 'It goes through the same six checks as the real one.', path: { ...path, words: CHECKING } };
  return { ...base, state: 'paid', mark: 'done', headline, why: 'All six checks pass. Change a term, and see where it breaks.', path };
}
