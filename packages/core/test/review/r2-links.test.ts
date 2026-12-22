// R2 review, check 2: strict link decoding, and "a decoded link re-encodes to the identical string".
// Updated for SPEC draft 2: the tests that pinned "CURRENT BEHAVIOUR (P2 ...)" now state the rule that replaced it.
// The generators of the round-trip tests follow the new link rules (allow list as a parameter, expiry 1 .. 8640000000000,
// no control characters in the reference).
import { describe, expect, it } from 'vitest';
import { MAX_LINK_EXPIRY, NATIVE_TOKEN, TOKENS_WITH_NATIVE, USDT_BNB } from '../../src/constants.js';
import { invoiceId } from '../../src/invoice.js';
import { decodePayLink, decodeReceiptLink, encodePayLink, encodeReceiptLink, TermsError, validateTerms, type Terms } from '../../src/terms.js';
import { DEPOSIT, FACTORY, goodJson, PAYEE, PIN, rawBlob, SALT, sampleTerms, TXID } from '../helpers.js';

const ORIGIN = 'https://pay.example';
const codeOf = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    if (e instanceof TermsError) return e.code;
    throw e;
  }
  return 'ACCEPTED';
};
const pay = (o: unknown): string => codeOf(() => decodePayLink(`v1.${rawBlob(o)}`, PIN));
const good = `v1.${rawBlob(goodJson())}`;
const goodBlob = rawBlob(goodJson());

describe('R2 links: baseline', () => {
  it('the helper JSON is a valid canonical link', () => {
    expect(decodePayLink(good, PIN)).toEqual(sampleTerms());
    expect(encodePayLink(ORIGIN, decodePayLink(good, PIN))).toBe(`${ORIGIN}/pay#${good}`);
  });
});

describe('R2 links: malformed base64url and link shape', () => {
  it('padding, standard alphabet, whitespace, percent encoding, foreign characters', () => {
    const b = goodBlob;
    for (const v of [`${b}=`, `${b}==`, `${b} `, ` ${b}`, `${b}\n`, `${b.slice(0, 10)} ${b.slice(10)}`, `${b.slice(0, 10)}+${b.slice(11)}`, `${b.slice(0, 10)}/${b.slice(11)}`, `${b}%3D`, `${b}!`, `${b}​`, b.slice(0, -1), `${b}A`, `${b}AA`, '']) {
      expect(codeOf(() => decodePayLink(`v1.${v}`, PIN)), JSON.stringify(v)).not.toBe('ACCEPTED');
    }
  });
  it('a blob whose unused trailing bits are set is rejected (one string per terms)', () => {
    // find a canonical blob whose length leaves unused bits in its last character, then set them
    let found = 0;
    for (let n = 0; n < 6; n++) {
      const blob = rawBlob(goodJson({ r: 'x'.repeat(n) }));
      if (blob.length % 4 === 0) continue;
      const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
      const last = alphabet.indexOf(blob.at(-1)!);
      const twisted = blob.slice(0, -1) + alphabet[last + 1];
      expect(decodePayLink(`v1.${blob}`, PIN).reference).toBe('x'.repeat(n));
      expect(codeOf(() => decodePayLink(`v1.${twisted}`, PIN))).not.toBe('ACCEPTED');
      found++;
    }
    expect(found).toBeGreaterThan(0);
  });
  it('extra dots, missing parts, wrong version, nested fragments', () => {
    for (const v of [`${good}.`, `v1..${goodBlob}`, `.${good}`, `${good}.x`, `${good}.${DEPOSIT}`, `v1.${goodBlob}.${DEPOSIT}.${TXID}`, 'v1', 'v1.', `v2.${goodBlob}`, `V1.${goodBlob}`, `v1 .${goodBlob}`, `v01.${goodBlob}`, goodBlob, `${ORIGIN}/pay#${good}#${good}`, `${ORIGIN}/pay?${good}`, `${ORIGIN}/pay`, `${ORIGIN}/pay#`, '#', '']) {
      expect(codeOf(() => decodePayLink(v, PIN)), JSON.stringify(v)).not.toBe('ACCEPTED');
    }
    for (const v of [good, `${good}.${DEPOSIT}`, `${good}.${DEPOSIT}.${TXID}.`, `${good}.${DEPOSIT}.${TXID}.x`, `${good}..${DEPOSIT}.${TXID}`, `${good}.${TXID}.${DEPOSIT}`]) {
      expect(codeOf(() => decodeReceiptLink(v, PIN)), JSON.stringify(v)).not.toBe('ACCEPTED');
    }
  });
  it('receipt parts: testnet or malformed deposit address, non-canonical transaction id', () => {
    for (const d of ['tmHxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', DEPOSIT.toLowerCase(), `${DEPOSIT.slice(0, -1)}4`, '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', '']) {
      expect(codeOf(() => decodeReceiptLink(`${good}.${d}.${TXID}`, PIN)), d).toBe(d === '' ? 'BAD_DEPOSIT_ADDRESS' : 'BAD_DEPOSIT_ADDRESS');
    }
    for (const t of [TXID.toUpperCase(), TXID.slice(1), `${TXID}0`, `0x${TXID}`, TXID.replace(/.$/, 'g'), '']) {
      expect(codeOf(() => decodeReceiptLink(`${good}.${DEPOSIT}.${t}`, PIN)), t).toBe('BAD_TXID');
    }
  });
});

