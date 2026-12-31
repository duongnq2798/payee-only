// Reader of Zcash transactions, versions 4 to 7 (SPEC section 7), with the transaction id recomputed from the bytes:
//   version 4: double SHA-256 of all bytes; 5: ZIP 244; 6: ZIP 229; 7: ZIP 248 (https://zips.z.cash).
// An id commits to every effect: inputs, outputs, amounts, and what moves in and out of the shielded pools. From version
// 5 on it does not commit to proofs, signatures and input scripts, and nothing of that is verified here. Browser-safe.
import { blake2b } from '@noble/hashes/blake2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { MAX_ZATOSHI, VERSION_GROUP_V4, VERSION_GROUP_V5, VERSION_GROUP_V6 } from '../constants.js';
import { scriptToAddress } from './address.js';
import { dsha } from './hash.js';

export class UnsupportedTxVersion extends Error {
  readonly txVersion: number;
  readonly versionGroupId: number | null;
  constructor(txVersion: number, versionGroupId: number | null, detail: string) {
    super(`unsupported transaction format: ${detail}`);
    this.name = 'UnsupportedTxVersion';
    this.txVersion = txVersion;
    this.versionGroupId = versionGroupId;
  }
}

export class TruncatedTx extends Error {
  constructor(detail: string) {
    super(`truncated or malformed transaction: ${detail}`);
    this.name = 'TruncatedTx';
  }
}

export interface TxOutput {
  valueZat: bigint;
  scriptHex: string;
  /** Mainnet t1/t3 address for standard P2PKH and P2SH scripts, otherwise null. */
  address: string | null;
}

export interface TransparentPrefix {
  version: 4 | 5 | 6;
  versionGroupId: number;
  transparentInputs: number;
  outputs: TxOutput[];
}

/** A whole transaction. */
export interface ZcashTx {
  version: 4 | 5 | 6 | 7;
  versionGroupId: number;
  /** Recomputed from the bytes; hex in the reversed order in which explorers show it. */
  txid: string;
  /** Post-quantum inputs of version 7 count too: they are as public as the others. A coinbase counts as one. */
  transparentInputs: number;
  /** Without the post-quantum outputs of version 7, which carry a commitment instead of a script and have no t-address. */
  outputs: TxOutput[];
  /** The height of its block, which a coinbase of version 5 or later commits to; null for every other transaction. */
  coinbaseHeight: number | null;
}

/** Version group of version 7 (ZIP 248). */
const VERSION_GROUP_V7 = 0x8787a320;
const MAX_COMPACT = 0x02000000;

