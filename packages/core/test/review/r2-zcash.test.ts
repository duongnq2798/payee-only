// R2 review, check 4: the Zcash prefix parser and the Blockchair source.
// The parser must never report "zero transparent inputs" for bytes it could not read to the end of the transparent bundle.
// Updated for SPEC draft 2: the tests that pinned "CURRENT BEHAVIOUR (P2 ...)" now state the rule that replaced it.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { addressToScript, scriptToAddress } from '../../src/zcash/address.js';
import { blockchairSource, SourceError } from '../../src/zcash/sources.js';
import { parseTransparentPrefix, TruncatedTx, UnsupportedTxVersion, type TransparentPrefix } from '../../src/zcash/tx.js';
import { DEPOSIT, TXID } from '../helpers.js';

interface Fixture { label: string; txid: string; version: number; rawHex: string; compact: { transparentInputs: number; outputCount: number } }
const fixtures: Fixture[] = JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/zcash-tx.json', import.meta.url)), 'utf8'));

const V4 = '0400008085202f89';
const V5 = '050000800a27a726' + '00000000' + '00000000' + '00000000';
const V6 = '0600008098b684d8' + '00000000' + '00000000' + '00000000';
const le64 = (v: bigint): string => Array.from({ length: 8 }, (_, i) => Number((BigInt.asUintN(64, v) >> BigInt(8 * i)) & 0xffn).toString(16).padStart(2, '0')).join('');
const P2PKH = addressToScript(DEPOSIT);
const out = (value: bigint, script: string): string => `${le64(value)}${(script.length / 2).toString(16).padStart(2, '0')}${script}`;
const input = (script = ''): string => `${'ab'.repeat(32)}01000000${(script.length / 2).toString(16).padStart(2, '0')}${script}ffffffff`;
type Outcome = { ok: TransparentPrefix } | { err: unknown };
const tryParse = (h: string): Outcome => {
  try {
    return { ok: parseTransparentPrefix(h) };
  } catch (err) {
    return { err };
  }
};
const expectRefused = (h: string, label = h.slice(0, 80)): void => {
  const r = tryParse(h);
  expect('err' in r, `accepted: ${label}`).toBe(true);
  if ('err' in r) expect(r.err instanceof TruncatedTx || r.err instanceof UnsupportedTxVersion, `${label}: ${String(r.err)}`).toBe(true);
};
const plain = (p: TransparentPrefix): unknown => ({ ...p, outputs: p.outputs.map((o) => ({ ...o, valueZat: o.valueZat.toString() })) });

describe('R2 zcash: version handling', () => {
  it('v4 bundle at byte 8, v5 and v6 at byte 20', () => {
    for (const hdr of [V4, V5, V6]) {
      const p = parseTransparentPrefix(`${hdr}00` + `01${out(12345n, P2PKH)}`);
      expect(p.transparentInputs).toBe(0);
      expect(p.outputs).toEqual([{ valueZat: 12345n, scriptHex: P2PKH, address: DEPOSIT }]);
    }
    // a v4 body read with the v5 offset (and the reverse) would not give this result: swap the headers and compare
    const v4 = fixtures.find((f) => f.version === 4 && f.compact.transparentInputs === 0)!;
    const asV5 = tryParse(`050000800a27a726${v4.rawHex.slice(16)}`);
    if ('ok' in asV5) expect(plain(asV5.ok)).not.toEqual(plain(parseTransparentPrefix(v4.rawHex)));
  });
  it('unknown version groups and versions are refused, never guessed', () => {
    const body = `00` + `01${out(1n, P2PKH)}`;
    const headers: Array<[string, string]> = [
      ['v3 overwinter', '0300008070 82c403'.replace(' ', '')],
      ['v4 header with the v5 group', '040000800a27a726'],
      ['v5 header with the v4 group', '0500008085202f89' + '00'.repeat(12)],
      ['v6 header with the v5 group', '060000800a27a726' + '00'.repeat(12)],
      ['v5 header with a group one bit off', '050000800b27a726' + '00'.repeat(12)],
      ['v7', '07000080ffffffff' + '00'.repeat(12)],
      ['v0 overwintered', '0000008085202f89'],
      ['version 0x7fffffff', 'ffffffff85202f89'],
      ['v4 without the overwinter flag', '0400000085202f89'],
      ['v1 legacy', '01000000'],
      ['v2 legacy', '02000000'],
      ['v5 without the overwinter flag', '050000000a27a726' + '00'.repeat(12)],
    ];
    for (const [label, h] of headers) {
      const r = tryParse(h + body);
      expect('err' in r && r.err instanceof UnsupportedTxVersion, label).toBe(true);
    }
  });
  it('input that is not hex bytes', () => {
    for (const h of ['', '0', 'zz', `0x${V5}0000`, `${V5}0`, `${V5} 00 00`, '04000080', V4, V5.slice(0, 30), V5]) expectRefused(h);
    // surrounding whitespace and uppercase are tolerated
    expect(parseTransparentPrefix(`  ${V5.toUpperCase()}0000\n`).outputs).toEqual([]);
  });
});

