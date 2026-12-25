// What a request adds to what wallets do already. Nothing beyond research/evidence/wallet-payments-2026-12-23.md.
import type { ReactNode } from 'react';
import { inUsdt, shortHex, usdt } from '../ground/format.ts';
import { Strokes } from '../kit/index.ts';
import { Drawing } from '../kit/mark.tsx';
import { CHECKS, FIRST, PAID } from './first.ts';
import { TYPED } from './run.ts';
import { Section } from './Section.tsx';

/** The three things of the example: its terms, what `invoices(id)` of the contract answers, and its verdict. A function: Kept.tsx. */
const adds = (): ReadonlyArray<{ name: string; text: string; thing: ReactNode }> => [
  {
    name: 'Terms that nobody can change',
    text: 'Amount, payee, expiry and reference make the address. One cent more is another address.',
    thing: (
      <>
        <p className="chain-name">
          Request <Strokes />
        </p>
        <p className="font-mono text-small">{TYPED.reference}</p>
        <p className="chain-large">
          {usdt(FIRST.amount)} <small>USDT</small>
        </p>
        <p className="font-mono text-small">
          <span aria-hidden="true">→ </span>
          {shortHex(FIRST.address)}
        </p>
      </>
    ),
  },
  {
    name: 'A record that a contract can read',
    text: 'BNB Chain keeps what was paid for which request.',
    thing: (
      <>
        <p className="chain-name">Record on BNB Chain</p>
        <dl className="chain-record">
          <div>
            <dt>totalPaid</dt>
            <dd>{inUsdt(FIRST.amount)}</dd>
          </div>
          <div>
            <dt>settlements</dt>
            <dd>1</dd>
          </div>
        </dl>
      </>
    ),
  },
  {
    name: 'A receipt that a third person can check',
    text: 'It rests on public data, not on our word.',
    thing: (
      <>
        <p className="chain-name">Receipt</p>
        <p className="chain-verdict">{PAID.headline}</p>
        <p className="chain-checks">
          {CHECKS.map((check) => (
            <Drawing key={check} state="done" gold />
          ))}
          <span>
            {CHECKS.length} of {CHECKS.length} pass
          </span>
        </p>
      </>
    ),
  },
];

export const Adds = () => (
  <Section
    id="adds"
    className="stacked"
    title="What a request adds"
    lead={
      <>
        <p>Zodl and Noir Wallet already let a payer pay from shielded ZEC, exact amounts included. A request brings the payee's half.</p>
        <p className="mt-2 text-small text-ink-2">What the wallets do was read on their public pages on 23 December 2026.</p>
      </>
    }
  >
    <p className="chain-example">
      <span className="instrument-chip">Example</span>
    </p>
    <ol className="chain">
      {adds().map(({ name, text, thing }) => (
        <li key={name}>
          <div className="chain-thing" translate="no">
            {thing}
          </div>
          <h3>{name}</h3>
          <p className="text-ink-2">{text}</p>
        </li>
      ))}
    </ol>
  </Section>
);
