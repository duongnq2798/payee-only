// The cross-chain route (NEAR Intents 1Click API): client, quote request builder, response validation. Browser-safe.
// Compliance (SPEC section 8): public swaps only, refundTo is the payer's own transparent address, no appFees, no proxy.
import { isAddress, zeroAddress, type Address } from 'viem';
import {
  ASSET_ID_ZEC,
  MAX_ZATOSHI,
  MIN_NOW_MS,
  QUOTE_MAX_DEADLINE_SECONDS,
  QUOTE_MAX_PERCENT_OF_INDICATIVE,
  QUOTE_SLIPPAGE_BPS,
  ROUTE_BASE_URL,
  ROUTE_STATES,
  ZEC_DECIMALS,
  routeAssetIdOf,
} from './constants.js';
import { RouteError, TermsError, errorText, own, remoteText } from './errors.js';
import { invoiceAddress as deriveInvoiceAddress } from './invoice.js';
import { validateTerms, type Terms, type TermsOptions } from './terms.js';
import { isMainnetTransparentAddress } from './zcash/address.js';
import { formatZatoshi } from './zatoshi.js';

export { RouteError } from './errors.js';
export { formatZatoshi } from './zatoshi.js';

export type RouteState = (typeof ROUTE_STATES)[number];

export interface QuoteRequest {
  dry: boolean;
  swapType: 'EXACT_OUTPUT';
  slippageTolerance: typeof QUOTE_SLIPPAGE_BPS;
  originAsset: typeof ASSET_ID_ZEC;
  depositType: 'ORIGIN_CHAIN';
  destinationAsset: string;
  amount: string;
  refundTo: string;
  refundType: 'ORIGIN_CHAIN';
  recipient: string;
  recipientType: 'DESTINATION_CHAIN';
  deadline: string;
  depositMode: 'SIMPLE';
}

export interface QuoteResponse {
  quote: {
    amountIn: string;
    amountInFormatted: string;
    amountOut: string;
    minAmountIn?: string;
    minAmountOut?: string;
    depositAddress?: string;
    depositMemo?: string | null;
    deadline?: string;
    timeEstimate?: number;
    [k: string]: unknown;
  };
  quoteRequest: Record<string, unknown> & {
    dry?: boolean;
    slippageTolerance?: number;
    swapType?: string;
    originAsset?: string;
    depositType?: string;
    destinationAsset?: string;
    amount?: string;
    refundTo?: string;
    refundType?: string;
    recipient?: string;
    recipientType?: string;
    deadline?: string;
    depositMode?: string;
    confidentiality?: string;
    appFees?: unknown[] | null;
    /** Other routing. Must be absent or null in the echo (SPEC section 6 step 5). */
    virtualChainRecipient?: unknown;
    virtualChainRefundRecipient?: unknown;
    customRecipientMsg?: unknown;
  };
  signature?: string;
  timestamp?: string;
  correlationId?: string;
}

export interface TxDetails {
  hash: string;
  explorerUrl?: string;
}

export interface StatusResponse {
  status: RouteState;
  updatedAt?: string;
  correlationId?: string;
  swapDetails: {
    /**
     * The two hash lists, EXACTLY as the route sent them: absent, null, a list of `TxDetails`, or anything else. Nothing
     * is filtered and nothing is defaulted, so the type is `unknown`. Read them with `readRouteHashes`, never directly.
     */
    originChainTxHashes?: unknown;
    destinationChainTxHashes?: unknown;
    depositedAmount?: string | null;
    amountIn?: string | null;
    amountOut?: string | null;
    refundedAmount?: string | null;
    refundReason?: string | null;
    [k: string]: unknown;
  };
  quoteResponse?: QuoteResponse;
}

export interface RouteToken {
  assetId: string;
  decimals: number;
  blockchain: string;
  symbol: string;
  price?: number;
  contractAddress?: string;
  [k: string]: unknown;
}

export interface RouteClientOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
}

export class RouteClient {
  private readonly base: string;
  private readonly f: typeof fetch;
  constructor(opts: RouteClientOptions = {}) {
    this.base = (opts.baseUrl ?? ROUTE_BASE_URL).replace(/\/+$/, '');
    this.f = opts.fetch ?? ((...a) => globalThis.fetch(...a));
  }