describe('R2 zcash: compact sizes, counts and lengths', () => {
  it('0xfd, 0xfe and 0xff prefixes are read with the right width', () => {
    // 253 one-byte... use an output script of 253 bytes (0xfd fd00) and of 65536 bytes (0xfe 00000100)
    const s253 = '6a'.repeat(253);
    const s65536 = '6a'.repeat(65536);
    const p = parseTransparentPrefix(`${V5}00` + '02' + `${le64(1n)}fdfd00${s253}` + `${le64(2n)}fe00000100${s65536}`);
    expect(p.outputs.map((o) => [o.valueZat, o.scriptHex.length / 2, o.address])).toEqual([[1n, 253, null], [2n, 65536, null]]);
    // 0xff with a small value is not the shortest encoding (changed in draft 2: it was accepted before)
    expectRefused(`${V5}00` + `ff0100000000000000${out(7n, P2PKH)}`);
    // 0xfd as an input count: 253 inputs, all present
    const many = parseTransparentPrefix(`${V5}fdfd00${input().repeat(253)}00`);
    expect(many.transparentInputs).toBe(253);
  });
  it('a compact size cut short is refused', () => {
    for (const tail of ['fd', 'fd00', 'fe', 'fe000000', 'ff', 'ff00000000000000']) {
      expectRefused(`${V5}${tail}`);
      expectRefused(`${V5}00${tail}`);
      expectRefused(`${V5}0001${le64(1n)}${tail}`);
    }
  });
  it('counts and lengths larger than the data are refused quickly and without allocating', () => {
    const huge = ['fdffff', 'feffffff00', 'feffffffff', 'fe00000002', 'fe01000002', 'ff0000000100000000', 'ffffffffffffffff7f', 'ffffffffffffffffff', 'ff0000000000000080'];
    const t0 = performance.now();
    for (const n of huge) {
      expectRefused(`${V5}${n}`); // input count
      expectRefused(`${V5}${n}${input()}`); // input count with one real input behind it
      expectRefused(`${V5}00${n}`); // output count
      expectRefused(`${V5}00${n}${out(1n, P2PKH)}`);
      expectRefused(`${V5}01${'ab'.repeat(36)}${n}`); // input script length
      expectRefused(`${V5}0001${le64(1n)}${n}`); // output script length
      expectRefused(`${V5}0001${le64(1n)}${n}${'00'.repeat(64)}`);
      expectRefused(`${V4}${n}`);
      expectRefused(`${V4}00${n}`);
    }
    expect(performance.now() - t0).toBeLessThan(10_000);
  }, 60_000);
  it('the largest count the parser will loop over is bounded by the data, not by the count', () => {
    // 0x02000000 inputs claimed, 1 MiB of zero bytes behind it: must stop at the end of the data
    const t0 = performance.now();
    expectRefused(`${V5}fe00000002${'00'.repeat(1 << 20)}`, 'claimed 2^25 inputs');
    expect(performance.now() - t0).toBeLessThan(10_000);
  }, 60_000);
  it('one byte missing anywhere in a synthetic bundle is refused', () => {
    const full = `${V5}02${input('51')}${input('5152')}02${out(5n, P2PKH)}${out(6n, '6a0401020304')}`;
    const ref = parseTransparentPrefix(full);
    expect(ref.transparentInputs).toBe(2);
    for (let cut = 0; cut < full.length; cut += 2) expectRefused(full.slice(0, cut), `cut at ${cut / 2}`);
    expect(plain(parseTransparentPrefix(`${full}deadbeef`))).toEqual(plain(ref));
  });
});

