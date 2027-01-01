import type { ReactNode } from 'react';
import { Holding, InPlace, Mark, type MarkState } from '../kit/index.ts';
import { Drawing } from '../kit/mark.tsx';
import type { ReceiptView } from './view.ts';

/** As many lines as the verdict of a receipt that passes, at every width. Its own words would stand in the document before anything is known. */
const USUAL = 'The payment is being checked';

/** The verdict of the page is its largest type. */
const LARGE = 'text-section min-[40rem]:text-headline print:text-section';

interface SaidProps {
  mark: MarkState;
  headline: ReactNode;
  /** The step of the type scale. What is no result yet speaks more quietly. */
  size?: typeof LARGE | 'text-section' | 'text-title';
  /** The tick is gold only where nothing is left open: with 4 of 6 checks it is ivory. */
  gold?: boolean;
  /** No heading where it only keeps the place of the one that is read. */
  heading: 'h2' | 'p';
  children?: ReactNode;
}

/** A verdict with its mark, and under it what it rests on. */
export const Said = ({ mark, headline, size = 'text-section', gold = mark === 'done', heading: Heading, children }: SaidProps) => (
  <div className={`flex gap-3 max-[19.99rem]:block ${size} [&>.mark]:my-[calc((1lh-0.7em)/2)] [&>.mark]:block-[0.7em] [&>.mark]:inline-[0.7em]`}>
    <Drawing state={mark} gold={gold} />
    <div className="min-w-0 flex-1">
      <Heading>{headline}</Heading>
      <div className="grid gap-1 pt-2 text-body [letter-spacing:0]">{children}</div>
    </div>
  </div>
);

const Reasons = ({ view: { verdict, next } }: { view: ReceiptView }) => (
  <>
    {verdict?.tally && <p className="font-medium">{verdict.tally}</p>}
    {verdict?.reasons.map((r) => (
      <p key={r} className="max-w-text text-balance">
        {r}
      </p>
    ))}
    {next && <p className="text-small text-ink-2 tabular-nums print:hidden">{next}</p>}
  </>
);

/** The headline with its mark and its reason. While the page checks again, the place of the last one is kept. */
export function VerdictRow({ view, before }: { view: ReceiptView; before: ReceiptView | null }) {
  const { verdict, head } = view;
  const said = (
    <Said size={LARGE} mark={verdict?.mark ?? 'waiting'} gold={verdict?.mark === 'done' && !verdict.tally} headline={verdict?.headline ?? <Holding name="Not checked yet" like={USUAL} />} heading="h2">
      <Reasons view={view} />
    </Said>
  );
  if (verdict !== null && head.word !== 'Checking') return said;
  return (
    <InPlace
      room={
        <Said size={LARGE} mark="done" headline={before?.verdict?.headline ?? USUAL} heading="p">
          {before && <Reasons view={before} />}
        </Said>
      }
    >
      {said}
    </InPlace>
  );
}

/** What BNB Chain says about the request, unless the headline says that. It is no part of the verdict. */
export function ChainRow({ view, before, by }: { view: ReceiptView; before: ReceiptView | null; /** The transaction that has just settled it here. */ by?: ReactNode }) {
  // While the page checks again, nothing comes that the last result did without.
  const chain = !by && view.head.word === 'Checking' && before?.chain === 'said' ? 'said' : view.chain;
  if (chain === 'said') return null;
  return (
    <div className="receipt-chain">
      <p className="text-ink-2">This request on BNB Chain</p>
      {chain ? (
        <>
          <p>
            <Mark state={chain.mark}>{chain.word}</Mark>
          </p>
          <p>
            {chain.text} {by}
          </p>
          {chain.limit && <p className="text-ink-2">{chain.limit}</p>}
        </>
      ) : (
        <>
          <p>
            <Holding name="Being read" like="Being read" />
          </p>
          <p>
            <Holding name="Being read" like="The state of it is being read" />
          </p>
        </>
      )}
    </div>
  );
}
