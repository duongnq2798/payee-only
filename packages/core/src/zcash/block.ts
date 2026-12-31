// The proof that a transaction stands in a block of Zcash, from the raw block alone (its own entry point,
// "@zecpay/core/zcash-block", so that a page loads it only when it uses it). Browser-safe.
// Checked here: every transaction id, the merkle root over them, the hash of the header against its target, a least
// amount of work, the Equihash(200,9) solution, and the height, which the coinbase commits to.
// Not checked: signatures and proofs, whether the difficulty is the right one for this height, and whether the block is
// still in the main chain. A forged block costs real work, and comparing its hash with other sources is what is left.
import { blake2b } from '@noble/hashes/blake2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { errorText } from '../errors.js';
import { Reader, readTx, type ZcashTx } from './tx.js';

/** Blockchair is the one public source found that hands a page the whole header. */
export const BLOCKCHAIR_ZCASH_RAW_BLOCK_URL = 'https://api.blockchair.com/zcash/raw/block/';
/** The least work a header must stand for, in hashes. At the end of 2026 a block stands for about 2^40. */
export const LEAST_BLOCK_WORK = 1n << 38n;
/** A block has at most 2,000,000 bytes: twice that in hex, and some room for the JSON around it. */
const MAX_ANSWER_BYTES = 4_100_000;

/** What another source says is the hash of the block. */
export interface NamedBlockHash {
  source: string;
  hash: string;
}

export interface BlockFacts {
  hash: string;
  height: number;
  /** Unix seconds, chosen by the miner within the limits of the network. */
  time: number;
  /** The number of hashes that a header with this target takes on average. */
  work: bigint;
  txCount: number;
  /** Place of the transaction in the block; the coinbase is 0. */
  position: number;
  tx: ZcashTx;
}

/**
 * `proven`: computed from the bytes, no word of the source is used. `sameHash` and `otherHash` name the sources that
 * give this block the same or another hash. `refused`: the bytes do not show it. `unread`: there are no bytes to check.
 */
export type BlockProof = ({ state: 'proven'; sameHash: string[]; otherHash: string[] } & BlockFacts) | { state: 'refused' | 'unread'; reason: string };

const sha256d = (b: Uint8Array): Uint8Array => sha256(sha256(b));
const shown = (hash: Uint8Array): string => bytesToHex(hash.slice().reverse());

/** The target of the compact form in the header, or null when that form is not valid. */
function targetOf(bits: number): bigint | null {
  const exponent = bits >>> 24;
  const mantissa = bits & 0x7fffff;
  if ((bits & 0x800000) !== 0 || mantissa === 0 || exponent < 3 || exponent > 32) return null;
  return BigInt(mantissa) << BigInt(8 * (exponent - 3));
}

/**
 * Equihash(200,9), section 7.6.1 of the protocol specification: 512 different numbers of 21 bits, in the one order that
 * is allowed, whose hashes cancel each other out: 20 bits more in every round, and all 200 in the last.
 */
export function equihashHolds(header: Uint8Array, solution: Uint8Array): boolean {
  const indices: number[] = [];
  let bits = 0;
  let have = 0;
  for (const byte of solution) {
    bits = (bits << 8) | byte;
    have += 8;
    if (have < 21) continue;
    have -= 21;
    indices.push(bits >>> have);
    bits &= (1 << have) - 1;
  }
  if (new Set(indices).size !== 512) return false;
  // Personalization: "ZcashPoW", then n = 200 and k = 9 as little-endian 32-bit numbers. One hash serves two indices.
  const base = blake2b.create({ dkLen: 50, personalization: concatBytes(utf8ToBytes('ZcashPoW'), Uint8Array.of(200, 0, 0, 0, 9, 0, 0, 0)) }).update(header);
  let rows = indices.map((first) => {
    const n = first >>> 1;
    const hash = base.clone().update(Uint8Array.of(n, n >>> 8, n >>> 16, 0)).digest();
    return { first, value: BigInt(`0x${bytesToHex(hash.subarray((first & 1) * 25, (first & 1) * 25 + 25))}`) };
  });
  for (let round = 1; rows.length > 1; round++) {
    const clear = round === 9 ? 200 : 20 * round;
    const next: typeof rows = [];
    for (let i = 0; i < rows.length; i += 2) {
      const [a, b] = [rows[i], rows[i + 1]] as [(typeof rows)[number], (typeof rows)[number]];
      const value = a.value ^ b.value;
      if (a.first >= b.first || value >> BigInt(200 - clear) !== 0n) return false;
      next.push({ first: a.first, value });
    }
    rows = next;
  }
  return true;
}

/**
 * The merkle root over the ids, or null when two neighbours are equal: a list with its end repeated has the same root as
 * the list without it (CVE-2012-2459).
 */
