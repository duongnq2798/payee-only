// Pure rules of the page, with no browser or network imports, so that scripts/check-guards.ts can test them in Node.
import {
  ASSET_ID_ZEC,
  FIRST_PAYMENT_BY_ONE_SOURCE,
  QuoteValidationError,
  ROUTE_LISTS_NO_ZCASH_TX,
  RouteError,
  SourceError,
  TermsError,
  TruncatedTx,
  UnsupportedTxVersion,
  invoiceAddress,
  invoiceId,
  isMainnetTransparentAddress,
  readRouteHashes,
  refHash,
  remoteText,
  routeAssetIdOf,
  type Check,
  type CheckId,
  type QuoteRequest,
  type RouteHashListName,
  type Terms,
  type VerifyResult,
} from '@zecpay/core';
import { BaseError, type Address, type Hex } from 'viem';

/**
 * An error whose words this page wrote itself. A remote part of its message (a text of a wallet or of a node) went
 * through `remoteText` of the library at the place where the message was written.
 */
export class PageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PageError';
  }
}
/** Error classes of the library: their messages are its own words, with every remote value already cut and written out. */
const LIBRARY_ERRORS = [RouteError, QuoteValidationError, TermsError, SourceError, UnsupportedTxVersion, TruncatedTx];
/**
 * The text of an error for the screen (SPEC section 7, "Values of a remote answer in a text"). An error of this page
 * or of the library is shown whole. Every other error (of a wallet, a node, a transport, the browser) is a remote
 * value: its first line goes through `remoteText`, the one function of the library for that (at most 80 characters,
 * control and direction characters written out). Never throws.
 */
export function errorText(e: unknown): string {
  try {
    if (e instanceof PageError || LIBRARY_ERRORS.some((c) => e instanceof c)) return (e as Error).message;
    const m: unknown = typeof e === 'object' && e !== null ? (e as { message?: unknown }).message : e;
    return remoteText(typeof m === 'string' ? (m.split('\n')[0] ?? m) : (m ?? e));
  } catch {
    return 'an error whose text cannot be read';
  }
}
/** A value a wallet, a node or the route sent, for the evidence log: a finite number stays a number, everything else goes through `remoteText`. */
export const remoteValue = (v: unknown): string | number | null | undefined => (v === undefined || v === null ? v : typeof v === 'number' && Number.isFinite(v) ? v : remoteText(v));
/**
 * A remote answer for a raw panel on the screen: every key and every text in it goes through `remoteText`; numbers,
 * truth values and null stay. The structure is kept, so the panel still shows what was sent.
 */
export function remoteJson(v: unknown, depth = 0): unknown {
  if (typeof v === 'string') return remoteText(v);
  if (v === null || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'bigint') return v.toString();
  if (typeof v !== 'object' || depth > 12) return remoteText(v);
  if (Array.isArray(v)) return v.map((x) => remoteJson(x, depth + 1));
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [remoteText(k), remoteJson(x, depth + 1)]));
}

/** Per-run cap: 0.01 ZEC in zatoshi. */
export const MAX_ZAT_PER_RUN = 1_000_000n;
/** Do not send when less than this remains before the deadline sent in the quote request. */
export const MIN_SEND_MARGIN_MS = 30 * 60 * 1000;
/** Above this age a real quote needs a second tick box. */
export const STALE_QUOTE_MS = 10 * 60 * 1000;
/** Difference between this computer's clock and the time in the route's answer: warn above, block above. */
export const CLOCK_WARN_MS = 60 * 1000;
export const CLOCK_BLOCK_MS = 5 * 60 * 1000;
/** After an unclear Pay outcome: how long to wait before the wallet history is trusted to be complete. */
export const UNCLEAR_WAIT_MS = 30 * 60 * 1000;

export const overCap = (amountInZat: bigint): boolean => amountInZat <= 0n || amountInZat > MAX_ZAT_PER_RUN;