describe('R2 links: JSON level', () => {
  const j = JSON.stringify(goodJson());
  it('duplicate keys, unknown keys, reordered keys, whitespace, escapes, BOM', () => {
    const dupAmount = j.replace('"a":', '"a":"1","a":');
    const dupPayee = j.replace('"p":', `"p":"0x1111111111111111111111111111111111111111","p":`);
    const dupAfter = j.replace(/}$/, ',"p":"0x1111111111111111111111111111111111111111"}');
    expect(JSON.parse(dupAfter).p).toBe('0x1111111111111111111111111111111111111111'); // the last duplicate wins in JSON.parse
    for (const v of [dupAmount, dupPayee, dupAfter, j.replace(/}$/, ',"x":1}'), j.replace(/}$/, ',"__proto__":{"a":"1"}}'), j.replace(/}$/, ',"constructor":1}'),
      `{"s":"${SALT}",${j.slice(1, j.lastIndexOf(',"s"'))}}`, ` ${j}`, `${j} `, `${j}\n`, j.replace('{"c":56', '{ "c":56'), j.replace('"c":56', '"c":56.0'), j.replace('"c":56', '"c":5.6e1'),
      j.replace('Invoice', '\\u0049nvoice'), `﻿${j}`, `[${j}]`, `"${goodBlob}"`, 'null', '56', '{}']) {
      expect(pay(v), v.slice(0, 60)).not.toBe('ACCEPTED');
    }
    expect(pay(dupAfter)).toBe('NON_CANONICAL');
    expect(pay(j.replace(/}$/, ',"x":1}'))).toBe('NON_CANONICAL');
    expect(pay(`﻿${j}`)).toBe('NON_CANONICAL');
  });
  it('missing keys and wrong types', () => {
    for (const k of ['c', 't', 'p', 'a', 'e', 'r', 's']) {
      const o = goodJson();
      delete o[k];
      expect(pay(o)).toBe('MISSING_FIELD');
      for (const v of [null, true, [], {}]) expect(pay(goodJson({ [k]: v })), `${k}=${JSON.stringify(v)}`).not.toBe('ACCEPTED');
    }
    expect(pay(goodJson({ c: '56' }))).toBe('BAD_CHAIN');
    expect(pay(goodJson({ c: 97 }))).toBe('BAD_CHAIN');
    expect(pay(goodJson({ c: 1 }))).toBe('BAD_CHAIN');
  });
  it('addresses: not checksummed, wrong checksum, zero payee, token outside the allow list', () => {
    expect(pay(goodJson({ p: PAYEE.toLowerCase() }))).toBe('BAD_CHECKSUM');
    expect(pay(goodJson({ p: `0x${PAYEE.slice(2).toUpperCase()}` }))).toBe('BAD_CHECKSUM');
    expect(pay(goodJson({ t: USDT_BNB.toLowerCase() }))).toBe('BAD_CHECKSUM');
    expect(pay(goodJson({ p: `0X${PAYEE.slice(2)}` }))).toBe('BAD_ADDRESS');
    expect(pay(goodJson({ p: PAYEE.slice(0, -1) }))).toBe('BAD_ADDRESS');
    expect(pay(goodJson({ p: `${PAYEE}00` }))).toBe('BAD_ADDRESS');
    expect(pay(goodJson({ p: ` ${PAYEE}` }))).toBe('BAD_ADDRESS');
    expect(pay(goodJson({ p: `${PAYEE}\n` }))).toBe('BAD_ADDRESS');
    expect(pay(goodJson({ p: 'vitalik.eth' }))).toBe('BAD_ADDRESS');
    expect(pay(goodJson({ p: NATIVE_TOKEN }))).toBe('ZERO_PAYEE');
    expect(pay(goodJson({ t: PAYEE }))).toBe('TOKEN_NOT_ALLOWED');
    // a digits-only address has no letters to checksum: it is valid in exactly one spelling
    expect(pay(goodJson({ p: '0x1111111111111111111111111111111111111111' }))).toBe('ACCEPTED');
  });
  it('amounts: huge, negative, fractional, exponent, other notations', () => {
    const max = (1n << 256n) - 1n;
    expect(pay(goodJson({ a: max.toString() }))).toBe('ACCEPTED');
    expect(pay(goodJson({ a: (max + 1n).toString() }))).toBe('BAD_AMOUNT');
    expect(pay(goodJson({ a: '9'.repeat(5000) }))).toBe('BAD_AMOUNT');
    expect(pay(goodJson({ a: '0' }))).toBe('ZERO_AMOUNT');
    expect(pay(goodJson({ a: '00' }))).toBe('ZERO_AMOUNT');
    expect(pay(goodJson({ a: '007' }))).toBe('NON_CANONICAL');
    for (const v of ['-1', '-0', '+1', '1.5', '1.0', '1e3', '1E3', '0x10', '1_000', '1,000', ' 1', '1 ', '1\n', '', '١٢٣', '１', 'NaN', 'Infinity', 1000, 1.5, -1, 1e21]) {
      expect(pay(goodJson({ a: v })), JSON.stringify(v)).toBe('BAD_AMOUNT');
    }
  });
  it('expiry: negative, zero, fractional, unsafe, string', () => {
    for (const v of [-1, 0, 1.5, 2 ** 53, 1e21, -(2 ** 31), '1798761600']) expect(pay(goodJson({ e: v })), String(v)).toBe('BAD_EXPIRY');
    expect(pay(j.replace('"e":1798761600', '"e":-0'))).toBe('BAD_EXPIRY');
    expect(pay(j.replace('"e":1798761600', '"e":1798761600.0'))).toBe('NON_CANONICAL');
    expect(pay(j.replace('"e":1798761600', '"e":1.7987616e9'))).toBe('NON_CANONICAL');
    expect(pay(j.replace('"e":1798761600', '"e":01798761600'))).toBe('BAD_JSON');
  });
  it('salt: wrong length, uppercase, missing prefix', () => {
    for (const v of [SALT.slice(0, -2), `${SALT}00`, SALT.toUpperCase(), `0x${SALT.slice(2).toUpperCase()}`, SALT.slice(2), `0x${'zz'.repeat(32)}`, '']) {
      expect(pay(goodJson({ s: v })), v).toBe('BAD_SALT');
    }
  });
  it('reference of exactly 140 and 141 bytes, single and multi byte', () => {
    const bytes = (s: string): number => new TextEncoder().encode(s).length;
    const cases: Array<[string, string]> = [
      ['a'.repeat(140), 'ACCEPTED'], ['a'.repeat(141), 'REFERENCE_TOO_LONG'],
      ['é'.repeat(70), 'ACCEPTED'], [`${'é'.repeat(70)}a`, 'REFERENCE_TOO_LONG'],
      [`${'中'.repeat(46)}ab`, 'ACCEPTED'], ['中'.repeat(47), 'REFERENCE_TOO_LONG'],
      ['\u{1f600}'.repeat(35), 'ACCEPTED'], [`${'\u{1f600}'.repeat(35)}a`, 'REFERENCE_TOO_LONG'],
      ['', 'ACCEPTED'],
    ];
    for (const [r, want] of cases) {
      expect(pay(goodJson({ r })), `${bytes(r)} bytes`).toBe(want);
      if (want === 'ACCEPTED') expect(bytes(r)).toBeLessThanOrEqual(140);
      else expect(bytes(r)).toBe(141);
    }
    // 141 UTF-16 code units but 140 bytes is impossible; 70 code units of 2-byte characters are 140 bytes: the limit is in bytes, not characters
    expect(() => validateTerms(sampleTerms({ reference: 'é'.repeat(71) }))).toThrow(/REFERENCE_TOO_LONG/);
  });
  it('lone surrogates are rejected, on decode and on encode', () => {
    expect(pay(j.replace('Invoice', '\\ud800nvoice'))).toBe('BAD_REFERENCE');
    expect(pay(j.replace('Invoice', '\\udc00\\ud800'))).toBe('BAD_REFERENCE');
    expect(codeOf(() => encodePayLink(ORIGIN, sampleTerms({ reference: 'a\ud800' })))).toBe('BAD_REFERENCE');
  });
  it('bytes that are not UTF-8 are rejected', () => {
    const bytes = new TextEncoder().encode(j);
    const bad = Uint8Array.from([...bytes.slice(0, 60), 0xff, ...bytes.slice(60)]);
    const b64 = Buffer.from(bad).toString('base64url');
    expect(codeOf(() => decodePayLink(`v1.${b64}`, PIN))).toBe('BAD_ENCODING');
  });
});

