// A clock for the simulation. When the simulated time is moved on, the timers of the sessions come along: a payment of
// eight minutes can then be watched in a few seconds, and every time on the screen still fits every other one.
import type { Clock, Stop } from '@payeeonly/session';

interface Timer {
  due: number;
  fn: () => void;
  stop: Stop;
}

export interface LapseClock extends Clock {
  /** Runs, in their order, the timers that are due when `ms` more have passed. The time itself is moved by the world. */
  skip(ms: number): void;
}

export function lapseClock(base: Clock): LapseClock {
  const timers = new Set<Timer>();
  let skipped = 0;
  const time = (): number => base.now() + skipped;
  const arm = (t: Timer): void => {
    t.stop = base.after(Math.max(0, t.due - time()), () => run(t));
  };
  const run = (t: Timer): void => {
    // Taken out first: what it calls may set timers or stop this one.
    if (timers.delete(t)) t.fn();
  };
  return {
    now: base.now,
    after(ms, fn) {
      const t: Timer = { due: time() + ms, fn, stop: () => {} };
      timers.add(t);
      arm(t);
      return () => {
        if (timers.delete(t)) t.stop();
      };
    },
    skip(ms) {
      skipped += ms;
      const now = time();
      for (const t of [...timers].sort((a, b) => a.due - b.due)) {
        if (!timers.has(t)) continue;
        t.stop();
        if (t.due <= now) run(t);
        else arm(t);
      }
    },
  };
}
