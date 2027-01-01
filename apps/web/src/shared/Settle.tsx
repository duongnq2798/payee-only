import { MULTICALL3 } from '@zecpay/core';
import { useId, type ReactNode } from 'react';
import { copyText } from '../ground/copy.ts';
import { DEPLOYMENT } from '../ground/deployment.ts';
import { inUsdt, shortHex, shownReference } from '../ground/format.ts';
import { bnbTx } from '../ground/links.ts';
import { Address } from '../kit/address.tsx';
import { Button } from '../kit/button.tsx';
import { Folded } from '../kit/folded.tsx';
import { InPlace } from '../kit/in-place.tsx';
import { Link } from '../kit/link.tsx';
import { Machine } from '../kit/machine.tsx';
import { Notice } from '../kit/notice.tsx';
import { Action } from '../kit/sheet.tsx';
import { NO_WALLET, UNCLEAR, noticeHead, settlePlace, type Entry, type Line, type Says, type SettleWhat, type Settling } from './settling.ts';

/** From here on the results of one transaction are folded: fifty lines would push the list away. */
const MANY = 6;

export const Transaction = ({ hash, simulated }: { hash: string; simulated: boolean }) =>
  simulated ? (
    <span className="font-mono">{shortHex(hash)}</span>
  ) : (
    <Link href={bnbTx(hash)} away name={`Transaction ${shortHex(hash)} on BscScan`}>
      <span className="font-mono">{shortHex(hash)}</span>
    </Link>
  );

const Lines = ({ lines, simulated }: { lines: readonly Line[]; simulated: boolean }) => (
  <ul className="text-ink">
    {lines.map((l) => (
      <li key={l.id} className="flex flex-wrap justify-between gap-x-4 border-t border-line-sheet py-2">
        <div className="min-w-0">
          <Machine>{shownReference(l.reference, simulated) || shortHex(l.id)}</Machine>
        </div>
        <span>{l.swept === null ? 'Nothing was left to settle here' : inUsdt(l.swept)}</span>
      </li>
    ))}
  </ul>
);

const cost = (several: boolean): string => `Your wallet needs a little BNB for the network fee. Anyone may press it, and the money can only go to the payee${several ? ' of each request' : ''}.`;

const noWallet = (on: 'requests' | 'r'): string =>
  `Anyone with a wallet for BNB Chain can settle. ${on === 'r' ? 'Open this receipt in the browser of your wallet.' : 'Add the request from its link in the browser of your wallet.'}`;

function Said({ says, simulated, told, onLeave }: { says: Says; simulated: boolean; told: boolean; onLeave: () => void }): ReactNode {
  switch (says.at) {
    case 'cost':
      return (
        <p>
          {cost(says.several)}
          {says.oldestOf !== null && ` One transaction takes the oldest of the ${says.oldestOf} that wait.`}
        </p>
      );
    case 'no-wallet':
      return <p>{noWallet(says.on)}</p>;
    case 'preparing':
      return (
        <p>
          BNB Chain is read first, then your wallet is asked.{' '}
          <button type="button" onClick={onLeave} className="link font-medium text-ink">
            Leave
          </button>
        </p>
      );
    case 'wallet':
      return says.several ? (
        <p>
          Your wallet shows a call to Multicall3, <Address address={MULTICALL3} name="Multicall3" copy={copyText} />, which settles all of them in one transaction.
        </p>
      ) : (
        <p>
          Your wallet shows a call to the contract of this app, <Address address={DEPLOYMENT.factory} name="The contract of this app" copy={copyText} />.
        </p>
      );
    case 'confirming':
      return (
        <p>
          The transaction is sent and waits for a block: <Transaction hash={says.hash} simulated={simulated} />
        </p>
      );
    case 'done': {
      const [only] = says.lines;
      const by = (
        <span className="inline-block">
          Transaction <Transaction hash={says.hash} simulated={simulated} />
        </span>
      );
      if (!says.several) {
        return (
          <p>
            {!told && (only && only.swept !== null ? `${inUsdt(only.swept)} moved to the payee. ` : 'Nothing was left to settle here. ')}
            {by}
          </p>
        );
      }
      const lines = <Lines lines={says.lines} simulated={simulated} />;
      return (
        <div className="grid gap-2">
          <p>{by}</p>
          {says.lines.length > MANY ? <div className="text-ink"><Folded title={`The results of ${says.lines.length} requests`}>{lines}</Folded></div> : lines}
        </div>
      );
    }
    case 'unclear':
      return (
        <div className="text-ink">
          <Notice mark="unknown" word={UNCLEAR}>
            <p>{says.text}</p>
            {/* The sentence names the hash. Only the link is new, and a simulated transaction has none. */}
            {says.hash !== null && !simulated && (
              <p>
                Transaction <Transaction hash={says.hash} simulated={false} />
              </p>
            )}
          </Notice>
        </div>
      );
  }
}

