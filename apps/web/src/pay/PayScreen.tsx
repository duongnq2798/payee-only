// The page of the payer in any state. A snapshot and the actions come in, and nothing starts here.
import { OWN_WINDOW, type PaySession, type PaySnapshot } from '@payeeonly/session';
import type { ReactNode } from 'react';
import { useAnnounce } from '../ground/announce.tsx';
import { copyText } from '../ground/copy.ts';
import { moment, shownReference, usdt } from '../ground/format.ts';
import type { PageProps } from '../ground/page.ts';
import { Action, Address, Beside, Body, Holding, Mark, Notice, Row, Sheet, Terms } from '../kit/index.ts';
import { pageOf } from '../pages.ts';
import { Everyone, PageFrame, Stays } from '../shared/index.ts';
import { Above } from './Above.tsx';
import { AskMaximum, AskPrice, AtTheWallet, Preparing } from './AtWallet.tsx';
import { Absent, Before, Sentence } from './Before.tsx';
import { Followed } from './Followed.tsx';
import { Introduction } from './Introduction.tsx';
import { MainAction } from './MainAction.tsx';
import { Questions, Room } from './Questions.tsx';
import type { Slip, SlipActions } from './slip.ts';
import { Refused, Unclear } from './Unclear.tsx';
import { viewOf, type Browser, type View } from './view.ts';

export type PayActions = Pick<PaySession, 'retry' | 'acceptTerms' | 'connect' | 'useRefundAddress' | 'acceptHistory' | 'acceptStill' | 'refreshQuote' | 'pay'>;

interface PayScreenProps extends PageProps {
  /** Null in the static HTML, until the link is read. */
  held: { snapshot: PaySnapshot; session: PayActions; browser: Browser; slip: Slip; slipActions: SlipActions } | null;
  /** By the clock of the ports. */
  now: number | null;
}
type Held = NonNullable<PayScreenProps['held']>;

export function PayScreen({ name, band, beside, held, now }: PayScreenProps) {
  const view = held && viewOf(held.snapshot, held.browser, held.slip.answers);
  useAnnounce(view?.said ?? null);
  return (
    <PageFrame name={name} band={band}>
      <Beside text={<Introduction snapshot={held?.snapshot ?? null} beside={beside} />}>
        {/* A link that is no link leaves a sheet of three rows. What stands under it stays out of the first window, as it was
            before the link was read. */}
        <div className={view?.row === 'link-refused' ? 'min-h-[calc(100svh-7rem)]' : undefined}>
          <Sheet title="Request" state={view?.head && <Mark state={view.head.mark}>{view.head.word}</Mark>} band={<Everyone payment={held?.snapshot ?? null} />}>
            <Face snapshot={held?.snapshot ?? null} />
            {held && view && <Above snapshot={held.snapshot} view={view} />}
            {/* A link that is no link gets no other view, so it needs no room for one. */}
            {held && view?.row === 'link-refused' ? (
              <Row>
                <Sentence snapshot={held.snapshot} view={view} />
              </Row>
            ) : (
              <Body view={view?.body ?? 'before'} room={<Place name={name} held={held} />} takesFocus={view?.row === 'wallet'}>
                {held && view ? <Middle {...held} view={view} now={now} /> : <Before snapshot={null} view={null} />}
              </Body>
            )}
            {view?.row !== 'link-refused' && <Stays />}
            {held && view ? <Foot {...held} view={view} /> : <Action>Checking the request on BNB Chain</Action>}
          </Sheet>
        </div>
      </Beside>
    </PageFrame>
  );
}

/** What is asked for. It stands there from the first moment and never changes. */
function Face({ snapshot: s }: { snapshot: PaySnapshot | null }) {
  if (s?.link.at === 'refused') return null;
  const terms = s?.link.terms;
  const reading = 'Being read';
  return (
    <Terms
      reference={terms ? shownReference(terms.reference, s.simulated) : <Holding machine like="Server rent, January" name={reading} />}
      amount={terms ? usdt(terms.amount) : <Holding like="48.50" name={reading} />}
      unit="USDT"
      on="on BNB Chain"
      crossed="drawn"
      facts={[
        { name: "The payee's wallet", value: terms ? <Address address={terms.payee} name="The payee's wallet" copy={copyText} /> : <Holding machine like="0xb0Ea…829d" name={reading} /> },
        { name: 'Expires', value: terms ? moment(Number(terms.expiry) * 1000) : <Holding like="5 Jan 2027, 12:00 UTC" name={reading} /> },
      ]}
    />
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
  if (pay.at === 'sent') return <Followed pay={pay} simulated={s.simulated} amount={amount} slip={slip} actions={slipActions} />;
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
