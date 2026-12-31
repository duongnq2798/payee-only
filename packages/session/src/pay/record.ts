// What this browser stores about the payment of one request (docs/SESSION.md section 4). The record IS the lock: an
// attempt that is stored and has no end keeps the request locked, whatever else happens to the page.
import { isMainnetTransparentAddress } from '@zecpay/core';
import type { Address, Hex } from 'viem';
import { keyPrefix, type Deployment } from '../config.js';
import { readPayLink } from '../links.js';
import type { Store } from '../ports.js';
import type { RequestFacts } from '../types.js';

export type TxidSource = 'wallet' | 'typed' | 'route';
export type Final = 'settled' | 'refunded' | 'failed';

/** A transaction id that was named for a payment. */
export interface KnownTxid {
  txid: string;
  source: TxidSource;
  /** When the wallet named it; null when it came from elsewhere. */
  sentAt: number | null;
  /** What Zcash has shown for good: the transaction is in a block and pays the deposit address, or it pays somebody else. */
  zcash: null | 'paid' | 'other';
}

export interface Attempt {
  depositAddress: string;
  /** What the wallet was asked to pay, in zatoshi. */
  zat: string;
  askedAt: number;
  /**
   * From then on a transaction of this payment that nobody has seen can no longer be mined. The time starts anew with every
   * id that is named and whenever Zcash shows one that waits for a block.
   */
  openUntil: number;
  ended: null | { at: number; why: 'declined' | 'gave-up' };
  /** Every id that was named for this payment, in that order. None is ever dropped: any of them may be the payment. */
  ids: KnownTxid[];
  /** The one of them that is taken for the payment; null while none is. */
  txid: string | null;
}
export interface PayRecord {
  v: 1;
  payLink: string;
  factory: Address;
  attempts: Attempt[];
  final: null | Final;
}
/** `lost`: the store does not hold all of it any more (`RecordBox.read`). */
export type RecordRead = { at: 'none' } | { at: 'ok'; record: PayRecord; lost: boolean } | { at: 'unreadable' };

export const recordKey = (simulated: boolean, invoiceId: Hex): string => `${keyPrefix(simulated)}pay.${invoiceId}`;
/** Before the deposit address: where a late transaction id waits for the tab lock (M10). */
export const lateKey = (simulated: boolean, invoiceId: Hex): string => `${keyPrefix(simulated)}late.${invoiceId}.`;

// ---- Reading: strict, because a record that was misread could unlock a payment that was sent ----

const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 8.64e15;

function hasExactly<K extends string>(v: unknown, keys: readonly K[]): v is Record<K, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));
}

function isKnownTxid(v: unknown): v is KnownTxid {
  if (!hasExactly(v, ['txid', 'source', 'sentAt', 'zcash']) || typeof v.txid !== 'string' || !/^[0-9a-f]{64}$/.test(v.txid)) return false;
  if (v.source !== 'wallet' && v.source !== 'typed' && v.source !== 'route') return false;
  return (v.sentAt === null || isTime(v.sentAt)) && (v.zcash === null || v.zcash === 'paid' || v.zcash === 'other');
}

function isAttempt(v: unknown): v is Attempt {
  if (!hasExactly(v, ['depositAddress', 'zat', 'askedAt', 'openUntil', 'ended', 'ids', 'txid'])) return false;
  if (typeof v.depositAddress !== 'string' || !isMainnetTransparentAddress(v.depositAddress)) return false;
  if (typeof v.zat !== 'string' || !/^[1-9]\d{0,15}$/.test(v.zat) || !isTime(v.askedAt) || !isTime(v.openUntil)) return false;
  const e = v.ended;
  if (e !== null && !(hasExactly(e, ['at', 'why']) && isTime(e.at) && (e.why === 'declined' || e.why === 'gave-up'))) return false;
  if (!Array.isArray(v.ids) || !v.ids.every(isKnownTxid)) return false;
  const ids = v.ids as KnownTxid[];
  if (new Set(ids.map((x) => x.txid)).size !== ids.length) return false;
  // An attempt with an id that counts was not declined. One the payer gave up can have one: the wallet named it later.
  return v.txid === null || (e?.why !== 'declined' && ids.some((x) => x.txid === v.txid && x.zcash !== 'other'));
}

