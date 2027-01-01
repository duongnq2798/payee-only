// From the press to the answer of the wallet: getting ready, a question about the price or the balance, and the comparison.
import { LIMITS, OWN_WINDOW, type PaySnapshot, type PayView } from '@payeeonly/session';
import { useEffect, useRef } from 'react';
import { inUsdt, span, zec } from '../ground/format.ts';
import { Address, Amount, Button, Facts, Steps, type Step } from '../kit/index.ts';
import { StillBridge } from './StillBridge.tsx';
import type { Answered } from './Questions.tsx';
import { Small } from './texts.tsx';

type At<K extends PayView['at']> = Extract<PayView, { at: K }>;

const READY: ReadonlyArray<{ doing: At<'preparing'>['doing']; text: string }> = [
  { doing: 'quote', text: 'The route names a deposit address' },
  { doing: 'maximum', text: 'The wallet says whether it can pay' },
  { doing: 'last-check', text: 'The request is checked once more' },
];

export function Preparing({ pay }: { pay: At<'preparing'> }) {
  const current = READY.findIndex((r) => r.doing === pay.doing);
  const steps = READY.map(({ text }, i): Step => (i < current ? { mark: 'done', word: 'Done', text } : i === current ? { mark: 'now', word: 'Under way', text } : { mark: 'waiting', word: 'Waiting', text }));
  return (
    <div className="grid gap-4">
      <p>A few seconds, then Noir Wallet asks you.</p>
      <Steps name="Before the wallet is asked" steps={steps} />
    </div>
  );
}

interface QuestionProps {
  snapshot: PaySnapshot;
  acceptStill: Answered['acceptStill'];
  notNow: () => void;
}
const Leave = ({ snapshot: { bridge }, acceptStill, notNow }: QuestionProps) => (
  <>
    {bridge.at === 'still' && <StillBridge bridge={bridge} accept={acceptStill} />}
    <p>
      <Button kind="outline" onPress={notNow}>
        Not now
      </Button>
    </p>
  </>
);

/** How much more it is, in percent with one digit. A payer who said yes to an amount is asked for any rise after that. */
const moreIn = (shown: string, now: string): string => {
  const percent = ((Number(now) / Number(shown) - 1) * 100).toFixed(1);
  return percent === '0.0' ? 'less than 0.1' : percent;
};

export function AskPrice({ pay, ...rest }: QuestionProps & { pay: At<'ask-price'> }) {
  const { link } = rest.snapshot;
  const { market } = pay;
  return (
    <div className="grid gap-4">
      <p className="text-lead">{market ? market.text : `The price moved. It costs ${moreIn(pay.shownZec, pay.nowZec)}% more than you saw.`}</p>
      <Facts
        as="columns"
        facts={[
          { name: market ? 'On BNB Chain, about' : 'You saw', value: <span className="text-ink-2"><Amount size="lead" value={zec(market ? market.zec : pay.shownZec)} unit="ZEC" /></span> },
          { name: market ? 'The route asks for' : 'It is now', value: <Amount size="lead" value={zec(pay.nowZec)} unit="ZEC" token="zec" /> },
        ]}
      />
      {market && pay.shownZec !== pay.nowZec && <p>Before the press this page showed {zec(pay.shownZec)}{'\u00a0'}ZEC.</p>}
      <p>Nothing was sent. {link.at === 'ok' && `The payee still receives exactly ${inUsdt(link.terms.amount)}.`}</p>
      <Leave {...rest} />
    </div>
  );
}

export const AskMaximum = (props: QuestionProps) => (
  <div className="grid gap-4">
    <p className="text-lead">The wallet did not say whether its shielded balance is enough.</p>
    <p>Nothing was sent. If it is not enough, the wallet refuses the payment by itself.</p>
    <Leave {...props} />
  </div>
);

/** What the payer has to compare now. The wallet can cover the lower half of a phone, so it goes to the top of the window. */
export function AtTheWallet({ pay, ownWindowOnly, now }: { pay: At<'wallet'>; ownWindowOnly: boolean; now: number | null }) {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // The whole sheet, whose head says how it stands: what stays at the top of the window covers no part of it.
    place.current?.closest('.sheet')?.scrollIntoView({ block: 'start', behavior: still ? 'instant' : 'smooth' });
  }, []);
  const left = now === null ? null : pay.askedAt + LIMITS.walletWindowMs - now;
  const late = pay.overdue || (left !== null && left <= 0);
  return (
    <div ref={place} className="grid gap-4">
      <dl className="grid gap-4">
        <div>
          <dt className="text-small text-ink-2">Amount</dt>
          <dd>
            <Amount size="large" value={zec(pay.zec)} unit="ZEC" />
          </dd>
        </div>
        <div className="border-t border-line-sheet pt-4">
          <dt className="text-small text-ink-2">Deposit address. The wallet calls it the recipient.</dt>
          <dd className="pt-1 text-lead">
            <Address address={pay.depositAddress} whole />
          </dd>
        </div>
      </dl>
      {ownWindowOnly && <p>{OWN_WINDOW.stuck}</p>}
      {late ? (
        <p>The window should have closed by now. If the wallet still asks, answer there. If not, look at its Activity.</p>
      ) : (
        <Small>{left === null ? 'The window of the wallet closes by itself.' : `The window of the wallet closes by itself in ${span(left)}.`}</Small>
      )}
      {!ownWindowOnly && (
        <p className="border-t border-line-sheet pt-4">
          Once you approve, nobody can take it back.{' '}
          {late ? 'This page then shows every step until the USDT is there.' : 'The route turns the ZEC into USDT and sends the exact amount to the address of this request. This page then shows every step.'}
        </p>
      )}
    </div>
  );
}