/** A plain decimal ZEC string with at most 8 places to zatoshi; null for anything else. */
export function zatoshiFromString(s: unknown): bigint | null {
  if (typeof s !== 'string') return null;
  const m = /^(\d{1,9})(?:\.(\d{1,8}))?$/.exec(s);
  if (!m) return null;
  return BigInt(m[1] as string) * 100_000_000n + BigInt((m[2] ?? '').padEnd(8, '0'));
}

export interface Preflight {
  state: 'sufficient' | 'insufficient' | 'unreadable';
  /** The type of the answer's maximum, never its value: this is all that may reach the evidence file. */
  answerType: string;
  /** For the screen only. */
  maxShown: string;
  feeShown: string;
  /** The fee when it is a plain decimal ZEC string, else null. */
  fee: string | null;
}

/**
 * Read the answer of getMaxTransfer. Its shape and unit are not fixed by the adapter, so anything that is not a plain
 * decimal ZEC string is "unreadable", and so is a whole number of 100000 or more (it could be zatoshi).
 */
export function readPreflight(answer: unknown, amountInZat: bigint): Preflight {
  const a = (typeof answer === 'object' && answer !== null ? answer : {}) as { maxAmount?: unknown; fee?: unknown };
  // The wallet's own values, for the screen: cut and written out by the library's one function for that.
  const show = (v: unknown) => (v === undefined ? 'not given' : remoteText(v));
  const answerType = a.maxAmount === undefined ? `no maximum in an answer of type ${answer === null ? 'null' : typeof answer}` : a.maxAmount === null ? 'null' : typeof a.maxAmount;
  const fee = zatoshiFromString(a.fee) === null ? null : (a.fee as string);
  const max = zatoshiFromString(a.maxAmount);
  const unitUnclear = typeof a.maxAmount === 'string' && /^\d{6,}$/.test(a.maxAmount);
  const state = max === null || unitUnclear ? 'unreadable' : max >= amountInZat ? 'sufficient' : 'insufficient';
  return { state, answerType, maxShown: show(a.maxAmount), feeShown: show(a.fee), fee };
}

/** The pre-flight passes only when the wallet's maximum parses and is at least the amount. */
export const preflightSufficient = (maxAmount: unknown, amountInZat: bigint): boolean => readPreflight({ maxAmount }, amountInZat).state === 'sufficient';

/** R8: why a quote for a request with this expiry (the latest deadline a quote can carry) cannot be paid any more. The rule of Pay. */
export function requestTimeProblem(expiry: bigint, now: number): 'passed' | 'short' | null {
  const left = sendTimeLeft(new Date(Number(expiry) * 1000).toISOString(), null, now);
  return left <= 0 ? 'passed' : left < MIN_SEND_MARGIN_MS ? 'short' : null;
}

/** Milliseconds left before the earlier of the request deadline and the quote's own deadline; 0 or less when unreadable. */
export function sendTimeLeft(requestDeadline: string, quoteDeadline: string | null, now: number): number {
  const a = Date.parse(requestDeadline);
  const b = quoteDeadline === null ? a : Date.parse(quoteDeadline);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.min(a, b) - now : 0;
}

/** Local time minus the time in the route's answer; null when the answer carries no readable time. */
export function clockSkewMs(timestamp: unknown, now: number): number | null {
  const t = typeof timestamp === 'string' ? Date.parse(timestamp) : Number.NaN;
  return Number.isFinite(t) ? now - t : null;
}

/** Elapsed time as M:SS. */
export const clock = (ms: number): string => `${Math.floor(Math.max(ms, 0) / 60_000)}:${String(Math.floor((Math.max(ms, 0) % 60_000) / 1000)).padStart(2, '0')}`;
export const minutes = (ms: number): string => `${Math.floor(ms / 60_000)} min ${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')} s`;

/** Browser name and major version only: the full user agent string names the operating system. */
export function browserName(userAgent: string): string {
  for (const name of ['Edg', 'HeadlessChrome', 'Chrome', 'Firefox']) {
    const m = new RegExp(`${name}/(\\d+)`).exec(userAgent);
    if (m) return `${name === 'Edg' ? 'Edge' : name} ${m[1]}`;
  }
  return 'other';
}