  private async call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await this.f(`${this.base}${path}`, {
        method,
        headers: body === undefined ? { accept: 'application/json' } : { accept: 'application/json', 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (e) {
      throw own(new RouteError('NETWORK', errorText(e)));
    }
    const text = await res.text();
    let json: unknown = undefined;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      /* handled below */
    }
    if (!res.ok) {
      // The text of the route's own error is a remote value (SPEC section 7): cut and written out by remoteText.
      const msg = remoteText(typeof json === 'object' && json !== null && 'message' in json ? (json as { message: unknown }).message : text);
      throw own(new RouteError('HTTP', msg, res.status));
    }
    if (json === undefined) throw own(new RouteError('BAD_RESPONSE', 'response is not JSON', res.status));
    return json;
  }

  async tokens(): Promise<RouteToken[]> {
    const j = await this.call('GET', '/v0/tokens');
    if (!Array.isArray(j)) throw own(new RouteError('BAD_RESPONSE', 'tokens response is not an array'));
    return j as RouteToken[];
  }

  /** Returns the raw response. Always run validateQuoteResponse before showing a wallet prompt. */
  async quote(req: QuoteRequest): Promise<QuoteResponse> {
    const j = await this.call('POST', '/v0/quote', req);
    if (typeof j !== 'object' || j === null || typeof (j as QuoteResponse).quote !== 'object') {
      throw own(new RouteError('BAD_RESPONSE', 'quote response has no quote'));
    }
    return j as QuoteResponse;
  }

  async status(depositAddress: string): Promise<StatusResponse> {
    const j = await this.call('GET', `/v0/status?depositAddress=${encodeURIComponent(depositAddress)}`);
    return parseStatusResponse(j);
  }

  async submitDeposit(args: { txHash: string; depositAddress: string }): Promise<StatusResponse> {
    const j = await this.call('POST', '/v0/deposit/submit', { txHash: args.txHash, depositAddress: args.depositAddress });
    return parseStatusResponse(j);
  }
}

/**
 * Shape check of a status response; throws RouteError BAD_RESPONSE when it is not an object, names no known state, or
 * carries a `swapDetails` that is present, not null and not an object (a text, a number, a truth value, a list): that
 * is a problem of the record, not "nothing reported yet" (SPEC section 7, row route). An absent or null `swapDetails`
 * is "nothing reported yet" and becomes an empty object.
 * The two hash lists (swapDetails.originChainTxHashes, swapDetails.destinationChainTxHashes) are kept exactly as the
 * route sent them: no entry is dropped, a value that is not a list stays what it is, an absent list stays absent.
 * `readRouteHashes` turns such a value into hashes and problems.
 */
export function parseStatusResponse(j: unknown): StatusResponse {
  if (typeof j !== 'object' || j === null) throw own(new RouteError('BAD_RESPONSE', 'status response is not an object'));
  const o = j as Record<string, unknown>;
  if (typeof o.status !== 'string' || !(ROUTE_STATES as readonly string[]).includes(o.status)) {
    throw own(new RouteError('BAD_RESPONSE', `unknown route state ${typeof o.status === 'string' ? `"${remoteText(o.status)}"` : remoteText(o.status)}`));
  }
  const raw: unknown = o.swapDetails;
  if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
    // Named by kind only: the value is chosen by the route.
    throw own(new RouteError('BAD_RESPONSE', `swapDetails of the status record is ${kindOfValue(raw)}, not an object: the record cannot be read`));
  }
  const sd = (raw ?? {}) as Record<string, unknown>;
  return { ...(o as object), status: o.status as RouteState, swapDetails: { ...sd } } as StatusResponse;
}

/** NOT PART OF THE PACKAGE ENTRY. */
export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** What the caller knows about a payment to a deposit address. `refundTo` is compared only when it is known. */
export interface RouteAttempt {
  depositAddress: string;
  /** The invoice address. */
  recipient: string;
  /** The amount of the terms. */
  amount: bigint;
  refundTo?: string | null;
}

/**
 * Whether a status record is about this payment. fits: deposit address, recipient (without case), amount and refund address
 * are those of the attempt. differs: one of them is not, or is left out, or the quote is a dry one, whose deposit address no
 * signature covers. silent: the record carries no quote to compare with; nothing in it is known to belong to this payment.
 */
export function compareRouteRecord(record: StatusResponse, attempt: RouteAttempt): 'fits' | 'differs' | 'silent' {
  const quote: unknown = record.quoteResponse?.quote;
  const q: unknown = record.quoteResponse?.quoteRequest;
  if (!isRecord(quote) || !isRecord(q)) return 'silent';
  const fits =
    q.dry !== true &&
    quote.depositAddress === attempt.depositAddress &&
    typeof q.recipient === 'string' &&
    q.recipient.toLowerCase() === attempt.recipient.toLowerCase() &&
    q.amount === attempt.amount.toString() &&
    (attempt.refundTo === undefined || attempt.refundTo === null || q.refundTo === attempt.refundTo);
  return fits ? 'fits' : 'differs';
}

/** Which of the two hash lists of a status record a value is. */
export type RouteHashListName = 'origin' | 'destination';

