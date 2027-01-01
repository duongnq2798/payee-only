import type { BookSnapshot, Note, RequestFacts } from '@payeeonly/session';
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import type { Hex } from 'viem';
import { copyText } from '../ground/copy.ts';
import { DEPLOYED } from '../ground/deployment.ts';
import type { PageProps } from '../ground/page.ts';
import { Button, Copy, Folded, Holding, InPlace, Machine, Mark, Notice, Row, Sheet } from '../kit/index.ts';
import { isSimulated, pathOf } from '../pages.ts';
import { PageFrame, Settle, SettleRoom, Standing, settlesAll, settlesHere, type Settling } from '../shared/index.ts';
import { aroundOf } from '../shared/head.tsx';
import { ADD, AddLink } from './AddLink.tsx';
import { CheckAgain } from './CheckAgain.tsx';
import { HeldSheet, RequestSheet } from './RequestSheet.tsx';
import { useInView } from './useInView.ts';
import { Track, TrackNames } from './Track.tsx';
import { listOf, rowOf, trackOf, type Entry, type ListView } from './requests.ts';
import type { Finding } from '../shared/useFinding.ts';

interface RequestsActions {
  choose(id: Hex): void;
  check(): Promise<void>;
  /** Looks for the receipt of a request that has got money. */
  find(request: RequestFacts): void;
  add(link: string): Note | null;
  remove(id: Hex): boolean;
  download(): void;
}

/** The sheet stands beside the list from here on, in the second column. One track takes what it is higher than the list. */
const GRID = 'requests min-[60rem]:grid min-[60rem]:grid-rows-[repeat(399,auto)_1fr]';
const LEFT = 'min-[60rem]:col-start-1 min-[60rem]:min-w-0';
/** A list is as high as the window, whichever sheet is open: the foot does not come up and go again. An empty one has none. */
const HIGH = 'min-h-dvh';

/** Under the head, which stays in view. `low`: the band of the simulation stands over it. */
const Right = ({ low, children }: { low: boolean; children: ReactNode }) => (
  <div ref={useInView()} className={`max-[59.99rem]:pt-2 max-[59.99rem]:pb-6 min-[60rem]:sticky min-[60rem]:col-start-2 min-[60rem]:row-[1/401] min-[60rem]:self-start ${low ? 'min-[60rem]:top-[8.5rem]' : 'min-[60rem]:top-24'}`}>
    {children}
  </div>
);

/** Over the list where its rows are one line: what the two ends of every track are. */
const Heads = () => (
  <div aria-hidden="true" className="request-heads">
    <div>
      <span>Request</span>
      <span className="request-ends">
        <span>Arrived</span>
        <span>Settled</span>
      </span>
      <span>Amount</span>
    </div>
  </div>
);

function RowText({ entry, simulated, now, settling }: { entry: Entry; simulated: boolean; now: number | null; settling: Settling | null }) {
  const v = rowOf(entry, simulated, now);
  const crossing = settling?.snapshot.settle.at === 'confirming' && settling.snapshot.settling.includes(entry.invoiceId);
  const track = trackOf(entry, crossing);
  // The track is the mark of a state that is known. What it cannot draw has a mark of its own.
  const word = track.reach === 'crossing' ? <Mark state="now">Settling</Mark> : v.state?.mark === 'unknown' ? <Mark state="unknown">{v.state.word}</Mark> : v.state?.word;
  return (
    <span className="request">
      <span className="request-what">
        <span className="request-reference">{v.reference === null ? <span className="text-ink-2">No reference</span> : <Machine>{v.reference}</Machine>}</span>
        <span className="request-amount" data-long={v.amount.length > 10 || undefined}>
          {v.amount} <small>USDT</small>
        </span>
      </span>
      <Track view={track} />
      <span className="request-word">{word ?? <Holding like="Arrived on it" name="Being read" />}</span>
      <span className="request-end" data-over={v.expired || undefined}>
        {v.expired ? 'Expired' : 'Expires'} {v.expires}
      </span>
    </span>
  );
}

