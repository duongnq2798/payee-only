// The proof that a payment stands in a block, from the raw block alone (zcash/block.ts). The block is a real one of
// 2026-12-26 with a payment made with this app (public data, test/fixtures/zcash-block-3715748.json). No network.
import { sha256 } from '@noble/hashes/sha2.js';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BLOCKCHAIR_ZCASH_RAW_BLOCK_URL, equihashHolds, proveInBlock, proveMined, type BlockProof } from '../src/zcash/block.js';
import { Reader, readTx } from '../src/zcash/tx.js';

const real = JSON.parse(readFileSync(new URL('./fixtures/zcash-block-3715748.json', import.meta.url), 'utf8')) as { height: number; hash: string; time: number; txid: string; raw: string };
const RAW = Uint8Array.from(Buffer.from(real.raw, 'base64'));
const HEADER = 1487;
const damaged = (change: (b: Uint8Array) => void): Uint8Array => { const b = RAW.slice(); change(b); return b; };
const flip = (at: number): Uint8Array => damaged((b) => void (b[at]! ^= 1));
const refusal = (p: BlockProof): string => (p.state === 'proven' ? 'PROVEN' : `${p.state}: ${p.reason}`);
/** The bytes of each transaction of the block. */
const TXS = (() => {
  const r = new Reader(RAW);
  r.skip(HEADER, 'header');
  return Array.from({ length: r.compact('transaction') }, () => { const from = r.o; const tx = readTx(r); return { tx, bytes: RAW.slice(from, r.o) }; });
})();
const blockOf = (txs: Uint8Array[], header: Uint8Array = RAW.subarray(0, HEADER)): Uint8Array => Uint8Array.from(Buffer.concat([header, Uint8Array.of(txs.length), ...txs]));

describe('proveInBlock', () => {
  it('a real block: hash, height and time are the ones that another source names', () => {
    const p = proveInBlock(RAW, real.txid, [{ source: 'a', hash: real.hash }, { source: 'b', hash: '00'.repeat(32) }]);
    expect(p).toMatchObject({ state: 'proven', hash: real.hash, height: real.height, time: real.time, txCount: 5, position: 3, sameHash: ['a'], otherHash: ['b'] });
    if (p.state !== 'proven') throw new Error('unreachable');
    expect(p.tx).toMatchObject({ txid: real.txid, version: 6, transparentInputs: 0 });
    expect(p.work > 1n << 39n && p.work < 1n << 41n).toBe(true);
  });
  it('a transaction that is not in it', () => {
    expect(refusal(proveInBlock(RAW, 'ab'.repeat(32)))).toBe('refused: the block does not hold this transaction');
  });
  it.each<[string, number]>([['version', 1], ['previous block', 10], ['merkle root', 40], ['commitments', 80], ['time', 100], ['nonce', 120]])('one bit of the header (%s) breaks the work', (_, at) => {
    expect(refusal(proveInBlock(flip(at), real.txid))).toMatch(/above its target/);
  });
  it('one bit anywhere in the solution breaks the work', () => {
    for (let at = 143; at < HEADER; at += 41) expect(refusal(proveInBlock(flip(at), real.txid)), String(at)).toMatch(/above its target/);
  });
  it('a target that is easy, negative, zero or too large', () => {
    const bits = (v: number): string => refusal(proveInBlock(damaged((b) => new DataView(b.buffer).setUint32(104, v, true)), real.txid));
    expect(bits(0x1f07ffff)).toBe('refused: the header claims too little work');
    for (const v of [0x1c800001, 0x1c000000, 0xff00ffff, 0]) expect(bits(v), v.toString(16)).toBe('refused: the header names no valid target');
    expect(refusal(proveInBlock(RAW, real.txid, [], 1n << 50n))).toBe('refused: the header claims too little work');
  });
  it('the solution is checked for itself, not only through the hash', () => {
    // A header is tried until its hash meets an easy target; the least work is lowered for that. Its solution does not fit.
    const tried = damaged((b) => new DataView(b.buffer).setUint32(104, 0x207fffff, true));
    const view = new DataView(tried.buffer);
    const meets = (): boolean => (sha256(sha256(tried.subarray(0, HEADER)))[31] as number) < 0x7f;
    for (let n = 0; !meets(); n++) view.setUint32(108, n, true);
    expect(refusal(proveInBlock(tried, real.txid, [], 1n))).toBe('refused: the Equihash solution does not hold');
  });
  it('Equihash: a damaged solution, one with its halves changed over, and one that repeats itself', () => {
    const solution = RAW.slice(143, HEADER);
    const holds = (s: Uint8Array): boolean => equihashHolds(RAW.subarray(0, 140), s);
    expect(holds(solution)).toBe(true);
    for (let at = 0; at < solution.length; at += 97) { const s = solution.slice(); s[at]! ^= 1 << (at % 8); expect(holds(s), String(at)).toBe(false); }
    // both halves are 256 numbers of 21 bits, 672 bytes: the hashes still cancel out, only the order is wrong
    const [a, b] = [solution.slice(0, 672), solution.slice(672)];
    expect(holds(Uint8Array.from([...b, ...a]))).toBe(false);
    expect(holds(Uint8Array.from([...a, ...a]))).toBe(false);
  });
  it('another solution size', () => {
    expect(refusal(proveInBlock(flip(141), real.txid))).toMatch(/not one of Equihash/);
  });
  it('one bit of what any transaction does: the merkle root no longer fits', () => {
    let from = HEADER + 1;
    for (const { bytes, tx } of TXS) {
      // the branch id, which every id commits to
      expect(refusal(proveInBlock(flip(from + 8), real.txid)), tx.txid).toMatch(/merkle root|not readable/);
      from += bytes.length;
    }
    expect(from).toBe(RAW.length);
  });
  it('transactions left out, put in another order, added or repeated', () => {
    const all = TXS.map((t) => t.bytes);
    expect(blockOf(all)).toEqual(RAW);
    const [cb, a, b, pay, last] = all as [Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array];
    expect(refusal(proveInBlock(blockOf([cb, a, b, pay]), real.txid))).toMatch(/merkle root/);
    expect(refusal(proveInBlock(blockOf([cb, b, a, pay, last]), real.txid))).toMatch(/merkle root/);
    expect(refusal(proveInBlock(blockOf([pay, cb, a, b, last]), real.txid))).toMatch(/does not begin with a coinbase/);
    expect(refusal(proveInBlock(blockOf([]), real.txid))).toMatch(/does not begin with a coinbase/);
    // five leaves: the fifth repeated gives the same root as the real list (CVE-2012-2459)
    expect(refusal(proveInBlock(blockOf([cb, a, b, pay, last, last]), real.txid))).toBe('refused: the block repeats transactions');
  });
  it('bytes cut off, added, or none at all', () => {
    for (const keep of [0, 1, 139, 1000, HEADER, 5000, RAW.length - 1]) expect(refusal(proveInBlock(RAW.subarray(0, keep), real.txid)), String(keep)).toMatch(/^refused/);
    expect(refusal(proveInBlock(Uint8Array.from([...RAW, 0]), real.txid))).toBe('refused: bytes follow the end of the block');
  });
});

