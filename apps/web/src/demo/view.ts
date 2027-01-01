// What stands in the band and beside the sheet: it follows from the snapshot of the stage, and from nothing else.
import { clock, zec } from '../ground/format.ts';
import { pathOf, type PageName } from '../pages.ts';
import { REAL } from '../shared/simulation.ts';
import type { StageSnapshot } from './stage.ts';
import { TROUBLES, worksOn, type Trouble } from './troubles.ts';

export interface Stop {
  text: string;
  /** Where it leads. Null: not known yet, as in the static HTML. */
  href: string | null;
  current: boolean;
  /** The way on, once this page has nothing left to press for it. */
  next: boolean;
  /** Why there is nothing to lead to, and the way to an example. */
  none: { why: string; way: string; href: string } | null;
}
export interface BandView {
  tour: Stop[];
  /** What the time does, in place of the tour, and the press that changes it. */
  time: { says: string; short: string; press: string; held: boolean } | null;
}

/** Without the origin and `/demo`: a link of this site, whatever its host is called. */
const local = (link: string): string => link.replace(/^https?:\/\/[^/]+/, '');

export function bandOf(page: PageName, s: StageSnapshot | null): BandView {
  const tour: Stop[] = [
    { text: 'The payee asks', href: pathOf(page === 'demo/shop' || s?.shop ? 'demo/shop' : 'demo/new'), current: page === 'demo/new' || page === 'demo/requests' || page === 'demo/shop', next: false, none: null },
    {
      text: 'The payer pays',
      href: s?.request ? local(s.request) : null,
      current: page === 'demo/pay',
      next: false,
      none: s && !s.request ? { why: 'Nobody has asked for money yet. Make a request, or take an example.', way: 'Open the example', href: pathOf('demo/pay') } : null,
    },
    {
      text: 'Anyone checks',
      href: s?.receipt ? local(s.receipt) : null,
      current: page === 'demo/r',
      next: s?.ended ?? false,
      none: s && !s.receipt ? { why: 'Nobody has paid yet. The receipt exists once the wallet has sent the payment.', way: 'Take an example', href: pathOf('demo/r') } : null,
    },
  ];
  if (!s || s.time === 'off') return { tour, time: null };
  return {
    tour,
    time:
      s.time === 'running'
        ? { says: 'Time runs faster here: a minute in about a second.', short: 'A minute in about a second', press: 'Stop', held: true }
        : { says: 'Time runs as it does outside. In this simulation a payment takes about eight minutes.', short: 'Time runs as it does outside', press: 'Go on faster', held: false },
  };
}

export type WalletView =
  | { at: 'idle'; says: string }
  /** `facts`: what a person compares. `also`: what the wallet names besides. `slim`: beside the question stands what must stay
   *  in sight, the checks of a receipt. */
  | { at: 'asks'; says: string; slim: boolean; asks: string; facts: Array<{ name: string; value: string; address?: true; lines?: true }>; also: Array<{ name: string; value: string }>; note: string };

const IDLE: Partial<Record<PageName, string>> = {
  'demo/new': 'This page opens with an example, and you can change it. A request needs no wallet.',
  'demo/shop': 'Nothing to approve. It asks on the payment page, in the other tab.',
  'demo/pay': 'Nothing to approve. It asks here when you connect, pay or sign.',
};

export function walletOf(page: PageName, s: StageSnapshot | null, settled = false): WalletView {
  const q = s?.question;
  const says = settled ? 'This payment is done. Nothing is left to approve.' : IDLE[page] ?? 'Nothing to approve. It asks here when you settle.';
  if (!s || !q) return { at: 'idle', says };
  const asking = { at: 'asks', says, slim: page === 'demo/r' } as const;
  const site = { name: 'Site', value: s.site };
  if (q.ask === 'connect') return { ...asking, asks: 'Connect to this site?', facts: [], also: [site], note: 'The site may then ask for a payment. The wallet asks again before it sends one.' };
  if (q.ask === 'sign') return { ...asking, asks: 'Sign this text?', facts: [{ name: 'Text', value: q.text, lines: true }], also: [site], note: 'It signs with the key of the transparent address. Nothing is sent.' };
  if (q.ask === 'shield')
    return { ...asking, asks: 'Shield your ZEC?', facts: [], also: [site, { name: 'From', value: 'transparent funds' }, { name: 'To', value: 'your own shielded funds' }], note: 'The ZEC stays in this wallet. The wait of a few blocks takes about two seconds here.' };
  if (q.ask === 'settle')
    return {
      ...asking,
      asks: 'Send this call on BNB Chain?',
      facts: [{ name: 'Contract', value: q.tx.to, address: true }],
      also: [site, { name: 'Amount', value: '0 BNB' }],
      note: 'The call settles. The contract can send the money only to the payee.',
    };
  return {
    ...asking,
    asks: 'Send this payment?',
    facts: [{ name: 'Amount', value: `${zec(q.amount)} ZEC` }, { name: 'To', value: q.to, address: true }],
    also: [site, { name: 'From', value: 'shielded funds' }, ...(q.fee === null ? [] : [{ name: 'Fee', value: `${zec(q.fee)} ZEC` }])],
    note: s.on.includes('declines') ? 'The payer is about to decline.' : 'Compare the amount and the address with the page.',
  };
}

