// What happens once the wallet was asked: the stored record is shown and followed until public data says how the
// payment ended (docs/SESSION.md sections 5.5 and 5.6). Every write of the record is made here or in press.ts, under the
// tab lock (M10).
import { encodeReceiptLink, formatZatoshi } from '@zecpay/core';
import { LIMITS } from '../config.js';
import { readInvoice } from '../invoices.js';
import { isRecent, txidFrom } from '../rules.js';
import { EARLIER_SENT, ROUTE_SAYS, UNCLEAR, note } from '../texts.js';
import type { GiveUpAnswers, Note, PayView } from '../types.js';
import { orElse, sameRun, setWalletAsked, type PayContext } from './context.js';
import type { Prepare } from './prepare.js';
import { createReading, newestOnly } from './reading.js';
import { current, endAttempt, forgetPayment, keepOpen, reopen, replaceTyped, setFinal, setTxid, type Attempt, type Change, type Final, type KnownTxid } from './record.js';
import { depositSeen, finalOf, noFacts, paysDeposit, readRoute, readZcash, stageOf, trackView, type DepositSeen, type TrackFacts } from './track.js';
import type { SendAnswer } from './wallet-answers.js';

type Sent = Extract<PayView, { at: 'sent' }>;
type Unclear = Extract<PayView, { at: 'unclear' }>;

export interface Follow {
  /** Shows what the stored record describes. For a start, a change made by another tab, and `retry()`. */
  sync(): Promise<void>;
  /** The same for a caller that holds the tab lock: an open attempt is then at no wallet. */
  showRecord(): void;
  /** What passes with time: other tabs, the overdue answer, the wait before giving up. */
  look(): void;
  otherTab(): void;
  unclear(a: Attempt, text: string): void;
  /** What the wallet answered. The caller holds the tab lock. */
  takeAnswer(a: Attempt, answer: SendAnswer): void;
  /** The same for an answer that nobody waits for any more. */
  takeLate(a: Attempt, answer: Promise<SendAnswer>): Promise<void>;
  /** M7: a deposit was seen for a payment that was given up. The caller holds the tab lock. */
  revive(a: Attempt, seen: Extract<DepositSeen, { at: 'hash' | 'something' }>): void;
  useTxid(text: string): Promise<Note | null>;
  giveUp(answers: GiveUpAnswers): Promise<Note | null>;
  checkNow(): Promise<void>;
  forget(): Promise<boolean>;
  stop(): void;
}

function giveUpView(askedAt: number, route: Unclear['route'], now: number): Unclear['giveUp'] {
  const notBefore = askedAt + LIMITS.unclearWaitMs;
  const why =
    route.at === 'something' ? note('GIVE_UP_ROUTE_SEEN', route.readable)
    : route.at === 'unread' ? note('GIVE_UP_ROUTE_UNREAD')
    : route.at === 'asking' ? note('GIVE_UP_ROUTE_ASKING')
    : now < notBefore ? note('GIVE_UP_WAIT')
    : null;
  return { notBefore, possible: why === null, why };
}

/** Nothing more happens to this payment: it may be removed, and nothing is missed when it is gone. */
const isOver = (p: Sent): boolean => p.track.stage === 'delivered' || finalOf(p.track.stage) !== null;

