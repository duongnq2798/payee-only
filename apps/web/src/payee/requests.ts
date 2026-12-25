// The page /requests as rules: from the list and what BNB Chain says about it, to what stands on the page (docs/WEB.md
// section 3). RequestsScreen.tsx draws it.
import { LIMITS, type BookSnapshot, type InvoiceState } from '@payeeonly/session';
import type { Hex } from 'viem';
import { inUsdt, moment, shownReference, usdt } from '../ground/format.ts';
import type { MarkState } from '../kit/index.ts';
import { REQUEST } from '../shared/request.ts';

export type Entry = BookSnapshot['entries'][number];

/** The word of a request that BNB Chain was asked about. Null: there is no answer yet. */
export const wordOf = ({ state, error }: Entry): { mark: MarkState; word: string } | null =>
  state ? REQUEST[state.status] : error !== null ? { mark: 'unknown', word: 'Could not check' } : null;

/** With the word "expired" beside it, where money could still be asked for. */
const wordBy = (e: Entry, expired: boolean): ReturnType<typeof wordOf> => {
  const is = wordOf(e);
  return is && expired && (e.state?.status === 'open' || e.state?.status === 'part') ? { ...is, word: `${is.word}, expired` } : is;
};

export const expiresAt = (e: Entry): number => Number(e.terms.expiry) * 1000;
const settled = ({ state }: Entry): boolean => state !== null && state.totalPaid >= state.amount;

interface RowView {
  id: Hex;
  /** Null: the request has none. */
  reference: string | null;
  amount: string;
  state: { mark: MarkState; word: string } | null;
  expired: boolean;
  expires: string;
}

export function rowOf(e: Entry, simulated: boolean, now: number | null): RowView {
  const expired = now !== null && now > expiresAt(e);
  return {
    id: e.invoiceId,
    reference: shownReference(e.terms.reference, simulated) || null,
    amount: usdt(e.terms.amount),
    state: wordBy(e, expired),
    expired,
    expires: moment(expiresAt(e)),
  };
}

/** How far the money of a request has come, as its track in the list draws it. The shares are percent of the amount. */
export interface TrackView {
  /** `unread`: there is no answer yet. `unknown`: BNB Chain could not be asked. */
  at: 'unread' | 'unknown' | 'read';
  /** The line ends here: nowhere yet, at the address of the request, between the strokes, or at the payee. */
  reach: 'start' | 'address' | 'crossing' | 'payee';
  /** What lies at the address of the request now. `passed`: it was there, and has gone on. */
  address: 'empty' | 'passed' | number;
  /** What the payee has. */
  payee: number;
}

/** Of 100, and never none or all of it when that is not so. */
const share = (part: bigint, whole: bigint): number => (part <= 0n ? 0 : part >= whole ? 100 : Math.min(99, Math.max(1, Number((part * 100n) / whole))));

/** `crossing`: the transaction that settles it is sent, and waits for a block. */
export function trackOf({ state, error }: Entry, crossing: boolean): TrackView {
  if (state === null) return { at: error === null ? 'unread' : 'unknown', reach: 'start', address: 'empty', payee: 0 };
  const { amount, totalPaid, pending } = state;
  return {
    at: 'read',
    reach: crossing && pending > 0n ? 'crossing' : totalPaid > 0n ? 'payee' : pending > 0n ? 'address' : 'start',
    // What has been settled before counts: of 80 asked, 20 settled and 60 here are all of it.
    address: pending > 0n ? share(totalPaid + pending, amount) : totalPaid > 0n ? 'passed' : 'empty',
    payee: share(totalPaid, amount),
  };
}

export interface SheetView extends RowView {
  /** Null: being read. */
  settledSoFar: string | null;
  waitingNow: string | null;
  since: string;
  /** When BNB Chain gave this answer. Null: there is none, or `failed` names the time. */
  readAt: string | null;
  /** What stands at the main action when no money waits: a press, or a sentence with a line under it. */
  action: { at: 'check' } | { at: 'text'; text: string; note: string };
  /** The last reading failed. */
  failed: string | null;
  /** What BNB Chain says to everyone. `when`: what stands there as long as it is not public. */
  arrived: { when: string; value: string | null };
  payee: { when: string; is: boolean };
  /** No: money waits, or nobody knows yet whether it does. `warn`: somebody can still pay it. */
  remove: 'no' | 'quietly' | 'warn';
}

