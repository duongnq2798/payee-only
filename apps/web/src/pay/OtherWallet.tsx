// Paying from a wallet that this page cannot reach: what to do there, and what this page knows after that. It holds no gold
// button, and in the simulation nothing that a real wallet could be given. PayPage loads it after the first load (otherParts.ts).
import { LIMITS, otherWay, type FindView, type PaySnapshot, type RequestFacts, type TimeView } from '@payeeonly/session';
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { useAnnounce } from '../ground/announce.tsx';
import { copyText } from '../ground/copy.ts';
import { clock, day, inUsdt, moment, usdt } from '../ground/format.ts';
import { whereYouAre } from '../ground/local.ts';
import { Address, Amount, Button, Copy, Facts, Folded, Mark, Notice, Tick } from '../kit/index.ts';
import { FindReceipt, saidByFinder } from '../shared/FindReceipt.tsx';
import type { Slip, SlipActions } from './slip.ts';
import { Small } from './texts.tsx';
import { ASKS, IF_SENT, invoiceOf, isCovered, otherHead } from './view.ts';

interface OtherProps {
  snapshot: PaySnapshot;
  link: RequestFacts;
  slip: Slip;
  actions: SlipActions;
}
type Shown = Exclude<PaySnapshot['other'], { at: 'closed' }>;

/** The first words of the part. The focus goes there when a press has brought it. `loud`: a warning, and not only a name. */
const Heading = ({ loud = true, children }: { loud?: boolean; children: string }) => (
  <h3 tabIndex={-1} data-takes-focus="" className={loud ? 'text-section' : 'text-title'}>
    {children}
  </h3>
);

/** How the last act of the payer ended, and how the reading of BNB Chain goes. Neither hides the other. */
const News = ({ other: { at, notice, reading }, slip, actions }: Pick<OtherProps, 'slip' | 'actions'> & { other: Shown }) => (
  <>
    {notice && <Notice {...otherHead(notice)}>{notice.text}</Notice>}
    {reading && <p className="max-w-text">{reading.text}</p>}
    {/* Once the payer has said it, this press is the main action. */}
    {reading?.code === 'OTHER_LIMIT' && at === 'open' && (
      <div>
        <Button kind="outline" busy={slip.atWork === 'watch'} busyWord="Checking" onPress={actions.watchOther}>
          Check again
        </Button>
      </div>
    )}
  </>
);

/** Why the steps are not there now. */
const NotNow = ({ code, text }: { code: string; text: string }) =>
  // What is wrong with the storage stands over all of this already. BNB Chain is read again by itself, and no button here does that.
  code === 'STORAGE' ? null : <p className="text-lead">{code === 'CHAIN_UNREAD' || code === 'CHAIN_CHECKING' ? 'The steps are shown again once BNB Chain can be read.' : text}</p>;

// ---- What to do in the other wallet ----

const Step = ({ does, children }: { does: string; children: ReactNode }) => (
  <li>
    <p className="font-medium">{does}</p>
    {children}
  </li>
);

/** From this width on somebody can hold a phone beside the screen, as `md` of the styles. A phone cannot scan itself. */
const BESIDE = '(min-width: 48rem)';

/** The code of the address, once its part of the page is there. Without it the address stands there all the same. */
function CodeOf({ address }: { address: string }) {
  const [part, setPart] = useState<{ Code: ComponentType<{ text: string; name: string }> } | null>(null);
  useEffect(() => {
    // A window can be made wide later, and a tablet can be turned.
    const wide = matchMedia(BESIDE);
    let here = true;
    const load = (): void => {
      if (!wide.matches) return;
      import('../kit/code.tsx').then(
        ({ Code }) => here && setPart({ Code }),
        () => undefined,
      );
    };
    load();
    wide.addEventListener('change', load);
    return () => {
      here = false;
      wide.removeEventListener('change', load);
    };
  }, []);
  return <div className="pay-code">{part && <part.Code text={address} name="QR code of the address of this request" />}</div>;
}

