// Paying from a wallet that this page cannot reach (docs/SESSION.md section 5.11). The page gives no quote and touches no
// wallet there: it keeps the word of the payer, so that Noir Wallet is not asked as well (M16), and watches BNB Chain.
import type { Hex } from 'viem';
import { LIMITS, keyPrefix } from '../config.js';
import { isCoveredAt, readInvoice } from '../invoices.js';
import type { Store } from '../ports.js';
import { isRecent } from '../rules.js';
import { note } from '../texts.js';
import type { InvoiceState, Note, OtherView } from '../types.js';
import { otherWay } from './blockers.js';
import { orElse, sameRun, within, type PayContext } from './context.js';
import type { Follow } from './follow.js';
import type { Prepare } from './prepare.js';
import { current } from './record.js';

// ---- What this browser stores about it ----

/**
 * `text`: what stands there, letter by letter. `back`: it was taken back. That is stored as well, because a page that slept
 * could not tell it from data that was cleared. `unreadable`: something stands there, so it counts as said (M11).
 * `refused`: the store does not answer, so nothing is known.
 */
export type MarkRead = { at: 'none' } | { at: 'back' } | { at: 'said'; since: number; text: string } | { at: 'unreadable'; text: string } | { at: 'refused' };
type Word = Extract<MarkRead, { text: string }>;
const isWord = (m: MarkRead): m is Word => m.at === 'said' || m.at === 'unreadable';

/** Written and removed only while the tab lock of the request is held, so that no press of another tab runs into it (M10). */
export interface MarkBox {
  read(): MarkRead;
  /** True when the store holds it now. What stands there already stays (M11), and counts as well. */
  put(text: string): boolean;
  /** Ends the word with this text, and no other one. `another`: another tab has stored one since. Null: there was none to be stored. */
  takeBack(text: string | null): 'done' | 'another' | 'failed';
  /** Whether the steps were shown and nobody has said what came of it. A hint and no lock: it needs no tab lock, and a store without it is no trouble. */
  wasShown(): boolean;
  setShown(is: boolean): void;
  holds(key: string): boolean;
}

export const wordAt = (at: number | null): string => JSON.stringify({ v: 1, at });
const BACK = wordAt(null);

export function markBox(store: Store, simulated: boolean, invoiceId: Hex): MarkBox {
  const key = `${keyPrefix(simulated)}other.${invoiceId}`;
  const shown = `${keyPrefix(simulated)}steps.${invoiceId}`;
  /** Of what `wordAt` writes, and of nothing else. */
  function timeIn(text: string): number | null {
    try {
      const at = (JSON.parse(text) as { at?: unknown } | null)?.at;
      return typeof at === 'number' && at > 0 && at <= 8.64e15 && text === wordAt(at) ? at : null;
    } catch {
      return null;
    }
  }
  function read(): MarkRead {
    try {
      const text = store.get(key);
      if (text === null) return { at: 'none' };
      if (text === BACK) return { at: 'back' };
      const since = timeIn(text);
      return since === null ? { at: 'unreadable', text } : { at: 'said', since, text };
    } catch {
      return { at: 'refused' };
    }
  }
  /** Writes it, and reads back whether it stands there. */
  function holdsNow(text: string): boolean {
    try {
      store.set(key, text);
      return store.get(key) === text;
    } catch {
      return false;
    }
  }
  return {
    read,
    put(text) {
      const there = read();
      return isWord(there) || (there.at !== 'refused' && holdsNow(text));
    },
    takeBack(text) {
      const there = read();
      if (isWord(there) && there.text !== text) return 'another';
      if (there.at === 'back' || (there.at === 'none' && text === null)) return 'done';
      return there.at !== 'refused' && holdsNow(BACK) ? 'done' : 'failed';
    },
    wasShown() {
      try {
        return store.get(shown) !== null;
      } catch {
        return false;
      }
    },
    setShown(is) {
      try {
        if (is) store.set(shown, '1');
        else store.remove(shown);
      } catch {
        // The payer is not asked then.
      }
    },
    holds: (k) => k === key,
  };
}

// ---- The part of the session ----