function parseRecord(raw: string, facts: RequestFacts, deployment: Deployment, origin: string): PayRecord | null {
  const r: unknown = JSON.parse(raw);
  if (!hasExactly(r, ['v', 'payLink', 'factory', 'attempts', 'final']) || r.v !== 1) return null;
  if (typeof r.factory !== 'string' || r.factory.toLowerCase() !== deployment.factory.toLowerCase() || typeof r.payLink !== 'string') return null;
  const link = readPayLink(r.payLink, deployment, origin);
  if (link.at !== 'ok' || link.invoiceId !== facts.invoiceId) return null;
  if (!Array.isArray(r.attempts) || r.attempts.length === 0 || !r.attempts.every(isAttempt)) return null;
  const going = (r.attempts as Attempt[]).filter((a) => a.ended === null);
  if (going.length > 1) return null;
  if (r.final !== null && !((r.final === 'settled' || r.final === 'refunded' || r.final === 'failed') && going[0]?.txid)) return null;
  return r as unknown as PayRecord;
}

// ---- What a record says ----

/**
 * The attempt that decides: the one that did not end, or else one the payer gave up whose transaction is known. Null: a
 * new payment may be prepared.
 */
export const current = (r: PayRecord | null): Attempt | null => r?.attempts.find((a) => a.ended === null) ?? r?.attempts.find((a) => a.txid !== null) ?? null;

export const gaveUp = (r: PayRecord | null): Attempt[] => r?.attempts.filter((a) => a.ended?.why === 'gave-up') ?? [];
/** M1: the wallet was asked for this deposit address and did not decline. It is never asked for it again. */
export const isUsed = (r: PayRecord | null, depositAddress: string): boolean => r?.attempts.some((a) => a.depositAddress === depositAddress && a.ended?.why !== 'declined') ?? false;

// ---- Changes. Each gives null when the record, as it is now, does not allow it ----

export const latestFor = (r: PayRecord, depositAddress: string): Attempt | null => r.attempts.findLast((a) => a.depositAddress === depositAddress) ?? null;
/** The same deposit address can be asked for again after a decline. */
export const isSame = (a: Attempt, b: Attempt): boolean => a.depositAddress === b.depositAddress && a.askedAt === b.askedAt;
const swap = (r: PayRecord, old: Attempt, next: Attempt): PayRecord => ({ ...r, attempts: r.attempts.map((a) => (a === old ? next : a)) });

export type Change = (now: PayRecord | null) => PayRecord | 'remove' | null;
/** The record after a change that adds something, or as it is when it cannot take that. */
function added(change: Change, now: PayRecord | null): PayRecord | null {
  const next = change(now);
  return next === null || next === 'remove' ? now : next;
}

export const addAttempt =
  (fresh: PayRecord, a: Attempt): Change =>
  (now) => {
    if (current(now) || isUsed(now, a.depositAddress)) return null;
    return { ...(now ?? fresh), attempts: [...(now?.attempts ?? []), a] };
  };

/** Takes back an attempt whose write could not be confirmed. Only when the wallet was not asked for it. */
export const withdraw =
  (a: Pick<Attempt, 'depositAddress' | 'askedAt'>): Change =>
  (now) => {
    const going = current(now);
    if (!now || !going || going.txid || going.depositAddress !== a.depositAddress || going.askedAt !== a.askedAt) return null;
    const attempts = now.attempts.filter((a) => a !== going);
    return attempts.length === 0 ? 'remove' : { ...now, attempts };
  };

/** The id that is taken for the payment. */
export const countingId = (a: Attempt): KnownTxid | null => a.ids.find((x) => x.txid === a.txid) ?? null;

/**
 * An attempt with one more id, or with more knowledge about one it has. Which one counts: an id takes the place of the one
 * that counted when Zcash has it in a block and it pays the deposit address, or when the wallet names it and the payer
 * typed the other one. What the route listed, and what is in a block itself, stays, and so does the one with which the end
 * of the payment was stored (`isOver`). A typed one is looked for next to the one that counts. `openUntil`: from then on it
 * cannot be mined any more. That moves the end of the attempt for the id that counts, and for one that is new.
 */
