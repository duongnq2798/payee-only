import type { ReactNode } from 'react';
import { DEPLOYED, DEPLOYMENT } from '../ground/deployment.ts';
import { REPOSITORY, bnbAddress, bnbSource, bnbTx, zcashTx } from '../ground/links.ts';
import { Address, Folded, Link } from '../kit/index.ts';
import { pathOf } from '../pages.ts';
import { APP_TESTS, CODE_CHANGES, CONTRACT_TESTS, DEFECTS, FORK_TESTS, LIBRARY_TESTS, PAYMENTS, SURVEY, type MainnetPayment } from './facts.ts';
import { Section } from './Section.tsx';

const count = (n: number): string => n.toLocaleString('en-US');

/** What is there, as large as a number would be: "None yet" is an answer like any other. */
const Large = ({ children }: { children: ReactNode }) => <p className="evidence-large">{children}</p>;

const Payments = ({ payments }: { payments: readonly MainnetPayment[] }) =>
  payments.length === 0 ? (
    <>
      <Large>None yet</Large>
      <p>The first one is being prepared. Its ids on both chains will stand here.</p>
    </>
  ) : (
    <>
      <Large>{payments.length}</Large>
      <p>Between our own wallets, as a test with real money. The bars: seconds from the Zcash block to the USDT.</p>
      <ul className="grid gap-3">
        {payments.map((p) => (
          <li key={p.zcashTxid}>
            <div className="bar">
              <span className="font-medium">{p.what}</span>
              <span>{p.seconds} s</span>
              <svg aria-hidden="true">
                <rect x="-4" width={`${(100 * p.seconds) / Math.max(...payments.map((o) => o.seconds))}%`} height="100%" rx="4" />
              </svg>
            </div>
            <p className="flex flex-wrap gap-x-6">
              <Link href={`${pathOf('r')}#${p.receipt}`}>Check the receipt</Link>
              <Link away href={zcashTx(p.zcashTxid)}>Sent on Zcash</Link>
              <Link away href={bnbTx(p.settledIn)}>Settled on BNB Chain</Link>
            </p>
          </li>
        ))}
      </ul>
      <Link href={pathOf('live')}>Watch your browser check all of them</Link>
    </>
  );

/** 473 is 11 rows of 53 without the 22 by 5 at the upper left: there stands the number. */
const FIELD = { row: 53, less: { columns: 22, rows: 5 } };
/** A phone has the number over the points. */
const PLAIN = { row: 30, less: { columns: 0, rows: 0 } };

/** One point for each payment that was counted. Those that were not taken stand open, at the end: the order means nothing. */
export function Points({ taken, of, field: { row, less } = PLAIN, className = '' }: { taken: number; of: number; field?: typeof FIELD; className?: string }) {
  const all: Array<readonly [x: number, y: number]> = [];
  for (let i = 0; all.length < of; i++) {
    const [x, y] = [i % row, Math.floor(i / row)];
    if (x >= less.columns || y >= less.rows) all.push([x + 0.5, y + 0.5]);
  }
  return (
    <svg className={`points ${className}`} viewBox={`0 0 ${row} ${Math.ceil(all.at(-1)?.[1] ?? 0)}`} aria-hidden="true">
      <path d={all.slice(0, taken).map(([x, y]) => `M${x} ${y}h0`).join('')} stroke="currentColor" strokeWidth="0.42" strokeLinecap="round" />
      {all.slice(taken).map(([x, y]) => (
        <circle key={`${x} ${y}`} cx={x} cy={y} r="0.36" fill="none" className="stroke-gold" strokeWidth="0.14" />
      ))}
    </svg>
  );
}

const Fact = ({ name, wide, children }: { name: string; wide?: boolean; children: ReactNode }) => (
  <div data-wide={wide || undefined}>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);

export const Evidence = ({ payments = PAYMENTS }: { payments?: readonly MainnetPayment[] }) => (
  <Section id="evidence" className="stacked" title="What is proven today" lead={<p className="text-body">As of 29 December 2026.</p>}>
    <dl className="evidence">
      <Fact name="Contract on BNB Chain">
        <Large>{DEPLOYED === null ? 'Not there yet' : 'Tested, not audited'}</Large>
        <p>{DEPLOYED === null ? 'Its address is known already: it follows from the code.' : 'Its code and its record are public.'}</p>
        <Address address={DEPLOYMENT.factory} whole />
        {DEPLOYED !== null && (
          <p className="flex flex-wrap gap-x-6">
            <Link away href={bnbAddress(DEPLOYMENT.factory)}>Look at it on BNB Chain</Link>
            <Link away href={bnbSource(DEPLOYMENT.factory)}>Read its source</Link>
          </p>
        )}
      </Fact>
      <Fact name="Payments on mainnet">
        <Payments payments={payments} />
      </Fact>
      <Fact name="Shielded ZEC on this route" wide>
        <div className="survey">
          <div className="survey-count">
            <p>
              {SURVEY.credited} of {SURVEY.of}
            </p>
            <p>payments were taken in full</p>
          </div>
          <Points taken={SURVEY.credited} of={SURVEY.of} field={FIELD} className="points-field" />
          <Points taken={SURVEY.credited} of={SURVEY.of} className="points-plain" />
        </div>
        <div className="survey-text">
          <p>
            One point is one payment from shielded ZEC by somebody else that reached the bridge of this route within {SURVEY.hours} hours, on 22 and 23 December 2026. The open one was refused: it was below the minimum. What the route paid out for them is not part of this count.
          </p>
          <p className="text-small text-ink-2">The numbers come from the public records of the chains. We counted twice, from different sources.</p>
          {REPOSITORY !== null && <Link away href={`${REPOSITORY}/tree/main/${SURVEY.method}`}>How we counted</Link>}
        </div>
      </Fact>
      <Fact name="Tests of the code" wide>
        <div className="tested">
          <Large>{count(CONTRACT_TESTS + LIBRARY_TESTS + APP_TESTS)} tests pass</Large>
          <div>
            <p>Eight hostile reviews by AI agents and long random runs found {DEFECTS} defects. All are fixed.</p>
            <Folded title="What they test">
              <div className="grid gap-3 pt-1 pb-4 text-ink-2">
                <p>
                  {CONTRACT_TESTS} are for the two contracts, and {FORK_TESTS} of these run on a copy of BNB Chain, {FORK_TESTS - 1} of them with the real USDT contract. {count(LIBRARY_TESTS)} are for the library and {count(APP_TESTS)} for the app without its screens.
                </p>
                <p>We put {CODE_CHANGES} mistakes into the contract code, one at a time. A test failed every time.</p>
              </div>
            </Folded>
          </div>
        </div>
      </Fact>
    </dl>
  </Section>
);
