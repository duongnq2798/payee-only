import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getAddress, type Address, type Hex } from 'viem';
import { base64urlnopad } from '@scure/base';
import { NATIVE_TOKEN, USDT_BNB } from '../src/constants.js';
import type { Terms } from '../src/terms.js';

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
export const DEPOSIT = 't1LFZPC9XRNnLjsSnGaW56SNdf4iGzhi4wr';
export const REFUND = 't1SmWZNNQBAAKCz45GwLbwhboGYNrHVpVJv';
export const TXID = '607dfdb0cad75a764d4bc1e9d1f166fbfc2b5a07ff53790228e61bd44072fb55';

export function sampleTerms(over: Partial<Terms> = {}): Terms {
  return { chainId: 56, token: USDT_BNB, payee: PAYEE, amount: 25_000_000_000_000_000_000n, expiry: 1798761600n, reference: 'Invoice 2026-001', salt: SALT, ...over };
}
export const nativeTerms = (over: Partial<Terms> = {}): Terms => sampleTerms({ token: NATIVE_TOKEN, amount: 500_000_000_000_000_000n, ...over });

/** Builds a link blob from an arbitrary object, for malformed-input tests. */
export const rawBlob = (o: unknown): string => base64urlnopad.encode(new TextEncoder().encode(typeof o === 'string' ? o : JSON.stringify(o)));
export const goodJson = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  c: 56, t: USDT_BNB, p: PAYEE, a: '25000000000000000000', e: 1798761600, r: 'Invoice 2026-001', s: SALT, ...over,
});
