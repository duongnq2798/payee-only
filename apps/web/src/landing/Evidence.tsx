// What is proven: our own payments as bars, as long as they took, what stands behind them, and what the route did for others.
import { DEPLOYED, DEPLOYMENT } from '../ground/deployment.ts';
import { REPOSITORY, bnbAddress, bnbSource } from '../ground/links.ts';
import { Address, Folded, Link } from '../kit/index.ts';
import { pathOf } from '../pages.ts';
import { APP_TESTS, CODE_CHANGES, CONTRACT_TESTS, DEFECTS, FORK_TESTS, LIBRARY_TESTS, PAYMENTS, SURVEY, type MainnetPayment } from './facts.ts';

const count = (n: number): string => n.toLocaleString('en-US');

/** From the left edge of the window, each as long as its payment took. The links to the chains stand on the receipt and on /live. */
const Bars = ({ payments }: { payments: readonly MainnetPayment[] }) => {
  const longest = Math.max(...payments.map((p) => p.seconds));
  return (
    <ol className="paid">
      {payments.map((p) => (
        <li key={p.zcashTxid} className="px-frame">
          <svg className="gold-area" aria-hidden="true">
            <rect width={`${(100 * p.seconds) / longest}%`} height="100%" />
          </svg>
          <p className="paid-time">
            {p.seconds}
            <span> s</span>
          </p>
          <p className="paid-what">{p.what}</p>
          <p className="paid-check">
            <Link href={`${pathOf('r')}#${p.receipt}`}>Check the receipt</Link>
          </p>
        </li>
      ))}
    </ol>
  );
};

/** What a person should know before trusting the contract with money: as large as the praise would be. */
const Contract = () => (
  <div className="trust">
    <h3 className="text-section">{DEPLOYED === null ? 'Not there yet' : 'Tested, not audited'}</h3>
    <div>
      <p className="font-medium">Contract on BNB Chain</p>
      <Address address={DEPLOYMENT.factory} whole />
      {DEPLOYED === null ? (
        <p>Its address is known already: it follows from the code.</p>
      ) : (
        <p className="flex flex-wrap gap-x-6">
          <Link away href={bnbSource(DEPLOYMENT.factory)}>Read its source</Link>
          <Link away href={bnbAddress(DEPLOYMENT.factory)}>Look at it on BNB Chain</Link>
        </p>
      )}
    </div>
    <div>
      <p>
        <span className="font-medium">{count(CONTRACT_TESTS + LIBRARY_TESTS + APP_TESTS)} tests pass.</span> Eight hostile reviews by AI agents and long random runs found {DEFECTS} defects. All are fixed.
      </p>
      <Folded title="What they test">
        <div className="grid gap-3 pt-1 pb-4 text-ink-2">
          <p>
            {CONTRACT_TESTS} are for the two contracts, and {FORK_TESTS} of these run on a copy of BNB Chain, {FORK_TESTS - 1} of them with the real USDT contract. {count(LIBRARY_TESTS)} are for the library and {count(APP_TESTS)} for the app without its screens.
          </p>
          <p>We put {CODE_CHANGES} mistakes into the contract code, one at a time. A test failed every time.</p>
          <p>As of 29 December 2026.</p>
        </div>
      </Folded>
    </div>
  </div>
);

/** One point for each payment that was counted: those that were taken as a full field, and the one that was not, open, after the
 *  last of them. They stand there twice: pale, and counted. */
function Points({ row, after: [x, y], className }: { row: number; after: readonly [x: number, y: number]; className: string }) {
  const taken = Array.from({ length: SURVEY.credited }, (_, i) => `M${(i % row) + 0.5} ${Math.floor(i / row) + 0.5}h0`).join('');
  return (
    <svg className={`points ${className}`} viewBox={`0 0 ${x + 1} ${y + 1}`} aria-hidden="true">
      <defs>
        <g id={className}>
          <path d={taken} strokeWidth="0.42" strokeLinecap="round" />
          <circle cx={x + 0.5} cy={y + 0.5} r="0.38" strokeWidth="0.16" />
        </g>
      </defs>
      <use href={`#${className}`} />
      <use href={`#${className}`} />
    </svg>
  );
}

const Survey = () => (
  <section aria-labelledby="survey" className="scene px-frame">
    <div className="survey">
      <h2 id="survey">
        <span className="survey-figure">
          {SURVEY.credited} of {SURVEY.of}
        </span>{' '}
        <span className="text-section">payments were taken in full</span>
      </h2>
      {/* 472 is 8 rows of 59, and 473 is 11 of 43. */}
      <Points row={59} after={[59, 7]} className="points-wide" />
      <Points row={43} after={[42, 10]} className="points-narrow" />
    </div>
    <div className="survey-text">
      <p>
        One point is one payment from shielded ZEC by somebody else that reached the bridge of this route within {SURVEY.hours} hours, on 22 and 23 December 2026. The open one was refused: it was below the minimum. What the route paid out for them is not part of this count.
      </p>
      <div>
        <p className="text-ink-2">The numbers come from the public records of the chains. We counted twice, from different sources.</p>
        {REPOSITORY !== null && (
          <p className="mt-2">
            <Link away href={`${REPOSITORY}/tree/main/${SURVEY.method}`}>How we counted</Link>
          </p>
        )}
      </div>
    </div>
  </section>
);

export const Evidence = ({ payments = PAYMENTS }: { payments?: readonly MainnetPayment[] }) => (
  <>
    <section aria-labelledby="evidence" className="scene">
      <div className="paid-head px-frame">
        <p className="paid-count">{payments.length === 0 ? 'None yet' : payments.length}</p>
        <h2 id="evidence" className="text-section">
          Payments on mainnet
        </h2>
        {payments.length === 0 ? (
          <p>The first one is being prepared. Its ids on both chains will stand here.</p>
        ) : (
          <div>
            <p>Between our own wallets, as a test with real money. The bars: seconds from the Zcash block to the USDT.</p>
            <p className="mt-2">
              <Link href={pathOf('live')}>Watch your browser check all of them</Link>
            </p>
          </div>
        )}
      </div>
      {payments.length > 0 && <Bars payments={payments} />}
      <div className="px-frame">
        <Contract />
      </div>
    </section>
    <Survey />
  </>
);
