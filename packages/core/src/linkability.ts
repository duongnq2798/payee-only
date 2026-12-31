// Linkability check on the transparent address that will be the refund address (SPEC section 2). Browser-safe.
// Three outcomes: has history, no history seen, could not check. "Could not check" is never reported as "no history".
import { BLOCKCHAIR_ZCASH_ADDRESS_URL, ZECBLOCK_API_URL } from './constants.js';
import { errorText, remoteText, shownEntries } from './errors.js';
import { isMainnetTransparentAddress } from './zcash/address.js';

export type HistoryOutcome = 'HAS_HISTORY' | 'NO_HISTORY_SEEN' | 'COULD_NOT_CHECK';

export interface AddressHistoryAnswer {
  outcome: HistoryOutcome;
  /** Number of transactions the source reports, when it reports one. */
  txCount: number | null;
  /** Name of the service that was asked. The page should tell the payer which service saw the address. */
  source: string;
  /** What the outcome rests on, in plain words. */
  detail: string;
}

export interface AddressHistorySource {
  readonly name: string;
  /** Never throws: a failure is the outcome COULD_NOT_CHECK. */
  lookup(address: string): Promise<AddressHistoryAnswer>;
}

export interface RefundAddressAssessment {
  outcome: HistoryOutcome;
  /** true: has history. false: no history seen. null: could not check (show it as a warning). */
  hasHistory: boolean | null;
  txCount: number | null;
  /** The source that gave the outcome; null when no source could check. */
  source: string | null;
  /** Every source that was asked, in order. Each of them saw the address. */
  answers: AddressHistoryAnswer[];
}

export interface AssessOptions {
  fetch?: typeof fetch;
  /** Sources to ask, in order. Default: ZecBlock, then Blockchair. Asking stops at the first one that can check. */
  sources?: AddressHistorySource[];
  /** A "no history" answer is only believed from an index at or above this block height. Default: ZCASH_INDEX_HEIGHT_FLOOR. */
  minIndexedHeight?: number;
}

/**
 * Mainnet height seen on 2026-12-22. An index below it is stale, so its "no history" is not believed. This is a floor,
 * not a freshness check: pass `minIndexedHeight` with a height learned from another source for a tighter rule.
 */
export const ZCASH_INDEX_HEIGHT_FLOOR = 3_702_000;

type FetchFn = typeof fetch;
const defaultFetch: FetchFn = (...a) => globalThis.fetch(...a);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const DECIMAL_RE = /^[0-9]+(\.[0-9]+)?$/;
/** Exactly zero: the number 0, or a decimal string made of zeros ("0", "0.0", "0.00000000"). */
const zero = (v: unknown): boolean => v === 0 || (typeof v === 'string' && DECIMAL_RE.test(v) && /^[0.]+$/.test(v));
/** The text of an error of a transport or of a source written elsewhere: a remote value (SPEC section 7). */
const errText = (e: unknown): string => errorText(e);

/**
 * Nothing in this value shows use: null, undefined, an empty string, false, zero (as a number or a decimal string),
 * an empty list, or an object all of whose values are empty in the same sense.
 */
function isEmptyValue(v: unknown): boolean {
  if (v === null || v === undefined || v === '' || v === false || zero(v)) return true;
  if (Array.isArray(v)) return v.length === 0;
  if (isRecord(v)) return Object.values(v).every(isEmptyValue);
  return false;
}

/** How a field that can show use is read. count: a non-negative integer. amount: a non-negative decimal. any: whatever is there. */
type FieldKind = 'count' | 'amount' | 'any';
type FieldSpec = Readonly<Record<string, FieldKind>>;

/** 'empty', 'use', or 'unreadable' (a count of -1 or 0.5, an amount "x": the answer is then not relied on). */
function readField(kind: FieldKind, v: unknown): 'empty' | 'use' | 'unreadable' {
  if (isEmptyValue(v)) return 'empty';
  if (kind === 'any') return 'use';
  if (typeof v === 'number') return (kind === 'count' ? isCount(v) : Number.isFinite(v) && v > 0) ? 'use' : 'unreadable';
  if (typeof v === 'string') return (kind === 'count' ? /^[0-9]+$/.test(v) : DECIMAL_RE.test(v)) ? 'use' : 'unreadable';
  return 'unreadable';
}

