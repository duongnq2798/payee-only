import { useEffect, useRef, useState } from 'react';
import { cents, days, otherPayee, type CheatSnapshot, type Verdict } from './cheat.ts';
import { FIRST, PAID } from './first.ts';
import type { Play } from './play.ts';
import { TYPED, sameTerms, type Typed } from './run.ts';
import { useLook } from './useLook.ts';

export interface CheatActions {
  /** Somebody goes to the instrument: what it needs begins to load. */
  touch(): void;
  type(amount: string): void;
  amount(by: 1 | -1): void;
  payee(): void;
  expiry(by: 1 | -1): void;
  back(): void;
}

export const UNCHANGED: CheatSnapshot = { typed: TYPED, looked: FIRST, verdict: PAID, failed: false };

/** The example as a receipt that was paid, whose terms a visitor changes. The checks are the app's own, over the simulation. */
export function useCheat(): { snapshot: CheatSnapshot; actions: CheatActions } {
  const [typed, setTyped] = useState<Typed>(TYPED);
  const [verdict, setVerdict] = useState<Verdict>(PAID);
  const [broken, setBroken] = useState(false);
  const { look, failed, ask } = useLook();
  const playing = useRef<Promise<Play> | null>(null);
  useEffect(() => () => void playing.current?.then((p) => p.stop(), () => {}), []);

  const looked = sameTerms(typed, TYPED) ? FIRST : (look?.(typed) ?? null);
  const address = looked?.address ?? null;
  // The answer to the example itself is known, and needs nothing.
  const known = address === PAID.address ? PAID : verdict;
  const snapshot: CheatSnapshot = { typed, looked, verdict: known, failed: address !== PAID.address && (broken || (failed && looked === null)) };

  const load = (): Promise<Play> => (playing.current ??= import('./play.ts').then(({ play }) => play(TYPED, () => {})));

  useEffect(() => {
    if (address === null || address === known.address) {
      if (address === PAID.address) setVerdict(PAID);
      return;
    }
    // An answer to terms that no longer stand there is not shown.
    let here = true;
    load()
      .then((p) => p.cheat(typed))
      .then((v) => here && setVerdict(v))
      .catch((error: unknown) => {
        playing.current = null;
        if (!here) return;
        console.error(error);
        setBroken(true);
      });
    return () => void (here = false);
  }, [address]);

  const change = (x: Partial<Typed>): void => {
    ask();
    setBroken(false);
    setTyped((t) => ({ ...t, ...x }));
  };
  return {
    snapshot,
    actions: {
      touch() {
        ask();
        // The receipt of the example is made and checked, so that the first change has its answer at once. A failure is said when
        // somebody changes a term.
        load()
          .then((p) => p.check())
          .catch(() => void (playing.current = null));
      },
      type: (amount) => change({ amount }),
      amount: (by) => change({ amount: cents(typed.amount, by) }),
      payee: () => change({ payee: otherPayee(typed.payee) }),
      expiry: (by) => change({ expiry: days(typed.expiry, by) }),
      back: () => change(TYPED),
    },
  };
}
