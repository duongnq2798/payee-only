// The simulated world of the pages, without a browser: its storage ends with the test, its clock is that of this computer.
import { memoryStore, worldOver, type SimulatedWorld } from '../../src/ground/simulated.ts';

/** A page that a test can hide. It is seen until then. */
export function eyes() {
  let seen = true;
  const listeners = new Set<() => void>();
  return {
    visible: () => seen,
    onVisible(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    show(to: boolean) {
      seen = to;
      if (to) for (const l of listeners) l();
    },
  };
}

export function world({ visible, onVisible } = eyes()): SimulatedWorld {
  const clock = {
    now: () => Date.now(),
    after(ms: number, fn: () => void) {
      const timer = setTimeout(fn, ms);
      return () => clearTimeout(timer);
    },
  };
  return worldOver({ clock, store: memoryStore(), page: { visible, onVisible, origin: 'http://localhost:5175/demo' } });
}

/** Lets the simulated services answer: they need a few turns of the event loop and no time. */
export async function soon(is: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !is(); i++) await new Promise((done) => setTimeout(done, 5));
  if (!is()) throw new Error('it did not happen');
}