// The name of a field and its value are both parts of the remote answer: each goes through remoteText (SPEC section 7).
const shown = (path: string, v: unknown): string =>
  typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean' ? `${remoteText(path)} ${remoteText(v)}` : Array.isArray(v) ? `${remoteText(path)} (${v.length} listed)` : remoteText(path);

/**
 * SPEC section 7, last paragraph. `fields` is the part of an answer that describes the address.
 * - `shows`: the fields known to show use, each with the way it is read. One that shows use gives "has history".
 * - `neutral`: fields that describe the address or the request and say nothing about use (the address itself, a page
 *   number). They are not looked at.
 * - every other field must be empty too. A field this library does not know and that carries a value, or a known field
 *   whose value cannot be read, is never read as "no history": the answer is then "could not check".
 * Returns the evidence of use, and the fields that stand in the way of "no history".
 */
function historyFields(fields: Record<string, unknown>, shows: FieldSpec, neutral: readonly string[], prefix = ''): { evidence: string[]; unknown: string[] } {
  const evidence: string[] = [];
  const unknown: string[] = [];
  for (const [k, v] of Object.entries(fields)) {
    const path = `${prefix}${k}`;
    if (neutral.includes(path)) continue;
    const kind = Object.hasOwn(shows, path) ? shows[path] : undefined;
    if (kind !== undefined) {
      const got = readField(kind, v);
      if (got === 'use') evidence.push(shown(path, v));
      else if (got === 'unreadable') unknown.push(`${remoteText(path)} (not readable)`);
    } else if (isRecord(v)) {
      const inner = historyFields(v, shows, neutral, `${path}.`);
      evidence.push(...inner.evidence);
      unknown.push(...inner.unknown);
    } else if (!isEmptyValue(v)) unknown.push(remoteText(path));
  }
  return { evidence, unknown };
}

/** A stale mark in a status text ("stale", "Stale index", ...). */
const saysStale = (v: unknown): boolean => typeof v === 'string' && /stale/i.test(v);

/** An answer older than this many seconds, by its own statement, is not current (SPEC section 7, "Linkability"). */
export const MAX_ANSWER_AGE_SECONDS = 900;
/** The freshness status values recorded from the live ZecBlock service. Any other value is a stale mark. */
export const ZECBLOCK_FRESHNESS_STATUS_RECORDED: readonly string[] = ['unknown'];

/**
 * The stale marks of a ZecBlock address answer (SPEC section 7, "Linkability"). Returns the first one found, in words,
 * or null. An answer with a stale mark is never read as "no history":
 * - `meta.stale` is present with any value other than the truth value false (true, "true", 1, null, ...);
 * - `meta.freshness` or `meta.cache` is present and not an object (a text, a number, null, a list);
 * - the freshness or the cache part, or its status text, says "stale", or carries `stale: true`;
 * - a freshness status other than the values recorded from the live service (today only "unknown");
 * - an `ageSeconds` above 900 in the freshness or the cache part, or one that is neither null nor a non-negative number
 *   (an age that cannot be read is not an age of zero);
 * - an index height of the data source itself (`meta.source.indexedHeight`) below the floor, or one that is neither
 *   null nor a height.
 */
