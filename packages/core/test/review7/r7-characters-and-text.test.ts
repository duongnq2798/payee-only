// Review 7 (round 3c, SPEC draft 6): the character rule of section 4 and the one function for remote values (section 7).
// Every test here documents a rule (it passes), except where its name says PINNED: that is behaviour the SPEC does not
// decide, written down so that a change is noticed. All values are SYNTHETIC. No network.
import { describe, expect, it } from 'vitest';
import { errorText, own, remoteText } from '../../src/errors.js';
import { decodePayLink, encodePayLink, hiddenCharacterIn, validateTerms } from '../../src/terms.js';
import { PIN, sampleTerms } from '../helpers.js';

/** What may never stand in an output of remoteText, written with other properties than the library's expression uses. */
const MUST_NOT_SHOW = /[\p{Bidi_Control}\p{Join_Control}\p{Variation_Selector}\p{Default_Ignorable_Code_Point}\p{C}\p{Zl}\p{Zp}\u2800]/u;
const notShown = (ch: string): boolean => (MUST_NOT_SHOW.test(ch) && !/\p{Cn}/u.test(ch)) || /\p{Default_Ignorable_Code_Point}/u.test(ch) || (/\p{White_Space}/u.test(ch) && ch !== ' ');
const anyHidden = (s: string): string[] => [...s].filter(notShown).map((c) => c.codePointAt(0)!.toString(16));
const refused = (reference: string): string | null => {
  try {
    validateTerms(sampleTerms({ reference }));
    return null;
  } catch (e) {
    return (e as { code: string }).code;
  }
};

describe('review 7, point 2: the character rule', () => {
  it('all of Unicode: every ignorable, direction, joining, variation and white-space character except U+0020 is refused and written out', () => {
    const missed: string[] = [];
    let seen = 0;
    for (let cp = 0; cp <= 0x10ffff; cp++) {
      const ch = String.fromCodePoint(cp);
      if (!notShown(ch)) continue;
      seen++;
      if (hiddenCharacterIn(ch) === null || notShown(remoteText(ch))) missed.push(cp.toString(16));
    }
    expect(missed.slice(0, 20)).toEqual([]);
    expect(seen).toBeGreaterThan(140_000); // the private use planes alone have 131,068
  }, 120_000);

  it('ordinary text of real languages is a valid reference, composed and decomposed, and survives a pay link', () => {
    const texts = [
      'Thanh toán hóa đơn số 12, tiếng Việt', 'فاتورة رقم ١٢ مُحَمَّد', 'חשבונית מס׳ 12 שָׁלוֹם', 'चालान संख्या १२ क्षत्रिय', 'ใบแจ้งหนี้เลขที่ ๑๒ น้ำ',
      '請求書 第12号 ガギグ', '发票 第12号,謝謝', '청구서 12호', 'விலைப்பட்டியல் 12', 'Facture n° 12, café', 'Счёт №12', 'Τιμολόγιο 12', 'Rechnung 12 – Größe', '€ 12.50 \u{1F600}',
    ];
    for (const t of texts) {
      for (const reference of [t.normalize('NFC'), t.normalize('NFD')]) {
        expect(refused(reference), reference).toBeNull();
        expect(remoteText(reference)).toBe(reference);
        expect(decodePayLink(encodePayLink('https://pay.example', sampleTerms({ reference })), PIN).reference).toBe(reference);
      }
    }
  });

  it('the refusal names the code point, in capital hexadecimal digits', () => {
    expect(hiddenCharacterIn('a\u00adb')).toBe('U+00AD');
    expect(hiddenCharacterIn('a\u{E007F}b\u200b')).toBe('U+E007F');
    expect(hiddenCharacterIn('a b')).toBeNull();
    expect(refused('a\u{E0041}')).toBe('REFERENCE_HIDDEN_CHARACTER');
  });

  // The next two are what the SPEC rule means in practice; the choice is the orchestrator's (reported as P2).
  it('PINNED: ordinary Japanese and French typing with U+3000, U+00A0 or U+202F is refused (the SPEC refuses every Zs other than U+0020)', () => {
    for (const t of ['山田\u3000太郎', '发票\u300012', 'Facture\u00a0: 12', 'Merci\u202f!']) expect(refused(t), t).toBe('REFERENCE_HIDDEN_CHARACTER');
  });
  it('PINNED: references that differ only by a run of spaces, or by a space at an end, are all valid; an HTML page shows them alike', () => {
    for (const t of ['Invoice 17', 'Invoice  17', ' Invoice 17', 'Invoice 17 ', ' ']) expect(refused(t), JSON.stringify(t)).toBeNull();
  });
});

