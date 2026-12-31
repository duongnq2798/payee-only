import { hasSaid, publicFactsOf, type PaySnapshot, type PublicFacts, type ReceiptSnapshot } from '@payeeonly/session';
import { copyText } from '../ground/copy.ts';
import { inUsdt, inZec, moment, shortHex } from '../ground/format.ts';
import { Address } from '../kit/address.tsx';
import { Band } from '../kit/band.tsx';

/** Null: there is no snapshot yet, as in the static HTML. */
export type Seen = { payment: PaySnapshot | null } | { receipt: ReceiptSnapshot | null };

export interface Cell {
  name: string;
  /** Until the fact is public. Once it is, the words that stood there before: the kit lets them fade. */
  when: string;
  value?: string;
  address?: string;
  /** Under the value: its time, or what has to be said about it. */
  time?: string;
}
type Four = readonly [string, string, string, string];

const NAMES: Four = ['Time, ZEC sent', 'Refund address', 'USDT arrived', 'Payee'];
const MAYBE = 'Maybe public already';
const UNREAD = 'Public, not read on this page';
const CHECKING = 'Being checked';
const same = (when: string): Four => [when, when, when, when];
const waiting = (words: Four): Cell[] => NAMES.map((name, i) => ({ name, when: words[i] as string }));

/** `no`: what a cell says as long as its fact is not public. `before`: what it said just before it became public. */
function cellsOf({ sent, refund, arrived, settled }: PublicFacts, no: Four, before: Four): Cell[] {
  const at = (time: number | null): Pick<Cell, 'time'> => (time === null ? {} : { time: moment(time) });
  const is: Array<Partial<Cell> | null> = [
    sent.at === 'yes' ? { value: sent.zat === null ? UNREAD : inZec(sent.zat), ...at(sent.time) } : null,
    refund.at === 'yes' ? (refund.address === null ? { value: UNREAD } : { address: refund.address, ...(refund.shielded && { time: 'a shielded address that the wallet chose' }) }) : null,
    arrived.at === 'yes' ? { value: inUsdt(arrived.amount), ...at(arrived.time) } : null,
    settled.at === 'yes' ? { address: settled.payee } : null,
  ];
  return [sent, refund, arrived, settled].map((fact, i) => ({ name: NAMES[i] as string, when: { no: no[i], maybe: MAYBE, yes: before[i] }[fact.at] as string, ...is[i] }));
}

function ofPayment(s: PaySnapshot): { title: string; cells: Cell[] } | null {
  const facts = publicFactsOf(s);
  if (facts === null) return null;
  // BNB Chain shows the whole amount, and this browser knows of no payment: somebody paid from elsewhere.
  const elsewhere = s.pay.at === 'idle' && s.chain.at === 'blocked' && s.chain.why.code === 'ALREADY_PAID';
  const asked = s.pay.at === 'wallet' || s.pay.at === 'other-tab' || s.pay.at === 'unclear' || s.pay.at === 'sent';
  // In another wallet it is that wallet that chooses the refund address, and not this page.
  const refund = s.other.at !== 'closed' ? 'chosen by that wallet' : s.refund.address === null ? 'once sent' : `${shortHex(s.refund.address)}, once sent`;
  const theirs = hasSaid(s.other) ? 'In the receipt' : "In the payer's receipt";
  const no: Four = elsewhere ? [theirs, theirs, 'once it arrived', 'once settled'] : ['once sent', refund, 'once it arrived', 'once settled'];
  // Once the amount is there, what the payer said is no question any more: the rest stands in the receipt.
  const known: PublicFacts = elsewhere ? { ...facts, sent: { at: 'no' }, refund: { at: 'no' } } : facts;
  return { title: asked || elsewhere || hasSaid(s.other) ? 'Everyone can see' : 'Everyone will see', cells: cellsOf(known, no, [MAYBE, MAYBE, no[2], no[3]]) };
}

/** What the band says. Null: the link was refused, so there is nothing that anyone could see. */
export function bandOf(seen: Seen): { title: string; cells: Cell[] } | null {
  const no: Four = ['once sent', 'once sent', 'once it arrived', 'once settled'];
  if ('payment' in seen) return seen.payment ? ofPayment(seen.payment) : { title: 'Everyone will see', cells: waiting(no) };
  if (seen.receipt?.link.at === 'refused') return null;
  // Nothing runs before the script does, so nothing says that it is being checked.
  if (seen.receipt === null) return { title: 'Everyone can see', cells: waiting(same('Waiting')) };
  const check = seen.receipt.check;
  const cells = check.at === 'done' ? cellsOf(check.publicFacts, no, same(CHECKING)) : waiting(same(check.at === 'failed' ? 'Could not check' : CHECKING));
  return { title: 'Everyone can see', cells };
}

/** The band under a sheet: what is public of this payment, as far as it has happened. */
export function Everyone(seen: Seen) {
  const band = bandOf(seen);
  if (band === null) return null;
  return <Band title={band.title} facts={band.cells.map(({ address, value, ...cell }) => ({ ...cell, value: address === undefined ? value : <Address address={address} name={cell.name} copy={copyText} /> }))} />;
}
