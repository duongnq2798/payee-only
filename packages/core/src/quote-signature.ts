// The signature of the route (NEAR Intents 1Click) on its answers: a quote, and the quote inside a status record. Browser-safe.
import { base58 } from '@scure/base';
import { RouteError } from './errors.js';
import { isRecord } from './route.js';

/**
 * The keys the route signs with. Source: ONE_CLICK_MANAGER_PUB_KEY in src/quote-signature.ts of the public SDK
 * (github.com/defuse-protocol/one-click-sdk-typescript). It is a list so that a release can carry the next key beside
 * this one before the route changes over. scripts/probe-quote-signature.mjs asks the route whether they still fit.
 */
export const ROUTE_QUOTE_KEYS: readonly string[] = Object.freeze(['ed25519:reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc']);

/**
 * valid: one of the keys signed this answer. invalid: none did. missing: the answer has no signature. malformed: it cannot
 * be read as a signed answer. unsupported: this platform has no Ed25519 (Chrome has it from version 137 on), so nothing is known.
 */
export type QuoteSignature = 'valid' | 'invalid' | 'missing' | 'unsupported' | 'malformed';

// The signed fields, as in the SDK. "Said" fields are signed only when they hold something: not when absent, null, empty, 0 or false.
const REQUEST = ['dry', 'swapType', 'slippageTolerance', 'originAsset', 'depositType', 'destinationAsset', 'amount', 'refundTo', 'refundType', 'recipient', 'recipientType', 'deadline'];
const REQUEST_SAID = ['quoteWaitingTimeMs', 'referral', 'virtualChainRecipient', 'virtualChainRefundRecipient', 'customRecipientMsg'];
const QUOTE = ['amountIn', 'amountInFormatted', 'amountInUsd', 'minAmountIn', 'amountOut', 'amountOutFormatted', 'amountOutUsd', 'minAmountOut'];
const REAL_QUOTE_SAID = ['depositAddress', 'depositMemo', 'deadline', 'timeWhenInactive', 'timeEstimate', 'refundFee', 'withdrawFee'];

/** The text whose hash is signed: one flat object with sorted keys. Null when a field holds what no signed text can hold. */
function signedText(quote: Record<string, unknown>, request: Record<string, unknown>, timestamp: string): string | null {
  const all: Record<string, unknown> = {};
  for (const k of REQUEST) all[k] = request[k];
  for (const k of REQUEST_SAID) all[k] = request[k] || undefined;
  for (const k of QUOTE) all[k] = quote[k];
  // The deadline of a real quote takes the place of the one of the request, also when the quote has none.
  if (!request.dry) for (const k of REAL_QUOTE_SAID) all[k] = quote[k] || undefined;
  all.timestamp = timestamp;
  // A list or an object is no value of these fields, and JSON writes a number without an end (1e999 in the answer) as null.
  if (Object.values(all).some((v) => (typeof v === 'object' && v !== null) || (typeof v === 'number' && !Number.isFinite(v)))) return null;
  return JSON.stringify(all, Object.keys(all).sort()); // absent fields are left out
}

/** The bytes of a base58 text of the form `ed25519:...` (the SDK takes it without the prefix too); null for another length. */
function bytesOf(text: unknown, length: number): Uint8Array<ArrayBuffer> | null {
  // The bound on the length comes first: base58 takes quadratic time, and the text of a signature is a remote value.
  const m = typeof text === 'string' && /^(?:ed25519:)?([1-9A-HJ-NP-Za-km-z]{32,88})$/.exec(text);
  const bytes = m ? base58.decode(m[1] as string) : null;
  return bytes?.length === length ? new Uint8Array(bytes) : null;
}