const Title = ({ children }: { children?: ReactNode }) => (
  <div className={`grid gap-4 pb-6 ${LEFT}`}>
    <h1 className="text-section">Your requests</h1>
    {children}
  </div>
);

export interface RequestsScreenProps extends PageProps {
  book: BookSnapshot | null;
  now: number | null;
  chosen: Hex | null;
  settling: Settling | null;
  finding: Finding | null;
  actions: RequestsActions;
  deployed?: string | null;
}

export function RequestsScreen({ name, band, beside, offer, book, now, chosen, settling, finding, actions, deployed = DEPLOYED }: RequestsScreenProps) {
  const view = listOf(book, chosen);
  const simulated = isSimulated(name);
  const low = band !== undefined;
  const page = (inside: ReactNode, high = true): ReactNode => (
    <PageFrame name={name} {...aroundOf(name)} band={band}>
      <div className={`${GRID} ${high ? HIGH : ''}`}>
        {inside}
        {/* Not before the list: it would stand in its place, and be pushed away under a finger. */}
        {beside && view.at !== 'held' && <div className={`pt-6 min-[60rem]:pt-10 ${LEFT}`}>{beside}</div>}
      </div>
    </PageFrame>
  );
  switch (view.at) {
    case 'held':
      return page(<Held low={low} />);
    case 'unreadable':
      return page(
        <>
          <Title />
          <div className={LEFT}>
            <Notice
              mark="refused"
              word="The list cannot be read"
              {...(view.raw !== '' && {
                action: (
                  <Copy text={view.raw} copy={copyText}>
                    Copy the stored list
                  </Copy>
                ),
              })}
            >
              {view.text}
            </Notice>
            {view.raw !== '' && <pre tabIndex={0} role="region" aria-label="The stored list" className="mt-6 max-h-[20rem] overflow-auto rounded-plane border border-line bg-sheet p-4 font-mono text-small wrap-anywhere whitespace-pre-wrap">{view.raw}</pre>}
          </div>
        </>,
      );
    case 'empty':
    case 'nothing':
      return page(
        <>
          <Title>
            {view.at === 'nothing' ? (
              <Notice mark="unknown" word="Not in the list">
                {view.error}
              </Notice>
            ) : (
              <p className="max-w-text text-lead">Every request that you make in this browser will stand here, with what has arrived and what you can settle.</p>
            )}
            {offer && <div className="pt-2">{offer}</div>}
            <p className="pt-2">
              <Button kind={offer ? 'outline' : 'gold'} href={pathOf(simulated ? 'demo/new' : 'new')}>
                Request a payment
              </Button>
            </p>
            {/* Whoever starts here learns it before the page that asks. With contracts that page says how it stands with them. */}
            {deployed === null && !simulated && (
              <div>
                <Standing simulated={false} deployed={null} />
              </div>
            )}
            <TrackNames />
          </Title>
          {/* Beside the list that is to come, and quieter than it: no sheet, because it is no request yet. */}
          <Right low={low}>
            <section className="grid gap-3 rounded-sheet bg-ground-2 p-4 min-[40rem]:p-8">
              <h2 className="text-title">{ADD}</h2>
              <AddLink add={actions.add} />
            </section>
          </Right>
        </>,
        false,
      );
    case 'list':
      return page(<List view={view} low={low} simulated={simulated} now={now} settling={settling} finding={finding} actions={actions} />);
  }
}

/** The place at the right while nothing is open. On a phone a sheet stands under its row, and there is no row yet. */
const Waiting = ({ low }: { low: boolean }) => (
  <Right low={low}>
    <div className="max-[59.99rem]:hidden">
      <HeldSheet />
    </div>
  </Right>
);

const Held = ({ low }: { low: boolean }) => (
  <>
    <Title>
      <p className="text-title">
        <Holding like="Nothing waits to be settled" name="Being read" />
      </p>
    </Title>
    <Waiting low={low} />
  </>
);

