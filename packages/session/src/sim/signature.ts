// The simulated route signs its quotes like the real one, so that the check before a payment runs in the simulation too.
import { quoteMessage, type QuoteResponse } from '@zecpay/core';
import { BASE58 } from './world.js';

/**
 * Both halves of the key: the SHA-256 of `Payee Only simulated route`, and its public half, which is SIMULATED_ROUTE_KEY in
 * config.ts. Everybody can read it here, so it proves nothing, and only the simulated ports take it.
 */
const KEY = { kty: 'OKP', crv: 'Ed25519', d: 'yQhyyXMFQrYuuHYtozB9bI5EaSmxlVCkJFR2FtiYbVc', x: 'g06Iv2yuIH99kXD8KiEngsRd5Nj2CIjEVDYGn0MPDuA' };

function toBase58(bytes: Uint8Array): string {
  let v = 0n;
  for (const b of bytes) v = v * 256n + BigInt(b);
  let out = '';
  for (; v > 0n; v /= 58n) out = (BASE58[Number(v % 58n)] as string) + out;
  // Each leading zero byte is one digit.
  return '1'.repeat(bytes.findIndex((b) => b !== 0)) + out;
}

/** A browser without Ed25519 cannot sign: 64 zero bytes then, which the check in that browser calls `unsupported`. */
export async function signQuote(answer: QuoteResponse): Promise<QuoteResponse> {
  let signature = '1'.repeat(64);
  try {
    const { subtle } = crypto;
    const key = await subtle.importKey('jwk', KEY, 'Ed25519', false, ['sign']);
    signature = toBase58(new Uint8Array(await subtle.sign('Ed25519', key, (await quoteMessage(answer)) as Uint8Array<ArrayBuffer>)));
  } catch {
    // See above.
  }
  return { ...answer, signature: `ed25519:${signature}` };
}
