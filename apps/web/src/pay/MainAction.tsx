import type { PaySession, PaySnapshot } from '@payeeonly/session';
import { copyText } from '../ground/copy.ts';
import { NOIR_INSTALL_PAGE } from '../ground/links.ts';
import { Action, Button, Copy } from '../kit/index.ts';
import { Standing } from '../shared/index.ts';
import type { Slip, SlipActions } from './slip.ts';
import type { Press, View } from './view.ts';

export type PressActions = Pick<PaySession, 'retry' | 'connect' | 'pay' | 'refreshQuote'>;

interface MainActionProps {
  view: View;
  snapshot: PaySnapshot;
  session: PressActions;
  slip: Slip;
  actions: SlipActions;
}

/** A phone hands the link on by itself. Who closes that sheet wanted nothing. */
const share = (url: string): void => void navigator.share({ url }).catch(() => undefined);

export function MainAction({ view, snapshot: s, session, slip, actions }: MainActionProps) {
  const { main } = view;
  /** Who has not paid yet reads here how it stands with the contracts. */
  const standing = s.pay.at === 'idle' && !(s.chain.at === 'blocked' && s.chain.why.code === 'NO_FACTORY') && <Standing simulated={s.simulated} />;
  if (main.is === 'words') {
    return <Action>{main.text}</Action>;
  }
  if (main.is === 'receipt') {
    return (
      <Action note="Anyone can check the payment with it, without a wallet.">
        <Copy kind="ink" wide text={s.pay.at === 'sent' ? s.pay.receiptLink : ''} copy={copyText}>
          Copy the receipt link
        </Copy>
      </Action>
    );
  }
  if (main.is === 'install') {
    return (
      <Action>
        <Button wide href={NOIR_INSTALL_PAGE} away>
          Get Noir Wallet
        </Button>
        {standing}
      </Action>
    );
  }
  if (main.is === 'hand-over') {
    const link = s.link.at === 'ok' ? s.link.payLink : '';
    return (
      <Action>
        {main.share ? (
          <Button wide onPress={() => share(link)}>
            Share the link
          </Button>
        ) : (
          <Copy kind="ink" wide text={link} copy={copyText}>
            Copy the link
          </Copy>
        )}
        {standing}
      </Action>
    );
  }
  const presses: Record<Press, () => void> = {
    retry: () => session.retry(),
    connect: () => void session.connect(),
    pay: () => void session.pay(),
    'pay-price': () => void (s.pay.at === 'ask-price' && session.pay({ acceptZat: s.pay.nowZat })),
    'pay-anyway': () => void session.pay({ acceptUnreadMaximum: true }),
    refresh: () => void session.refreshQuote(),
    forget: actions.forget,
    'give-up': actions.giveUp,
  };
  return (
    <Action>
      <Button
        wide
        kind={main.public ? 'public' : 'ink'}
        onPress={presses[main.press]}
        busy={main.busy || slip.atWork === main.press}
        {...(main.busyWord === undefined ? {} : { busyWord: main.busyWord })}
        off={main.off ?? null}
      >
        {main.text}
      </Button>
      {main.off === undefined && standing}
    </Action>
  );
}
