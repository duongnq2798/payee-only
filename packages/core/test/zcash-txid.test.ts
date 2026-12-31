// The id of a transaction, recomputed from its bytes (SPEC section 7): official test vectors of Zcash for versions 5, 6
// and 7, the transactions of spike 05, and the four real payments made with this app. No network.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { SourceError, browserZcashSources, payerZcashSources, txInfoFromRaw, txInfoProblem, type ZcashTxInfo } from '../src/zcash/sources.js';
import { TruncatedTx, UnsupportedTxVersion, glanceTx, parseTransparentPrefix, parseTx } from '../src/zcash/tx.js';

const read = (name: string): any => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const hexOf = (b64: string): string => Buffer.from(b64, 'base64').toString('hex');
interface Vector { file: string; vector: string; version: number; txid: string; transparentInputs: number; outputs: number; sapling: [number, number]; orchard: number; ironwood: number; raw: string }
const vectors = read('zcash-txid-vectors.json').vectors as Vector[];
const recorded = read('zcash-tx.json') as Array<{ label: string; txid: string; version: number; height: number; rawHex: string; compact: { transparentInputs: number; outputCount: number } }>;
const payments = read('zcash-payments.json').payments as Array<{ txid: string; height: number; raw: string }>;
const PAYMENT = { ...(payments[0] as (typeof payments)[number]), rawHex: hexOf((payments[0] as (typeof payments)[number]).raw) };
const info = (txid: string, rawHex: string, height: number | null = null): ZcashTxInfo => txInfoFromRaw({ source: 't', txid, rawHex, height, blockTime: null });
/** The bytes with one bit of the byte at `at` turned. */
const turned = (rawHex: string, at: number): string => rawHex.slice(0, at * 2) + (parseInt(rawHex.slice(at * 2, at * 2 + 2), 16) ^ 1).toString(16).padStart(2, '0') + rawHex.slice(at * 2 + 2);

describe('parseTx recomputes the id', () => {
  it.each(vectors.map((v) => [`version ${v.version}, ${v.file} ${v.vector}`, v] as const))('official vector: %s', (_, v) => {
    expect(parseTx(hexOf(v.raw))).toMatchObject({ version: v.version, txid: v.txid, transparentInputs: v.transparentInputs });
    expect(parseTx(hexOf(v.raw)).outputs).toHaveLength(v.outputs);
  });
  it('the vectors hold every part in every version that has it', () => {
    for (const version of [5, 6, 7]) {
      const of = vectors.filter((v) => v.version === version);
      for (const has of [(v: Vector) => v.sapling[0] > 0, (v: Vector) => v.sapling[1] > 0, (v: Vector) => v.orchard > 0, (v: Vector) => v.transparentInputs > 0, (v: Vector) => v.outputs > 0]) expect(of.some(has), `${version} ${has}`).toBe(true);
      expect(of.some((v) => v.ironwood > 0)).toBe(version > 5);
    }
  });
  it.each(recorded.map((t) => [t.label, t] as const))('real transaction: %s', (_, t) => {
    expect(parseTx(t.rawHex)).toMatchObject({ version: t.version, txid: t.txid, transparentInputs: t.compact.transparentInputs });
    expect(parseTx(t.rawHex).outputs).toEqual(parseTransparentPrefix(t.rawHex).outputs);
  });
  it('the real payments made with this app', () => {
    for (const p of payments) expect(info(p.txid, hexOf(p.raw), p.height)).toMatchObject({ txid: p.txid, version: 6, transparentInputs: 0, outputs: [{}], idCheckedFromBytes: true });
  });
  it('the height of the block, from a coinbase only', () => {
    expect(vectors.filter((v) => parseTx(hexOf(v.raw)).coinbaseHeight !== null).map((v) => v.vector)).toEqual(['coinbase_signals']);
  });
  it('post-quantum inputs count as transparent inputs', () => {
    expect(parseTx(hexOf(vectors.find((v) => v.vector === 'pq_mixed')!.raw)).transparentInputs).toBe(5);
  });
});