export interface RouteHashes {
  /**
   * The hashes of the entries that can be read, in list order: each is the entry's `hash` text after trimming, and is
   * 64 hexadecimal digits with or without `0x` (in the route's own spelling of upper and lower case). Nothing else
   * ever appears here, so a caller may print these texts.
   */
  hashes: string[];
  /** For each of `hashes`, the position of its entry in the list, counting from 1. */
  positions: number[];
  /**
   * What could not be read, one text per problem. Each names the list, the position (counting from 1) and the KIND of
   * value found there ("a number", "null", "a list", "an object without a text hash", "a text of N characters that is
   * not a transaction hash"). It never contains the value: that text is chosen by the route.
   */
  problems: string[];
}

/** A transaction hash as a route record may spell it, after trimming: 64 hexadecimal digits, with or without 0x. */
const ROUTE_TX_HASH_RE = /^(?:0x)?[0-9a-f]{64}$/i;

/** The kind of a value, in words that say nothing about the value itself (a text is described by its length). */
function kindOfValue(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'nothing';
  if (typeof v === 'string') return `a text of ${v.length} characters`;
  if (typeof v === 'number') return 'a number';
  if (typeof v === 'boolean') return 'a truth value';
  if (Array.isArray(v)) return 'a list';
  if (typeof v === 'object') return 'an object';
  return `a value of type ${typeof v}`;
}

/**
 * The ONE reader of a hash list of a route status record (`swapDetails.originChainTxHashes` or
 * `swapDetails.destinationChainTxHashes`, as parseStatusResponse hands them out). SPEC section 7, row route:
 * - absent or null: the route has not reported the list yet. No hashes, no problem;
 * - a value that is not a list: one problem ("the list itself: ...");
 * - an entry can be read only when it is an object whose `hash`, after trimming, is a text of 64 hexadecimal digits,
 *   with or without `0x`. Every other entry is one problem ("entry N: ..."): an entry that is no object with a text
 *   `hash`, and an entry whose `hash` is a text that is not a transaction hash ("entry N: a text of M characters that
 *   is not a transaction hash ...", M being the length of the text as sent).
 * Nothing is dropped without a word and no value is shown: a caller that finds `problems` must not state anything from
 * the list. Every entry of a list is accounted for: `hashes.length + problems.length` is the length of the list.
 */
export function readRouteHashes(value: unknown, list: RouteHashListName): RouteHashes {
  const name = `${list === 'origin' ? 'origin' : 'destination'} hash list`;
  const out: RouteHashes = { hashes: [], positions: [], problems: [] };
  if (value === undefined || value === null) return out;
  if (!Array.isArray(value)) {
    out.problems.push(`the list itself: ${kindOfValue(value)} in place of the ${name}`);
    return out;
  }
  for (let i = 0; i < value.length; i++) {
    const x: unknown = value[i];
    const isObject = typeof x === 'object' && x !== null && !Array.isArray(x);
    const hash: unknown = isObject ? (x as { hash?: unknown }).hash : undefined;
    if (typeof hash === 'string') {
      const trimmed = hash.trim();
      if (ROUTE_TX_HASH_RE.test(trimmed)) {
        out.hashes.push(trimmed);
        out.positions.push(i + 1);
      } else out.problems.push(`entry ${i + 1}: a text of ${hash.length} characters that is not a transaction hash in the ${name}`);
    } else out.problems.push(`entry ${i + 1}: ${isObject ? 'an object without a text hash' : kindOfValue(x)} in the ${name}`);
  }
  return out;
}

export interface QuoteProblem {
  code:
    | 'MALFORMED'
    | 'TERMS'
    | 'EXPIRED'
    | 'RECIPIENT'
    | 'DESTINATION_ASSET'
    | 'AMOUNT'
    | 'AMOUNT_OUT_TOO_LOW'
    | 'ORIGIN_ASSET'
    | 'SWAP_TYPE'
    | 'RECIPIENT_TYPE'
    | 'REFUND_TO'
    | 'REFUND_TYPE'
    | 'DEPOSIT_TYPE'
    | 'DEPOSIT_MODE'
    | 'DEADLINE'
    | 'DRY'
    | 'SLIPPAGE'
    | 'CONFIDENTIALITY'
    | 'APP_FEES'
    | 'VIRTUAL_CHAIN_RECIPIENT'
    | 'VIRTUAL_CHAIN_REFUND_RECIPIENT'
    | 'CUSTOM_RECIPIENT_MSG'
    | 'DEPOSIT_ADDRESS'
    | 'DRY_DEPOSIT_ADDRESS'
    | 'DEPOSIT_MEMO'
    | 'AMOUNT_IN'
    | 'AMOUNT_IN_TOO_HIGH'
    | 'INDICATIVE_MISSING'
    | 'QUOTE_DEADLINE'
    | 'TIMESTAMP';
  expected: string;
  actual: string;
}

