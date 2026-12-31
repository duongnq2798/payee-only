// R2 review, checks 3, 6 and 7: Solidity vectors with a hand-rolled encoder, unit handling, and the browser entry.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { getAddress, type Address, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { MIN_ROUTE_ZATOSHI, ZEC_DECIMALS } from '../../src/constants.js';
import { eip1167InitCode, implementationAddress, invoiceAddress, invoiceId } from '../../src/invoice.js';
import { buildQuoteRequest, validateQuoteResponse, type QuoteRequest } from '../../src/route.js';
import { refHash, type Terms } from '../../src/terms.js';
import { FACTORY, REFUND, sampleTerms, VAULT_IMPL } from '../helpers.js';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const VECTORS = join(ROOT, 'contracts/test-vectors/invoices.json');
const PREDICTED = join(ROOT, 'contracts/deployments/predicted.json');

interface Vector {
  chainId: number; factory: Address; vaultImplementation: Address;
  terms: { token: Address; payee: Address; amount: string; expiry: string; reference: string; salt: Hex };
  refHash: Hex; invoiceId: Hex; vault: Address;
}

// A second implementation that shares nothing with src/invoice.ts except keccak: plain byte concatenation.
const hexToU8 = (h: string): Uint8Array => Uint8Array.from((h.startsWith('0x') ? h.slice(2) : h).match(/../g) ?? [], (x) => parseInt(x, 16));
const u8ToHex = (u: Uint8Array): string => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');
const cat = (...parts: Uint8Array[]): Uint8Array => {
  const o = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    o.set(p, at);
    at += p.length;
  }
  return o;
};
const word = (v: bigint): Uint8Array => hexToU8(v.toString(16).padStart(64, '0'));
const addrWord = (a: string): Uint8Array => hexToU8(a.slice(2).toLowerCase().padStart(64, '0'));
const k = (u: Uint8Array): string => `0x${u8ToHex(keccak_256(u))}`;

describe('R2 invoice: Solidity vectors, recomputed by hand', () => {
  it('the vector file exists (this test must not be skipped)', () => {
    expect(existsSync(VECTORS)).toBe(true);
  });
  const vectors: Vector[] = existsSync(VECTORS) ? JSON.parse(readFileSync(VECTORS, 'utf8').replace(/("expiry"\s*:\s*)(\d+)/g, '$1"$2"')) : [];
  it('covers USDT and native, the uint256 and uint64 maxima, expiry 0, an empty and a 140-byte reference', () => {
    expect(vectors.length).toBeGreaterThanOrEqual(6);
    const has = (f: (v: Vector) => boolean): boolean => vectors.some(f);
    expect(has((v) => v.terms.token === '0x0000000000000000000000000000000000000000')).toBe(true);
    expect(has((v) => BigInt(v.terms.amount) === (1n << 256n) - 1n)).toBe(true);
    expect(has((v) => BigInt(v.terms.expiry) === (1n << 64n) - 1n)).toBe(true);
    expect(has((v) => v.terms.reference === '')).toBe(true);
    expect(has((v) => new TextEncoder().encode(v.terms.reference).length === 140)).toBe(true);
  });
  it.each(vectors.map((v, i) => [i, v] as const))('vector %i: library = Solidity = hand-rolled abi.encode / CREATE2', (_i, v) => {
    const t: Terms = { chainId: v.chainId, ...v.terms, amount: BigInt(v.terms.amount), expiry: BigInt(v.terms.expiry) };
    // library against Solidity
    expect(refHash(t)).toBe(v.refHash);
    expect(invoiceId(t, v.factory)).toBe(v.invoiceId);
    expect(invoiceAddress(t, { factory: v.factory, vaultImplementation: v.vaultImplementation })).toBe(v.vault);
    // hand-rolled against Solidity: encodePacked(bytes32 salt, bytes reference)
    const rh = k(cat(hexToU8(v.terms.salt), new TextEncoder().encode(v.terms.reference)));
    expect(rh).toBe(v.refHash);
    // abi.encode(uint256, address, address, address, uint256, uint64, bytes32): seven static 32-byte words
    const enc = cat(word(BigInt(v.chainId)), addrWord(v.factory), addrWord(v.terms.token), addrWord(v.terms.payee), word(BigInt(v.terms.amount)), word(BigInt(v.terms.expiry)), hexToU8(rh));
    expect(enc.length).toBe(7 * 32);
    const id = k(enc);
    expect(id).toBe(v.invoiceId);
    // EIP-1167 creation code as in OpenZeppelin Clones (10 + 45 = 55 bytes), then CREATE2
    const init = cat(hexToU8('3d602d80600a3d3981f3363d3d373d3d3d363d73'), hexToU8(v.vaultImplementation), hexToU8('5af43d82803e903d91602b57fd5bf3'));
    expect(init.length).toBe(55);
    expect(eip1167InitCode(v.vaultImplementation).toLowerCase()).toBe(`0x${u8ToHex(init)}`);
    const vault = `0x${k(cat(hexToU8('ff'), hexToU8(v.factory), hexToU8(id), hexToU8(k(init)))).slice(26)}`;
    expect(getAddress(vault as Address)).toBe(v.vault);
  });
  it('the vectors, the test helpers and contracts/deployments/predicted.json name the same factory and implementation', () => {
    const p = JSON.parse(readFileSync(PREDICTED, 'utf8')) as { factory: Address; vaultImplementation: Address };
    for (const v of vectors) {
      expect(v.factory).toBe(p.factory);
      expect(v.vaultImplementation).toBe(p.vaultImplementation);
    }
    expect(FACTORY).toBe(p.factory);
    expect(VAULT_IMPL).toBe(p.vaultImplementation);
    expect(implementationAddress(p.factory)).toBe(p.vaultImplementation);
  });
  it('the runtime part of the creation code is the 45-byte EIP-1167 proxy that delegates to the implementation', () => {
    const init = eip1167InitCode(VAULT_IMPL).slice(2).toLowerCase();
    expect(init.slice(0, 20)).toBe('3d602d80600a3d3981f3'); // returns the next 0x2d = 45 bytes
    const runtime = init.slice(20);
    expect(runtime.length / 2).toBe(45);
    expect(runtime).toBe(`363d3d373d3d3d363d73${VAULT_IMPL.slice(2).toLowerCase()}5af43d82803e903d91602b57fd5bf3`);
  });
  it('out-of-range values are refused by the encoder instead of being truncated into another id', () => {
    expect(() => invoiceId(sampleTerms({ expiry: 1n << 64n }), FACTORY)).toThrow();
    expect(() => invoiceId(sampleTerms({ expiry: -1n }), FACTORY)).toThrow();
    expect(() => invoiceId(sampleTerms({ amount: 1n << 256n }), FACTORY)).toThrow();
    expect(() => invoiceId(sampleTerms({ amount: -1n }), FACTORY)).toThrow();
    expect(() => invoiceId(sampleTerms({ payee: '0x1234' as Address }), FACTORY)).toThrow();
    expect(() => invoiceId(sampleTerms(), '0x1234' as Address)).toThrow();
    expect(() => refHash({ salt: '0x12', reference: '' })).toThrow(/BAD_SALT/); // refHash checks the salt length itself (it was left to validateTerms before)
  });
  it('factory and token are case-insensitive inputs to the id (same account, same id)', () => {
    const t = sampleTerms();
    expect(invoiceId(t, FACTORY.toLowerCase() as Address)).toBe(invoiceId(t, FACTORY));
  });
});

