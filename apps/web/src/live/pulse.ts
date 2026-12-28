// The numbers that go on while a person looks: the newest block of both chains and the ZEC on the bridge. Each has its own
// service and its own state, so one that is silent takes nothing from the others.
import { LIMITS, type Ports, type Session } from '@payeeonly/session';
import { bnbHead, bridgeDay, bridgeNow, goOn, zcashHead, type Head, type Level } from './read.ts';

/** `silent`: the last question had no answer. What was read before is kept with its time, and is shown as what it is. */
export type Reading<T> = { at: 'asked' } | { at: 'read'; value: T; readAt: number } | { at: 'silent'; last: { value: T; readAt: number } | null };
export interface Pulse {
  zcash: Reading<Head>;
  bnb: Reading<Head>;
  bridge: Reading<readonly Level[]>;
}

/** A page that is hidden asks nothing. */
export const EVERY_MS = { zcash: 15_000, bnb: 15_000, bridge: 60_000 } as const;
/** After a question without an answer. */
const AGAIN_MS = 20_000;
/** A number that is older than this is no number of now, for instance after the page was hidden. */
const OLD_MS = 2 * EVERY_MS.bridge;

/** It is not live: nobody gives a new one, or the new one is still being read. */
export const isOld = (r: Reading<unknown>, now: number | null): boolean => r.at === 'silent' || (r.at === 'read' && now !== null && now - r.readAt > OLD_MS);

export const FIRST: Pulse = { zcash: { at: 'asked' }, bnb: { at: 'asked' }, bridge: { at: 'asked' } };
export const lastOf = <T>(r: Reading<T>): { value: T; readAt: number } | null => (r.at === 'read' ? r : r.at === 'silent' ? r.last : null);

const askInTime: typeof fetch = (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(LIMITS.answerWithinMs) });

export function createPulse({ ports: { bnb, clock, page }, ask = askInTime }: { ports: Pick<Ports, 'bnb' | 'clock' | 'page'>; ask?: typeof fetch }): Session<Pulse> {
  let current = FIRST;
  const listeners = new Set<() => void>();
  const stops: Array<() => void> = [];
  const set = (change: Partial<Pulse>): void => {
    current = { ...current, ...change };
    for (const l of [...listeners]) l();
  };

  function follow<K extends keyof Pulse>(key: K, read: (before: Pulse[K]) => Promise<unknown>): void {
    let here = true;
    let busy = false;
    let next = 0;
    let cancel = (): void => {};
    const look = async (): Promise<void> => {
      if (busy) return;
      busy = true;
      cancel();
      let found: Reading<unknown>;
      try {
        found = { at: 'read', value: await read(current[key]), readAt: clock.now() };
      } catch {
        found = { at: 'silent', last: lastOf(current[key] as Reading<unknown>) };
      }
      busy = false;
      if (!here) return;
      set({ [key]: found } as Partial<Pulse>);
      const wait = found.at === 'silent' ? AGAIN_MS : EVERY_MS[key];
      next = clock.now() + wait;
      cancel = clock.after(wait, () => void (page.visible() && look()));
    };
    const shown = page.onVisible(() => void (clock.now() >= next && look()));
    stops.push(() => {
      here = false;
      cancel();
      shown();
    });
    // A page that was opened in the background asks when it is seen.
    if (page.visible()) void look();
  }

  return {
    start() {
      if (stops.length > 0) return;
      follow('zcash', () => zcashHead(ask, clock.now()));
      follow('bnb', () => bnbHead(bnb, clock.now()));
      follow('bridge', async (before) => {
        const day = lastOf(before);
        // After a pause of the page the steps between are missing, so the day is read anew.
        const goesOn = day !== null && clock.now() - day.readAt <= OLD_MS;
        return goesOn ? goOn(day.value, await bridgeNow(ask, clock.now())) : bridgeDay(ask, clock.now());
      });
    },
    stop() {
      for (const s of stops.splice(0)) s();
    },
    getSnapshot: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