export function withId(a: Attempt, id: KnownTxid, openUntil: number, isOver = false): Attempt {
  const old = a.ids.find((x) => x.txid === id.txid);
  const one: KnownTxid = {
    ...(old ?? id),
    // What the wallet names is the wallet's, whoever named it first.
    ...(id.source === 'wallet' ? { source: id.source, sentAt: id.sentAt } : {}),
    zcash: old?.zcash === 'paid' ? 'paid' : (id.zcash ?? old?.zcash ?? null),
  };
  const before = countingId(a);
  const gives = before !== null && !isOver && before.zcash !== 'paid' && before.source !== 'route' && (one.zcash === 'paid' || (before.source === 'typed' && one.source === 'wallet'));
  const counts = one.zcash !== 'other' && (before === null || before.txid === one.txid || gives);
  const ids = old ? a.ids.map((x) => (x === old ? one : x)) : [...a.ids, one];
  const txid = counts ? one.txid : before?.txid === one.txid ? null : a.txid;
  return { ...a, ids, txid, openUntil: counts || (!old && one.zcash !== 'other') ? Math.max(a.openUntil, openUntil) : a.openUntil };
}

/**
 * An id was named for this payment, or Zcash has shown the transaction of one that is known (`withId`). An attempt that had
 * ended becomes the payment again: it did not end without a transaction after all, whether the payer gave it up or the
 * wallet called it declined. While another attempt decides, this one counts as given up and gets the id, so that `current`
 * finds it once the other one is gone. When the attempt or the whole record is gone (the browser's data was cleared) it is
 * written anew, so that the request is not paid a second time.
 */
export const nameTxid =
  (fresh: PayRecord, a: Attempt, id: KnownTxid, openUntil: number): Change =>
  (now) => {
    const mine = now ? latestFor(now, a.depositAddress) : null;
    const going = current(now);
    const ended = going && going !== mine ? { at: mine?.ended?.at ?? a.askedAt, why: 'gave-up' as const } : null;
    const next = { ...withId(mine ?? a, id, openUntil, mine !== null && going === mine && now?.final !== null), ended };
    if (!now || !mine) return { ...(now ?? fresh), attempts: [...(now?.attempts ?? []), next] };
    return JSON.stringify(next) === JSON.stringify(mine) ? null : swap(now, mine, next);
  };

/**
 * The route lists another transaction for this payment than `old`, and `old` is wrong: the payer typed it, or Zcash knows no
 * transaction with that id. The caller has made sure of that.
 */
export const replaceTxid =
  (depositAddress: string, old: string, listed: KnownTxid): Change =>
  (now) => {
    const mine = current(now);
    if (!now || mine?.depositAddress !== depositAddress || (mine.txid !== null && mine.txid !== old)) return null;
    const next = withId({ ...mine, txid: null }, listed, 0);
    return next.txid === null ? null : swap(now, mine, { ...next, ended: null });
  };

/**
 * This id does not count any more: `unseen`, nobody knew the transaction when it could no longer be mined; `other`, it pays
 * somebody else. The attempt stays open, as if no id had been named: the wallet was asked, and it is not known what became
 * of it (M2).
 */
export const uncount =
  (depositAddress: string, txid: string, why: 'unseen' | 'other'): Change =>
  (now) => {
    const mine = current(now);
    if (!now || now.final !== null || mine?.depositAddress !== depositAddress || mine.txid !== txid || countingId(mine)?.zcash === 'paid') return null;
    const ids = why === 'other' ? mine.ids.map((x) => (x.txid === txid ? { ...x, zcash: why } : x)) : mine.ids;
    return swap(now, mine, { ...mine, ended: null, ids, txid: null });
  };

/** The wallet says that it did not send this attempt: from then on that is long enough ago. Not while an id counts. */
export const waitUntil =
  (a: Pick<Attempt, 'depositAddress' | 'askedAt'>, openUntil: number): Change =>
  (now) => {
    const going = current(now);
    if (!now || !going || going.txid || going.depositAddress !== a.depositAddress || going.askedAt !== a.askedAt) return null;
    return swap(now, going, { ...going, openUntil });
  };

