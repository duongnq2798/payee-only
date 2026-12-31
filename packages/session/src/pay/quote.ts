// The route's prices for one request: the estimate from its public list, the indicative quote and the real one
// (docs/SESSION.md sections 5.1, 5.3 and 5.4). The library builds every request and validates every answer.
import {
  ASSET_ID_ZEC,
  QuoteValidationError,
  RouteError,
  USDT_DECIMALS,
  ZEC_DECIMALS,
  buildQuoteRequest,
  formatZatoshi,
  routeAssetIdOf,
  validateQuoteResponse,
  type QuoteRequest,
  type QuoteSignature,
  type Terms,
  type ValidatedQuote,
} from '@zecpay/core';
import { LIMITS, type Deployment } from '../config.js';
import { withoutStop } from '../format.js';
import type { Clock, Ports, Route } from '../ports.js';
import { clockSkewMs, errorText } from '../rules.js';
import { REFUSALS, TOO_OLD, UNSIGNED, note } from '../texts.js';
import type { Note, QuoteView, RefusalKind, RouteHealth } from '../types.js';
import { orElse } from './context.js';

// ---- The estimate, for a payer without a wallet ----

/** A listed price in units of 10^-8 dollars; null when it is no positive finite number that can be counted exactly. */
function priceUnits(price: unknown): bigint | null {
  const units = typeof price === 'number' && Number.isFinite(price) && price > 0 ? Math.round(price * 1e8) : 0;
  return units > 0 && Number.isSafeInteger(units) ? BigInt(units) : null;
}

export async function readRouteHealth(ports: { route: Route; clock: Clock }, terms: Terms): Promise<RouteHealth> {
  try {
    const list: unknown = await ports.route.tokens();
    if (!Array.isArray(list)) return { state: 'silent', estimate: null };
    const find = (id: string | undefined): { price?: unknown } | undefined => list.find((t: unknown) => typeof t === 'object' && t !== null && (t as { assetId?: unknown }).assetId === id);
    const zec = find(ASSET_ID_ZEC);
    const paid = find(routeAssetIdOf(terms.token));
    if (!zec || !paid) return { state: 'pair-missing', estimate: null };
    const zecPrice = priceUnits(zec.price);
    const paidPrice = priceUnits(paid.price);
    if (zecPrice === null || paidPrice === null) return { state: 'answers', estimate: null };
    const over = zecPrice * 10n ** BigInt(USDT_DECIMALS - ZEC_DECIMALS);
    const zat = (terms.amount * paidPrice + over - 1n) / over;
    return { state: 'answers', estimate: { zec: formatZatoshi(zat), usdPerZec: zec.price as number, at: ports.clock.now() } };
  } catch {
    return { state: 'silent', estimate: null };
  }
}

// ---- Quotes ----

export interface QuoteInput {
  ports: { route: Route; clock: Clock } & Pick<Ports, 'quoteSignature'>;
  deployment: Deployment;
  terms: Terms;
  refundTo: string;
}
/** The route did not sign this answer, as far as this page can tell (M14). */
export class QuoteUnsigned extends Error {
  constructor(readonly signature: Exclude<QuoteSignature, 'valid'>) {
    super(signature);
    this.name = 'QuoteUnsigned';
  }
}
interface Answer {
  req: QuoteRequest;
  ok: ValidatedQuote;
  /** The route's own fields that are only shown. */
  shown: { amountInUsd?: unknown; amountOutUsd?: unknown; timeEstimate?: unknown };
  askedAt: number;
  /** Clock of this computer minus the time in the answer; null when the answer has none that can be read. */
  skewMs: number | null;
}

/** Throws what the library throws. `indicativeZat` is the amount on the screen; without it the quote is a dry one. */
async function ask(x: QuoteInput, indicativeZat: bigint | null): Promise<Answer> {
  const { clock, route } = x.ports;
  const pinned = { factory: x.deployment.factory, vaultImplementation: x.deployment.vaultImplementation };
  const askedAt = clock.now();
  const req = buildQuoteRequest({ terms: x.terms, ...pinned, refundTo: x.refundTo, dry: indicativeZat === null, now: askedAt });
  const res = await route.quote(req);
  const now = clock.now();
  const ok = validateQuoteResponse(req, res, { terms: x.terms, ...pinned, now, ...(indicativeZat === null ? {} : { indicativeAmountIn: indicativeZat }) });
  // M14. Only a signed answer leads to the wallet. For the screen one that is missing changes nothing. A wrong one is refused there too, and so is every one in a browser that cannot check them.
  const signature = await orElse(() => x.ports.quoteSignature(res), 'malformed');
  if (indicativeZat === null ? signature === 'invalid' || signature === 'unsupported' : signature !== 'valid') throw new QuoteUnsigned(signature as QuoteUnsigned['signature']);
  return { req, ok, shown: res.quote, askedAt, skewMs: clockSkewMs(res.timestamp, now) };
}

