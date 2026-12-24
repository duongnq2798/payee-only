// What the static page shows of the example, worked out beforehand. The code that works it out weighs more than the rest of
// the page together, so it comes when somebody touches the example. test/landing/first.test.ts holds every value here
// against the functions of the app, and says the right one where they differ.
import type { Address } from 'viem';
import type { Looked, ShownBand } from './hero.ts';

/** `look(TYPED)` */
export const FIRST: Looked & { amount: bigint; address: Address } = { problems: {}, reference: '[simulation] Server rent, January', amount: 48_500_000_000_000_000_000n, address: '0x4D2cf91BfdEb72C632118a05b718E3f4AD75509F' };
/** The same terms with ten times the amount: the receipt that "Try to cheat" starts with. */
export const TENFOLD: Looked = { ...FIRST, amount: 485_000_000_000_000_000_000n, address: '0x3F74FCf23f68EdC1d82C5C2d1B54cb48f1784938' };

/** The payee's address with its last character changed, and what the app says to it. */
export const WRONG_CHARACTER = {
  address: '0xb0Ea289C81Dd4037Fb63Fd89324d11491297829e',
  text: 'The capital and small letters of this address do not fit together, so one character may be wrong. Copy the address from your wallet again.',
} as const;

/** `checksOf(null)`: the titles of the six checks. */
export const CHECKS: readonly string[] = [
  'The terms, ids and address are recomputed on this device',
  "The route's record names this deposit, this address and this amount",
  'First Zcash source: mined, no transparent input, pays the deposit address',
  'A second, independent Zcash source reports the same',
  'The USDT reached the address of the request, in full and before the expiry',
  "The money was moved to the payee, and the contract's record says so",
];

const band = (title: string, when: readonly [string, string, string, string]): ShownBand => ({
  title,
  facts: (['Time, ZEC sent', 'Refund address', 'USDT arrived', 'Payee'] as const).map((name, i) => ({ name, when: when[i] as string })),
});
/** `bandOf`: nothing is known of the payment, and nothing of the receipt. */
export const NOT_PAID = band('Everyone will see', ['once sent', 'once sent', 'once it arrived', 'once settled']);
export const NOT_CHECKED = band('Everyone can see', ['Being checked', 'Being checked', 'Being checked', 'Being checked']);