export function createFollow(c: PayContext, prepare: Prepare): Follow {
  const { ports, live, box } = c;
  const now = (): number => ports.clock.now();
  const pay = (): PayView => live.get().pay;

  /** The attempt behind `unclear` and `sent`. */
  let shown: Attempt | null = null;
  /** Ids that this browser could not store, by deposit address. They stay on the screen, and are stored as soon as that works. */
  const unsaved = new Map<string, { attempt: Attempt; id: KnownTxid }>();
  /** A decline that this browser could not store. Until that works the record says that the outcome is open. */
  let declined: { depositAddress: string; at: number } | null = null;
  /** Payments that were removed after their end. A late answer of the wallet does not bring one back. */
  const removed = new Set<string>();

  /** Runs a short write under the tab lock. Null: the lock was not free, and nothing was done. */
  const locked = <T>(work: () => T): Promise<{ value: T } | null> =>
    orElse(async () => {
      const r = await ports.tabs.run(c.lock, async () => work());
      return r.held ? { value: r.value } : null;
    }, null);

  /** Changes the record and keeps the note about the storage true. The caller holds the tab lock. */
  function save(change: Change): 'stored' | 'left' | 'failed' {
    const how = box.update(change);
    if (how === 'failed') noteUnsaved();
    if (how === 'stored') dropNote();
    return how;
  }
  const noteUnsaved = (): void => live.set({ storage: note(unsaved.size > 0 ? 'STORAGE_COPY' : 'STORAGE_CHANGE') });
  /** What could not be stored is stored now, or has no meaning any more. */
  function dropNote(): void {
    const code = live.get().storage?.code;
    if (unsaved.size === 0 && !declined && (code === 'STORAGE_COPY' || code === 'STORAGE_CHANGE')) live.set({ storage: null });
  }

  // ---- The regular reading ----

  let track: TrackFacts = noFacts(null);
  function showTrack(stopped: Note | null): void {
    const p = pay();
    if (p.at === 'sent') live.set({ pay: { ...p, track: trackView(track, reading.state() === 'on', stopped) } });
  }
  const reading = createReading(c, {
    pace() {
      const p = pay();
      return p.at === 'sent' && p.track.stage === 'delivered' ? 4 * LIMITS.pollMs : LIMITS.pollMs;
    },
    async round(n) {
      const p = pay();
      if (p.at === 'unclear') await askRoute(p.depositAddress);
      if (p.at === 'sent') await askAll(p, n);
    },
    started: () => showTrack(null),
    limit: () => showTrack(note('TRACK_LIMIT')),
  });
  function done(): void {
    reading.end();
    showTrack(note('TRACK_DONE'));
  }
  const newestRoute = newestOnly(c);
  const newestInvoice = newestOnly(c);
  const newestZcash = newestOnly(c);

  // ---- After the payment was sent ----

  function takeFacts(p: Sent, facts: Partial<TrackFacts>, errors: Partial<TrackFacts['errors']>): void {
    const shownNow = pay();
    if (shownNow.at !== 'sent' || shownNow.depositAddress !== p.depositAddress) return;
    track = { ...track, ...facts, errors: { ...track.errors, ...errors } };
    showTrack(shownNow.track.stopped);
    const end = finalOf(stageOf(track));
    if (end && !track.final) void finish(shownNow, end);
  }

  async function askAll(p: Sent, n: number): Promise<void> {
    const source = ports.zcash[0];
    await Promise.all([trackRoute(p), trackInvoice(p), source && n % 2 === 0 && track.zcash?.at !== 'mined' ? trackZcash(p, source) : null]);
  }
  async function trackRoute(p: Sent): Promise<void> {
    const newest = newestRoute();
    const r = await readRoute(ports.route, p.depositAddress);
    if (!newest()) return;
    if (r.at === 'record') {
      const same = r.problems.length > 0 || r.hashes[0] === undefined || r.hashes.includes(p.txid) || (p.source === 'typed' && (await takeListed(p, r.hashes[0])));
      takeFacts(p, { route: { state: r.state, readAt: now(), problem: r.problems[0] ?? (same ? null : ROUTE_SAYS.otherId()) }, hashes: r.hashes.length }, { route: null });
    } else if (r.at === 'bad-record') takeFacts(p, { route: { ...track.route, readAt: now(), problem: r.text } }, { route: null });
    else takeFacts(p, {}, { route: ROUTE_SAYS.unread(r.text) });
  }
  /** The payer typed an id that the route does not know for this deposit address: the one it lists takes its place. */
  async function takeListed(p: Sent, txid: string): Promise<boolean> {
    const write = await locked(() => save(replaceTyped(p.depositAddress, txid)));
    if (write?.value !== 'stored') return false;
    unsaved.delete(p.depositAddress);
    dropNote();
    showRecord();
    return true;
  }
  async function trackInvoice(p: Sent): Promise<void> {
    const newest = newestInvoice();
    const r = await readInvoice(ports, c.deployment, c.facts.terms);
    if (newest()) takeFacts(p, r.state ? { invoice: r.state } : {}, { invoice: r.error });
  }
  async function trackZcash(p: Sent, source: (typeof ports.zcash)[number]): Promise<void> {
    const newest = newestZcash();
    const r = await readZcash(source, p.txid);
    const shownNow = pay();
    if (newest() && shownNow.at === 'sent' && shownNow.txid === p.txid) takeFacts(p, r.zcash ? { zcash: r.zcash } : {}, { zcash: r.error });
  }

  let finishing = false;
  async function finish(p: Sent, end: Final): Promise<void> {
    if (finishing) return;
    finishing = true;
    const write = await locked(() => save(setFinal(p.txid, end)));
    finishing = false;
    const s = pay();
    // Another tab has the lock: the next round comes here again.
    if (!write || s.at !== 'sent' || s.txid !== p.txid) return;
    track = { ...track, final: end };
    done();
  }

  const receiptLinkOf = (a: Attempt, txid: string): string =>
    encodeReceiptLink(ports.page.origin, { terms: c.facts.terms, depositAddress: a.depositAddress, zcashTxid: txid }, c.deployment);

  function sent(a: Attempt, final: Final | null): void {
    const old = pay();
    if (!a.txid || !a.source) return;
    shown = a;
    const id = { txid: a.txid, source: a.source, sentAt: a.sentAt, receiptLink: receiptLinkOf(a, a.txid) };
    if (old.at === 'sent' && old.depositAddress === a.depositAddress) {
      if (old.txid !== a.txid) {
        // What the route and BNB Chain said is about the deposit address and still holds.
        track = { ...track, zcash: null, errors: { ...track.errors, zcash: null } };
        live.set({ pay: { ...old, ...id, track: trackView(track, old.track.polling, old.track.stopped) } });
      }
      showEarlier();
      if (final && !track.final) {
        track = { ...track, final };
        done();
      } else if (!track.final && reading.state() === 'off') void reading.start();
      return;
    }
    reading.stop();
    track = noFacts(final);
    live.set({ pay: { at: 'sent', ...id, zec: formatZatoshi(BigInt(a.zat)), depositAddress: a.depositAddress, track: trackView(track, false, null) } });
    showEarlier();
    if (final) done();
    else void reading.start();
  }

  /** Payments the payer gave up that went out as well, whether they are stored yet or not. */
  function showEarlier(): void {
    const p = pay();
    const read = box.read();
    const known = new Map<string, Attempt>();
    for (const a of read.at === 'ok' ? read.record.attempts : []) known.set(a.depositAddress, a);
    for (const u of unsaved.values()) known.set(u.attempt.depositAddress, { ...u.attempt, ...u.id });
    if (shown) known.delete(shown.depositAddress);
    const payments = [...known.values()].flatMap((a) =>
      a.txid ? [{ txid: a.txid, zec: formatZatoshi(BigInt(a.zat)), depositAddress: a.depositAddress, receiptLink: receiptLinkOf(a, a.txid) }] : [],
    );
    live.set({ earlier: payments.length > 0 ? { text: EARLIER_SENT[p.at === 'sent' ? 'sent' : 'open'](), payments } : null });
  }

  // ---- While the outcome is unclear ----

  function unclear(a: Attempt, text: string): void {
    const old = pay();
    const same = old.at === 'unclear' && old.depositAddress === a.depositAddress;
    const route: Unclear['route'] = same ? old.route : { at: 'asking', readable: true, text: ROUTE_SAYS.asking(), readAt: null };
    shown = a;
    live.set({
      pay: { at: 'unclear', text, askedAt: a.askedAt, zec: formatZatoshi(BigInt(a.zat)), depositAddress: a.depositAddress, route, giveUp: giveUpView(a.askedAt, route, now()) },
    });
    showEarlier();
    if (!same || reading.state() === 'off') void reading.start();
  }

  function showRoute(depositAddress: string, route: Unclear['route']): void {
    const p = pay();
    if (p.at === 'unclear' && p.depositAddress === depositAddress) live.set({ pay: { ...p, route, giveUp: giveUpView(p.askedAt ?? now(), route, now()) } });
  }

  /** Reads the route for the unclear payment. A transaction it names becomes the payment. */
  async function askRoute(depositAddress: string): Promise<DepositSeen> {
    const newest = newestRoute();
    const seen = depositSeen(await readRoute(ports.route, depositAddress));
    const p = pay();
    const a = shown;
    if (!newest() || p.at !== 'unclear' || p.depositAddress !== depositAddress || !a) return seen;
    if (seen.at === 'hash') await locked(() => keepTxid(a, { txid: seen.txid, source: 'route', sentAt: null }));
    const readable = isReadable(seen);
    const text = seen.at === 'unread' ? ROUTE_SAYS.unread(seen.text) : seen.at === 'nothing-yet' ? ROUTE_SAYS['nothing-yet']() : ROUTE_SAYS.something(readable);
    showRoute(depositAddress, { at: seen.at === 'hash' ? 'something' : seen.at, readable, text, readAt: now() });
    return seen;
  }
  const isReadable = (seen: DepositSeen): boolean => seen.at !== 'something' || seen.readable;

  // ---- The record ----

  /** Stores a transaction id and shows the payment as sent. The caller holds the tab lock. */
  function keepTxid(attempt: Attempt, id: KnownTxid): void {
    unsaved.set(attempt.depositAddress, { attempt, id });
    if (storeUnsaved()) return showRecord();
    sent({ ...attempt, ended: null, ...id }, null);
  }

  /** True when no id is left that is only on the screen. The caller holds the tab lock. */
  function storeUnsaved(): boolean {
    for (const [address, u] of [...unsaved]) if (save(setTxid(c.fresh, u.attempt, u.id)) !== 'failed') unsaved.delete(address);
    dropNote();
    return unsaved.size === 0;
  }
  /** True when no decline is left that the record does not hold. The caller holds the tab lock. */
  function storeDecline(): boolean {
    if (!declined) return true;
    const { depositAddress, at } = declined;
    const how = save(endAttempt(depositAddress, 'declined', at));
    if (how === 'failed') return false;
    if (how === 'stored') c.used.delete(depositAddress);
    declined = null;
    dropNote();
    return true;
  }

  const submit = (txHash: string, depositAddress: string): void => void orElse<unknown>(() => ports.route.submitDeposit({ txHash, depositAddress }), null);

  function idle(notice: Note | null): void {
    reading.stop();
    shown = null;
    live.set({ pay: { at: 'idle', notice }, earlier: null });
    prepare.advance();
  }
  /** Out of a payment that is over or was never this tab's: time has passed, so BNB Chain and the wallet are read again. */
  function backToIdle(notice: Note | null): void {
    idle(notice);
    prepare.walletChanged();
    void prepare.readChain();
  }

  function showRecord(text?: string): void {
    if (!storeDecline()) return idle(note('DECLINED'));
    const read = box.read();
    if (read.at === 'unreadable') return live.set({ storage: note('STORAGE_UNREADABLE') });
    const a = read.at === 'ok' ? current(read.record) : null;
    const p = pay();
    if (!a) backToIdle(null);
    else if (a.txid) sent(a, read.at === 'ok' ? read.record.final : null);
    // Its window is open, and its answer will change the view. Only an earlier payment became known.
    else if (p.at === 'wallet' && p.depositAddress === a.depositAddress) showEarlier();
    else unclear(a, text ?? (p.at === 'unclear' && p.depositAddress === a.depositAddress ? p.text : UNCLEAR.stored()));
  }

  /** The record of the payment on the screen is gone, and the payment is not over. */
  let lost = false;
  /**
   * The browser's data was cleared: what this page knows is written back, so that nobody pays a second time. Another
   * tab may also have removed the payment after an end that this page has not heard of: so public data is read first.
   */
  async function putBack(a: Attempt): Promise<void> {
    const p = pay();
    const first = !lost;
    lost = true;
    if (p.at === 'sent' && first) await askAll(p, 0);
    await locked(() => {
      const q = pay();
      if (shown !== a || box.read().at !== 'none') return;
      if (q.at === 'unclear') save(keepOpen(c.fresh, a));
      else if (q.at === 'sent' && !isOver(q)) save(setTxid(c.fresh, a, { txid: q.txid, source: q.source, sentAt: q.sentAt }));
    });
  }

  function otherTab(): void {
    syncedAt = now();
    if (pay().at === 'other-tab') return;
    reading.stop();
    live.set({ pay: { at: 'other-tab' } });
  }

  let syncs = 0;
  let syncedAt = 0;
  async function sync(): Promise<void> {
    if (!c.started || c.pressing) return;
    const here = sameRun(c);
    const mine = ++syncs;
    syncedAt = now();
    if (unsaved.size > 0 || declined) {
      const write = await locked(() => storeUnsaved() && storeDecline());
      // `look` comes here again.
      if (!write?.value) {
        noteUnsaved();
        const known = [...unsaved.values()].at(-1);
        if (known && pay().at === 'idle') sent({ ...known.attempt, ...known.id }, null);
        return;
      }
    }
    /** Shows what needs no look at the tab lock. True when that was all. */
    const showPlain = (): boolean => {
      const read = box.read();
      const p = pay();
      if (read.at === 'unreadable') {
        live.set({ storage: note('STORAGE_UNREADABLE') });
        return true;
      }
      if (live.get().storage?.code === 'STORAGE_UNREADABLE') live.set({ storage: null });
      const a = read.at === 'ok' ? current(read.record) : null;
      const over = p.at === 'sent' && isOver(p);
      if (over && !(read.at === 'ok' && read.record.attempts.some((x) => x.depositAddress === p.depositAddress))) removed.add(p.depositAddress);
      if (shown && read.at === 'none' && (p.at === 'unclear' || (p.at === 'sent' && !over))) {
        void putBack(shown);
        return true;
      }
      lost = false;
      if (a?.txid) sent(a, read.at === 'ok' ? read.record.final : null);
      else if (a && p.at === 'unclear' && p.depositAddress === a.depositAddress) unclear(a, p.text);
      else if (a || p.at === 'other-tab') return false;
      // Another tab ended or removed the payment that is shown here.
      else if (p.at === 'sent' || p.at === 'unclear') backToIdle(null);
      return true;
    };
    if (!here() || c.pressing || showPlain()) return;
    const held: unknown = await orElse(() => ports.tabs.isHeld(c.lock), false);
    if (!here() || c.pressing || mine !== syncs || showPlain()) return;
    if (held === true) otherTab();
    else showRecord();
  }

  // ---- The wallet's answer ----

  function takeAnswer(a: Attempt, answer: SendAnswer): void {
    if (c.walletAsked === a) setWalletAsked(c, null);
    if (removed.has(a.depositAddress)) return;
    if (answer.at === 'txid') {
      keepTxid(a, { txid: answer.txid, source: 'wallet', sentAt: now() });
      submit(answer.txid, a.depositAddress);
      return;
    }
    // A late answer to a payment that is no longer the one on the screen changes no view.
    const p = pay();
    const onScreen = (p.at === 'wallet' || p.at === 'unclear') && p.depositAddress === a.depositAddress;
    if (answer.at === 'declined') {
      // The wallet and the route contradict each other: whoever pays again now may pay twice.
      if (onScreen && p.at === 'unclear' && p.route.at === 'something') return unclear(a, UNCLEAR.declinedButSeen(p.route.readable));
      declined = { depositAddress: a.depositAddress, at: now() };
      const stored = storeDecline();
      if (!onScreen) return;
      const read = box.read();
      // Something else is known by now, from another tab or about a payment given up before: that is shown.
      if (stored && read.at === 'ok' && current(read.record)) showRecord();
      else idle(note('DECLINED'));
      return;
    }
    save(keepOpen(c.fresh, a));
    if (!onScreen) return;
    const read = box.read();
    if (read.at === 'ok' && current(read.record)?.txid) showRecord();
    else unclear(a, answer.text);
  }

  async function takeLate(a: Attempt, sending: Promise<SendAnswer>): Promise<void> {
    const answer = await sending;
    // A press for a payment given up and started anew may hold the lock just now: it must not go on to the wallet.
    const waits = answer.at === 'txid' ? 1 : 0;
    c.lateIds += waits;
    // The lock may be with this page's own press, for as long as the wallet has the next payment.
    const take = async (): Promise<boolean> => {
      if (!c.holdsLock) return (await locked(() => takeAnswer(a, answer))) !== null;
      takeAnswer(a, answer);
      return true;
    };
    while (!(await take())) if (!c.holdsLock) await new Promise<void>((r) => void ports.clock.after(LIMITS.otherTabMs, r));
    c.lateIds -= waits;
    prepare.advance();
  }

  function revive(a: Attempt, seen: Extract<DepositSeen, { at: 'hash' | 'something' }>): void {
    if (seen.at === 'hash') return keepTxid(a, { txid: seen.txid, source: 'route', sentAt: null });
    if (save(reopen(a.depositAddress)) !== 'failed') return showRecord(UNCLEAR.earlier(seen.readable));
    idle(note('GIVE_UP_ROUTE_SEEN', seen.readable));
  }

  // ---- Actions ----

  async function useTxid(text: string): Promise<Note | null> {
    c.lastAct = now();
    const p = pay();
    const a = shown;
    if (p.at !== 'unclear' || !a) return note('TXID_NOT_NOW');
    const txid = txidFrom(text);
    if (!txid) return note('TXID_FORM');
    if ((await paysDeposit(ports.zcash, txid, p.depositAddress)) === 'no') return note('TXID_OTHER');
    const write = await locked(() => {
      keepTxid(a, { txid, source: 'typed', sentAt: null });
      const after = pay();
      return after.at === 'sent' && after.txid === txid;
    });
    if (!write) return note('LOCK_BUSY');
    if (!write.value) return note('TXID_KNOWN');
    submit(txid, p.depositAddress);
    return null;
  }

  async function giveUp(answers: GiveUpAnswers): Promise<Note | null> {
    c.lastAct = now();
    const p = pay();
    if (p.at !== 'unclear') return note('GIVE_UP_NOT_NOW');
    if (answers.walletSynced !== true || answers.noActivity !== true || answers.balanceUnchanged !== true) return note('GIVE_UP_ANSWERS');
    if (answers.declinedMyself !== true && now() < (p.askedAt ?? now()) + LIMITS.unclearWaitMs) return note('GIVE_UP_WAIT');
    const seen = await askRoute(p.depositAddress);
    const after = pay();
    if (seen.at === 'unread') return note('GIVE_UP_ROUTE_UNREAD');
    if (seen.at !== 'nothing-yet') return note('GIVE_UP_ROUTE_SEEN', isReadable(seen));
    if (after.at !== 'unclear' || after.depositAddress !== p.depositAddress) return note('GIVE_UP_NOT_NOW');
    if (after.route.at === 'something') return note('GIVE_UP_ROUTE_SEEN', after.route.readable);
    const write = await locked(() => save(endAttempt(p.depositAddress, 'gave-up', now())));
    if (!write) return note('LOCK_BUSY');
    if (write.value === 'stored') {
      // The payer looked into the wallet and says that nothing is going on there.
      setWalletAsked(c, null);
      backToIdle(note('GAVE_UP'));
      // One given up before may have gone out all the same: then that one is the payment now.
      await sync();
      return null;
    }
    if (write.value === 'failed') return note('STORAGE_CHANGE');
    await sync();
    return note('GIVE_UP_NOT_NOW');
  }

  async function checkNow(): Promise<void> {
    c.lastAct = now();
    const p = pay();
    if (!c.started || (p.at !== 'sent' && p.at !== 'unclear')) return;
    const invoice = p.at === 'unclear' ? readInvoice(ports, c.deployment, c.facts.terms) : null;
    await (p.at === 'sent' && track.final ? askAll(p, 0) : reading.start());
    const state = (await invoice)?.state;
    if (state) prepare.takeInvoice(state);
  }

  async function forget(): Promise<boolean> {
    c.lastAct = now();
    const p = pay();
    if (p.at !== 'sent' || !isOver(p)) return false;
    const write = await locked(() => save(forgetPayment(p.depositAddress)));
    if (!write || write.value === 'failed') return false;
    removed.add(p.depositAddress);
    unsaved.delete(p.depositAddress);
    dropNote();
    c.real = null;
    // The payment went out and came to its end, whatever the wallet still says about it.
    setWalletAsked(c, null);
    live.set({ chain: { at: 'checking' } });
    idle(null);
    prepare.walletChanged();
    // Another tab may have removed it before, and paid again since.
    await sync();
    await prepare.readChain();
    return true;
  }

  function look(): void {
    const p = pay();
    const due = p.at === 'other-tab' || unsaved.size > 0 || declined !== null || lost;
    if (due && !isRecent(syncedAt, now(), LIMITS.otherTabMs - 1)) void sync();
    if (p.at === 'wallet' && !p.overdue && now() - p.askedAt >= LIMITS.walletWindowMs) live.set({ pay: { ...p, overdue: true } });
    if (p.at === 'unclear') showRoute(p.depositAddress, p.route);
  }

  return { sync, showRecord, look, otherTab, unclear, takeAnswer, takeLate, revive, useTxid, giveUp, checkNow, forget, stop: reading.stop };
}
