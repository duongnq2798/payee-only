// Which transaction completed an amount at an address. Browser-safe.
// Not part of the package: only the Zcash sources use it.
import { parseTx } from './tx.js';

/** The most transactions of an address that are read. A deposit address has two or three. */
export const LISTED_MAX = 100;

/** A transaction in a block, as lightwalletd hands it over: bytes and height, no id. */
export interface MinedTx {
  rawHex: string;
  height: number;
}

/** What a transaction in a block paid to the address. */
export interface PaymentTo {
  txid: string;
  height: number;
  valueZat: bigint;
}

/**
 * The payment with which the running total first reached `amountZat`, or null when that cannot be said. The order inside
 * a block is not known here. One payment is the answer in every order when it reaches the amount without the others of
 * its block, and the others do not reach it without this one.
 */
export function coveringPayment(payments: readonly PaymentTo[], amountZat: bigint): string | null {
  if (amountZat <= 0n) return null;
  const paying = payments.filter((p) => p.valueZat > 0n);
  let before = 0n;
  for (const height of [...new Set(paying.map((p) => p.height))].sort((a, b) => a - b)) {
    const block = paying.filter((p) => p.height === height);
    const after = block.reduce((sum, p) => sum + p.valueZat, before);
    if (after >= amountZat) return block.find((p) => before + p.valueZat >= amountZat && after - p.valueZat < amountZat)?.txid ?? null;
    before = after;
  }
  return null;
}

/**
 * The same from the transactions that lightwalletd lists for the address, in any order; the ids are computed from the
 * bytes. Nothing above the block in which the amount is reached is read, so later payments cannot get in the way.
 */
export function coveringPaymentIn(address: string, amountZat: bigint, listed: readonly MinedTx[], fail: (reason: string) => Error): string | null {
  const payments: PaymentTo[] = [];
  let sum = 0n;
  let reachedAt = Infinity;
  for (const { rawHex, height } of [...listed].sort((a, b) => a.height - b.height)) {
    if (height > reachedAt) break;
    if (payments.length === LISTED_MAX) throw fail(`the address has more than ${LISTED_MAX} transactions up to that block`);
    let tx;
    try {
      tx = parseTx(rawHex);
    } catch (e) {
      throw fail(`a transaction of the address is not readable: ${(e as Error).message}`);
    }
    const valueZat = tx.outputs.reduce((n, o) => (o.address === address ? n + o.valueZat : n), 0n);
    payments.push({ txid: tx.txid, height, valueZat });
    sum += valueZat;
    if (sum >= amountZat) reachedAt = height;
  }
  return coveringPayment(payments, amountZat);
}