/** The bytes that the route signs for an answer, also for a simulated route that signs its own. Null when it cannot be signed. */
export async function quoteMessage(answer: unknown): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!isRecord(answer) || !isRecord(answer.quote) || !isRecord(answer.quoteRequest) || typeof answer.timestamp !== 'string') return null;
  // `dry` decides which fields are signed: only true or false will do.
  const text = typeof answer.quoteRequest.dry === 'boolean' ? signedText(answer.quote, answer.quoteRequest, answer.timestamp) : null;
  if (text === null) return null;
  const utf8 = new TextEncoder();
  return utf8.encode(base58.encode(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', utf8.encode(text)))));
}

/**
 * Whether the route signed this answer: the answer to a quote request, or `quoteResponse` of a status record. The signature
 * is Ed25519 over base58(sha256(signed text)). It finds a change made on the way (a proxy, a cache, a wrong certificate),
 * above all another deposit address. Never throws for an answer; a list of keys without a usable key is a mistake of the
 * caller and throws RouteError BAD_INPUT.
 *
 * `valid` says only that the route signed these values. It does NOT say:
 * - that the route is honest: whoever holds the key signs any deposit address. Nothing here protects from the operator;
 * - that the fields outside the signature are untouched: `depositMode`, `appFees`, `confidentiality`, `correlationId`, every
 *   field not listed above, a "said" field that is empty, in a real quote the `deadline` of the request, and in a dry one
 *   everything about a deposit. A signed DRY quote stays valid with any deposit address put in;
 * - that it answers this request: an older or another signed answer is valid too.
 * So it stands beside validateQuoteResponse and compareRouteRecord, which look at those fields, and never in their place.
 */
export async function checkQuoteSignature(answer: unknown, keys: readonly string[] = ROUTE_QUOTE_KEYS): Promise<QuoteSignature> {
  const publicKeys = Array.isArray(keys) ? keys.map((k) => bytesOf(k, 32)) : [];
  if (publicKeys.length === 0 || publicKeys.includes(null)) throw new RouteError('BAD_INPUT', 'the keys must be a list of ed25519 public keys in base58');
  if (!isRecord(answer) || !isRecord(answer.quote) || !isRecord(answer.quoteRequest)) return 'malformed';
  const { signature } = answer;
  if (signature === undefined || signature === null || signature === '') return 'missing';
  const signed = bytesOf(signature, 64);
  if (signed === null) return 'malformed';
  try {
    const message = await quoteMessage(answer);
    if (message === null) return 'malformed';
    const { subtle } = globalThis.crypto;
    for (const k of publicKeys) {
      if (await subtle.verify('Ed25519', await subtle.importKey('raw', k as Uint8Array<ArrayBuffer>, 'Ed25519', false, ['verify']), signed, message)) return 'valid';
    }
    return 'invalid';
  } catch {
    return 'unsupported';
  }
}

/** What a wallet can have asked with as `quoteWaitingTimeMs`: 3000 by Zodl and Vizor, 1000 seen from others, then the other whole seconds up to ten. */
const WAITING_TIMES = [3000, 1000, 2000, 4000, 5000, 6000, 7000, 8000, 9000, 10000];

/**
 * The same for the answer inside a status record (`quoteResponse`). The route signs the `quoteWaitingTimeMs` of a request and
 * leaves it out of its record (seen in every record of a wallet that sends one, on 2026-12-31), so the signature of an honest
 * record does not fit. When that field is absent, its usual values are put in its place. That accepts nothing that the route
 * did not sign: a value is right only when the signature fits, and it covers all the other signed fields as before.
 */
export async function checkRecordSignature(answer: unknown, keys: readonly string[] = ROUTE_QUOTE_KEYS): Promise<QuoteSignature> {
  const asItIs = await checkQuoteSignature(answer, keys);
  if (asItIs !== 'invalid' || !isRecord(answer) || !isRecord(answer.quoteRequest) || Object.hasOwn(answer.quoteRequest, 'quoteWaitingTimeMs')) return asItIs;
  for (const quoteWaitingTimeMs of WAITING_TIMES) {
    if ((await checkQuoteSignature({ ...answer, quoteRequest: { ...answer.quoteRequest, quoteWaitingTimeMs } }, keys)) === 'valid') return 'valid';
  }
  return 'invalid';
}