describe('review 7, point 3: remoteText', () => {
  it('20,000 random texts of awkward code units: no hidden character, the length bound, and the shown part is the value', () => {
    let x = 20261223;
    const rnd = (n: number): number => (x = (Math.imul(x, 1103515245) + 12345) >>> 0) % n;
    const pool = [0x20, 0x41, 0x5c, 0xa0, 0xad, 0x61c, 0x200b, 0x202e, 0x2800, 0x3164, 0xd83d, 0xde00, 0xdb40, 0xdc41, 0xd800, 0xdfff, 0xdbff, 0xdffd, 0xe000, 0xfe0f, 0xfeff, 0xffff, 0x0a, 0x0301];
    for (let i = 0; i < 20_000; i++) {
      const n = rnd(100);
      const s = Array.from({ length: n }, () => String.fromCharCode(rnd(3) === 0 ? rnd(0x10000) : pool[rnd(pool.length)]!)).join('');
      const t = remoteText(s);
      expect(anyHidden(t), JSON.stringify(s)).toEqual([]);
      const cut = s.length > 80;
      const body = cut ? t.slice(0, t.lastIndexOf('… (')) : t;
      if (cut) expect(t.endsWith(`… (${s.length} characters)`)).toBe(true);
      if (!s.includes('\\')) {
        const back = body.replace(/\\u\{([0-9A-F]+)\}|\\u([0-9A-F]{4})/g, (_m, a: string, b: string) => String.fromCodePoint(parseInt(a ?? b, 16)));
        expect(s.startsWith(back)).toBe(true);
        expect(back.length).toBeGreaterThanOrEqual(Math.min(79, s.length));
        expect(back.length).toBeLessThanOrEqual(80);
      }
    }
  }, 120_000);

  it('a hidden character above U+FFFF is written with braces, whole, or left out whole at the cut', () => {
    expect(remoteText('a\u{E0041}b\u{100000}')).toBe('a\\u{E0041}b\\u{100000}');
    const s = `${'x'.repeat(79)}\u{E0041}y`;
    expect(remoteText(s)).toBe(`${'x'.repeat(79)}… (${s.length} characters)`);
    // a high half followed by something that is no low half is not a pair: it is on character 80 and is shown
    const t = `${'x'.repeat(79)}\ud83d\ud83d\ude00`;
    expect(remoteText(t)).toBe(`${'x'.repeat(79)}\\uD83D… (${t.length} characters)`);
  });

  it('hostile objects, symbols and proxies: a text, never an error, nothing hidden in it', () => {
    const boom = (): never => { throw new Error('\u202e'); };
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const deep: unknown[] = [];
    let at = deep;
    for (let i = 0; i < 200_000; i++) { const n: unknown[] = []; at.push(n); at = n; }
    const values: unknown[] = [
      { toString: boom }, { toJSON: boom }, { [Symbol.toPrimitive]: boom }, revoked.proxy, deep, { toJSON: () => undefined }, { toJSON: () => '\u202e\u{E0041}' },
      Symbol('\u202e'), Symbol.iterator, () => '\u202e', { '\u202e': '\u200b' }, ['\u061c'], NaN, -0, 1n << 500n, new Date(NaN),
    ];
    for (const v of values) {
      const t = remoteText(v);
      expect(typeof t).toBe('string');
      expect(anyHidden(t)).toEqual([]);
      expect(t.length).toBeLessThan(900);
      expect(anyHidden(errorText(v))).toEqual([]);
    }
    expect(remoteText(revoked.proxy)).toBe('a value that cannot be shown');
  });

  it('a text of 10 million characters costs no more than its length once', () => {
    const s = '\u202e'.repeat(10_000_000);
    const t0 = performance.now();
    expect(remoteText(s)).toBe(`${'\\u202E'.repeat(80)}… (10000000 characters)`);
    expect(performance.now() - t0).toBeLessThan(20_000);
  }, 60_000);

  it('an error of another make goes through remoteText; an error of this library is shown as written, first line only', () => {
    expect(errorText(new Error(`${'x'.repeat(90)}\nsecond`))).toBe(`${'x'.repeat(80)}… (90 characters)`);
    expect(errorText({ message: 'a\u2028b' })).toBe('a\\u2028b');
    expect(errorText(own(new Error(`${'x'.repeat(90)}\nsecond`)))).toBe('x'.repeat(90));
  });
});