function merkleRoot(ids: readonly Uint8Array[]): Uint8Array | null {
  let row = ids;
  while (row.length > 1) {
    const above: Uint8Array[] = [];
    for (let i = 0; i < row.length; i += 2) {
      const left = row[i] as Uint8Array;
      const right = row[i + 1];
      if (right !== undefined && bytesToHex(left) === bytesToHex(right)) return null;
      above.push(sha256d(concatBytes(left, right ?? left)));
    }
    row = above;
  }
  return row[0] as Uint8Array;
}

/** Whether the raw block holds the transaction, with everything about it computed from the bytes. Never throws. */
export function proveInBlock(rawBlock: Uint8Array, txid: string, named: readonly NamedBlockHash[] = [], leastWork: bigint = LEAST_BLOCK_WORK): BlockProof {
  const refused = (reason: string): BlockProof => ({ state: 'refused', reason });
  try {
    const r = new Reader(rawBlock);
    const header = r.take(140, 'block header');
    if (r.compact('Equihash solution') !== 1344) return refused('the solution in the header is not one of Equihash(200,9)');
    const solution = r.take(1344, 'Equihash solution');
    const hash = shown(sha256d(rawBlock.subarray(0, r.o)));
    const fields = new DataView(header.buffer, header.byteOffset, header.length);
    if (fields.getInt32(0, true) < 4) return refused('the block version is below 4');
    const target = targetOf(fields.getUint32(104, true));
    if (target === null) return refused('the header names no valid target');
    const work = (1n << 256n) / (target + 1n);
    if (work < leastWork) return refused('the header claims too little work');
    if (BigInt(`0x${hash}`) > target) return refused('the hash of the header is above its target');
    if (!equihashHolds(header, solution)) return refused('the Equihash solution does not hold');

    const txs: ZcashTx[] = [];
    for (let n = r.compact('transaction'); n > 0; n--) txs.push(readTx(r));
    if (r.o !== rawBlock.length) return refused('bytes follow the end of the block');
    const height = txs[0]?.coinbaseHeight ?? null;
    if (height === null) return refused('the block does not begin with a coinbase that names its height');
    const root = merkleRoot(txs.map((t) => hexToBytes(t.txid).reverse()));
    if (root === null) return refused('the block repeats transactions');
    if (bytesToHex(root) !== bytesToHex(header.subarray(36, 68))) return refused('the transactions do not give the merkle root of the header');
    const position = txs.findIndex((t) => t.txid === txid);
    if (position < 0) return refused('the block does not hold this transaction');
    const say = (same: boolean): string[] => named.filter((x) => (x.hash === hash) === same).map((x) => x.source);
    return { state: 'proven', hash, height, time: fields.getUint32(100, true), work, txCount: txs.length, position, tx: txs[position] as ZcashTx, sameHash: say(true), otherHash: say(false) };
  } catch (e) {
    return refused(`the block is not readable: ${(e as Error).message}`);
  }
}

/** The body as text, or null as soon as it is longer than `most` bytes. */
async function textUpTo(res: Response, most: number): Promise<string | null> {
  const reader = res.body?.getReader();
  if (reader === undefined) return '';
  const decoder = new TextDecoder();
  let text = '';
  for (let size = 0; ; ) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.length;
    if (size > most) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

/**
 * Reads the raw block at `height` from Blockchair and proves that it holds the transaction. `named`: the hashes that other
 * sources give this block (`blockHash` of their answers). Never throws; `unread` when no block came.
 */
export async function proveMined(args: { txid: string; height: number; named?: readonly NamedBlockHash[]; fetch?: typeof fetch }): Promise<BlockProof> {
  const { txid, height, named } = args;
  const unread = (reason: string): BlockProof => ({ state: 'unread', reason });
  let hex: unknown;
  try {
    const res = await (args.fetch ?? globalThis.fetch)(`${BLOCKCHAIR_ZCASH_RAW_BLOCK_URL}${height}`, { headers: { accept: 'application/json' } });
    if (!res.ok) return unread(`HTTP ${res.status}`);
    const text = await textUpTo(res, MAX_ANSWER_BYTES);
    if (text === null) return unread('the answer is longer than a block can be');
    const json = JSON.parse(text) as { context?: { code?: unknown }; data?: Record<string, { raw_block?: unknown } | undefined> | null } | null;
    if (json?.context?.code !== 200) return unread('the service does not report success');
    hex = json.data?.[String(height)]?.raw_block;
  } catch (e) {
    return unread(errorText(e));
  }
  if (typeof hex !== 'string' || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) return unread('the answer holds no block');
  const proof = proveInBlock(hexToBytes(hex), txid, named);
  if (proof.state === 'proven' && proof.height !== height) return { state: 'refused', reason: `the block is the one at height ${proof.height}, not ${height}` };
  return proof;
}