/** The numeric code the wallet provider itself gave, at the error or at its cause; null when there is none. */
export function providerCode(e: unknown): number | null {
  const x = e as { providerCode?: unknown; cause?: { code?: unknown } } | null;
  const c = typeof x?.providerCode === 'number' ? x.providerCode : x?.cause?.code;
  return typeof c === 'number' ? c : null;
}

/**
 * Texts of Noir Wallet 2.3.0, read from its public source (background/dapp-handler.ts line 1270, inject-provider.ts
 * line 265, transaction-status-copy.ts line 20), not observed in the running extension. They are compared character by
 * character. A changed text in a later version is not recognised, and then the send lock stays.
 */
export const NOIR_DECLINED = 'User rejected the transaction';
export const NOIR_TIMED_OUT = 'Noir Wallet request timed out.';
export const NOIR_STATUS_UNKNOWN = 'Transaction status is not available yet. Check Activity before trying again.';

const messageOf = (e: unknown): string | null => (e instanceof Error && typeof e.message === 'string' ? e.message : null);

/**
 * The one rule that releases the send lock of a payment (R2): the wallet itself says that the payment was declined.
 * True for a user rejection with provider code 4001 (the adapter also maps 5000 to a rejection: that one is not), and
 * for provider code -32603 together with exactly NOIR_DECLINED: Noir Wallet throws that text before anything is built
 * or recorded, on a decline and when its approval window closes. Everything else keeps the lock.
 * For the payment with Noir Wallet only, never for the EVM wallet.
 */
export function releasesSendLock(e: unknown, isUserRejection: boolean): boolean {
  const code = providerCode(e);
  return (isUserRejection && code === 4001) || (code === -32603 && messageOf(e) === NOIR_DECLINED);
}

const withoutStop = (t: string): string => t.replace(/\.$/, '');

/** What the page says when the wallet was asked to pay and its answer leaves the outcome open (R3). */
export function openOutcomeText(e: unknown): string {
  const text = messageOf(e);
  if (providerCode(e) === 4900 || text === NOIR_TIMED_OUT) return 'The wallet gave no answer within 5 minutes. It may still be building or sending this payment. If a window of the wallet for this payment is still open, or opens now, decline it. Do not send again: follow the steps below.';
  if (text === NOIR_STATUS_UNKNOWN) return 'The wallet reports that this payment may have been sent and that its status is not known yet. Do not send again: follow the steps below.';
  // The error of a partly submitted transfer ends with the ids that went out (core/zcash/transfer-result.ts), behind the
  // place where a remote text is cut.
  const id = /\b[0-9a-f]{64}\b/i.exec(text ?? '')?.[0].toLowerCase();
  return `The wallet reported an error: ${withoutStop(errorText(e))}. ${id ? `It names this transaction id: ${id}. Do not discard this run. ` : ''}Do not send again before you have followed the steps below.`;
}

/** What the EVM wallet itself threw: the first error in the chain that viem did not make (else the error as it is). */
function evmWalletError(e: unknown): unknown {
  let x: unknown = e;
  for (let i = 0; i < 10 && x instanceof BaseError && x.cause; i++) x = x.cause;
  return x;
}
/** The code of that error; viem reports a rejection with code 5000 as its own code 4001. Null when there is none. */
export function evmWalletCode(e: unknown): number | null {
  try {
    const x = evmWalletError(e);
    const c = x instanceof BaseError ? null : (x as { code?: unknown } | null | undefined)?.code;
    return typeof c === 'number' ? c : null;
  } catch {
    return null;
  }
}
/** What the page says when the EVM wallet was asked to send and gave no transaction hash (R6). */
export const evmAskedText = (e: unknown): string =>
  evmWalletCode(e) === 4001
    ? 'You declined in the EVM wallet. Nothing was sent.'
    : `The EVM wallet reported an error: ${withoutStop(errorText(evmWalletError(e)))}. It may have sent the transaction all the same: look at its history before you try again.`;