describe('R2 zcash: every recorded mainnet transaction, every possible truncation', () => {
  it.each(fixtures.map((f) => [f.label, f] as const))('%s: a cut either throws or gives exactly the full result', (_l, f) => {
    const full = plain(parseTransparentPrefix(f.rawHex));
    let firstOk = -1;
    const limit = Math.min(f.rawHex.length, 2400);
    for (let cut = 0; cut <= limit; cut += 2) {
      const r = tryParse(f.rawHex.slice(0, cut));
      if ('ok' in r) {
        if (firstOk < 0) firstOk = cut;
        expect(plain(r.ok), `cut at byte ${cut / 2}`).toEqual(full);
      } else {
        // once the bundle is complete, a longer prefix can never fail
        expect(firstOk, `cut at byte ${cut / 2} failed after byte ${firstOk / 2} succeeded`).toBe(-1);
        expect(r.err instanceof TruncatedTx || r.err instanceof UnsupportedTxVersion).toBe(true);
      }
    }
    expect(firstOk).toBeGreaterThan(0);
    // the bundle cannot end before header + two counts
    expect(firstOk / 2).toBeGreaterThanOrEqual(f.version === 4 ? 10 : 22);
  }, 60_000);
  it('no truncation of a transaction with transparent inputs is ever reported as zero inputs', () => {
    for (const f of fixtures.filter((x) => x.compact.transparentInputs > 0)) {
      for (let cut = 0; cut <= Math.min(f.rawHex.length, 2400); cut += 2) {
        const r = tryParse(f.rawHex.slice(0, cut));
        if ('ok' in r) expect(r.ok.transparentInputs).toBe(f.compact.transparentInputs);
      }
    }
  }, 60_000);
  it('random byte damage inside the bundle: only the two documented errors, never another exception (3000 mutations)', () => {
    let s = 12345;
    const rnd = (): number => {
      s = (Math.imul(s, 1103515245) + 12345) >>> 0;
      return s / 2 ** 32;
    };
    let other = 0;
    for (let i = 0; i < 3000; i++) {
      const f = fixtures[Math.floor(rnd() * fixtures.length)]!;
      const span = Math.min(f.rawHex.length / 2, 400);
      const bytes = f.rawHex.slice(0, span * 2).match(/../g)!;
      const n = 1 + Math.floor(rnd() * 3);
      for (let k = 0; k < n; k++) bytes[Math.floor(rnd() * bytes.length)] = Math.floor(rnd() * 256).toString(16).padStart(2, '0');
      const r = tryParse(bytes.join(''));
      if ('err' in r && !(r.err instanceof TruncatedTx || r.err instanceof UnsupportedTxVersion)) other++;
      if ('ok' in r) for (const o of r.ok.outputs) expect(o.valueZat >= 0n).toBe(true);
    }
    expect(other).toBe(0);
  }, 60_000);
});

