// The regular reading of public data while a payment is under way: one round now, then one every so often, and an end.
import { LIMITS } from '../config.js';
import type { Stop } from '../ports.js';
import { sameRun, type PayContext } from './context.js';

export interface Reading {
  /** Starts anew. Resolves when the first round is done. */
  start(): Promise<void>;
  stop(): void;
  /** Stops because there is nothing more to learn, or after LIMITS.trackLimitMs. `state` then stays `ended`. */
  end(): void;
  state(): 'off' | 'on' | 'ended';
}

export function createReading(c: PayContext, a: { pace: () => number; round: (n: number) => Promise<void>; started: () => void; limit: () => void }): Reading {
  let state: 'off' | 'on' | 'ended' = 'off';
  let cancel: Stop = () => {};
  const leave = (to: 'off' | 'ended'): void => {
    cancel();
    state = to;
  };
  return {
    start() {
      leave('off');
      if (!c.started) return Promise.resolve();
      state = 'on';
      a.started();
      const began = c.ports.clock.now();
      let rounds = 0;
      const next = async (): Promise<void> => {
        if (c.ports.clock.now() - began >= LIMITS.trackLimitMs) {
          leave('ended');
          return a.limit();
        }
        // The next round does not wait for this one: a question that never ends must not end the reading.
        cancel = c.ports.clock.after(a.pace(), () => void next());
        await a.round(rounds++);
      };
      return next();
    },
    stop: () => leave('off'),
    end: () => leave('ended'),
    state: () => state,
  };
}

/** Questions of one kind overlap when an answer takes long. An answer to an older one than the last taken is dropped. */
export function newestOnly(c: PayContext): () => () => boolean {
  let asked = 0;
  let taken = 0;
  return () => {
    const mine = ++asked;
    const here = sameRun(c);
    return () => {
      if (!here() || mine < taken) return false;
      taken = mine;
      return true;
    };
  };
}
