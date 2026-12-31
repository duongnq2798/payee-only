// The payer signs the receipt (docs/SPEC.md section 7.1). The keys are those of the simulated wallet: they are public.
import { secp256k1 } from '@noble/curves/secp256k1';
import { decodeProofLink, invoiceId, zcashMessageHash } from '@zecpay/core';
import { bytesToHex, hexToBytes, sha256, stringToBytes } from 'viem';
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../../src/config.js';
import { NOIR_SIGN_DECLINED } from '../../src/rules.js';
import { PAYERS } from '../../src/sim/world.js';
import { settled } from '../clock.js';
import { DEPLOYMENT, SHIELDED, TXID, TXID_2, deposit, later, recordOf, tAddress, walletError, world, type World } from './world.js';

const [A, B] = PAYERS;
const signWith = (key: string) => async (message: string): Promise<unknown> => {
  const s = secp256k1.sign(hexToBytes(zcashMessageHash(message)), sha256(stringToBytes(key), 'bytes'));
  return { signature: bytesToHex(Uint8Array.from([31 + s.recovery, ...s.toCompactRawBytes()])).slice(2), publicKey: '02', address: 'whatever the wallet says' };
};
const record = (w: World, refundTo: unknown = A.address, status = 'SUCCESS') => async (a: string): Promise<unknown> =>
  recordOf(w, a, { status, swapDetails: { originChainTxHashes: [{ hash: TXID, explorerUrl: '' }] } }, { refundTo });

/** A payment from the first account that has reached the payee. */
async function paid(change: (w: World) => void = () => {}): Promise<World> {
  const w = world();
  w.account = A.address;
  w.sign = signWith(A.key);
  w.status = record(w);
  await w.ready();
  await w.session.pay();
  w.chain.paid = w.terms.amount;
  await w.clock.advance(LIMITS.pollMs);
  expect(w.pay('sent').track.stage).toBe('settled');
  change(w);
  return w;
}
const notice = (w: World): string | null => {
  const { proof } = w.snap();
  return proof.at === 'ready' ? (proof.notice?.code ?? null) : `at ${proof.at}`;
};