describe('R2 zcash: outputs and scripts', () => {
  it('zero outputs, with and without inputs', () => {
    expect(plain(parseTransparentPrefix(`${V5}0000`))).toEqual({ version: 5, versionGroupId: 0x26a7270a, transparentInputs: 0, outputs: [] });
    expect(parseTransparentPrefix(`${V4}01${input()}00`)).toMatchObject({ transparentInputs: 1, outputs: [] });
    // "zero inputs" needs the output count byte to exist
    expectRefused(`${V5}00`);
    expectRefused(`${V4}00`);
  });
  it('a coinbase transaction counts one transparent input (it is never reported as shielded-funded)', () => {
    const coinbaseIn = `${'00'.repeat(32)}ffffffff` + '03' + '4f7b38' + 'ffffffff';
    const p = parseTransparentPrefix(`${V5}01${coinbaseIn}01${out(625000000n, P2PKH)}`);
    expect(p.transparentInputs).toBe(1);
    expect(p.outputs[0]!.address).toBe(DEPOSIT);
  });
  it('non-standard scripts have no address and are kept as outputs', () => {
    const h20 = P2PKH.slice(6, 46);
    const scripts = [
      '', '6a', `6a14${h20}`, // empty, OP_RETURN
      `21${'02'.repeat(33)}ac`, // pay to public key
      `5121${'02'.repeat(33)}51ae`, // bare multisig
      `76a914${h20}88`, `76a914${h20}88ac00`, `76a914${h20}87ac`, `76a914${h20}88ad`, `76a915${h20}00ac`, `77a914${h20}88ac`, `76a814${h20}88ac`, // P2PKH lookalikes
      `a914${h20}88`, `a914${h20}8700`, `a915${h20}87`, `a814${h20}87`, // P2SH lookalikes
      `0014${h20}`, // a witness-style program
    ];
    for (const sc of scripts) expect(scriptToAddress(sc), sc).toBeNull();
    const p = parseTransparentPrefix(`${V5}00` + `${scripts.length.toString(16).padStart(2, '0')}${scripts.map((sc) => out(1n, sc)).join('')}`);
    expect(p.outputs).toHaveLength(scripts.length);
    expect(p.outputs.every((o) => o.address === null)).toBe(true);
  });
  it('negative output values are refused', () => {
    expectRefused(`${V5}0001${out(-1n, P2PKH)}`);
    expectRefused(`${V5}0001${'0000000000000080'}19${P2PKH}`);
  });
  it('an output above the 21 million ZEC money supply is refused, and so are non-minimal compact sizes', () => {
    expectRefused(`${V5}0001${out(2n ** 62n, P2PKH)}`);
    expectRefused(`${V5}0001${out(2_100_000_000_000_001n, P2PKH)}`);
    expect(parseTransparentPrefix(`${V5}0001${out(2_100_000_000_000_000n, P2PKH)}`).outputs[0]!.valueZat).toBe(2_100_000_000_000_000n);
    expectRefused(`${V4}0001${out(2_100_000_000_000_001n, P2PKH)}`);
    // the same count written in a longer form than needed: 0 as fd0000, 1 as fe01000000, 252 as fdfc00, 65535 as feffff0000
    expectRefused(`${V5}fd0000` + `01${out(1n, P2PKH)}`);
    expectRefused(`${V5}00` + `fe01000000${out(1n, P2PKH)}`);
    expectRefused(`${V5}00` + `fdfc00${out(1n, P2PKH).repeat(252)}`);
    expectRefused(`${V5}0001${le64(1n)}feffff0000${'6a'.repeat(65535)}`);
    // the shortest forms of the neighbouring values are read
    expect(parseTransparentPrefix(`${V5}00` + `fdfd00${out(1n, '6a').repeat(253)}`).outputs).toHaveLength(253);
    expect(parseTransparentPrefix(`${V5}0001${le64(1n)}fdffff${'6a'.repeat(65535)}`).outputs[0]!.scriptHex.length).toBe(131070);
  });
});