describe('proveMined reads the block from Blockchair', () => {
  const HEX = Buffer.from(RAW).toString('hex');
  const answer = (raw: unknown, code: unknown = 200): unknown => ({ data: { [real.height]: { raw_block: raw } }, context: { code } });
  const ask = (body: unknown, init: ResponseInit = {}, seen: string[] = []): Promise<BlockProof> =>
    proveMined({ txid: real.txid, height: real.height, named: [{ source: 'ZecBlock', hash: real.hash }], fetch: (async (url: string) => { seen.push(url); return new Response(typeof body === 'string' ? body : JSON.stringify(body), init); }) as unknown as typeof fetch });
  it('one question, and the proof', async () => {
    const seen: string[] = [];
    expect(await ask(answer(HEX), {}, seen)).toMatchObject({ state: 'proven', height: real.height, sameHash: ['ZecBlock'], otherHash: [] });
    expect(seen).toEqual([`${BLOCKCHAIR_ZCASH_RAW_BLOCK_URL}${real.height}`]);
  });
  it('a real block under another height is refused', async () => {
    const p = await proveMined({ txid: real.txid, height: 9, fetch: (async () => new Response(JSON.stringify({ data: { 9: { raw_block: HEX } }, context: { code: 200 } }))) as unknown as typeof fetch });
    expect(refusal(p)).toBe('refused: the block is the one at height 3715748, not 9');
  });
  it('no block, no proof, and no exception', async () => {
    expect(refusal(await ask('', { status: 430 }))).toBe('unread: HTTP 430');
    for (const body of ['<html>', 'null', '[]', '{}', answer(HEX, 402), answer(HEX, '200'), answer(undefined), answer(5), answer(''), answer('0'), answer('zz'), { data: null, context: { code: 200 } }, { data: [], context: { code: 200 } }]) {
      expect(refusal(await ask(body)), JSON.stringify(body).slice(0, 60)).toMatch(/^unread: /);
    }
    const down = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
    expect(refusal(await proveMined({ txid: real.txid, height: 1, fetch: down }))).toMatch(/^unread: .*fetch failed/);
  });
  it('stops reading an answer that is longer than a block can be', async () => {
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({ pull(c) { sent += 65_536; c.enqueue(new Uint8Array(65_536).fill(48)); } });
    const p = await proveMined({ txid: real.txid, height: 1, fetch: (async () => new Response(endless)) as unknown as typeof fetch });
    expect(refusal(p)).toBe('unread: the answer is longer than a block can be');
    expect(sent).toBeLessThan(5_000_000);
  });
});
