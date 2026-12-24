import type { ReactNode } from 'react';
import { Holding, InPlace, Mark, Row, type MarkState } from '../kit/index.ts';
import { Drawing } from '../kit/mark.tsx';
import type { ReceiptView } from './view.ts';

/** As long as the verdict of a receipt that passes. Its own words would stand in the document before anything is known. */
const USUAL = 'The payment is being checked now';

interface SaidProps {
  mark: MarkState;
  headline: ReactNode;
  /** The step of the type scale. What is no result yet speaks more quietly. */
  size?: 'text-section' | 'text-title';
  /** No heading where it only keeps the place of the one that is read. */
  heading: 'h2' | 'p';
  children?: ReactNode;
}

/** A verdict in the size of a section, with its mark, and under it what it rests on. */
export const Said = ({ mark, headline, size = 'text-section', heading: Heading, children }: SaidProps) => (
  <div className={`flex gap-3 ${size} [&>.mark]:my-[calc((1lh-0.8em)/2)] [&>.mark]:block-[0.8em] [&>.mark]:inline-[0.8em]`}>
    <Drawing state={mark} />
    <div className="min-w-0 flex-1">
      <Heading>{headline}</Heading>
      <div className="grid gap-1 pt-1 text-body [letter-spacing:0]">{children}</div>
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

/** The headline with its mark and its reason, and beside it what BNB Chain says about the request, unless the headline says that. */
export function VerdictRow({ view, before }: { view: ReceiptView; before: ReceiptView | null }) {
  const { verdict, head } = view;
  const isOver = verdict !== null && head.word !== 'Checking';
  // While the page checks again, nothing comes that the last result did without.
  const chain = head.word === 'Checking' && before?.chain === 'said' ? 'said' : view.chain;
  const said = (
    <Said mark={verdict?.mark ?? 'waiting'} headline={verdict?.headline ?? <Holding name="Not checked yet" like={USUAL} />} heading="h2">
      <Reasons view={view} />
    </Said>
  );
  return (
    <Row>
      <div className={`grid gap-x-12 gap-y-4 @min-[56rem]/sheet:grid-cols-[minmax(0,1fr)_16rem] ${chain === 'said' ? 'print:grid-cols-1' : ''}`}>
        {isOver ? (
          said
        ) : (
          <InPlace
            room={
              <Said mark="done" headline={before?.verdict?.headline ?? USUAL} heading="p">
                {before && <Reasons view={before} />}
              </Said>
            }
          >
            {said}
          </InPlace>
        )}
        {chain !== 'said' && (
          <div className="grid content-start gap-1 text-small print:gap-0 @min-[56rem]/sheet:pt-3">
            <p className="text-ink-2">This request on BNB Chain</p>
            {chain ? (
              <>
                <p>
                  <Mark state={chain.mark}>{chain.word}</Mark>
                </p>
                <p>{chain.text}</p>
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
        )}
      </div>
    </Row>
  );
}