interface ListProps {
  view: Extract<ListView, { at: 'list' }>;
  low: boolean;
  simulated: boolean;
  now: number | null;
  settling: Settling | null;
  finding: Finding | null;
  actions: RequestsActions;
}

function List({ view, low, simulated, now, settling, finding, actions }: ListProps) {
  const { entries, open } = view;
  const sheet = useId();
  const list = useRef<HTMLUListElement>(null);
  /** On a phone the sheet that closes can stand over the row that was pressed: the row stays where the finger is. */
  const held = useRef<{ row: HTMLElement; top: number } | null>(null);
  useLayoutEffect(() => {
    if (held.current) window.scrollBy(0, held.current.row.getBoundingClientRect().top - held.current.top);
    held.current = null;
  });
  const all = { at: settling, on: 'requests', requests: entries } as const;
  return (
    <>
      <Title>
        <p className="text-title wrap-anywhere">{view.waits ?? <Holding like="Nothing waits to be settled" name="Being read" />}</p>
        {/* One request is settled on its sheet. From two on the place is there before the money: no row moves when it comes. */}
        {(entries.length > 1 || settlesHere(all)) && (
          <div className="requests-all">
            <InPlace room={<SettleRoom at={settling} />}>
              {settlesHere(all) ? <Settle {...all} /> : <p className="requests-none">USDT that arrives waits at the address of its request until somebody settles it. When two or more requests have some, one press here settles all of them.</p>}
            </InPlace>
          </div>
        )}
        {view.error !== null && (
          <Notice mark="unknown" word="Not in the list">
            {view.error}
          </Notice>
        )}
      </Title>
      <div className={`flex flex-wrap items-center gap-x-6 text-small ${LEFT}`}>
        <p className="text-ink-2">Last read {view.readAt ?? <Holding like="3 Jan 2027, 10:30 UTC" name="Being read" />}</p>
        <CheckAgain kind="text" check={actions.check} />
      </div>
      <div className={LEFT}>
        <Heads />
      </div>
      <ul ref={list} aria-label="Your requests" className="min-[60rem]:contents">
        {entries.map((e) => {
          const isOpen = e.invoiceId === open?.invoiceId;
          return (
            <li key={e.invoiceId} className="min-[60rem]:contents">
              <div className={LEFT}>
                <button
                  type="button"
                  className="request-row"
                  aria-current={isOpen || undefined}
                  aria-controls={isOpen ? sheet : undefined}
                  onClick={({ currentTarget: row }) => {
                    if (isOpen) return;
                    held.current = { row, top: row.getBoundingClientRect().top };
                    actions.choose(e.invoiceId);
                  }}
                >
                  <RowText entry={e} simulated={simulated} now={now} settling={settling} />
                </button>
              </div>
              {isOpen && (
                <Right low={low}>
                  <RequestSheet
                    key={e.invoiceId}
                    id={sheet}
                    entry={e}
                    simulated={simulated}
                    now={now}
                    at={settling}
                    besideAll={settlesAll(all)}
                    check={actions.check}
                    finding={finding}
                    find={() => actions.find(e)}
                    remove={() => {
                      const removed = actions.remove(e.invoiceId);
                      // The press went with its sheet. The next stop is the row that is open now.
                      if (removed) setTimeout(() => (list.current?.querySelector<HTMLElement>('[aria-current]') ?? document.getElementById('main'))?.focus());
                      return removed;
                    }}
                  />
                            </Right>
              )}
            </li>
          );
        })}
      </ul>
      <div className={`requests-foot ${LEFT}`}>
        <Folded title={ADD}>
          <div className="py-3">
            <AddLink add={actions.add} />
          </div>
        </Folded>
        <Button kind="text" onPress={actions.download}>
          Download the list
        </Button>
      </div>
      {open === null && <Waiting low={low} />}
    </>
  );
}
