import type { BridgeView, Note } from '@payeeonly/session';
import { clock, moment, span, zec } from '../ground/format.ts';
import { Address, Amount, Button, Facts, Field, Folded, Notice, Tick } from '../kit/index.ts';
import type { Slip, SlipActions } from './slip.ts';
import { Small } from './texts.tsx';
import type { Unclear as View } from './view.ts';

interface UnclearProps {
  pay: View;
  bridge: BridgeView;
  slip: Slip;
  actions: SlipActions;
  now: number | null;
}

/** The wallet was asked, and nobody knows whether it sent. The calmest screen: what not to do, what is known, where to look, and no haste. */
export const Unclear = ({ pay, bridge, slip, actions, now }: UnclearProps) => (
  <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
    <div className="grid gap-2">
      <p className="text-section">Do not pay again yet</p>
      <p>{pay.text}</p>
    </div>
    <Facts
      facts={[
        { name: 'Amount', value: <Amount value={zec(pay.zec)} unit="ZEC" /> },
        { name: 'Deposit address', value: <Address address={pay.depositAddress} whole /> },
        { name: 'Asked', value: moment(pay.askedAt) },
      ]}
    />
    <div className="border-t border-line-sheet pt-4">
      <p>
        {pay.seen.text}
        {pay.seen.readAt !== null && <span className="text-ink-2"> Read at{'\u00a0'}{clock(pay.seen.readAt).replace(' ', '\u00a0')}.</span>}
      </p>
      {(bridge.at === 'still' || bridge.at === 'unread') && <Small>{bridge.text}</Small>}
      <p className="mt-3">
        <Button kind="outline" busy={slip.atWork === 'check'} busyWord="Checking" onPress={actions.checkNow}>
          Check again
        </Button>
      </p>
    </div>
    <div className="grid gap-3 border-t border-line-sheet pt-4">
      <p>If the wallet sent it, its Activity shows a transaction id. Put it here, and this page follows the payment.</p>
      <Field kind="text" label="Transaction id" hint="From the Activity of Noir Wallet" value={slip.txid} problem={slip.txidNote?.text} onChange={actions.typeTxid} />
      <p>
        <Button kind="outline" busy={slip.atWork === 'txid'} busyWord="Looking for it" onPress={actions.useTxid}>
          Follow this transaction
        </Button>
      </p>
    </div>
    <div className="border-t border-line-sheet">
      <Folded title="The wallet did not send it">
        <GiveUp pay={pay} slip={slip} answer={actions.answer} now={now} />
      </Folded>
    </div>
  </div>
);

function GiveUp({ pay: { giveUp }, slip, answer, now }: { pay: View; slip: Slip; answer: SlipActions['answer']; now: number | null }) {
  const { why, notBefore } = giveUp;
  if (why?.code === 'GIVE_UP_ROUTE_SEEN') return <p className="pb-3">{why.text}</p>;
  const { answers } = slip;
  const waits = why?.code === 'GIVE_UP_WAIT';
  return (
    <div className="grid pb-3">
      <p>Look at three things in the wallet. When all of them are true, the payment can be given up here, and you can pay again.</p>
      {why && (
        <p className="mt-2">
          {why.text}
          {waits && <span className="text-ink-2"> {endOf(notBefore, now)}</span>}
        </p>
      )}
      <div className="mt-2">
        <Tick checked={answers.walletSynced} onChange={(walletSynced) => answer({ walletSynced })}>
          Noir Wallet has finished syncing
        </Tick>
        <Tick checked={answers.noActivity} onChange={(noActivity) => answer({ noActivity })}>
          Its Activity shows no entry for this payment, or one that says Cancelled or Failed
        </Tick>
        <Tick checked={answers.balanceUnchanged} onChange={(balanceUnchanged) => answer({ balanceUnchanged })}>
          Its balance is as high as before this payment
        </Tick>
        {waits && (
          <Tick checked={answers.declinedMyself} onChange={(declinedMyself) => answer({ declinedMyself })}>
            I declined this payment in Noir Wallet myself
          </Tick>
        )}
      </div>
    </div>
  );
}

const endOf = (notBefore: number, now: number | null): string => `That is at ${clock(notBefore)}${now === null || now >= notBefore ? '' : `, in ${span(notBefore - now)}`}.`;

/** A refused press, over the button that was pressed. */
export const Refused = ({ note }: { note: Note }) => (
  <Notice mark="refused" word="Not given up">
    {note.text}
  </Notice>
);
