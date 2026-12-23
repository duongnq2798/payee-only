import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getAddress, type Address, type Hex } from 'viem';
import { base64urlnopad } from '@scure/base';
import { NATIVE_TOKEN, USDT_BNB } from '../src/constants.js';
import { invoiceAddress } from '../src/invoice.js';
import type { Terms } from '../src/terms.js';
import { scriptToAddress } from '../src/zcash/address.js';

/** Repository root, for the files other packages own (contract ABIs, deployment prediction, test vectors). */
export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** The pinned deployment. Tests never hard-code the factory: they read the committed prediction. */
export const PREDICTED = JSON.parse(readFileSync(`${REPO_ROOT}contracts/deployments/predicted.json`, 'utf8')) as { chainId: number; factory: Address; vaultImplementation: Address };
export const FACTORY: Address = getAddress(PREDICTED.factory);
export const VAULT_IMPL: Address = getAddress(PREDICTED.vaultImplementation);
/** The pinned deployment, as the link decoders and the quote functions require it. */
export const PIN = { factory: FACTORY, vaultImplementation: VAULT_IMPL } as const;
export const PAYEE: Address = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
export const SALT: Hex = `0x${'ab'.repeat(32)}`;
/** A mainnet t1 address whose hash160 is the first 20 bytes of the SHA-256 of a label: SYNTHETIC, no key is known for it. */
export const syntheticAddress = (label: string): string => scriptToAddress(`76a914${createHash('sha256').update(label).digest('hex').slice(0, 40)}88ac`)!;
/** The deposit address of test/fixtures/route-quote-synthetic.json, and of the SIMULATED records of most tests. */
export const DEPOSIT = syntheticAddress('synthetic fixture: route deposit address');
export const REFUND = 't1SmWZNNQBAAKCz45GwLbwhboGYNrHVpVJv';
export const TXID = '607dfdb0cad75a764d4bc1e9d1f166fbfc2b5a07ff53790228e61bd44072fb55';

export function sampleTerms(over: Partial<Terms> = {}): Terms {
  return { chainId: 56, token: USDT_BNB, payee: PAYEE, amount: 25_000_000_000_000_000_000n, expiry: 1798761600n, reference: 'Invoice 2026-001', salt: SALT, ...over };
}
export const nativeTerms = (over: Partial<Terms> = {}): Terms => sampleTerms({ token: NATIVE_TOKEN, amount: 500_000_000_000_000_000n, ...over });

// The SYNTHETIC route quote (test/fixtures/route-quote-synthetic.json): what it was made for. It is not an answer of the
// route. Its terms are those of vector 1 of contracts/test-vectors/invoices.json.
export const SYN_TERMS: Terms = sampleTerms({ payee: getAddress('0x1111111111111111111111111111111111111111'), salt: `0x${'00'.repeat(31)}01` });
export const SYN_INVOICE: Address = invoiceAddress(SYN_TERMS, PIN);
/** The time the request was built; its deadline is two hours later, the quote deadline three days and two hours later. */
export const SYN_NOW = Date.parse('2026-12-01T12:00:00.000Z');
export const SYN_AMOUNT_IN = 4_321_005n;

/** Builds a link blob from an arbitrary object, for malformed-input tests. */
export const rawBlob = (o: unknown): string => base64urlnopad.encode(new TextEncoder().encode(typeof o === 'string' ? o : JSON.stringify(o)));
export const goodJson = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  c: 56, t: USDT_BNB, p: PAYEE, a: '25000000000000000000', e: 1798761600, r: 'Invoice 2026-001', s: SALT, ...over,
});
