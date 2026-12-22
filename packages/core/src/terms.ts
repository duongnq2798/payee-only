// SPEC section 4: terms, refHash, pay links and receipt links. Browser-safe.
import { base64urlnopad } from '@scure/base';
import { concat, getAddress, hexToBytes, keccak256, toBytes, zeroAddress, type Address, type Hex } from 'viem';
import { ALLOWED_TOKENS, BNB_CHAIN_ID, MAX_LINK_EXPIRY, MAX_REFERENCE_BYTES } from './constants.js';
import { TermsError } from './errors.js';
import { isMainnetTransparentAddress } from './zcash/address.js';

export { TermsError, type TermsErrorCode } from './errors.js';

export interface Terms {
  chainId: number;
  /** ERC-20 on BNB Chain; address(0) means native BNB. */
  token: Address;
  /** Non-zero; not the token, not the factory, not the vault implementation. */
  payee: Address;
  /** Amount due in token base units, > 0. */
  amount: bigint;
  /** Unix seconds (uint64). A link carries 1 .. 8640000000000 only. */
  expiry: bigint;
  /** Free text shown to the payer, 0..140 UTF-8 bytes, no control or invisible characters; never on-chain. */
  reference: string;
  /** 32 random bytes as 0x + 64 lowercase hex; never on-chain. */
  salt: Hex;
}

export interface ReceiptLinkData {
  terms: Terms;
  depositAddress: string;
  zcashTxid: string;
}

export interface TermsOptions {
  /** Tokens the terms may name. Default: ALLOWED_TOKENS (USDT only). Pass TOKENS_WITH_NATIVE to accept native BNB. */
  allowedTokens?: readonly Address[];
  /** The pinned factory. When given, a payee equal to it is refused (the contract reverts InvalidTerms). */
  factory?: Address;
  /** The pinned vault implementation. When given, a payee equal to it is refused. */
  vaultImplementation?: Address;
}

/**
 * What a link decoder needs: the pinned factory and vault implementation, from the app's deployment file and never from
 * a link. Both are required, so the payee checks of the contract (payee is not the factory, not the vault
 * implementation) cannot be skipped by leaving them out.
 */
export interface LinkOptions {
  factory: Address;
  vaultImplementation: Address;
  /** Tokens the terms may name. Default: ALLOWED_TOKENS (USDT only). */
  allowedTokens?: readonly Address[];
}

const MAX_UINT256 = (1n << 256n) - 1n;
const MAX_UINT64 = (1n << 64n) - 1n;
const SALT_RE = /^0x[0-9a-f]{64}$/;
const TXID_RE = /^[0-9a-f]{64}$/;
const AMOUNT_RE = /^[0-9]+$/;
const VERSION = 'v1';
/**
 * SPEC section 4, by Unicode property and not by a list: a reference may not hold a code point of general category
 * Cc, Cf, Cs, Co, Zl or Zp, a Zs other than U+0020, a code point with Default_Ignorable_Code_Point, or U+2800.
 * These are the characters a payer cannot see or that change the reading order.
 */
const HIDDEN_RE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]|(?! )\p{Zs}/u;

