// Pure rules of the page, with no browser or network imports, so that scripts/check-guards.ts can test them in Node.
import {
  ASSET_ID_ZEC,
  QuoteValidationError,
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
  type QuoteRequest,
  type RouteHashListName,
  type Terms,
  type VerifyResult,
} from '@zecpay/core';
import type { Address, Hex } from 'viem';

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
export const UNCLEAR_WAIT_MS = 15 * 60 * 1000;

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

/** Only a user rejection with provider code 4001 releases the send lock (the adapter also maps 5000 to a rejection). */
export const releasesSendLock = (e: unknown, isUserRejection: boolean): boolean => isUserRejection && providerCode(e) === 4001;

/** The transaction id of a wallet answer: a string, or an object with a string txid. */
export function txidFromAnswer(v: unknown): string | null {
  const s = typeof v === 'string' ? v : (v as { txid?: unknown } | null | undefined)?.txid;
  if (typeof s !== 'string') return null;
  const t = s.toLowerCase();
  return /^[0-9a-f]{64}$/.test(t) ? t : null;
}

/** Code of the error below. After it the wallet may have sent the transaction; after any other code of a send it said no or was not asked. */
export const NOT_A_HASH = 'NOT_A_TRANSACTION_HASH';
/**
 * The transaction hash in the answer of the EVM wallet (X3): `0x` and 64 hexadecimal digits, and nothing else. In lower
 * case, as the stored note and the local endpoint read it. Any other answer ends in an error of the page, and no part
 * of it goes further than that text.
 */
export function evmHashFromAnswer(v: unknown): Hex {
  if (typeof v === 'string' && /^0x[0-9a-fA-F]{64}$/.test(v)) return v.toLowerCase() as Hex;
  // The code is what the evidence file keeps of it (errorKind): nothing the wallet chose.
  throw Object.assign(new PageError(`the wallet answered with something that is not a transaction hash (${remoteText(v)}). It may have sent the transaction: look at its history before another try`), { code: NOT_A_HASH });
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
