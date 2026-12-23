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

export const endAttempt =
  (depositAddress: string, why: 'declined' | 'gave-up', at: number): Change =>
  (now) => {
    const going = current(now);
    if (!now || !going || going.txid || going.depositAddress !== depositAddress) return null;
    return swap(now, going, { ...going, ended: { at, why } });
  };

/** M7: something is known about an attempt that was given up, but no transaction id. It is open again. */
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
  read(): RecordRead;
  /**
   * Read, change, write, read back. Only while the tab lock of the request is held (M10). `left`: the change does not
   * apply to what is stored now. `failed`: unreadable (never overwritten, M11), or the store did not keep the value.
   */
  update(change: Change): 'stored' | 'left' | 'failed';
}

export function recordBox(a: { store: Store; key: string; facts: RequestFacts; deployment: Deployment; origin: string }): RecordBox {
  const read = (): RecordRead => {
    try {
      const raw: unknown = a.store.get(a.key);
      if (raw === null) return { at: 'none' };
      const record = typeof raw === 'string' ? parseRecord(raw, a.facts, a.deployment, a.origin) : null;
      return record ? { at: 'ok', record } : { at: 'unreadable' };
    } catch {
      return { at: 'unreadable' };
    }
  };
  return {
    read,
    update(change) {
      const now = read();
      if (now.at === 'unreadable') return 'failed';
      const next = change(now.at === 'ok' ? now.record : null);
      if (next === null) return 'left';
      try {
        if (next === 'remove') {
          a.store.remove(a.key);
          return a.store.get(a.key) === null ? 'stored' : 'failed';
        }
        const text = JSON.stringify(next);
        a.store.set(a.key, text);
        return a.store.get(a.key) === text ? 'stored' : 'failed';
      } catch {
        return 'failed';
      }
    },
  };
}
