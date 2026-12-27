import { sign } from 'viem/accounts';
import { describe, expect, it } from 'vitest';
import { checkPayerProof, decodeProofLink, encodeProofLink, payerProofMessage, proofNoteProblem, type PayerProof } from '../src/proof.js';
import { TermsError, decodePayLink, decodeReceiptLink, encodePayLink, encodeReceiptLink, type ReceiptLinkData } from '../src/terms.js';
import { zcashMessageHash, zcashMessageSigner } from '../src/zcash/message.js';
import { DEPOSIT, FACTORY, PIN, REFUND, TXID, sampleTerms, syntheticAddress } from './helpers.js';

const ORIGIN = 'https://pay.example';
const receipt: ReceiptLinkData = { terms: sampleTerms(), depositAddress: DEPOSIT, zcashTxid: TXID };
/** Test keys that everybody can read here. The address of KEY 1 is the well-known one of the secret number 1. */
const KEY = `0x${'0'.repeat(63)}1` as const;
const OTHER_KEY = `0x${'0'.repeat(63)}2` as const;
/** Base58Check of 0x1cb8 and hash160 of the compressed generator point (751e76e8199196d454941c45d1b3a323f1433bd6). */
const ADDRESS = 't1UYsZVJkLPeMjxEtACvSxfWuNmddpWfxzs';

/** As zcashd and Noir Wallet write it: header, r, s. */
async function signed(message: string, key: `0x${string}` = KEY, base = 31): Promise<string> {
  const { r, s, yParity } = await sign({ hash: zcashMessageHash(message), privateKey: key });
  return (base + (yParity as number)).toString(16) + r.slice(2).padStart(64, '0') + s.slice(2).padStart(64, '0');
}
const proofOf = async (note: string, key?: `0x${string}`): Promise<PayerProof> => ({ note, signature: await signed(payerProofMessage(receipt, note, FACTORY), key) });
const check = (proof: PayerProof, over: Partial<ReceiptLinkData> = {}, refundTo: unknown = ADDRESS) => checkPayerProof({ receipt: { ...receipt, ...over }, proof, factory: FACTORY, refundTo });
const codeOf = (f: () => unknown): string => {
  try {
    f();
    return 'no error';
  } catch (e) {
    return e instanceof TermsError ? e.code : String(e);
  }
};

describe('a signed message of a transparent address', () => {
  it('names the address of the key, for messages of every length', async () => {
    for (const m of ['', 'a', 'Noir Wallet\nSignature test 🔐', 'x'.repeat(252), 'x'.repeat(253), 'x'.repeat(70)]) {
      expect(await zcashMessageSigner(m, await signed(m))).toBe(ADDRESS);
      expect(await zcashMessageSigner(m, await signed(m, KEY, 27))).toBe(ADDRESS);
    }
  });
  it('names another address for another text, and none for what is no signature', async () => {
    const s = await signed('a');
    expect(await zcashMessageSigner('b', s)).not.toBe(ADDRESS);
    for (const bad of ['', s.slice(2), `${s}00`, s.toUpperCase().replace(/^../, '1F'), `00${s.slice(2)}`, `23${s.slice(2)}`, `21${s.slice(2)}`, `1f${'0'.repeat(128)}`, `1f${'f'.repeat(128)}`]) {
      expect(await zcashMessageSigner('a', bad)).toBe(null);
    }
    expect(await zcashMessageSigner('a', 5 as unknown as string)).toBe(null);
  });
});

