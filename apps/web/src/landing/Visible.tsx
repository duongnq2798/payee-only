// What everyone can see of a payment, and what stays shielded: the strip of its five steps, the sentence, the two lists.
import type { ReactNode } from 'react';
import { SHIELDED } from '../shared/Stays.tsx';
import { Section } from './Section.tsx';

/** docs/SPEC.md section 2, word for word. */
export const PRIVACY =
  "The payer's funds stay shielded: the payment reveals no balance, history or shielded address of the payer. The payment itself is public (amount, time, payee), and the refund address the payer supplies is publicly linked to it.";

interface StripStep {
  title: string;
  text: string;
  becomes: [name: string, what: string];
}
const PUBLIC = 'Everyone can see';
const STEPS: readonly StripStep[] = [
  { title: 'Sent from the wallet', text: 'The payer approves one payment in Noir Wallet. It comes out of shielded ZEC.', becomes: ['Stays shielded', 'Balance, shielded history, shielded address'] },
  { title: 'Seen on Zcash', text: 'The ZEC goes to the deposit address of this one payment.', becomes: [PUBLIC, 'Time, amount of ZEC, refund address'] },
  { title: 'Taken by the route', text: 'NEAR Intents, a public service, changes the ZEC into USDT.', becomes: [PUBLIC, 'How far the exchange is'] },
  { title: 'Arrived on BNB Chain', text: 'The exact amount is at the address of the request.', becomes: [PUBLIC, 'Time, amount of USDT'] },
  { title: 'Settled to the payee', text: 'One press by anyone. The money can go nowhere else.', becomes: [PUBLIC, "The payee's wallet"] },
];

const SEEN = ['When the ZEC was sent, and how much', 'The refund address, and what comes back to it', 'The amount of USDT, and when it arrived', 'The address of the request, and the payee'];

const List = ({ title, items, after }: { title: string; items: readonly string[]; after?: ReactNode }) => (
  <div>
    <h3 className="text-title">{title}</h3>
    <ul className="mt-3 border-b border-line">
      {items.map((i) => (
        <li key={i} className="border-t border-line py-3">
          {i}
        </li>
      ))}
    </ul>
    {after && <p className="mt-3 text-small text-ink-2">{after}</p>}
  </div>
);

export const Visible = () => (
  <Section title="What everyone can see" lead="A payment has five steps. White is the payer's side, orange is public.">
    <ol className="grid gap-2 rounded-ground bg-public p-2 text-on-public min-[60rem]:grid-cols-5 min-[60rem]:gap-4 min-[60rem]:p-4">
      {STEPS.map(({ title, text, becomes: [name, what] }, i) => (
        <li key={title} className={`grid gap-4 rounded-sheet p-4 min-[40rem]:max-[60rem]:grid-cols-2 min-[60rem]:row-span-2 min-[60rem]:grid-rows-subgrid ${i === 0 ? 'bg-sheet text-ink' : ''}`}>
          <div>
            <h3 className="text-title">{title}</h3>
            <p className="mt-2">{text}</p>
          </div>
          <div className={`self-start border-t-[3px] pt-3 text-small ${i === 0 ? 'border-line-sheet' : ''}`}>
            <p>{name}</p>
            <p className="font-medium">{what}</p>
          </div>
        </li>
      ))}
    </ol>
    <div className="mt-12 grid gap-x-12 gap-y-8 min-[60rem]:mt-16 min-[60rem]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <p className="text-[1.375rem]/[1.875rem] tracking-[-0.01em] min-[60rem]:text-[1.875rem]/[2.5rem] min-[60rem]:tracking-[-0.02em]">{PRIVACY}</p>
      <p className="self-end">From the moment the ZEC is sent, the public record of the route names the refund address, the amount and the address of the request.</p>
    </div>
    <div className="mt-12 grid gap-x-12 gap-y-8 min-[48rem]:grid-cols-2">
      <List title={PUBLIC} items={SEEN} after="Two payments with the same refund address can be linked to each other." />
      <List title="Stays shielded" items={SHIELDED} />
    </div>
  </Section>
);
