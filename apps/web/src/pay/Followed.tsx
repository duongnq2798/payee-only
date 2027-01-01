// The way of a payment after its transaction id is known, and its ends.
import type { ProofView } from '@payeeonly/session';
import type { ReactNode } from 'react';
import { copyText } from '../ground/copy.ts';
import { inUsdt, shortHex } from '../ground/format.ts';
import { zcashTx } from '../ground/links.ts';
import { Button, Copy, Facts, Link, Steps } from '../kit/index.ts';
import { stepsOf, type Sent } from '../shared/index.ts';
import { Signed } from './Signed.tsx';
import type { Slip, SlipActions } from './slip.ts';
import { TransactionId } from './TransactionId.tsx';
import { RouteStatus, Small } from './texts.tsx';
import { WayInSheet } from './Way.tsx';

interface FollowedProps {
  pay: Sent;
  simulated: boolean;
  /** What the payee asked for. */
  amount: bigint;
  /** The address of the request. */
  address: string;
  slip: Slip;
  actions: SlipActions;
  proof: ProofView;
  sign: (note: string) => void;
}

const LOOK_FIRST = 'before you pay again.';

/** What the end means, and what to do. Null: it goes on, or it is settled. */
function endOf({ track }: Sent): ReactNode {
  if (track.stage === 'refunded') {
    const { refundTo } = track.route;
    return (
      <>
        The route says that it sent the ZEC back to {refundTo === null ? 'your refund address' : <span className="font-mono whitespace-nowrap">{shortHex(refundTo)}</span>}, less its fee. Look there {LOOK_FIRST}
      </>
    );
  }
  if (track.stage === 'failed')
    return `The route says that this payment failed. It is not known here whether the ZEC comes back. Look at your refund address and at the status page of the route ${LOOK_FIRST}`;
  if (track.stage === 'short') return 'The route got less ZEC than it asked for and has not paid the request. Do not pay again while this stands here.';
  return null;
}

/** What is worth a word besides the steps. Normally nothing. */
function besidesOf({ track }: Sent, slip: Slip): string[] {
  const n = track.otherDeposits;
  return [
    slip.sentAgain ? 'The wallet sent this payment again as another transaction. Copy the receipt link again.' : null,
    track.stage === 'delivered' ? 'The USDT is at the address of this request. The payee settles it from the list of requests, and anyone can settle it from the receipt.' : null,
    ...track.notes.map((n) => n.text),
    track.route.problem,
    n > 0 ? `The route lists ${n} more deposit${n === 1 ? '' : 's'} to the same address. Look at the Activity of your wallet.` : null,
    (track.zcash?.transparentInputs ?? 0) > 0 ? 'This payment was sent from a transparent address, which is public with it.' : null,
    track.error !== null && track.polling ? 'The last look had no answer. The page looks again by itself.' : null,
  ].filter((text) => text !== null);
}

export function Followed({ pay, simulated, amount, address, slip, actions, proof, sign }: FollowedProps) {
  const { track } = pay;
  const end = endOf(pay);
  const settled = track.stage === 'settled';
  const leaves = track.stage === 'refunded' || track.stage === 'failed';
  return (
    <div className="pay-followed">
      <Steps name="The way of this payment" steps={stepsOf(pay)} />
      <Facts
        as="line"
        facts={[
          { name: 'Transaction id on Zcash', value: <TransactionId id={pay.txid} href={simulated ? null : zcashTx(pay.txid)} /> },
          {
            name: 'Receipt',
            value: (
              <Link href={pay.receiptLink} away={!simulated}>
                Open it
              </Link>
            ),
          },
          ...(end === null ? [] : [{ name: 'Route', value: <RouteStatus /> }]),
        ]}
      />
      <WayInSheet pay={pay} address={address} />
      {/* The news comes by itself: it stands under the steps, the transaction and the picture, and moves none of them. */}
      {settled && (
        <div className="grid gap-1">
          <p className="text-section">Settled to the payee</p>
          <p>{inUsdt(track.invoice?.totalPaid ?? amount)} reached the payee&apos;s wallet.</p>
        </div>
      )}
      {end !== null && <p className="text-lead">{end}</p>}
      {besidesOf(pay, slip).map((text) => (
        <p key={text} className="max-w-text">
          {text}
        </p>
      ))}
      {track.stopped?.code === 'TRACK_LIMIT' && (
        <div className="grid justify-items-start gap-3">
          <p>{track.stopped.text}</p>
          <Button kind="outline" busy={slip.atWork === 'check'} busyWord="Checking" onPress={actions.checkNow}>
            Check again
          </Button>
        </div>
      )}
      {leaves && (
        <div className="grid justify-items-start gap-3">
          <Copy text={pay.receiptLink} copy={copyText}>
            Copy the receipt link
          </Copy>
          <Small>Keep it. The button below removes this payment from this browser.</Small>
        </div>
      )}
      <Signed proof={proof} sign={sign} note={slip.note} typeNote={actions.typeNote} />
    </div>
  );
}