/** The transaction id of a wallet answer: a string, or an object with a string txid. */
export function txidFromAnswer(v: unknown): string | null {
  const s = typeof v === 'string' ? v : (v as { txid?: unknown } | null | undefined)?.txid;
  if (typeof s !== 'string') return null;
  const t = s.toLowerCase();
  return /^[0-9a-f]{64}$/.test(t) ? t : null;
}

/**
 * Code of the error below. It is not the one unclear case (R6): after any error of an EVM wallet that was asked to send,
 * provider code 4001 excepted, the wallet may have sent the transaction; its history and the chain decide.
 */
export const NOT_A_HASH = 'NOT_A_TRANSACTION_HASH';
/**
 * The transaction hash in the answer of the EVM wallet (X3): `0x` and 64 hexadecimal digits, and nothing else. In lower
 * case, as the stored note and the local endpoint read it. Any other answer ends in an error of the page, and no part
 * of it goes further than that text.
 */
export function evmHashFromAnswer(v: unknown): Hex {
  if (typeof v === 'string' && /^0x[0-9a-fA-F]{64}$/.test(v)) return v.toLowerCase() as Hex;
  // The code is what the evidence file keeps of it (errorKind): nothing the wallet chose.
  throw Object.assign(new PageError(`the wallet answered with something that is not a transaction hash (${remoteText(v)})`), { code: NOT_A_HASH });
}

/** A hash list of a route status record, as the page may show and store it. */
export interface RouteHashColumn {
  /** The entries the library read: each one 64 hexadecimal digits, with or without 0x, trimmed. */
  hashes: string[];
  /** One text per entry, or for the list itself, that cannot be read: its position and the kind of value, never the value. */
  unreadable: string[];
}
/**
 * SPEC section 7, row route: the lists arrive exactly as the route sent them. Nothing is dropped without a word, and
 * no text that the route chose is passed on. The library's reader decides what an entry is (since draft 5 a text that
 * is not a transaction hash is one of its problems); the page adds no rule of its own.
 */
export function routeHashColumn(value: unknown, list: RouteHashListName): RouteHashColumn {
  const r = readRouteHashes(value, list);
  return { hashes: [...r.hashes], unreadable: [...r.problems] };
}

/**
 * W3: the stored request still belongs to the pinned deployment. Not only the invoice address: the invoice id and the
 * reference hash are recomputed from the stored terms too, because the send lock of an invoice is keyed by its id.
 */
export function requestMatchesDeployment(
  request: { terms: Terms; id: string; refHash: string; invoice: string },
  pinned: { factory: Address; vaultImplementation: Address },
): boolean {
  try {
    return invoiceAddress(request.terms, pinned) === request.invoice && invoiceId(request.terms, pinned.factory) === request.id && refHash(request.terms) === request.refHash;
  } catch {
    return false;
  }
}

/** Name and code of an error, for the evidence file: a wallet's message text can contain amounts. */
export function errorKind(e: unknown): { name: string; code: string | number | null; providerCode: number | null } {
  const x = e as { name?: unknown; code?: unknown } | null;
  return {
    // The name and a text code are words of the wallet or of the node.
    name: typeof x?.name === 'string' ? remoteText(x.name) : 'unknown',
    code: typeof x?.code === 'number' ? x.code : typeof x?.code === 'string' ? remoteText(x.code) : null,
    providerCode: providerCode(e),
  };
}

/** The same for an error of a deployment or of a settle: with the code that the EVM wallet itself gave. */
export const evmErrorKind = (e: unknown) => ({ ...errorKind(e), providerCode: evmWalletCode(e) });

/** What a shielded address is, without any of its characters. */
export function addressKind(shielded: string): { shieldedKind: string; shieldedLength: number } {
  return { shieldedKind: shielded.startsWith('u1') ? 'unified' : shielded.startsWith('zs1') ? 'sapling' : 'other', shieldedLength: shielded.length };
}