export class QuoteValidationError extends Error {
  readonly problems: QuoteProblem[];
  constructor(problems: QuoteProblem[]) {
    super(`quote rejected: ${problems.map((p) => `${p.code} (expected ${p.expected}, got ${p.actual})`).join('; ')}`);
    this.name = 'QuoteValidationError';
    this.problems = problems;
  }
}

export interface ValidatedQuote {
  /** Always null for an indicative (dry) quote: an answer to a dry request that carries one is refused. */
  depositAddress: string | null;
  amountInZat: bigint;
  /** The amount to pass to the wallet, in ZEC: formatted here from amountInZat, not the route's string. */
  amountInFormatted: string;
  /** The quote's own deadline (ISO time), null when the response carries none (indicative quotes). */
  quoteDeadline: string | null;
}

/**
 * The current time in milliseconds, from a Date or a number. Throws RouteError BAD_INPUT for anything that is not a
 * finite time, and for a number below 10^12: that is a time in seconds, which would put every deadline in the future.
 */
export function nowMsOf(now: unknown): number {
  const ms = typeof now === 'number' ? now : now instanceof Date ? now.getTime() : NaN;
  if (!Number.isFinite(ms)) throw new RouteError('BAD_INPUT', 'now must be a Date or a time in milliseconds');
  if (ms < MIN_NOW_MS) throw new RouteError('BAD_INPUT', `now must be in milliseconds (${ms} is below ${MIN_NOW_MS}: a time in seconds?)`);
  return ms - (ms % 1); // whole milliseconds
}

const ISO_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:Z|([+-])(\d{2}):(\d{2}))$/;

/**
 * Strict ISO 8601 date and time with a zone, `YYYY-MM-DDTHH:MM:SS[.fff](Z|+hh:mm)` (SPEC section 6), as milliseconds
 * since the epoch; null for anything else ("2027", "December 25, 2026", a date without a time, a time without a zone,
 * a day that does not exist). Date.parse alone accepts all of those forms.
 */
export function parseIsoTime(s: unknown): number | null {
  if (typeof s !== 'string') return null;
  const m = ISO_TIME_RE.exec(s);
  if (!m) return null;
  const int = (digits: string | undefined): number => (digits === undefined ? 0 : parseInt(digits, 10));
  const [year, month, day, hour, minute, second] = [m[1], m[2], m[3], m[4], m[5], m[6]].map(int) as [number, number, number, number, number, number];
  const offsetHours = int(m[9]);
  const offsetMinutes = int(m[10]);
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59 || offsetHours > 23 || offsetMinutes > 59) return null;
  const millis = m[7] === undefined ? 0 : int(m[7].padEnd(3, '0').slice(0, 3));
  const utc = Date.UTC(year, month - 1, day, hour, minute, second, millis);
  const d = new Date(utc);
  // Date.UTC rolls 31 February over into March: a day that does not exist is not a time.
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  const sign = m[8] === '-' ? -1 : 1;
  return utc - sign * (offsetHours * 60 + offsetMinutes) * 60_000;
}

/**
 * NOT PART OF THE PACKAGE ENTRY (src/index.ts does not export it, and the package's export map exposes only "." and
 * "./node"). The context of checkQuoteAgainstAddress: the rules of SPEC section 6 step 5 against a GIVEN invoice
 * address. It exists for the tests only: they run one rule at a time against a chosen invoice address (the synthetic
 * quote of test/fixtures/route-quote-synthetic.json is accepted by the public validator as it is). Application code
 * calls validateQuoteResponse, which derives the address itself.
 */
export interface QuoteRulesContext {
  terms: Terms;
  /** The invoice address the recipient must equal. Null when the terms are too malformed to derive one. */
  invoiceAddress: Address | null;
  /** The current time, as a Date or in milliseconds. */
  now: Date | number;
  /** amountIn of the indicative quote shown to the payer. Required unless request.dry is true. */
  indicativeAmountIn?: bigint;
  allowedTokens?: TermsOptions['allowedTokens'];
  factory?: Address;
  vaultImplementation?: Address;
}

const isUint = (s: unknown): s is string => typeof s === 'string' && /^[0-9]+$/.test(s);
/** SPEC section 6 step 5: the echoed request names no other routing. One problem code per key. */
const OTHER_ROUTING_KEYS = [
  ['virtualChainRecipient', 'VIRTUAL_CHAIN_RECIPIENT'],
  ['virtualChainRefundRecipient', 'VIRTUAL_CHAIN_REFUND_RECIPIENT'],
  ['customRecipientMsg', 'CUSTOM_RECIPIENT_MSG'],
] as const;
const ZEC_FORMAT_RE = /^(0|[1-9][0-9]*)(\.[0-9]{1,8})?$/;