describe('a source cannot give other bytes for an id', () => {
  it('every bit of a real payment: another id, no transaction, or a part that the id does not commit to', () => {
    // 9200 bytes: the anchor stands at 1709 to 1740; from 1744 on proof and signatures, behind the length of the proof
    const same: number[] = [];
    for (let at = 0; at < PAYMENT.rawHex.length / 2; at += 1) {
      if (at > 1800 && at < 9000 && at % 50 !== 0) continue; // deep inside the proof a sample is enough
      try {
        if (parseTx(turned(PAYMENT.rawHex, at)).txid === PAYMENT.txid) same.push(at);
      } catch (e) {
        expect(e instanceof TruncatedTx || e instanceof UnsupportedTxVersion, String(e)).toBe(true);
      }
    }
    expect(same.filter((at) => at < 1744)).toEqual(Array.from({ length: 32 }, (_, i) => 1709 + i));
    expect(same.filter((at) => at >= 1744).length).toBeGreaterThan(300);
  });
  it.each([
    ['another amount', turned(PAYMENT.rawHex, 22)],
    ['another receiver', turned(PAYMENT.rawHex, 40)],
    ['an input that the source would rather not show', `${PAYMENT.rawHex.slice(0, 40)}01${'11'.repeat(36)}00ffffffff${PAYMENT.rawHex.slice(42)}`],
    ['a hidden shielded action', turned(PAYMENT.rawHex, 100)],
  ])('%s is refused', (_, rawHex) => {
    expect(parseTx(rawHex).txid).not.toBe(PAYMENT.txid);
    expect(() => info(PAYMENT.txid, rawHex)).toThrow(/do not hash to the requested transaction id/);
  });
  it('a transaction with a transparent input whose input is left out is refused', () => {
    const t = recorded.find((x) => x.label === 'v6 transparent inputs, two outputs')!;
    const nin = parseTx(t.rawHex).transparentInputs;
    expect(nin).toBeGreaterThan(0);
    let end = 42; // header 20 bytes, count 1 byte, in hex characters
    for (let i = 0; i < nin; i++) end += 72 + 2 + parseInt(t.rawHex.slice(end + 72, end + 74), 16) * 2 + 8;
    const without = `${t.rawHex.slice(0, 40)}00${t.rawHex.slice(end)}`;
    expect(parseTx(without).transparentInputs).toBe(0);
    expect(() => info(t.txid, without)).toThrow(/do not hash/);
  });
  const each = [...recorded.map((t) => ({ name: t.label, txid: t.txid, rawHex: t.rawHex })), ...vectors.map((v) => ({ name: `${v.version} ${v.vector}`, txid: v.txid, rawHex: hexOf(v.raw) }))];
  it('bytes cut off anywhere, or with something behind the end, are refused in every version', () => {
    for (const { name, txid, rawHex } of each) {
      const total = rawHex.length / 2;
      for (const keep of [total - 1, total - 64, Math.floor(total / 2), 100, 21]) if (keep < total && keep > 0) expect(() => info(txid, rawHex.slice(0, keep * 2)), `${name}, ${keep} bytes`).toThrow(SourceError);
      for (const extra of ['00', 'ff', '00'.repeat(50)]) expect(() => info(txid, rawHex + extra), `${name} and more`).toThrow(/byte\(s\) follow the end/);
    }
  });
  it('version 7: what it does not know is refused, never guessed', () => {
    const [simple] = vectors.filter((v) => v.vector === 'transparent_1in_1out_burn').map((v) => hexOf(v.raw)) as [string];
    // header 16 bytes, then the count of the deltas, then type, variant and value of the first
    expect(simple.slice(32, 38)).toBe('030000');
    expect(() => parseTx(`${simple.slice(0, 34)}07${simple.slice(36)}`)).toThrow(/unknown bundle 7\/0/);
    expect(() => parseTx(`${simple.slice(0, 36)}01${simple.slice(38)}`)).toThrow(/unknown bundle 0\/1/);
    expect(() => parseTx(turned(simple, 19))).toThrow(/do not add up to zero/);
    expect(() => parseTx(`${simple.slice(0, 34)}05${simple.slice(36)}`)).toThrow(/do not rise/);
    expect(() => parseTx(`08${simple.slice(2)}`)).toThrow(UnsupportedTxVersion);
    expect(() => parseTx(`${simple.slice(0, 8)}00000000${simple.slice(16)}`)).toThrow(/unknown version group/);
  });
});