const NOT_SENT_THERE = 'The simulated wallet did not send it. Try again.';
/** In place of what a person would copy. */
function SimulatedSend({ slip, actions }: Pick<OtherProps, 'slip' | 'actions'>) {
  const sent = slip.elsewhere === 'sent';
  useAnnounce(sent ? 'Sent from the simulated wallet' : slip.elsewhere === 'failed' ? NOT_SENT_THERE : null);
  const result = useRef<HTMLDivElement>(null);
  const hasFocus = useRef(false);
  useLayoutEffect(() => {
    // The button is gone. The next stop from here is the main action.
    if (sent && hasFocus.current) result.current?.focus({ preventScroll: true });
  }, [sent]);
  return (
    <div className="grid justify-items-start gap-2 border-t border-line-sheet pt-4">
      {sent ? (
        <div ref={result} tabIndex={-1}>
          <Mark state="done">Sent from the simulated wallet</Mark>
        </div>
      ) : (
        <div onFocus={() => void (hasFocus.current = true)} onBlur={() => void (hasFocus.current = false)}>
          <Button kind="outline" busy={slip.elsewhere === 'sending'} busyWord="Sending" onPress={actions.sendElsewhere}>
            Send it from the simulated wallet
          </Button>
        </div>
      )}
      {slip.elsewhere === 'failed' && <p>{NOT_SENT_THERE}</p>}
      <Small>On the real page the whole address stands at step 3 and the amount at step 4, each with a button to copy it.</Small>
    </div>
  );
}

/** The other wallet knows nothing of the expiry. As on this page, a payment needs some time before it. */
function InTime({ time: { expiresAt } }: { time: TimeView }) {
  const last = expiresAt - LIMITS.minSendMarginMs;
  const there = whereYouAre(last, -new Date(last).getTimezoneOffset() * 60_000);
  return (
    <>
      <p>
        <span className="font-medium">Pay before {moment(last)}</span>, {there}.
      </p>
      <p className="text-ink-2">The request expires at {day(last) === day(expiresAt) ? clock(expiresAt) : moment(expiresAt)}. What arrives later still goes to the payee, but its receipt says that it came too late.</p>
    </>
  );
}

function Steps({ snapshot: { simulated, time }, link, slip, actions }: OtherProps) {
  const amount = usdt(link.terms.amount);
  /** Also when the browser did not do it: the text stands there then, to be copied by hand. */
  const copy = (text: string): Promise<boolean> => {
    actions.hasCopied();
    return copyText(text);
  };
  return (
    <>
      <ol className="pay-steps">
        <Step does="In Zodl, press Pay">
          <p className="text-ink-2">Not Swap: only Pay delivers an exact amount.</p>
        </Step>
        <Step does="Choose USDT on Binance Smart Chain">
          <p className="text-ink-2">That is BNB Chain. The token you used last may stand there first.</p>
          <div className="mt-3">
            <Notice loud mark="refused" word="On any other network the money is lost">
              The same address belongs to nobody there.
            </Notice>
          </div>
        </Step>
        <Step does="Give it the address of this request">
          {simulated ? (
            <p>This is a simulation. Do not send real money to any address on this page.</p>
          ) : (
            <div className="pay-target">
              <div className="grid justify-items-start gap-3">
                <Address address={link.invoiceAddress} whole />
                <Copy text={link.invoiceAddress} copy={copy}>
                  Copy the address
                </Copy>
              </div>
              <CodeOf address={link.invoiceAddress} />
            </div>
          )}
        </Step>
        <Step does="Enter the exact amount">
          <p className="text-ink-2">In the USDT field, not in the dollar field.</p>
          <div className="mt-2 grid justify-items-start gap-3">
            <Amount size="large" value={amount} unit="USDT" />
            {!simulated && (
              <Copy text={amount} copy={copy}>
                Copy the amount
              </Copy>
            )}
          </div>
        </Step>
        <Step does="Before you confirm there, compare all three">
          <p className="text-ink-2">The amount, the network and the address. Then pay once.</p>
          <div className="mt-3 grid gap-2">
            {time && <InTime time={time} />}
            <p>
              Then come back here and press <span className="font-medium whitespace-nowrap">I have sent it</span>.
            </p>
          </div>
        </Step>
      </ol>
      {simulated && <SimulatedSend slip={slip} actions={actions} />}
    </>
  );
}