function zecblockStaleMark(meta: Record<string, unknown>, floor: number): string | null {
  if (meta.stale === true) return 'the answer is marked stale (meta.stale)';
  // Draft 5: only the truth value false says "not stale". Any other value that is present is a stale mark.
  if (meta.stale !== undefined && meta.stale !== false) return 'the answer carries a stale mark that is not the truth value false (meta.stale)';
  for (const part of ['freshness', 'cache'] as const) {
    const m = meta[part];
    if (saysStale(m) || (isRecord(m) && (saysStale(m.status) || m.stale === true))) return `the answer is marked stale (meta.${part})`;
    if (m === undefined) continue; // an absent part is not a stale mark (SPEC section 10, open point)
    // Draft 5: a part that is present and not an object cannot say that the answer is current.
    if (!isRecord(m)) return `the ${part} part of the answer is not an object (meta.${part})`;
    if (part === 'freshness' && m.status !== undefined && !(typeof m.status === 'string' && ZECBLOCK_FRESHNESS_STATUS_RECORDED.includes(m.status))) {
      return 'the answer carries a freshness status this check does not know as current (meta.freshness.status)';
    }
    const age = m.ageSeconds;
    if (age === undefined || age === null) continue;
    if (typeof age !== 'number' || !Number.isFinite(age) || age < 0) return `the age of the answer cannot be read (meta.${part}.ageSeconds)`;
    if (age > MAX_ANSWER_AGE_SECONDS) return `the answer says it is more than ${MAX_ANSWER_AGE_SECONDS} seconds old (meta.${part}.ageSeconds)`;
  }
  const source = meta.source;
  if (isRecord(source) && source.indexedHeight !== undefined && source.indexedHeight !== null) {
    if (!isCount(source.indexedHeight)) return 'the index height of the data source cannot be read (meta.source.indexedHeight)';
    if (source.indexedHeight < floor) return `the index height of the data source, ${source.indexedHeight}, is below ${floor} (meta.source.indexedHeight)`;
  }
  return null;
}

async function readJson(fetchFn: FetchFn, url: string): Promise<{ ok: true; json: unknown } | { ok: false; why: string }> {
  let res: Response;
  try {
    res = await fetchFn(url, { headers: { accept: 'application/json' } });
  } catch (e) {
    return { ok: false, why: `request failed: ${errText(e)}` };
  }
  // "Current" starts with HTTP 200 exactly: another 2xx (a partial or cached answer) is not an answer to rely on.
  if (res.status !== 200) return { ok: false, why: `HTTP ${res.status}` };
  try {
    return { ok: true, json: await res.json() };
  } catch {
    return { ok: false, why: 'response is not JSON' };
  }
}

const ZECBLOCK_SHOWS: FieldSpec = {
  txCount: 'count', transactions: 'any', totalReceived: 'amount', totalReceivedZat: 'amount', totalSent: 'amount', totalSentZat: 'amount', balance: 'amount', balanceZat: 'amount',
  firstSeen: 'any', lastSeen: 'any', firstFunding: 'any', 'pagination.total': 'count', 'pagination.totalPages': 'count', 'pagination.hasNext': 'any', 'pagination.hasPrev': 'any',
};
const ZECBLOCK_NEUTRAL = ['address', 'type', 'note', 'pagination.page', 'pagination.limit', 'pagination.snapshotHeight'];

/**
 * ZecBlock address lookup (spike 05). SPEC section 7, last paragraph:
 * - one field that shows use (a transaction count, a listed transaction, a received, sent or held amount, a first-seen
 *   or last-seen time, a first funding, a pagination total) gives "has history";
 * - "no history seen" needs a current answer (HTTP 200, mainnet, a transparent address, an index at or above the
 *   height floor, no stale mark: see zecblockStaleMark) in which txCount is 0, the transaction list is empty,
 *   the received amount and the balance are stated as zero, and EVERY other field about the address is zero or empty;
 * - anything else is "could not check".
 */
