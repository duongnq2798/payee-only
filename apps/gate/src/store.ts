// The run in progress, kept in localStorage so that a reload does not lose it. Mock runs use their own keys.
// Route data is stored distilled (no raw responses). Nothing here throws on corrupted or blocked storage, except the
// two writers, whose callers must know that a write failed.
import { isMainnetTransparentAddress, validateTerms, type QuoteRequest, type Terms, type ValidatedQuote } from '@zecpay/core';
import type { Address, Hex } from 'viem';
import { toJson } from './evidence';

export interface Request {
  terms: Terms;
  refHash: Hex;
  id: Hex;
  invoice: Address;
  payLink: string;
}
export interface RealQuote {
  req: QuoteRequest;
  ok: ValidatedQuote;
  /** When the response was received, ms. */
  at: number;
  /** amountIn of the indicative quote this one was bounded by. */
  indicativeZat: bigint;
  /** Local clock minus the time in the route's answer, ms; null when the answer had none. */
  skewMs: number | null;
}
/** Where the Zcash transaction id of a run came from. */
export type TxidSource = 'adapter' | 'manual' | 'link';
export interface SavedRun {
  savedAt: string;
  /** Restored from a receipt link: steps 5 and 6 stay disabled. */
  resumed: boolean;
  request: Request;
  real: RealQuote | null;
  depositAddress: string | null;
  txid: string;
  txidSource: TxidSource | null;
  txidAt: number | null;
  successAt: number | null;
  settleTx: Hex | null;
  /** Evidence files this run has written to, one per page load. */
  evidenceFiles: string[];
}
export type Loaded =
  | { state: 'none'; raw: null }
  | { state: 'ok'; run: SavedRun; raw: string }
  | { state: 'unreadable'; raw: string | null; why: string };

export const runKey = (mock: boolean) => (mock ? 'gate.run.v1.mock' : 'gate.run.v1');
export const lockKey = (mock: boolean) => (mock ? 'gate.sendlocks.v1.mock' : 'gate.sendlocks.v1');
const discardedKey = (mock: boolean) => (mock ? 'gate.discarded.v1.mock' : 'gate.discarded.v1');

const why = (e: unknown) => (e instanceof Error ? e.message.split('\n')[0] : String(e)) ?? 'unknown';
function need(ok: boolean, what: string): void {
  if (!ok) throw new Error(`stored run: bad ${what}`);
}

export function loadRun(mock: boolean): Loaded {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(runKey(mock));
    if (raw === null) return { state: 'none', raw: null };
    const j = JSON.parse(raw) as SavedRun;
    const t = j.request.terms;
    j.request.terms = { ...t, amount: BigInt(t.amount), expiry: BigInt(t.expiry) };
    validateTerms(j.request.terms);
    need(/^0x[0-9a-f]{64}$/.test(j.request.id) && /^0x[0-9a-fA-F]{40}$/.test(j.request.invoice) && typeof j.request.payLink === 'string', 'request');
    need(j.txid === '' || /^[0-9a-f]{64}$/.test(j.txid), 'transaction id');
    need(j.depositAddress === null || isMainnetTransparentAddress(j.depositAddress), 'deposit address');
    if (j.real) {
      j.real.ok = { ...j.real.ok, amountInZat: BigInt(j.real.ok.amountInZat) };
      j.real.indicativeZat = BigInt(j.real.indicativeZat);
      need(j.real.ok.amountInZat > 0n && typeof j.real.ok.depositAddress === 'string' && typeof j.real.req.deadline === 'string', 'quote');
      j.real.skewMs = typeof j.real.skewMs === 'number' ? j.real.skewMs : null;
    }
    j.txidSource = j.txidSource === 'adapter' || j.txidSource === 'manual' || j.txidSource === 'link' ? j.txidSource : null;
    j.evidenceFiles = Array.isArray(j.evidenceFiles) ? j.evidenceFiles.filter((f) => typeof f === 'string') : [];
    return { state: 'ok', run: j, raw };
  } catch (e) {
    return { state: 'unreadable', raw, why: why(e) };
  }
}

/** The content of a stored run without the two fields that change when a tab is only opened. */
export function fingerprint(raw: string | null): string | null {
  if (raw === null) return null;
  try {
    const { savedAt: _savedAt, evidenceFiles: _files, ...rest } = JSON.parse(raw) as Record<string, unknown>;
    return JSON.stringify(rest);
  } catch {
    return raw;
  }
}

export const saveRun = (mock: boolean, run: SavedRun): void => localStorage.setItem(runKey(mock), toJson(run));
export function clearRun(mock: boolean): void {
  localStorage.removeItem(runKey(mock));
}