describe('R2 links: decode then encode is the identity', () => {
  const rnd = (seed: number): (() => number) => {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 2 ** 32;
    };
  };
  // Draft 2: the three references with control or separator characters ('line\nbreak\ttab'; NUL, US, DEL; U+2028 U+2029) no longer encode; they moved to the rejection test at the end.
  // Draft 3 (R3-F12): the reference with a soft hyphen and a no-break space no longer encodes; it moved to the rejection test at the end.
  const refs = ['', 'Invoice 2026-001', 'a'.repeat(140), 'café 中文 \u{1f600}', 'quote " backslash \\ slash / dot . hash # amp &', '~ { } [ ] | ^ `', 'two  spaces', 'é vs é', '<script>alert(1)</script>'];
  const withNative = { allowedTokens: TOKENS_WITH_NATIVE };
  it('for generated terms (pay and receipt links), 400 samples', () => {
    const r = rnd(20261222);
    for (let i = 0; i < 400; i++) {
      const hex = (n: number): string => Array.from({ length: n }, () => Math.floor(r() * 16).toString(16)).join('');
      const amount = r() < 0.1 ? (1n << 256n) - 1n : BigInt(`0x${hex(1 + Math.floor(r() * 63))}`) || 1n;
      const t: Terms = sampleTerms({
        token: r() < 0.5 ? USDT_BNB : NATIVE_TOKEN,
        amount,
        expiry: r() < 0.05 ? MAX_LINK_EXPIRY : BigInt(1 + Math.floor(r() * (r() < 0.1 ? 8_640_000_000_000 : 4e9))),
        reference: refs[Math.floor(r() * refs.length)]!,
        salt: `0x${hex(64)}`,
      });
      const link = encodePayLink(ORIGIN, t, withNative);
      const back = decodePayLink(link, { ...PIN, ...withNative });
      expect(back).toEqual(t);
      expect(encodePayLink(ORIGIN, back, withNative)).toBe(link);
      const rl = encodeReceiptLink(ORIGIN, { terms: t, depositAddress: DEPOSIT, zcashTxid: TXID }, withNative);
      const rb = decodeReceiptLink(rl, { ...PIN, ...withNative });
      expect(rb).toEqual({ terms: t, depositAddress: DEPOSIT, zcashTxid: TXID });
      expect(encodeReceiptLink(ORIGIN, rb, withNative)).toBe(rl);
      // with the default list (USDT only) a native-token link is refused in both directions
      if (t.token === NATIVE_TOKEN) {
        expect(codeOf(() => encodePayLink(ORIGIN, t))).toBe('TOKEN_NOT_ALLOWED');
        expect(codeOf(() => decodePayLink(link, PIN))).toBe('TOKEN_NOT_ALLOWED');
      }
    }
  }, 60_000);
  it('for mutated links: whatever still decodes re-encodes to the very same string (4000 mutations)', () => {
    const r = rnd(7);
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_=.+/ ';
    const base = encodePayLink(ORIGIN, sampleTerms());
    const start = base.indexOf('#') + 1;
    let accepted = 0;
    for (let i = 0; i < 4000; i++) {
      const chars = [...base];
      const edits = 1 + Math.floor(r() * 3);
      for (let k = 0; k < edits; k++) {
        const pos = start + Math.floor(r() * (chars.length - start));
        const op = r();
        if (op < 0.6) chars[pos] = alphabet[Math.floor(r() * alphabet.length)]!;
        else if (op < 0.8) chars.splice(pos, 1);
        else chars.splice(pos, 0, alphabet[Math.floor(r() * alphabet.length)]!);
      }
      const link = chars.join('');
      let t: Terms;
      try {
        t = decodePayLink(link, PIN);
      } catch (e) {
        expect(e).toBeInstanceOf(TermsError);
        continue;
      }
      accepted++;
      expect(encodePayLink(ORIGIN, t)).toBe(link);
    }
    // nearly every mutation must be refused; the few accepted ones are other valid canonical links (or the unchanged one)
    expect(accepted).toBeLessThan(400);
  }, 60_000);
  it('JSON-level mutations of the terms object never decode to something that encodes differently (2000 mutations)', () => {
    const r = rnd(99);
    const pool: unknown[] = [0, 1, -1, 56, 1.5, '1', '', 'x', null, true, [], {}, PAYEE, PAYEE.toLowerCase(), USDT_BNB, NATIVE_TOKEN, SALT, '25000000000000000000', 1798761600, '1798761600', 2 ** 53, 'a'.repeat(141)];
    const keys = ['c', 't', 'p', 'a', 'e', 'r', 's', 'x'];
    for (let i = 0; i < 2000; i++) {
      const o = goodJson();
      const n = 1 + Math.floor(r() * 2);
      for (let k = 0; k < n; k++) o[keys[Math.floor(r() * keys.length)]!] = pool[Math.floor(r() * pool.length)];
      const link = `${ORIGIN}/pay#v1.${rawBlob(o)}`;
      let t: Terms;
      try {
        t = decodePayLink(link, PIN);
      } catch (e) {
        expect(e).toBeInstanceOf(TermsError);
        continue;
      }
      expect(encodePayLink(ORIGIN, t)).toBe(link);
      expect(() => validateTerms(t)).not.toThrow();
    }
  }, 60_000);
});