export function zecblockAddressSource(fetchFn: FetchFn = defaultFetch, opts: { minIndexedHeight?: number } = {}): AddressHistorySource {
  const name = 'zecblock';
  const floor = opts.minIndexedHeight ?? ZCASH_INDEX_HEIGHT_FLOOR;
  return {
    name,
    async lookup(address: string): Promise<AddressHistoryAnswer> {
      const no = (detail: string): AddressHistoryAnswer => ({ outcome: 'COULD_NOT_CHECK', txCount: null, source: name, detail });
      const r = await readJson(fetchFn, `${ZECBLOCK_API_URL}/addresses/${address}`);
      if (!r.ok) return no(r.why);
      const j = r.json;
      if (!isRecord(j) || !isRecord(j.data)) return no('unexpected response shape');
      const d = j.data;
      if (d.address !== address) return no('the answer is for another address');
      const txCount = isCount(d.txCount) ? d.txCount : null;
      const { evidence, unknown } = historyFields(d, ZECBLOCK_SHOWS, ZECBLOCK_NEUTRAL);
      if (evidence.length > 0) return { outcome: 'HAS_HISTORY', txCount, source: name, detail: `the answer shows use: ${shownEntries(evidence, ', ')}` };
      // No field shows use. "No history seen" is said only when the answer is current and complete.
      if (unknown.length > 0) return no(`the answer carries a value this check cannot read as "no use": ${shownEntries(unknown, ', ')}`);
      if (d.type !== 'transparent') return no('the answer does not say that this is a transparent address');
      if (txCount !== 0 || !Array.isArray(d.transactions)) return no('the answer does not state a transaction count of zero with an empty list');
      if (!zero(d.totalReceived) || !zero(d.balance)) return no('the answer does not state a received amount and a balance of zero');
      const meta = isRecord(j.meta) ? j.meta : {};
      if (meta.network !== 'mainnet') return no('the answer does not say it is for mainnet');
      if (!isCount(meta.indexedHeight) || meta.indexedHeight < floor) return no(`the index height ${remoteText(meta.indexedHeight)} is missing or below ${floor}`);
      const staleMark = zecblockStaleMark(meta, floor);
      if (staleMark !== null) return no(staleMark);
      return { outcome: 'NO_HISTORY_SEEN', txCount: 0, source: name, detail: `every history field is zero or empty at index height ${meta.indexedHeight}` };
    },
  };
}

const BLOCKCHAIR_SHOWS: FieldSpec = {
  'address.transaction_count': 'count', 'address.output_count': 'count', 'address.unspent_output_count': 'count',
  'address.received': 'amount', 'address.received_usd': 'amount', 'address.spent': 'amount', 'address.spent_usd': 'amount', 'address.balance': 'amount', 'address.balance_usd': 'amount',
  'address.first_seen_receiving': 'any', 'address.last_seen_receiving': 'any', 'address.first_seen_spending': 'any', 'address.last_seen_spending': 'any',
  transactions: 'any', utxo: 'any',
};
const BLOCKCHAIR_NEUTRAL = ['address.type', 'address.script_hex', 'address.scripthash_type'];

/**
 * Blockchair address dashboard. A real answer can carry transaction_count null while output_count and received are set
 * (recorded 2026-12-22), so history is derived from every field that shows activity. SPEC section 7, last paragraph:
 * the service's own status code must be 200 for any outcome; one field that shows use gives "has history";
 * "no history seen" needs output_count 0 and received 0 as numbers, EVERY other field of the entry zero or empty, an
 * index at or above the height floor, and no stale mark: `context.cache` present and not an object, or
 * `context.cache.live` present with any value other than the truth value true (false, "false", 0, null, ...).
 * An answer without an entry for the address is "could not check".
 */
