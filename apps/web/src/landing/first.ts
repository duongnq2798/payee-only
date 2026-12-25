// What the static page shows of the example, worked out beforehand. The code that works it out weighs more than the rest of
// the page together, so it comes when somebody touches the example. test/landing/first.test.ts holds every value here
// against the functions of the app, and says the right one where they differ.
import type { Address } from 'viem';
import type { Verdict } from './cheat.ts';
import type { Looked, ShownBand } from './run.ts';

/** `look(TYPED)` */
export const FIRST: Looked & { amount: bigint; address: Address } = { problems: {}, reference: '[simulation] Server rent, January', amount: 48_500_000_000_000_000_000n, address: '0xcC1a2638f7Ea820fF99b3086237F644cf15e57c8' };

/** The payee's address with its last character changed, and what the app says to it. */
export const WRONG_CHARACTER = {
  address: '0xb0Ea289C81Dd4037Fb63Fd89324d11491297829e',
  text: 'The capital and small letters of this address do not fit together, so one character may be wrong. Copy the address from your wallet again.',
} as const;

/** `checksOf(null)`: the titles of the six checks. */
export const CHECKS: readonly string[] = [
  'The terms, ids and address are recomputed on this device',
  'First Zcash source: mined, no transparent input, pays the deposit address',
  'A second, independent Zcash source reports the same',
  "The route's record names this deposit, this address and this amount",
  'The USDT reached the address of the request, in full and before the expiry',
  "The money was moved to the payee, and the contract's record says so",
];

const band = (title: string, when: readonly [string, string, string, string]): ShownBand => ({
  title,
  facts: (['Time, ZEC sent', 'Refund address', 'USDT arrived', 'Payee'] as const).map((name, i) => ({ name, when: when[i] as string })),
});
/** `bandOf`: nothing is known of the payment, and nothing of the receipt. */
export const NOT_PAID = band('Everyone will see', ['once sent', 'once sent', 'once it arrived', 'once settled']);
export const NOT_CHECKED = band('Everyone can see', ['Waiting', 'Waiting', 'Waiting', 'Waiting']);

/** `shownVerdict` of the receipt of the example: what stands in the hero before anybody has changed a term. */
export const PAID: Verdict = {
  address: FIRST.address,
  headline: 'Paid on time from shielded funds',
  checks: { terms: 'pass', route: 'pass', 'zcash-a': 'pass', 'zcash-b': 'pass', 'bnb-transfer': 'pass', settlement: 'pass' },
  by: null,
};
/** The payee's address but for its last digit: nobody notices it by eye. */
export const OTHER_PAYEE = '0xb0EA289C81DD4037fb63fD89324D11491297829C';

/** Sentences of the sessions, so they are the ones that a person meets: `TEXTS.PRICE_MOVED()`, `TEXTS.NOT_NOW(false, false)`,
 *  `LINK_REFUSED.REFERENCE_HIDDEN_CHARACTER`. */
export const REFUSED = {
  price: 'The price moved by more than 10 percent. Nothing was sent. Look at the new amount, then press Pay again.',
  asked: 'Your wallet was already asked to pay this request. Follow that payment first.',
  hidden: 'The reference in this link contains a character that a reader cannot see, so the link is not used. Ask for a new link.',
} as const;

/** The four public facts of the receipt of the example, as `shownReceipt` gives them for its band. */
export const SEEN: ReadonlyArray<{ name: string } & ({ value: string; time: string } | { address: string })> = [
  { name: 'Time, ZEC sent', value: '0.06532\u00a0ZEC', time: '4\u00a0Jan\u00a02027, 09:01\u00a0UTC' },
  { name: 'Refund address', address: 't1SimuLatedPayerA1111111111551w2fSL' },
  { name: 'USDT arrived', value: '48.50\u00a0USDT', time: '4\u00a0Jan\u00a02027, 09:07\u00a0UTC' },
  { name: 'Payee', address: '0xb0Ea289C81Dd4037Fb63Fd89324d11491297829d' },
];
