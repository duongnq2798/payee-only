// The regular reading of public data while a payment is under way: one round now, then one every so often, and an end.
import { LIMITS } from '../config.js';
import type { Stop } from '../ports.js';
import { sameRun, type PayContext } from './context.js';

export interface Reading {
  /** Starts anew. Resolves when the first round is done. */
  start(): Promise<void>;
  stop(): void;
  /** Stops because there is nothing more to learn, or when it has gone on for LIMITS.trackLimitMs. `state` then stays `ended`. */
  end(): void;
  state(): 'off' | 'on' | 'ended';
}

export interface ReadingSteps {
  pace: () => number;
  round: (n: number) => Promise<void>;
  /** Whether there is still something to wait for after LIMITS.trackLimitMs. */
  goesOn: () => boolean;
  started: () => void;
  limit: () => void;
}

export function createReading(c: PayContext, a: ReadingSteps): Reading {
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
      let rounds = 0;
      /** The waits between the rounds, and not the clock: while the computer slept nothing was followed. */
      let went = 0;
      const next = async (): Promise<void> => {
        if (went >= LIMITS.trackLimitMs && !a.goesOn()) {
          leave('ended');
          return a.limit();
        }
        const pace = a.pace();
        went += pace;
        // The next round does not wait for this one: a question that never ends must not end the reading.
        cancel = c.ports.clock.after(pace, () => void next());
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
