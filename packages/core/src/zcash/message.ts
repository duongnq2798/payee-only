// Signed messages of a Zcash transparent address, as zcashd's `signmessage` and Noir Wallet make them. Browser-safe.
import { ripemd160 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import type { Hex } from 'viem';
import { scriptToAddress } from './address.js';

const MAGIC = utf8ToBytes('Zcash Signed Message:\n');

/** The length in front of a text, as Zcash writes it. */
function compactSize(n: number): Uint8Array {
  if (n <= 0xfc) return Uint8Array.of(n);
  if (n <= 0xffff) return Uint8Array.of(0xfd, n & 0xff, n >> 8);
  throw new RangeError('the message is longer than 65535 bytes');
}

/** What is signed: twice the SHA-256 of the magic text and the message, each behind its length. */
export function zcashMessageHash(message: string): Hex {
  const text = utf8ToBytes(message);
  return `0x${bytesToHex(sha256(sha256(concatBytes(compactSize(MAGIC.length), MAGIC, compactSize(text.length), text))))}`;
}

/**
 * The mainnet t1 address whose key signed `message`; null when `signature` is none. `signature` is 65 bytes as lowercase
 * hex without 0x: a header (27 to 34, which holds the recovery id), r and s. The address is that of the compressed public
 * key, as in every wallet that derives its addresses from a seed.
 *
 * Any well-formed signature names SOME address. It says something only when that is the address one expects.
 * Rejects when the arithmetic itself cannot be loaded, as in a browser without a connection: that is no answer about the
 * signature.
 */
export async function zcashMessageSigner(message: string, signature: string): Promise<string | null> {
  if (typeof signature !== 'string' || !/^[0-9a-f]{130}$/.test(signature)) return null;
  const header = Number.parseInt(signature.slice(0, 2), 16);
  const recovery = header >= 31 ? header - 31 : header - 27;
  // 2 and 3 stand for an r above the order of the curve, which no wallet ever meets.
  if (header > 34 || (recovery !== 0 && recovery !== 1)) return null;
  // The version that viem loads as well, so that a page holds it once. Only who checks a signature needs it.
  const { secp256k1 } = await import('@noble/curves/secp256k1');
  try {
    const key = secp256k1.Signature.fromCompact(signature.slice(2)).addRecoveryBit(recovery).recoverPublicKey(zcashMessageHash(message).slice(2)).toRawBytes(true);
    return scriptToAddress(`76a914${bytesToHex(ripemd160(sha256(key)))}88ac`);
  } catch {
    return null;
  }
}