/** Ends this attempt and no other: the same deposit address can be asked for again after a decline. */
export const endAttempt =
  (a: Pick<Attempt, 'depositAddress' | 'askedAt'>, why: 'declined' | 'gave-up', at: number): Change =>
  (now) => {
    const going = current(now);
    if (!now || !going || going.txid || going.depositAddress !== a.depositAddress || going.askedAt !== a.askedAt) return null;
    return swap(now, going, { ...going, ended: { at, why } });
  };

/** M2, M7: a deposit was seen for an attempt that ended. It is open again. */
export const reopen =
  (depositAddress: string): Change =>
  (now) => {
    const mine = now ? latestFor(now, depositAddress) : null;
    if (!now || !mine || current(now)) return null;
    return swap(now, mine, { ...mine, ended: null });
  };

/**
 * The wallet was asked for this attempt, and the record does not have it any more: it is put back. One attempt at most is
 * open: while another one is, this one counts as given up, so that it is looked for (M7).
 */
export const restore =
  (fresh: PayRecord, a: Attempt): Change =>
  (now) => {
    const others = now?.attempts ?? [];
    if (others.some((x) => isSame(x, a))) return null;
    const isTaken = a.ended === null && others.some((x) => x.ended === null);
    const back: Attempt = isTaken ? { ...a, ended: { at: a.askedAt, why: 'gave-up' } } : a;
    return { ...(now ?? fresh), attempts: [...others, back].sort((x, y) => x.askedAt - y.askedAt) };
  };
/** Changes nothing of what is known. What the store has lost of it is written back (`RecordBox.update`). */
export const asKnown: Change = () => null;

/** The end of this payment. The same id can stand with two of them, as long as nobody has shown which one it pays. */
export const setFinal =
  (a: Pick<Attempt, 'depositAddress' | 'txid'>, final: Final): Change =>
  (now) => {
    const mine = current(now);
    if (!now || now.final !== null || !mine?.txid || mine.txid !== a.txid || mine.depositAddress !== a.depositAddress) return null;
    return { ...swap(now, mine, { ...mine, ended: null }), final };
  };

/** The route said that this payment had ended without reaching the payee, and says it no longer. */
export const clearFinal =
  (depositAddress: string): Change =>
  (now) =>
    now?.final && now.final !== 'settled' && current(now)?.depositAddress === depositAddress ? { ...now, final: null } : null;

/** Removes the finished attempt and the declined ones. What the payer gave up stays (M7). */
export const forgetPayment =
  (depositAddress: string): Change =>
  (now) => {
    const over = current(now);
    if (!now || over?.depositAddress !== depositAddress) return null;
    const attempts = gaveUp(now).filter((a) => a !== over);
    return attempts.length === 0 ? 'remove' : { ...now, attempts, final: null };
  };

// ---- Storage ----

export interface RecordBox {
  /**
   * The record, and in it the late transaction ids that wait next to it. The payer can clear the data of the browser under
   * an open page: what is open and what was given up is then still in here, as this page last saw it (M2, M7).
   */
  read(): RecordRead;
  /**
   * Read, change, write, read back. Only while the tab lock of the request is held (M10). `left`: the change does not
   * apply to what is known now. `failed`: unreadable (never overwritten, M11), or the store did not keep the value.
   */
  update(change: Change): 'stored' | 'left' | 'failed';
  /**
   * Puts an attempt whose transaction id came late next to the record at once, without the lock: another tab may hold
   * it, and be about to ask the wallet. The next write of the record takes it in. It has a key of its own, so nothing is overwritten.
   */
  keepLate(a: Attempt): void;
  /** Whether a stored key belongs to this payment. */
  holds(key: string): boolean;
  /** Whether the store itself still has this attempt. True also when it cannot be read. */
  has(a: Attempt): boolean;
  /** What this page knew is no longer written back: of this attempt, or of all. The payer removed it, or time has passed without a look. */
  drop(a?: Attempt): void;
}