/** What must still be true of a real quote at the moment of sending. Null when all of it is. */
export function realQuoteProblem(
  q: { req: QuoteRequest; depositAddress: string | null },
  x: { invoice: Address; amount: bigint; expiry: bigint; token: Address },
): string | null {
  if (!q.depositAddress || !isMainnetTransparentAddress(q.depositAddress)) return 'the deposit address of the quote is not a mainnet t1/t3 address';
  const r = q.req;
  if (r.dry !== false) return 'the quote is not a real one';
  if (r.recipient !== x.invoice) return 'the quote pays another recipient than the invoice address';
  if (r.amount !== x.amount.toString()) return 'the quote is for another amount than the terms';
  if (r.swapType !== 'EXACT_OUTPUT' || r.originAsset !== ASSET_ID_ZEC || r.destinationAsset !== routeAssetIdOf(x.token)) return 'the quote is for other assets or another swap type';
  if (!(Date.parse(r.deadline) <= Number(x.expiry) * 1000)) return 'the quote deadline is after the invoice expiry';
  return null;
}

export type Crit = 'pass' | 'fail' | 'pending';
type Verified = Pick<VerifyResult, 'checks' | 'trust'> | null;
const checkIn = (v: Verified, id: CheckId): Check | undefined => v?.checks.find((c) => c.id === id);
/** Two independent Zcash sources report the transaction and agree: counted by the library, not read off a status. */
const isSeenByTwo = (v: Verified): boolean => (v?.trust.zcashTxMapping.length ?? 0) >= 2;
/** The words of the library when one source alone says that the transaction was the first payment to the deposit address; '' otherwise. */
function firstByOne(v: Verified): string {
  const text = checkIn(v, 'zcash-b')?.actual ?? '';
  const at = text.indexOf(FIRST_PAYMENT_BY_ONE_SOURCE);
  return at < 0 ? '' : `that ${text.slice(at)}`;
}

/** Criterion 2 of the gate: no transparent input, on two sources. Which payment was the first is no part of it. */
export function shieldedCriterion(v: Verified): { s: Crit; note: string } {
  const a = checkIn(v, 'zcash-a')?.status;
  const b = checkIn(v, 'zcash-b')?.status;
  const isOnlyFirstOpen = b === 'unavailable' && isSeenByTwo(v) && firstByOne(v) !== '';
  const s = a === 'fail' || b === 'fail' ? 'fail' : a === 'pass' && (b === 'pass' || isOnlyFirstOpen) ? 'pass' : 'pending';
  return { s, note: `zcash-a ${a ?? 'not run'}, zcash-b ${b ?? 'not run'}${s === 'pass' && isOnlyFirstOpen ? ' for the first payment only: two sources report no transparent input' : ''}` };
}

/**
 * Criterion 3 of the gate: the route is done in time, and its record is tied to both ends. When the route lists no
 * Zcash transaction, the route check of the library ties this one by the deposit address and the exact amount. One
 * Zcash source is enough for that check and not for this criterion: two must show the payment. The note says when one
 * alone knows that it was the first there. `within`: null when the time was not measured.
 */
export function routeCriterion(v: Verified, within: boolean | null): { s: Crit; note: string } {
  const route = checkIn(v, 'route');
  const isUnlisted = route?.status === 'pass' && route.actual.includes(ROUTE_LISTS_NO_ZCASH_TX);
  const isTied = route?.status === 'pass' && (!isUnlisted || isSeenByTwo(v));
  const sole = firstByOne(v);
  const how = !isUnlisted
    ? ''
    : isTied
      ? `; ${ROUTE_LISTS_NO_ZCASH_TX}: this one is tied to its record by the one-time deposit address and the exact amount, on two Zcash sources${sole === '' ? '' : `; ${sole}`}`
      : `; ${ROUTE_LISTS_NO_ZCASH_TX}, and only one Zcash source shows this one: a second one is needed`;
  return { s: route?.status === 'fail' || within === false ? 'fail' : isTied && within === true ? 'pass' : 'pending', note: `route check ${route?.status ?? 'not run'}${how}` };
}

/** A page for a destination hash of the route. Null without 0x: that can be the Zcash id of a surplus that was paid back. */
export const destinationLink = (h: string): string | null => (/^0x/i.test(h) ? `https://bscscan.com/tx/0x${h.slice(2)}` : null);

