import type { BookSnapshot, Note } from '@payeeonly/session';
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import type { Hex } from 'viem';
import { copyText } from '../ground/copy.ts';
import type { PageProps } from '../ground/page.ts';
import { Button, Copy, Folded, Holding, InPlace, Machine, Mark, Notice, Row, Sheet } from '../kit/index.ts';
import { pageOf, pathOf } from '../pages.ts';
import { PageFrame, Settle, SettleRoom, settlesAll, settlesHere, type Settling } from '../shared/index.ts';
import { ADD, AddLink } from './AddLink.tsx';
import { CheckAgain } from './CheckAgain.tsx';
import { HeldSheet, RequestSheet } from './RequestSheet.tsx';
import { useInView } from './useInView.ts';
import { listOf, rowOf, type Entry, type ListView } from './requests.ts';

interface RequestsActions {
  choose(id: Hex): void;
  check(): Promise<void>;
  add(link: string): Note | null;
  remove(id: Hex): boolean;
  download(): void;
}

/** Two columns from here on, and the open sheet stands in the second. One track takes what the sheet is higher than the list. */
const GRID = 'min-[60rem]:grid min-[60rem]:grid-cols-2 min-[60rem]:grid-rows-[repeat(399,auto)_1fr] min-[60rem]:gap-x-12';
const LEFT = 'min-[60rem]:col-start-1';
/** A list is as high as the window, whichever sheet is open: the foot does not come up and go again. An empty one has none. */
const HIGH = 'min-h-dvh';
/** The rule of a tab: thicker over the one that is chosen. */
const ROW =
  'relative block min-h-11 w-full cursor-pointer py-3 text-start before:absolute before:inset-x-0 before:top-0 before:origin-top before:scale-y-[0.3333] before:border-t-[3px] before:border-line before:transition-transform before:content-[""] aria-[current]:before:scale-y-100 aria-[current]:before:border-ink';

/** `low`: the band of the simulation stays at the top of the window. */
const Right = ({ low, children }: { low: boolean; children: ReactNode }) => (
  <div ref={useInView()} className={`max-[59.99rem]:pb-6 min-[60rem]:sticky min-[60rem]:col-start-2 min-[60rem]:row-[1/401] min-[60rem]:self-start ${low ? 'min-[60rem]:top-16' : 'min-[60rem]:top-6'}`}>
    {children}
  </div>
);

function RowText({ entry, simulated, now }: { entry: Entry; simulated: boolean; now: number | null }) {
  const v = rowOf(entry, simulated, now);
  return (
    <span className="grid gap-1">
      <span className="flex justify-between gap-4">
        <span className="min-w-0 font-medium">{v.reference === null ? <span className="font-normal text-ink-2">No reference</span> : <Machine>{v.reference}</Machine>}</span>
        <span className="flex-none whitespace-nowrap tabular-nums">
          <span className="font-medium">{v.amount}</span> USDT
        </span>
      </span>
      <span className="flex flex-wrap justify-between gap-x-4 text-small">
        {v.state ? <Mark state={v.state.mark}>{v.state.word}</Mark> : <Holding like="Arrived on it" name="Being read" />}
        <span className={v.expired ? undefined : 'text-ink-2'}>
          {v.expired ? 'Expired' : 'Expires'} {v.expires}
        </span>
      </span>
    </span>
  );
}

const Title = ({ children }: { children?: ReactNode }) => (
  <div className={`grid gap-4 pb-6 min-[60rem]:pb-8 ${LEFT}`}>
    <h1 className="text-headline">Your requests</h1>
    {children}
  </div>
);

interface RequestsScreenProps extends PageProps {
  book: BookSnapshot | null;
  now: number | null;
  chosen: Hex | null;
  settling: Settling | null;
  actions: RequestsActions;
}

export function RequestsScreen({ name, band, beside, book, now, chosen, settling, actions }: RequestsScreenProps) {
  const view = listOf(book, chosen);
  const { simulated } = pageOf(name);
  const low = band !== undefined;
  const page = (inside: ReactNode, high = true): ReactNode => (
    <PageFrame name={name} band={band}>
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
            {view.raw !== '' && <pre tabIndex={0} role="region" aria-label="The stored list" className="mt-6 max-h-[20rem] overflow-auto rounded-sheet border border-line bg-sheet p-4 font-mono text-small wrap-anywhere whitespace-pre-wrap">{view.raw}</pre>}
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
            <p className="pt-2">
              <Button href={pathOf(simulated ? 'demo/new' : 'new')}>Request a payment</Button>
            </p>
          </Title>
          {/* Beside the list that is to come, and quieter than it: no sheet, because it is no request yet. */}
          <Right low={low}>
            <section className="grid gap-3 border-t border-line pt-4">
              <h2 className="text-title">{ADD}</h2>
              <AddLink add={actions.add} />
            </section>
          </Right>
        </>,
        false,
      );
    case 'list':
      return page(<List view={view} low={low} simulated={simulated} now={now} settling={settling} actions={actions} />);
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
  actions: RequestsActions;
}

function List({ view, low, simulated, now, settling, actions }: ListProps) {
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
        <p className="text-title">{view.waits ?? <Holding like="Nothing waits to be settled" name="Being read" />}</p>
        {/* One request is settled on its sheet. From two on the place is there before the money: no row moves when it comes. */}
        {(entries.length > 1 || settlesHere(all)) && (
          <InPlace room={<SettleRoom at={settling} />}>
            {settlesHere(all) ? <Settle {...all} /> : <p className="max-w-text">USDT that arrives waits at the address of its request until somebody settles it. When two or more requests have some, one press here settles all of them.</p>}
          </InPlace>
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
      <ul ref={list} aria-label="Your requests" className="min-[60rem]:contents">
        {entries.map((e) => {
          const isOpen = e.invoiceId === open?.invoiceId;
          return (
            <li key={e.invoiceId} className="min-[60rem]:contents">
              <div className={LEFT}>
                <button
                  type="button"
                  className={ROW}
                  aria-current={isOpen || undefined}
                  aria-controls={isOpen ? sheet : undefined}
                  onClick={({ currentTarget: row }) => {
                    if (isOpen) return;
                    held.current = { row, top: row.getBoundingClientRect().top };
                    actions.choose(e.invoiceId);
                  }}
                >
                  <RowText entry={e} simulated={simulated} now={now} />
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
      <div className={`border-t border-line pt-2 ${LEFT}`}>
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
