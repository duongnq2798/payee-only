// The way to the press: three questions, one under the other, that the payer answers once. The terms, the refund address, the
// amount.
import { LINKED, type PaySession, type PaySnapshot, type QuoteView, type RefundView } from '@payeeonly/session';
import { useState, type ReactNode } from 'react';
import { copyText } from '../ground/copy.ts';
import { inUsdt, span, usdt, zec } from '../ground/format.ts';
import { Address, Button, Field, Folded, Holding, Link, Mark, Tick } from '../kit/index.ts';
import { pathOf } from '../pages.ts';
import { Shielding } from './Shielding.tsx';
import { StillBridge } from './StillBridge.tsx';
import { Exchange, RouteStatus, Small } from './texts.tsx';

export type Asked = Pick<PaySnapshot, 'terms' | 'refund' | 'quote' | 'bridge' | 'wallet' | 'shield' | 'route'>;
export type Answered = Pick<PaySession, 'acceptTerms' | 'acceptHistory' | 'useRefundAddress' | 'acceptStill'>;

interface QuestionsProps {
  asked: Asked;
  actions: Answered;
  /** What the payee asks for. */
  amount: bigint;
}

export const Questions = ({ asked, actions, amount }: QuestionsProps) => (
  <div className="-mb-2 grid grid-cols-[minmax(0,1fr)]">
    <div className="-mt-2 pb-1">
      <Tick checked={asked.terms.accepted} onChange={actions.acceptTerms}>
        I accept the{' '}
        <Link href={pathOf('terms')} away>
          terms of use
        </Link>
      </Tick>
    </div>
    <Refund refund={asked.refund} accepted={asked.terms.accepted} actions={actions} />
    <Price asked={asked} amount={amount} actions={actions} />
  </div>
);

// ---- Where a refund goes ----

const HISTORY = {
  NO_HISTORY_SEEN: { state: 'done', word: LINKED.noHistory, accept: null },
  HAS_HISTORY: { state: null, word: 'Has a public history', accept: 'I accept that this payment is linked to its history' },
  COULD_NOT_CHECK: { state: 'unknown', word: 'Could not check', accept: 'I accept that it may have a public history' },
} as const;

function History({ history, accepted }: { history: RefundView['history']; accepted: boolean }) {
  if (history.at === 'known') {
    const { state, word } = HISTORY[history.outcome];
    // What is known and asks for a decision is a word alone: a ring would say that something is still under way.
    return state === null ? <span className="font-medium">{word}</span> : <Mark state={state}>{word}</Mark>;
  }
  if (history.at === 'asking') return <Mark state="now">Looking up its history</Mark>;
  return <span className="text-ink-2">{accepted ? 'Not looked up yet' : 'After the terms of use'}</span>;
}

/** Why the address becomes public, and what is true of it with every history. */
const Why = () => <Small>Whoever sees the deposit on Zcash can ask the public record of the route for this address, the amount and the address of this request. {LINKED.sameAddress}</Small>;

function Refund({ refund, accepted, actions }: { refund: RefundView; accepted: boolean; actions: Answered }) {
  const { address, history } = refund;
  const accept = history.at === 'known' ? HISTORY[history.outcome].accept : null;
  return (
    <div className="border-t border-line-sheet pt-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 pb-1">
        <p>
          <span className="text-ink-2">Refund address</span> {address === null ? 'None' : <Address address={address} name="Refund address" copy={copyText} />}
        </p>
        <p>
          <History history={history} accepted={accepted} />
        </p>
      </div>
      {accept === null ? (
        <Why />
      ) : (
        <Tick checked={refund.accepted} onChange={actions.acceptHistory}>
          {accept}
        </Tick>
      )}
      <Folded title="Use another address of mine">
        <div className="grid gap-2 pb-3">
          {accept !== null && <Why />}
          <OtherAddress refund={refund} use={actions.useRefundAddress} />
        </div>
      </Folded>
    </div>
  );
}

function OtherAddress({ refund, use }: { refund: RefundView; use: Answered['useRefundAddress'] }) {
  const [text, setText] = useState('');
  const [own, setOwn] = useState(false);
  const change = (next: string): void => {
    setText(next);
    // The tick was for the address that stood there before.
    setOwn(false);
    use(next === '' ? null : next, next === '');
  };
  return (
    <>
      <Small>It has to be a transparent address, one that starts with t1 or t3. It becomes public with this payment.</Small>
      <Field kind="address" label="Transparent Zcash address" value={text} problem={refund.problem?.text} onChange={change} />
      <Tick
        checked={own}
        onChange={(is) => {
          setOwn(is);
          if (text !== '') use(text, is);
        }}
      >
        This address is my own
      </Tick>
      {refund.source === 'typed' && (
        <p>
          <Button kind="text" onPress={() => change('')}>
            Use the address of my wallet
          </Button>
        </p>
      )}
    </>
  );
}

