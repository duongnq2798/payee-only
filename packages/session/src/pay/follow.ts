// What happens once the wallet was asked: the stored record is shown and followed until public data says how the
// payment ended (docs/SESSION.md sections 5.5 and 5.6). Every write of the record is made here or in press.ts, under the
// tab lock (M10).
import { encodeReceiptLink, formatZatoshi, type RouteState } from '@zecpay/core';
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
  asKnown,
  clearFinal,
  countingId,
  current,
  endAttempt,
  forgetPayment,
  isSame,
  latestFor,
  nameTxid,
  reopen,
  replaceTxid,
  restore,
  setFinal,
  uncount,
  waitUntil,
  withId,
  withdraw,
  type Attempt,
  type Change,
  type Final,
  type KnownTxid,
  type RecordRead,
} from './record.js';
import {
  askAllSources,
  askFirstSource,
  depositSeen,
  finalOf,
  isDoubtful,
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
  /** For a session that starts again: it knows no more than a new page, because another tab may have removed the payment since. */
  anew(): void;
  unclear(a: Attempt, words: Words): void;
  /** M1: the store may hold this attempt, for which the wallet was not asked. It is taken back, now or as soon as that works. The caller holds the tab lock. */
  takeBack(a: Attempt): void;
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
   * again. While another attempt decides, its transaction is stored with it and shown as `earlier`. Without `a`: the one
   * the record holds. False when there is none. The caller holds the tab lock.
   */
  revive(a?: Attempt): boolean;
  useTxid(text: string): Promise<Note | null>;
  giveUp(answers: GiveUpAnswers): Promise<Note | null>;
  checkNow(): Promise<void>;
  forget(): Promise<boolean>;
  stop(): void;
}