/** The page was loaded anew, or the payer goes back after a copy: nobody knows whether something was sent. So neither the
 *  steps nor Noir Wallet come before the answer. */
export function OtherAsks({ snapshot, slip, actions, other, openOther }: OtherProps & { other: Shown; openOther: () => void }) {
  const way = otherWay(snapshot);
  return (
    <div className="grid content-start gap-4">
      <div className="grid gap-2">
        <Heading>{ASKS}</Heading>
        <p>This browser has shown how to pay this request from another wallet. This page cannot see that wallet.</p>
        <p className="font-medium">{IF_SENT}</p>
        <p>If you are not sure, look in the other wallet first.</p>
      </div>
      <News other={other} slip={slip} actions={actions} />
      {way.possible ? (
        <div>
          <Button kind="outline" onPress={openOther}>
            Not yet, show me the steps
          </Button>
        </div>
      ) : (
        <NotNow {...way.why} />
      )}
    </div>
  );
}

export function OtherOpen(props: OtherProps & { other: Extract<Shown, { at: 'open' }> }) {
  const { snapshot, other, slip, actions } = props;
  const news = <News other={other} slip={slip} actions={actions} />;
  const way = otherWay(snapshot);
  if (other.unsaved) {
    return (
      <div className="grid content-start gap-4">
        <Heading>Keep this page open</Heading>
        {news}
        <TakeBack {...props} />
      </div>
    );
  }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-4">
      <Heading loud={false}>Pay from another Zcash wallet</Heading>
      {news}
      {way.possible ? (
        <>
          <Steps {...props} />
          <div className="grid gap-2 border-t border-line-sheet pt-4">
            <Small>Zodl is one such wallet. Another one works the same if it can pay an exact amount of USDT on BNB Chain. The names may differ in your version.</Small>
            <Small>The price, the fee and refunds are that wallet&apos;s own. The public record of the payment also names a refund address that it chooses.</Small>
          </div>
        </>
      ) : (
        <>
          <NotNow {...way.why} />
          <p>If you have sent it from the other wallet already, say so below. This page then waits for it.</p>
        </>
      )}
    </div>
  );
}

// ---- After the payer has said that it was sent ----

/** How much is there, of how much. */
const soFar = (s: PaySnapshot, link: RequestFacts): string => {
  const invoice = invoiceOf(s);
  return `${usdt((invoice?.totalPaid ?? 0n) + (invoice?.pending ?? 0n))} of ${inUsdt(link.terms.amount)}`;
};

/** After a refund the payer has sent something, and nothing is on its way all the same. */
const NOTHING_ON_ITS_WAY = 'Nothing was sent, or it was refunded';

function TakeBack({ snapshot, link, slip, actions }: OtherProps) {
  const isPart = invoiceOf(snapshot)?.status === 'part';
  return (
    <div className="border-t border-line-sheet">
      <Folded title={NOTHING_ON_ITS_WAY}>
        <div className="grid gap-2 pb-3">
          {isPart && <p>{soFar(snapshot, link)} are at the address of this request already. Take your word back only if they did not come from you.</p>}
          <p>Look in the other wallet first. If its payment is still under way, wait for it.</p>
          <Tick checked={slip.nothingSent} onChange={actions.confirmNothing}>
            The other wallet sent nothing for this request, or it says that the payment was refunded
          </Tick>
          <div>
            <Button kind="outline" busy={slip.atWork === 'take-back'} busyWord="Looking at BNB Chain" off={slip.nothingSent || slip.atWork === 'take-back' ? null : 'Confirm the sentence above first'} onPress={actions.takeBackOther}>
              Take it back
            </Button>
          </div>
        </div>
      </Folded>
    </div>
  );
}

