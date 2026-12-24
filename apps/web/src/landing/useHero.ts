import { useEffect, useRef, useState } from 'react';
import { useAnnounce } from '../ground/announce.tsx';
import { FIRST } from './first.ts';
import { TYPED, sameTerms, type FieldName, type HeroSnapshot, type Played, type Press, type ViewId } from './hero.ts';
import type { Play } from './play.ts';
import { useLook } from './useLook.ts';

export interface HeroActions {
  /** Somebody goes to a field. */
  touch(): void;
  type(field: FieldName, value: string): void;
  leave(): void;
  select(view: ViewId): void;
  press(press: Press): void;
}

type Kept = Omit<HeroSnapshot, 'looked'>;
const NOTHING_PLAYED: Played = { pay: null, receipt: null };
export const FIRST_VIEW: Kept = { ...NOTHING_PLAYED, view: 'payee', typed: TYPED, said: false, crossed: 'no', paying: false, failed: false };

/** What the visitor did with the example, and the example itself once somebody has pressed something. */
export function useHero(): { snapshot: HeroSnapshot; actions: HeroActions } {
  const [kept, setKept] = useState(FIRST_VIEW);
  const { look, failed, ask } = useLook();
  const playing = useRef<Promise<Play> | null>(null);
  const change = (x: Partial<Kept>): void => setKept((k) => ({ ...k, ...x }));
  const looked = sameTerms(kept.typed, TYPED) ? FIRST : (look?.(kept.typed) ?? null);
  const snapshot: HeroSnapshot = { ...kept, looked, failed: kept.failed || (failed && looked === null) };

  const stop = (): void => {
    void playing.current?.then((p) => p.stop(), () => {});
    playing.current = null;
  };
  useEffect(() => stop, []);

  /** The example with the terms as they are now. It is made once, and again only after a failure or a new start. */
  const run = (then?: (p: Play) => Promise<void>): void => {
    if (!playing.current) {
      const mine: Promise<Play> = import('./play.ts').then(({ play }) =>
        play(kept.typed, (played) => {
          if (playing.current === mine) change(played);
        }),
      );
      playing.current = mine;
    }
    const mine = playing.current;
    mine
      .then((p) => (then ? then(p) : p.ready))
      .catch((error: unknown) => {
        if (playing.current !== mine) return;
        console.error(error);
        change({ failed: true });
      });
  };
  const goTo = (view: ViewId): void => {
    if (view === 'payee') return change({ view });
    // There is nothing to pay as long as the terms are not right: the field says why.
    if (kept.crossed === 'no' && !looked?.address) return change({ said: true });
    change({ view, ...(kept.crossed === 'no' && { crossed: 'drawn' }), ...(view === 'anyone' && { paying: true }) });
    if (!kept.failed) run(view === 'anyone' ? (p) => p.check() : undefined);
  };

  useAnnounce(kept.view === 'payee' && kept.crossed === 'drawing' ? 'Terms fixed' : null);
  return {
    snapshot,
    actions: {
      touch: ask,
      type(field, value) {
        ask();
        setKept((k) => ({ ...k, typed: { ...k.typed, [field]: value } }));
      },
      leave: () => change({ said: true }),
      select: goTo,
      press(press) {
        switch (press) {
          case 'fix':
            if (!looked?.address) return change({ said: true });
            change({ crossed: 'drawing' });
            return run();
          case 'pay':
            change({ view: 'payer', paying: true });
            return run((p) => p.pay());
          case 'check':
            return goTo('anyone');
          case 'again':
            stop();
            return setKept((k) => ({ ...FIRST_VIEW, typed: k.typed }));
          case 'retry':
            if (!kept.failed) return ask();
            stop();
            change({ ...NOTHING_PLAYED, failed: false });
            return run(kept.view === 'anyone' ? (p) => p.check() : kept.paying ? (p) => p.pay() : undefined);
        }
      },
    },
  };
}
