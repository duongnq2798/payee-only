// What happens once the wallet was asked: the stored record is shown and followed until public data says how the
// payment ended (docs/SESSION.md sections 5.5 and 5.6). Every write of the record is made here or in press.ts, under the
// tab lock (M10).
import { encodeReceiptLink, formatZatoshi } from '@zecpay/core';
import { LIMITS } from '../config.js';
import { readInvoice } from '../invoices.js';
import { isRecent, txidFrom } from '../rules.js';
import { EARLIER_SENT, ROUTE_SAYS, UNCLEAR, note, type Words } from '../texts.js';
import type { GiveUpAnswers, Note, PayView } from '../types.js';
import { waitsForBridge, type Bridge } from './bridge.js';
import { orElse, sameRun, setWalletAsked, type PayContext } from './context.js';
import { askHistory, type Prepare } from './prepare.js';
import { createDeposits, type Shown } from './deposits.js';
import { createReading, newestOnly } from './reading.js';
import {
  countingId,
  current,
  endAttempt,
  forgetPayment,
  keepOpen,
  nameTxid,
  reopen,
  replaceTxid,
  setFinal,
  uncount,
  waitUntil,
  withId,
  type Attempt,
  type Change,
  type Final,
  type KnownTxid,
} from './record.js';
import {
  askAllSources,
  askFirstSource,
  depositSeen,
  finalOf,
  noFacts,
  readRoute,
  seenByBridge,
  seenById,
  seenOnZcash,
  stageOf,
  trackView,
  type DepositSeen,
  type RouteRead,
  type TrackFacts,
  type TxSeen,
} from './track.js';
import { minedFor, type SendAnswer } from './wallet-answers.js';

type Sent = Extract<PayView, { at: 'sent' }>;
type Unclear = Extract<PayView, { at: 'unclear' }>;

export interface Follow {
  /** Shows what the stored record describes. For a start, a change made by another tab, and `retry()`. */
  sync(): Promise<void>;
  /** The same for a caller that holds the tab lock: an open attempt is then at no wallet. */
  showRecord(): void;
  /** What passes with time: other tabs, the overdue answer, the wait before giving up, the bridge a sent payment waits for. */
  look(): void;
  otherTab(): void;
  unclear(a: Attempt, words: Words): void;
  /** What the wallet answered. The caller holds the tab lock. */
  takeAnswer(a: Attempt, answer: SendAnswer): void;
  /** The same for an answer that nobody waits for any more. */
  takeLate(a: Attempt, answer: Promise<SendAnswer>): Promise<void>;
  /**
   * What public data knows about a payment to this address, asked now (docs/SESSION.md section 5.5), or has shown before.
   * The regular reading, giving up and M7 decide by it.
   */
  whereItIs(depositAddress: string): Promise<DepositSeen>;
  /**
   * M2, M7: a deposit is known for an attempt that ended, so it did not end without a payment, and it is the payment
   * again. Without `a`: the one the record holds, while no other attempt decides. False when there is none. The caller
   * holds the tab lock.
   */
  revive(a?: Attempt): boolean;
  useTxid(text: string): Promise<Note | null>;
  giveUp(answers: GiveUpAnswers): Promise<Note | null>;
  checkNow(): Promise<void>;
  forget(): Promise<boolean>;
  stop(): void;
}

/** A sighting is stored when it makes the wait longer by this much: a source shows a waiting transaction again and again. */
const ENOUGH_LATER = 60_000;

/** The look-up on Zcash is part of the first round and of every so many-th after it: the sources answer a limited number of questions. */
const ZCASH_ROUNDS = 4;

/** A stage gets a time when the round before it ended at most this long ago: the slow rounds after a delivery, and an answer that takes its time. */
const SEEN_BEGIN_MS = 5 * LIMITS.pollMs;

function giveUpView(notBefore: number, seen: Unclear['seen'], now: number): Unclear['giveUp'] {
  const why =
    seen.at === 'something' ? note('GIVE_UP_ROUTE_SEEN', seen.readable)
    : seen.at === 'unread' ? note('GIVE_UP_ROUTE_UNREAD')
    : seen.at === 'asking' ? note('GIVE_UP_ROUTE_ASKING')
    : now < notBefore ? note('GIVE_UP_WAIT')
    : null;
  return { notBefore, possible: why === null, why };
}

/** Nothing more happens to this payment: it may be removed, and nothing is missed when it is gone. */
const isOver = (p: Sent): boolean => p.track.stage === 'delivered' || finalOf(p.track.stage) !== null;