describe('R2 links: the P2 hardening findings, now rules (SPEC section 4)', () => {
  it('invisible, control and direction-changing characters in the reference are refused, on encode and on decode', () => {
    // zero-width space, right-to-left override, NUL, a line break, directional isolates, BOM, line separator
    for (const r of ['Pay 10\u200b USDT', 'Invoice \u202e1002-6202', 'a\u0000b', 'line1\nline2', 'line\nbreak\ttab', '\u0000\u001f\u007f', '\u2066x\u2069', 'bom\ufeff', '\u2028\u2029']) {
      expect(codeOf(() => encodePayLink(ORIGIN, sampleTerms({ reference: r }))), JSON.stringify(r)).toBe('REFERENCE_HIDDEN_CHARACTER');
      expect(pay(goodJson({ r })), JSON.stringify(r)).toBe('REFERENCE_HIDDEN_CHARACTER');
      expect(codeOf(() => validateTerms(sampleTerms({ reference: r })))).toBe('REFERENCE_HIDDEN_CHARACTER');
    }
    // Draft 3 (R3-F12): the rule is stated by Unicode property, so a soft hyphen (U+00AD, a format character) and a
    // no-break space (U+00A0, a space other than U+0020) are refused too. Draft 2 accepted both.
    for (const r of ['in\u00advoice', 'soft\u00adhyphen, no-break\u00a0space', 'no-break\u00a0space']) {
      expect(codeOf(() => encodePayLink(ORIGIN, sampleTerms({ reference: r }))), JSON.stringify(r)).toBe('REFERENCE_HIDDEN_CHARACTER');
      expect(pay(goodJson({ r })), JSON.stringify(r)).toBe('REFERENCE_HIDDEN_CHARACTER');
    }
  });
  it('an expiry in the past still decodes (the flow refuses it later); one beyond the range of a JavaScript Date does not', () => {
    expect(decodePayLink(encodePayLink(ORIGIN, sampleTerms({ expiry: 1n })), PIN).expiry).toBe(1n);
    expect(decodePayLink(encodePayLink(ORIGIN, sampleTerms({ expiry: MAX_LINK_EXPIRY })), PIN).expiry).toBe(8_640_000_000_000n);
    expect(Number.isNaN(new Date(Number(MAX_LINK_EXPIRY) * 1000).getTime())).toBe(false);
    const far = BigInt(Number.MAX_SAFE_INTEGER);
    expect(codeOf(() => encodePayLink(ORIGIN, sampleTerms({ expiry: far })))).toBe('BAD_EXPIRY');
    expect(pay(goodJson({ e: Number.MAX_SAFE_INTEGER }))).toBe('BAD_EXPIRY');
    expect(pay(goodJson({ e: 8_640_000_000_001 }))).toBe('BAD_EXPIRY');
  });
  it('expiry 0 is valid terms, as in the contract and the Solidity vectors; only a link refuses it', () => {
    expect(codeOf(() => validateTerms(sampleTerms({ expiry: 0n })))).toBe('ACCEPTED');
    expect(invoiceId(sampleTerms({ expiry: 0n }), FACTORY)).toMatch(/^0x[0-9a-f]{64}$/);
    expect(codeOf(() => encodePayLink(ORIGIN, sampleTerms({ expiry: 0n })))).toBe('BAD_EXPIRY');
    expect(pay(goodJson({ e: 0 }))).toBe('BAD_EXPIRY');
  });
  it('decodePayLink looks at the path: a receipt-style path with a two-part fragment is not a pay link, and the reverse', () => {
    expect(codeOf(() => decodePayLink(`${ORIGIN}/r#${good}`, PIN))).toBe('BAD_LINK');
    expect(codeOf(() => decodeReceiptLink(`${ORIGIN}/pay#${good}.${DEPOSIT}.${TXID}`, PIN))).toBe('BAD_LINK');
    expect(codeOf(() => decodeReceiptLink(`${ORIGIN}/r#${good}`, PIN))).toBe('BAD_LINK');
    expect(codeOf(() => decodePayLink(`${ORIGIN}/pay#${good}.${DEPOSIT}.${TXID}`, PIN))).toBe('BAD_LINK');
    expect(decodePayLink(`${ORIGIN}/pay#${good}`, PIN)).toEqual(sampleTerms());
    expect(decodeReceiptLink(`${ORIGIN}/r#${good}.${DEPOSIT}.${TXID}`, PIN).depositAddress).toBe(DEPOSIT);
  });
});