describe('R2 units: bigint end to end, no floating point', () => {
  it('amounts keep full precision through the quote request and the validated quote', () => {
    const now = Date.parse('2026-12-22T00:00:00Z');
    const amount = 123456789012345678901234567890123456789n; // far beyond 2^53
    const terms = sampleTerms({ amount, expiry: BigInt(Math.floor(now / 1000) + 600) });
    const inv = invoiceAddress(terms, { factory: FACTORY, vaultImplementation: VAULT_IMPL });
    const req: QuoteRequest = buildQuoteRequest({ terms, factory: FACTORY, vaultImplementation: VAULT_IMPL, refundTo: REFUND, dry: true, now });
    expect(req.amount).toBe('123456789012345678901234567890123456789');
    const zat = 2099999999999999n; // just under 21 million ZEC, beyond float exactness when divided by 1e8
    // Draft 2: minAmountOut is required and the context carries the current time.
    const res = { quote: { amountIn: zat.toString(), amountInFormatted: '20999999.99999999', amountOut: amount.toString(), minAmountOut: amount.toString() }, quoteRequest: { ...req } };
    const ctx = { terms, factory: FACTORY, vaultImplementation: VAULT_IMPL, now };
    const v = validateQuoteResponse(req, res, ctx);
    expect(v.amountInFormatted).toBe('20999999.99999999');
    expect(v.amountInZat).toBe(zat);
    expect(typeof v.amountInZat).toBe('bigint');
    // one zatoshi of difference between the two fields is caught (a float comparison would not see it)
    expect(() => validateQuoteResponse(req, { ...res, quote: { ...res.quote, amountInFormatted: '20999999.99999998' } }, ctx)).toThrow(/AMOUNT_IN/);
    expect(() => validateQuoteResponse(req, { ...res, quote: { ...res.quote, amountOut: (amount - 1n).toString() } }, ctx)).toThrow(/AMOUNT_OUT_TOO_LOW/);
    expect(() => validateQuoteResponse(req, { ...res, quote: { ...res.quote, minAmountOut: (amount - 1n).toString() } }, ctx)).toThrow(/AMOUNT_OUT_TOO_LOW/);
  });
  it('constants are bigint or integers', () => {
    expect(MIN_ROUTE_ZATOSHI).toBe(132000n);
    expect(ZEC_DECIMALS).toBe(8);
  });
  it('no parseFloat, toFixed or Number() on an amount anywhere in the browser entry sources', () => {
    const src = fileURLToPath(new URL('../../src/', import.meta.url));
    const files = ['bnb.ts', 'constants.ts', 'invoice.ts', 'linkability.ts', 'route.ts', 'terms.ts', 'verify.ts', 'zatoshi.ts', 'zcash/address.ts', 'zcash/first.ts', 'zcash/sources.ts', 'zcash/tx.ts'];
    const hits: string[] = [];
    for (const f of files) {
      readFileSync(join(src, f), 'utf8').split('\n').forEach((lineText, i) => {
        if (/parseFloat|toFixed|toPrecision|Math\.(round|floor|ceil|trunc)|Number\(/.test(lineText)) hits.push(`${f}:${i + 1}: ${lineText.trim()}`);
      });
    }
    // Every remaining use is a time, a block number, an enum index or a count, never an amount of money.
    const allowed = [/block\.timestamp/, /l\.args\.status/, /terms\.expiry/, /t\.expiry/, /deadlineMs/, /Math\.floor\(ms \/ 1000\)/, /Number\(big\)/];
    const unexplained = hits.filter((h) => !allowed.some((a) => a.test(h)));
    expect(unexplained).toEqual([]);
  });
});

describe('R2 entry: "." is free of Node built-ins and of the Node-only entry', () => {
  const srcDir = fileURLToPath(new URL('../../src/', import.meta.url));
  const importsOf = (file: string): string[] => {
    const text = readFileSync(file, 'utf8');
    return [...text.matchAll(/(?:import|export)\s[^;]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => (m[1] ?? m[2] ?? m[3])!);
  };
  const walk = (entry: string): { files: string[]; bare: Set<string> } => {
    const seen = new Set<string>();
    const bare = new Set<string>();
    const todo = [entry];
    while (todo.length) {
      const f = todo.pop()!;
      if (seen.has(f)) continue;
      seen.add(f);
      for (const spec of importsOf(f)) {
        if (spec.startsWith('.')) todo.push(resolve(dirname(f), spec.replace(/\.js$/, '.ts')));
        else bare.add(spec);
      }
    }
    return { files: [...seen].map((f) => relative(srcDir, f).replace(/\\/g, '/')).sort(), bare };
  };
  it('the module graph of src/index.ts stays out of src/node and imports only browser-safe packages', () => {
    const g = walk(join(srcDir, 'index.ts'));
    expect(g.files).toEqual(['bnb-nodes.ts', 'bnb.ts', 'constants.ts', 'errors.ts', 'index.ts', 'invoice.ts', 'linkability.ts', 'proof.ts', 'quote-signature.ts', 'route.ts', 'terms.ts', 'verify.ts', 'zatoshi.ts', 'zcash/address.ts', 'zcash/first.ts', 'zcash/hash.ts', 'zcash/message.ts', 'zcash/sources.ts', 'zcash/tx.ts']);
    expect([...g.bare].sort()).toEqual(['@noble/curves/secp256k1', '@noble/hashes/blake2.js', '@noble/hashes/utils.js', '@scure/base', 'viem']);
    for (const f of g.files) {
      const text = readFileSync(join(srcDir, f), 'utf8');
      expect(/\bBuffer\b|\bprocess\.|__dirname|import\.meta\.url|node:/.test(text.replace(/\/\/.*$/gm, '')), f).toBe(false);
    }
  });
  it('the Node-only code is reachable only from src/node', () => {
    const g = walk(join(srcDir, 'node/index.ts'));
    expect([...g.bare].some((b) => b.startsWith('node:') || b.startsWith('@grpc/'))).toBe(true);
    const all = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? all(join(d, n)) : [join(d, n)]));
    const outside = all(srcDir).filter((f) => !relative(srcDir, f).replace(/\\/g, '/').startsWith('node/'));
    for (const f of outside) expect(importsOf(f).filter((s) => s.startsWith('node:') || s.startsWith('@grpc/') || /(^|\/)node(\/|$)/.test(s)), f).toEqual([]);
  });
  it('the block proof is reachable only from its own entry, which is free of Node built-ins too', () => {
    const g = walk(join(srcDir, 'zcash/block.ts'));
    expect(g.files).toEqual(['constants.ts', 'errors.ts', 'zcash/address.ts', 'zcash/block.ts', 'zcash/hash.ts', 'zcash/tx.ts']);
    expect([...g.bare].sort()).toEqual(['@noble/hashes/blake2.js', '@noble/hashes/sha2.js', '@noble/hashes/utils.js', '@scure/base', 'viem']);
    const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8')) as { exports: Record<string, { import: string }> };
    expect(pkg.exports['./zcash-block']!.import).toBe('./dist/zcash/block.js');
  });
  it('package.json maps "." and "./node" to different files', () => {
    const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8')) as { exports: Record<string, { import: string }> };
    expect(pkg.exports['.']!.import).toBe('./dist/index.js');
    expect(pkg.exports['./node']!.import).toBe('./dist/node/index.js');
  });
});