export interface Other {
  /** For a session that starts: another tab may have taken back what was said here before. */
  start(): void;
  /** Shows what the store says. `byName`: another tab has changed this key, and not all of the data. */
  sync(byName: boolean): void;
  look(): void;
  pageVisible(): void;
  /** M16: why Noir Wallet may not be asked, by the store as it is now. The caller holds the tab lock. */
  whyNotNoir(): Note | null;
  open(): void;
  close(asksFirst?: boolean): void;
  said(): Promise<void>;
  takeBack(): Promise<void>;
  watch(): Promise<void>;
}

/** After an amount has arrived there is only the settling to wait for. */
const SLOWER = 4;
/** Why the word could not be stored. */
const NOT_KEPT = ['OTHER_LOCK', 'OTHER_PAYMENT', 'OTHER_UNSAVED'] as const;

export function createOther(c: PayContext, prepare: Prepare, follow: Follow): Other {
  const { ports, live, mark } = c;
  const now = (): number => ports.clock.now();

  let at: OtherView['at'] = 'closed';
  /** While the part is open: the payer is asked what came of the steps, before they are shown again. */
  let asks = false;
  /** The word that this page shows, as it stands in the store. */
  let word: Word | null = null;
  /** The payer said it at this time, and it could not be stored yet. Only while the part is open; `look` tries again. */
  let owed: number | null = null;
  let triedAt = 0;
  /** How the last act of the payer ended, when it did not do what it should. */
  let ended: Note | null = null;
  /** `saidOther` or `takeBackOther` that is under way: one at a time. */
  let acting: object | null = null;

  /** The look that is under way: there is one at a time. */
  let looking: Promise<InvoiceState | null> | null = null;
  let lookedAt = 0;
  /** How long it was watched since the last act of the payer: the waits between the looks, as in reading.ts. */
  let went = 0;
  let isUnread = false;
  /** Since when `chain` is at "checking". */
  let askedSince: number | null = null;

  /** The store has lost what was said, or did not answer. `look` comes back to it. */
  let isDue = false;
  let syncedAt = 0;

  const isCovered = (): boolean => prepare.seen()?.covered ?? false;
  /** The whole question about the request is being asked, and may have an answer still. */
  const isAsking = (): boolean => live.get().chain.at === 'checking' && (askedSince === null || isRecent(askedSince, now(), LIMITS.answerWithinMs));
  /** It had no answer, so the screen does not show what is known of the request. */
  const isLost = (): boolean => live.get().chain.at === 'unread' || (live.get().chain.at === 'checking' && !isAsking());
  /** The screen shows that the amount is there. */
  const isShown = (): boolean => isCovered() && !isLost();
  const isSettled = (): boolean => isShown() && prepare.seen()?.pending === 0n;
  const isAtLimit = (): boolean => went >= LIMITS.trackLimitMs;

  function show(): void {
    // The amount is there: what went wrong before has no meaning any more, unless Noir Wallet was asked as well.
    if (isCovered() && ended?.code !== 'OTHER_ARRIVED' && ended?.code !== 'OTHER_PAYMENT') ended = null;
    if (at === 'closed') return live.set({ other: { at } });
    const unread = isUnread || isLost();
    const watched = {
      watching: !isSettled() && !isAtLimit(),
      notice: ended ?? (word?.at === 'unreadable' ? note('OTHER_UNREADABLE') : null),
      reading: isSettled() ? null : isAtLimit() ? note('OTHER_LIMIT', unread) : unread ? note('OTHER_UNREAD') : null,
    };
    live.set({ other: at === 'open' ? { at, asks, unsaved: owed !== null, ...watched } : { at, since: word?.at === 'said' ? word.since : null, ...watched } });
  }
  /** Something of the payer begins or ends: the watching starts anew. */
  function go(to: OtherView['at'], notice: Note | null = null): void {
    if (at === 'closed') {
      lookedAt = prepare.seen()?.readAt ?? now();
      isUnread = false;
    }
    at = to;
    ended = notice;
    went = 0;
    show();
  }
  const act = (): void => void (c.lastAct = now());

  /** A short write under the tab lock (M10). Null: the lock was not free. */
  const locked = <T>(work: () => T): Promise<{ value: T } | null> =>
    orElse(async () => {
      const r = await ports.tabs.run(c.lock, async () => work());
      return r.held ? { value: r.value } : null;
    }, null);

  // ---- The word of the payer ----

  function showSaid(m: Word): void {
    word = m;
    owed = null;
    if (at === 'said') return show();
    go('said');
    // A question about the price or the maximum leads to Noir Wallet.
    const { pay } = live.get();
    if (pay.at === 'ask-price' || pay.at === 'ask-maximum') live.set({ pay: { at: 'idle', notice: null } });
  }
  function sync(byName: boolean): void {
    syncedAt = now();
    const m = mark.read();
    isDue = m.at === 'refused';
    if (isWord(m)) return showSaid(m);
    if (isDue) return live.set({ storage: note('STORAGE_UNREADABLE') });
    if (at !== 'said') return;
    // Another tab took it back, or the page of the demo has started over.
    if (byName || m.at === 'back') return leave();
    // The data of the browser was cleared under the page, which knows it still (as in M7).
    isDue = true;
    const here = sameRun(c);
    void locked(() => here() && at === 'said' && word !== null && mark.read().at === 'none' && mark.put(word.text)).then((r) => {
      if (r?.value) isDue = false;
    });
  }
  function leave(): void {
    acting = null;
    word = null;
    owed = null;
    asks = false;
    mark.setShown(false);
    go('closed');
    // A press that was stopped by the word says so, and it is gone.
    const { pay } = live.get();
    if (pay.at === 'idle' && pay.notice?.code === 'OTHER_WALLET') live.set({ pay: { at: 'idle', notice: null } });
    prepare.advance();
  }

  function open(): void {
    // `recordShown`: only while the session runs, and once it is known whether Noir Wallet was asked. A press that goes on shows 'preparing'.
    if (!c.recordShown || (at !== 'closed' && !(at === 'open' && asks)) || !otherWay(live.get()).possible) return;
    act();
    asks = false;
    mark.setShown(true);
    go('open');
  }
  function close(asksFirst = false): void {
    if (!c.started || at !== 'open' || acting) return;
    // Pay is not free again just because the browser could not store the word.
    if (owed !== null && !isCovered()) return;
    act();
    if (!asksFirst || asks || isCovered()) return leave();
    asks = true;
    go('open');
  }

  /** One act at a time. The view may have changed while it was under way: by another tab, or because the session has stopped. */
  async function acts(from: 'open' | 'said', work: (goesOn: () => boolean) => Promise<void>): Promise<void> {
    if (!c.started || at !== from || acting) return;
    const here = sameRun(c);
    const me = (acting = {});
    act();
    went = 0;
    await work(() => here() && acting === me && at === from);
    if (acting === me) acting = null;
  }

  /** Noir Wallet was asked for a payment that did not end. */
  const isPaying = (): boolean => {
    const read = c.box.read();
    return read.at === 'ok' && current(read.record) !== null;
  };
  /** A try that the page makes by itself does not hide how the last act of the payer ended. */
  function notKept(why: (typeof NOT_KEPT)[number]): void {
    if (acting || !ended || (NOT_KEPT as readonly string[]).includes(ended.code)) ended = note(why);
    show();
  }
  /** Stores what the payer said, or says why that is not possible now. */
  async function keep(goesOn: () => boolean): Promise<void> {
    triedAt = now();
    const write = await locked(() => {
      if (!goesOn()) return 'over';
      if (c.box.read().at === 'unreadable') return 'unreadable';
      if (isPaying()) return 'payment';
      return mark.put(wordAt(owed)) ? 'stored' : 'failed';
    });
    if (!goesOn()) return;
    // Another tab may have said it first: its time counts then.
    if (write?.value === 'stored') return sync(true);
    if (write?.value === 'unreadable') live.set({ storage: note('STORAGE_UNREADABLE') });
    notKept(!write ? 'OTHER_LOCK' : write.value === 'payment' ? 'OTHER_PAYMENT' : 'OTHER_UNSAVED');
  }
  const said = (): Promise<void> =>
    acts('open', async (goesOn) => {
      owed ??= now();
      await keep(goesOn);
      if (goesOn() && ended?.code === 'OTHER_PAYMENT') await follow.sync();
    });
  function keepAgain(): void {
    const here = sameRun(c);
    // The lock is left alone as long as it is known that it would not help.
    if (!isPaying()) return void keep(() => here() && at === 'open' && owed !== null && !acting);
    triedAt = now();
    notKept('OTHER_PAYMENT');
  }

  /** M6: one node can be behind, so that of the second operator is asked as well. Without an answer the first one decides alone. */
  const isPaidThere = async (): Promise<boolean> => {
    const { secondNode: node } = ports;
    return node ? within(ports.clock, LIMITS.sideAnswerMs, () => isCoveredAt(node, c.deployment, c.facts), false) : false;
  };
  async function takeBack(): Promise<void> {
    const from = at;
    if (from === 'closed' || (from === 'open' && owed === null)) return;
    await acts(from, async (goesOn) => {
      const mine = word?.text ?? null;
      // One that began before the press could miss what has arrived since.
      if (looking) await looking;
      if (!goesOn()) return;
      const [state, isThere] = await Promise.all([lookNow(), isPaidThere()]);
      if (!goesOn()) return;
      if (isCovered()) return go(from, note('OTHER_ARRIVED'));
      if (isThere) return go(from, note('OTHER_NODES'));
      if (!state) return go(from, note('OTHER_UNCHECKED'));
      const write = await locked(() => (!goesOn() ? 'over' : isCovered() ? 'arrived' : mark.takeBack(mine)));
      if (!goesOn()) return;
      if (write?.value === 'done') return leave();
      if (write?.value === 'another') return sync(true);
      go(from, note(!write ? 'LOCK_BUSY' : write.value === 'arrived' ? 'OTHER_ARRIVED' : 'OTHER_KEPT'));
    });
  }

  // ---- Watching ----

  /** One look. Null: BNB Chain could not be read, which changes nothing of what is known. */
  function lookNow(): Promise<InvoiceState | null> {
    const here = sameRun(c);
    lookedAt = now();
    const mine = (async () => {
      const reading = readInvoice(ports, c.deployment, c.facts.terms);
      // An answer that comes too late for this look is one all the same.
      void reading.then(({ state }) => void (here() && state && prepare.takeInvoice(state)));
      const { state } = await within(ports.clock, LIMITS.answerWithinMs, () => reading, { state: null, error: '' });
      // The whole question had no answer, and BNB Chain answers now: the rest of it is asked as well.
      if (here() && state && isLost()) await within(ports.clock, LIMITS.answerWithinMs, () => prepare.readChain(true), undefined);
      if (!here()) return null;
      looking = null;
      isUnread = state === null;
      if (state && ended?.code === 'OTHER_UNCHECKED') ended = null;
      show();
      return state;
    })();
    looking = mine;
    return mine;
  }

  function look(): void {
    askedSince = live.get().chain.at === 'checking' ? (askedSince ?? now()) : null;
    if (isDue && !isRecent(syncedAt, now(), LIMITS.otherTabMs - 1)) sync(false);
    if (at === 'closed') return;
    if (owed !== null && !acting && !isRecent(triedAt, now(), LIMITS.otherTabMs - 1)) keepAgain();
    if (isAsking()) return void (lookedAt = now());
    show();
    if (isSettled() || isAtLimit() || looking || !ports.page.visible()) return;
    const pace = LIMITS.pollMs * (isShown() ? SLOWER : 1);
    if (isRecent(lookedAt, now(), pace - 1)) return;
    went += pace;
    void lookNow();
  }

  async function watch(): Promise<void> {
    if (!c.started || at === 'closed' || acting) return;
    act();
    went = 0;
    show();
    await (looking ?? (isAsking() ? null : lookNow()));
  }

  return {
    start() {
      acting = null;
      looking = null;
      isUnread = false;
      went = 0;
      lookedAt = now();
      sync(true);
      // The browser may have dropped this page while the payer was in the other wallet.
      if (at === 'closed' && mark.wasShown()) {
        asks = true;
        go('open');
      }
      show();
    },
    sync,
    look,
    pageVisible() {
      sync(false);
      look();
    },
    whyNotNoir() {
      const there = mark.read();
      if (there.at === 'none' || there.at === 'back') return null;
      sync(true);
      return there.at === 'refused' ? { code: 'STORAGE', text: note('STORAGE_UNREADABLE').text } : note('OTHER_WALLET', true);
    },
    open, close, said, takeBack, watch,
  };
}
