// What a request adds to what wallets do already. Nothing beyond research/evidence/wallet-payments-2026-12-23.md.
import { Section } from './Section.tsx';

const HALVES: ReadonlyArray<{ title: string; who: string; rows: ReadonlyArray<[name: string, text: string]> }> = [
  {
    title: 'The wallet',
    who: "The payer's half",
    rows: [
      ['Shielded ZEC to pay from', 'Zodl and Noir Wallet hold it, and swap from it.'],
      ['An exact amount', 'In Zodl the payer types it, and the address it goes to.'],
      ['A line in a list', 'Zodl shows the payer each payment, with a note.'],
    ],
  },
  {
    title: 'The request',
    who: "The payee's half",
    rows: [
      ['Terms that nobody can change', 'Amount, payee, expiry and reference make the address. One cent more is another address.'],
      ['A record that a contract can read', 'BNB Chain keeps what was paid for which request.'],
      ['A receipt that a third person can check', 'It rests on public data, not on our word.'],
    ],
  },
];

export const Adds = () => (
  <Section title="What a request adds" lead="Zodl and Noir Wallet already let a payer pay from shielded ZEC, exact amounts included. A request brings the other half.">
    <div className="grid rounded-sheet bg-sheet min-[48rem]:grid-cols-2 min-[48rem]:grid-rows-[repeat(4,auto)]">
      {HALVES.map(({ title, who, rows }, half) => (
        <div key={title} className={`p-4 min-[29rem]:p-6 min-[48rem]:row-span-4 min-[48rem]:grid min-[48rem]:grid-rows-subgrid ${half === 1 ? 'border-t border-line-sheet min-[48rem]:border-t-0 min-[48rem]:border-l' : ''}`}>
          <div className="pb-4">
            <p className="text-small text-ink-2">{who}</p>
            <h3 className="text-title">{title}</h3>
          </div>
          <dl className="min-[48rem]:row-span-3 min-[48rem]:grid min-[48rem]:grid-rows-subgrid">
            {rows.map(([name, text]) => (
              <div key={name} className="border-t border-line-sheet py-3">
                <dt className="font-medium">{name}</dt>
                <dd className="text-ink-2">{text}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </div>
    <p className="mt-3 text-small text-ink-2">What the wallets do was read on their public pages on 23 December 2026.</p>
  </Section>
);