export function blockchairAddressSource(fetchFn: FetchFn = defaultFetch, opts: { minIndexedHeight?: number } = {}): AddressHistorySource {
  const name = 'blockchair';
  const floor = opts.minIndexedHeight ?? ZCASH_INDEX_HEIGHT_FLOOR;
  return {
    name,
    async lookup(address: string): Promise<AddressHistoryAnswer> {
      const no = (detail: string): AddressHistoryAnswer => ({ outcome: 'COULD_NOT_CHECK', txCount: null, source: name, detail });
      const r = await readJson(fetchFn, `${BLOCKCHAIR_ZCASH_ADDRESS_URL}${address}`);
      if (!r.ok) return no(r.why);
      const j = r.json;
      const context = isRecord(j) && isRecord(j.context) ? j.context : {};
      if (context.code !== 200) return no(`the service reports its own status code ${remoteText(context.code)}, not 200`);
      const data = isRecord(j) ? j.data : undefined;
      const entry = isRecord(data) ? data[address] : undefined;
      if (!isRecord(entry) || !isRecord(entry.address)) return no('the answer has no entry for this address');
      const a = entry.address;
      const txCount = isCount(a.transaction_count) ? a.transaction_count : null;
      const { evidence, unknown } = historyFields(entry, BLOCKCHAIR_SHOWS, BLOCKCHAIR_NEUTRAL);
      if (evidence.length > 0) return { outcome: 'HAS_HISTORY', txCount, source: name, detail: `the answer shows use: ${shownEntries(evidence, ', ')}` };
      if (unknown.length > 0) return no(`the answer carries a value this check cannot read as "no use": ${shownEntries(unknown, ', ')}`);
      if (a.output_count !== 0 || a.received !== 0) return no('the answer does not state output_count 0 and received 0');
      if (!isCount(context.state) || context.state < floor) return no(`the index height ${remoteText(context.state)} is missing or below ${floor}`);
      // Stale marks of this service (SPEC section 7, "Linkability"). The answer says it was not computed live ...
      if (isRecord(context.cache) && context.cache.live === false) return no('the answer is marked as not live (context.cache.live is false)');
      // ... or (draft 5) its cache part is present and cannot be read, or says "live" with anything but the truth value true.
      if (context.cache !== undefined && !isRecord(context.cache)) return no('the cache part of the answer is not an object (context.cache)');
      if (isRecord(context.cache) && context.cache.live !== undefined && context.cache.live !== true) return no('the answer does not say that it is live: context.cache.live is not the truth value true');
      return { outcome: 'NO_HISTORY_SEEN', txCount: 0, source: name, detail: `every history field is zero or empty at index height ${context.state}` };
    },
  };
}

/**
 * Asks public services whether a transparent address already appears in transactions. Sources are asked in order and
 * asking stops at the first one that can check, so that as few services as possible learn the address.
 * The second argument is a fetch function or an options object. Throws only for an address that is not a mainnet
 * t1/t3 address.
 */
export async function assessRefundAddress(address: string, options: FetchFn | AssessOptions = {}): Promise<RefundAddressAssessment> {
  const opts: AssessOptions = typeof options === 'function' ? { fetch: options } : options;
  const fetchFn = opts.fetch ?? defaultFetch;
  const floor = { minIndexedHeight: opts.minIndexedHeight };
  return askAddressSources(address, opts.sources ?? [zecblockAddressSource(fetchFn, floor), blockchairAddressSource(fetchFn, floor)]);
}

/** The same with these sources and no others, for a page that must not bring along the readers of the real services. */
export async function askAddressSources(address: string, sources: readonly AddressHistorySource[]): Promise<RefundAddressAssessment> {
  if (!isMainnetTransparentAddress(address)) throw new Error('not a mainnet transparent address');
  const answers: AddressHistoryAnswer[] = [];
  for (const s of sources) {
    let answer: AddressHistoryAnswer;
    try {
      const got: unknown = await s.lookup(address);
      const ok = isRecord(got) && (got.outcome === 'HAS_HISTORY' || got.outcome === 'NO_HISTORY_SEEN' || got.outcome === 'COULD_NOT_CHECK');
      answer = ok ? (got as unknown as AddressHistoryAnswer) : { outcome: 'COULD_NOT_CHECK', txCount: null, source: s.name, detail: 'the source answered with an unexpected shape' };
    } catch (e) {
      answer = { outcome: 'COULD_NOT_CHECK', txCount: null, source: s.name, detail: errText(e) };
    }
    answers.push(answer);
    if (answer.outcome !== 'COULD_NOT_CHECK') {
      return { outcome: answer.outcome, hasHistory: answer.outcome === 'HAS_HISTORY', txCount: answer.txCount, source: answer.source, answers };
    }
  }
  return { outcome: 'COULD_NOT_CHECK', hasHistory: null, txCount: null, source: null, answers };
}