const isOff = (skewMs: number | null, limit: number): boolean => skewMs !== null && Math.abs(skewMs) > limit;
const clockNote = (skewMs: number | null): Note | null => (isOff(skewMs, LIMITS.clockBlockMs) ? note('CLOCK') : isOff(skewMs, LIMITS.clockWarnMs) ? note('CLOCK_WARN') : null);

const isDollars = (v: unknown): v is string => typeof v === 'string' && /^\d{1,12}(\.\d{1,18})?$/.test(v);

/** The most a payment costs without a second question (M5). */
export const mostFor = (zat: bigint): bigint => (zat * LIMITS.priceMovePercent) / 100n;

export async function indicativeQuote(x: QuoteInput): Promise<Extract<QuoteView, { at: 'shown' }>> {
  const a = await ask(x, null);
  const { amountInUsd, amountOutUsd, timeEstimate: t } = a.shown;
  return {
    at: 'shown',
    zec: formatZatoshi(a.ok.amountInZat),
    zat: a.ok.amountInZat,
    mostZec: formatZatoshi(mostFor(a.ok.amountInZat)),
    usd: isDollars(amountInUsd) && isDollars(amountOutUsd) ? { in: amountInUsd, out: amountOutUsd } : null,
    estimateSeconds: typeof t === 'number' && Number.isFinite(t) && t > 0 && t < 1_000_000 ? t : null,
    askedAt: a.askedAt,
    clock: clockNote(a.skewMs),
  };
}

/** A real quote, asked for and validated in this page load. It is never stored (M3). */
export interface RealQuote {
  req: QuoteRequest;
  depositAddress: string;
  zat: bigint;
  quoteDeadline: string | null;
  askedAt: number;
  skewMs: number | null;
}

export async function realQuote(x: QuoteInput, indicativeZat: bigint): Promise<RealQuote> {
  const a = await ask(x, indicativeZat);
  // The validation refuses a real quote without a deposit address; the type does not know that.
  if (a.ok.depositAddress === null) throw new RouteError('BAD_RESPONSE', 'the quote has no deposit address');
  return { req: a.req, depositAddress: a.ok.depositAddress, zat: a.ok.amountInZat, quoteDeadline: a.ok.quoteDeadline, askedAt: a.askedAt, skewMs: a.skewMs };
}

export const clockIsOff = (q: RealQuote): boolean => isOff(q.skewMs, LIMITS.clockBlockMs);

// ---- Refusals ----

/** The amount the route named as the smallest one, in USDT, rounded up to cents. Null for a number that was cut off. */
function smallestNamed(text: string): string | null {
  const m = /try at least (\d{1,30})(?![\d.,…])/.exec(text);
  if (!m) return null;
  const cent = 10n ** BigInt(USDT_DECIMALS - 2);
  const cents = (BigInt(m[1] as string) + cent - 1n) / cent;
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`;
}

function refused(why: RefusalKind, detail: string | null = null): Extract<QuoteView, { at: 'refused' }> {
  return { at: 'refused', why, text: REFUSALS[why](detail), smallest: why === 'too-small' ? detail : null };
}

export function refusalOf(e: unknown): Extract<QuoteView, { at: 'refused' }> {
  if (e instanceof QuoteUnsigned) return { at: 'refused', why: 'unsafe', text: e.signature === 'unsupported' ? TOO_OLD : UNSIGNED, smallest: null };
  // The codes only: an answer to a dry request may carry a deposit address, and the message of the error would show it.
  if (e instanceof QuoteValidationError) return refused('unsafe', [...new Set(e.problems.map((p) => p.code))].join(', '));
  if (e instanceof RouteError) {
    const status = e.httpStatus ?? 0;
    const text = e.message.replace(/^HTTP(?: \d+)?: /, '');
    if (e.code === 'NETWORK') return refused('unreachable');
    if (e.code === 'HTTP') {
      if ((status >= 500 && status <= 599) || (status === 400 && text.startsWith('Quoting for this pair is not available'))) return refused('paused');
      if (status === 400 && text.startsWith('Amount is too low for bridge')) return refused('too-small', smallestNamed(text));
      if (status === 429) return refused('busy');
    }
  }
  return refused('other', withoutStop(errorText(e)));
}

/** The one refusal of a real quote that a fresh look at the price can solve. */
export const priceMoved = (e: unknown): boolean => e instanceof QuoteValidationError && e.problems.length > 0 && e.problems.every((p) => p.code === 'AMOUNT_IN_TOO_HIGH');
