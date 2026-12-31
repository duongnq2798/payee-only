// Pure rules shared by the sessions. Taken over from the gate page (apps/gate/src/guards.ts), where they were reviewed
// against the public source of Noir Wallet 2.3.0 (github.com/NoirWallet/noir-wallet, tag v2.3.0).
// No clock, no storage, no network in this file.
import {
  ASSET_ID_ZEC,
  QuoteValidationError,
  RouteError,
  SourceError,
  TermsError,
  TruncatedTx,
  UnsupportedTxVersion,
  isMainnetTransparentAddress,
  remoteText,
  routeAssetIdOf,
  type QuoteRequest,
  type Terms,
} from '@zecpay/core';
import { BaseError, type Address, type Hex } from 'viem';
import { LIMITS } from './config.js';
import type { OtherView } from './types.js';

/** An error whose words the app wrote itself. A remote part of its message went through `remoteText` where it was written. */
export class AppError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AppError';
  }
}

/** Error classes of the library: their messages are its own words, with every remote value already cut and written out. */
const LIBRARY_ERRORS = [RouteError, QuoteValidationError, TermsError, SourceError, UnsupportedTxVersion, TruncatedTx];

/**
 * The text of an error for a person. An error of the app or of the library is shown whole. Every other error (of a
 * wallet, a node, a transport, the browser) is a remote value: its first line goes through `remoteText`. Never throws.
 */
export function errorText(e: unknown): string {
  try {
    if (e instanceof AppError || LIBRARY_ERRORS.some((c) => e instanceof c)) return (e as Error).message;
    const m: unknown = typeof e === 'object' && e !== null ? (e as { message?: unknown }).message : e;
    return remoteText(typeof m === 'string' ? (m.split('\n')[0] ?? m) : (m ?? e));
  } catch {
    return 'an error whose text cannot be read';
  }
}

/** Where a shielded address or a viewing key begins. What follows may be the rest of it, in pieces. */
const SECRET_BEGINS = /(?:^|[^a-z0-9])(?:u1|zs1|uview|uivk|zxview|secret-)/i;

/**
 * The words of a wallet's error, for a text (P1). Only plain words pass: an address, a key, an amount and a balance hold
 * a digit or are longer than a word. The text ends where a shielded address begins, also when it is written in groups.
 */
