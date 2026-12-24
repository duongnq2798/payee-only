import { useState } from 'react';
import type { Looked, Typed } from './hero.ts';

type Look = (typed: Typed) => Looked;
let coming: Promise<Look> | null = null;
const load = (): Promise<Look> =>
  (coming ??= import('./look.ts').then(
    (m) => m.look,
    (error: unknown) => {
      // The next one who asks tries again.
      coming = null;
      throw error;
    },
  ));

/** The rules of the app about a request. `ask` when somebody touches a field: they are there before the first key, mostly. */
export function useLook(): { look: Look | null; failed: boolean; ask: () => void } {
  const [{ look, failed }, set] = useState<{ look: Look | null; failed: boolean }>({ look: null, failed: false });
  const ask = (): void => {
    if (look) return;
    if (failed) set({ look, failed: false });
    load().then(
      (loaded) => set({ look: loaded, failed: false }),
      () => set({ look: null, failed: true }),
    );
  };
  return { look, failed, ask };
}
