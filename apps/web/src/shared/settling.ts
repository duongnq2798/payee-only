// Settling as a page sees it: which request the view of the session is about, what is said there, and what can be pressed
// (docs/WEB.md section 3, "Settling"). Rules only; Settle.tsx draws them.
import { LIMITS, createSettleSession, type BookSnapshot, type InvoiceState, type Note, type RequestFacts, type SettleSession, type SettleSnapshot, type SettleView } from '@payeeonly/session';
import { useEffect, useState } from 'react';
import { useAnnounce } from '../ground/announce.tsx';
import { useSession } from '../ground/session.ts';
import { useWorld } from '../ground/world.tsx';
import type { MarkState } from '../kit/mark.tsx';

export type Entry = BookSnapshot['entries'][number];
/** A request, and what BNB Chain says about it: an entry of the list as it is, or the link of a receipt with its `invoice`. */
export type SettleRequest = RequestFacts & { state: InvoiceState | null };
/** `on`: the page, because without a wallet the way on differs. `requests`: the whole list, for the button that settles all that wait. */
export type SettleWhat = { on: 'requests' | 'r'; request: SettleRequest } | { on: 'requests'; requests: readonly Entry[] };

/** The one settle session of a page. */
export interface Settling {
  snapshot: SettleSnapshot;
  /** What the last press was for. A result keeps its names by it when the list has changed, and a notice stands only where somebody pressed. */
  pressed: readonly SettleRequest[];
  settle(requests: readonly SettleRequest[]): void;
  pick: SettleSession['pick'];
  reset: SettleSession['reset'];
}

export interface Line {
  id: string;
  reference: string;
  /** Null: this transaction moved nothing for it. */
  swept: bigint | null;
}
export type Says =
  | { at: 'cost'; several: boolean; oldestOf: number | null }
  | { at: 'no-wallet'; on: 'requests' | 'r' }
  | { at: 'preparing' }
  | { at: 'wallet'; several: boolean }
  | { at: 'confirming'; hash: string }
  | { at: 'done'; hash: string; lines: Line[]; several: boolean }
  | { at: 'unclear'; text: string; hash: string | null };

export interface SettlePlace {
  /** A sentence, or the button. */
  action: { text: string } | { label: string; busy: string | null; off: string | null };
  notice: Note | null;
  says: Says | null;
  /** The wallets, when there are several. They cannot be changed while one of them is asked. */
  choice: { locked: boolean } | null;
  /** What a press settles. */
  press: readonly SettleRequest[];
}

export const NO_WALLET = 'No wallet for BNB Chain in this browser';
const BUSY: Partial<Record<SettleView['at'], string>> = { preparing: 'Getting ready', wallet: 'Answer in your wallet', confirming: 'Waiting for BNB Chain' };
const pendingOf = ({ state }: SettleRequest): bigint => state?.pending ?? 0n;

/** Whether money waits by a state that was read after this settle. The one read before it still shows what has just moved. */
const waitsAfter = (view: SettleView) => (r: SettleRequest): boolean => {
  const result = view.at === 'done' ? view.results.find((x) => x.invoiceId === r.invoiceId) : undefined;
  return pendingOf(r) > 0n && (!result || (result.totalPaid !== null && r.state !== null && r.state.totalPaid >= result.totalPaid));
};

function saysOf(view: Exclude<SettleView, { at: 'idle' }>, { snapshot, pressed }: Settling, what: SettleWhat): Says {
  if (view.at === 'preparing') return { at: 'preparing' };
  if (view.at === 'wallet') return { at: 'wallet', several: snapshot.settling.length > 1 };
  if (view.at === 'confirming') return { at: 'confirming', hash: view.hash };
  if (view.at === 'unclear') return { at: 'unclear', text: view.text, hash: view.hash };
  const known = new Map([...('request' in what ? [what.request] : what.requests), ...pressed].map((r) => [r.invoiceId, r.terms.reference]));
  const results = 'request' in what ? view.results.filter((r) => r.invoiceId === what.request.invoiceId) : view.results;
  return { at: 'done', hash: view.hash, several: !('request' in what), lines: results.map((r) => ({ id: r.invoiceId, reference: known.get(r.invoiceId) ?? '', swept: r.swept })) };
}