export function createFollow(c: PayContext, bridge: Bridge, prepare: Prepare): Follow {
  const { ports, live, box } = c;
  const now = (): number => ports.clock.now();
  const pay = (): PayView => live.get().pay;
  /** Until when a transaction can still be mined whose id is named now, or that waits for a block now. */
  const canBeMinedUntil = (): number => now() + minedFor(ports.wallet);
  const deposits = createDeposits({ now, canBeMinedUntil });

  /** The attempt behind `unclear` and `sent`. */
  let shown: Attempt | null = null;
  /** Ids that this browser could not store. They stay on the screen, and are stored as soon as that works. */
  let unsaved: Array<{ attempt: Attempt; id: KnownTxid; openUntil: number }> = [];
  /** An attempt with everything this page knows of it, also the ids that are not stored yet. */
  function whole(a: Attempt): Attempt {
    const isShown = shown?.depositAddress === a.depositAddress && shown.askedAt === a.askedAt;
    return unsaved.filter((u) => u.attempt.depositAddress === a.depositAddress).reduce((x, u) => withId(x, u.id, u.openUntil), isShown && shown ? shown : a);
  }
  /** A decline that this browser could not store. Until that works the record says that the outcome is open. */
  let declined: { attempt: Attempt; at: number } | null = null;
  /** Payments that were removed after their end. A late answer of the wallet does not bring one back. */
  const removed = new Set<string>();
  /** The payment on the screen is removed, here or by another tab. No quote may name its address again (M1). */
  function noteRemoved(p: Sent): void {
    removed.add(p.depositAddress);
    c.used.add(p.depositAddress);
  }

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
  const noteUnsaved = (): void => live.set({ storage: note(unsaved.length > 0 ? 'STORAGE_COPY' : 'STORAGE_CHANGE') });
  /** What could not be stored is stored now, or has no meaning any more. */
  function dropNote(): void {
    const code = live.get().storage?.code;
    if (unsaved.length === 0 && !declined && (code === 'STORAGE_COPY' || code === 'STORAGE_CHANGE')) live.set({ storage: null });
  }

  // ---- The regular reading ----

  let track: TrackFacts = noFacts(null);
  /** When the last round about this payment ended; null before the first. */
  let lookedAt: number | null = null;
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
      if (p.at === 'unclear') await (n % ZCASH_ROUNDS === 0 ? whereItIs(p.depositAddress, () => isUnclear(p.depositAddress)) : askRoute(p.depositAddress));
      if (p.at === 'sent') {
        await askAll(p, n);
        const q = pay();
        if (q.at === 'sent' && q.depositAddress === p.depositAddress) lookedAt = now();
        if (n % 2 === 0) await seeIfNeverMined();
      }
    },
    // Until nothing can be mined any more nobody knows what becomes of it, and a round or two later the payer can act on it.
    goesOn() {
      const p = pay();
      return (p.at === 'unclear' || (p.at === 'sent' && p.track.stage === 'sent')) && now() < (shown?.openUntil ?? 0) + 3 * LIMITS.pollMs;
    },
    started() {
      showTrack(null);
      bridge.follow(true);
    },
    limit() {
      showTrack(note('TRACK_LIMIT'));
      bridge.follow(false);
    },
  });
  function done(): void {
    reading.end();
    showTrack(note('TRACK_DONE'));
  }
  const newestRoute = newestOnly(c);
  const newestInvoice = newestOnly(c);
  const newestZcash = newestOnly(c);
  const newestLookup = newestOnly(c);

  // ---- After the payment was sent ----

  function takeFacts(p: Sent, facts: Partial<TrackFacts>, errors: Partial<TrackFacts['errors']>): void {
    const shownNow = pay();
    if (shownNow.at !== 'sent' || shownNow.depositAddress !== p.depositAddress) return;
    const before = stageOf(track);
    track = { ...track, ...facts, errors: { ...track.errors, ...errors } };
    const stage = stageOf(track);
    // After a page load, or a time without a look, nobody knows when a stage began.
    if (stage !== before && lookedAt !== null && now() - lookedAt <= SEEN_BEGIN_MS) track = { ...track, since: { [stage]: now(), ...track.since } };
    showTrack(shownNow.track.stopped);
    tellRoute(shownNow);
    const end = finalOf(stageOf(track));
    if (end && !track.final && !track.undecided) void finish(shownNow, end);
  }

  async function askAll(p: Sent, n: number): Promise<void> {
    await Promise.all([trackRoute(p, n), trackInvoice(p), n % 2 === 0 && track.zcash?.at !== 'mined' ? trackZcash(p) : null]);
  }
  async function trackRoute(p: Sent, n: number): Promise<void> {
    const newest = newestRoute();
    const r = await readRoute(ports.route, p.depositAddress);
    // What the route has seen once stays seen (M2), also when no id is on the screen any more.
    deposits.take(p.depositAddress, hearRoute(p.depositAddress, r, newest()));
    if (!newest()) return;
    if (r.at === 'unread') return takeFacts(p, {}, { route: ROUTE_SAYS.unread(r.text) });
    if (r.at === 'bad-record') return takeFacts(p, { route: { ...track.route, readAt: now(), problem: r.text } }, { route: null });
    const isOther = (): boolean => {
      const q = pay();
      return r.problems.length === 0 && r.hashes.length > 0 && q.at === 'sent' && !r.hashes.includes(q.txid);
    };
    const which = isOther() ? await settleListed(p, r.hashes[0] as string, n % 2 === 0) : 'own';
    if (!newest()) return;
    // The id on the screen can be another one by now.
    const problem = r.problems[0] ?? (isOther() ? ROUTE_SAYS.otherId() : null);
    takeFacts(p, { route: { state: r.state, readAt: now(), problem, refundTo: r.refundTo }, hashes: r.hashes.length, undecided: isOther() && which === 'unknown' }, { route: null });
  }
  /**
   * The route lists another transaction than the one on the screen: which of them is the payment? A typed id gives way. The
   * wallet lets a payment expire that no block takes in time, and its Speed Up then sends another transaction, of which it
   * tells this page nothing. So the id that the wallet named gives way too, but not on the word of the route alone: the
   * listed transaction pays the deposit address and is in a block, or it waits for one and nobody knows the other.
   * `own`: the one on the screen is in a block and pays. `unknown`: that cannot be said yet.
   */
  async function settleListed(p: Sent, listed: string, asks: boolean): Promise<'own' | 'listed' | 'unknown'> {
    if (idOnScreen(p)?.zcash === 'paid') return 'own';
    let isMined = false;
    if (p.source !== 'typed') {
      if (!asks) return 'unknown';
      const [own, theirs] = await Promise.all([askAllSources(ports.zcash, p.txid, p.depositAddress), askAllSources(ports.zcash, listed, p.depositAddress)]);
      await keepSighting(p, own);
      if (own.at === 'mined') return 'own';
      isMined = theirs.at === 'mined';
      if (!isMined && !(theirs.at === 'waiting' && (own.at === 'unseen' || own.at === 'other'))) return 'unknown';
    }
    const next: KnownTxid = { txid: listed, source: 'route', sentAt: null, zcash: isMined ? 'paid' : null };
    return (await changeId(replaceTxid(p.depositAddress, p.txid, next))) ? 'listed' : 'unknown';
  }
  async function trackInvoice(p: Sent): Promise<void> {
    const newest = newestInvoice();
    const r = await readInvoice(ports, c.deployment, c.facts.terms);
    if (newest()) takeFacts(p, r.state ? { invoice: r.state } : {}, { invoice: r.error });
  }

  /** When a Zcash source last showed the transaction on the screen. */
  let sightedAt = 0;
  async function trackZcash(p: Sent): Promise<void> {
    const newest = newestZcash();
    const tx = await askFirstSource(ports.zcash, p.txid, p.depositAddress);
    await keepSighting(p, tx);
    if (!newest() || !idOnScreen(p)) return;
    if (tx.at === 'other' && !isListed(p)) return void (await changeId(uncount(p.depositAddress, p.txid, 'other'), () => idOnScreen(p) !== null && !isListed(p)));
    if (tx.at === 'mined' || tx.at === 'waiting') sightedAt = now();
    const misses = tx.at === 'unseen' && track.zcash !== null && track.zcash.at !== 'unseen' && isRecent(sightedAt, now(), LIMITS.zcashMissMs);
    takeFacts(p, tx.zcash && !misses ? { zcash: tx.zcash } : {}, { zcash: tx.error });
  }

  /** The route takes this transaction for the payment, so it is the payment, whatever a Zcash source says of it. */
  function isListed(p: Sent): boolean {
    const seen = deposits.of(p.depositAddress);
    return p.source === 'route' || (seen?.at === 'hash' && seen.by === 'route' && seen.txid === p.txid);
  }
  /** What is known about the id of this payment, while it is the one on the screen. */
  function idOnScreen(p: Sent): KnownTxid | null {
    const q = pay();
    const id = shown && countingId(shown);
    return q.at === 'sent' && q.depositAddress === p.depositAddress && id?.txid === p.txid ? id : null;
  }
  /**
   * Zcash shows the transaction on the screen. That is stored, because the next answer may not know it: one in a block is
   * the payment for good, and one that waits can be mined for some time from now on.
   */
  async function keepSighting(p: Sent, tx: TxSeen): Promise<void> {
    const seen = seenById(p.txid, tx);
    const id = idOnScreen(p);
    if (!seen || !id || !shown) return;
    deposits.take(p.depositAddress, seen);
    const a = shown;
    if (id.zcash === 'paid' || (seen.by === 'waiting' && canBeMinedUntil() - a.openUntil < ENOUGH_LATER)) return;
    await locked(() => keepTxid(a, idOf(a, seen)));
  }

  /** Ids that the route was told of. */
  const told = new Set<string>();
  /**
   * The route may be told of a transaction, which can make it start sooner. It is told once public Zcash data knows the
   * transaction, and not before: else what the route says of a deposit could be an echo of an id that never was one.
   */
  function tellRoute(p: Sent): void {
    if (p.source === 'route' || told.has(p.txid) || track.route.state !== 'PENDING_DEPOSIT' || track.hashes > 0 || !track.zcash || track.zcash.at === 'unseen') return;
    told.add(p.txid);
    void orElse<unknown>(() => ports.route.submitDeposit({ txHash: p.txid, depositAddress: p.depositAddress }), null);
  }

  /** The time in which the transaction on the screen could be mined is over, and nobody has seen it. */
  function isOverdue(p: Sent): boolean {
    const id = idOnScreen(p);
    if (!id || !shown || id.source === 'route' || id.zcash === 'paid' || now() < shown.openUntil || deposits.of(p.depositAddress)) return false;
    return track.route.state === 'PENDING_DEPOSIT' && track.hashes === 0 && track.route.problem === null && track.errors.route === null;
  }
  /**
   * An id that nobody knows by then is no sign of a payment. What became of it is as unclear as without one, and the payer
   * can give it up (5.5). `askZcash` still asks for it.
   */
  async function seeIfNeverMined(): Promise<void> {
    const p = pay();
    if (p.at !== 'sent' || !isOverdue(p)) return;
    const tx = await askAllSources(ports.zcash, p.txid, p.depositAddress);
    if (tx.at === 'unseen' || tx.at === 'other') return void (await changeId(uncount(p.depositAddress, p.txid, tx.at), () => isOverdue(p)));
    return keepSighting(p, tx);
  }
  /** Another id counts from now on, or none does. `still`: whether that holds once the lock is free. */
  async function changeId(change: Change, still = (): boolean => true): Promise<boolean> {
    const write = await locked(() => {
      if (!still()) return null;
      // An id that could not be stored would be gone with the one on the screen.
      storeUnsaved();
      const how = save(change);
      if (how === 'stored') showRecord();
      return how;
    });
    // The record is not what the screen shows: a store can keep a change without being able to confirm it.
    if (write?.value === 'left') await sync();
    return write?.value === 'stored';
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
    const known = countingId(a);
    if (!known) return;
    shown = a;
    const id = { txid: known.txid, source: known.source, sentAt: known.sentAt, receiptLink: receiptLinkOf(a, known.txid) };
    if (old.at === 'sent' && old.depositAddress === a.depositAddress) {
      // What the route and BNB Chain said is about the deposit address and still holds.
      if (old.txid !== id.txid) {
        track = { ...track, zcash: null, undecided: false, errors: { ...track.errors, zcash: null } };
        // Then a Zcash source had seen the other one, and nobody has seen this one.
        if (stageOf(track) === 'sent') track = { ...track, since: {} };
      }
      live.set({ pay: { ...old, ...id, track: trackView(track, old.track.polling, old.track.stopped) } });
      showEarlier();
      if (final && !track.final) {
        track = { ...track, final };
        done();
      } else if (!track.final && reading.state() === 'off') void reading.start();
      return;
    }
    reading.stop();
    lookedAt = null;
    track = noFacts(final);
    live.set({ pay: { at: 'sent', ...id, zec: formatZatoshi(BigInt(a.zat)), depositAddress: a.depositAddress, track: trackView(track, false, null) } });
    showEarlier();
    if (final) done();
    else void reading.start();
  }

  /** Payments the payer gave up for which an id is known, whether it is stored yet or not. */
  function showEarlier(): void {
    const p = pay();
    const read = box.read();
    const known = new Map<string, Attempt>();
    for (const a of [...unsaved.map((u) => u.attempt), ...(read.at === 'ok' ? read.record.attempts : [])]) known.set(a.depositAddress, whole(a));
    if (shown) known.delete(shown.depositAddress);
    const payments = [...known.values()].flatMap((a) =>
      a.txid ? [{ txid: a.txid, zec: formatZatoshi(BigInt(a.zat)), depositAddress: a.depositAddress, receiptLink: receiptLinkOf(a, a.txid) }] : [],
    );
    live.set({ earlier: payments.length > 0 ? { text: EARLIER_SENT[p.at === 'sent' ? 'sent' : 'open'](), payments } : null });
  }

  // ---- While the outcome is unclear ----

  /** The last words about the address on the screen: of the route, and of the lookup behind it, for which the bridge spoke when Zcash could not be checked. */
  interface Heard {
    route: DepositSeen | null;
    behind: DepositSeen | null;
    byBridge: boolean;
  }
  const NOTHING_HEARD: Heard = { route: null, behind: null, byBridge: false };
  let heard = NOTHING_HEARD;

  /** The words about the payment on the screen. */
  let words: Words = '';
  const textWith = (seen: Unclear['seen']): string => (typeof words === 'string' ? words : words(seen));

  function unclear(a: Attempt, next: Words): void {
    const old = pay();
    const same = old.at === 'unclear' && old.depositAddress === a.depositAddress;
    if (!same) heard = NOTHING_HEARD;
    const known = deposits.of(a.depositAddress);
    const seen: Unclear['seen'] = same ? old.seen : known ? seenView(known, now()) : { at: 'asking', readable: true, text: ROUTE_SAYS.asking(), readAt: null };
    shown = a;
    words = next;
    live.set({
      pay: {
        at: 'unclear',
        text: textWith(seen),
        askedAt: a.askedAt,
        zec: formatZatoshi(BigInt(a.zat)),
        depositAddress: a.depositAddress,
        seen,
        giveUp: giveUpView(a.openUntil, seen, now()),
      },
    });
    showEarlier();
    if (!same || reading.state() === 'off') void reading.start();
  }

  const isUnclear = (depositAddress: string): boolean => {
    const p = pay();
    return p.at === 'unclear' && p.depositAddress === depositAddress;
  };
  const isReadable = (seen: DepositSeen): boolean => seen.at !== 'something' || seen.readable;
  const seenView = (s: DepositSeen, readAt: number | null): Unclear['seen'] => ({ at: s.at === 'hash' ? 'something' : s.at, readable: isReadable(s), text: s.text, readAt });
  const withSeen = (p: Unclear, seen: Unclear['seen']): Unclear => ({ ...p, text: textWith(seen), seen, giveUp: giveUpView(p.giveUp.notBefore, seen, now()) });

  /** The payment on the screen with what is known now. A deposit that was seen counts first, then the lookup behind a route that has seen nothing. */
  function withHeard(p: Unclear): Unclear {
    const { route, behind } = heard;
    const known = deposits.of(p.depositAddress);
    const seen = known ?? (route?.at === 'nothing-yet' && behind ? behind : route);
    // A route without an answer makes older knowledge no younger.
    return seen ? withSeen(p, seenView(seen, known && route?.at === 'unread' ? p.seen.readAt : now())) : p;
  }
  function showHeard(): void {
    const p = pay();
    if (p.at === 'unclear') live.set({ pay: withHeard(p) });
  }
  /** One screen does not call the bridge moving and still: a newer look takes the word of an older one. */
  bridge.onLook((p, looked) => {
    if (p.at !== 'unclear' || !heard.byBridge) return p;
    heard = { ...heard, behind: seenByBridge(looked) };
    return withHeard(p);
  });

  /** `goesOn`: whether an answer still leads to the next question about the address. */
  async function whereItIs(depositAddress: string, goesOn = (): boolean => true): Promise<DepositSeen> {
    const here = sameRun(c);
    const route = await askRoute(depositAddress);
    if (route.at !== 'nothing-yet') return route;
    return here() && goesOn() ? askZcash(depositAddress, goesOn) : seenByBridge('unread');
  }

  /** What is known after a question. A deposit of a payment that is not open any more brings it back (`sync`). */
  function learn(depositAddress: string, seen: DepositSeen): DepositSeen {
    const known = deposits.take(depositAddress, seen);
    if (deposits.of(depositAddress) && !isUnclear(depositAddress)) void sync();
    return known;
  }
  /** What the route says of an address. An answer that no other has overtaken ends a record of it that nobody could read. */
  function hearRoute(depositAddress: string, r: RouteRead, isNewest: boolean): DepositSeen {
    const route = depositSeen(r);
    if (isNewest && route.at === 'nothing-yet') deposits.routeHasNone(depositAddress);
    return route;
  }
  /** A transaction that is known for the unclear payment on the screen becomes the payment. */
  async function takeHash(depositAddress: string): Promise<void> {
    const a = shown;
    const seen = deposits.of(depositAddress);
    if (a && seen?.at === 'hash' && isUnclear(depositAddress)) await locked(() => keepTxid(a, idOf(a, seen)));
  }

  async function askRoute(depositAddress: string): Promise<DepositSeen> {
    const newest = newestRoute();
    const r = await readRoute(ports.route, depositAddress);
    const isNewest = newest();
    const route = hearRoute(depositAddress, r, isNewest);
    const seen = learn(depositAddress, route);
    if (!isNewest || !isUnclear(depositAddress)) return seen;
    heard = { ...heard, route };
    await takeHash(depositAddress);
    showHeard();
    return seen;
  }

  /** Ids that were named for a payment to this address. While none of them counts, each may still turn out to be the payment. */
  function namedFor(depositAddress: string): string[] {
    const read = box.read();
    const a = (read.at === 'ok' && read.record.attempts.findLast((x) => x.depositAddress === depositAddress)) || (shown?.depositAddress === depositAddress ? shown : null);
    return a ? whole(a).ids.flatMap((x) => (x.zcash === 'other' ? [] : [x.txid])) : [];
  }

  async function askZcash(depositAddress: string, goesOn: () => boolean): Promise<DepositSeen> {
    const newest = newestLookup();
    // Each answer counts at once: one question that takes long must not hold back what another one has found (M2).
    const take = async (seen: DepositSeen | null): Promise<DepositSeen | null> => {
      if (seen?.at !== 'hash' && seen?.at !== 'something') return seen;
      learn(depositAddress, seen);
      await takeHash(depositAddress);
      showHeard();
      return seen;
    };
    const byId = namedFor(depositAddress).map(async (txid) => take(seenById(txid, await askAllSources(ports.zcash, txid, depositAddress))));
    const [history, ...ids] = await Promise.all([askHistory(c, depositAddress, now()).then(({ outcome }) => take(seenOnZcash(outcome))), ...byId]);
    const onZcash = ids.find((x) => x !== null) ?? history;
    const behind = onZcash ?? seenByBridge(goesOn() ? await bridge.ask() : 'unread');
    const seen = learn(depositAddress, behind);
    if (newest() && isUnclear(depositAddress)) {
      heard = { ...heard, behind, byBridge: onZcash === null };
      showHeard();
    }
    return seen;
  }

  // ---- The record ----

  /** A transaction that pays the deposit address, as an id of this attempt: who named it first stays with it. */
  function idOf(a: Attempt, seen: Extract<Shown, { at: 'hash' }>): KnownTxid {
    const old = whole(a).ids.find((x) => x.txid === seen.txid);
    return { ...(old ?? { txid: seen.txid, source: 'route', sentAt: null, zcash: null }), ...(seen.by === 'mined' ? { zcash: 'paid' } : {}) };
  }

  /** Stores an id, or what became known about it, and shows the payment. The caller holds the tab lock. */
  function keepTxid(attempt: Attempt, id: KnownTxid): void {
    const others = unsaved.filter((u) => u.attempt.depositAddress !== attempt.depositAddress || u.id.txid !== id.txid);
    unsaved = [...others, { attempt: whole(attempt), id, openUntil: canBeMinedUntil() }];
    if (storeUnsaved()) return showRecord();
    sent({ ...whole(attempt), ended: null }, null);
  }

  /** True when no id is left that is only on the screen. The caller holds the tab lock. */
  function storeUnsaved(): boolean {
    unsaved = unsaved.filter((u) => save(nameTxid(c.fresh, u.attempt, u.id, u.openUntil)) === 'failed');
    dropNote();
    return unsaved.length === 0;
  }
  /** True when no decline is left that the record does not hold. The caller holds the tab lock. */
  function storeDecline(): boolean {
    if (!declined) return true;
    const { attempt, at } = declined;
    const how = save(endAttempt(attempt, 'declined', at));
    if (how === 'failed') return false;
    if (how === 'stored') c.used.delete(attempt.depositAddress);
    declined = null;
    dropNote();
    return true;
  }

  function idle(notice: Note | null): void {
    reading.stop();
    shown = null;
    live.set({ pay: { at: 'idle', notice }, earlier: null });
    prepare.advance();
  }
  /** Out of a payment that is over or was never this tab's: time has passed, so BNB Chain and the wallet are read again. */
  function backToIdle(notice: Note | null): void {
    bridge.anew();
    idle(notice);
    prepare.walletChanged();
    void prepare.readChain();
  }

  function storedWords(a: Attempt): Words {
    const last = a.ids.at(-1);
    return !last ? UNCLEAR.stored() : last.zcash === 'other' ? UNCLEAR.otherPayee(last.txid) : UNCLEAR.neverMined(last.txid);
  }
  function showRecord(next?: Words): void {
    if (!storeDecline()) return idle(note('DECLINED'));
    const read = box.read();
    if (read.at === 'unreadable') return live.set({ storage: note('STORAGE_UNREADABLE') });
    const a = read.at === 'ok' ? current(read.record) : null;
    const p = pay();
    if (!a) backToIdle(null);
    else if (a.txid) sent(a, read.at === 'ok' ? read.record.final : null);
    // Its window is open, and its answer will change the view. Only an earlier payment became known.
    else if (p.at === 'wallet' && p.depositAddress === a.depositAddress) showEarlier();
    else unclear(a, next ?? (p.at === 'unclear' && p.depositAddress === a.depositAddress ? words : storedWords(a)));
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
      if (q.at === 'unclear' || (q.at === 'sent' && !isOver(q))) save(keepOpen(c.fresh, { ...whole(a), ended: null }));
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
  /** An attempt that ended has to be the payment again, as soon as the lock is free. */
  let comesBack = false;
  async function sync(): Promise<void> {
    if (!c.started || c.pressing) return;
    const here = sameRun(c);
    const mine = ++syncs;
    syncedAt = now();
    // The lock may be with another tab: `look` comes here again.
    comesBack = seenAfterItsEnd() !== null && !(await locked(revive))?.value;
    if (unsaved.length > 0 || declined) {
      const write = await locked(() => storeUnsaved() && storeDecline());
      // `look` comes here again.
      if (!write?.value) {
        noteUnsaved();
        const last = unsaved.at(-1);
        if (last && pay().at === 'idle') sent({ ...whole(last.attempt), ended: null }, null);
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
      if (over && !(read.at === 'ok' && read.record.attempts.some((x) => x.depositAddress === p.depositAddress))) noteRemoved(p);
      if (shown && read.at === 'none' && (p.at === 'unclear' || (p.at === 'sent' && !over))) {
        void putBack(shown);
        return true;
      }
      lost = false;
      if (a?.txid) sent(a, read.at === 'ok' ? read.record.final : null);
      else if (a && p.at === 'unclear' && p.depositAddress === a.depositAddress) unclear(a, words);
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
    if (answer.at === 'txid') return keepTxid(a, byWallet(answer.txid));
    // A late answer to a payment that is no longer the one on the screen changes no view.
    const p = pay();
    const onScreen = (p.at === 'wallet' || p.at === 'unclear') && p.depositAddress === a.depositAddress;
    const known = deposits.of(a.depositAddress);
    if (answer.at === 'declined' && !known) {
      declined = { attempt: a, at: now() };
      const stored = storeDecline();
      if (!onScreen) return;
      const read = box.read();
      // Something else is known by now, from another tab or about an attempt that ended before: that is shown.
      if (stored && read.at === 'ok' && current(read.record)) showRecord();
      else if (!stored || !revive()) idle(note('DECLINED'));
      return;
    }
    save(keepOpen(c.fresh, { ...whole(a), ended: null }));
    if (answer.at === 'open' && answer.notSent) save(waitUntil(a, now() + LIMITS.notSentWaitMs));
    if (!onScreen) return;
    const read = box.read();
    const stored = read.at === 'ok' ? current(read.record) : null;
    if (stored?.txid) showRecord();
    // The wallet and public data can contradict each other: whoever pays again then may pay twice.
    else unclear(stored?.depositAddress === a.depositAddress ? stored : a, answer.at === 'declined' ? UNCLEAR.declined() : answer.words);
  }
  const byWallet = (txid: string): KnownTxid => ({ txid, source: 'wallet', sentAt: now(), zcash: null });

  async function takeLate(a: Attempt, sending: Promise<SendAnswer>): Promise<void> {
    const answer = await sending;
    // A press for a payment given up and started anew may hold the lock just now: it must not go on to the wallet.
    const waits = answer.at === 'txid' ? 1 : 0;
    c.lateIds += waits;
    // The other tabs must know it at once as well: the one that holds the lock may be about to ask its wallet.
    if (answer.at === 'txid' && !removed.has(a.depositAddress)) {
      box.keepLate(withId(a, byWallet(answer.txid), canBeMinedUntil()));
      void sync();
    }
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

  function seenAfterItsEnd(): Attempt | null {
    const read = box.read();
    return read.at === 'ok' && !current(read.record) ? (read.record.attempts.findLast((a) => deposits.of(a.depositAddress)) ?? null) : null;
  }
  function revive(a = seenAfterItsEnd()): boolean {
    const seen = a && deposits.of(a.depositAddress);
    if (!seen) return false;
    const how = save(reopen(a.depositAddress));
    if (seen.at === 'hash') keepTxid(a, idOf(a, seen));
    else if (how !== 'failed') showRecord(a.ended?.why === 'declined' ? UNCLEAR.declined() : UNCLEAR.earlier());
    else idle(note('GIVE_UP_ROUTE_SEEN', seen.readable));
    return true;
  }

  // ---- Actions ----

  async function useTxid(text: string): Promise<Note | null> {
    c.lastAct = now();
    const p = pay();
    const a = shown;
    if (p.at !== 'unclear' || !a) return note('TXID_NOT_NOW');
    const txid = txidFrom(text);
    if (!txid) return note('TXID_FORM');
    const tx = await askAllSources(ports.zcash, txid, p.depositAddress);
    const old = whole(a).ids.find((x) => x.txid === txid);
    if (tx.at === 'other') return note('TXID_OTHER');
    // It was named before and does not count: its time is over, or it pays somebody else. Naming it again changes nothing.
    if (old && tx.at !== 'mined' && tx.at !== 'waiting') return note(old.zcash === 'other' ? 'TXID_OTHER' : 'TXID_UNSEEN');
    const write = await locked(() => {
      keepTxid(a, { txid, source: 'typed', sentAt: null, zcash: tx.at === 'mined' ? 'paid' : null });
      const after = pay();
      return after.at === 'sent' && after.txid === txid;
    });
    if (!write) return note('LOCK_BUSY');
    return write.value ? null : note('TXID_KNOWN');
  }

  async function giveUp(answers: GiveUpAnswers): Promise<Note | null> {
    c.lastAct = now();
    const p = pay();
    if (p.at !== 'unclear') return note('GIVE_UP_NOT_NOW');
    if (answers.walletSynced !== true || answers.noActivity !== true || answers.balanceUnchanged !== true) return note('GIVE_UP_ANSWERS');
    if (answers.declinedMyself !== true && now() < p.giveUp.notBefore) return note('GIVE_UP_WAIT');
    const seen = await whereItIs(p.depositAddress);
    if (seen.at === 'unread') return note('GIVE_UP_ROUTE_UNREAD');
    if (seen.at !== 'nothing-yet') return note('GIVE_UP_ROUTE_SEEN', isReadable(seen));
    // What the payer said is about this request to the wallet. The next one can go to the same deposit address.
    const after = pay();
    if (after.at !== 'unclear' || after.depositAddress !== p.depositAddress || after.askedAt !== p.askedAt) return note('GIVE_UP_NOT_NOW');
    const { depositAddress, askedAt } = p;
    // The regular reading may have found a deposit while the lock was asked for.
    const write = await locked(() => (deposits.of(depositAddress) ? null : save(endAttempt({ depositAddress, askedAt }, 'gave-up', now()))));
    if (!write) return note('LOCK_BUSY');
    if (write.value === null) return note('GIVE_UP_ROUTE_SEEN', isReadable(deposits.of(depositAddress) ?? seen));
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
    noteRemoved(p);
    unsaved = unsaved.filter((u) => u.attempt.depositAddress !== p.depositAddress);
    dropNote();
    c.real = null;
    // The payment went out and came to its end, whatever the wallet still says about it.
    setWalletAsked(c, null);
    live.set({ chain: { at: 'checking' } });
    bridge.anew();
    idle(null);
    prepare.walletChanged();
    // Another tab may have removed it before, and paid again since.
    await sync();
    await prepare.readChain();
    return true;
  }

  function look(): void {
    const p = pay();
    const due = p.at === 'other-tab' || unsaved.length > 0 || declined !== null || lost || comesBack;
    if (due && !isRecent(syncedAt, now(), LIMITS.otherTabMs - 1)) void sync();
    if (p.at === 'wallet' && !p.overdue && now() - p.askedAt >= LIMITS.walletWindowMs) live.set({ pay: { ...p, overdue: true } });
    if (p.at === 'unclear') live.set({ pay: withSeen(p, p.seen) });
    const waited = shown !== null && now() - shown.askedAt >= LIMITS.bridgeTrackAfterMs;
    // A stand-still that is on the screen is looked at again before that too: it may be over.
    const matters = waited || live.get().bridge.at === 'still';
    if (matters && waitsForBridge(p) && reading.state() === 'on') bridge.renew(LIMITS.bridgeAgainMs);
  }

  return { sync, showRecord, look, otherTab, unclear, takeAnswer, takeLate, whereItIs, revive, useTxid, giveUp, checkNow, forget, stop: reading.stop };
}