/** Expired for so long, with nothing received, that no payment can be on its way. */
const isOver = (e: Entry, now: number | null): boolean => e.state?.status === 'open' && now !== null && now > expiresAt(e) + LIMITS.bookAfterExpiryMs;

function actionOf(e: Entry, expired: boolean): SheetView['action'] {
  if (e.state === null) return e.error === null ? { at: 'text', text: 'Asking BNB Chain', note: '' } : { at: 'check' };
  if (settled(e)) return { at: 'text', text: 'Settled', note: "The whole amount has moved to the payee's wallet." };
  const note =
    e.state.status === 'part'
      ? "A part of the amount has moved to the payee's wallet. What comes next waits here until somebody settles it."
      : expired
        ? 'This request has expired. If a late payment arrives all the same, it can be settled here.'
        : 'USDT that arrives waits here until somebody settles it. Settling needs a little BNB for the network fee.';
  return { at: 'text', text: 'Nothing waits to be settled', note };
}

export function sheetOf(e: Entry, simulated: boolean, now: number | null): SheetView {
  const row = rowOf(e, simulated, now);
  const { state, error } = e;
  const came = state ? state.totalPaid + state.pending : 0n;
  const unknown = error === null ? null : 'Not known';
  const unread = error === null ? 'being read' : 'could not check';
  return {
    ...row,
    settledSoFar: state ? inUsdt(state.totalPaid) : unknown,
    waitingNow: state ? inUsdt(state.pending) : unknown,
    since: moment(e.createdAt),
    readAt: state && error === null ? moment(state.readAt) : null,
    action: actionOf(e, row.expired),
    failed: error === null ? null : `The last reading failed: ${error.replace(/\.$/, '')}. ${state ? `Shown is what was read on ${moment(state.readAt)}.` : 'Nothing is concluded from that.'}`,
    arrived: { when: state ? 'once it arrived' : unread, value: came > 0n ? inUsdt(came) : null },
    payee: { when: state ? 'once settled' : unread, is: state !== null && state.totalPaid > 0n },
    remove: (state ? state.pending > 0n : error === null) ? 'no' : settled(e) || isOver(e, now) ? 'quietly' : 'warn',
  };
}

export type ListView =
  /** The static HTML, and until the list was looked up. */
  | { at: 'held' }
  | { at: 'unreadable'; text: string; raw: string }
  | { at: 'empty' }
  /** Nothing in this list can be shown, and `error` says why. That is not empty. */
  | { at: 'nothing'; error: string }
  | {
      at: 'list';
      error: string | null;
      /** The newest first. */
      entries: Entry[];
      /** The request whose sheet is open. Null until BNB Chain has answered for the first time: the answer decides which one needs the payee. */
      open: Entry | null;
      /** "97.00 USDT wait in 2 requests". Null: not read yet. */
      waits: string | null;
      readAt: string | null;
    };

const isWaiting = (e: Entry): boolean => (e.state?.pending ?? 0n) > 0n;

function waitsOf(entries: readonly Entry[]): string | null {
  if (entries.every((e) => e.state === null)) return entries.every((e) => e.error !== null) ? 'What waits is not known' : null;
  const waiting = entries.filter(isWaiting);
  if (waiting.length === 0) return 'Nothing waits to be settled';
  const sum = inUsdt(waiting.reduce((all, e) => all + (e.state?.pending ?? 0n), 0n));
  return waiting.length === 1 ? `${sum} waits in 1 request` : `${sum} wait in ${waiting.length} requests`;
}

/** `chosen`: the request whose row was pressed last, or that stood open before. */
export function listOf(book: BookSnapshot | null, chosen: Hex | null): ListView {
  if (book === null) return { at: 'held' };
  if (book.unreadable) return { at: 'unreadable', ...book.unreadable };
  if (book.entries.length === 0) return book.error === null ? { at: 'empty' } : { at: 'nothing', error: book.error };
  const entries = book.entries.toSorted((a, b) => b.createdAt - a.createdAt);
  const first = book.readAt === null ? undefined : (entries.find(isWaiting) ?? entries[0]);
  return {
    at: 'list',
    error: book.error,
    entries,
    open: entries.find((e) => e.invoiceId === chosen) ?? first ?? null,
    waits: waitsOf(entries),
    readAt: book.readAt === null ? null : moment(book.readAt),
  };
}