// ---- What it costs ----

function sentOf(quote: QuoteView, accepted: boolean): { zec: ReactNode; words?: boolean } {
  if (quote.at === 'shown') return { zec: zec(quote.zec) };
  if (quote.at === 'refused') return { zec: 'No amount', words: true };
  if (quote.at === 'none') return { zec: accepted ? 'After the address' : 'After the terms', words: true };
  // The last amount stays, greyed, until the new one is there.
  return { zec: quote.previousZec === null ? <Holding like="0.06920417" name="Being asked for" /> : <span className="text-ink-2">{zec(quote.previousZec)}</span> };
}

const dollars = (text: string): string => `$${Number(text).toFixed(2)}`;

const Costs = ({ quote }: { quote: QuoteView }) => (
  <Small>
    {quote.at === 'shown' && `If the price moves, this page asks you again before you pay more than ${zec(quote.mostZec)}\u00a0ZEC. `}
    The amount you send holds the fees of the route and a margin of 1%: what is left over goes back to the refund address, less a fee. The wallet adds the network fee of Zcash.
  </Small>
);

function Price({ asked, amount, actions }: { asked: Asked; amount: bigint; actions: Answered }) {
  const { quote, bridge, wallet, shield, terms, route } = asked;
  const still = bridge.at === 'still';
  /** What stood there before the wallet was connected, until there can be an exact amount. */
  const about = quote.at === 'none' && !terms.accepted ? route.estimate : null;
  return (
    <div className="grid gap-2 border-t border-line-sheet pt-3">
      <Exchange {...(about ? { name: 'You send, about', zec: zec(about.zec) } : sentOf(quote, terms.accepted))} usdt={usdt(amount)} />
      {quote.at === 'refused' && (
        <p>
          {quote.text} {quote.why === 'paused' && <RouteStatus />}
        </p>
      )}
      {quote.at === 'shown' && quote.clock && <p>{quote.clock.text}</p>}
      <Shielding wallet={wallet} shield={shield} />
      {still && <StillBridge bridge={bridge} accept={actions.acceptStill} />}
      {quote.at === 'shown' && <p>Once you approve it in the wallet, nobody can take it back.</p>}
      {about && <Small>An estimate by the price list of the route, before its fees. The exact amount comes after the terms of use.</Small>}
      {!about && !still && quote.at !== 'refused' && <Costs quote={quote} />}
      {bridge.at === 'unread' && <Small>{bridge.text}</Small>}
      {quote.at === 'shown' && (
        <Folded title="More about the amount">
          <div className="grid gap-2 pb-3">
            {still && <Costs quote={quote} />}
            <Small>
              The route is NEAR Intents. It takes the ZEC on Zcash and sends {inUsdt(amount)} to the address of this request on BNB Chain.
              {quote.usd && ` By its own prices you send ${dollars(quote.usd.in)} and the payee receives ${dollars(quote.usd.out)}.`}
            </Small>
            {quote.estimateSeconds !== null && <Small>The route says that it needs about {span(quote.estimateSeconds * 1000)}. Before that, a block of Zcash has to take the payment.</Small>}
          </div>
        </Folded>
      )}
    </div>
  );
}

// ---- The room of it ----

const NOTHING: Answered = { acceptTerms() {}, acceptHistory() {}, useRefundAddress() {}, acceptStill() {} };
/** As high as it gets in the usual course: an amount with eight decimals, and a refund address with two sentences. Nobody sees it. */
const HIGHEST: Asked = {
  terms: { version: '', accepted: true },
  refund: { address: 't'.repeat(35), source: 'wallet', problem: null, own: true, history: { at: 'known', outcome: 'NO_HISTORY_SEEN', txCount: null, source: null, answers: [] }, accepted: false },
  quote: { at: 'shown', zec: '0.06920417', zat: 0n, mostZec: '0.07058825', usd: null, estimateSeconds: null, askedAt: 0, clock: null },
  bridge: { at: 'none' },
  wallet: { at: 'looking' },
  shield: { at: 'idle', notice: null },
  route: { state: 'answers', estimate: null },
};
export const Room = () => <Questions asked={HIGHEST} actions={NOTHING} amount={48_500_000_000_000_000_000n} />;