/** The first code point of `text` that the reference rule refuses, as "U+XXXX", or null when there is none. */
export function hiddenCharacterIn(text: string): string | null {
  const m = HIDDEN_RE.exec(text);
  if (!m) return null;
  return `U+${(m[0].codePointAt(0) as number).toString(16).toUpperCase().padStart(4, '0')}`;
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/**
 * Strict validation of the terms as the contract and the app accept them. Throws TermsError with a code. Does not mutate.
 * It accepts any uint64 expiry, as the contract does; the range 1 .. 8640000000000 is a rule of links only.
 */
export function validateTerms(t: Terms, opts: TermsOptions = {}): void {
  if (t.chainId !== BNB_CHAIN_ID) throw new TermsError('BAD_CHAIN', `chainId must be ${BNB_CHAIN_ID}`);
  checkAddress(t.token, 'token');
  checkAddress(t.payee, 'payee');
  if (t.payee === zeroAddress) throw new TermsError('ZERO_PAYEE', 'payee is the zero address');
  const allowed = opts.allowedTokens ?? ALLOWED_TOKENS;
  if (!allowed.some((a) => same(a, t.token))) throw new TermsError('TOKEN_NOT_ALLOWED', `token ${t.token} is not on the allow list`);
  if (same(t.payee, t.token)) throw new TermsError('BAD_PAYEE', 'payee is the token contract');
  if (opts.factory !== undefined && same(t.payee, opts.factory)) throw new TermsError('BAD_PAYEE', 'payee is the factory');
  if (opts.vaultImplementation !== undefined && same(t.payee, opts.vaultImplementation)) throw new TermsError('BAD_PAYEE', 'payee is the vault implementation');
  if (typeof t.amount !== 'bigint' || t.amount < 0n || t.amount > MAX_UINT256) throw new TermsError('BAD_AMOUNT', 'amount is not a uint256');
  if (t.amount === 0n) throw new TermsError('ZERO_AMOUNT', 'amount must be greater than zero');
  if (typeof t.expiry !== 'bigint' || t.expiry < 0n || t.expiry > MAX_UINT64) throw new TermsError('BAD_EXPIRY', 'expiry must be a uint64');
  if (typeof t.reference !== 'string' || !t.reference.isWellFormed()) throw new TermsError('BAD_REFERENCE', 'reference is not well-formed Unicode');
  const hidden = hiddenCharacterIn(t.reference);
  if (hidden !== null) throw new TermsError('REFERENCE_HIDDEN_CHARACTER', `reference contains a control, invisible or direction-changing character (${hidden})`);
  if (toBytes(t.reference).length > MAX_REFERENCE_BYTES) throw new TermsError('REFERENCE_TOO_LONG', `reference is longer than ${MAX_REFERENCE_BYTES} UTF-8 bytes`);
  if (typeof t.salt !== 'string' || !SALT_RE.test(t.salt)) throw new TermsError('BAD_SALT', 'salt must be 0x + 64 lowercase hex characters');
}

function checkAddress(a: string, field: string): void {
  if (typeof a !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(a)) throw new TermsError('BAD_ADDRESS', `${field} is not an address`);
  if (a !== getAddress(a)) throw new TermsError('BAD_CHECKSUM', `${field} is not an EIP-55 checksummed address`);
}

/** keccak256(abi.encodePacked(salt, bytes(reference))). */
export function refHash(terms: Pick<Terms, 'salt' | 'reference'>): Hex {
  if (typeof terms.salt !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(terms.salt)) throw new TermsError('BAD_SALT', 'salt must be 32 bytes as 0x + 64 hex characters');
  if (typeof terms.reference !== 'string') throw new TermsError('BAD_REFERENCE', 'reference is not a string');
  return keccak256(concat([hexToBytes(terms.salt), toBytes(terms.reference)]));
}

function termsBlob(t: Terms, opts: TermsOptions): string {
  validateTerms(t, opts);
  if (t.expiry < 1n || t.expiry > MAX_LINK_EXPIRY) throw new TermsError('BAD_EXPIRY', `a link carries an expiry of 1 .. ${MAX_LINK_EXPIRY}`);
  // Key order is part of the format.
  const json = JSON.stringify({ c: t.chainId, t: t.token, p: t.payee, a: t.amount.toString(), e: Number(t.expiry), r: t.reference, s: t.salt });
  return base64urlnopad.encode(toBytes(json));
}

function decodeTermsBlob(blob: string, opts: TermsOptions): Terms {
  let bytes: Uint8Array;
  try {
    bytes = base64urlnopad.decode(blob);
  } catch {
    throw new TermsError('BAD_ENCODING', 'terms are not unpadded base64url');
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new TermsError('BAD_ENCODING', 'terms are not valid UTF-8');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new TermsError('BAD_JSON', 'terms are not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new TermsError('BAD_JSON', 'terms are not a JSON object');
  const o = raw as Record<string, unknown>;
  for (const k of ['c', 't', 'p', 'a', 'e', 'r', 's']) if (!(k in o)) throw new TermsError('MISSING_FIELD', `missing field "${k}"`);
  if (o.c !== BNB_CHAIN_ID) throw new TermsError('BAD_CHAIN', `chainId must be ${BNB_CHAIN_ID}`);
  if (typeof o.t !== 'string') throw new TermsError('BAD_ADDRESS', 'token is not a string');
  if (typeof o.p !== 'string') throw new TermsError('BAD_ADDRESS', 'payee is not a string');
  if (typeof o.a !== 'string' || !AMOUNT_RE.test(o.a)) throw new TermsError('BAD_AMOUNT', 'amount must be a decimal string');
  if (typeof o.e !== 'number' || !Number.isSafeInteger(o.e)) throw new TermsError('BAD_EXPIRY', 'expiry must be a safe integer');
  if (typeof o.r !== 'string') throw new TermsError('BAD_REFERENCE', 'reference is not a string');
  if (typeof o.s !== 'string') throw new TermsError('BAD_SALT', 'salt is not a string');
  if (o.e < 1 || BigInt(o.e) > MAX_LINK_EXPIRY) throw new TermsError('BAD_EXPIRY', `a link carries an expiry of 1 .. ${MAX_LINK_EXPIRY}`);
  const terms: Terms = {
    chainId: o.c,
    token: o.t as Address,
    payee: o.p as Address,
    amount: BigInt(o.a),
    expiry: BigInt(o.e),
    reference: o.r,
    salt: o.s as Hex,
  };
  validateTerms(terms, opts);
  // Reject any encoding that is not the canonical one (key order, extra keys, whitespace, leading zeros).
  if (termsBlob(terms, opts) !== blob) throw new TermsError('NON_CANONICAL', 'terms are not in canonical form');
  return terms;
}

const LOOPBACK_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '[::1]'];

/**
 * SPEC section 4: the origin of a link is https, or http on a loopback host (localhost, 127.0.0.1, [::1]).
 * `address` is everything before the "#". Returns the parsed address; throws BAD_ORIGIN otherwise.
 */
function checkLinkAddress(address: string): URL {
  if (typeof address !== 'string' || /[\s\\\u0000-\u001f\u007f]/.test(address)) throw new TermsError('BAD_ORIGIN', 'the link address contains a space, a backslash or a control character');
  let u: URL;
  try {
    u = new URL(address);
  } catch {
    throw new TermsError('BAD_ORIGIN', 'the link address is not an absolute https address');
  }
  const loopback = LOOPBACK_HOSTS.includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback)) {
    throw new TermsError('BAD_ORIGIN', 'the origin of a link must be https, or http on localhost, 127.0.0.1 or [::1]');
  }
  if (u.username !== '' || u.password !== '') throw new TermsError('BAD_ORIGIN', 'the link address carries a user name or a password');
  if (u.hostname === '') throw new TermsError('BAD_ORIGIN', 'the link address has no host');
  return u;
}