/**
 * The verify result as it may be stored: no text that the route chose. The route check's own words and the list of
 * unreadable destination entries are replaced; verdict code, flags and check statuses stay.
 */
export function forEvidence(r: VerifyResult): VerifyResult {
  const routeStatus = r.checks.find((c) => c.id === 'route')?.status;
  const badEntries = r.checks.some((c) => c.id === 'bnb-transfer' && c.actual.includes('cannot be read as a transaction hash'));
  const checks = r.checks.map((c) => {
    if (c.id === 'route' && c.status !== 'pass') {
      const state = /^status ([A-Z_]+)/.exec(c.actual)?.[1];
      return { ...c, actual: c.status === 'unavailable' && !state ? 'the route status could not be read' : `status ${state ?? 'not read'}; the route check did not pass (details on screen only)` };
    }
    if (c.id === 'bnb-transfer' && badEntries) return { ...c, actual: 'destination entries of the route record cannot be read as a transaction hash (entries on screen only)' };
    return c;
  });
  const hide = r.verdict.reason !== null && (routeStatus !== 'pass' || badEntries);
  return { ...r, checks, verdict: { ...r.verdict, reason: hide ? 'the reason can contain text sent by the route; it is shown on screen only' : r.verdict.reason } };
}

export interface ReceiptLike {
  status: string;
  transactionHash: Hex;
  blockNumber: bigint;
  logs: unknown[];
}
export class TxFailed extends PageError {
  constructor(
    message: string,
    /** True when it is certain that the transaction sent did not do its work, so it may be prepared again. */
    readonly over: boolean,
  ) {
    super(message);
    this.name = 'TxFailed';
  }
}
/**
 * Wait for a sent transaction. A replacement that only changes the price is followed; a cancelled or replaced one is
 * an error; a timeout says that the transaction was sent. The receipt returned carries the hash that was mined.
 */
export async function confirmTx(
  wait: (a: { hash: Hex; onReplaced: (r: { reason: string }) => void }) => Promise<ReceiptLike>,
  hash: Hex,
): Promise<ReceiptLike> {
  const seen: string[] = [];
  let rc: ReceiptLike;
  try {
    rc = await wait({ hash, onReplaced: (r) => seen.push(r.reason) });
  } catch (e) {
    throw new TxFailed(`sent, not yet confirmed: ${hash} (${errorText(e)})`, false);
  }
  const bad = seen.find((s) => s !== 'repriced');
  if (bad) throw new TxFailed(`the transaction ${hash} was ${bad} in the wallet (mined instead: ${remoteText(rc.transactionHash)}); check before you prepare it again`, true);
  if (rc.status !== 'success') throw new TxFailed(`transaction ${remoteText(rc.transactionHash)} reverted`, true);
  return rc;
}

/** True when the wallet says it does not know the chain (EIP-3085 error 4902), at any depth of the cause chain. */
export function isUnknownChain(e: unknown): boolean {
  let x = e as { code?: unknown; cause?: unknown; data?: { originalError?: { code?: unknown } } } | undefined;
  for (let i = 0; x && i < 6; i++) {
    if (x.code === 4902 || x.data?.originalError?.code === 4902) return true;
    x = x.cause as typeof x;
  }
  return false;
}

/** Switch the wallet to the chain; when the wallet does not know it, add it and retry the switch once. */
export async function ensureChain(ops: { switchChain(): Promise<unknown>; addChain(): Promise<unknown> }): Promise<void> {
  const manual = 'Add BNB Smart Chain in your wallet by hand (chain id 56, currency BNB, RPC https://bsc-dataseed.bnbchain.org, explorer https://bscscan.com), select it, then try again.';
  const why = errorText; // the wallet's own words: first line, cut and written out
  try {
    await ops.switchChain();
  } catch (first) {
    if (!isUnknownChain(first)) throw new PageError(`the wallet did not switch to BNB Chain: ${why(first)}. ${manual}`);
    try {
      await ops.addChain();
      await ops.switchChain();
    } catch (second) {
      throw new PageError(`the wallet could not add BNB Chain: ${why(second)}. ${manual}`);
    }
  }
}