export interface Offer {
  press: string;
  says: string;
  busy: boolean;
  failed: string | null;
}

export interface SideView {
  wallet: WalletView;
  /** Time that a person has to move, in words and as a press. */
  wait: { says: string; press: string } | null;
  /** The payment waits to be settled: the way to the page where the payee does it, or back to the shop that does. Once all is
   *  settled, the way out of the simulation. */
  settle: { says: string; press: string; href: string; gold?: true } | null;
  troubles: Array<Pick<Trouble, 'id' | 'title' | 'rule' | 'how'> & { on: boolean; /** Why it can do nothing now. */ off: string | null }>;
  /** What is switched on, wherever it shows, as parts of a sentence. */
  on: string[];
}

function waitOf(s: StageSnapshot | null): SideView['wait'] {
  if (!s?.wait || s.question) return null;
  if ('until' in s.wait) return { says: `Until ${clock(s.wait.until)} a block could still take the payment. This page makes the payer wait for that moment.`, press: `Move the time to ${clock(s.wait.until)}` };
  return { says: 'Time runs as it does outside. Somebody who waits sees what became of the payment.', press: 'Let time run faster' };
}

/** What a page offers while it is empty, whatever the stage knows by then. */
export function offerOf(page: PageName, s: StageSnapshot | null): Offer {
  return {
    ...(page === 'demo/requests'
      ? { press: 'Fill the list with examples', says: 'Seven requests, one of every kind: open, paid in part, arrived, paid, overpaid, expired, and one without a reference.' }
      : { press: 'Take the example receipt', says: 'Of a request that was made, paid and settled in this simulation.' }),
    busy: s?.making ?? false,
    failed: s?.failed ? 'The example could not be made. This browser may keep nothing for this site, or a part of the page did not load. Try again.' : null,
  };
}

function settleOf(page: PageName, s: StageSnapshot | null, settled: boolean): SideView['settle'] {
  if (s && settled) return { says: 'That was the whole way, from the request to the receipt. A real request starts the same way.', press: REAL.text, href: REAL.href, gold: true };
  if (!s || page !== 'demo/pay') return null;
  const shop = { press: 'Back to the shop', href: pathOf('demo/shop') };
  if (s.shop === 'shipped') return { says: 'The shop has been paid. Go back to its tab.', ...shop };
  if (!s.arrived) return null;
  if (s.shop) return { says: 'The shop settles this by itself. Go back to its tab.', ...shop };
  return { says: 'The USDT waits at the address of the request. In this simulation you are the payee as well.', press: 'Settle it as the payee', href: pathOf('demo/requests') };
}

const troublesOf = (page: PageName, s: StageSnapshot | null): SideView['troubles'] =>
  TROUBLES.filter((t) => t.on.includes(page)).map(({ id, title, rule, how }) => {
    const trouble = { id, title, rule, how, on: s?.on.includes(id) ?? false, off: null };
    if (page !== 'demo/shop' || id !== 'part') return trouble;
    return { ...trouble, rule: 'The button says so and takes the press away.', off: s?.shop === 'waits' ? null : 'Order the print first.' };
  });

/** `settled`: the receipt on this page is paid and with the payee. */
export const sideOf = (page: PageName, s: StageSnapshot | null, settled = false): SideView => ({
  wallet: walletOf(page, s, settled),
  wait: waitOf(s),
  settle: settleOf(page, s, settled),
  troubles: troublesOf(page, s),
  on: TROUBLES.filter((t) => s?.on.includes(t.id) && worksOn(t, page)).map((t) => t.title.charAt(0).toLowerCase() + t.title.slice(1)),
});
