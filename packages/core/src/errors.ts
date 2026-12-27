export type TermsErrorCode =
  | 'BAD_LINK'
  | 'BAD_ORIGIN'
  | 'NO_PINNED_DEPLOYMENT'
  | 'UNKNOWN_VERSION'
  | 'BAD_ENCODING'
  | 'BAD_JSON'
  | 'NON_CANONICAL'
  | 'MISSING_FIELD'
  | 'BAD_CHAIN'
  | 'BAD_ADDRESS'
  | 'BAD_CHECKSUM'
  | 'ZERO_PAYEE'
  | 'BAD_PAYEE'
  | 'ZERO_AMOUNT'
  | 'BAD_AMOUNT'
  | 'BAD_EXPIRY'
  | 'BAD_SALT'
  | 'TOKEN_NOT_ALLOWED'
  | 'REFERENCE_TOO_LONG'
  | 'BAD_REFERENCE'
  | 'REFERENCE_HIDDEN_CHARACTER'
  | 'BAD_DEPOSIT_ADDRESS'
  | 'BAD_TXID'
  | 'BAD_PROOF';

export class TermsError extends Error {
  readonly code: TermsErrorCode;
  constructor(code: TermsErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'TermsError';
    this.code = code;
  }
}

export class RouteError extends Error {
  readonly code: 'HTTP' | 'BAD_RESPONSE' | 'EXPIRED' | 'BAD_INPUT' | 'NETWORK';
  readonly httpStatus: number | null;
  constructor(code: RouteError['code'], message: string, httpStatus: number | null = null) {
    super(`${code}${httpStatus ? ` ${httpStatus}` : ''}: ${message}`);
    this.name = 'RouteError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

// ---- Values of a remote answer in a text (SPEC section 7, "Values of a remote answer in a text") ----
// A remote answer is anything this library did not make itself: the route record, the answer of a Zcash source or of
// an address lookup, the answer or the error text of a BNB Chain node, the text of an error a transport or a source
// written elsewhere throws. Whatever of it is placed into a text goes through remoteText, the ONE function for that.
// (It lives in this file, next to the error classes, so that the module graph of the browser entry stays as it was.)

/** The most characters of a remote value that a text shows. */
export const REMOTE_TEXT_MAX = 80;

/**
 * The characters a reader cannot see or that change the reading order, by Unicode property and not by a list: general
 * category Cc, Cf, Cs, Co, Zl or Zp, a Zs other than U+0020, a code point with Default_Ignorable_Code_Point, or U+2800.
 * One rule for two places: a reference may not hold such a character (SPEC section 4, see hiddenCharacterIn in terms.ts),
 * and a value of a remote answer is never shown with one (SPEC section 7, see remoteText). Internal.
 */
export const HIDDEN_CHARACTER = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]|(?! )\p{Zs}/u;

/** A code point written out: `\uXXXX`, above U+FFFF `\u{XXXXX}`. */
const writtenOut = (c: number): string => {
  const hex = c.toString(16).toUpperCase();
  return c > 0xffff ? `\\u{${hex}}` : `\\u${hex.padStart(4, '0')}`;
};

/** The most entries of one list that a text shows. */
const SHOWN_ENTRIES_MAX = 5;

/**
 * The entries of a list for one text: at most five, then how many more there are. For every list whose length the
 * remote side can choose, so that it cannot choose the length of the text (SPEC section 7). Internal.
 */
export const shownEntries = (xs: readonly string[], separator = '; '): string =>
  xs.length <= SHOWN_ENTRIES_MAX ? xs.join(separator) : `${xs.slice(0, SHOWN_ENTRIES_MAX).join(separator)}${separator}and ${xs.length - SHOWN_ENTRIES_MAX} more`;

const kindOf = (v: unknown): string => (Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a value of type ${typeof v}`);

/** The text of a value before it is cut: a text as it is, a number or a truth value in its usual form, an object or a list as JSON. */
function plain(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined) return 'undefined';
  if (value === null || typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  if (typeof value !== 'object') return kindOf(value); // a function, a symbol: named by kind
  try {
    const json: unknown = JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
    return typeof json === 'string' ? json : kindOf(value);
  } catch {
    return kindOf(value); // an object that cannot be written (a cycle, a getter that throws)
  }
}

/**
 * How a value of a remote answer is shown inside a text (SPEC section 7). Use it for EVERY value that comes from a
 * remote answer and is placed into a text a person reads or a log keeps: `checks[].expected`, `checks[].actual`, a
 * check detail, `verdict.reason`, `trust.statement`, a problem message, and the remote values an application prints
 * itself (a status text of the route, the text of an error of the route, of a node or of a wallet).
 * - At most 80 characters of the value are shown. A longer value is followed by an ellipsis and its full length:
 *   `<the first 80 characters>… (1553 characters)`. A surrogate pair is never cut in two.
 * - Every character a reader cannot see or that changes the reading order (the characters a reference may not hold)
 *   is written out as `\uXXXX`, above U+FFFF as `\u{XXXXX}`, so that no value can change the direction of the text
 *   around it, hide characters or break a line.
 * - A value that is not a text: a number, a truth value, null and undefined in their usual form; an object or a list
 *   as JSON; anything else by its kind. The same cut and the same writing-out apply.
 * A short value without such characters comes back unchanged. It never throws. It does not escape markup: a page
 * places the result as text, never as HTML.
 */
export function remoteText(value: unknown): string {
  let s: string;
  try {
    s = plain(value);
  } catch {
    s = 'a value that cannot be shown';
  }
  const longer = s.length > REMOTE_TEXT_MAX;
  let end = longer ? REMOTE_TEXT_MAX : s.length;
  // never half of a surrogate pair at the cut
  if (longer && end > 0) {
    const last = s.charCodeAt(end - 1);
    const next = s.charCodeAt(end);
    if (last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) end -= 1;
  }
  let out = '';
  // by code point; a surrogate without its other half comes out alone and is written out
  for (const ch of s.slice(0, end)) out += HIDDEN_CHARACTER.test(ch) ? writtenOut(ch.codePointAt(0) as number) : ch;
  return longer ? `${out}… (${s.length} characters)` : out;
}

// ---- Errors: whose words are they? (internal: not exported from the package entry) ----

/** Errors this library made itself. Their messages hold the library's own words and remote values that already went through remoteText. */
const ownErrors = new WeakSet<object>();

/** Marks an error as made by this library, and returns it. Internal. */
export function own<E extends Error>(e: E): E {
  ownErrors.add(e);
  return e;
}

/**
 * The first line of an error's message, for a text. An error this library made (see `own`) is shown whole: its remote
 * parts went through remoteText where the message was written. Every other error (a transport error, the error of a
 * node, of a wallet or of a source written elsewhere) is a remote value and goes through remoteText as one. Internal.
 */
export function errorText(e: unknown): string {
  try {
    // An Error, or an object that carries a text `message` (a gRPC or JSON-RPC error object): its first line.
    const message: unknown = typeof e === 'object' && e !== null ? (e as { message?: unknown }).message : e;
    if (typeof message === 'string') {
      const first = message.split('\n')[0] ?? message;
      return typeof e === 'object' && e !== null && ownErrors.has(e) ? first : remoteText(first);
    }
    return remoteText(e);
  } catch {
    return 'an error whose text cannot be read';
  }
}