describe('the proof of the payer', () => {
  it('has a text that names the request, the transaction and the note', () => {
    expect(payerProofMessage(receipt, 'Order 1042', FACTORY)).toMatch(new RegExp(`^Payee Only: this payment was mine\\.\\nRequest: 0x[0-9a-f]{64}\\nZcash transaction: ${TXID}\\nNote: Order 1042$`));
    expect(payerProofMessage(receipt, '', FACTORY)).toMatch(new RegExp(`\\nZcash transaction: ${TXID}$`));
  });
  it('is signed when the refund address of the record signed it', async () => {
    for (const note of ['', 'Order 1042', 'Bàn số 5']) expect(await check(await proofOf(note))).toEqual({ at: 'signed', address: ADDRESS });
  });
  it('has another text for every note, so that nobody can add one to a signed link', async () => {
    const proof = await proofOf('');
    for (const note of ['(none)', 'none', 'x']) expect(await check({ ...proof, note })).toEqual({ at: 'other' });
  });
  it('is of no use for anything else', async () => {
    const proof = await proofOf('Order 1042');
    expect(await check(await proofOf('Order 1042', OTHER_KEY))).toEqual({ at: 'other' });
    expect(await check({ ...proof, note: 'Order 1043' })).toEqual({ at: 'other' });
    expect(await check(proof, { zcashTxid: 'ab'.repeat(32) })).toEqual({ at: 'other' });
    expect(await check(proof, { terms: sampleTerms({ amount: 1n }) })).toEqual({ at: 'other' });
    expect(await check(proof, {}, REFUND)).toEqual({ at: 'other' });
    expect(await checkPayerProof({ receipt, proof, factory: PIN.vaultImplementation, refundTo: ADDRESS })).toEqual({ at: 'other' });
    expect(await check({ ...proof, note: 'two\nlines' })).toEqual({ at: 'other' });
  });
  it('says nothing without a refund address that can sign', async () => {
    const proof = await proofOf('');
    for (const to of [null, 5, '', 'u1abc', 't1bad', 't3Vz22vK5z2LcKEdg16Yv4FFneEL1zg9ojd', syntheticAddress('x').replace(/.$/, '1')]) expect((await check(proof, {}, to)).at).toBe('unknown');
  });
  it('refuses a note that a reader could not see as it is', () => {
    expect(['', 'ok', 'a'.repeat(140)].map(proofNoteProblem)).toEqual([null, null, null]);
    expect([' a', 'a ', '\ud800'].map(proofNoteProblem)).toEqual(['BAD_TEXT', 'BAD_TEXT', 'BAD_TEXT']);
    expect(['a\nb', 'a\u202eb', 'a\u200bb'].map(proofNoteProblem)).toEqual(['HIDDEN_CHARACTER', 'HIDDEN_CHARACTER', 'HIDDEN_CHARACTER']);
    expect(['a'.repeat(141), 'ế'.repeat(47)].map(proofNoteProblem)).toEqual(['TOO_LONG', 'TOO_LONG']);
    expect(codeOf(() => payerProofMessage(receipt, 'a\nb', FACTORY))).toBe('BAD_PROOF');
  });
});

describe('the link of a signed receipt', () => {
  it('round trips, and a plain receipt link is read as well', async () => {
    for (const note of ['', 'Bàn số 5']) {
      const proof = await proofOf(note);
      const link = encodeProofLink(ORIGIN, receipt, proof, PIN);
      expect(link.startsWith(`${encodeReceiptLink(ORIGIN, receipt, PIN)}.`)).toBe(true);
      for (const form of [link, link.slice(link.indexOf('#')), link.slice(link.indexOf('#') + 1)]) expect(decodeProofLink(form, PIN)).toEqual({ receipt, proof });
    }
    expect(decodeProofLink(encodeReceiptLink(ORIGIN, receipt, PIN), PIN)).toEqual({ receipt, proof: null });
  });
  it('is no pay link and no receipt link for the older readers', async () => {
    const link = encodeProofLink(ORIGIN, receipt, await proofOf('x'), PIN);
    expect(codeOf(() => decodeReceiptLink(link, PIN))).toBe('BAD_LINK');
    expect(codeOf(() => decodePayLink(link, PIN))).toBe('BAD_LINK');
    expect(codeOf(() => decodeProofLink(encodePayLink(ORIGIN, sampleTerms(), PIN), PIN))).toBe('BAD_LINK');
  });
  it('never ends in a character that a chat takes for the end of a sentence', async () => {
    for (const note of ['', 'OK?', 'a>>', '?', 'Order 1042.']) expect(encodeProofLink(ORIGIN, receipt, await proofOf(note), PIN)).toMatch(/[A-Za-z0-9]$/);
  });
  it('refuses a damaged signature or note', async () => {
    const plain = encodeReceiptLink(ORIGIN, receipt, PIN);
    const [, signature] = encodeProofLink(ORIGIN, receipt, await proofOf('x'), PIN).slice(plain.length + 1).split('.') as [string, string];
    for (const tail of ['.', '..', `.${signature.slice(4)}`, `.eA.${signature.slice(4)}`, `..${signature}`, `.${signature}.`, `.!.${signature}`, `.YQo.${signature}`, `._w.${signature}`, `.${signature}.eA`]) expect(codeOf(() => decodeProofLink(plain + tail, PIN)), tail).toBe('BAD_PROOF');
    expect(codeOf(() => decodeProofLink(`${plain}.eA.eA.${signature}`, PIN))).toBe('BAD_LINK');
    expect(codeOf(() => decodeProofLink(null as unknown as string, PIN))).toBe('BAD_LINK');
    expect(codeOf(() => encodeProofLink(ORIGIN, receipt, { note: '', signature: 'zz' }, PIN))).toBe('BAD_PROOF');
  });
});