/** The record with a late id in it, when it can still take one. */
function withLate(r: PayRecord | null, fresh: PayRecord, a: Attempt): PayRecord | null {
  const id = countingId(a);
  return id ? added(nameTxid(fresh, { ...a, ids: [], txid: null }, id, a.openUntil), r) : r;
}

export function recordBox(a: { store: Store; key: string; late: string; fresh: PayRecord; facts: RequestFacts; deployment: Deployment; origin: string }): RecordBox {
  const keyOf = (x: Attempt): string => `${a.late}${x.depositAddress}`;
  function parseLate(key: string): Attempt[] {
    const raw = a.store.get(key);
    if (raw === null) return [];
    const v: unknown = JSON.parse(raw);
    if (!isAttempt(v) || v.txid === null || v.ids.length !== 1 || key !== keyOf(v)) throw new Error('a late transaction id cannot be read');
    return [v];
  }
  /**
   * What must not be paid a second time, as this page last saw it. Without the stored attempt that has a transaction id and
   * decides: its record can also be gone because the payment is over, and that is for public data to say (follow.ts).
   */
  let kept: Attempt[] = [];
  function keep(known: PayRecord | null, stored: PayRecord | null): void {
    const sent = current(stored);
    kept = known?.attempts.filter((x) => x.ended?.why !== 'declined' && !(sent?.txid && isSame(x, sent))) ?? [];
  }
  /** `late`: the keys of the ids that are in what was read, and no others. */
  const readAll = (): { read: RecordRead; late: string[] } => {
    try {
      // Before the record: an id that another tab takes into it meanwhile is then found in one of the two.
      const late = a.store.keys().filter((k) => k.startsWith(a.late)).flatMap(parseLate);
      const raw: unknown = a.store.get(a.key);
      const stored = typeof raw === 'string' ? parseRecord(raw, a.facts, a.deployment, a.origin) : null;
      if (raw !== null && !stored) return { read: { at: 'unreadable' }, late: [] };
      const known = kept.reduce((r, x) => added(restore(a.fresh, x), r), stored);
      const record = late.reduce((r, x) => withLate(r, a.fresh, x), known);
      keep(record, stored);
      return { read: record ? { at: 'ok', record, lost: known !== stored } : { at: 'none' }, late: late.map(keyOf) };
    } catch {
      return { read: { at: 'unreadable' }, late: [] };
    }
  };
  /** True when the store holds exactly this now, and nothing next to it. */
  function write(next: PayRecord | 'remove', late: string[]): boolean {
    try {
      const text = next === 'remove' ? null : JSON.stringify(next);
      if (text === null) a.store.remove(a.key);
      else a.store.set(a.key, text);
      if (a.store.get(a.key) !== text) return false;
      for (const k of late) a.store.remove(k);
      return late.every((k) => a.store.get(k) === null);
    } catch {
      return false;
    }
  }
  return {
    read: () => readAll().read,
    update(change) {
      const { read, late } = readAll();
      if (read.at === 'unreadable') return 'failed';
      const record = read.at === 'ok' ? read.record : null;
      const next = change(record);
      if (next === null) {
        if (read.at === 'ok' && (late.length > 0 || read.lost)) write(read.record, late);
        return 'left';
      }
      if (!write(next, late)) return 'failed';
      const stored = next === 'remove' ? null : next;
      keep(stored, stored);
      return 'stored';
    },
    keepLate(x) {
      const key = keyOf(x);
      try {
        const text = JSON.stringify(x);
        a.store.set(key, text);
        if (a.store.get(key) !== text) a.store.remove(key);
      } catch {
        // The id waits for the lock in this page all the same.
      }
    },
    holds: (key) => key === a.key || key.startsWith(a.late),
    has(x) {
      try {
        const raw = a.store.get(a.key);
        return raw !== null && (parseRecord(raw, a.facts, a.deployment, a.origin)?.attempts.some((y) => isSame(x, y)) ?? true);
      } catch {
        return true;
      }
    },
    drop(x) {
      kept = x ? kept.filter((y) => !isSame(x, y)) : [];
    },
  };
}