describe('the payer signs the receipt', () => {
  test('is not possible before the payment has arrived', async () => {
    const w = world();
    w.account = A.address;
    w.status = record(w, A.address, 'PROCESSING');
    expect(w.snap().proof).toEqual({ at: 'none' });
    await w.ready();
    await w.session.signReceipt('');
    await w.session.pay();
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent').track.stage).toBe('converting');
    await w.session.signReceipt('');
    expect(w.snap().proof).toEqual({ at: 'none' });
    expect(w.count('wallet.sign')).toBe(0);
  });

  test('the wallet signs a text that names this request, this transaction and the note, and the link carries it', async () => {
    const texts: string[] = [];
    const w = await paid((x) => {
      const sign = x.sign;
      x.sign = (m) => (texts.push(m), sign(m));
    });
    expect(notice(w)).toBeNull();
    await w.session.signReceipt('  Order 4711 ');
    const { proof } = w.snap();
    if (proof.at !== 'signed') throw new Error(`it is ${notice(w)}`);
    expect(proof).toMatchObject({ address: A.address, note: 'Order 4711' });
    expect(texts).toEqual([`Payee Only: this payment was mine.\nRequest: ${invoiceId(w.terms, DEPLOYMENT.factory)}\nZcash transaction: ${TXID}\nNote: Order 4711`]);
    expect(decodeProofLink(proof.link, DEPLOYMENT)).toMatchObject({ receipt: { depositAddress: deposit(1), zcashTxid: TXID }, proof: { note: 'Order 4711' } });
    // The receipt link itself stays as it was, and nothing of the signature is stored.
    expect(proof.link.startsWith(`${w.pay('sent').receiptLink}.`)).toBe(true);
    expect([...w.browser.data.values()].join()).not.toContain('4711');
  });

  test('P1 nothing on the screen names the shielded address', async () => {
    const w = await paid();
    await w.session.signReceipt('');
    expect(JSON.stringify(w.snap().proof)).not.toContain(SHIELDED.slice(0, 12));
  });

  const refused: Array<[string, (w: World) => void, string]> = [
    ['another account signs nothing', (w) => (w.account = B.address), 'PROOF_OTHER_ACCOUNT'],
    ['a wallet on another network', (w) => (w.account = { chainId: 'zcash:testnet', transparent: A.address, shielded: SHIELDED }), 'WALLET_NETWORK'],
    ['no wallet', (w) => (w.walletThere = false), 'PROOF_NO_WALLET'],
    ['a wallet that does not answer for its account', (w) => (w.accountAnswer = async () => Promise.reject(walletError('Wallet is busy.', -32603))), 'PROOF_LOCKED'],
  ];
  test.each(refused)('%s: the wallet is not asked to sign', async (_name, change, code) => {
    const w = await paid(change);
    await w.session.signReceipt('');
    expect(notice(w)).toBe(code);
    expect(w.count('wallet.sign')).toBe(0);
  });

  const failed: Array<[string, World['sign'], string]> = [
    ['the payer declines', async () => Promise.reject(walletError(NOIR_SIGN_DECLINED, -32603)), 'PROOF_DECLINED'],
    ['the wallet cannot sign', async () => Promise.reject(walletError('Hardware wallets cannot sign messages', -32603)), 'PROOF_FAILED'],
    ['the signature is of another key', signWith(B.key), 'PROOF_UNUSABLE'],
    ['the wallet signed another text', async (m) => signWith(A.key)(`${m}.`), 'PROOF_UNUSABLE'],
    ['there is no signature', async () => null, 'PROOF_UNUSABLE'],
    ['the signature is no text', async () => ({ signature: 7 }), 'PROOF_UNUSABLE'],
  ];
  test.each(failed)('%s: no link is made, and it can be tried again', async (_name, sign, code) => {
    const w = await paid((x) => (x.sign = sign));
    await w.session.signReceipt('');
    expect(notice(w)).toBe(code);
    w.sign = signWith(A.key);
    await w.session.signReceipt('');
    expect(w.snap().proof.at).toBe('signed');
  });

  test.each(['x'.repeat(141), 'two\nlines', 'hidden\u200bcharacter'])('a note that no link can carry is refused before the wallet is asked (%j)', async (text) => {
    const w = await paid();
    const asked = w.calls.length;
    await w.session.signReceipt(text);
    expect(notice(w)).toBe('PROOF_NOTE');
    expect(w.calls.length).toBe(asked);
  });

  test('the reason names what is wrong with the note, and which address can sign', async () => {
    const w = await paid((x) => (x.account = B.address));
    const text = async (typed: string): Promise<string> => {
      await w.session.signReceipt(typed);
      const { proof } = w.snap();
      return proof.at === 'ready' ? (proof.notice?.text ?? '') : proof.at;
    };
    expect(await text('ế'.repeat(47))).toContain('140 bytes');
    expect(await text('a\u200bb')).toContain('cannot see');
    expect(await text('')).toContain(`${A.address.slice(0, 6)}…${A.address.slice(-4)}`);
  });

  test('a refund address that starts with t3 cannot sign, and the wallet is not asked', async () => {
    const w = world();
    w.account = A.address;
    w.status = record(w, 't3Vz22vK5z2LcKEdg16Yv4FFneEL1zg9ojd');
    await w.ready();
    await w.session.pay();
    w.chain.paid = w.terms.amount;
    await w.clock.advance(LIMITS.pollMs);
    await w.session.signReceipt('');
    expect([notice(w), w.count('wallet.sign')]).toEqual(['PROOF_CANNOT', 0]);
  });

  test('a locked wallet is asked to connect first', async () => {
    const w = await paid((x) => {
      x.account = null;
      x.connectAnswer = async () => ((x.account = A.address), { chainId: 'zcash:mainnet', transparent: A.address, shielded: SHIELDED });
    });
    const before = w.count('wallet.connect');
    await w.session.signReceipt('');
    expect([w.snap().proof.at, w.count('wallet.connect') - before]).toEqual(['signed', 1]);
  });

  test('after a reload the refund address is read again from the public record', async () => {
    const w = world();
    w.account = A.address;
    w.sign = signWith(A.key);
    w.status = async () => Promise.reject(new Error('synthetic: silent'));
    w.chain.paid = w.terms.amount;
    w.seed([{ txid: TXID }], 'settled' as never);
    w.session.start();
    await settled();
    expect(w.pay('sent').track.route.refundTo).toBeNull();
    await w.session.signReceipt('');
    expect(notice(w)).toBe('PROOF_ROUTE_UNREAD');
    w.status = record(w);
    await w.session.signReceipt('');
    expect(w.snap().proof.at).toBe('signed');
  });

  test('M12 while the wallet has the question it is asked nothing else, and what is due comes after it', async () => {
    const answer = later<unknown>();
    const w = await paid((x) => (x.sign = async (m) => (await answer.promise, signWith(A.key)(m))));
    const signing = w.session.signReceipt('');
    await settled();
    expect(w.snap()).toMatchObject({ proof: { at: 'wallet' }, walletBusy: true });
    void w.session.signReceipt('again');
    // The payment is removed, so the page wants to know the wallet again and could pay.
    expect(await w.session.forget()).toBe(true);
    w.chain.paid = 0n;
    w.session.retry();
    w.walletListeners.forEach((l) => l());
    await w.clock.advance(LIMITS.quoteRefreshMs);
    const during = w.calls.filter((c) => c.startsWith('wallet.'));
    expect(during.at(-1)).toBe('wallet.sign');
    expect(w.codes()).toContain('WALLET_BUSY');
    await w.session.pay();
    expect(w.count('wallet.send')).toBe(1);
    answer.resolve(null);
    await signing;
    await settled();
    expect(w.snap()).toMatchObject({ proof: { at: 'none' }, walletBusy: false });
    expect(w.calls.filter((c) => c.startsWith('wallet.')).length).toBeGreaterThan(during.length);
  });

  test('a transaction that may not be the payment is not signed for', async () => {
    const w = world();
    w.account = A.address;
    w.sign = signWith(A.key);
    // The wallet sent the payment again as another transaction. The route lists only that one, and no Zcash source answers.
    w.status = async () => ({ status: 'SUCCESS', swapDetails: { originChainTxHashes: [{ hash: TXID_2, explorerUrl: '' }] }, quoteResponse: { quoteRequest: { refundTo: A.address } } });
    w.zcashTx = async () => Promise.reject(new Error('synthetic: silent'));
    await w.ready();
    await w.session.pay();
    w.chain.paid = w.terms.amount;
    await w.clock.advance(LIMITS.pollMs);
    const { txid, track } = w.pay('sent');
    expect([txid, track.stage, track.certain]).toEqual([TXID, 'settled', false]);
    expect(w.snap().proof).toEqual({ at: 'none' });
    await w.session.signReceipt('');
    expect(w.count('wallet.sign')).toBe(0);
  });

  test('a signature belongs to its payment: the next one of the same request starts without', async () => {
    const w = await paid();
    await w.session.signReceipt('');
    expect(w.snap().proof.at).toBe('signed');
    await w.session.forget();
    expect(w.snap().proof).toEqual({ at: 'none' });
  });

  test('an account that was never part of this payment cannot sign', async () => {
    const w = await paid((x) => (x.account = tAddress(3)));
    await w.session.signReceipt('');
    expect(notice(w)).toBe('PROOF_OTHER_ACCOUNT');
  });
});