/** Exact zatoshi value of a decimal ZEC string that matches ZEC_FORMAT_RE. No rounding. */
function zecStringToZatoshi(s: string): bigint {
  const [whole, frac = ''] = s.split('.');
  return BigInt(whole as string) * 100_000_000n + BigInt(frac.padEnd(ZEC_DECIMALS, '0') || '0');
}

/**
 * NOT PART OF THE PACKAGE ENTRY (see QuoteRulesContext). Every rule of SPEC section 6 step 5 against
 * `ctx.invoiceAddress`. Throws QuoteValidationError listing all problems.
 */
export function checkQuoteAgainstAddress(request: QuoteRequest, response: unknown, ctx: QuoteRulesContext): ValidatedQuote {
  const problems: QuoteProblem[] = [];
  // `actual` is a value of the route's answer (or of the request the caller holds): it goes through remoteText, the one
  // function for remote values in a text (SPEC section 7). `addOwn` is for a text this library wrote itself.
  const add = (code: QuoteProblem['code'], expected: string, actual: unknown): void => {
    problems.push({ code, expected, actual: remoteText(actual) });
  };
  const addOwn = (code: QuoteProblem['code'], expected: string, actual: string): void => {
    problems.push({ code, expected, actual });
  };
  const r = response as Partial<QuoteResponse> | null;
  if (typeof r !== 'object' || r === null || typeof r.quote !== 'object' || r.quote === null || typeof r.quoteRequest !== 'object' || r.quoteRequest === null) {
    throw new QuoteValidationError([{ code: 'MALFORMED', expected: 'quote and quoteRequest objects', actual: typeof response }]);
  }
  if (typeof request !== 'object' || request === null) throw new RouteError('BAD_INPUT', 'the request that was sent is required');
  const { quote, quoteRequest: q } = r;
  const { terms, invoiceAddress } = ctx;
  const nowMs = nowMsOf(ctx.now);
  const iso = (ms: number): string => new Date(ms).toISOString();

  let termsOk = true;
  try {
    validateTerms(terms, { allowedTokens: ctx.allowedTokens, factory: ctx.factory, vaultImplementation: ctx.vaultImplementation });
  } catch (e) {
    if (!(e instanceof TermsError)) throw e;
    termsOk = false;
    addOwn('TERMS', 'valid terms', e.message);
  }
  const wantAsset = routeAssetIdOf(terms.token);
  const wantAmount = typeof terms.amount === 'bigint' ? terms.amount.toString() : 'a bigint amount';
  const isInvoice = (v: unknown): boolean => typeof v === 'string' && invoiceAddress !== null && v.toLowerCase() === invoiceAddress.toLowerCase();
  const wantRecipient = invoiceAddress ?? 'the invoice address of valid terms';

  // The response must echo what the terms require ...
  if (!isInvoice(q.recipient)) add('RECIPIENT', wantRecipient, q.recipient);
  if (wantAsset === undefined || q.destinationAsset !== wantAsset) add('DESTINATION_ASSET', wantAsset ?? 'a token with a route asset', q.destinationAsset);
  if (q.amount !== wantAmount) add('AMOUNT', wantAmount, q.amount);
  if (q.originAsset !== ASSET_ID_ZEC) add('ORIGIN_ASSET', ASSET_ID_ZEC, q.originAsset);
  if (q.swapType !== 'EXACT_OUTPUT') add('SWAP_TYPE', 'EXACT_OUTPUT', q.swapType);
  if (q.recipientType !== 'DESTINATION_CHAIN') add('RECIPIENT_TYPE', 'DESTINATION_CHAIN', q.recipientType);
  if (q.refundType !== 'ORIGIN_CHAIN') add('REFUND_TYPE', 'ORIGIN_CHAIN', q.refundType);
  if (q.depositType !== 'ORIGIN_CHAIN') add('DEPOSIT_TYPE', 'ORIGIN_CHAIN', q.depositType);
  if (q.depositMode !== 'SIMPLE') add('DEPOSIT_MODE', 'SIMPLE', q.depositMode);
  // ... and what was sent. The request the caller holds must itself be the request of these terms.
  if (!isInvoice(request.recipient)) add('RECIPIENT', wantRecipient, request.recipient);
  if (request.destinationAsset !== wantAsset) add('DESTINATION_ASSET', wantAsset ?? 'a token with a route asset', request.destinationAsset);
  if (request.amount !== wantAmount) add('AMOUNT', wantAmount, request.amount);
  if (request.originAsset !== ASSET_ID_ZEC) add('ORIGIN_ASSET', ASSET_ID_ZEC, request.originAsset);
  if (request.swapType !== 'EXACT_OUTPUT') add('SWAP_TYPE', 'EXACT_OUTPUT', request.swapType);
  if (request.recipientType !== 'DESTINATION_CHAIN') add('RECIPIENT_TYPE', 'DESTINATION_CHAIN', request.recipientType);
  if (request.refundType !== 'ORIGIN_CHAIN') add('REFUND_TYPE', 'ORIGIN_CHAIN', request.refundType);
  if (request.depositType !== 'ORIGIN_CHAIN') add('DEPOSIT_TYPE', 'ORIGIN_CHAIN', request.depositType);
  if (request.depositMode !== 'SIMPLE') add('DEPOSIT_MODE', 'SIMPLE', request.depositMode);
  if (!isMainnetTransparentAddress(request.refundTo) || q.refundTo !== request.refundTo) add('REFUND_TO', remoteText(request.refundTo), q.refundTo);
  if (q.deadline !== request.deadline) add('DEADLINE', remoteText(request.deadline), q.deadline);
  // The echoed dry flag and slippage tolerance equal what was sent, and what was sent is the request of SPEC section 6.
  if (typeof request.dry !== 'boolean') add('DRY', 'a request that says whether it is dry', request.dry);
  else if (q.dry !== request.dry) add('DRY', remoteText(request.dry), q.dry);
  if (request.slippageTolerance !== QUOTE_SLIPPAGE_BPS) add('SLIPPAGE', String(QUOTE_SLIPPAGE_BPS), request.slippageTolerance);
  else if (q.slippageTolerance !== request.slippageTolerance) add('SLIPPAGE', remoteText(request.slippageTolerance), q.slippageTolerance);
  if (q.confidentiality !== undefined && q.confidentiality !== 'public') add('CONFIDENTIALITY', 'public', q.confidentiality);
  if (q.appFees !== undefined && q.appFees !== null && (!Array.isArray(q.appFees) || q.appFees.length > 0)) add('APP_FEES', 'none', q.appFees);
  // No other routing: these three keys are absent or null in the echo, and in the request the caller holds.
  for (const [key, code] of OTHER_ROUTING_KEYS) {
    for (const side of [q, request] as Array<Record<string, unknown>>) {
      if (side[key] !== undefined && side[key] !== null) add(code, `no ${key} (absent or null)`, side[key]);
    }
  }

  // Times. The request belongs to the terms in time: now is before the expiry, and the request deadline lies after
  // now and not after the expiry. The quote's own deadline lies after now. Deadlines are strict ISO times with a zone.
  const expiryMs = typeof terms.expiry === 'bigint' ? terms.expiry * 1000n : null;
  if (termsOk && expiryMs !== null && BigInt(nowMs) >= expiryMs) addOwn('EXPIRED', `a time before the invoice expiry ${terms.expiry}`, iso(nowMs));
  const requestDeadlineMs = parseIsoTime(request.deadline);
  if (requestDeadlineMs === null) add('DEADLINE', 'an ISO 8601 date and time with a zone (YYYY-MM-DDTHH:MM:SS[.fff]Z)', request.deadline);
  else if (requestDeadlineMs <= nowMs) add('DEADLINE', `a deadline after ${iso(nowMs)}`, request.deadline);
  else if (termsOk && expiryMs !== null && BigInt(requestDeadlineMs) > expiryMs) add('DEADLINE', `a deadline not after the invoice expiry ${terms.expiry}`, request.deadline);
  let quoteDeadline: string | null = null;
  if (quote.deadline !== undefined && quote.deadline !== null) {
    const quoteDeadlineMs = parseIsoTime(quote.deadline);
    if (quoteDeadlineMs === null) add('QUOTE_DEADLINE', 'an ISO 8601 date and time with a zone (YYYY-MM-DDTHH:MM:SS[.fff]Z)', quote.deadline);
    else if (quoteDeadlineMs <= nowMs) add('QUOTE_DEADLINE', `a quote deadline after ${iso(nowMs)}`, quote.deadline);
    else quoteDeadline = quote.deadline as string;
  } else if (request.dry !== true) {
    add('QUOTE_DEADLINE', 'a quote deadline', undefined);
  }
  // The time of the answer is the only thing the clock of this computer can be held against, so a real quote must carry it.
  if (request.dry !== true && parseIsoTime(r.timestamp) === null) add('TIMESTAMP', 'an ISO 8601 date and time with a zone (YYYY-MM-DDTHH:MM:SS[.fff]Z)', r.timestamp);

  // What would actually arrive must cover the terms.
  const need = typeof terms.amount === 'bigint' ? terms.amount : 0n;
  if (!isUint(quote.amountOut) || BigInt(quote.amountOut) < need) add('AMOUNT_OUT_TOO_LOW', `amountOut >= ${need}`, quote.amountOut);
  if (!isUint(quote.minAmountOut) || BigInt(quote.minAmountOut) < need) add('AMOUNT_OUT_TOO_LOW', `minAmountOut >= ${need}`, quote.minAmountOut);

  // The quoted ZEC amount: a positive integer, bounded, and equal to the formatted string.
  // A real quote is never validated without the indicative amount: the bound is applied or the quote is refused.
  const indicative = ctx.indicativeAmountIn;
  if (indicative !== undefined && (typeof indicative !== 'bigint' || indicative <= 0n)) throw new RouteError('BAD_INPUT', 'indicativeAmountIn must be a positive bigint');
  if (indicative === undefined && request.dry !== true) {
    add('INDICATIVE_MISSING', 'the amountIn of the indicative quote shown to the payer (required for a real quote: the 110% bound cannot be skipped)', undefined);
  }
  let amountIn = 0n;
  if (!isUint(quote.amountIn) || quote.amountIn.length > 16 || BigInt(quote.amountIn) === 0n) {
    add('AMOUNT_IN', 'positive integer zatoshi', quote.amountIn);
  } else {
    amountIn = BigInt(quote.amountIn);
    if (amountIn > MAX_ZATOSHI) add('AMOUNT_IN_TOO_HIGH', `at most ${MAX_ZATOSHI} zatoshi (21 million ZEC)`, quote.amountIn);
    if (indicative !== undefined && amountIn * 100n > indicative * QUOTE_MAX_PERCENT_OF_INDICATIVE) {
      add('AMOUNT_IN_TOO_HIGH', `at most ${QUOTE_MAX_PERCENT_OF_INDICATIVE}% of the indicative ${indicative} zatoshi; show the payer a fresh quote`, quote.amountIn);
    }
    const f = quote.amountInFormatted;
    if (typeof f !== 'string' || !ZEC_FORMAT_RE.test(f) || f.length > 40 || zecStringToZatoshi(f) !== amountIn) {
      add('AMOUNT_IN', `amountInFormatted equal to ${amountIn} zatoshi, as a plain decimal with at most 8 decimals`, f);
    }
  }

  if (quote.depositMemo !== undefined && quote.depositMemo !== null) add('DEPOSIT_MEMO', 'no deposit memo', quote.depositMemo);
  let depositAddress: string | null = null;
  if (quote.depositAddress !== undefined && quote.depositAddress !== null) {
    if (!(typeof quote.depositAddress === 'string' && isMainnetTransparentAddress(quote.depositAddress))) add('DEPOSIT_ADDRESS', 'mainnet t1/t3 address', quote.depositAddress);
    // An answer to a dry request carries no deposit address: the 110% bound is not required of a dry request, so a
    // deposit address may only ever come out of a real quote that passed every bound.
    else if (request.dry === true) add('DRY_DEPOSIT_ADDRESS', 'no deposit address in the answer to a dry request', quote.depositAddress);
    else depositAddress = quote.depositAddress;
  } else if (request.dry !== true) {
    add('DEPOSIT_ADDRESS', 'mainnet t1/t3 address', undefined);
  }

  if (problems.length > 0) throw new QuoteValidationError(problems);
  return { depositAddress, amountInZat: amountIn, amountInFormatted: formatZatoshi(amountIn), quoteDeadline };
}