function cleanOrigin(origin: string): string {
  const u = checkLinkAddress(origin);
  if (u.search !== '' || u.hash !== '' || origin.includes('?') || origin.includes('#')) throw new TermsError('BAD_ORIGIN', 'the origin of a link carries no query and no fragment');
  return origin.replace(/\/+$/, '');
}

/** The pinned factory and vault implementation are required by the link decoders (SPEC section 4). */
function requirePinned(opts: LinkOptions): LinkOptions {
  const ok = (a: unknown): boolean => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a) && !/^0x0{40}$/.test(a);
  if (typeof opts !== 'object' || opts === null || !ok(opts.factory) || !ok(opts.vaultImplementation)) {
    throw new TermsError('NO_PINNED_DEPLOYMENT', 'a link is decoded against the pinned factory and vault implementation: pass both');
  }
  return opts;
}

/** `<origin>/pay#v1.<blob>`. Validates the origin, the terms and the link rules first. */
export function encodePayLink(origin: string, terms: Terms, opts: TermsOptions = {}): string {
  return `${cleanOrigin(origin)}/pay#${VERSION}.${termsBlob(terms, opts)}`;
}

type LinkKind = 'pay' | 'r';

function fragmentOf(urlOrFragment: string, kind: LinkKind): string[] {
  if (typeof urlOrFragment !== 'string') throw new TermsError('BAD_LINK', 'the link is not a string');
  const i = urlOrFragment.indexOf('#');
  if (i < 0 && /[/:?]/.test(urlOrFragment)) throw new TermsError('BAD_LINK', 'no fragment');
  const before = i >= 0 ? urlOrFragment.slice(0, i) : '';
  // A full link names its kind in the path: ".../pay#..." or ".../r#...". A bare fragment has no address to check.
  if (before !== '') {
    const u = checkLinkAddress(before);
    if (!before.endsWith(`/${kind}`) || !u.pathname.endsWith(`/${kind}`) || u.search !== '') {
      throw new TermsError('BAD_LINK', kind === 'pay' ? 'this is not a pay link: the address must end with /pay' : 'this is not a receipt link: the address must end with /r');
    }
  }
  const frag = i >= 0 ? urlOrFragment.slice(i + 1) : urlOrFragment;
  if (frag.length === 0) throw new TermsError('BAD_LINK', 'no fragment');
  const parts = frag.split('.');
  if (parts[0] !== VERSION) throw new TermsError('UNKNOWN_VERSION', `unknown link version "${parts[0]?.slice(0, 8)}"`);
  return parts;
}

