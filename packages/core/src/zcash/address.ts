// Zcash mainnet transparent addresses (Base58Check). Browser-safe.
import { base58 } from '@scure/base';
import { T_ADDR_P2PKH_PREFIX, T_ADDR_P2SH_PREFIX } from '../constants.js';
import { dsha } from './hash.js';

function b58check(payload: Uint8Array): string {
  const sum = dsha(payload).subarray(0, 4);
  const full = new Uint8Array(payload.length + 4);
  full.set(payload);
  full.set(sum, payload.length);
  return base58.encode(full);
}

/** Decode Base58Check; returns the payload (version prefix + hash) or null when invalid. */
function b58checkDecode(s: string): Uint8Array | null {
  let raw: Uint8Array;
  try {
    raw = base58.decode(s);
  } catch {
    return null;
  }
  if (raw.length < 5) return null;
  const payload = raw.subarray(0, raw.length - 4);
  const sum = raw.subarray(raw.length - 4);
  const want = dsha(payload).subarray(0, 4);
  for (let i = 0; i < 4; i++) if (sum[i] !== want[i]) return null;
  return payload;
}

/** True for a valid mainnet t1 (P2PKH) or t3 (P2SH) address, checksum included. */
export function isMainnetTransparentAddress(address: string): boolean {
  if (typeof address !== 'string' || !/^t[13]/.test(address)) return false;
  const p = b58checkDecode(address);
  if (!p || p.length !== 22) return false;
  const pre = [p[0], p[1]];
  return (
    (pre[0] === T_ADDR_P2PKH_PREFIX[0] && pre[1] === T_ADDR_P2PKH_PREFIX[1]) ||
    (pre[0] === T_ADDR_P2SH_PREFIX[0] && pre[1] === T_ADDR_P2SH_PREFIX[1])
  );
}

/**
 * Whether a text has the form of a mainnet shielded address (unified or Sapling). By its form only: nothing is decoded and no
 * checksum is computed, so it says that such an address was meant and not that it exists. No length is checked either.
 */
export const looksLikeShieldedAddress = (address: unknown): address is string => typeof address === 'string' && /^(u1|zs1)[0-9a-z]+$/.test(address);

const hex = (u: Uint8Array): string => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (h: string): Uint8Array => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));

/** Standard P2PKH or P2SH script to a mainnet address; null for anything else (OP_RETURN, bare multisig, P2PK, ...). */
export function scriptToAddress(script: Uint8Array | string): string | null {
  const s = typeof script === 'string' ? fromHex(script) : script;
  if (s.length === 25 && s[0] === 0x76 && s[1] === 0xa9 && s[2] === 20 && s[23] === 0x88 && s[24] === 0xac) {
    return b58check(Uint8Array.from([...T_ADDR_P2PKH_PREFIX, ...s.subarray(3, 23)]));
  }
  if (s.length === 23 && s[0] === 0xa9 && s[1] === 20 && s[22] === 0x87) {
    return b58check(Uint8Array.from([...T_ADDR_P2SH_PREFIX, ...s.subarray(2, 22)]));
  }
  return null;
}

/** Mainnet t1/t3 address to its output script as lowercase hex. Throws on an invalid address. */
export function addressToScript(address: string): string {
  if (!isMainnetTransparentAddress(address)) throw new Error('not a mainnet transparent address');
  const p = b58checkDecode(address) as Uint8Array;
  const h = p.subarray(2);
  return p[1] === T_ADDR_P2PKH_PREFIX[1] ? `76a914${hex(h)}88ac` : `a914${hex(h)}87`;
}

