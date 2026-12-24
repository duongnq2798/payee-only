import { useId, useSyncExternalStore } from 'react';
import { useAnnounce } from '../ground/announce.tsx';
import { Link } from '../kit/index.ts';
import { pathOf, type PageName } from '../pages.ts';
import type { StageSnapshot } from './stage.ts';
import { bandOf, type BandView, type Stop } from './view.ts';
import { useStage } from './world.ts';

const nothing = (): (() => void) => () => {};

/** What the stage says now. Null in the static HTML. */
export function useStaged(): StageSnapshot | null {
  const stage = useStage();
  return useSyncExternalStore(stage?.subscribe ?? nothing, stage?.getSnapshot ?? (() => null), () => null);
}

/** A target of 44 pixels in a line of 20: the room reaches over the line, and no other target stands in it. */
const PRESS = 'relative rounded-sheet before:absolute before:inset-x-0 before:-inset-y-3 focus-visible:outline-sheet focus-visible:shadow-none';
const LINK = `${PRESS} underline decoration-1 underline-offset-4`;

/** The next stop of the tour, once there is nothing left to do before it: the only light place in the band. */
const NEXT = `${PRESS} -mx-2 bg-sheet px-2 py-1 text-ink`;

function Way({ stop }: { stop: Stop }) {
  const id = useId();
  const { text, href, current, next, none } = stop;
  const look = current ? 'text-sheet decoration-2' : 'text-line';
  if (href !== null)
    return (
      <a href={href} aria-current={current ? 'step' : undefined} className={next ? NEXT : `${LINK} ${look}`}>
        {text}
      </a>
    );
  if (none === null) return <span className={look}>{text}</span>;
  return (
    <>
      <button type="button" popoverTarget={id} className={`${LINK} ${look} decoration-dotted`}>
        {text}
      </button>
      <span id={id} popover="auto" role="dialog" aria-label={text} className="slip w-text">
        <span>{none.why}</span>
        <Link href={none.href}>{none.way}</Link>
      </span>
    </>
  );
}

interface BandProps {
  view: BandView;
  holdTime: (held: boolean) => void;
}

/** In one line, or in two where one has no room for all of it: the second one is the tour, or what the time does. */
export function BandScreen({ view: { tour, time }, holdTime }: BandProps) {
  useAnnounce(time?.says ?? null);
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-2 max-lg:text-mark lg:gap-x-8">
      <p className="min-w-0 flex-1 basis-0">
        Simulation. <span className="font-normal">No wallet, no money, no network.</span>
      </p>
      <div className="order-1 basis-full lg:order-0 lg:basis-auto">
        {time === null ? (
          <nav aria-label="The three steps">
            <ol className="flex flex-wrap gap-x-4 gap-y-2 lg:gap-x-6">
              {tour.map((stop) => (
                <li key={stop.text}>
                  <Way stop={stop} />
                </li>
              ))}
            </ol>
          </nav>
        ) : (
          <p className="flex gap-x-4">
            <span className="hidden xl:inline">{time.says}</span>
            <span className="xl:hidden">{time.short}</span>
            <button type="button" className={LINK} onClick={() => holdTime(time.held)}>
              {time.press}
            </button>
          </p>
        )}
      </div>
      <a href={pathOf('index')} className={LINK}>
        Leave<span className="max-lg:sr-only"> the simulation</span>
      </a>
    </div>
  );
}

/** Over every page of the simulation. Nothing closes it. */
export function SimulationBand({ page }: { page: PageName }) {
  const stage = useStage();
  return <BandScreen view={bandOf(page, useStaged())} holdTime={(held) => stage?.holdTime(held)} />;
}