/** What stands at one place, for one request or for all that wait. Null: no money waits there, and nothing has just been settled. */
export function settlePlace(at: Settling | null, what: SettleWhat): SettlePlace | null {
  if (at === null) return null;
  const { settle: view, settling, wallets, picked } = at.snapshot;
  const one = 'request' in what ? what.request : null;
  const waiting = ('request' in what ? [what.request] : what.requests.toSorted((a, b) => a.createdAt - b.createdAt)).filter(waitsAfter(view));
  const press = waiting.slice(0, LIMITS.settleBatchMax);
  const canSettle = waiting.length >= (one ? 1 : 2);

  const pressedHere = one ? at.pressed.length === 1 && at.pressed[0]?.invoiceId === one.invoiceId : at.pressed.length > 1;
  const isMine = view.at === 'idle' ? view.notice !== null && pressedHere : one ? settling.includes(one.invoiceId) : pressedHere;
  if (!isMine && !canSettle) return null;

  const busy = BUSY[view.at] ?? null;
  const notice = isMine && view.at === 'idle' ? view.notice : null;
  const label = (count: number): string => (one ? 'Settle to the payee' : `Settle ${count} requests`);
  const choice = wallets.length > 1 ? { locked: busy !== null } : null;

  // The label keeps its number: of the requests that were asked for, only those with money are in the transaction.
  if (isMine && busy !== null && view.at !== 'idle') return { action: { label: label(at.pressed.length), busy, off: null }, notice, says: saysOf(view, at, what), choice, press };
  const says: Says | null =
    isMine && view.at !== 'idle' ? saysOf(view, at, what)
    : !canSettle ? null
    : wallets.length === 0 ? { at: 'no-wallet', on: what.on }
    : { at: 'cost', several: !one, oldestOf: waiting.length > press.length ? waiting.length : null };
  const action =
    !canSettle ? { text: view.at === 'done' ? 'Settled' : 'Nothing is left to settle' }
    : wallets.length === 0 ? { text: NO_WALLET }
    : { label: label(press.length), busy: null, off: busy !== null ? 'Another request is being settled' : picked === null ? 'Choose a wallet' : null };
  return { action, notice, says, choice, press };
}

const UNREAD = ['CHAIN_UNREAD', 'STATE_UNREAD'];
/** The word over a notice of a settle, and its mark. */
export function noticeHead({ code }: Note): { mark: MarkState; word: string } {
  if (code === 'ALREADY_SETTLED') return { mark: 'done', word: 'Already settled' };
  if (code === 'NOTHING_WAITING') return { mark: 'done', word: 'Nothing waits' };
  return UNREAD.includes(code) ? { mark: 'unknown', word: 'Could not check' } : { mark: 'refused', word: 'Not settled' };
}
export const UNCLEAR = 'Not known yet';

/** How a settle has ended, in the word that is read out. Null: none has. */
function endOf(view: SettleView | undefined): string | null {
  if (view?.at === 'done') return 'Settled';
  if (view?.at === 'unclear') return UNCLEAR;
  return view?.at === 'idle' && view.notice ? noticeHead(view.notice).word : null;
}

/**
 * The settle session of a page, one for all its requests. `after` runs whenever a settle has ended in any way: the page then
 * reads its requests again (`refresh()` on /requests, `check()` on /r). Null until the world is there.
 */
export function useSettling(after: () => void): Settling | null {
  const world = useWorld();
  const held = useSession<SettleSnapshot, SettleSession>(world && (() => createSettleSession(world)), 'settle');
  const [pressed, setPressed] = useState<readonly SettleRequest[]>([]);
  const view = held?.snapshot.settle;
  const end = endOf(view);
  useAnnounce(end);
  useEffect(() => {
    if (end !== null) after();
    // Once for each end. `after` is a new function in every render of the page.
  }, [view]);
  if (held === null) return null;
  const { session, snapshot } = held;
  return {
    snapshot,
    pressed,
    settle(requests) {
      setPressed(requests);
      void session.settle(requests);
    },
    pick: session.pick,
    reset: session.reset,
  };
}