describe('R2 zcash: Blockchair source', () => {
  const body = (over: { tx?: Record<string, unknown>; outputs?: unknown[]; key?: string } = {}): unknown => ({
    // Draft 4 (R4-F5): a Blockchair transaction answer is read only with the service's own status code 200 (context.code).
    context: { code: 200 },
    data: {
      [over.key ?? TXID]: {
        transaction: { hash: TXID, version: 5, block_id: 3_700_000, time: '2026-12-01 00:00:00', input_count: 0, ...over.tx },
        inputs: [], // draft 3 (R3-F8): the answer must list its inputs, and as many as input_count says
        outputs: over.outputs ?? [{ recipient: DEPOSIT, value: 1_500_000 }],
      },
    },
  });
  const src = (status: number, json: unknown): ReturnType<typeof blockchairSource> =>
    blockchairSource((async () => new Response(typeof json === 'string' ? json : JSON.stringify(json), { status })) as unknown as typeof fetch);
  it('reads a well-formed answer with bigint values', async () => {
    const t = await src(200, body()).getTx(TXID);
    // draft 2 adds idCheckedFromBytes: Blockchair gives parsed fields, never bytes, so it is false
    expect(t).toEqual({ txid: TXID, version: 5, height: 3_700_000, blockTime: Date.UTC(2026, 11, 1) / 1000, transparentInputs: 0, outputs: [{ address: DEPOSIT, valueZat: 1_500_000n }], idCheckedFromBytes: false });
  });
  it('rate limits, server errors and broken bodies throw (unavailable); only 404 or an empty data set means unknown', async () => {
    for (const status of [400, 402, 429, 430, 435, 500, 503]) await expect(src(status, { data: null, context: { code: status } }).getTx(TXID)).rejects.toBeInstanceOf(SourceError);
    await expect(src(200, 'not json').getTx(TXID)).rejects.toBeInstanceOf(SourceError);
    // Draft 4 (R4-F5): with the service's own status code, so that the broken shape is what is refused.
    await expect(src(200, { data: { [TXID]: { transaction: {}, outputs: [] } }, context: { code: 200 } }).getTx(TXID)).rejects.toBeInstanceOf(SourceError);
    await expect(src(200, { data: { [TXID]: { transaction: { version: 5, input_count: 0 } } }, context: { code: 200 } }).getTx(TXID)).rejects.toBeInstanceOf(SourceError);
    await expect(src(200, body({ outputs: [{ recipient: DEPOSIT }] })).getTx(TXID)).rejects.toBeInstanceOf(SourceError);
    await expect(src(200, body({ outputs: [{ recipient: DEPOSIT, value: 1.5 }] })).getTx(TXID)).rejects.toBeInstanceOf(Error);
    expect(await src(404, {}).getTx(TXID)).toBeNull();
    // Draft 4 (R4-F5): "an empty data set means unknown" only under the service's own status code 200.
    expect(await src(200, { data: [], context: { code: 200 } }).getTx(TXID)).toBeNull();
    // an answer keyed by another transaction id is not taken for this one
    expect(await src(200, body({ key: 'ee'.repeat(32) })).getTx(TXID)).toBeNull();
    await expect(src(200, body()).getTx(TXID.toUpperCase())).rejects.toBeInstanceOf(SourceError);
  });
  it('a transaction in the mempool has no height', async () => {
    expect((await src(200, body({ tx: { block_id: -1 } })).getTx(TXID))!.height).toBeNull();
    expect((await src(200, body({ tx: { block_id: null } })).getTx(TXID))!.height).toBeNull();
  });
  it('input_count and value are range-checked: negative or fractional counts, hex, negative, empty or oversized values are refused', async () => {
    for (const input_count of [-1, 0.5, '0', null, 2 ** 53, NaN]) await expect(src(200, body({ tx: { input_count } })).getTx(TXID), String(input_count)).rejects.toBeInstanceOf(SourceError);
    for (const value of ['0x16e360', '-5', '', ' 5', '5 ', '1e3', '1.0', -5, 1.5, 2 ** 53, '2100000000000001', '99999999999999999', null, true, {}]) {
      await expect(src(200, body({ outputs: [{ recipient: DEPOSIT, value }] })).getTx(TXID), JSON.stringify(value)).rejects.toBeInstanceOf(SourceError);
    }
    // plain decimal strings and integers are read alike
    expect((await src(200, body({ outputs: [{ recipient: DEPOSIT, value: '1500000' }] })).getTx(TXID))!.outputs[0]!.valueZat).toBe(1_500_000n);
    expect((await src(200, body({ outputs: [{ recipient: DEPOSIT, value: '2100000000000000' }] })).getTx(TXID))!.outputs[0]!.valueZat).toBe(2_100_000_000_000_000n);
    for (const version of [-1, 1.5, '5', null]) await expect(src(200, body({ tx: { version } })).getTx(TXID)).rejects.toBeInstanceOf(SourceError);
    for (const block_id of [0, -2, 1.5, '3700000']) await expect(src(200, body({ tx: { block_id } })).getTx(TXID)).rejects.toBeInstanceOf(SourceError);
    // a recipient that is not a mainnet t1/t3 address is kept as an output without an address
    expect((await src(200, body({ outputs: [{ recipient: 'zs1notatransparentaddress', value: 5 }, { recipient: null, value: 6 }] })).getTx(TXID))!.outputs).toEqual([{ address: null, valueZat: 5n }, { address: null, valueZat: 6n }]);
  });
  it('the hash inside the Blockchair transaction object must equal the requested id', async () => {
    await expect(src(200, body({ tx: { hash: 'ee'.repeat(32) } })).getTx(TXID)).rejects.toThrow(/another transaction id/);
    await expect(src(200, body({ tx: { hash: undefined } })).getTx(TXID)).rejects.toBeInstanceOf(SourceError);
    await expect(src(200, body({ tx: { hash: TXID.toUpperCase() } })).getTx(TXID)).rejects.toBeInstanceOf(SourceError);
  });
});