export interface BuildQuoteInput {
  terms: Terms;
  /** The pinned factory and vault implementation, from the app's deployment file. The recipient is derived from them. */
  factory: Address;
  vaultImplementation: Address;
  /** The payer's own transparent address. Never a proxy or intermediary. */
  refundTo: string;
  dry: boolean;
  /** The current time, as a Date or in milliseconds. */
  now: Date | number;
  /** Default: USDT only. */
  allowedTokens?: TermsOptions['allowedTokens'];
}

/** The pinned addresses a quote function is given must be two addresses, neither of them zero. */
function requirePinned(o: { factory: Address; vaultImplementation: Address }): void {
  const ok = (a: unknown): boolean => typeof a === 'string' && isAddress(a, { strict: false }) && a.toLowerCase() !== zeroAddress;
  if (typeof o !== 'object' || o === null || !ok(o.factory) || !ok(o.vaultImplementation)) {
    throw new RouteError('BAD_INPUT', 'factory and vaultImplementation must be the pinned addresses of the deployment file');
  }
}

/**
 * SPEC section 6 step 5, exactly. Key order is the spec's order. The recipient is the invoice address derived here from
 * the terms and the pinned factory and vault implementation; the caller cannot supply another one.
 */
export function buildQuoteRequest(input: BuildQuoteInput): QuoteRequest {
  const { terms, refundTo, dry } = input;
  requirePinned(input);
  validateTerms(terms, { allowedTokens: input.allowedTokens, factory: input.factory, vaultImplementation: input.vaultImplementation });
  const destinationAsset = routeAssetIdOf(terms.token);
  if (!destinationAsset) throw new RouteError('BAD_INPUT', 'token has no route asset');
  if (typeof dry !== 'boolean') throw new RouteError('BAD_INPUT', 'dry must be true or false');
  if (!isMainnetTransparentAddress(refundTo)) throw new RouteError('BAD_INPUT', 'refundTo must be a mainnet transparent (t1/t3) address');
  const nowMs = nowMsOf(input.now);
  const expiryMs = terms.expiry * 1000n;
  if (expiryMs <= BigInt(nowMs)) throw new RouteError('EXPIRED', 'invoice expiry has passed');
  const capMs = nowMs + QUOTE_MAX_DEADLINE_SECONDS * 1000;
  const deadlineMs = expiryMs < BigInt(capMs) ? Number(expiryMs) : capMs;
  return {
    dry,
    swapType: 'EXACT_OUTPUT',
    slippageTolerance: QUOTE_SLIPPAGE_BPS,
    originAsset: ASSET_ID_ZEC,
    depositType: 'ORIGIN_CHAIN',
    destinationAsset,
    amount: terms.amount.toString(),
    refundTo,
    refundType: 'ORIGIN_CHAIN',
    recipient: deriveInvoiceAddress(terms, { factory: input.factory, vaultImplementation: input.vaultImplementation }),
    recipientType: 'DESTINATION_CHAIN',
    deadline: new Date(deadlineMs).toISOString(),
    depositMode: 'SIMPLE',
  };
}