/** A source shows a waiting transaction again and again. Not each time is a write: the time that is stored has this much on top. */
const SIGHTING_MARGIN_MS = 60_000;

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
/** The same by the word of the route alone. */
const isEnd = (state: RouteState | null): boolean => state === 'SUCCESS' || state === 'REFUNDED' || state === 'FAILED';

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
    const isShown = shown !== null && isSame(shown, a);
    return unsaved
      .filter((u) => u.attempt.depositAddress === a.depositAddress)
      .reduce((x, u) => withId(x, u.id, u.openUntil, isShown && track.final !== null), isShown && shown ? shown : a);
  }
  /** What the record held when it could be read last. A store that fails now takes none of it from the screen. */
  let lastRead: Attempt[] = [];
  /** Each reading of the record in this file. Right after one that worked the store can fail: what it said is still known. */
  function readRecord(): RecordRead {
    const read = box.read();
    if (read.at !== 'unreadable') lastRead = read.at === 'ok' ? read.record.attempts : [];
    return read;
  }
  /** The last payment to each deposit address of this request, whether it is stored yet or not. */
  function attempts(): Attempt[] {
    readRecord();
    const known = new Map<string, Attempt>();
    for (const a of [...(shown ? [shown] : []), ...unsaved.map((u) => u.attempt), ...lastRead]) known.set(a.depositAddress, a);
    return [...known.values()].map(whole);
  }
  /**
   * What the record must still learn about a question to the wallet, because this browser could not store it. `notice`: the
   * wallet declined, or was not asked, and until that is stored the record says that the outcome is open. Null: the wallet
   * says that it sent nothing, so the wait is shorter; the payment stays on the screen.
   */
  let undone: Array<{ attempt: Attempt; change: Change; notice: 'DECLINED' | 'STORAGE_WRITE' | null }> = [];
  /** Payments that were removed after their end. No late answer brings one back: not of the wallet, and not of a source. */
  const removed = new Set<string>();
  /** A payment was removed, here or by another tab. No quote may name its address again (M1). */
  function noteRemoved(depositAddress: string): void {
    removed.add(depositAddress);
    c.used.add(depositAddress);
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
  const noteUnsaved = (): void => live.set({ storage: note(unsaved.length > 0 ? 'STORAGE_COPY' : undone.some((u) => u.notice === 'STORAGE_WRITE') ? 'STORAGE_WRITE' : 'STORAGE_CHANGE') });
  /** What could not be stored is stored now, or has no meaning any more. */
  function dropNote(): void {
    const code = live.get().storage?.code;
    if (unsaved.length === 0 && undone.length === 0 && (code === 'STORAGE_COPY' || code === 'STORAGE_CHANGE')) live.set({ storage: null });
  }

  // ---- The regular reading ----

  let track: TrackFacts = noFacts(null);
  /** When the last round about this payment ended; null before the first. */
  let lookedAt: number | null = null;
  function showTrack(stopped: Note | null): void {
    const p = pay();
    if (p.at === 'sent') live.set({ pay: { ...p, track: trackView(track, p.txid, BigInt(shown?.zat ?? 0), reading.state() === 'on', stopped) } });
  }
  const reading = createReading(c, {
    pace() {
      const p = pay();
      return p.at === 'sent' && p.track.stage === 'delivered' ? 4 * LIMITS.pollMs : LIMITS.pollMs;
    },
    async round(n) {
      const here = sameRun(c);
      const p = pay();
      if (p.at === 'unclear') await (n % ZCASH_ROUNDS === 0 ? whereItIs(p.depositAddress, () => isUnclear(p.depositAddress)) : askRoute(p.depositAddress));
      if (p.at === 'sent') {
        await askAll(p, n);
        if (!here()) return;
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
    const id = idOnScreen(shownNow);
    if (end && !track.final && id && !isDoubtful(track, id)) void finish(shownNow, end);
  }

  async function askAll(p: Sent, n: number): Promise<void> {
    await Promise.all([trackRoute(p, n), trackInvoice(p), n % 2 === 0 && track.zcash?.at !== 'mined' ? trackZcash(p) : null, n % ZCASH_ROUNDS === 0 ? trackOthers(p) : null]);
  }
  async function trackRoute(p: Sent, n: number): Promise<void> {
    const newest = newestRoute();
    const r = await readRoute(ports.route, c.facts, p.depositAddress);
    // What the route has seen once stays seen (M2), also when no id is on the screen any more.
    deposits.take(p.depositAddress, hearRoute(p.depositAddress, r, newest()));
    if (!newest()) return;
    if (r.at === 'unread') return takeFacts(p, {}, { route: ROUTE_SAYS.unread(r.text) });
    if (r.at === 'bad-record') return takeFacts(p, { route: { ...track.route, readAt: now() }, unread: r.text }, { route: null });
    const listed = r.hashes[0];
    if (listed !== undefined && !r.hashes.includes(p.txid) && idOnScreen(p)) await settleListed(p, listed, r.problems.length === 0, n % 2 === 0);
    if (!newest()) return;
    takeFacts(p, { route: { state: r.state, readAt: now(), refundTo: r.refundTo }, listed: r.hashes, unread: r.problems[0] ?? null }, { route: null });
  }
  /**
   * The route lists another transaction than the one on the screen: which of them is the payment? A typed id gives way. The
   * wallet lets a payment expire that no block takes in time, and its Speed Up then sends another transaction, of which it
   * tells this page nothing. So the id that the wallet named gives way too, but not on the word of the route alone: the
   * listed transaction pays the deposit address and is in a block, or it waits for one and nobody knows the other. The same
   * goes for a typed id while a part of the list cannot be read (`isWhole` false): it may stand there.
   */
  async function settleListed(p: Sent, listed: string, isWhole: boolean, asks: boolean): Promise<void> {
    if (idOnScreen(p)?.zcash === 'paid') return;
    let isMined = false;
    if (p.source !== 'typed' || !isWhole) {
      if (!asks) return;
      const here = sameRun(c);
      const [own, theirs] = await Promise.all([askAllSources(ports.zcash, p.txid, p.depositAddress), askAllSources(ports.zcash, listed, p.depositAddress)]);
      if (!here()) return;
      await keepSighting(p.txid, own);
      if (own.at === 'mined') return;
      isMined = theirs.at === 'mined';
      if (!isMined && !(theirs.at === 'waiting' && (own.at === 'unseen' || own.at === 'other'))) return;
    }
    await changeId(replaceTxid(p.depositAddress, p.txid, { txid: listed, source: 'route', sentAt: null, zcash: isMined ? 'paid' : null }));
  }
  async function trackInvoice(p: Sent): Promise<void> {
    const newest = newestInvoice();
    const r = await readInvoice(ports, c.deployment, c.facts.terms);
    if (newest()) takeFacts(p, r.state ? { invoice: r.state } : {}, { invoice: r.error });
  }

  /** When a Zcash source last showed the transaction on the screen. */
  let sightedAt = 0;
  async function trackZcash(p: Sent): Promise<void> {
    const here = sameRun(c);
    const newest = newestZcash();
    const tx = await askFirstSource(ports.zcash, p.txid, p.depositAddress);
    if (!here()) return;
    await keepSighting(p.txid, tx);
    if (!newest() || !idOnScreen(p)) return;
    if (tx.at === 'other' && !isListed(p)) return void (await changeId(uncount(p.depositAddress, p.txid, 'other'), () => idOnScreen(p) !== null && !isListed(p)));
    if (tx.at === 'mined' || tx.at === 'waiting') sightedAt = now();
    const misses = tx.at === 'unseen' && track.zcash !== null && track.zcash.at !== 'unseen' && isRecent(sightedAt, now(), LIMITS.zcashMissMs);
    takeFacts(p, tx.zcash && !misses ? { zcash: tx.zcash } : {}, { zcash: tx.error });
  }

  /** While nobody has shown that the transaction on the screen is the payment, another one that was named can turn out to be it. */
  async function trackOthers(p: Sent): Promise<void> {
    if (isListed(p) || idOnScreen(p)?.zcash === 'paid') return;
    const here = sameRun(c);
    const ask = async (txid: string): Promise<void> => {
      const tx = await askAllSources(ports.zcash, txid, p.depositAddress);
      if (here()) await keepSighting(txid, tx);
    };
    await Promise.all(namedFor(p.depositAddress).filter((txid) => txid !== p.txid).map(ask));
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
   * Zcash shows a transaction that was named for a payment. That is stored, because the next answer may not know it: one in
   * a block is the payment for good, and one that waits can be mined for some time from now on. It belongs to the payment
   * whose deposit address it pays, whatever is on the screen: that can be one the payer gave up.
   */
  async function keepSighting(txid: string, tx: TxSeen): Promise<void> {
    for (const a of attempts()) {
      const seen = seenById(txid, tx, a.depositAddress);
      if (!seen) continue;
      deposits.take(a.depositAddress, seen);
      const isKept = a.ids.some((x) => x.txid === txid && x.zcash === 'paid') || (seen.by === 'waiting' && a.txid === txid && canBeMinedUntil() <= a.openUntil);
      if (!isKept) await locked(() => keepShown(a, seen, SIGHTING_MARGIN_MS));
    }
  }

  /** Ids that the route was told of. */
  const told = new Set<string>();
  /**
   * The route may be told of a transaction, which can make it start sooner. It is told once Zcash has the transaction in a
   * block, and not before: what the route says of a deposit could else be an echo of one that expired and paid nothing.
   */
  function tellRoute(p: Sent): void {
    if (p.source === 'route' || told.has(p.txid) || track.route.state !== 'PENDING_DEPOSIT' || track.listed.length > 0 || track.zcash?.at !== 'mined') return;
    told.add(p.txid);
    void orElse<unknown>(() => ports.route.submitDeposit({ txHash: p.txid, depositAddress: p.depositAddress }), null);
  }

  /** The time in which the transaction on the screen could be mined is over, and nobody has seen it. That another one was seen says nothing for it. */
  function isOverdue(p: Sent): boolean {
    const id = idOnScreen(p);
    const seen = deposits.of(p.depositAddress);
    if (!id || !shown || id.source === 'route' || id.zcash === 'paid' || now() < shown.openUntil || (seen && !(seen.at === 'hash' && seen.txid !== p.txid))) return false;
    return track.route.state === 'PENDING_DEPOSIT' && track.listed.length === 0 && track.unread === null && track.errors.route === null;
  }
  /**
   * An id that nobody knows by then is no sign of a payment. What became of it is as unclear as without one, and the payer
   * can give it up (5.5). `askZcash` still asks for it.
   */
  async function seeIfNeverMined(): Promise<void> {
    const p = pay();
    if (p.at !== 'sent' || !isOverdue(p)) return;
    const here = sameRun(c);
    const tx = await askAllSources(ports.zcash, p.txid, p.depositAddress);
    if (!here()) return;
    await keepSighting(p.txid, tx);
    if (tx.at === 'unseen' || tx.at === 'other') await changeId(uncount(p.depositAddress, p.txid, tx.at), () => isOverdue(p));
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
    const write = await locked(() => save(setFinal(p, end)));
    finishing = false;
    // Another tab has the lock, or the store did not keep it: the next round comes here again.
    if (!write || write.value === 'failed') return;
    // The record says something else than the screen, or the end already.
    if (write.value === 'left' && shown && box.has(shown)) return sync();
    const s = pay();
    if (s.at !== 'sent' || s.txid !== p.txid) return;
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
        track = { ...track, zcash: null, errors: { ...track.errors, zcash: null } };
        // Then a Zcash source had seen the other one, and nobody has seen this one.
        if (stageOf(track) === 'sent') track = { ...track, since: {} };
      }
      // Another tab has found that the payment goes on after all.
      const isOpenAgain = track.final !== null && final === null;
      if (isOpenAgain) track = { ...noFacts(null), since: track.since };
      show({ ...old, ...id, track: trackView(track, id.txid, BigInt(a.zat), old.track.polling, old.track.stopped) });
      if (final && !track.final) {
        track = { ...track, final };
        done();
      } else if (isOpenAgain || (!track.final && reading.state() === 'off')) void reading.start();
      return;
    }
    reading.stop();
    lookedAt = null;
    track = noFacts(final);
    show({ at: 'sent', ...id, zec: formatZatoshi(BigInt(a.zat)), depositAddress: a.depositAddress, track: trackView(track, id.txid, BigInt(a.zat), false, null) });
    if (final) done();
    else void reading.start();
  }

  /** Shows a payment, and next to it the ones the payer gave up for which an id is known. The words about an open outcome depend on those. */
  function show(p: PayView): void {
    // One transaction pays one of them: an id that stands with two is not two payments.
    const payments = attempts().flatMap((a) =>
      a.txid && a.depositAddress !== shown?.depositAddress && a.txid !== shown?.txid ? [{ txid: a.txid, zec: formatZatoshi(BigInt(a.zat)), depositAddress: a.depositAddress, receiptLink: receiptLinkOf(a, a.txid) }] : [],
    );
    const earlier = payments.length > 0 ? { text: EARLIER_SENT[p.at === 'sent' ? 'sent' : 'open'](), payments } : null;
    live.set({ pay: p.at === 'unclear' ? withSeen(p, p.seen, earlier !== null) : p, earlier });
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

  function unclear(a: Attempt, next: Words): void {
    const old = pay();
    const same = old.at === 'unclear' && old.depositAddress === a.depositAddress;
    if (!same) heard = NOTHING_HEARD;
    const known = deposits.of(a.depositAddress);
    const seen: Unclear['seen'] = same ? old.seen : known ? seenView(known, now()) : { at: 'asking', readable: true, text: ROUTE_SAYS.asking(), readAt: null };
    shown = a;
    words = next;
    show({ at: 'unclear', text: '', askedAt: a.askedAt, zec: formatZatoshi(BigInt(a.zat)), depositAddress: a.depositAddress, seen, giveUp: giveUpView(a.openUntil, seen, now()) });
    if (!same || reading.state() === 'off') void reading.start();
  }

  const isUnclear = (depositAddress: string): boolean => {
    const p = pay();
    return p.at === 'unclear' && p.depositAddress === depositAddress;
  };
  const isReadable = (seen: DepositSeen): boolean => seen.at !== 'something' || seen.readable;
  const seenView = (s: DepositSeen, readAt: number | null): Unclear['seen'] => ({ at: s.at === 'hash' ? 'something' : s.at, readable: isReadable(s), text: s.text, readAt });
  function withSeen(p: Unclear, seen: Unclear['seen'], earlier = live.get().earlier !== null): Unclear {
    return { ...p, text: typeof words === 'string' ? words : words({ seen, earlier }), seen, giveUp: giveUpView(p.giveUp.notBefore, seen, now()) };
  }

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
    if (!a || seen?.at !== 'hash' || !isUnclear(depositAddress)) return;
    // The record has stopped counting this one, and the route does not list it any more: another tab would stop counting it again.
    if (seen.by === 'route' && deposits.waitsUntil(seen) !== null && a.ids.some((x) => x.txid === seen.txid)) return;
    await locked(() => keepShown(a, seen));
  }

  async function askRoute(depositAddress: string): Promise<DepositSeen> {
    const newest = newestRoute();
    const r = await readRoute(ports.route, c.facts, depositAddress);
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
    const a = attempts().find((x) => x.depositAddress === depositAddress);
    return a?.ids.flatMap((x) => (x.zcash === 'other' ? [] : [x.txid])) ?? [];
  }

  async function askZcash(depositAddress: string, goesOn: () => boolean): Promise<DepositSeen> {
    const here = sameRun(c);
    const newest = newestLookup();
    // Each answer counts at once: one question that takes long must not hold back what another one has found (M2).
    const take = async (seen: DepositSeen | null): Promise<DepositSeen | null> => {
      if (!here() || (seen?.at !== 'hash' && seen?.at !== 'something')) return seen;
      learn(depositAddress, seen);
      await takeHash(depositAddress);
      showHeard();
      return seen;
    };
    const byId = namedFor(depositAddress).map(async (txid) => {
      const tx = await askAllSources(ports.zcash, txid, depositAddress);
      if (tx.at === 'other' && here()) await keepSighting(txid, tx);
      return take(seenById(txid, tx, depositAddress));
    });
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

  /**
   * A transaction that pays the deposit address, as an id of this attempt: who named it first stays with it. Zcash is asked
   * by id only, so one that neither the wallet nor the route has named is from the payer.
   */
  function idOf(a: Attempt, seen: Extract<Shown, { at: 'hash' }>): KnownTxid {
    const old = whole(a).ids.find((x) => x.txid === seen.txid);
    return { ...(old ?? { txid: seen.txid, source: seen.by === 'route' ? 'route' : 'typed', sentAt: null, zcash: null }), ...(seen.by === 'mined' ? { zcash: 'paid' } : {}) };
  }

  /**
   * Stores the transaction that public data has shown for this attempt, and shows the payment. One that waits for a block
   * can be mined for some time after a source has last shown it, which can be a while ago: storing it again gives it no
   * more time. The caller holds the tab lock.
   */
  function keepShown(a: Attempt, seen: Extract<Shown, { at: 'hash' }>, marginMs = 0): void {
    keepTxid(a, idOf(a, seen), (deposits.waitsUntil(seen) ?? canBeMinedUntil()) + marginMs);
  }
  /** Stores an id, or what became known about it, and shows the payment, or shows it next to the one that decides. The caller holds the tab lock. */
  function keepTxid(attempt: Attempt, id: KnownTxid, openUntil = canBeMinedUntil()): void {
    const others = unsaved.filter((u) => u.attempt.depositAddress !== attempt.depositAddress || u.id.txid !== id.txid);
    unsaved = [...others, { attempt: whole(attempt), id, openUntil }];
    if (storeUnsaved()) return showRecord();
    const p = pay();
    const isOther = (p.at === 'wallet' || p.at === 'unclear' || p.at === 'sent') && p.depositAddress !== attempt.depositAddress;
    if (isOther) show(p);
    else sent({ ...whole(attempt), ended: null }, null);
  }

  /** True when no id is left that is only on the screen. The caller holds the tab lock. */
  function storeUnsaved(): boolean {
    unsaved = unsaved.filter((u) => save(nameTxid(c.fresh, u.attempt, u.id, u.openUntil)) === 'failed');
    dropNote();
    return unsaved.length === 0;
  }
  /**
   * Another tab has removed the payment on the screen before this one could store what it knew of it. That is no reason to
   * write the payment again: `sync` goes on as with any payment that is gone, and asks the route first when it has to.
   */
  function leaveRemoved(): void {
    const gone = shown;
    if (!gone || pay().at !== 'sent' || box.has(gone)) return;
    unsaved = unsaved.filter((u) => !isSame(u.attempt, gone));
    box.drop(gone);
  }
  /** What still stands in the way of a new payment after that; null when nothing does. The caller holds the tab lock. */
  function storeUndone(): 'DECLINED' | 'STORAGE_WRITE' | null {
    if (undone.length === 0) return null;
    undone = undone.filter((u) => {
      const how = save(u.change);
      if (how === 'stored' && u.notice) c.used.delete(u.attempt.depositAddress);
      return how === 'failed';
    });
    dropNote();
    return undone.find((u) => u.notice)?.notice ?? null;
  }
  function takeBack(attempt: Attempt): void {
    undone.push({ attempt, change: withdraw(attempt), notice: 'STORAGE_WRITE' });
    storeUndone();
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
    const inTheWay = storeUndone();
    if (inTheWay) return idle(note(inTheWay));
    const read = readRecord();
    if (read.at === 'unreadable') return live.set({ storage: note('STORAGE_UNREADABLE') });
    const a = read.at === 'ok' ? current(read.record) : null;
    const p = pay();
    if (!a) backToIdle(null);
    else if (a.txid) sent(a, read.at === 'ok' ? read.record.final : null);
    // Its window is open, and its answer will change the view. Only an earlier payment became known.
    else if (p.at === 'wallet' && p.depositAddress === a.depositAddress) show(p);
    else unclear(a, next ?? (p.at === 'unclear' && p.depositAddress === a.depositAddress ? words : storedWords(a)));
  }

  /** The store has lost something that must not be paid a second time (the data of the browser was cleared). `look` comes to `sync` until it is written back. */
  let lost = false;
  /** The payment on the screen that is not in the record any more, and the question to the route that came first. */
  let missed: { attempt: Attempt; asked: Promise<void> } | null = null;
  /**
   * The record does not have the payment on the screen, which is not over. It is written back, so that nobody pays a second
   * time. Another tab may also have removed it after an end that this page has not heard of: so the route is asked first.
   */
  async function putBack(a: Attempt): Promise<void> {
    const p = pay();
    lost = true;
    if (missed?.attempt !== a) missed = { attempt: a, asked: p.at === 'sent' ? trackRoute(p, 1) : Promise.resolve() };
    await missed.asked;
    await locked(() => {
      const q = pay();
      if (shown !== a || !(q.at === 'unclear' || (q.at === 'sent' && !isOver(q) && !isEnd(q.track.route.state)))) return;
      // When it is lost once more, the route is asked once more.
      if (save(restore(c.fresh, { ...whole(a), ended: null })) !== 'failed') missed = null;
    });
  }

  function anew(): void {
    box.drop();
    shown = null;
    lastRead = [];
    missed = null;
    lost = false;
  }

  function otherTab(): void {
    syncedAt = now();
    reading.stop();
    shown = null;
    show({ at: 'other-tab' });
  }

  let syncs = 0;
  let syncedAt = 0;
  /** An attempt that ended has to be the payment again, as soon as the lock is free. */
  let comesBack = false;
  async function sync(): Promise<void> {
    if (!c.started) return;
    if (c.pressing) {
      const p = pay();
      // The wallet or the route may have named an id for a payment that was given up: the payer reads of it before approving this one.
      if (p.at === 'wallet') return c.holdsLock && revive() ? undefined : show(p);
      // What this page has in mind stays as new as the record: another tab can end the payment and remove it during a long press.
      readRecord();
      return;
    }
    const here = sameRun(c);
    const mine = ++syncs;
    syncedAt = now();
    // The lock may be with another tab: `look` comes here again.
    comesBack = seenAfterItsEnd() !== null && !(await locked(revive))?.value;
    if (unsaved.length > 0 || undone.length > 0) {
      await locked(() => {
        leaveRemoved();
        return storeUnsaved() && storeUndone();
      });
      // `look` comes here again. A wait that is still too long is in nobody's way.
      if (unsaved.length > 0 || undone.some((u) => u.notice)) {
        noteUnsaved();
        const last = unsaved.at(-1);
        if (last && pay().at === 'idle') sent({ ...whole(last.attempt), ended: null }, null);
        return;
      }
    }
    /** Shows what needs no look at the tab lock. True when that was all. */
    const showPlain = (): boolean => {
      const read = readRecord();
      const p = pay();
      if (read.at === 'unreadable') {
        live.set({ storage: note('STORAGE_UNREADABLE') });
        return true;
      }
      // The note also stands for the word of the payer about another wallet (M16).
      if (live.get().storage?.code === 'STORAGE_UNREADABLE' && c.mark.read().at !== 'refused') live.set({ storage: null });
      const record = read.at === 'ok' ? read.record : null;
      const mine = shown;
      if (mine && !record?.attempts.some((x) => isSame(x, mine))) {
        if (p.at === 'sent' && isOver(p)) noteRemoved(p.depositAddress);
        else if (p.at === 'sent' || p.at === 'unclear') {
          void putBack(mine);
          return true;
        }
      }
      lost = read.at === 'ok' && read.lost;
      if (lost) void locked(() => save(asKnown));
      const a = current(record);
      if (a?.txid) sent(a, record?.final ?? null);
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
    // A deposit is known, or the payer has named a transaction: whether Zcash is still being asked for it, or could not show it (M2).
    const isDisputed = deposits.of(a.depositAddress) !== null || lookups.includes(a.depositAddress) || namedFor(a.depositAddress).length > 0;
    if (answer.at === 'declined' && !isDisputed) {
      undone.push({ attempt: a, change: endAttempt(a, 'declined', now()), notice: 'DECLINED' });
      const stored = storeUndone() === null;
      if (!onScreen) return;
      const read = readRecord();
      // Something else is known by now, from another tab or about an attempt that ended before: that is shown.
      if (stored && read.at === 'ok' && current(read.record)) showRecord();
      else if (!stored || !revive()) idle(note('DECLINED'));
      return;
    }
    save(restore(c.fresh, { ...whole(a), ended: null }));
    if (answer.at === 'open' && answer.notSent) {
      undone.push({ attempt: a, change: waitUntil(a, now() + LIMITS.notSentWaitMs), notice: null });
      storeUndone();
    }
    if (!onScreen) return;
    const read = readRecord();
    const stored = read.at === 'ok' ? current(read.record) : null;
    if (stored?.txid) showRecord();
    // The wallet and public data can contradict each other: whoever pays again then may pay twice.
    else unclear(stored?.depositAddress === a.depositAddress ? stored : a, answer.at === 'declined' ? UNCLEAR.declined() : answer.words);
  }
  const byWallet = (txid: string): KnownTxid => ({ txid, source: 'wallet', sentAt: now(), zcash: null });

  async function hasEnded(depositAddress: string): Promise<boolean> {
    const r = await readRoute(ports.route, c.facts, depositAddress);
    return r.at === 'record' && isEnd(r.state);
  }
  async function takeLate(a: Attempt, sending: Promise<SendAnswer>): Promise<void> {
    const answer = await sending;
    // A press for a payment given up and started anew may hold the lock just now: it must not go on to the wallet.
    const waits = answer.at === 'txid' ? 1 : 0;
    c.lateIds += waits;
    // The record has lost this payment: the data of the browser was cleared, or the payer removed it after its end in another tab, while this session was stopped.
    if (!removed.has(a.depositAddress) && !box.has(a) && (await hasEnded(a.depositAddress))) {
      noteRemoved(a.depositAddress);
      box.drop(a);
      if (c.started && shown && isSame(shown, a)) backToIdle(null);
    }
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

  /**
   * An attempt that ended and for which a deposit is known. While another one decides: a transaction that its record does not
   * name yet. An address that was asked for again after a decline has its transaction with the last attempt.
   */
  function seenAfterItsEnd(): Attempt | null {
    const read = readRecord();
    if (read.at !== 'ok') return null;
    const decides = current(read.record);
    const isSeen = (a: Attempt): boolean => {
      const seen = deposits.of(a.depositAddress);
      return decides ? a !== decides && a === latestFor(read.record, a.depositAddress) && a.txid === null && seen?.at === 'hash' && !a.ids.some((x) => x.txid === seen.txid && x.zcash === 'other') : seen !== null;
    };
    return read.record.attempts.findLast(isSeen) ?? null;
  }
  function revive(a = seenAfterItsEnd()): boolean {
    const seen = a && deposits.of(a.depositAddress);
    if (!seen) return false;
    const how = save(reopen(a.depositAddress));
    if (seen.at === 'hash') keepShown(a, seen);
    else if (how !== 'failed') showRecord(a.ended?.why === 'declined' ? UNCLEAR.declined() : UNCLEAR.earlier());
    else idle(note('GIVE_UP_ROUTE_SEEN', seen.readable));
    return true;
  }

  // ---- Actions ----

  /** The deposit addresses for which the payer has typed an id that Zcash is being asked for now. */
  const lookups: string[] = [];
  async function useTxid(text: string): Promise<Note | null> {
    c.lastAct = now();
    const p = pay();
    const a = shown;
    if (p.at !== 'unclear' || !a) return note('TXID_NOT_NOW');
    const txid = txidFrom(text);
    if (!txid) return note('TXID_FORM');
    lookups.push(p.depositAddress);
    const tx = await askAllSources(ports.zcash, txid, p.depositAddress);
    lookups.splice(lookups.indexOf(p.depositAddress), 1);
    // The payer can hold the id of a payment that was given up before this one. This one can have come to its end meanwhile, and be removed.
    const all = attempts();
    const isRemoved = removed.has(a.depositAddress);
    const payment = (isRemoved ? all : [a, ...all]).find((x) => tx.pays.includes(x.depositAddress));
    if (isRemoved && !payment) return note('TXID_NOT_NOW');
    const seen = payment ? seenById(txid, tx, payment.depositAddress) : null;
    // From now on this transaction counts for the payment it pays, whatever became of that one meanwhile (M2).
    if (payment && seen) deposits.take(payment.depositAddress, seen);
    else if (tx.at === 'other' || whole(a).ids.some((x) => x.txid === txid && x.zcash === 'other')) return note('TXID_OTHER');
    // It was named before and does not count, because its time is over. Naming it again changes nothing.
    else if (all.some((x) => x.ids.some((y) => y.txid === txid))) return note(tx.at === 'unread' ? 'TXID_UNREAD' : 'TXID_UNSEEN');
    const write = await locked(() => {
      if (payment && seen) keepShown(payment, seen);
      else keepTxid(a, { txid, source: 'typed', sentAt: null, zcash: null });
      const after = pay();
      return after.at === 'sent' && after.txid === txid;
    });
    if (!write) return note('LOCK_BUSY');
    if (write.value) return null;
    return note(payment && payment.depositAddress !== p.depositAddress ? 'TXID_EARLIER' : 'TXID_KNOWN');
  }

  async function giveUp(answers: GiveUpAnswers): Promise<Note | null> {
    c.lastAct = now();
    const p = pay();
    if (p.at !== 'unclear') return note('GIVE_UP_NOT_NOW');
    if (answers.walletSynced !== true || answers.noActivity !== true || answers.balanceUnchanged !== true) return note('GIVE_UP_ANSWERS');
    if (answers.declinedMyself !== true && now() < p.giveUp.notBefore) return note('GIVE_UP_WAIT');
    const seen = await whereItIs(p.depositAddress, () => isUnclear(p.depositAddress));
    if (seen.at === 'hash' || seen.at === 'something') return note('GIVE_UP_ROUTE_SEEN', isReadable(seen));
    // What the payer said is about this request to the wallet. The next one can go to the same deposit address.
    const after = pay();
    if (after.at !== 'unclear' || after.depositAddress !== p.depositAddress || after.askedAt !== p.askedAt) return note('GIVE_UP_NOT_NOW');
    if (seen.at === 'unread') return note('GIVE_UP_ROUTE_UNREAD');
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

  /**
   * After "refunded" and "failed" nothing is read any more, and the request can be paid again. So the route is asked once more
   * before that payment is removed: when it goes on after all, it is followed again. False also when nobody knows. A route that no
   * longer has the record cannot say anything else any more: then the end counts that this browser has read and stored.
   */
  async function isStillOver(p: Sent): Promise<boolean> {
    if (p.track.stage !== 'refunded' && p.track.stage !== 'failed') return true;
    const r = await readRoute(ports.route, c.facts, p.depositAddress);
    if (r.at === 'unread' && r.isGone && track.final) return true;
    // The screen says why the payment stays.
    takeFacts(p, r.at === 'bad-record' ? { unread: r.text } : {}, { route: r.at === 'unread' ? ROUTE_SAYS.unread(r.text) : null });
    if (r.at !== 'record') return false;
    if (r.state === 'REFUNDED' || r.state === 'FAILED') return true;
    // Shows the payment as open, here and in every other tab. Without a stored end the regular reading goes on by itself.
    await locked(() => save(clearFinal(p.depositAddress)) === 'stored' && showRecord());
    await checkNow();
    return false;
  }

  async function forget(): Promise<boolean> {
    c.lastAct = now();
    const p = pay();
    if (p.at !== 'sent' || !isOver(p) || !(await isStillOver(p))) return false;
    const write = await locked(() => save(forgetPayment(p.depositAddress)));
    if (!write || write.value === 'failed') return false;
    noteRemoved(p.depositAddress);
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
    // A record that could not be read may name a payment that the screen does not show yet.
    const isUnread = live.get().storage?.code === 'STORAGE_UNREADABLE';
    const due = pay().at === 'other-tab' || isUnread || unsaved.length > 0 || undone.length > 0 || lost || comesBack;
    if (due && !isRecent(syncedAt, now(), LIMITS.otherTabMs - 1)) void sync();
    // After `sync`, which can show another payment or none: what stood there before must not come back.
    const p = pay();
    if (p.at === 'wallet' && !p.overdue && now() - p.askedAt >= LIMITS.walletWindowMs) live.set({ pay: { ...p, overdue: true } });
    if (p.at === 'unclear') live.set({ pay: withSeen(p, p.seen) });
    const waited = shown !== null && now() - shown.askedAt >= LIMITS.bridgeTrackAfterMs;
    // A stand-still that is on the screen is looked at again before that too: it may be over.
    const matters = waited || live.get().bridge.at === 'still';
    if (matters && waitsForBridge(p) && reading.state() === 'on') bridge.renew(LIMITS.bridgeAgainMs);
  }

  return { sync, showRecord, look, otherTab, anew, unclear, takeBack, takeAnswer, takeLate, whereItIs, revive, useTxid, giveUp, checkNow, forget, stop: reading.stop };
}
