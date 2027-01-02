import type { ReceiptSnapshot } from '@payeeonly/session';
import { DEPLOYMENT } from '../ground/deployment.ts';
import { EVIDENCE_PAGE, TESTNET_PAGE, bnbAddress, bnbSource, bnbTx, zcashTx } from '../ground/links.ts';
import { Holding, Link, Mark } from '../kit/index.ts';
import { PAYMENTS, TESTNET_TRANSACTIONS } from '../landing/facts.ts';
import { pathOf } from '../pages.ts';
import { nameOf } from './Ours.tsx';
import { isOver, isUnread } from './receipts.ts';
import { rowOf } from './view.ts';

/** The table fills itself while a person looks: its values are the answers that this browser gets. */
export function Receipts({ receipts }: { receipts: ReadonlyArray<ReceiptSnapshot | null> }) {
  const checked = receipts.filter(isOver).length;
  const passed = receipts.filter((r) => rowOf(r).passed).length;
  const unread = receipts.filter(isUnread).length;
  // On a phone a row is no longer laid out as one, and without the roles some browsers would then say that it is no table.
  return (
    <section className="tile live-receipts" aria-labelledby="receipts">
      <div className="tile-head">
        <h2 id="receipts">Our four real payments</h2>
        <p className="stamp" data-live role="status">
          {checked < PAYMENTS.length ? `${checked} of ${PAYMENTS.length} checked` : `Live, ${passed} of ${PAYMENTS.length} pass${unread > 0 ? `, ${unread} without an answer` : ''}`}
        </p>
      </div>
      <table className="receipts" role="table">
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col" role="columnheader">Payment</th>
            <th scope="col" role="columnheader">Arrived</th>
            <th scope="col" role="columnheader">Paid</th>
            <th scope="col" role="columnheader">Time</th>
            <th scope="col" role="columnheader">Look yourself</th>
            <th scope="col" role="columnheader">What this check says</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {PAYMENTS.map((p, i) => {
            const { passed: isPassed, amount, zec, seconds, mark, word } = rowOf(receipts[i] ?? null);
            const over = isOver(receipts[i] ?? null);
            const value = (v: string | null, like: string) => v ?? (over ? 'Not read' : <Holding like={like} name="Not read yet" />);
            return (
              <tr role="row" key={p.zcashTxid}>
                <th scope="row" role="rowheader">{nameOf(p)}</th>
                <td role="cell" data-name="Arrived">{value(amount, '1.50\u00a0USDT')}</td>
                <td role="cell" data-name="Paid">{value(zec, '0.00190857\u00a0ZEC')}</td>
                <td role="cell" data-name="Time">{value(seconds === null ? null : `${seconds}\u00a0s`, '125\u00a0s')}</td>
                <td role="cell" data-name="Look yourself">
                  <span className="receipts-links">
                    <Link away href={zcashTx(p.zcashTxid)} name={`${nameOf(p)}: sent on Zcash`}>Sent</Link>
                    <Link away href={bnbTx(p.deliveredIn)} name={`${nameOf(p)}: delivered on BNB Chain`}>Delivered</Link>
                    <Link away href={bnbTx(p.settledIn)} name={`${nameOf(p)}: settled on BNB Chain`}>Settled</Link>
                    <Link href={`${pathOf('r')}#${p.receipt}`} name={`${nameOf(p)}: its receipt`}>Receipt</Link>
                  </span>
                </td>
                <td role="cell" data-name="This check">
                  <Mark state={mark} gold={isPassed}>{word}</Mark>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="tile-note">The amounts and the times are answers of the route, of public Zcash explorers and of BNB Chain to this browser, which works out the verdicts from them. This table itself brings only the names and the links. All four are between our own wallets.</p>
      <p className="tile-note receipts-links">
        <Link away href={bnbAddress(DEPLOYMENT.factory)}>Contract on BNB Chain</Link>
        <Link away href={bnbSource(DEPLOYMENT.factory)}>Its verified source</Link>
        <Link away href={TESTNET_PAGE}>{TESTNET_TRANSACTIONS.toLocaleString('en-US')} testnet transactions</Link>
        <Link away href={EVIDENCE_PAGE}>All evidence files</Link>
      </p>
    </section>
  );
}
