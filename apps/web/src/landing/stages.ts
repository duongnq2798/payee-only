// Every state of the hero, for /_states and the tests: what the sessions made themselves over a simulated world, and what a
// visitor did with the sheet. No page loads this file.
import { whatIf, type PaySnapshot, type ReceiptSnapshot } from '@payeeonly/session';
import { once } from '../shared/staged.tsx';
import { checked, paid, type Stage } from '../shared/stages.ts';
import type { CheatSnapshot } from './cheat.ts';
import { TYPED, type HeroSnapshot } from './hero.ts';
import { START, draftOf, look } from './look.ts';
import { shownPay, shownReceipt } from './shown.ts';
import { UNTOUCHED } from './Cheat.tsx';
import { FIRST_VIEW } from './useHero.ts';

const example = once(() => paid({ startsAt: START, draft: draftOf(TYPED) }));
const receipts = once(async () => checked(await example()));

const hero = (x: Partial<HeroSnapshot> = {}): HeroSnapshot => ({ ...FIRST_VIEW, looked: look(x.typed ?? TYPED), ...x });
const payment = (of: 'ready' | 'wallet' | Stage) => async (): Promise<HeroSnapshot> => {
  const p = await example();
  const pay: PaySnapshot | undefined = of === 'ready' || of === 'wallet' ? p[of] : p.stages.get(of);
  if (!pay) throw new Error(`the simulation did not come to ${of}`);
  return hero({ view: 'payer', crossed: 'drawn', paying: of !== 'ready', pay: shownPay(pay) });
};
const now = (x?: Partial<HeroSnapshot>) => async (): Promise<HeroSnapshot> => hero(x);

export const HEROES: ReadonlyArray<{ name: string; make: () => Promise<HeroSnapshot> }> = [
  { name: 'request', make: now() },
  { name: 'request-typed', make: now({ typed: { ...TYPED, reference: 'Logo files, second half', amount: '120' } }) },
  { name: 'request-loading', make: now({ typed: { ...TYPED, amount: '120' }, looked: null }) },
  { name: 'request-wrong', make: now({ said: true, typed: { ...TYPED, amount: '0', payee: '0xb0Ea289C81Dd4037Fb63Fd89324d11491297829e' } }) },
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
      return hero({ view: 'anyone', crossed: 'drawn', paying: true, pay: shownPay(pay), receipt: shownReceipt(receipt) });
    },
  },
  { name: 'failed', make: now({ view: 'payer', crossed: 'drawn', paying: true, failed: true }) },
];

/** The receipt of the example with ten times the amount in it. */
async function forged(): Promise<ReceiptSnapshot> {
  const { at } = await example();
  const link = (await receipts()).at(-1)?.link;
  if (link?.at !== 'ok') throw new Error('the example has no receipt');
  const { receiptLink } = whatIf(link, { amount: link.terms.amount * 10n }, { deployment: at.deployment, origin: at.ports.page.origin });
  const last = (await checked({ at, receiptLink })).at(-1);
  if (!last) throw new Error('the changed receipt was not checked');
  return last;
}
export const CHEATS: ReadonlyArray<{ name: string; make: () => Promise<CheatSnapshot> }> = [
  { name: 'cheat', make: async () => UNTOUCHED },
  { name: 'cheat-same', make: async () => ({ ...UNTOUCHED, typed: TYPED.amount, looked: look(TYPED) }) },
  { name: 'cheat-wrong', make: async () => ({ ...UNTOUCHED, typed: 'much', looked: look({ ...TYPED, amount: 'much' }), said: true }) },
  { name: 'cheat-checking', make: async () => ({ ...UNTOUCHED, said: true, at: 'checking' }) },
  { name: 'cheat-refused', make: async () => ({ ...UNTOUCHED, said: true, at: 'done', receipt: await forged() }) },
  { name: 'cheat-failed', make: async () => ({ ...UNTOUCHED, said: true, at: 'failed' }) },
];
