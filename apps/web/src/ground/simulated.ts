// The labelled simulation. Storage, locks, clock and page come from the module of the session package that holds nothing
// else: its other browser modules would bring the addresses of the real services into a page that asks nobody.
import type { Clock, Store } from '@payeeonly/session';
import { browserClock, browserPage, browserStore, browserTabs } from '@payeeonly/session/page';
import { createSimulation, type SimulationControl, type SimulationOptions } from '@payeeonly/session/sim';
import { DEPLOYMENT } from './deployment.ts';
import { lapseClock } from './lapse.ts';
import type { WorldValue } from './world.tsx';

export interface SimulatedWorld extends WorldValue {
  /** `advance` takes the timers of this page along: whatever waits for a time that has passed by then happens at once. */
  control: SimulationControl;
}

export function worldOver({ clock: base, ...parts }: Omit<SimulationOptions, 'deployment' | 'speed'>): SimulatedWorld {
  const clock = lapseClock(base);
  const { ports, control } = createSimulation({ deployment: DEPLOYMENT, clock, ...parts });
  return {
    ports,
    deployment: DEPLOYMENT,
    control: {
      ...control,
      advance(ms) {
        control.advance(ms);
        clock.skip(ms);
      },
    },
  };
}

/** A store that ends with the page: no other tab sees it, so there is no change to tell. */
export function memoryStore(): Store {
  const kept = new Map<string, string>();
  return {
    get: (key) => kept.get(key) ?? null,
    set: (key, value) => void kept.set(key, value),
    remove: (key) => void kept.delete(key),
    keys: () => [...kept.keys()],
    onChange: () => () => {},
  };
}

/** The clock of this browser, set to `startsAt` when the page loads. */
function clockFrom(startsAt: number, clock: Clock): Clock {
  const ahead = startsAt - clock.now();
  return { ...clock, now: () => clock.now() + ahead };
}

/**
 * Without `example`: what one page does is seen by every simulated page of this browser, also after a reload. With it: a
 * world in memory that leaves nothing behind and starts at a time of its own, for the example on the landing page.
 */
export function simulatedWorld(example?: { startsAt: number }): SimulatedWorld {
  const clock = browserClock(window);
  // Links made here lead to the simulated pages (docs/WEB.md section 2).
  const page = { ...browserPage(window), origin: `${window.location.origin}/demo` };
  return worldOver(example ? { clock: clockFrom(example.startsAt, clock), store: memoryStore(), page } : { clock, store: browserStore(window), tabs: browserTabs(window), page });
}
