// A browser loads the arithmetic of signatures only when somebody checks one. Without it there is no answer about the signer.
import { expect, it, vi } from 'vitest';
import { checkPayerProof } from '../src/proof.js';
import { zcashMessageSigner } from '../src/zcash/message.js';
import { DEPOSIT, FACTORY, REFUND, TXID, sampleTerms } from './helpers.js';

vi.mock('@noble/curves/secp256k1', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

it('a signature that cannot be computed here is not called the signature of another', async () => {
  const signature = `1f${'11'.repeat(64)}`;
  await expect(zcashMessageSigner('a', signature)).rejects.toThrow();
  expect(await checkPayerProof({ receipt: { terms: sampleTerms(), depositAddress: DEPOSIT, zcashTxid: TXID }, proof: { note: '', signature }, factory: FACTORY, refundTo: REFUND })).toEqual({ at: 'unknown' });
});