type SettleProps = { at: Settling | null } & SettleWhat;
type Kind = 'gold' | 'outline';

/** Whether `Settle` has anything to show there: money waits, or has just been settled. If not, the place is free for another action. */
export const settlesHere = ({ at, ...what }: SettleProps): boolean => settlePlace(at, what) !== null;

/** As high as the place for one request before anybody pressed. */
export const SettleRoomOfOne = () => (
  <Action>
    <Button wide>Settle to the payee</Button>
    <div className="reason grid max-w-none gap-3 [&_p]:max-w-text">
      <p>{cost(false)}</p>
    </div>
  </Action>
);

/** As high as the place for all that wait before anybody pressed. */
export const SettleRoom = ({ at }: { at: Settling | null }) => {
  const wallets = at?.snapshot.wallets ?? [];
  if (at && wallets.length === 0) {
    return (
      <div className="action">
        <p className="action-text">{NO_WALLET}</p>
        <div className="reason">
          <InPlace room={<p>{cost(true)}</p>}>
            <p>{noWallet('requests')}</p>
          </InPlace>
        </div>
      </div>
    );
  }
  return (
    <div className="action">
      {wallets.length > 1 && (
        <div>
          <p>Your wallet</p>
          {wallets.map((w) => (
            <p key={w.id} className="min-h-11" />
          ))}
        </div>
      )}
      <Button kind="outline" off={wallets.length > 1 && at?.snapshot.picked === null ? 'Choose a wallet' : null}>
        Settle
      </Button>
      <p className="reason">{cost(true)}</p>
    </div>
  );
};

/** Whether all that wait can be settled with one press now. */
export const settlesAll = ({ at, requests }: { at: Settling | null; requests: readonly Entry[] }): boolean => {
  const place = settlePlace(at, { on: 'requests', requests });
  return place !== null && 'label' in place.action;
};

/**
 * The place of the main action where money waits: a row of a sheet for one request, and for all that wait a block over the
 * list. Everything that changes stands under the button, so the button stays where it is from the press to the end.
 * `kind`: beside the button for all that wait, the one for a single request steps back. `told`: the sum that moved stands on
 * the page already.
 */
export function Settle({ at, kind = 'gold', told = false, ...what }: SettleProps & { kind?: Kind; told?: boolean }) {
  const group = useId();
  const place = settlePlace(at, what);
  if (at === null || place === null) return null;
  const { action, notice, says, choice, press } = place;
  const { wallets, picked, simulated } = at.snapshot;
  const several = !('request' in what);
  const row = (
    <Action>
      {choice && (
        <fieldset disabled={choice.locked}>
          <legend className="font-medium">Your wallet</legend>
          {wallets.map((w) => (
            <label key={w.id} className="flex min-h-11 cursor-pointer items-center gap-3">
              <input type="radio" name={group} checked={w.id === picked} onChange={() => at.pick(w.id)} className="h-[1.25rem] w-[1.25rem] flex-none" />
              <bdi className="min-w-0">{w.label}</bdi>
            </label>
          ))}
        </fieldset>
      )}
      {'text' in action ? (
        <p tabIndex={-1} className="action-text">
          {action.text}
        </p>
      ) : (
        <Button kind={kind} wide busy={action.busy !== null} busyWord={action.busy ?? 'Getting ready'} off={action.off} onPress={() => at.settle(press)}>
          {action.label}
        </Button>
      )}
      <div className="reason grid max-w-none gap-3 text-ink-2 [&_p]:max-w-text">
        {notice && (
          <div className="text-ink">
            <Notice {...noticeHead(notice)}>{notice.text}</Notice>
          </div>
        )}
        {says && (
          // As high as the sentence that stands here before the press.
          <InPlace room={<p>{cost(several)}</p>}>
            <Said says={says} simulated={simulated} told={told} onLeave={at.reset} />
          </InPlace>
        )}
      </div>
    </Action>
  );
  return several ? <div className="[&>.action]:border-0 [&>.action]:p-0">{row}</div> : row;
}
