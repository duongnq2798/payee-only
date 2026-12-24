import { useEffect, useRef, useState } from 'react';
import { useAnnounce } from '../ground/announce.tsx';
import { inUsdt, shortHex, usdt } from '../ground/format.ts';
import { Button, Facts, Field, Holding, InPlace } from '../kit/index.ts';
import { Drawing } from '../kit/mark.tsx';
import { pathOf } from '../pages.ts';
import { cheatView, type CheatSnapshot, type CheatView } from './cheat.ts';
import { CHECKS, FIRST, TENFOLD } from './first.ts';
import { TYPED } from './hero.ts';
import type { Play } from './play.ts';
import { Section } from './Section.tsx';
import { useLook } from './useLook.ts';

const Short = ({ address }: { address: string }) => <span className="font-mono">{shortHex(address)}</span>;
/** Ten times as much: a press without typing has something to refuse. */
const TENFOLD_TYPED = usdt(TENFOLD.amount ?? 0n);
export const UNTOUCHED: CheatSnapshot = { typed: TENFOLD_TYPED, looked: TENFOLD, said: false, at: 'untouched', receipt: null };

interface CheatActions {
  touch(): void;
  type(typed: string): void;
  leave(): void;
  check(): void;
}

function useCheat(): { snapshot: CheatSnapshot; actions: CheatActions } {
  const [kept, setKept] = useState<Omit<CheatSnapshot, 'looked'>>(UNTOUCHED);
  const { look, failed, ask } = useLook();
  const looked = kept.typed === TENFOLD_TYPED ? TENFOLD : (look?.({ ...TYPED, amount: kept.typed }) ?? null);
  const snapshot: CheatSnapshot = { ...kept, looked, ...(failed && looked === null && { at: 'failed' }) };
  const playing = useRef<Promise<Play> | null>(null);
  const asked = useRef(0);
  useEffect(() => () => void playing.current?.then((p) => p.stop(), () => {}), []);
  return {
    snapshot,
    actions: {
      touch: ask,
      type(typed) {
        ask();
        asked.current++;
        setKept({ typed, said: kept.said, at: 'untouched', receipt: null });
      },
      leave: () => setKept((k) => ({ ...k, said: true })),
      check() {
        ask();
        const amount = looked?.amount;
        if (!amount || amount === FIRST.amount) return setKept((k) => ({ ...k, said: true }));
        // An answer to an amount that is no longer in the field is not shown.
        const mine = ++asked.current;
        const show = (x: Partial<CheatSnapshot>): void => void (asked.current === mine && setKept((k) => ({ ...k, ...x })));
        show({ said: true, at: 'checking', receipt: null });
        const play = (playing.current ??= import('./play.ts').then(({ play }) => play(TYPED, () => {})));
        play
          .then((p) => p.cheat(amount))
          .then((receipt) => show({ at: 'done', receipt }))
          .catch((error: unknown) => {
            console.error(error);
            playing.current = null;
            show({ at: 'failed' });
          });
      },
    },
  };
}

/** What stands there before an answer does: the check that every other amount fails, with what the example holds against it. */
const COMPARED = [
  ['The check that compares the amount', CHECKS[1]],
  ['Recorded in the example', `${inUsdt(FIRST.amount)} to ${shortHex(FIRST.address)}`],
] as const;

const Answer = ({ mark, word, by, text }: Omit<CheatView, 'problem'>) => (
  <div className="flex gap-3 text-title [&>.mark]:my-[calc((1lh-1.125rem)/2)]">
    <Drawing state={mark} />
    <div className="min-w-0 flex-1">
      <p>{word}</p>
      {text && <p className="mt-1 text-body font-normal">{text}</p>}
      {/* An answer is another list, and not this one in another place. */}
      <dl key={by ? 'answer' : 'compared'} className="mt-3 grid gap-3 text-body">
        {(by ? [['Refused by this check', by.title], ['Expected', by.expected], ['Found', by.found]] : COMPARED).map(([name, value]) => (
          <div key={name}>
            <dt className="text-small font-normal text-ink-2">{name}</dt>
            <dd className="font-normal">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  </div>
);
/** As long as the longest answer: its place is there before it comes. */
const ROOM = {
  title: "The route's record names this deposit, this address and this amount",
  expected: '499.99 USDT to 0x0000…0000, for this deposit and this Zcash transaction',
  found: 'The record names another address, 0x0000…0000, and another amount, 48.50 USDT.',
};

export function CheatScreen({ snapshot, actions }: { snapshot: CheatSnapshot; actions: CheatActions }) {
  const view = cheatView(snapshot);
  useAnnounce(snapshot.at === 'done' ? `The changed receipt: ${view.word}` : null);
  return (
    <Section
      beside
      title="Try to cheat"
      lead={`The receipt of the example says ${inUsdt(FIRST.amount)}. Write another amount into it, and the six checks run again.`}
      under={
        <Button kind="outline" href={pathOf('demo/r')}>
          Look at a whole receipt
        </Button>
      }
    >
      <div translate="no" className="grid overflow-clip rounded-sheet bg-sheet min-[48rem]:grid-cols-2">
        <form
          noValidate
          className="grid content-start gap-4 p-4 min-[29rem]:p-6"
          onFocus={actions.touch}
          onSubmit={(e) => {
            e.preventDefault();
            actions.check();
          }}
        >
          <Field kind="amount" label="Amount in the receipt" value={snapshot.typed} onChange={actions.type} onLeave={actions.leave} problem={view.problem} unit="USDT" on="on BNB Chain" />
          <Button submit wide busy={snapshot.at === 'checking'} busyWord="Checking">
            Check the changed receipt
          </Button>
          <Facts
            facts={[
              { name: 'Real address', value: <Short address={FIRST.address} /> },
              { name: 'New address', value: snapshot.looked === null ? <Holding machine name="Being computed" like="0x0000…0000" /> : snapshot.looked.address ? <Short address={snapshot.looked.address} /> : 'None' },
            ]}
          />
        </form>
        <div className="border-t border-line-sheet p-4 min-[29rem]:p-6 min-[48rem]:border-t-0 min-[48rem]:border-l">
          <InPlace room={<Answer mark="refused" word="Not verifiable" by={ROOM} text={null} />}>
            <Answer {...view} />
          </InPlace>
        </div>
      </div>
    </Section>
  );
}

export function Cheat() {
  const { snapshot, actions } = useCheat();
  return <CheatScreen snapshot={snapshot} actions={actions} />;
}
