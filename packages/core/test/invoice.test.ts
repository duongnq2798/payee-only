import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { concat, getContractAddress, keccak256, type Address, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { eip1167InitCode, implementationAddress, invoiceAddress, invoiceId } from '../src/invoice.js';
import { refHash, type Terms } from '../src/terms.js';
import { FACTORY, sampleTerms, VAULT_IMPL } from './helpers.js';

const VECTORS = fileURLToPath(new URL('../../../contracts/test-vectors/invoices.json', import.meta.url));

interface Vector {
  chainId: number;
  factory: Address;
  vaultImplementation: Address;
  terms: { token: Address; payee: Address; amount: string; expiry: string; reference: string; salt: Hex };
  refHash: Hex;
  invoiceId: Hex;
  vault: Address;
}

describe.skipIf(!existsSync(VECTORS))('contracts/test-vectors/invoices.json (Solidity results)', () => {
  // Expiry can be 2^64-1, which JSON.parse would round: quote it before parsing.
  const vectors: Vector[] = existsSync(VECTORS)
    ? JSON.parse(readFileSync(VECTORS, 'utf8').replace(/("expiry"\s*:\s*)(\d+)/g, '$1"$2"'))
    : [];
  it('has vectors', () => expect(vectors.length).toBeGreaterThan(0));
  it.each(vectors.map((v, i) => [i, v] as const))('vector %i: refHash, invoiceId and vault address', (_i, v) => {
    const t: Terms = { chainId: v.chainId, ...v.terms, amount: BigInt(v.terms.amount), expiry: BigInt(v.terms.expiry) };
    expect(refHash(t)).toBe(v.refHash);
    expect(invoiceId(t, v.factory)).toBe(v.invoiceId);
    expect(invoiceAddress(t, { factory: v.factory, vaultImplementation: v.vaultImplementation })).toBe(v.vault);
  });
  it('implementation address is CREATE(factory, nonce 1) where the vectors name both', () => {
    for (const v of vectors) expect(implementationAddress(v.factory)).toBe(v.vaultImplementation);
  });
});

describe('CREATE2 formula, self-contained', () => {
  it('matches viem getContractAddress and a hand-rolled keccak(0xff ++ factory ++ salt ++ keccak(initcode))', () => {
    const t = sampleTerms();
    const salt = invoiceId(t, FACTORY);
    const init = eip1167InitCode(VAULT_IMPL);
    // OpenZeppelin Clones: 3d602d80600a3d3981f3 363d3d373d3d3d363d73 <impl> 5af43d82803e903d91602b57fd5bf3 (55 bytes)
    expect((init.length - 2) / 2).toBe(55);
    expect(init.toLowerCase()).toBe(`0x3d602d80600a3d3981f3363d3d373d3d3d363d73${VAULT_IMPL.slice(2).toLowerCase()}5af43d82803e903d91602b57fd5bf3`);
    const hand = `0x${keccak256(concat(['0xff', FACTORY, salt, keccak256(init)])).slice(26)}`;
    const viemAddr = getContractAddress({ opcode: 'CREATE2', from: FACTORY, salt, bytecode: init });
    expect(viemAddr.toLowerCase()).toBe(hand);
    expect(invoiceAddress(t, { factory: FACTORY, vaultImplementation: VAULT_IMPL })).toBe(viemAddr);
  });
  it('any changed field changes the invoice id and the address', () => {
    const base = sampleTerms();
    const addr = (t: Terms): Address => invoiceAddress(t, { factory: FACTORY, vaultImplementation: VAULT_IMPL });
    const variants: Terms[] = [
      sampleTerms({ amount: base.amount + 1n }),
      sampleTerms({ expiry: base.expiry + 1n }),
      sampleTerms({ reference: 'other' }),
      sampleTerms({ salt: `0x${'cd'.repeat(32)}` }),
      sampleTerms({ payee: '0x1111111111111111111111111111111111111111' }),
      sampleTerms({ token: '0x0000000000000000000000000000000000000000' }),
    ];
    const seen = new Set([addr(base)]);
    for (const v of variants) {
      expect(invoiceId(v, FACTORY)).not.toBe(invoiceId(base, FACTORY));
      seen.add(addr(v));
    }
    expect(seen.size).toBe(variants.length + 1);
    expect(addr(base)).not.toBe(invoiceAddress(base, { factory: '0x1111111111111111111111111111111111111111', vaultImplementation: VAULT_IMPL }));
  });
  it('implementation address is CREATE with nonce 1', () => {
    expect(implementationAddress(FACTORY)).toBe(getContractAddress({ from: FACTORY, nonce: 1n }));
    expect(implementationAddress(FACTORY)).not.toBe(getContractAddress({ from: FACTORY, nonce: 0n }));
  });
});
