import type { ReactNode } from 'react';
import { DEPLOYED, DEPLOYMENT } from '../ground/deployment.ts';
import { REPOSITORY, bnbAddress, bnbTx, zcashTx } from '../ground/links.ts';
import { Address, Link } from '../kit/index.ts';
import { APP_TESTS, CODE_CHANGES, CONTRACT_TESTS, DEFECTS, FORK_TESTS, LIBRARY_TESTS, PAYMENTS, SURVEY, type MainnetPayment } from './facts.ts';
import { Section } from './Section.tsx';

const count = (n: number): string => n.toLocaleString('en-US');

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
    <dd className="grid max-w-text justify-items-start gap-1">{children}</dd>
  </div>
);

export const Evidence = ({ payments = PAYMENTS }: { payments?: readonly MainnetPayment[] }) => (
  <Section title="What is proven today" lead="Counted on 24 December 2026.">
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
      <Row name="Shielded ZEC on this route">
        <p className="font-medium">
          {SURVEY.credited} of {SURVEY.of} payments were taken in full
        </p>
        <p>
          We looked up {SURVEY.of} payments from shielded ZEC that other people sent into this route within {SURVEY.hours} hours. The one that it refused was below its minimum. What the route paid out for them is not part of this count.
        </p>
        <p>The numbers come from the public records of the chains. We counted twice, from different sources.</p>
        {REPOSITORY !== null && <Link away href={`${REPOSITORY}/tree/main/${SURVEY.method}`}>How we counted</Link>}
      </Row>
      <Row name="Tests of the code">
        <p className="font-medium">{count(CONTRACT_TESTS + LIBRARY_TESTS + APP_TESTS)} tests pass</p>
        <p>
          {CONTRACT_TESTS} are for the two contracts, and {FORK_TESTS} of these run on a copy of BNB Chain with the real USDT contract. {count(LIBRARY_TESTS)} are for the library and {count(APP_TESTS)} for the app without its screens.
        </p>
        <p>We put {CODE_CHANGES} mistakes into the contract code, one at a time. A test failed every time.</p>
        <p>Eight hostile reviews by AI agents and long random runs found {DEFECTS} defects. All are fixed.</p>
      </Row>
    </dl>
  </Section>
);