/** What a refund means for this request, by the time that is left for it. */
const AFTER_REFUND: Record<TimeView['state'], string> = {
  ok: 'Pay again only if it was refunded there, through the part below.',
  short: 'This request expires too soon to be paid again. If it was refunded there, ask the payee for a new request.',
  passed: 'This request has expired. If it was refunded there, ask the payee for a new request. Do not pay this one again.',
};

function Waiting(props: OtherProps & { other: Extract<Shown, { at: 'said' }> }) {
  const { snapshot, link, other, slip, actions } = props;
  const { chain, time } = snapshot;
  const isPart = invoiceOf(snapshot)?.status === 'part';
  return (
    <div className="grid content-start gap-4">
      <div className="grid gap-2">
        <Heading>Do not pay again</Heading>
        {isPart ? (
          <p>
            <span className="font-medium">{soFar(snapshot, link)} have arrived.</span> Nobody can say here whether more is on its way. Look at the payment in the other wallet, and ask the payee what to do.
          </p>
        ) : (
          <p>This page cannot see the other wallet. It learns of the payment when the USDT arrives on BNB Chain.</p>
        )}
      </div>
      <News other={other} slip={slip} actions={actions} />
      {chain.at === 'blocked' && <Notice mark="refused" word="This request">{chain.why.text}</Notice>}
      <Facts
        facts={[
          { name: 'Asked for', value: inUsdt(link.terms.amount) },
          { name: 'Marked as sent', value: other.since === null ? 'Not known when' : moment(other.since) },
        ]}
      />
      {!isPart && (
        <div className="grid gap-1 border-t border-line-sheet pt-4">
          <p className="font-medium">If it does not come</p>
          <p>Read its status in the other wallet. {chain.at !== 'blocked' && time && AFTER_REFUND[time.state]}</p>
        </div>
      )}
      <TakeBack {...props} />
    </div>
  );
}

/** The whole amount is there: what BNB Chain shows, and the way to the receipt for whoever has paid. */
export function Arrived({ snapshot, find, look }: { snapshot: PaySnapshot; find: FindView; look: () => void }) {
  const { chain, simulated, link } = snapshot;
  useAnnounce(saidByFinder(find, 'payer'));
  if (chain.at !== 'blocked' || !chain.invoice || link.at !== 'ok') return null;
  const { invoice } = chain;
  const { amount } = link.terms;
  return (
    <div className="grid gap-4">
      <Facts
        facts={[
          { name: 'Settled to the payee', value: inUsdt(invoice.totalPaid) },
          { name: 'Waits to be settled', value: inUsdt(invoice.pending) },
          { name: 'Read on BNB Chain', value: moment(invoice.readAt) },
        ]}
      />
      {invoice.pending > 0n && <p>The payee settles it from the list of requests. Whoever has the receipt can do it too.</p>}
      <div className="grid gap-3 border-t border-line-sheet pt-4">
        {invoice.totalPaid + invoice.pending !== amount && find.at !== 'found' && <p>Only a payment of exactly {inUsdt(amount)} has a receipt.</p>}
        <FindReceipt find={find} simulated={simulated} look={look} seeker="payer" />
      </div>
    </div>
  );
}

export function OtherSaid(props: OtherProps & { other: Extract<Shown, { at: 'said' }>; find: FindView; look: () => void }) {
  const { snapshot, link, other, slip, actions } = props;
  const invoice = invoiceOf(snapshot);
  if (!isCovered(snapshot) || !invoice) return <Waiting {...props} />;
  const { amount } = link.terms;
  const came = invoice.totalPaid + invoice.pending;
  return (
    <div className="grid content-start gap-4">
      <div className="grid gap-2">
        <Heading>{invoice.pending > 0n ? 'The USDT has arrived' : 'Settled to the payee'}</Heading>
        <p>{came > amount ? `${inUsdt(came)} came, and the request asked for ${inUsdt(amount)}. All of it goes to the payee. Ask the payee about the rest.` : `The full ${inUsdt(amount)} are there. You have nothing more to do.`}</p>
      </div>
      <News other={other} slip={slip} actions={actions} />
      <Arrived {...props} />
    </div>
  );
}
