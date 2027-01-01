// What is proven: our own payments as bars, as long as they took, and what stands behind them.
import { DEPLOYED, DEPLOYMENT } from '../ground/deployment.ts';
import { bnbAddress, bnbSource, bnbTx, zcashTx } from '../ground/links.ts';
import { Address, Folded, Link } from '../kit/index.ts';
import { pathOf } from '../pages.ts';
import { APP_TESTS, CODE_CHANGES, CONTRACT_TESTS, COUNTED, DEFECTS, FORK_TESTS, LIBRARY_TESTS, PAYMENTS, type MainnetPayment } from './facts.ts';

const count = (n: number): string => n.toLocaleString('en-US');

/** From the left edge of the window, each as long as its payment took. Beside it the receipt, and the two transactions in the explorers of the chains. */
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
          <p className="paid-links">
            <Link href={`${pathOf('r')}#${p.receipt}`}>Check the receipt</Link>
            <Link away href={zcashTx(p.zcashTxid)}>Sent on Zcash</Link>
            <Link away href={bnbTx(p.settledIn)}>Settled on BNB Chain</Link>
          </p>
        </li>
      ))}
    </ol>
  );
};

/** What a person should know before trusting the contract with money: as large as the praise would be. */
const Contract = () => (
  <div className="trust">
    <h3 className="text-section">
      {DEPLOYED === null ? (
        'Not there yet'
      ) : (
        // Two words in one line, but not with letters twice as large in a narrow window.
        <>
          Tested, <span className="min-[20rem]:whitespace-nowrap">not audited</span>
        </>
      )}
    </h3>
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
          <p>As of {COUNTED}.</p>
        </div>
      </Folded>
    </div>
  </div>
);

export const Evidence = ({ payments = PAYMENTS }: { payments?: readonly MainnetPayment[] }) => (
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
);