export function walletWords(e: unknown): string {
  // `errorText` says how much it cut off: those are not words of the wallet.
  const all = errorText(e).replace(/… \(\d+ characters\)$/, ' …').split(/\s+/);
  const end = all.findIndex((w) => SECRET_BEGINS.test(w));
  const words = (end < 0 ? all : [...all.slice(0, end), '…'])
    .map((w) => (/^["'(]?[A-Za-z][A-Za-z'’]{0,19}["')]?[.,:;?)]?$/.test(w) ? w : '…'))
    .filter((w, i, shown) => w !== '…' || shown[i - 1] !== '…')
    .join(' ')
    .replace(/[\s.,:;]+$/, '');
  return /[A-Za-z]/.test(words) ? words : 'no reason that can be shown';
}

// ---- Amounts ----

/** A plain decimal ZEC string with at most 8 places to zatoshi; null for anything else. */
export function zatoshiFromString(s: unknown): bigint | null {
  if (typeof s !== 'string') return null;
  const m = /^(\d{1,9})(?:\.(\d{1,8}))?$/.exec(s);
  if (!m) return null;
  return BigInt(m[1] as string) * 100_000_000n + BigInt((m[2] ?? '').padEnd(8, '0'));
}

/**
 * The wallet's answer for its maximum against an amount. Its shape and unit are not fixed by the adapter, so anything
 * that is not a plain decimal ZEC string is "unread", and so is a whole number of 100000 or more (it could be zatoshi).
 * The value itself is never returned.
 */
export function readMaximum(answer: unknown, zat: bigint): 'enough' | 'too-little' | 'unread' {
  const a = (typeof answer === 'object' && answer !== null ? answer : {}) as { maxAmount?: unknown };
  const max = zatoshiFromString(a.maxAmount);
  if (max === null || /^\d{6,}$/.test(a.maxAmount as string)) return 'unread';
  return max >= zat ? 'enough' : 'too-little';
}

/** Noir Wallet shields no less than this (SHIELDING_THRESHOLD_ZATOSHIS in its source, 2.3.0 and 2.3.1). */
const NOIR_LEAST_TO_SHIELD = 100_000n;
/** Its Standard fee for a payment or for shielding, 0.00018 ZEC, rounded up. */
const NOIR_FEE = 20_000n;
/** `available` is what the wallet can spend less these 0.00046 ZEC, although its maximum for a payment is less one fee only. */
const NOIR_KEEPS = 46_000n;

/**
 * The wallet's balance answer against an amount: the part ready to spend from shielded funds. A hint only.
 * `after-shielding`: too little is shielded for a payment, and with the transparent part it is enough by the wallet's own
 * count. When what is shielded would do, but is not ready or not counted as available, only the wallet's maximum can tell:
 * `unknown`.
 */
export function readBalance(answer: unknown, zat: bigint): 'yes' | 'no' | 'after-shielding' | 'unknown' {
  const a = (typeof answer === 'object' && answer !== null ? answer : {}) as { available?: unknown; spendable?: unknown; shielded?: unknown; transparent?: unknown };
  const have = zatoshiFromString(a.available ?? a.spendable ?? a.shielded);
  if (have === null) return 'unknown';
  if (have >= zat) return 'yes';
  const spendable = zatoshiFromString(a.spendable) ?? have;
  // `shielded` is all of it, also what still waits for its confirmations. More shielding would not make that any faster.
  if (spendable >= zat + NOIR_FEE || (zatoshiFromString(a.shielded) ?? 0n) >= zat + NOIR_FEE) return 'unknown';
  const open = zatoshiFromString(a.transparent) ?? 0n;
  return open >= NOIR_LEAST_TO_SHIELD && spendable + open >= zat + NOIR_FEE + NOIR_KEEPS ? 'after-shielding' : 'no';
}

/** Whether the wallet names transparent funds. Then its transparent address has a public history. */
export function hasTransparentFunds(answer: unknown): boolean {
  const a = (typeof answer === 'object' && answer !== null ? answer : {}) as { transparent?: unknown };
  return (zatoshiFromString(a.transparent) ?? 0n) > 0n;
}

// ---- Time ----

/** Whether a moment lies at most this long ago. One in the future does not: the clock of the computer was set back since. */
export const isRecent = (at: number, now: number, ms: number): boolean => at <= now && now - at <= ms;

/** Milliseconds left before the earlier of the request deadline and the quote's own deadline; 0 when one is unreadable. */
export function sendTimeLeft(requestDeadline: string, quoteDeadline: string | null, now: number): number {
  const a = Date.parse(requestDeadline);
  const b = quoteDeadline === null ? a : Date.parse(quoteDeadline);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.min(a, b) - now : 0;
}

/** Whether a request with this expiry can still be paid: the expiry is the latest deadline a quote for it can carry. */
export function requestTime(expiry: bigint, now: number): 'ok' | 'short' | 'passed' {
  const left = Number(expiry) * 1000 - now;
  return left <= 0 ? 'passed' : left < LIMITS.minSendMarginMs ? 'short' : 'ok';
}

/** Local time minus the time in the route's answer; null when the answer carries no readable time. */
export function clockSkewMs(timestamp: unknown, now: number): number | null {
  const t = typeof timestamp === 'string' ? Date.parse(timestamp) : Number.NaN;
  return Number.isFinite(t) ? now - t : null;
}

// ---- Noir Wallet: what an answer means ----

/** The numeric code the wallet provider itself gave, at the error or at its cause; null when there is none. */
export function providerCode(e: unknown): number | null {
  const x = e as { providerCode?: unknown; cause?: { code?: unknown } } | null;
  const c = typeof x?.providerCode === 'number' ? x.providerCode : x?.cause?.code;
  return typeof c === 'number' ? c : null;
}

/**
 * Texts of Noir Wallet 2.3.0, read from its public source, compared character by character. A changed text in a later
 * version is not recognised, and then the send lock stays.
 */
export const NOIR_DECLINED = 'User rejected the transaction';
/** The same for the two questions that send nothing to anybody else. Only words depend on them. */
export const NOIR_SIGN_DECLINED = 'User rejected the signature request';
export const NOIR_SHIELD_DECLINED = 'User rejected the shield request';
export const NOIR_TIMED_OUT = 'Noir Wallet request timed out.';
export const NOIR_STATUS_UNKNOWN = 'Transaction status is not available yet. Check Activity before trying again.';
/**
 * With these the wallet ends a payment that it did not send. The first two it raises before it hands anything to the
 * network; the third when a node refuses the finished payment because its time is over.
 */
export const NOIR_NOT_SYNCED = 'Wait for Zcash sync to finish and try again.';
export const NOIR_FEE_CHANGED = 'Network fee expired or changed. Review the updated fee before confirming.';
export const NOIR_EXPIRED = 'Your transaction expired before it was mined.';

/**
 * Whether this version of Noir Wallet can confirm a payment that a page asks for only in a window of its own. Read from the
 * source of 2.3.0: in its side panel, which is on by default, the wallet refuses its own question for the fee, and the
 * payer gets a Retry button that never ends. The correction came after that release.
 */
export const paysInOwnWindowOnly = (version: unknown): boolean => version === '2.3.0';

/**
 * How long after the wallet was asked its payment can still be mined, with a margin. Read from the source of 2.3.0. The
 * source of 2.3.1 states the same rule, but its WASM module, which applies it, was replaced: the longer time holds until
 * the expiry of a real transaction of 2.3.1 has been read. It holds for every other version too.
 */
export const canBeMinedFor = (version: unknown): number => (version === '2.3.0' ? LIMITS.unclearWaitMs : LIMITS.unclearWaitOtherMs);

const messageOf = (e: unknown): string | null => (e instanceof Error && typeof e.message === 'string' ? e.message : null);

/**
 * THE ONE RULE that releases the send lock of a payment without a wait: the wallet itself says that it was declined.
 * True for provider code -32603 together with exactly NOIR_DECLINED (Noir Wallet throws that text before anything is
 * built or recorded, on a decline and when its approval window closes), and for a user rejection with provider code
 * 4001. The adapter also maps 5000 to a rejection: that one is not. Everything else keeps the lock.
 * `isUserRejection`: the error is the adapter's UserRejectedError (its name, so that this file needs no import of it).
 */
export function releasesSendLock(e: unknown): boolean {
  const code = providerCode(e);
  const isUserRejection = (e as { name?: unknown } | null)?.name === 'UserRejectedError';
  return (isUserRejection && code === 4001) || (code === -32603 && messageOf(e) === NOIR_DECLINED);
}

/**
 * The wallet says that it did not send this payment. That does not release the lock: after a crash the wallet hands a
 * payment to the network a second time by itself, and these words can then be about the second time only. So the payer
 * looks into the wallet all the same, but need not wait as long.
 */
export function saysNotSent(e: unknown): boolean {
  const text = messageOf(e);
  return providerCode(e) === -32603 && (text === NOIR_NOT_SYNCED || text === NOIR_FEE_CHANGED || text === NOIR_EXPIRED);
}

/**
 * What an error after the wallet was asked to pay says, when it leaves the outcome open. It does not hand on the text of
 * the error: that text can hold a shielded address or a balance (P1).
 */
export function openOutcome(e: unknown): { kind: 'no-answer' | 'status-unknown' | 'error'; txid: string | null } {
  const text = messageOf(e);
  // The error of a partly submitted transfer ends with the ids that went out, behind the place where a remote text is cut.
  const txid = /\b[0-9a-f]{64}\b/i.exec(text ?? '')?.[0].toLowerCase() ?? null;
  if (providerCode(e) === 4900 || text === NOIR_TIMED_OUT) return { kind: 'no-answer', txid };
  if (text === NOIR_STATUS_UNKNOWN) return { kind: 'status-unknown', txid };
  return { kind: 'error', txid };
}

/** A Zcash transaction id from a wallet answer or a typed text: a string, or an object with a string `txid`. */
export function txidFrom(v: unknown): string | null {
  const s = typeof v === 'string' ? v : (v as { txid?: unknown } | null | undefined)?.txid;
  if (typeof s !== 'string') return null;
  const t = s.trim().toLowerCase().replace(/^0x/, '');
  return /^[0-9a-f]{64}$/.test(t) ? t : null;
}

/** Both addresses of the account are mainnet addresses and the adapter says mainnet. The adapter checks none of it. */
export function mainnetAccount(a: { chainId: unknown; transparent: unknown; shielded: unknown }): { transparent: string } | null {
  if (a.chainId !== 'zcash:mainnet') return null;
  if (typeof a.transparent !== 'string' || !isMainnetTransparentAddress(a.transparent)) return null;
  if (typeof a.shielded !== 'string' || !/^(u1|zs1)[0-9a-z]+$/.test(a.shielded)) return null;
  return { transparent: a.transparent };
}

// ---- Quotes ----

/** What must still be true of a real quote at the moment of sending. Null when all of it is. */
export function realQuoteProblem(q: { req: QuoteRequest; depositAddress: string | null }, x: { invoiceAddress: Address; terms: Terms }): string | null {
  if (!q.depositAddress || !isMainnetTransparentAddress(q.depositAddress)) return 'the deposit address of the quote is not a mainnet t1/t3 address';
  const r = q.req;
  if (r.dry !== false) return 'the quote is not a real one';
  if (r.recipient !== x.invoiceAddress) return 'the quote pays another recipient than the invoice address';
  if (r.amount !== x.terms.amount.toString()) return 'the quote is for another amount than the terms';
  if (r.swapType !== 'EXACT_OUTPUT' || r.originAsset !== ASSET_ID_ZEC || r.destinationAsset !== routeAssetIdOf(x.terms.token)) return 'the quote is for other assets or another swap type';
  if (!(Date.parse(r.deadline) <= Number(x.terms.expiry) * 1000)) return 'the quote deadline is after the invoice expiry';
  return null;
}

// ---- The EVM wallet that settles ----

/** What the EVM wallet itself threw: the first error in the chain that viem did not make (else the error as it is). */
export function evmWalletError(e: unknown): unknown {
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

/** Why settling with an EVM wallet did not work: the words of this app, or what may be shown of the wallet's (P1). */
export function evmWalletReason(e: unknown): string {
  const x = evmWalletError(e);
  return x instanceof AppError ? x.message : walletWords(x);
}

/** The transaction hash in the answer of an EVM wallet: `0x` and 64 hexadecimal digits, and nothing else, in lower case. */
export function evmHashFromAnswer(v: unknown): Hex {
  if (typeof v === 'string' && /^0x[0-9a-fA-F]{64}$/.test(v)) return v.toLowerCase() as Hex;
  throw new AppError('the wallet answered with something that is not a transaction hash');
}

export interface ReceiptLike {
  status: string;
  transactionHash: Hex;
  blockNumber: bigint;
  logs: unknown[];
}
export class TxFailed extends AppError {
  constructor(
    message: string,
    /** True when it is certain that the transaction sent did not do its work. */
    readonly over: boolean,
  ) {
    super(message);
    this.name = 'TxFailed';
  }
}
/**
 * Waits for a sent transaction. A replacement that only changes the price is followed; a cancelled or replaced one is an
 * error; a timeout says that the transaction was sent. The receipt returned carries the hash that was mined.
 */
export async function confirmTx(wait: (a: { hash: Hex; onReplaced: (r: { reason: string }) => void }) => Promise<ReceiptLike>, hash: Hex): Promise<ReceiptLike> {
  const seen: string[] = [];
  let rc: ReceiptLike;
  try {
    rc = await wait({ hash, onReplaced: (r) => seen.push(r.reason) });
  } catch (e) {
    throw new TxFailed(`sent, not yet confirmed: ${hash} (${errorText(e)})`, false);
  }
  const bad = seen.find((s) => s !== 'repriced');
  if (bad) throw new TxFailed(`the transaction ${hash} was ${bad} in the wallet (mined instead: ${remoteText(rc.transactionHash)})`, true);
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

/** Switches the wallet to BNB Chain; when the wallet does not know it, adds it and tries the switch once more. */
export async function ensureChain(ops: { switchChain(): Promise<unknown>; addChain(): Promise<unknown> }): Promise<void> {
  const manual = 'Add BNB Smart Chain in your wallet by hand (chain id 56, currency BNB, RPC https://bsc-dataseed.bnbchain.org, explorer https://bscscan.com), select it, then try again.';
  try {
    await ops.switchChain();
  } catch (first) {
    if (!isUnknownChain(first)) throw new AppError(`the wallet did not switch to BNB Chain: ${evmWalletReason(first)}. ${manual}`);
    try {
      await ops.addChain();
      await ops.switchChain();
    } catch (second) {
      throw new AppError(`the wallet could not add BNB Chain: ${evmWalletReason(second)}. ${manual}`);
    }
  }
}

/** The payer said that another wallet has paid, whether this browser could store it or not. */
export const hasSaid = (o: OtherView): boolean => o.at === 'said' || (o.at === 'open' && o.unsaved);
