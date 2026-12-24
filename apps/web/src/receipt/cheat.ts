// "Try to cheat": the receipt with one of its terms changed. The product's own code makes the forged link, and a receipt
// session checks it like any other.
import { LINK_REFUSED, whatIf, type Deployment, type ReceiptSnapshot } from '@payeeonly/session';
import { TermsError, USDT_DECIMALS, type Terms } from '@zecpay/core';
import { getAddress, parseUnits, toHex, type Address } from 'viem';
import { usdt } from '../ground/format.ts';

export type Original = Extract<ReceiptSnapshot['link'], { at: 'ok' }>;
/** What the visitor wants changed. One thing at a time: then it is clear what the check found. */
export type Wanted = { change: 'amount'; typed: string } | { change: 'payee' } | { change: 'expiry' };
export type Forged =
  | { at: 'same' }
  | { at: 'problem'; text: string }
  | { at: 'changed'; terms: Terms; invoiceAddress: Address; receiptLink: string };

const DAYS_LATER = 30n;

export const untouched = ({ terms }: Original): Wanted => ({ change: 'amount', typed: usdt(terms.amount) });
export const tenTimes = ({ terms }: Original): Wanted => ({ change: 'amount', typed: usdt(terms.amount * 10n) });

function changeOf(terms: Terms, wanted: Wanted): Partial<Terms> | null {
  if (wanted.change === 'expiry') return { expiry: terms.expiry + DAYS_LATER * 86_400n };
  // The next address but for its last digit: nobody notices it by eye.
  if (wanted.change === 'payee') return { payee: getAddress(toHex(BigInt(terms.payee) ^ 1n, { size: 20 })) };
  const typed = wanted.typed.trim();
  return /^\d{1,12}(\.\d{1,18})?$/.test(typed) ? { amount: parseUnits(typed, USDT_DECIMALS) } : null;
}

export function forge(original: Original, wanted: Wanted, x: { deployment: Deployment; origin: string }): Forged {
  const { terms, depositAddress, zcashTxid } = original;
  const change = changeOf(terms, wanted);
  if (change === null) return { at: 'problem', text: 'Type an amount with digits, and a point for decimals, for example 25.50.' };
  if (change.amount === terms.amount) return { at: 'same' };
  try {
    const { invoiceAddress, receiptLink } = whatIf({ terms, depositAddress, zcashTxid }, change, x);
    return { at: 'changed', terms: { ...terms, ...change }, invoiceAddress, receiptLink };
  } catch (e) {
    if (!(e instanceof TermsError)) throw e;
    // Its first sentence. The second one asks for a new link, and nobody sent this one.
    return { at: 'problem', text: LINK_REFUSED[e.code].replace(/(?<=\.) .*$/, '') };
  }
}
