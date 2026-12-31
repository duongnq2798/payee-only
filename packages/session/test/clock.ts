// A clock a test moves by hand. No timer of the system decides anything.
import type { Clock } from '../src/ports.js';

/** WebCrypto answers from another thread: `settled` waits for its questions that are open. */
let open = 0;
const subtle = Object.getPrototypeOf(crypto.subtle) as Record<string, (...a: unknown[]) => Promise<unknown>>;
for (const name of ['digest', 'importKey', 'sign', 'verify']) {
  const ask = subtle[name] as (...a: unknown[]) => Promise<unknown>;
  subtle[name] = function (...a) {
    open++;
    return ask.apply(this, a).finally(() => open--);
  };
}

/** Lets every promise that can settle now settle. */
export async function settled(): Promise<void> {
  for (let quiet = 0; quiet < 3; quiet = open === 0 ? quiet + 1 : 0) await new Promise<void>((r) => setImmediate(r));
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
