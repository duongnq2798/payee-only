import { describe, expect, it } from 'vitest';
import { getAddress } from 'viem';
import { MAX_LINK_EXPIRY, NATIVE_TOKEN, TOKENS_WITH_NATIVE, USDT_BNB } from '../src/constants.js';
import { invoiceId } from '../src/invoice.js';
import {
  decodePayLink, decodeReceiptLink, encodePayLink, encodeReceiptLink, refHash, TermsError, validateTerms, type TermsErrorCode,
} from '../src/terms.js';
import { DEPOSIT, FACTORY, goodJson, nativeTerms, PIN, rawBlob, sampleTerms, TXID, VAULT_IMPL } from './helpers.js';

const codeOf = (fn: () => unknown): TermsErrorCode | 'no error' => {
  try {
    fn();
    return 'no error';
  } catch (e) {
    if (e instanceof TermsError) return e.code;
    throw e;
  }
};

describe('pay link', () => {
  it('round trips USDT and native terms', () => {
    // native BNB is off the default allow list (SPEC section 4); both directions take the list as a parameter
    const withNative = { allowedTokens: TOKENS_WITH_NATIVE };
    for (const t of [sampleTerms(), nativeTerms(), sampleTerms({ reference: '' }), sampleTerms({ reference: 'Rechnung ü 😀' })]) {
      const link = encodePayLink('https://pay.example', t, withNative);
      expect(link.startsWith('https://pay.example/pay#v1.')).toBe(true);
      expect(decodePayLink(link, { ...PIN, ...withNative })).toEqual(t);
    }
  });
  it('accepts a bare fragment, strips a trailing slash from the origin, and keeps terms out of the query', () => {
    const link = encodePayLink('https://pay.example/', sampleTerms());
    expect(link).not.toContain('?');
    expect(decodePayLink(link.slice(link.indexOf('#')), PIN)).toEqual(sampleTerms());
    expect(decodePayLink(link.slice(link.indexOf('#') + 1), PIN)).toEqual(sampleTerms());
  });
  it('writes the JSON keys in the specified order', () => {
    const blob = encodePayLink('https://x', sampleTerms()).split('.')[1]!;
    const json = new TextDecoder().decode(Uint8Array.from(atob(blob.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));
    expect(json).toBe(
      `{"c":56,"t":"${USDT_BNB}","p":"${sampleTerms().payee}","a":"25000000000000000000","e":1798761600,"r":"Invoice 2026-001","s":"0x${'ab'.repeat(32)}"}`,
    );
  });
});

describe('receipt link', () => {
  it('round trips', () => {
    const data = { terms: sampleTerms(), depositAddress: DEPOSIT, zcashTxid: TXID };
    const link = encodeReceiptLink('https://pay.example', data);
    expect(link.startsWith('https://pay.example/r#v1.')).toBe(true);
    expect(link.split('#')[1]!.split('.').length).toBe(4);
    expect(decodeReceiptLink(link, PIN)).toEqual(data);
  });
  it('rejects a bad deposit address and a bad transaction id', () => {
    const blob = encodePayLink('https://x', sampleTerms()).split('#v1.')[1]!;
    expect(codeOf(() => decodeReceiptLink(`#v1.${blob}.${DEPOSIT.slice(0, -1)}${DEPOSIT.endsWith('4') ? '3' : '4'}.${TXID}`, PIN))).toBe('BAD_DEPOSIT_ADDRESS');
    expect(codeOf(() => decodeReceiptLink(`#v1.${blob}.0xdead.${TXID}`, PIN))).toBe('BAD_DEPOSIT_ADDRESS');
    expect(codeOf(() => decodeReceiptLink(`#v1.${blob}.${DEPOSIT}.${TXID.toUpperCase()}`, PIN))).toBe('BAD_TXID');
    expect(codeOf(() => decodeReceiptLink(`#v1.${blob}.${DEPOSIT}.abcd`, PIN))).toBe('BAD_TXID');
    expect(codeOf(() => decodeReceiptLink(`#v1.${blob}`, PIN))).toBe('BAD_LINK');
    expect(codeOf(() => decodePayLink(`#v1.${blob}.${DEPOSIT}.${TXID}`, PIN))).toBe('BAD_LINK');
  });
});

describe('strict rejection, one code per cause', () => {
  const dec = (o: unknown): string => `https://x/pay#v1.${rawBlob(o)}`;
  const cases: Array<[TermsErrorCode, string]> = [
    ['BAD_LINK', 'https://x/pay'],
    ['BAD_LINK', 'https://x/pay#'],
    ['UNKNOWN_VERSION', 'https://x/pay#v2.abcd'],
    ['BAD_ENCODING', 'https://x/pay#v1.!!!!'],
    ['BAD_ENCODING', 'https://x/pay#v1.YQ=='],
    ['BAD_ENCODING', 'https://x/pay#v1./////w'],
    ['BAD_JSON', 'https://x/pay#v1.' + rawBlob('not json')],
    ['BAD_JSON', 'https://x/pay#v1.' + rawBlob('[1]')],
    ['MISSING_FIELD', dec((({ s: _s, ...r }) => r)(goodJson()))],
    ['BAD_CHAIN', dec(goodJson({ c: 1 }))],
    ['BAD_ADDRESS', dec(goodJson({ t: '0x1234' }))],
    ['BAD_ADDRESS', dec(goodJson({ p: 5 }))],
    ['BAD_CHECKSUM', dec(goodJson({ t: USDT_BNB.toLowerCase() }))],
    ['ZERO_PAYEE', dec(goodJson({ p: '0x0000000000000000000000000000000000000000' }))],
    ['ZERO_AMOUNT', dec(goodJson({ a: '0' }))],
    ['BAD_AMOUNT', dec(goodJson({ a: '-5' }))],
    ['BAD_AMOUNT', dec(goodJson({ a: '1.5' }))],
    ['BAD_AMOUNT', dec(goodJson({ a: 5 }))],
    ['BAD_AMOUNT', dec(goodJson({ a: (2n ** 256n).toString() }))],
    ['BAD_EXPIRY', dec(goodJson({ e: '1798761600' }))],
    ['BAD_EXPIRY', dec(goodJson({ e: 1.5 }))],
    ['BAD_EXPIRY', dec(goodJson({ e: 0 }))],
    ['BAD_SALT', dec(goodJson({ s: '0x1234' }))],
    ['BAD_SALT', dec(goodJson({ s: `0x${'AB'.repeat(32)}` }))],
    ['TOKEN_NOT_ALLOWED', dec(goodJson({ t: getAddress('0x2170Ed0880ac9A755fd29B2688956BD959F933F8') }))],
    ['REFERENCE_TOO_LONG', dec(goodJson({ r: 'a'.repeat(141) }))],
    ['BAD_REFERENCE', dec(goodJson({ r: 5 }))],
    ['NON_CANONICAL', dec({ p: goodJson().p, c: 56, t: USDT_BNB, a: '25000000000000000000', e: 1798761600, r: 'Invoice 2026-001', s: `0x${'ab'.repeat(32)}` })],
    ['NON_CANONICAL', dec({ ...goodJson(), extra: 1 })],
    ['NON_CANONICAL', dec(goodJson({ a: '025000000000000000000' }))],
    ['NON_CANONICAL', `https://x/pay#v1.${rawBlob(' ' + JSON.stringify(goodJson()))}`],
  ];
  it.each(cases)('%s', (code, link) => {
    expect(codeOf(() => decodePayLink(link, PIN))).toBe(code);
  });
  it('the reference test for lowercase payee is a real checksum failure', () => {
    expect(codeOf(() => decodePayLink(dec(goodJson({ p: sampleTerms().payee.toLowerCase() })), PIN))).toBe('BAD_CHECKSUM');
  });
  it('encoding validates too', () => {
    expect(codeOf(() => encodePayLink('https://x', sampleTerms({ amount: 0n })))).toBe('ZERO_AMOUNT');
    expect(codeOf(() => encodePayLink('https://x', sampleTerms({ reference: 'a\ud800' })))).toBe('BAD_REFERENCE');
    expect(codeOf(() => encodePayLink('https://x', sampleTerms({ expiry: 2n ** 60n })))).toBe('BAD_EXPIRY');
    expect(codeOf(() => validateTerms(sampleTerms({ expiry: 2n ** 64n })))).toBe('BAD_EXPIRY');
  });
});

describe('reference length boundary (UTF-8 bytes, not characters)', () => {
  const ok = (r: string): boolean => codeOf(() => decodePayLink(encodePayLink('https://x', sampleTerms({ reference: r })), PIN)) === 'no error';
  it('accepts exactly 140 bytes', () => {
    expect(ok('a'.repeat(140))).toBe(true);
    expect(ok('é'.repeat(70))).toBe(true); // 2 bytes each
    expect(ok('€'.repeat(46) + 'ab')).toBe(true); // 3 bytes each: 138 + 2
    expect(ok('😀'.repeat(35))).toBe(true); // 4 bytes each
  });
  it('rejects 141 bytes', () => {
    expect(codeOf(() => validateTerms(sampleTerms({ reference: 'a'.repeat(141) })))).toBe('REFERENCE_TOO_LONG');
    expect(codeOf(() => validateTerms(sampleTerms({ reference: 'é'.repeat(70) + 'a' })))).toBe('REFERENCE_TOO_LONG');
    expect(codeOf(() => validateTerms(sampleTerms({ reference: '😀'.repeat(35) + 'a' })))).toBe('REFERENCE_TOO_LONG');
    // 71 two-byte characters are 71 characters but 142 bytes
    expect(codeOf(() => validateTerms(sampleTerms({ reference: 'é'.repeat(71) })))).toBe('REFERENCE_TOO_LONG');
  });
});

describe('refHash', () => {
  it('is keccak256(salt ++ utf8(reference))', () => {
    expect(refHash(sampleTerms({ reference: '' }))).toBe(refHash(sampleTerms({ reference: '' })));
    expect(refHash(sampleTerms({ reference: 'a' }))).not.toBe(refHash(sampleTerms({ reference: 'b' })));
    expect(refHash(sampleTerms({ salt: `0x${'01'.repeat(32)}` }))).not.toBe(refHash(sampleTerms()));
  });
});

describe('link rules of SPEC section 4', () => {
  const O = 'https://pay.example';
  const blobOf = (o: unknown): string => `v1.${rawBlob(o)}`;
  it('token allow list: USDT only by default, native BNB only when the caller passes it', () => {
    expect(codeOf(() => encodePayLink(O, nativeTerms()))).toBe('TOKEN_NOT_ALLOWED');
    expect(codeOf(() => decodePayLink(blobOf(goodJson({ t: NATIVE_TOKEN, a: '500000000000000000' })), PIN))).toBe('TOKEN_NOT_ALLOWED');
    expect(decodePayLink(blobOf(goodJson({ t: NATIVE_TOKEN, a: '500000000000000000' })), { ...PIN, allowedTokens: TOKENS_WITH_NATIVE })).toEqual(nativeTerms());
    expect(codeOf(() => validateTerms(nativeTerms()))).toBe('TOKEN_NOT_ALLOWED');
    expect(codeOf(() => validateTerms(nativeTerms(), { allowedTokens: TOKENS_WITH_NATIVE }))).toBe('no error');
    // an empty list allows nothing
    expect(codeOf(() => validateTerms(sampleTerms(), { allowedTokens: [] }))).toBe('TOKEN_NOT_ALLOWED');
    // receipt links take the same parameter
    const r = { terms: nativeTerms(), depositAddress: DEPOSIT, zcashTxid: TXID };
    expect(codeOf(() => encodeReceiptLink(O, r))).toBe('TOKEN_NOT_ALLOWED');
    expect(decodeReceiptLink(encodeReceiptLink(O, r, { allowedTokens: TOKENS_WITH_NATIVE }), { ...PIN, allowedTokens: TOKENS_WITH_NATIVE })).toEqual(r);
    expect(codeOf(() => decodeReceiptLink(encodeReceiptLink(O, r, { allowedTokens: TOKENS_WITH_NATIVE }), PIN))).toBe('TOKEN_NOT_ALLOWED');
  });
  it('payee: not zero, not the token, and (when the pinned addresses are given) not the factory or the vault implementation', () => {
    expect(codeOf(() => validateTerms(sampleTerms({ payee: USDT_BNB })))).toBe('BAD_PAYEE');
    expect(codeOf(() => decodePayLink(blobOf(goodJson({ p: USDT_BNB })), PIN))).toBe('BAD_PAYEE');
    expect(codeOf(() => validateTerms(sampleTerms({ payee: FACTORY }), { factory: FACTORY, vaultImplementation: VAULT_IMPL }))).toBe('BAD_PAYEE');
    expect(codeOf(() => validateTerms(sampleTerms({ payee: VAULT_IMPL }), { factory: FACTORY, vaultImplementation: VAULT_IMPL }))).toBe('BAD_PAYEE');
    expect(codeOf(() => decodePayLink(blobOf(goodJson({ p: FACTORY })), { ...PIN, factory: FACTORY }))).toBe('BAD_PAYEE');
    // without the pinned addresses the function cannot know them
    expect(codeOf(() => validateTerms(sampleTerms({ payee: FACTORY })))).toBe('no error');
  });
  it('expiry: a link carries 1 .. 8640000000000; the terms and the identifiers accept any uint64', () => {
    expect(MAX_LINK_EXPIRY).toBe(8_640_000_000_000n);
    for (const e of [1, 1798761600, 8_640_000_000_000]) expect(decodePayLink(blobOf(goodJson({ e })), PIN).expiry).toBe(BigInt(e));
    for (const e of [0, -1, 8_640_000_000_001, Number.MAX_SAFE_INTEGER]) expect(codeOf(() => decodePayLink(blobOf(goodJson({ e })), PIN)), String(e)).toBe('BAD_EXPIRY');
    for (const expiry of [0n, MAX_LINK_EXPIRY + 1n, (1n << 64n) - 1n]) {
      expect(codeOf(() => validateTerms(sampleTerms({ expiry })))).toBe('no error');
      expect(invoiceId(sampleTerms({ expiry }), FACTORY)).toMatch(/^0x[0-9a-f]{64}$/);
      expect(codeOf(() => encodePayLink(O, sampleTerms({ expiry })))).toBe('BAD_EXPIRY');
      expect(codeOf(() => encodeReceiptLink(O, { terms: sampleTerms({ expiry }), depositAddress: DEPOSIT, zcashTxid: TXID }))).toBe('BAD_EXPIRY');
    }
    // the largest link expiry is the last second a JavaScript Date can show
    expect(Number.isNaN(new Date(8_640_000_000_000 * 1000).getTime())).toBe(false);
    expect(Number.isNaN(new Date(8_640_000_000_001 * 1000).getTime())).toBe(true);
  });
  it('reference: control, invisible and direction-changing characters are refused with their own code', () => {
    const hidden = [0x00, 0x09, 0x0a, 0x0d, 0x1f, 0x7f, 0x80, 0x9f, 0x2028, 0x2029, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x202a, 0x202e, 0x2060, 0x2066, 0x2069, 0xfeff];
    for (const cp of hidden) {
      const ch = String.fromCodePoint(cp);
      const label = `U+${cp.toString(16).padStart(4, '0')}`;
      expect(codeOf(() => validateTerms(sampleTerms({ reference: `a${ch}b` }))), label).toBe('REFERENCE_HIDDEN_CHARACTER');
      expect(codeOf(() => encodePayLink(O, sampleTerms({ reference: ch }))), label).toBe('REFERENCE_HIDDEN_CHARACTER');
      expect(codeOf(() => decodePayLink(blobOf(goodJson({ r: `Invoice${ch}` })), PIN)), label).toBe('REFERENCE_HIDDEN_CHARACTER');
    }
    // Draft 3 (R3-F12): the rule is stated by Unicode property. Visible neighbours are accepted ...
    for (const cp of [0x20, 0x7e, 0xa1, 0x2010, 0x2027, 0x2030, 0x27ff, 0x2801, 0xfefe]) {
      expect(codeOf(() => validateTerms(sampleTerms({ reference: `a${String.fromCodePoint(cp)}b` }))), cp.toString(16)).toBe('no error');
    }
    // ... and the space-like and format characters that the draft 2 ranges let through are refused:
    // no-break space, soft hyphen, hair space, narrow no-break space, medium mathematical space, U+206A, ideographic space
    for (const cp of [0xa0, 0xad, 0x200a, 0x202f, 0x205f, 0x206a, 0x3000]) {
      expect(codeOf(() => validateTerms(sampleTerms({ reference: `a${String.fromCodePoint(cp)}b` }))), cp.toString(16)).toBe('REFERENCE_HIDDEN_CHARACTER');
    }
    for (const r of ['Rechnung ü 😀', '請求書 2026-001', 'فاتورة', 'a b  c']) expect(decodePayLink(encodePayLink(O, sampleTerms({ reference: r })), PIN).reference).toBe(r);
  });
  it('a receipt link does not decode as a pay link and a pay link does not decode as a receipt link', () => {
    const pay = encodePayLink(O, sampleTerms());
    const receipt = encodeReceiptLink(O, { terms: sampleTerms(), depositAddress: DEPOSIT, zcashTxid: TXID });
    const payFragment = pay.slice(pay.indexOf('#'));
    const receiptFragment = receipt.slice(receipt.indexOf('#'));
    const messageOf = (f: () => unknown): string => {
      try {
        f();
      } catch (e) {
        return (e as Error).message;
      }
      return 'no error';
    };
    // by the number of parts in the fragment
    expect(messageOf(() => decodePayLink(receipt.replace('/r#', '/pay#'), PIN))).toMatch(/BAD_LINK: this is a receipt link, not a pay link/);
    expect(messageOf(() => decodePayLink(receiptFragment, PIN))).toMatch(/BAD_LINK: this is a receipt link, not a pay link/);
    expect(messageOf(() => decodeReceiptLink(pay.replace('/pay#', '/r#'), PIN))).toMatch(/BAD_LINK: this is a pay link, not a receipt link/);
    expect(messageOf(() => decodeReceiptLink(payFragment, PIN))).toMatch(/BAD_LINK: this is a pay link, not a receipt link/);
    // and by the path of a full link
    expect(messageOf(() => decodePayLink(receipt, PIN))).toMatch(/BAD_LINK: this is not a pay link/);
    expect(messageOf(() => decodeReceiptLink(pay, PIN))).toMatch(/BAD_LINK: this is not a receipt link/);
    expect(messageOf(() => decodePayLink(`${O}/r${payFragment}`, PIN))).toMatch(/BAD_LINK: this is not a pay link/);
    expect(messageOf(() => decodeReceiptLink(`${O}/pay${receiptFragment}`, PIN))).toMatch(/BAD_LINK: this is not a receipt link/);
    expect(messageOf(() => decodePayLink(`${O}/payment${payFragment}`, PIN))).toMatch(/BAD_LINK/);
    // the app may live under a path
    expect(decodePayLink(`${O}/app/pay${payFragment}`, PIN)).toEqual(sampleTerms());
    expect(decodeReceiptLink(`${O}/app/r${receiptFragment}`, PIN).zcashTxid).toBe(TXID);
  });
  it('a decoded link re-encodes to the identical string', () => {
    const pay = encodePayLink(O, sampleTerms());
    expect(encodePayLink(O, decodePayLink(pay, PIN))).toBe(pay);
    const receipt = encodeReceiptLink(O, { terms: sampleTerms(), depositAddress: DEPOSIT, zcashTxid: TXID });
    expect(encodeReceiptLink(O, decodeReceiptLink(receipt, PIN))).toBe(receipt);
  });
});
