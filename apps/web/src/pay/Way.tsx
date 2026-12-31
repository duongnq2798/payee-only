// The picture of this payment. Before the wallet is asked it is the pool, with what never leaves it. From then on it is the
// way to the address of the request, and the light stands where the session has seen the money last.
import type { PaySnapshot } from '@payeeonly/session';
import { PaymentPath, PoolPicture } from '../path/index.ts';
import { SHIELDED, endAt, reachOf, type Sent } from '../shared/index.ts';
import { isCovered } from './view.ts';

/** Another wallet chooses a refund address of its own, and a shielded one becomes public with the payment. */
const CHOSEN_THERE = 'Shielded address';

/** From another wallet, or from one that this browser knows nothing of. */
const paidElsewhere = (s: PaySnapshot | null): boolean => s !== null && (s.other.at !== 'closed' || (s.pay.at === 'idle' && isCovered(s)));

const pathOf = (address: string, sent: Sent | null, className: string) => {
  const end = sent && endAt(sent);
  return <PaymentPath view="strip" reach={sent ? reachOf(sent) : 0} ended={!!end} address={address} paidTo={address} run {...(end && { words: { [end.gate]: end.word } })} className={className} />;
};

/** An unclear payment is not drawn on its way: nobody knows whether it is. */
function Picture({ snapshot: s }: { snapshot: PaySnapshot | null }) {
  if (s?.link.at !== 'ok' || !['wallet', 'other-tab', 'sent'].includes(s.pay.at)) return <PoolPicture />;
  return (
    <>
      {pathOf(s.link.invoiceAddress, s.pay.at === 'sent' ? s.pay : null, 'pay-wide')}
      {/* There the way stands in the sheet, over its steps. */}
      <PoolPicture className="pay-slim" />
    </>
  );
}

/** On a phone: the way between the steps and the button, in the room that the sheet has left there. */
export const WayInSheet = ({ pay, address }: { pay: Sent; address: string }) => <div className="pay-inside pay-slim">{pathOf(address, pay, 'path-on-sheet')}</div>;

export const Way = ({ snapshot }: { snapshot: PaySnapshot | null }) => (
  <figure className="pay-way">
    <Picture snapshot={snapshot} />
    {/* Without a request there is no payment to say it of. */}
    {snapshot?.link.at !== 'refused' && (
      <figcaption>
        <p>Stays shielded</p>
        <ul>
          {SHIELDED.filter((what) => what !== CHOSEN_THERE || !paidElsewhere(snapshot)).map((what) => (
            <li key={what}>{what}</li>
          ))}
        </ul>
        <p>This page never sends, stores or shows them.</p>
      </figcaption>
    )}
  </figure>
);
