// The running sheet as rules: from what the visitor typed and what the example has come to, to what stands on the sheet
// and what its one button does. Example.tsx draws it, useRun.ts keeps it. Nothing here knows the sessions: look.ts and play.ts
// do, and both come later.
import type { Address } from 'viem';
import type { ButtonKind, Crossed, MarkState } from '../kit/index.ts';
import type { Step } from '../kit/steps.tsx';

export type ViewId = 'payee' | 'payer' | 'anyone';
export const FIELDS = ['reference', 'amount', 'payee', 'expiry'] as const;
export type FieldName = (typeof FIELDS)[number];
/** The expiry as its field holds it: `2027-01-05T12:00`, in UTC. */
export type Typed = Record<FieldName, string>;

/** What a payee types in the example. The address belongs to nobody that we know: it is computed from a sentence. */
export const TYPED: Typed = { reference: 'Server rent, January', amount: '48.50', payee: '0xb0Ea289C81Dd4037Fb63Fd89324d11491297829d', expiry: '2027-01-05T12:00' };
export const sameTerms = (a: Typed, b: Typed): boolean => FIELDS.every((f) => a[f] === b[f]);

/** The rules of the app about what was typed, and the address that follows from it. */
export interface Looked {
  problems: Partial<Record<FieldName, string>>;
  /** As it will stand in the request. */
  reference: string;
  /** Null, like the address, as long as something is not right. */
  amount: bigint | null;
  address: Address | null;
}

export interface Shown {
  mark: MarkState;
  word: string;
}
export interface ShownPay {
  zat: string | null;
  refund: string | null;
  /** The public history of the refund address. Null: still asking. */
  history: Shown | null;
  /** From the moment the ZEC is sent. */
  sent: { head: Shown; steps: Step[]; settled: boolean } | null;
}
export interface ShownReceipt {
  steps: Step[];
  /** The verdict, and when the USDT arrived. Null: the checks are running. */
  done: { headline: string; arrived: number | null; passed: number } | null;
}
/** What the sessions of the example have come to. */
export interface Played {
  pay: ShownPay | null;
  receipt: ShownReceipt | null;
}

export interface RunSnapshot extends Played {
  view: ViewId;
  typed: Typed;
  /** Null: something was typed, and the rules are still on their way to this page. */
  looked: Looked | null;
  /** What is wrong with the fields may be said: one was left, or the button was pressed. */
  said: boolean;
  crossed: Crossed;
  /** The payer has pressed, or somebody went to the receipt at once. */
  paying: boolean;
  /** The example did not load, or did not get on. */
  failed: boolean;
}

export type Press = 'fix' | 'pay' | 'check' | 'again' | 'retry';
export interface RunView {
  title: string;
  state: Shown | null;
  /** Under each field, once it may be said. */
  problems: Looked['problems'];
  action: { press: Press; text: string; kind: ButtonKind; busy: string | null };
  /** Every check has passed on the receipt: from here the page leads on. */
  passed: boolean;
}

const settled = ({ pay }: Played): boolean => pay?.sent?.settled === true;

function actionOf(s: RunSnapshot): RunView['action'] {
  if (s.failed) return { press: 'retry', text: 'Try again', kind: 'ink', busy: null };
  if (s.crossed === 'no') return { press: 'fix', text: 'Create the request', kind: 'gold', busy: s.looked === null ? 'Checking' : null };
  if (s.view === 'anyone') return s.receipt?.done ? { press: 'again', text: 'Start again', kind: 'outline', busy: null } : { press: 'check', text: 'Check the receipt', kind: 'gold', busy: 'Checking' };
  if (settled(s)) return { press: 'check', text: 'Check the receipt', kind: 'gold', busy: null };
  return { press: 'pay', text: 'Pay from shielded ZEC', kind: 'gold', busy: s.paying ? 'Paying' : null };
}

function headOf(s: RunSnapshot): Pick<RunView, 'title' | 'state'> {
  const title = s.view === 'anyone' ? 'Receipt' : s.crossed === 'no' ? 'New request' : 'Request';
  if (s.failed) return { title, state: { mark: 'unknown', word: 'Could not load' } };
  if (s.view === 'payee') return { title, state: s.crossed === 'no' ? null : { mark: 'done', word: 'Terms fixed' } };
  if (s.view === 'payer') return { title, state: s.pay?.sent?.head ?? (s.paying ? { mark: 'now', word: 'At the wallet' } : null) };
  if (!s.receipt?.done) return { title, state: { mark: 'now', word: 'Checking' } };
  const { steps, done } = s.receipt;
  return { title, state: { mark: done.passed === steps.length ? 'done' : 'refused', word: `${done.passed} of ${steps.length} pass` } };
}

/** What is read out when it changes: the word at the head of the sheet, and with the receipt its verdict. */
export function saidOf(s: RunSnapshot): string | null {
  const word = headOf(s).state?.word ?? null;
  if (s.failed) return word;
  if (s.view === 'payee') return s.crossed === 'drawing' ? word : null;
  if (s.view === 'payer') return word;
  return s.receipt?.done ? `${word}. ${s.receipt.done.headline}` : null;
}

export const runView = (s: RunSnapshot): RunView => ({
  ...headOf(s),
  problems: s.said && s.crossed === 'no' && s.looked ? s.looked.problems : {},
  action: actionOf(s),
  passed: s.view === 'anyone' && !s.failed && !!s.receipt?.done && s.receipt.done.passed === s.receipt.steps.length,
});
