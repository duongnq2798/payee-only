import type { PaySession, PaySnapshot } from '@payeeonly/session';
import { useEffect, useId, useRef, useState } from 'react';
import { copyText } from '../ground/copy.ts';
import { NOIR_INSTALL_PAGE } from '../ground/links.ts';
import { Action, Button, Copy } from '../kit/index.ts';
import { Standing } from '../shared/index.ts';
import type { Slip, SlipActions } from './slip.ts';
import type { Press, View } from './view.ts';

export type PressActions = Pick<PaySession, 'retry' | 'connect' | 'pay' | 'shield' | 'refreshQuote'>;

interface MainActionProps {
  view: View;
  snapshot: PaySnapshot;
  session: PressActions;
  slip: Slip;
  actions: SlipActions;
}

/** A phone hands the link on by itself. Who closes that sheet wanted nothing. */
const share = (url: string): void => void navigator.share({ url }).catch(() => undefined);

/** Why the button is off, where a tick is the answer. On a phone it is out of sight, so this leads there. It is no link:
 *  behind the # of this page stands the request. */
function ToTick({ id, children }: { id: string; children: string }) {
  const place = useRef<HTMLParagraphElement>(null);
  const go = (): void => {
    const open = place.current?.closest('.sheet')?.querySelectorAll<HTMLElement>('.body-view:not([inert]) .tick > input:not(:checked)') ?? [];
    const tick = [...open].find((e) => !e.closest('details'));
    tick?.scrollIntoView({ block: 'center', behavior: 'instant' });
    tick?.focus({ preventScroll: true });
  };
  return (
    <p ref={place} id={id} className="reason flex [&>.button]:-my-3">
      <Button kind="text" onPress={go}>
        {children}
      </Button>
    </p>
  );
}

/** A question about money stands where the press before it stood. It takes about this long to see that. */
const READ_MS = 1000;
/** Whether `question` has only just come. Null: none is asked. */
function useJustCome(question: string | null): boolean {
  const [seen, setSeen] = useState(question);
  useEffect(() => {
    if (question === seen) return;
    const timer = setTimeout(() => setSeen(question), question === null ? 0 : READ_MS);
    return () => clearTimeout(timer);
  }, [question, seen]);
  return question !== null && question !== seen;
}

export function MainAction({ view, snapshot: s, session, slip, actions }: MainActionProps) {
  const { main } = view;
  const reason = useId();
  const early = useJustCome(main.is === 'press' && (main.press === 'pay-price' || main.press === 'pay-anyway') ? main.text : null);
  /** Who has not paid yet reads here how it stands with the contracts. */
  const standing = s.pay.at === 'idle' && view.row !== 'other-said' && view.row !== 'other-asks' && !(s.chain.at === 'blocked' && s.chain.why.code === 'NO_FACTORY') && <Standing simulated={s.simulated} />;
  if (main.is === 'words') {
    return <Action>{main.text}</Action>;
  }
  if (main.is === 'receipt') {
    return (
      <Action note="Anyone can check the payment with it, without a wallet.">
        <Copy kind="gold" wide text={s.pay.at === 'sent' ? s.pay.receiptLink : ''} copy={copyText}>
          Copy the receipt link
        </Copy>
      </Action>
    );
  }
  if (main.is === 'install') {
    return (
      <Action>
        <Button kind="gold" wide href={NOIR_INSTALL_PAGE} away>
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
          <Button kind="gold" wide onPress={() => share(link)}>
            Share the link
          </Button>
        ) : (
          <Copy kind="gold" wide text={link} copy={copyText}>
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
    shield: () => void session.shield(),
    'pay-price': () => void (s.pay.at === 'ask-price' && session.pay({ acceptZat: s.pay.nowZat })),
    'pay-anyway': () => void session.pay({ acceptUnreadMaximum: true }),
    refresh: () => void session.refreshQuote(),
    forget: actions.forget,
    'give-up': actions.giveUp,
    said: actions.saidOther,
    watch: actions.watchOther,
  };
  return (
    <Action>
      <Button
        wide
        kind={main.gold ? 'gold' : 'ink'}
        onPress={presses[main.press]}
        busy={main.busy || slip.atWork === main.press}
        {...(main.busyWord === undefined ? {} : { busyWord: main.busyWord })}
        off={main.tick ? null : (main.off ?? null)}
        offBy={main.tick && reason}
        early={early}
      >
        {main.text}
      </Button>
      {main.off !== undefined && main.tick && <ToTick id={reason}>{main.off}</ToTick>}
      {main.off === undefined && standing}
    </Action>
  );
}
