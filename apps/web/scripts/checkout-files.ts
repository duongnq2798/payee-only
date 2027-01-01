// The two files that a shop copies (docs/CHECKOUT.md), as packages/checkout has built them. The site hands them out under
// /checkout, and its page for shops says by which checksum they are known.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIST = fileURLToPath(new URL('../../../packages/checkout/dist/', import.meta.url));

/** Where the file for the page and the file for the server stand on this site. */
const ADDRESSES = { button: '/checkout/payee-only-button.js', server: '/checkout/payee-only-server.js' } as const;

export interface HandedOut {
  address: string;
  sha256: string;
  /** Kilobytes, not compressed: what lies in the folder of the shop. */
  kB: number;
}
export type CheckoutFiles = Record<keyof typeof ADDRESSES, HandedOut>;

/** Every file by its address on the site, byte by byte as it was built. */
export function checkoutContents(folder = DIST): Map<string, Buffer> {
  return new Map(
    Object.values(ADDRESSES).map((address) => {
      const file = folder + address.slice('/checkout/'.length);
      if (!existsSync(file)) throw new Error('The files for shops are not built yet: pnpm --filter @payeeonly/checkout build');
      return [address, readFileSync(file)];
    }),
  );
}

export function checkoutFiles(folder = DIST): CheckoutFiles {
  const contents = checkoutContents(folder);
  const of = (address: string): HandedOut => {
    const content = contents.get(address) as Buffer;
    return { address, sha256: createHash('sha256').update(content).digest('hex'), kB: Math.round(content.length / 1000) };
  };
  return { button: of(ADDRESSES.button), server: of(ADDRESSES.server) };
}
