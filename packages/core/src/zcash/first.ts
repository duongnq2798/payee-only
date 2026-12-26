// Which transaction paid an address first, read from the bytes that lightwalletd lists for the address. Browser-safe.
// Not part of the package: only the two lightwalletd sources use it.
import { parseTransparentPrefix } from './tx.js';

/** The most transactions of an address that are read. A deposit address has two or three. */
export const LISTED_MAX = 100;

/** A transaction in a block, as lightwalletd hands it over: bytes and height, no id. */
export interface MinedTx {
  rawHex: string;
  height: number;
}

/**
 * Whether `asked` is the first transaction in a block that paid `address`. `listed`: every transaction of the address up
 * to the block of `asked`, in any order. The list carries no ids, and the id of a version 5 or 6 transaction cannot be
 * computed here, so the transactions are compared by their bytes. When the list does not decide it, what `fail` makes of the
 * reason is thrown; the reason holds this library's own words only.
 */
export function isFirstToPay(address: string, asked: MinedTx, listed: readonly MinedTx[], fail: (reason: string) => Error): boolean {
  if (listed.length > LISTED_MAX) throw fail(`the address has more than ${LISTED_MAX} transactions up to that block`);
  const isAsked = (t: MinedTx): boolean => t.height === asked.height && t.rawHex === asked.rawHex;
  const pays = (t: MinedTx): boolean => {
    try {
      return parseTransparentPrefix(t.rawHex).outputs.some((o) => o.address === address && o.valueZat > 0n);
    } catch (e) {
      throw fail(`a transaction of the address is not readable: ${(e as Error).message}`);
    }
  };
  const paying = listed.filter((t) => {
    if (!Number.isSafeInteger(t.height) || t.height < 1 || t.height > asked.height) throw fail('the list of the address names a block that was not asked for');
    return pays(t);
  });
  // An index that is behind, or a list that is cut, lacks it: then nothing is known about what came before either.
  if (!paying.some(isAsked)) throw fail('the list of the address does not hold this transaction as a payment to it');
  const lowest = paying.reduce((m, t) => Math.min(m, t.height), Infinity);
  const first = paying.filter((t) => t.height === lowest);
  if (!first.some(isAsked)) return false;
  if (first.length > 1) throw fail('several payments in the first block, and their order is not known');
  return true;
}