/** Append an evidence file name to the stored run of this invoice. Nothing else in the run changes. */
export function addEvidenceFile(mock: boolean, invoiceId: string, file: string): void {
  try {
    const raw = localStorage.getItem(runKey(mock));
    if (!raw) return;
    const j = JSON.parse(raw) as { request?: { id?: string }; evidenceFiles?: string[] };
    if (j.request?.id !== invoiceId) return;
    const files = Array.isArray(j.evidenceFiles) ? j.evidenceFiles : [];
    if (files.includes(file)) return;
    localStorage.setItem(runKey(mock), JSON.stringify({ ...j, evidenceFiles: [...files, file] }, null, 2));
  } catch {
    /* the list is a convenience; a blocked or corrupted storage is reported elsewhere */
  }
}

/**
 * Send locks, keyed by deposit address and by invoice. They are kept apart from the run so that discarding or replacing
 * a run never re-enables Pay for what the wallet was already asked to pay. An unreadable lock map means "locked".
 */
export function readLocks(mock: boolean): { locks: Record<string, string>; unreadable: string | null; raw: string | null } {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(lockKey(mock));
    if (raw === null) return { locks: {}, unreadable: null, raw };
    const j = JSON.parse(raw) as unknown;
    if (typeof j !== 'object' || j === null || Array.isArray(j) || !Object.values(j).every((v) => typeof v === 'string')) throw new Error('not a map of times');
    return { locks: j as Record<string, string>, unreadable: null, raw };
  } catch (e) {
    return { locks: {}, unreadable: why(e), raw };
  }
}
export const invoiceLockKey = (invoiceId: string): string => `invoice:${invoiceId}`;
export function isLocked(mock: boolean, invoiceId: string | null, depositAddress: string | null): boolean {
  const l = readLocks(mock);
  if (l.unreadable) return true;
  return (!!invoiceId && !!l.locks[invoiceLockKey(invoiceId)]) || (!!depositAddress && !!l.locks[depositAddress]);
}
/** Set or release locks. Setting keeps the time of a lock that already exists. Throws when it cannot be stored. */
export function setLocks(mock: boolean, keys: string[], on: boolean, now: number): void {
  const l = readLocks(mock);
  if (l.unreadable) throw new Error(`the stored send locks are unreadable: ${l.unreadable}`);
  for (const k of keys) {
    if (on) l.locks[k] ??= new Date(now).toISOString();
    else delete l.locks[k];
  }
  localStorage.setItem(lockKey(mock), JSON.stringify(l.locks));
}
/** Remove stored data that cannot be read. Readable locks are kept. */
export function discardUnreadable(mock: boolean): void {
  localStorage.removeItem(runKey(mock));
  if (readLocks(mock).unreadable) localStorage.removeItem(lockKey(mock));
}

/** What the next page load records about a run that was discarded. */
export interface Discarded {
  depositAddress: string | null;
  invoiceId: string | null;
  zcashTxid: string | null;
  walletWasAsked: boolean;
  evidenceFiles: string[];
  at: string;
}
export function saveDiscarded(mock: boolean, d: Discarded): void {
  try {
    localStorage.setItem(discardedKey(mock), JSON.stringify(d));
  } catch {
    /* the old evidence file holds the same data */
  }
}
/** The note of a discarded run. It stays stored until dropDiscarded: a page that is only looked at loses nothing. */
export function peekDiscarded(mock: boolean): Discarded | null {
  try {
    const raw = localStorage.getItem(discardedKey(mock));
    return raw ? (JSON.parse(raw) as Discarded) : null;
  } catch {
    return null;
  }
}
/** Called once the note is in an evidence file. A newer note (another discard in between) is kept. */
export function dropDiscarded(mock: boolean, written: Discarded): void {
  try {
    const now = peekDiscarded(mock);
    if (now && now.at === written.at) localStorage.removeItem(discardedKey(mock));
  } catch {
    /* the next page load records the note once more */
  }
}

/**
 * A deployment transaction that was sent and is not known to be over. Kept under its own key so that a reload does
 * not re-enable the deployment button. Mock runs use their own key and never touch the real one.
 */
export const deploySentKey = (mock: boolean) => (mock ? 'gate.deploysent.v1.mock' : 'gate.deploysent.v1');
export function loadDeploySent(mock: boolean): { hash: Hex | null; unreadable: string | null } {
  try {
    const raw = localStorage.getItem(deploySentKey(mock));
    if (raw === null) return { hash: null, unreadable: null };
    const j = JSON.parse(raw) as { hash?: unknown };
    if (typeof j !== 'object' || j === null || typeof j.hash !== 'string' || !/^0x[0-9a-f]{64}$/.test(j.hash)) return { hash: null, unreadable: 'not a transaction hash' };
    return { hash: j.hash as Hex, unreadable: null };
  } catch (e) {
    return { hash: null, unreadable: why(e) };
  }
}
/** Store or clear the note. Throws when it cannot be stored; the caller tells the operator. */
export function saveDeploySent(mock: boolean, hash: Hex | null, now: number): void {
  if (hash === null) localStorage.removeItem(deploySentKey(mock));
  else localStorage.setItem(deploySentKey(mock), JSON.stringify({ hash, at: new Date(now).toISOString() }));
}
