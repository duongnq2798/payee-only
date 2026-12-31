// The hashes of Zcash addresses and of version 4 ids, taken from viem, which every page holds anyway: from @noble/hashes the
// same code would come along a second time, in the version that this package has for BLAKE2b. Browser-safe.
import { ripemd160, sha256 } from 'viem';

/** SHA-256 twice. */
export const dsha = (bytes: Uint8Array): Uint8Array => sha256(sha256(bytes, 'bytes'), 'bytes');
/** The hash of a public key in a transparent address. */
export const hash160 = (key: Uint8Array): Uint8Array => ripemd160(sha256(key, 'bytes'), 'bytes');