export interface QuoteContext {
  terms: Terms;
  /** The pinned factory and vault implementation, from the app's deployment file. The invoice address is derived from them. */
  factory: Address;
  vaultImplementation: Address;
  /** The current time, as a Date or in milliseconds (a number below 10^12 is refused). The function does not read the clock. */
  now: Date | number;
  /**
   * amountIn of the indicative quote shown to the payer. REQUIRED for a real quote (request.dry === false): without it
   * the quote is refused, because the 110% bound could not be applied. Optional for an indicative (dry) request only.
   */
  indicativeAmountIn?: bigint;
  /** Default: USDT only. */
  allowedTokens?: TermsOptions['allowedTokens'];
}

/**
 * Every check of SPEC section 6 step 5. Throws QuoteValidationError listing all problems.
 * - the terms are valid (the payee is not the pinned factory or vault implementation) and their token has a route asset;
 * - the invoice address is derived HERE from the terms and the pinned factory and vault implementation;
 * - the response echoes the request and the terms: recipient (the invoice address), recipient type, destination asset,
 *   amount, swap type, origin asset, refund address, refund type, deposit type, deposit mode, deadline, dry and
 *   slippage tolerance;
 * - public swap, no app fees, no deposit memo, no other routing (virtualChainRecipient, virtualChainRefundRecipient
 *   and customRecipientMsg absent or null); the deposit address (real quotes) is a mainnet t1/t3 address, and an
 *   answer to a dry request carries none;
 * - amountOut and minAmountOut cover the terms amount;
 * - amountIn is a positive integer, at most 21 million ZEC, and at most 110% of the indicative amount. A real quote
 *   (dry false) without the indicative amount is refused;
 * - amountInFormatted is a plain decimal with at most 8 decimals and equals amountIn exactly;
 * - times: `now` is in milliseconds; deadlines are ISO 8601 date-times with a zone; `now` is before the invoice expiry;
 *   the request deadline lies after `now` and not after the expiry; the quote's own deadline lies after `now`; a real
 *   quote carries the time at which it was made.
 * The signature of the route is not looked at here: that takes checkQuoteSignature, which is asynchronous.
 */
export function validateQuoteResponse(request: QuoteRequest, response: unknown, ctx: QuoteContext): ValidatedQuote {
  requirePinned(ctx);
  let invoice: Address | null = null;
  try {
    invoice = deriveInvoiceAddress(ctx.terms, { factory: ctx.factory, vaultImplementation: ctx.vaultImplementation });
  } catch {
    // Terms that cannot be hashed have no invoice address. checkQuoteAgainstAddress reports them as TERMS.
  }
  return checkQuoteAgainstAddress(request, response, {
    terms: ctx.terms,
    invoiceAddress: invoice,
    now: ctx.now,
    indicativeAmountIn: ctx.indicativeAmountIn,
    allowedTokens: ctx.allowedTokens,
    factory: ctx.factory,
    vaultImplementation: ctx.vaultImplementation,
  });
}
