// The page /new as rules: from what was typed, and what became of the press, to what stands on the sheet (docs/WEB.md
// section 3). NewScreen.tsx draws it.
import { LIMITS, checkDraft, factsOf, type Deployment, type Draft, type DraftCheck, type Note, type RequestFacts } from '@payeeonly/session';
import { USDT_DECIMALS } from '@zecpay/core';
import { getAddress, parseUnits, type Address, type Hex } from 'viem';
import { clock, day, usdt } from '../ground/format.ts';
import type { MarkState } from '../kit/index.ts';
import { referenceText } from './reference.ts';

/** In the order in which they stand on the sheet. */
export const FIELDS = ['reference', 'amount', 'payee', 'expiry'] as const;
export type FieldName = (typeof FIELDS)[number];
/** What stands in the fields. The expiry as the field for it holds it: `2027-01-05T12:00`, in UTC. */
export type Typed = Record<FieldName, string>;

export type NewStep =
  | { at: 'form'; refused: Note | null }
  /** The payee is looked up on BNB Chain. */
  | { at: 'checking' }
  | { at: 'created'; facts: RequestFacts; kept: boolean };

export interface NewSnapshot {
  simulated: boolean;
  /** Whether the contracts are on BNB Chain. */
  deployed: boolean;
  typed: Typed;
  /** The fields whose problem may be said: they were left with something in them, or the button was pressed. */
  said: readonly FieldName[];
  /** The wallet of the newest request in this browser. */
  lastPayee: string | null;
  /** What the rules say about the fields. Null in the static HTML. */
  check: DraftCheck | null;
  /** Computed from the fields as they are, once all of them are right. */
  address: Address | null;
  /** How far the clock of the reader is ahead of UTC at the expiry, in milliseconds. */
  ahead: number | null;
  step: NewStep;
}

const SECOND = 1000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The presses beside the expiry, in days. */
export const DAYS = [1, 7, 30] as const;
export const DEFAULT_DAYS = (LIMITS.defaultExpirySeconds * SECOND) / DAY;

const EMPTY: DraftCheck['problems'] = [];

/** The next full hour after so many days, as the field holds it. */
export const inDays = (days: number, now: number): string => new Date(Math.ceil((now + days * DAY) / HOUR) * HOUR).toISOString().slice(0, 16);
/** Milliseconds, or NaN while a date is typed in part. */
export const momentOf = (typed: string): number => Date.parse(`${typed}Z`);
export const draftOf = ({ amount, reference, payee, expiry }: Typed): Draft => ({ amount, reference, payee, expiry: momentOf(expiry) / SECOND });

/** The rules of the session about these fields, and the address that follows from them with this salt. */
export function look(typed: Typed, x: { now: number; salt: Hex; deployment: Deployment; simulated: boolean; origin: string }): Pick<NewSnapshot, 'check' | 'address'> {
  const check = checkDraft(draftOf(typed), x);
  if (check.terms === null) return { check, address: null };
  return { check, address: factsOf({ ...check.terms, salt: x.salt }, x.deployment, x.origin).invoiceAddress };
}

/** A field that was left shows its text as it will stand in the request. One that is not right stays as it was typed. */
export function tidy(typed: Typed, field: FieldName, simulated: boolean, { reference, problems }: DraftCheck): Typed {
  if (problems.some((p) => p.field === field)) return typed;
  if (field === 'reference') return { ...typed, reference: referenceText(reference, simulated) };
  return field === 'amount' ? { ...typed, amount: usdt(parseUnits(typed.amount.trim(), USDT_DECIMALS)) } : typed;
}

interface FieldView {
  value: string;
  problem: string | null;
}
export interface NewView {
  title: string;
  state: { mark: MarkState; word: string } | null;
  fixed: boolean;
  fields: Record<FieldName, FieldView>;
  /** Under the wallet: it was typed in a way that carries no check of its own. */
  careful: string | null;
  payeeHint: string;
  /** The expiry where the reader is. */
  local: string | null;
  address: { at: 'missing'; text: string } | { at: 'computed' | 'in-use'; address: Address };
  /** How it stands with the contracts: once, above the fields or at the main action. */
  standing: 'above' | 'action' | null;
  action: { at: 'fix'; label: string; busy: boolean; off: string | null } | { at: 'copy' };
  note: string;
  /** Under the main action, so that this one stays where it is. */
  notice: { mark: MarkState; word: string; text: string } | null;
  created: RequestFacts | null;
}

