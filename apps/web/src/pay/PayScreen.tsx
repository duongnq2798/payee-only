// The page of the payer in any state. A snapshot and the actions come in, and nothing starts here.
import { OWN_WINDOW, type PaySession, type PaySnapshot } from '@payeeonly/session';
import type { ReactNode } from 'react';
import { useAnnounce } from '../ground/announce.tsx';
import { copyText } from '../ground/copy.ts';
import { moment, shownReference, usdt } from '../ground/format.ts';
import type { PageProps } from '../ground/page.ts';
import { Action, Address, Body, Holding, Mark, Notice, Plain, Row, Sheet, Terms } from '../kit/index.ts';
import { pageOf } from '../pages.ts';
import { Everyone, PageFrame } from '../shared/index.ts';
import { Above } from './Above.tsx';
import { AskMaximum, AskPrice, AtTheWallet, Preparing } from './AtWallet.tsx';
import { Absent, Before, Sentence } from './Before.tsx';
import { Followed } from './Followed.tsx';
import { Lead, Needs, pageAdvice } from './Introduction.tsx';
import { MainAction } from './MainAction.tsx';
import { Questions, Room } from './Questions.tsx';
import type { Slip, SlipActions } from './slip.ts';
import { Refused, Unclear } from './Unclear.tsx';
import { viewOf, type Browser, type View } from './view.ts';
import { Way } from './Way.tsx';

export type PayActions = Pick<PaySession, 'retry' | 'acceptTerms' | 'connect' | 'useRefundAddress' | 'acceptHistory' | 'acceptStill' | 'refreshQuote' | 'pay' | 'shield' | 'signReceipt'>;

interface PayScreenProps extends PageProps {
  /** Null in the static HTML, until the link is read. */
  held: { snapshot: PaySnapshot; session: PayActions; browser: Browser; slip: Slip; slipActions: SlipActions } | null;
  /** By the clock of the ports. */
  now: number | null;
}
type Held = NonNullable<PayScreenProps['held']>;

export function PayScreen({ name, band, beside, held, now }: PayScreenProps) {
  const snapshot = held?.snapshot ?? null;
  const view = held && viewOf(held.snapshot, held.browser, held.slip.answers);
  useAnnounce(view?.said ?? null);
  const refused = view?.row === 'link-refused';
  return (
    <PageFrame name={name} band={band}>
      {/* A link that is no link gets a page of its own, not the empty places of a payment: it is a new one, so nothing moves. */}
      <div key={refused ? 'none' : 'payment'} className="pay" data-none={refused || undefined}>
        <div className="pay-asked">
          <h1 className="text-title">Pay from shielded ZEC</h1>
          <Asked snapshot={snapshot} />
        </div>
        <div className="pay-now">
          <Sheet title="Payment" state={view?.head && <Mark state={view.head.mark} gold={view.head.mark === 'done'}>{view.head.word}</Mark>} band={<Everyone payment={snapshot} />}>
            {held && view && <Above snapshot={held.snapshot} view={view} />}
            {/* A link that is no link gets no other view, so it needs no room for one. */}
            {held && view && refused ? (
              <Row>
                <Sentence snapshot={held.snapshot} view={view} />
              </Row>
            ) : (
              <Body view={view?.body ?? 'before'} room={<Place name={name} held={held} />} takesFocus={view?.row === 'wallet'}>
                {held && view ? <Middle {...held} view={view} now={now} /> : <Before snapshot={null} view={null} />}
              </Body>
            )}
            {held && view ? <Foot {...held} view={view} /> : <Action>Checking the request on BNB Chain</Action>}
          </Sheet>
        </div>
        <div className="pay-around">
          <Way snapshot={snapshot} />
          {!refused && <p className="pay-advice">{pageAdvice(snapshot)}</p>}
          {beside}
        </div>
        {snapshot?.pay.at !== 'sent' && !refused && <Needs />}
      </div>
    </PageFrame>
  );
}

/** What is asked for, large and on the page itself: the sheet beside it holds only what this page asks now. It stands there
 *  from the first moment and never changes. */
