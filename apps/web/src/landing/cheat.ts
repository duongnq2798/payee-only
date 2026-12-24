// "Try to cheat" as rules: from the typed amount and the second check to what stands beside the field.
import type { ReceiptSnapshot } from '@payeeonly/session';
import type { MarkState } from '../kit/index.ts';
import { FIRST } from './first.ts';
import type { Looked } from './hero.ts';

export interface CheatSnapshot {
  typed: string;
  /** The terms with the typed amount in them. Null: the rules are still on their way to this page. */
  looked: Looked | null;
  /** The field was left, or the button pressed. */
  said: boolean;
  at: 'untouched' | 'checking' | 'done' | 'failed';
  /** The checks of the receipt with the amount of `typed`. */
  receipt: ReceiptSnapshot | null;
}

export interface CheatView {
  problem: string | null;
  mark: MarkState;
  word: string;
  /** The check that refuses it, and what it says. */
  by: { title: string; expected: string; found: string } | null;
  text: string | null;
}

export function cheatView({ looked, said, at, receipt }: CheatSnapshot): CheatView {
  const problem = (said && looked?.problems.amount) || null;
  const say = (mark: MarkState, word: string, text: string | null): CheatView => ({ problem, mark, word, by: null, text });
  if (at === 'failed') return say('unknown', 'Could not load', 'The example did not load. Check your internet connection, then try again.');
  if (looked?.amount === FIRST.amount) return say('waiting', 'Nothing is changed yet', 'This is the amount of the real receipt. Type another one.');
  if (at === 'checking') return say('now', 'Checking', null);
  const words = at === 'done' && receipt?.check.at === 'done' ? receipt.check.words : null;
  if (!words) return say('waiting', 'Not checked yet', 'The changed receipt goes through the same six checks as the real one.');
  const by = words.checks.find((c) => c.id === words.why?.check);
  return { problem, mark: by ? 'refused' : 'done', word: words.headline, by: by ? { title: by.title, expected: by.expected, found: by.found } : null, text: null };
}