export const BUSY = 'Checking the payee address';
const CAREFUL = 'Written this way, an address hides a wrong character. Compare it with your wallet.';
const NAMES: Record<FieldName, string> = { amount: 'the amount', reference: 'the reference', payee: 'your wallet', expiry: 'the expiry' };
const AGAIN = ['CHAIN_UNREAD', 'LINK_FAILED'];
const REFUSED: Record<string, { mark: MarkState; word: string }> = {
  CHAIN_UNREAD: { mark: 'unknown', word: 'Could not check' },
  LINK_FAILED: { mark: 'refused', word: 'Failed' },
};

function missing(names: readonly FieldName[]): string {
  const said = names.map((n) => NAMES[n]);
  const last = said.pop() ?? '';
  return `It appears here as soon as ${said.length > 0 ? `${said.join(', ')} and ${last} are` : `${last} is`} right.`;
}

/** An address in one case has no capital letters that check the others. What is no address at all is another problem. */
function oneCase(typed: string, problem: boolean): boolean {
  const text = typed.trim();
  return !problem && text !== '' && getAddress(text.toLowerCase()) !== text;
}

/** "19:00 where you are", with the day once that is another one. */
function localOf(expiry: string, ahead: number | null): string | null {
  const at = momentOf(expiry);
  if (ahead === null || Number.isNaN(at)) return null;
  const [there, here] = [at + ahead, at].map(day) as [string, string];
  const hour = clock(at + ahead).slice(0, 5);
  return there === here ? `${hour} where you are` : `${hour} on ${there.slice(0, -5)} where you are`;
}

export function newView(s: NewSnapshot): NewView {
  const { step, typed, simulated } = s;
  const made = step.at === 'created' ? step.facts : null;
  // Before the script runs the form is empty, and says what an empty form says.
  const wrong = s.check?.problems ?? EMPTY;
  const open = s.check ? FIELDS.filter((f) => wrong.some((p) => p.field === f)) : (['amount', 'payee'] as const);
  const field = (name: FieldName): FieldView => ({
    value: typed[name],
    problem: made === null && s.said.includes(name) ? (wrong.find((p) => p.field === name)?.text ?? null) : null,
  });
  const refused = step.at === 'form' ? step.refused : null;
  const common = {
    payeeHint: s.lastPayee !== null && typed.payee === s.lastPayee ? 'From the last request' : 'Check it twice',
    local: localOf(typed.expiry, s.ahead),
  };
  if (made !== null) {
    const { terms } = made;
    const as = (value: string): FieldView => ({ value, problem: null });
    return {
      ...common,
      title: 'Request',
      state: { mark: 'done', word: 'Terms fixed' },
      fixed: true,
      fields: { amount: as(usdt(terms.amount)), reference: as(referenceText(terms.reference, simulated)), payee: as(terms.payee), expiry: as(typed.expiry) },
      careful: null,
      address: { at: 'in-use', address: made.invoiceAddress },
      standing: null,
      action: { at: 'copy' },
      note: 'The terms are only in this link and in this browser. Without them nobody can settle.',
      notice:
        step.at === 'created' && !step.kept
          ? { mark: 'refused', word: 'Not in your list', text: 'This browser could not store the request. Save the link now: with it you can add the request to the list of any browser.' }
          : null,
      created: made,
    };
  }
  const absent = !simulated && !s.deployed;
  return {
    ...common,
    title: 'New request',
    state: null,
    fixed: false,
    fields: { amount: field('amount'), reference: field('reference'), payee: field('payee'), expiry: field('expiry') },
    careful: oneCase(typed.payee, !s.check || wrong.some((p) => p.field === 'payee')) ? CAREFUL : null,
    address: s.address === null ? { at: 'missing', text: missing(open) } : { at: 'computed', address: s.address },
    standing: simulated ? null : absent ? 'above' : 'action',
    action: {
      at: 'fix',
      label: refused !== null && AGAIN.includes(refused.code) ? 'Try again' : 'Fix the terms',
      busy: step.at === 'checking',
      off: absent ? 'The contracts are not on BNB Chain yet' : null,
    },
    note: 'Then nobody can change them, not even you.',
    notice: refused && { ...(REFUSED[refused.code] ?? { mark: 'refused', word: 'Refused' }), text: refused.text },
    created: null,
  };
}