function Asked({ snapshot: s }: { snapshot: PaySnapshot | null }) {
  const refused = s?.link.at === 'refused';
  const terms = s?.link.at === 'ok' ? s.link.terms : null;
  const reading = 'Being read';
  // Without a request nothing is asked for.
  if (refused) return <Lead />;
  return (
    <Plain>
      <Terms
        reference={s && terms ? shownReference(terms.reference, s.simulated) : <Holding machine like="Server rent, January" name={reading} />}
        amount={terms ? usdt(terms.amount) : <Holding like="48.50" name={reading} />}
        unit="USDT"
        on="on BNB Chain"
        crossed="drawn"
        facts={[
          { name: "The payee's wallet", value: terms ? <Address address={terms.payee} name="The payee's wallet" copy={copyText} /> : <Holding machine like="0xb0Ea…829d" name={reading} /> },
          { name: 'Address of this request', value: s?.link.at === 'ok' ? <Address address={s.link.invoiceAddress} name="Address of this request" copy={copyText} /> : <Holding machine like="0xb0Ea…829d" name={reading} /> },
          { name: 'Expires', value: terms ? moment(Number(terms.expiry) * 1000) : <Holding like="5 Jan 2027, 12:00 UTC" name={reading} /> },
        ]}
      />
    </Plain>
  );
}

/** The room of the highest view, so that the main action stays where it is. On a phone, which cannot have the wallet, that
 *  is the first one, and before it is known which browser this is, the width of the window has to say it. */
function Place({ name, held }: { name: PageProps['name']; held: Held | null }): ReactNode {
  if (held ? held.snapshot.simulated || held.browser.wallet : pageOf(name).simulated) return <Room />;
  return (
    <>
      <div className="max-md:hidden">
        <Room />
      </div>
      <div className="md:hidden">
        <Before snapshot={null} view={null} />
      </div>
    </>
  );
}

/** The body of each row. */
function Middle({ snapshot: s, session, browser, slip, slipActions, view, now }: Held & { view: View; now: number | null }): ReactNode {
  const { pay, link } = s;
  if (link.at === 'refused' || view.row === 'simulated-request') return <Sentence snapshot={s} view={view} />;
  const { amount } = link.terms;
  const question = { snapshot: s, acceptStill: session.acceptStill, notNow: () => void session.refreshQuote() };
  switch (pay.at === 'idle' ? view.row : pay.at) {
    case 'connected':
      return <Questions asked={s} actions={session} amount={amount} />;
    case 'absent':
      return <Absent snapshot={s} link={link} browser={browser} />;
    case 'checking':
    case 'looking':
    case 'found':
    case 'connecting':
    case 'wrong-network':
      return <Before snapshot={s} view={view} />;
  }
  if (pay.at === 'preparing') return <Preparing pay={pay} />;
  if (pay.at === 'ask-price') return <AskPrice pay={pay} {...question} />;
  if (pay.at === 'ask-maximum') return <AskMaximum {...question} />;
  if (pay.at === 'wallet') return <AtTheWallet pay={pay} ownWindowOnly={s.ownWindowOnly} now={now} />;
  if (pay.at === 'unclear') return <Unclear pay={pay} bridge={s.bridge} slip={slip} actions={slipActions} now={now} />;
  if (pay.at === 'sent') return <Followed pay={pay} simulated={s.simulated} amount={amount} address={link.invoiceAddress} slip={slip} actions={slipActions} proof={s.proof} sign={(text) => void session.signReceipt(text)} />;
  return <Sentence snapshot={s} view={view} />;
}

/** What belongs to the press stands right over it. */
function Foot({ snapshot: s, session, slip, slipActions, view }: Held & { view: View }) {
  return (
    <>
      {s.ownWindowOnly && view.row === 'connected' && <Row>{OWN_WINDOW.before}</Row>}
      {s.storage?.code === 'STORAGE_COPY' && s.pay.at !== 'idle' && (
        <Row>
          <Notice mark="refused" word="Not stored">
            {s.storage.text}
          </Notice>
        </Row>
      )}
      {slip.giveUpNote && (
        <Row>
          <Refused note={slip.giveUpNote} />
        </Row>
      )}
      {slip.kept && (
        <Row>
          <Notice mark="refused" word="Not removed">
            This payment could not be removed from this browser now. Try again in a moment.
          </Notice>
        </Row>
      )}
      <MainAction view={view} snapshot={s} session={session} slip={slip} actions={slipActions} />
    </>
  );
}