/** Little-endian reader. What it cannot read is a TruncatedTx that names the part. */
export class Reader {
  o = 0;
  readonly dv: DataView;
  constructor(readonly b: Uint8Array) {
    this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  need(n: number, what: string): void {
    if (this.o + n > this.b.length) throw new TruncatedTx(`${what} at byte ${this.o}`);
  }
  u32(what: string): number {
    this.need(4, what);
    const v = this.dv.getUint32(this.o, true);
    this.o += 4;
    return v;
  }
  i64(what: string): bigint {
    this.need(8, what);
    const v = this.dv.getBigInt64(this.o, true);
    this.o += 8;
    return v;
  }
  skip(n: number, what: string): void {
    this.need(n, what);
    this.o += n;
  }
  take(n: number, what: string): Uint8Array {
    this.need(n, what);
    const s = this.b.subarray(this.o, this.o + n);
    this.o += n;
    return s;
  }
  /** `n` records of `size` bytes. */
  records(n: number, size: number, what: string): Uint8Array[] {
    const all = this.take(n * size, what);
    return Array.from({ length: n }, (_, i) => all.subarray(i * size, (i + 1) * size));
  }
  compact(what: string): number {
    this.need(1, what);
    const f = this.b[this.o++] as number;
    let v: number;
    let least: number;
    if (f < 253) return f;
    if (f === 253) {
      this.need(2, what);
      v = this.dv.getUint16(this.o, true);
      this.o += 2;
      least = 253;
    } else if (f === 254) {
      v = this.u32(what);
      least = 0x10000;
    } else {
      // Nine-byte form: only for values of 2^32 and more, which is above the cap. Never valid here.
      const big = this.i64(what);
      if (big < 0n || big > BigInt(MAX_COMPACT)) throw new TruncatedTx(`${what} count out of range`);
      v = Number(big);
      least = 0x100000000;
    }
    if (v > MAX_COMPACT) throw new TruncatedTx(`${what} count out of range`);
    // Consensus requires the shortest encoding; a longer one is not a transaction a node would accept.
    if (v < least) throw new TruncatedTx(`${what} count is not in its shortest encoding`);
    return v;
  }
}

function bytesOf(rawHex: string): Uint8Array {
  const h = typeof rawHex === 'string' ? rawHex.trim() : '';
  if (typeof rawHex !== 'string' || h.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(h)) throw new TruncatedTx('not an even-length hex string');
  return hexToBytes(h);
}

const GROUPS: Readonly<Record<number, number>> = { 4: VERSION_GROUP_V4, 5: VERSION_GROUP_V5, 6: VERSION_GROUP_V6, 7: VERSION_GROUP_V7 };

function readHeader(r: Reader): { version: 4 | 5 | 6 | 7; versionGroupId: number } {
  const header = r.u32('header');
  const version = header & 0x7fffffff;
  if ((header & 0x80000000) === 0) throw new UnsupportedTxVersion(version, null, `version ${version} without the overwinter flag`);
  const versionGroupId = r.u32('version group id');
  if (GROUPS[version] === undefined) throw new UnsupportedTxVersion(version, versionGroupId, `version ${version}`);
  if (versionGroupId !== GROUPS[version]) {
    throw new UnsupportedTxVersion(version, versionGroupId, `version ${version} with unknown version group 0x${versionGroupId.toString(16)}`);
  }
  return { version: version as 4 | 5 | 6 | 7, versionGroupId };
}

function readOutputs(r: Reader): { outputs: TxOutput[]; bytes: Uint8Array } {
  const nout = r.compact('output');
  const from = r.o;
  const outputs: TxOutput[] = [];
  for (let i = 0; i < nout; i++) {
    const valueZat = r.i64('output value');
    if (valueZat < 0n) throw new TruncatedTx('negative output value');
    if (valueZat > MAX_ZATOSHI) throw new TruncatedTx('output value above the 21 million ZEC supply');
    const script = r.take(r.compact('output script'), 'output script');
    outputs.push({ valueZat, scriptHex: bytesToHex(script), address: scriptToAddress(script) });
  }
  return { outputs, bytes: r.b.subarray(from, r.o) };
}

/** The transparent bundle of versions 4, 5 and 6. */
function readTransparent(r: Reader): { prevouts: Uint8Array[]; sequences: Uint8Array[]; outputs: TxOutput[]; bytes: Uint8Array } {
  const prevouts: Uint8Array[] = [];
  const sequences: Uint8Array[] = [];
  const nin = r.compact('input');
  for (let i = 0; i < nin; i++) {
    prevouts.push(r.take(36, 'input outpoint'));
    r.skip(r.compact('input script'), 'input script');
    sequences.push(r.take(4, 'input sequence'));
  }
  return { prevouts, sequences, ...readOutputs(r) };
}

function readPrefix(r: Reader): TransparentPrefix {
  const { version, versionGroupId } = readHeader(r);
  if (version === 7) throw new UnsupportedTxVersion(version, versionGroupId, 'version 7 has no transparent part at a fixed place');
  // v4: the bundle follows the 8-byte header. v5 and v6: consensus branch id, lock time and expiry height come first (20 bytes in all).
  if (version !== 4) r.skip(12, 'v5/v6 header');
  const { prevouts, outputs } = readTransparent(r);
  return { version, versionGroupId, transparentInputs: prevouts.length, outputs };
}

/** Bytes behind the end are not part of the transaction. */
function atEnd(r: Reader): void {
  if (r.o !== r.b.length) throw new TruncatedTx(`${r.b.length - r.o} byte(s) follow the end`);
}

/** The header and the transparent bundle only, for versions 4 to 6. It says nothing about the bytes behind them. */
export const parseTransparentPrefix = (rawHex: string): TransparentPrefix => readPrefix(new Reader(bytesOf(rawHex)));

/**
 * The same from bytes that hold one whole transaction by their lengths. The id is recomputed for version 4 only, where it is
 * the hash of all bytes; null says that nothing ties these bytes to an id. For a page that takes no proof from them and must
 * not load the rest of this file (payerZcashSources).
 */
export function glanceTx(rawHex: string): TransparentPrefix & { txid: string | null } {
  const r = new Reader(bytesOf(rawHex));
  const prefix = readPrefix(r);
  if (prefix.version === 4) return { ...prefix, txid: bytesToHex(dsha(r.b).reverse()) };
  const spends = r.compact('Sapling spend');
  r.skip(spends * SPEND, 'Sapling spends');
  const outputs = r.compact('Sapling output');
  r.skip(outputs * OUTPUT, 'Sapling outputs');
  if (spends + outputs > 0) r.skip(8 + (spends > 0 ? 32 : 0) + spends * (192 + 64) + outputs * 192 + 64, 'the rest of the Sapling part');
  // Orchard, and in version 6 Ironwood, which has the same form.
  for (let part = 5; part <= prefix.version; part++) {
    const actions = r.compact('action');
    r.skip(actions * ACTION, 'actions');
    if (actions === 0) continue;
    r.skip(1 + 8 + 32, 'flags, value balance and anchor');
    r.skip(r.compact('proof'), 'proof');
    r.skip(actions * 64 + 64, 'signatures');
  }
  atEnd(r);
  return { ...prefix, txid: null };
}

/** One node of the tree whose root is the id: BLAKE2b-256 with a personalization of 16 bytes. */
function blake(personalization: Uint8Array, parts: readonly Uint8Array[]): Uint8Array {
  const h = blake2b.create({ dkLen: 32, personalization });
  for (const p of parts) h.update(p);
  return h.digest();
}
const node = (name: string, parts: readonly Uint8Array[] = []): Uint8Array => blake(utf8ToBytes(`ZTxId${name}`), parts);
const rootId = (branchId: Uint8Array, parts: readonly Uint8Array[]): string => bytesToHex(blake(Uint8Array.from([...utf8ToBytes('ZcashTxHash_'), ...branchId]), parts).reverse());

// Records of the shielded parts, in bytes, without proofs and signatures (ZIP 225; the same in versions 6 and 7).
const SPEND = 96; // cv 32, nullifier 32, rk 32
const OUTPUT = 756; // cv 32, cmu 32, ephemeralKey 32, encCiphertext 580, outCiphertext 80
const ACTION = 820; // cv 32, nullifier 32, rk 32, cmx 32, ephemeralKey 32, encCiphertext 580, outCiphertext 80

/** `anchor`: version 5 only. Later versions leave the anchor out of the id. */
const spendsNode = (spends: Uint8Array[], anchor?: Uint8Array): Uint8Array =>
  spends.length === 0
    ? node('SSpendsHash')
    : node('SSpendsHash', [
        node('SSpendCHash', spends.map((s) => s.subarray(32, 64))),
        node(anchor ? 'SSpendNHash' : 'SSpendNH_v6', spends.flatMap((s) => [s.subarray(0, 32), ...(anchor ? [anchor] : []), s.subarray(64)])),
      ]);
const outputsNode = (outputs: Uint8Array[]): Uint8Array =>
  outputs.length === 0
    ? node('SOutputHash')
    : node('SOutputHash', [
        node('SOutC__Hash', outputs.map((o) => o.subarray(32, 148))),
        node('SOutM__Hash', outputs.map((o) => o.subarray(148, 660))),
        node('SOutN__Hash', outputs.flatMap((o) => [o.subarray(0, 32), o.subarray(660)])),
      ]);
const ORCHARD = ['OrcActCHash', 'OrcActMHash', 'OrcActNHash'] as const;
const IRONWOOD = ['IrnActCH_v6', 'IrnActMH_v6', 'IrnActNH_v6'] as const;
const actionNodes = (actions: Uint8Array[], [compact, memo, rest]: typeof ORCHARD | typeof IRONWOOD): Uint8Array[] => [
  node(compact, actions.flatMap((a) => [a.subarray(32, 64), a.subarray(96, 212)])),
  node(memo, actions.map((a) => a.subarray(212, 724))),
  node(rest, actions.flatMap((a) => [a.subarray(0, 32), a.subarray(64, 96), a.subarray(724)])),
];

/** A coinbase spends no earlier output: its one input points at 32 zero bytes and the index 2^32 - 1. */
const isCoinbase = (prevouts: Uint8Array[]): boolean => prevouts.length === 1 && (prevouts[0] as Uint8Array).every((x, i) => x === (i < 32 ? 0 : 255));

/** Reads one transaction and leaves the reader behind its last byte. Throws TruncatedTx or UnsupportedTxVersion. */
export function readTx(r: Reader): ZcashTx {
  const start = r.o;
  const { version, versionGroupId } = readHeader(r);
  if (version === 7) return readV7(r, start);
  const head = version === 4 ? null : r.b.subarray(start, start + 20);
  if (head !== null) r.skip(8, 'v5/v6 header');
  const expiryHeight = head === null ? 0 : r.u32('expiry height');
  const t = readTransparent(r);
  let txid: string;
  if (head === null) {
    r.skip(4 + 4 + 8, 'lock time, expiry height and Sapling value balance');
    const spends = r.compact('Sapling spend');
    r.skip(spends * 384, 'Sapling spends');
    const outputs = r.compact('Sapling output');
    r.skip(outputs * 948, 'Sapling outputs');
    const joinSplits = r.compact('JoinSplit');
    if (joinSplits > 0) r.skip(joinSplits * 1698 + 96, 'JoinSplits');
    if (spends + outputs > 0) r.skip(64, 'Sapling binding signature');
    txid = bytesToHex(dsha(r.b.subarray(start, r.o)).reverse());
  } else {
    const v5 = version === 5;
    const transparent = t.prevouts.length + t.outputs.length === 0 ? [] : [node('PrevoutHash', t.prevouts), node('SequencHash', t.sequences), node('OutputsHash', [t.bytes])];
    const parts = [node('HeadersHash', [head]), node('TranspaHash', transparent), readSapling(r, v5)];
    parts.push(readActions(r, v5 ? 'OrchardHash' : 'OrchardH_v6', ORCHARD, v5));
    if (!v5) parts.push(readActions(r, 'Ironwd_H_v6', IRONWOOD, false));
    txid = rootId(head.subarray(8, 12), parts);
  }
  return { version, versionGroupId, txid, transparentInputs: t.prevouts.length, outputs: t.outputs, coinbaseHeight: head !== null && isCoinbase(t.prevouts) ? expiryHeight : null };
}

/** The Sapling part of versions 5 and 6. */
function readSapling(r: Reader, withAnchor: boolean): Uint8Array {
  const spends = r.records(r.compact('Sapling spend'), SPEND, 'Sapling spends');
  const outputs = r.records(r.compact('Sapling output'), OUTPUT, 'Sapling outputs');
  if (spends.length + outputs.length === 0) return node('SaplingHash');
  const balance = r.take(8, 'Sapling value balance');
  const anchor = spends.length > 0 ? r.take(32, 'Sapling anchor') : undefined;
  r.skip(spends.length * (192 + 64) + outputs.length * 192 + 64, 'Sapling proofs and signatures');
  return node('SaplingHash', [spendsNode(spends, withAnchor ? anchor : undefined), outputsNode(outputs), balance]);
}

/** The Orchard part of versions 5 and 6, and the Ironwood part of version 6, which has the same form. */
function readActions(r: Reader, name: string, names: typeof ORCHARD | typeof IRONWOOD, withAnchor: boolean): Uint8Array {
  const actions = r.records(r.compact('action'), ACTION, 'actions');
  if (actions.length === 0) return node(name);
  const flagsAndBalance = r.take(1 + 8, 'flags and value balance');
  const anchor = r.take(32, 'anchor');
  r.skip(r.compact('proof'), 'proof');
  r.skip(actions.length * 64 + 64, 'signatures');
  return node(name, [...actionNodes(actions, names), flagsAndBalance, ...(withAnchor ? [anchor] : [])]);
}

/** Version 7 (ZIP 248): the value that each pool gains or loses, then a list of tagged bundles, then what authorizes them. */
function readV7(r: Reader, start: number): ZcashTx {
  r.skip(8, 'branch id and expiry height');
  const head = r.b.subarray(start, r.o);
  const tx: ZcashTx = { version: 7, versionGroupId: VERSION_GROUP_V7, txid: '', transparentInputs: 0, outputs: [], coinbaseHeight: null };
  /** The entries of one of the three lists. Their types rise, so none can come twice. */
  const each = (what: string, one: (type: number, tag: Uint8Array) => void): void => {
    let last = -1;
    for (let n = r.compact(what); n > 0; n--) {
      const from = r.o;
      const type = r.compact('bundle type');
      const variant = r.compact('bundle variant');
      if (type <= last) throw new TruncatedTx('the bundle types do not rise');
      if (type > 6 || variant !== 0) throw new UnsupportedTxVersion(7, VERSION_GROUP_V7, `version 7 with unknown bundle ${type}/${variant}`);
      last = type;
      one(type, r.b.subarray(from, r.o));
    }
  };

  const deltas: Uint8Array[] = [];
  let sum = 0n;
  each('value pool delta', (_, tag) => {
    const value = r.take(8, 'value pool delta');
    sum += new Reader(value).i64('value pool delta');
    deltas.push(tag, value);
  });
  if (sum !== 0n) throw new TruncatedTx('the value pool deltas do not add up to zero');

  const bundles: Uint8Array[] = [];
  const present = new Set<number>();
  each('bundle', (type, tag) => {
    const data = r.take(r.compact('bundle'), 'bundle');
    const b = new Reader(data);
    present.add(type);
    let digest: Uint8Array;
    if (type === 0) {
      const inputs = b.records(b.compact('input'), 40, 'inputs');
      const { outputs, bytes } = readOutputs(b);
      const from = b.o;
      const pqInputs = b.compact('post-quantum input');
      b.skip(pqInputs * 40, 'post-quantum inputs');
      b.skip(b.compact('post-quantum output') * 42, 'post-quantum outputs');
      const pq = data.subarray(from, b.o);
      tx.outputs = outputs;
      tx.transparentInputs += inputs.length + pqInputs;
      const lockTime = inputs.length + pqInputs > 0 ? [b.take(4, 'lock time')] : [];
      digest = node('TranspaH_v7', [node('PrevoutHash', inputs.map((x) => x.subarray(0, 36))), node('SequencHash', inputs.map((x) => x.subarray(36))), node('OutputsHash', [bytes]), node('PqTrnspHash', [pq]), ...lockTime]);
    } else if (type === 1) {
      // The height stands first. The rest is not needed here, and the digest covers it whole.
      tx.coinbaseHeight = b.u32('block height');
      tx.transparentInputs += 1;
      b.skip(data.length - b.o, 'coinbase');
      digest = node('CoinbasHash', [data]);
    } else if (type === 2) {
      const spends = b.records(b.compact('Sapling spend'), SPEND, 'Sapling spends');
      digest = node('SaplingH_v7', [spendsNode(spends), outputsNode(b.records(b.compact('Sapling output'), OUTPUT, 'Sapling outputs'))]);
    } else if (type === 3 || type === 4) {
      const actions = b.records(b.compact('action'), ACTION, 'actions');
      digest = node(type === 3 ? 'OrchardH_v7' : 'Ironwd_Hash', [...actionNodes(actions, type === 3 ? ORCHARD : IRONWOOD), b.take(1, 'flags')]);
    } else throw new TruncatedTx(`bundle type ${type} has no effects of its own`);
    if (b.o !== data.length) throw new TruncatedTx('bytes left over in a bundle');
    bundles.push(tag, digest);
  });
  each('authorization', (type) => {
    if (!present.has(type)) throw new TruncatedTx('an authorization without its bundle');
    r.skip(r.compact('authorization'), 'authorization');
  });
  tx.txid = rootId(head.subarray(8, 12), [node('HeadersH_v7', [head]), node('VPDeltaHash', deltas), node('EffBnd_Hash', bundles)]);
  return tx;
}

/** One whole transaction with its id. Bytes that are cut off anywhere, or that go on behind its end, are a TruncatedTx. */
export function parseTx(rawHex: string): ZcashTx {
  const r = new Reader(bytesOf(rawHex));
  const tx = readTx(r);
  atEnd(r);
  return tx;
}
