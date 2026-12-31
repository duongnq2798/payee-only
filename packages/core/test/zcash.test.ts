import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { addressToScript, isMainnetTransparentAddress, looksLikeShieldedAddress, scriptToAddress } from '../src/zcash/address.js';
import { parseTransparentPrefix, TruncatedTx, UnsupportedTxVersion } from '../src/zcash/tx.js';

interface Fixture {
  label: string;
  txid: string;
  height: number;
  version: number;
  rawHex: string;
  compact: { transparentInputs: number; outputCount: number; outputs: Array<{ valueZat: string; scriptHex: string | null }> | null };
  spikeAddresses: string[] | null;
}
const fixtures: Fixture[] = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/zcash-tx.json', import.meta.url)), 'utf8'));

describe('fixtures cover every version', () => {
  it('has v4, v5 and v6 with and without transparent inputs', () => {
    expect(new Set(fixtures.map((f) => f.version))).toEqual(new Set([4, 5, 6]));
    for (const v of [4, 5, 6]) {
      expect(fixtures.some((f) => f.version === v && f.compact.transparentInputs === 0)).toBe(true);
    }
  });
});

describe('parseTransparentPrefix agrees with the recorded lightwalletd compact data', () => {
  it.each(fixtures.map((f) => [f.label, f] as const))('%s', (_l, f) => {
    const p = parseTransparentPrefix(f.rawHex);
    expect(p.version).toBe(f.version);
    expect(p.transparentInputs).toBe(f.compact.transparentInputs);
    expect(p.outputs.length).toBe(f.compact.outputCount);
    if (f.compact.outputs) {
      f.compact.outputs.forEach((c, i) => {
        expect(p.outputs[i]!.valueZat).toBe(BigInt(c.valueZat));
        if (c.scriptHex) expect(p.outputs[i]!.scriptHex).toBe(c.scriptHex);
      });
    }
    // addresses recorded by the independent spike parser (bs58check); '(OP_RETURN)' means non-standard here
    if (f.spikeAddresses) expect(p.outputs.map((o) => o.address ?? '(OP_RETURN)')).toEqual(f.spikeAddresses);
  });
  it('reads the version group of each version', () => {
    const g = (v: number): number => parseTransparentPrefix(fixtures.find((f) => f.version === v)!.rawHex).versionGroupId;
    expect(g(4)).toBe(0x892f2085);
    expect(g(5)).toBe(0x26a7270a);
    expect(g(6)).toBe(0xd884b698);
  });
});

describe('parseTransparentPrefix rejects what it cannot read', () => {
  const v5 = fixtures.find((f) => f.version === 5 && f.compact.transparentInputs === 1)!.rawHex;
  const patchGroup = (hex: string, group: string): string => hex.slice(0, 8) + group + hex.slice(16);
  it('unknown version group', () => {
    expect(() => parseTransparentPrefix(patchGroup(v5, '01020304'))).toThrow(UnsupportedTxVersion);
    // a v5 header carrying the v6 group (and the reverse) is not guessed either
    expect(() => parseTransparentPrefix(patchGroup(v5, '98b684d8'))).toThrow(UnsupportedTxVersion);
  });
  it('unknown version number and non-overwintered transactions', () => {
    expect(() => parseTransparentPrefix(`07000080${v5.slice(8)}`)).toThrow(UnsupportedTxVersion);
    expect(() => parseTransparentPrefix(`01000000${v5.slice(8)}`)).toThrow(UnsupportedTxVersion);
  });
  it('truncated input, at every cut inside the transparent bundle', () => {
    for (const f of fixtures) {
      const full = parseTransparentPrefix(f.rawHex);
      expect(full.outputs.length).toBeGreaterThan(0);
    }
    const small = fixtures.find((f) => f.rawHex.length < 1000 && f.version === 5)!.rawHex;
    for (let cut = 0; cut < 120 && cut * 2 < small.length; cut += 1) {
      const t = small.slice(0, cut * 2);
      // either the header is cut (truncated) or a bundle field is: never a silent result with fewer outputs
      let err: unknown;
      let res;
      try {
        res = parseTransparentPrefix(t);
      } catch (e) {
        err = e;
      }
      if (res) {
        // a cut after the last transparent output is still a complete prefix
        expect(res.outputs.length).toBe(parseTransparentPrefix(small).outputs.length);
      } else {
        expect(err instanceof TruncatedTx || err instanceof UnsupportedTxVersion).toBe(true);
      }
    }
    expect(() => parseTransparentPrefix('')).toThrow(TruncatedTx);
    expect(() => parseTransparentPrefix('0400008085202f')).toThrow(TruncatedTx);
    expect(() => parseTransparentPrefix(small.slice(0, 60))).toThrow(TruncatedTx);
    expect(() => parseTransparentPrefix('zz')).toThrow(TruncatedTx);
  });
  it('an absurd input count is rejected, not looped over', () => {
    const hdr = '050000800a27a726' + '00000000' + '00000000' + '00000000';
    expect(() => parseTransparentPrefix(hdr + 'feffffffff')).toThrow(TruncatedTx);
  });
});

describe('addresses', () => {
  const p2pkh = 't1SmWZNNQBAAKCz45GwLbwhboGYNrHVpVJv';
  const p2sh = 't3PhSoyT2TiwCFrWWSezMunsanvVbxXXZAw';
  it('validates mainnet t1 and t3 with checksum', () => {
    expect(isMainnetTransparentAddress(p2pkh)).toBe(true);
    expect(isMainnetTransparentAddress(p2sh)).toBe(true);
    expect(isMainnetTransparentAddress(`${p2pkh.slice(0, -1)}W`)).toBe(false); // bad checksum
    expect(isMainnetTransparentAddress('tmHxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx')).toBe(false);
    expect(isMainnetTransparentAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8')).toBe(false);
    expect(isMainnetTransparentAddress('')).toBe(false);
    expect(isMainnetTransparentAddress('t1ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ')).toBe(false);
  });
  it('knows the form of a shielded mainnet address, and no more than the form', () => {
    for (const a of ['u1synthetic0', 'zs1synthetic0']) expect(looksLikeShieldedAddress(a)).toBe(true);
    for (const a of ['u1', 'utest1synthetic', 'tu1synthetic', 'U1SYNTHETIC', 'u1synthetic ', 'u1synthetic\n', 'u1syn-thetic', p2pkh, '', null, 7, ['u1synthetic']]) expect(looksLikeShieldedAddress(a)).toBe(false);
  });
  it('script <-> address round trip for P2PKH and P2SH', () => {
    for (const a of [p2pkh, p2sh]) {
      const s = addressToScript(a);
      expect(scriptToAddress(s)).toBe(a);
    }
    expect(addressToScript(p2pkh)).toMatch(/^76a914[0-9a-f]{40}88ac$/);
    expect(addressToScript(p2sh)).toMatch(/^a914[0-9a-f]{40}87$/);
    expect(() => addressToScript('t1nope')).toThrow();
  });
  it('non-standard scripts have no address', () => {
    expect(scriptToAddress('6a20' + '00'.repeat(32))).toBeNull();
    expect(scriptToAddress('')).toBeNull();
    expect(scriptToAddress('76a914' + '00'.repeat(20) + '88')).toBeNull();
  });
});
