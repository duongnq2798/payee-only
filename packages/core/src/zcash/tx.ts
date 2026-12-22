// Prefix parser for Zcash transactions (SPEC section 7). Reads the header and the transparent bundle only.
// It does not read or verify the shielded bundles and cannot recompute a v5+ transaction id.
// A v4 transaction id is the double SHA-256 of the whole transaction, so it can be recomputed from the bytes.
// Browser-safe.
import { sha256 } from '@noble/hashes/sha2.js';
import { MAX_ZATOSHI, VERSION_GROUP_V4, VERSION_GROUP_V5, VERSION_GROUP_V6 } from '../constants.js';
import { scriptToAddress } from './address.js';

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

const MAX_COMPACT = 0x02000000;

class Reader {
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

const hex = (u: Uint8Array): string => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');

function bytesOf(rawHex: string): Uint8Array {
  const h = typeof rawHex === 'string' ? rawHex.trim() : '';
  if (typeof rawHex !== 'string' || h.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(h)) throw new TruncatedTx('not an even-length hex string');
  return Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
}

/**
 * Transaction id of a version 4 transaction: double SHA-256 of the whole transaction, shown in reversed byte order.
 * It needs every byte of the transaction. It throws for any other version, whose id cannot be computed this way.
 */
export function computeV4Txid(rawHex: string): string {
  const bytes = bytesOf(rawHex);
  const prefix = parseTransparentPrefix(rawHex);
  if (prefix.version !== 4) throw new UnsupportedTxVersion(prefix.version, prefix.versionGroupId, `the id of a version ${prefix.version} transaction is not a hash of its bytes`);
  return hex(sha256(sha256(bytes)).reverse());
}

export function parseTransparentPrefix(rawHex: string): TransparentPrefix {
  return readPrefix(bytesOf(rawHex)).prefix;
}

/** The header and the transparent bundle, and the reader standing on the first byte behind them. */
function readPrefix(bytes: Uint8Array): { prefix: TransparentPrefix; r: Reader } {
  const r = new Reader(bytes);
  const header = r.u32('header');
  const overwintered = (header & 0x80000000) !== 0;
  const version = header & 0x7fffffff;
  if (!overwintered) throw new UnsupportedTxVersion(version, null, `version ${version} without the overwinter flag`);
  const versionGroupId = r.u32('version group id');
  const expected = version === 4 ? VERSION_GROUP_V4 : version === 5 ? VERSION_GROUP_V5 : version === 6 ? VERSION_GROUP_V6 : null;
  if (expected === null) throw new UnsupportedTxVersion(version, versionGroupId, `version ${version}`);
  if (versionGroupId !== expected) {
    throw new UnsupportedTxVersion(version, versionGroupId, `version ${version} with unknown version group 0x${versionGroupId.toString(16)}`);
  }
  // v4: bundle follows the 8-byte header. v5 and v6: consensus branch id, lock time and expiry height come first (20 bytes in all).
  if (version !== 4) r.skip(12, 'v5/v6 header');

  const nin = r.compact('input');
  for (let i = 0; i < nin; i++) {
    r.skip(36, 'input outpoint');
    r.skip(r.compact('input script'), 'input script');
    r.skip(4, 'input sequence');
  }
  const nout = r.compact('output');
  const outputs: TxOutput[] = [];
  for (let i = 0; i < nout; i++) {
    const valueZat = r.i64('output value');
    if (valueZat < 0n) throw new TruncatedTx('negative output value');
    if (valueZat > MAX_ZATOSHI) throw new TruncatedTx('output value above the 21 million ZEC supply');
    const script = r.take(r.compact('output script'), 'output script');
    outputs.push({ valueZat, scriptHex: hex(script), address: scriptToAddress(script) });
  }
  return { prefix: { version: version as 4 | 5 | 6, versionGroupId, transparentInputs: nin, outputs }, r };
}

// Sizes of the shielded parts of a version 5 transaction (ZIP 225), in bytes.
const V5_SAPLING_SPEND = 96; // cv, nullifier, rk
const V5_SAPLING_OUTPUT = 756; // cv, cmu, ephemeralKey, encCiphertext, outCiphertext
const V5_ORCHARD_ACTION = 820; // cv, nullifier, rk, cmx, ephemeralKey, encCiphertext, outCiphertext

/**
 * Whether the bytes behind the transparent bundle can be the rest of a transaction. Returns null when they can,
 * otherwise what is wrong. It reads lengths only: nothing shielded is decoded or verified.
 * - Version 5 (ZIP 225): the Sapling and Orchard parts are walked by their counts and must end exactly at the last
 *   byte. Bytes cut off anywhere behind the transparent bundle, or bytes added at the end, are refused.
 * - Version 6: the layout behind the transparent bundle is not in the spec, so only the smallest rule is applied:
 *   the bytes may not end right behind the transparent bundle.
 * - Version 4: null. Its id is the hash of all its bytes, which is the stronger check and is made where the id is known.
 * Throws what parseTransparentPrefix throws when the header or the transparent bundle cannot be read.
 */
export function shieldedTailProblem(rawHex: string): string | null {
  const bytes = bytesOf(rawHex);
  const { prefix, r } = readPrefix(bytes);
  const left = (): number => bytes.length - r.o;
  if (prefix.version === 4) return null;
  if (left() === 0) return `the bytes end right after the transparent part of a version ${prefix.version} transaction`;
  if (prefix.version === 6) return null;
  try {
    const spends = r.compact('Sapling spend');
    r.skip(spends * V5_SAPLING_SPEND, 'Sapling spends');
    const outputs = r.compact('Sapling output');
    r.skip(outputs * V5_SAPLING_OUTPUT, 'Sapling outputs');
    if (spends + outputs > 0) r.skip(8, 'Sapling value balance');
    if (spends > 0) r.skip(32, 'Sapling anchor');
    r.skip(spends * (192 + 64), 'Sapling spend proofs and signatures');
    r.skip(outputs * 192, 'Sapling output proofs');
    if (spends + outputs > 0) r.skip(64, 'Sapling binding signature');
    const actions = r.compact('Orchard action');
    r.skip(actions * V5_ORCHARD_ACTION, 'Orchard actions');
    if (actions > 0) {
      r.skip(1 + 8 + 32, 'Orchard flags, value balance and anchor');
      r.skip(r.compact('Orchard proof'), 'Orchard proof');
      r.skip(actions * 64 + 64, 'Orchard signatures');
    }
  } catch (e) {
    if (e instanceof TruncatedTx) return `the bytes of the version 5 transaction are cut short behind the transparent part (${e.message})`;
    throw e;
  }
  if (left() !== 0) return `${left()} byte(s) follow the end of the version 5 transaction`;
  return null;
}
