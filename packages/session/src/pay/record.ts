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

export interface Attempt {
  depositAddress: string;
  /** What the wallet was asked to pay, in zatoshi. */
  zat: string;
  askedAt: number;
  ended: null | { at: number; why: 'declined' | 'gave-up' };
  txid: string | null;
  source: null | TxidSource;
  /** When the wallet answered; null when it did not. */
  sentAt: number | null;
}
export interface PayRecord {
  v: 1;
  payLink: string;
  factory: Address;
  attempts: Attempt[];
  final: null | Final;
}
export type RecordRead = { at: 'none' } | { at: 'ok'; record: PayRecord } | { at: 'unreadable' };

export const recordKey = (simulated: boolean, invoiceId: Hex): string => `${keyPrefix(simulated)}pay.${invoiceId}`;
/** Before the deposit address: where a late transaction id waits for the tab lock (M10). */
export const lateKey = (simulated: boolean, invoiceId: Hex): string => `${keyPrefix(simulated)}late.${invoiceId}.`;

// ---- Reading: strict, because a record that was misread could unlock a payment that was sent ----

const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 8.64e15;

function hasExactly<K extends string>(v: unknown, keys: readonly K[]): v is Record<K, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));
}

function isAttempt(v: unknown): v is Attempt {
  if (!hasExactly(v, ['depositAddress', 'zat', 'askedAt', 'ended', 'txid', 'source', 'sentAt'])) return false;
  if (typeof v.depositAddress !== 'string' || !isMainnetTransparentAddress(v.depositAddress)) return false;
  if (typeof v.zat !== 'string' || !/^[1-9]\d{0,15}$/.test(v.zat) || !isTime(v.askedAt)) return false;
  const e = v.ended;
  if (e !== null && !(hasExactly(e, ['at', 'why']) && isTime(e.at) && (e.why === 'declined' || e.why === 'gave-up'))) return false;
  if (v.txid === null) return v.source === null && v.sentAt === null;
  const knownSource = v.source === 'wallet' || v.source === 'typed' || v.source === 'route';
  // An attempt with an id was not declined. One the payer gave up can have one: the wallet named it later.
  return typeof v.txid === 'string' && /^[0-9a-f]{64}$/.test(v.txid) && knownSource && e?.why !== 'declined' && (v.sentAt === null || isTime(v.sentAt));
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

const latestFor = (r: PayRecord, depositAddress: string): Attempt | null => r.attempts.findLast((a) => a.depositAddress === depositAddress) ?? null;
const swap = (r: PayRecord, old: Attempt, next: Attempt): PayRecord => ({ ...r, attempts: r.attempts.map((a) => (a === old ? next : a)) });

export type Change = (now: PayRecord | null) => PayRecord | 'remove' | null;

export const addAttempt =
  (fresh: PayRecord, a: Attempt): Change =>
  (now) => {
    if (current(now) || isUsed(now, a.depositAddress)) return null;
    return { ...(now ?? fresh), attempts: [...(now?.attempts ?? []), a] };
  };

/** Takes back an attempt whose write could not be confirmed. Only when the wallet was not asked for it. */
export const withdraw =
  (depositAddress: string): Change =>
  (now) => {
    const going = current(now);
    if (!now || !going || going.txid || going.depositAddress !== depositAddress) return null;
    const attempts = now.attempts.filter((a) => a !== going);
    return attempts.length === 0 ? 'remove' : { ...now, attempts };
  };

export interface KnownTxid {
  txid: string;
  source: TxidSource;
  /** When the wallet named it; null when it came from elsewhere. */
  sentAt: number | null;
}

/**
 * The transaction id of an attempt. It never replaces an id that is there. An attempt the payer had given up becomes
 * the payment again: it did not end without a transaction after all. While another attempt decides, it keeps its end
 * and gets the id, so that `current` finds it once the other one is gone. When the attempt or the whole record is gone
 * (the browser's data was cleared) it is written anew, so that the request is not paid a second time.
 */
export const setTxid =
  (fresh: PayRecord, a: Attempt, id: KnownTxid): Change =>
  (now) => {
    const mine = now ? latestFor(now, a.depositAddress) : null;
    if (mine?.txid || mine?.ended?.why === 'declined') return null;
    const going = current(now);
    const ended = going && going !== mine ? (mine?.ended ?? { at: a.askedAt, why: 'gave-up' as const }) : null;
    if (now && mine) return swap(now, mine, { ...mine, ended, ...id });
    return { ...(now ?? fresh), attempts: [...(now?.attempts ?? []), { ...a, ended, ...id }] };
  };

/** The route lists another transaction than the one the payer typed. Never replaces what the wallet named. */
export const replaceTyped =
  (depositAddress: string, txid: string): Change =>
  (now) => {
    const mine = current(now);
    if (!now || mine?.depositAddress !== depositAddress || (mine.txid !== null && mine.source !== 'typed')) return null;
    return swap(now, mine, { ...mine, ended: null, txid, source: 'route', sentAt: null });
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

/** The wallet was asked and the record is gone: the lock is put back. */
export const keepOpen =
  (fresh: PayRecord, a: Attempt): Change =>
  (now) =>
    now === null ? { ...fresh, attempts: [a] } : null;

export const setFinal =
  (txid: string, final: Final): Change =>
  (now) => {
    const mine = current(now);
    return now && now.final === null && mine?.txid === txid ? { ...swap(now, mine, { ...mine, ended: null }), final } : null;
  };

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
  /** The record, and in it the late transaction ids that wait next to it. */
  read(): RecordRead;
  /**
   * Read, change, write, read back. Only while the tab lock of the request is held (M10). `left`: the change does not
   * apply to what is stored now. `failed`: unreadable (never overwritten, M11), or the store did not keep the value.
   */
  update(change: Change): 'stored' | 'left' | 'failed';
  /**
   * Puts an attempt whose transaction id came late next to the record at once, without the lock: another tab may hold
   * it, and be about to ask the wallet. The next write of the record takes it in. It has a key of its own, so nothing is overwritten.
   */
  keepLate(a: Attempt): void;
  /** Whether a stored key belongs to this payment. */
  holds(key: string): boolean;
}

/** The record with a late id in it, when it can still take one. */
function withLate(r: PayRecord | null, fresh: PayRecord, { txid, source, sentAt, ...a }: Attempt): PayRecord | null {
  const next = txid && source ? setTxid(fresh, { ...a, txid: null, source: null, sentAt: null }, { txid, source, sentAt })(r) : null;
  return next === null || next === 'remove' ? r : next;
}

export function recordBox(a: { store: Store; key: string; late: string; fresh: PayRecord; facts: RequestFacts; deployment: Deployment; origin: string }): RecordBox {
  const keyOf = (x: Attempt): string => `${a.late}${x.depositAddress}`;
  function parseLate(key: string): Attempt[] {
    const raw = a.store.get(key);
    if (raw === null) return [];
    const v: unknown = JSON.parse(raw);
    if (!isAttempt(v) || v.txid === null || key !== keyOf(v)) throw new Error('a late transaction id cannot be read');
    return [v];
  }
  /** `late`: the keys of the ids that are in what was read, and no others. */
  const readAll = (): { read: RecordRead; late: string[] } => {
    try {
      // Before the record: an id that another tab takes into it meanwhile is then found in one of the two.
      const late = a.store.keys().filter((k) => k.startsWith(a.late)).flatMap(parseLate);
      const raw: unknown = a.store.get(a.key);
      const stored = typeof raw === 'string' ? parseRecord(raw, a.facts, a.deployment, a.origin) : null;
      if (raw !== null && !stored) return { read: { at: 'unreadable' }, late: [] };
      const record = late.reduce((r, x) => withLate(r, a.fresh, x), stored);
      return { read: record ? { at: 'ok', record } : { at: 'none' }, late: late.map(keyOf) };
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
      if (next !== null) return write(next, late) ? 'stored' : 'failed';
      if (record && late.length > 0) write(record, late);
      return 'left';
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
  };
}
