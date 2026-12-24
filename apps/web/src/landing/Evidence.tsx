import type { ReactNode } from 'react';
import { DEPLOYED, DEPLOYMENT } from '../ground/deployment.ts';
import { bnbAddress, bnbTx, zcashTx } from '../ground/links.ts';
import { Address, Link } from '../kit/index.ts';
import { APP_TESTS, CODE_CHANGES, CONTRACT_TESTS, DEFECTS, FORK_TESTS, LIBRARY_TESTS, PAYMENTS, SURVEY, type MainnetPayment } from './facts.ts';
import { Section } from './Section.tsx';

const count = (n: number): string => n.toLocaleString('en-US');

const COUNTED: ReadonlyArray<[number: string, name: string, meaning: string]> = [
  [count(CONTRACT_TESTS), 'tests of the two contracts pass', `${FORK_TESTS} of them run on a copy of BNB Chain, with the real USDT contract.`],
  [count(CODE_CHANGES), 'changes to the contract code, all caught', 'Each was one mistake made on purpose. A test failed every time.'],
  [count(LIBRARY_TESTS), 'tests of the library pass', 'It computes the address of a request and checks a receipt.'],
  [count(APP_TESTS), 'tests of the app without its screens pass', `Eight hostile reviews and long random runs found ${DEFECTS} defects. All are fixed.`],
  [`${SURVEY.credited} of ${SURVEY.of}`, "other people's payments from shielded ZEC were taken in full", `The route got them within ${SURVEY.hours} hours of public data. The one it refused was below its minimum.`],
];

const Payments = ({ payments }: { payments: readonly MainnetPayment[] }) =>
  payments.length === 0 ? (
    <>
      <p className="font-medium">None yet</p>
      <p>The first one is being prepared. Its ids on both chains will stand here.</p>
    </>
  ) : (
    <ul className="grid gap-3">
      {payments.map((p) => (
        <li key={p.zcashTxid}>
          <p className="font-medium">{p.what}</p>
          <p className="flex flex-wrap gap-x-6">
            <Link away href={zcashTx(p.zcashTxid)}>Sent on Zcash</Link>
            <Link away href={bnbTx(p.settledIn)}>Settled on BNB Chain</Link>
          </p>
        </li>
      ))}
    </ul>
  );

const Row = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="grid gap-x-12 gap-y-1 border-t border-line py-6 min-[60rem]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
    <dt className="text-title">{name}</dt>
    <dd>{children}</dd>
  </div>
);

export const Evidence = ({ payments = PAYMENTS }: { payments?: readonly MainnetPayment[] }) => (
  <Section title="What is proven today" lead="Counted on 24 December 2026.">
    <ul>
      {COUNTED.map(([number, name, meaning]) => (
        <li key={name} className="grid gap-x-12 gap-y-1 border-t border-line py-6 min-[60rem]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] min-[60rem]:items-baseline">
          <p className="text-section tabular-nums">{number}</p>
          <div>
            <p className="text-title">{name}</p>
            <p className="max-w-text">{meaning}</p>
          </div>
        </li>
      ))}
    </ul>
    <dl className="border-b border-line">
      <Row name="Contract on BNB Chain">
        <p className="font-medium">{DEPLOYED === null ? 'Not there yet' : 'Tested, not audited'}</p>
        <p>{DEPLOYED === null ? 'Its address is known already: it follows from the code.' : 'Its code and its record are public.'}</p>
        <div className="mt-2">
          <Address address={DEPLOYMENT.factory} whole />
        </div>
        {DEPLOYED !== null && <Link away href={bnbAddress(DEPLOYMENT.factory)}>Look at it on BNB Chain</Link>}
      </Row>
      <Row name="Payments on mainnet">
        <Payments payments={payments} />
      </Row>
    </dl>
  </Section>
);
