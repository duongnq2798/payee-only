// A clock a test moves by hand. No timer of the system decides anything.
import type { Clock } from '../src/ports.js';

/** Lets every promise that can settle now settle. */
export async function settled(): Promise<void> {
  for (let i = 0; i < 3; i++) await new Promise<void>((r) => setImmediate(r));
}

export interface TestClock extends Clock {
  /** Moves the time on and runs the timers on the way, in order; promises settle between them. */
  advance(ms: number): Promise<void>;
  timers(): number;
}

export function testClock(start = Date.UTC(2027, 0, 5, 9, 0, 0)): TestClock {
  let now = start;
  let ids = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => now,
    after(ms, fn) {
      const id = ++ids;
      timers.set(id, { at: now + Math.max(0, ms), fn });
      return () => void timers.delete(id);
    },
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        await settled();
        const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) break;
        timers.delete(next[0]);
        now = Math.max(now, next[1].at);
        next[1].fn();
      }
      now = end;
      await settled();
    },
    timers: () => timers.size,
  };
}
