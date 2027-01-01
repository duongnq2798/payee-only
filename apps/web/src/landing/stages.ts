// Every state of the running sheet and of the changeable receipt, for /_states and the tests: what the sessions made themselves over a simulated world, and what a
// visitor did with the sheet. No page loads this file.
import { checkDraft, whatIf, type PaySnapshot } from '@payeeonly/session';
import type { Address } from 'viem';
import { once } from '../shared/staged.tsx';
import { checked, paid, type Stage } from '../shared/stages.ts';
import type { CheatSnapshot, Verdict } from './cheat.ts';
import { OTHER_PAYEE } from './first.ts';
import { TYPED, type RunSnapshot, type Typed } from './run.ts';
import { START, draftOf, look } from './look.ts';
import { shownPay, shownReceipt, shownVerdict } from './shown.ts';
import { UNCHANGED } from './useCheat.ts';
import { FIRST_VIEW } from './useRun.ts';

/** The payee's address with its last character changed. */
export const WRONG_CHARACTER = '0xb0Ea289C81Dd4037Fb63Fd89324d11491297829e';

const example = once(() => paid({ startsAt: START, draft: draftOf(TYPED) }));
const receipts = once(async () => checked(await example()));

const run = (x: Partial<RunSnapshot> = {}): RunSnapshot => ({ ...FIRST_VIEW, looked: look(x.typed ?? TYPED), ...x });
const payment = (of: 'ready' | 'wallet' | Stage) => async (): Promise<RunSnapshot> => {
  const p = await example();
  const pay: PaySnapshot | undefined = of === 'ready' || of === 'wallet' ? p[of] : p.stages.get(of);
  if (!pay) throw new Error(`the simulation did not come to ${of}`);
  return run({ view: 'payer', crossed: 'drawn', paying: of !== 'ready', pay: shownPay(pay) });
};
const now = (x?: Partial<RunSnapshot>) => async (): Promise<RunSnapshot> => run(x);

export const RUNS: ReadonlyArray<{ name: string; make: () => Promise<RunSnapshot> }> = [
  { name: 'request', make: now() },
  { name: 'request-typed', make: now({ typed: { ...TYPED, reference: 'Logo files, second half', amount: '120' } }) },
  { name: 'request-loading', make: now({ typed: { ...TYPED, amount: '120' }, looked: null }) },
  { name: 'request-wrong', make: now({ said: true, typed: { ...TYPED, amount: '0', payee: WRONG_CHARACTER } }) },
  { name: 'request-fixed', make: now({ crossed: 'drawing' }) },
  { name: 'payment-loading', make: now({ view: 'payer', crossed: 'drawn' }) },
  { name: 'payment-ready', make: payment('ready') },
  { name: 'payment-wallet', make: payment('wallet') },
  { name: 'payment-sent', make: payment('sent') },
  { name: 'payment-seen', make: payment('seen') },
  { name: 'payment-converting', make: payment('converting') },
  { name: 'payment-arrived', make: payment('delivered') },
  { name: 'payment-settled', make: payment('settled') },
  { name: 'receipt-checking', make: now({ view: 'anyone', crossed: 'drawn', paying: true }) },
  {
    name: 'receipt-done',
    make: async () => {
      const pay = (await example()).stages.get('settled');
      const receipt = (await receipts()).at(-1);
      if (!pay || !receipt) throw new Error('the simulation did not come to a receipt');
      return run({ view: 'anyone', crossed: 'drawn', paying: true, pay: shownPay(pay), receipt: shownReceipt(receipt) });
    },
  },
  { name: 'failed', make: now({ view: 'payer', crossed: 'drawn', paying: true, failed: true }) },
];

/** The receipt of the example with other terms in it, as the checks of the app see it. */
async function forged(change: Partial<Typed>): Promise<CheatSnapshot> {
  const typed = { ...TYPED, ...change };
  const { at } = await example();
  const link = (await receipts()).at(-1)?.link;
  if (link?.at !== 'ok') throw new Error('the example has no receipt');
  const { terms } = checkDraft(draftOf(typed), { now: START, deployment: at.deployment, simulated: true });
  if (!terms) throw new Error('these terms are not right');
  const { amount, payee, expiry } = terms;
  const { receiptLink } = whatIf(link, { amount, payee, expiry }, { deployment: at.deployment, origin: at.ports.page.origin });
  const last = (await checked({ at, receiptLink })).at(-1);
  if (!last) throw new Error('the changed receipt was not checked');
  // The address of the page has a salt of its own, and the simulated one another.
  return { ...UNCHANGED, typed, looked: { ...look(typed), address: shownVerdict(last).address as Address }, verdict: shownVerdict(last) };
}
/** The verdict on the example itself, from the checks. */
export const paidVerdict = async (): Promise<Verdict> => {
  const last = (await receipts()).at(-1);
  if (!last) throw new Error('the simulation did not come to a receipt');
  return shownVerdict(last);
};
const changed = (change: Partial<Typed>, x: Partial<CheatSnapshot> = {}): CheatSnapshot => {
  const typed = { ...TYPED, ...change };
  return { ...UNCHANGED, typed, looked: look(typed), ...x };
};
export const CHEATS: ReadonlyArray<{ name: string; make: () => Promise<CheatSnapshot> }> = [
  { name: 'cheat', make: async () => UNCHANGED },
  { name: 'cheat-same', make: async () => changed({ amount: '48.5' }) },
  { name: 'cheat-loading', make: async () => changed({ amount: '48.51' }, { looked: null }) },
  { name: 'cheat-checking', make: async () => changed({ amount: '48.51' }) },
  { name: 'cheat-amount', make: () => forged({ amount: '48.51' }) },
  { name: 'cheat-payee', make: () => forged({ payee: OTHER_PAYEE }) },
  { name: 'cheat-expiry', make: () => forged({ expiry: '2027-01-06T12:00' }) },
  { name: 'cheat-again', make: async () => ({ ...(await forged({ amount: '48.51' })), typed: { ...TYPED, amount: '48.52' }, looked: look({ ...TYPED, amount: '48.52' }) }) },
  { name: 'cheat-wrong', make: async () => changed({ amount: 'much' }) },
  { name: 'cheat-early', make: async () => changed({ expiry: '2027-01-03T12:00' }) },
  { name: 'cheat-failed', make: async () => changed({ amount: '48.51' }, { failed: true }) },
];
