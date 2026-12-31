// What stands over the body, in this order: an earlier payment that went out after all, trouble with the storage next to a
// payment, how the last press ended, and that a part of the money is there already.
import type { EarlierSent, Note, PaySnapshot } from '@payeeonly/session';
import { useEffect, useRef } from 'react';
import { copyText } from '../ground/copy.ts';
import { inUsdt, usdt, zec } from '../ground/format.ts';
import { zcashTx } from '../ground/links.ts';
import { Copy, Facts, Link, Notice, Row } from '../kit/index.ts';
import { REQUEST } from '../shared/index.ts';
import { TransactionId } from './TransactionId.tsx';
import { noticeHead, otherHead, type View } from './view.ts';

export const NoticeOf = ({ note }: { note: Note }) => (
  <Notice {...noticeHead(note)}>{note.text}</Notice>
);

/** The button that gave a payment up is the one that pays the next moment. The focus goes to what has to be read first, so
 *  that no key falls on Pay in haste. */
function GivenUp({ note }: { note: Note }) {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => place.current?.focus(), []);
  return (
    <div ref={place} tabIndex={-1}>
      <NoticeOf note={note} />
    </div>
  );
}

const Earlier = ({ earlier, simulated }: { earlier: EarlierSent; simulated: boolean }) => (
  <Row>
    <Notice mark="refused" word="A payment you gave up has a transaction id">
      <p>{earlier.text}</p>
    </Notice>
    {earlier.payments.map((p) => (
      <div key={p.depositAddress} className="mt-4 grid justify-items-start gap-3">
        <Facts
          as="line"
          facts={[
            { name: 'Amount', value: `${zec(p.zec)}\u00a0ZEC` },
            { name: 'Transaction id on Zcash', value: <TransactionId id={p.txid} href={simulated ? null : zcashTx(p.txid)} /> },
          ]}
        />
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Copy text={p.receiptLink} copy={copyText}>
            Copy its receipt link
          </Copy>
          <Link href={p.receiptLink} away={!simulated}>
            Open its receipt
          </Link>
        </div>
      </div>
    ))}
  </Row>
);

/** Something has arrived already, and less than the request asks for. */
function Part({ snapshot: { chain, link, pay, other } }: { snapshot: PaySnapshot }) {
  // The part about another wallet says it in its own words.
  if (pay.at !== 'idle' || other.at !== 'closed' || chain.at !== 'ok' || chain.invoice.status !== 'part' || link.at !== 'ok') return null;
  const { totalPaid, pending } = chain.invoice;
  return (
    <Row>
      <Notice {...REQUEST.part}>
        {usdt(totalPaid + pending)} of {inUsdt(link.terms.amount)} have arrived already. A payment from here is always for the whole amount, so the payee would get more than was asked for. Ask the payee before you pay.
      </Notice>
    </Row>
  );
}

export const Above = ({ snapshot: s, view }: { snapshot: PaySnapshot; view: View }) => (
  <>
    {s.earlier && <Earlier earlier={s.earlier} simulated={s.simulated} />}
    {/* An id that could not be stored is said beside the receipt link, which holds it. */}
    {s.storage && view.row !== 'storage' && s.storage.code !== 'STORAGE_COPY' && (
      <Row>
        <Notice mark="refused" word="Not stored">
          {s.storage.text}
        </Notice>
      </Row>
    )}
    {view.notice && (
      <Row>
        {view.notice.code === 'GAVE_UP' ? <GivenUp note={view.notice} /> : <NoticeOf note={view.notice} />}
      </Row>
    )}
    {/* A payment of Noir Wallet is on the screen, and the payer says that another wallet has sent as well. */}
    {s.pay.at !== 'idle' && s.other.at !== 'closed' && s.other.notice && (
      <Row>
        <Notice {...otherHead(s.other.notice)}>{s.other.notice.text}</Notice>
      </Row>
    )}
    <Part snapshot={s} />
  </>
);