/**
 * Accepts a full pay link (`https://.../pay#v1.<blob>`), "#v1.<blob>", or "v1.<blob>". A receipt link is refused.
 * The pinned factory and vault implementation are required: a payee equal to one of them is refused (BAD_PAYEE).
 */
export function decodePayLink(urlOrFragment: string, opts: LinkOptions): Terms {
  requirePinned(opts);
  const parts = fragmentOf(urlOrFragment, 'pay');
  if (parts.length === 4) throw new TermsError('BAD_LINK', 'this is a receipt link, not a pay link');
  if (parts.length !== 2) throw new TermsError('BAD_LINK', 'a pay link has exactly one part after the version');
  return decodeTermsBlob(parts[1] as string, opts);
}

/** `<origin>/r#v1.<blob>.<depositAddress>.<zcashTxid>`. Validates the origin, the terms and the receipt parts first. */
export function encodeReceiptLink(origin: string, r: ReceiptLinkData, opts: TermsOptions = {}): string {
  checkReceiptParts(r.depositAddress, r.zcashTxid);
  return `${cleanOrigin(origin)}/r#${VERSION}.${termsBlob(r.terms, opts)}.${r.depositAddress}.${r.zcashTxid}`;
}

/**
 * Accepts a full receipt link (`https://.../r#v1...`), "#v1...", or "v1...". A pay link is refused.
 * The pinned factory and vault implementation are required, as for decodePayLink.
 */
export function decodeReceiptLink(urlOrFragment: string, opts: LinkOptions): ReceiptLinkData {
  requirePinned(opts);
  const parts = fragmentOf(urlOrFragment, 'r');
  if (parts.length === 2) throw new TermsError('BAD_LINK', 'this is a pay link, not a receipt link');
  if (parts.length !== 4) throw new TermsError('BAD_LINK', 'a receipt link has terms, deposit address and transaction id');
  const terms = decodeTermsBlob(parts[1] as string, opts);
  const depositAddress = parts[2] as string;
  const zcashTxid = parts[3] as string;
  checkReceiptParts(depositAddress, zcashTxid);
  return { terms, depositAddress, zcashTxid };
}

function checkReceiptParts(depositAddress: string, zcashTxid: string): void {
  if (!isMainnetTransparentAddress(depositAddress)) throw new TermsError('BAD_DEPOSIT_ADDRESS', 'deposit address is not a mainnet transparent address');
  if (typeof zcashTxid !== 'string' || !TXID_RE.test(zcashTxid)) throw new TermsError('BAD_TXID', 'Zcash transaction id must be 64 lowercase hex characters');
}