describe('a transaction of version 4 is invalid from height 3543405 on (NU7)', () => {
  const v4 = recorded.find((t) => t.version === 4)!;
  it('an answer that puts one there is not used', () => {
    expect(info(v4.txid, v4.rawHex, 3_543_404).height).toBe(3_543_404);
    expect(info(v4.txid, v4.rawHex, null).height).toBeNull();
    expect(() => info(v4.txid, v4.rawHex, 3_543_405)).toThrow(/version 4 cannot be in a block at or above height 3543405/);
  });
  it('whoever says it, also a source without bytes', () => {
    const says = (version: number, height: number | null): ZcashTxInfo => ({ txid: v4.txid, version, height, blockTime: null, transparentInputs: 0, outputs: [] });
    for (const version of [1, 4]) expect(txInfoProblem(says(version, 3_702_800), v4.txid)).toMatch(/cannot be in a block/);
    for (const ok of [says(5, 3_702_800), says(7, 3_702_800), says(4, 3_543_404), says(4, null)]) expect(txInfoProblem(ok, v4.txid)).toBeNull();
  });
});

describe('the reader of the page of the payer, which recomputes no id from version 5 on', () => {
  const short = [...recorded, ...payments.map((p) => ({ txid: p.txid, version: 6, rawHex: hexOf(p.raw) })), ...vectors.filter((v) => v.version < 7).map((v) => ({ txid: v.txid, version: v.version, rawHex: hexOf(v.raw) }))];
  it('reads the same as the whole reader, and says that it checked no id', () => {
    for (const { txid, version, rawHex } of short) {
      const { transparentInputs, outputs, versionGroupId } = parseTx(rawHex);
      expect(glanceTx(rawHex)).toEqual({ version, versionGroupId, transparentInputs, outputs, txid: version === 4 ? txid : null });
    }
    expect(new Set(short.map((t) => t.version))).toEqual(new Set([4, 5, 6]));
  });
  it('refuses bytes that are cut off or go on, and version 7', () => {
    for (const { version, rawHex } of short.filter((t) => t.version > 4)) {
      const total = rawHex.length / 2;
      for (const keep of [total - 1, total - 64, Math.floor(total / 2), 100, 21]) if (keep < total && keep > 0) expect(() => glanceTx(rawHex.slice(0, keep * 2)), `${version}, ${keep} bytes`).toThrow(TruncatedTx);
      expect(() => glanceTx(`${rawHex}00`)).toThrow(/1 byte\(s\) follow the end/);
    }
    expect(() => glanceTx(hexOf(vectors.find((v) => v.version === 7)!.raw))).toThrow(UnsupportedTxVersion);
  });
  it('version 4 under another id is refused as before', async () => {
    const [zecblock] = payerZcashSources((async () => new Response(JSON.stringify({ data: { hex: v4.rawHex, decoded: { txid: 'ab'.repeat(32) } } }))) as typeof fetch);
    const v4Other = zecblock!.getTx('ab'.repeat(32));
    await expect(v4Other).rejects.toThrow(/do not hash to the requested transaction id/);
  });
  const v4 = recorded.find((t) => t.version === 4)!;
  it('the sources are the same three, and none of them answers what only the whole reader can', async () => {
    const answer = { data: { txid: PAYMENT.txid, hex: PAYMENT.rawHex, decoded: { txid: PAYMENT.txid, height: PAYMENT.height, blocktime: 1_798_000_000, in_active_chain: true } } };
    const fetchFn = (async () => new Response(JSON.stringify(answer))) as typeof fetch;
    const [whole, glance] = [browserZcashSources(fetchFn), payerZcashSources(fetchFn)];
    const names = (l: typeof whole) => l.map(({ name, operator, label }) => [name, operator, label]);
    expect(names(glance)).toEqual(names(whole));
    expect(whole.map((z) => z.coveringPaymentTo !== undefined)).toEqual([true, true, true]);
    expect(glance[2]!.coveringPaymentTo).toBeUndefined();
    const [a, b] = await Promise.all([whole[0]!.getTx(PAYMENT.txid), glance[0]!.getTx(PAYMENT.txid)]);
    expect(a).toMatchObject({ height: PAYMENT.height, transparentInputs: 0, idCheckedFromBytes: true });
    expect(b).toEqual({ ...a, idCheckedFromBytes: false });
  });
  it('a page with these sources does not load the whole reader', async () => {
    const resolveDir = fileURLToPath(new URL('../src', import.meta.url));
    const holds = async (name: string): Promise<boolean> => {
      const { outputFiles } = await build({ stdin: { contents: `export { ${name} } from './index.ts'`, resolveDir }, bundle: true, format: 'esm', write: false, minify: true, treeShaking: true, platform: 'browser' });
      return /ZTxId|BLAKE2b/i.test(outputFiles[0]!.text);
    };
    expect([await holds('browserZcashSources'), await holds('payerZcashSources')]).toEqual([true, false]);
  });
});
