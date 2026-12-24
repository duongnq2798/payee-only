// The hooks between a screen and what it shows: a session, the part of the address after #, the time.
import type { Session } from '@payeeonly/session';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useWorld } from './world.tsx';

/**
 * Creates the session after hydration, starts it, stops it when `key` changes or the page goes. Null until then, and
 * while `create` is null. A new key gets a new session: the snapshot is never the one of the session before.
 */
export function useSession<S, T extends Session<S>>(create: (() => T & Session<S>) | null, key: string): { session: T; snapshot: S } | null {
  const [held, setHeld] = useState<{ key: string; session: T & Session<S> } | null>(null);
  const wanted = create !== null;
  useEffect(() => {
    if (create === null) return;
    const session = create();
    session.start();
    setHeld({ key, session });
    return () => {
      session.stop();
      // A session that was stopped is not shown again, also when the same key comes back.
      setHeld((now) => (now?.session === session ? null : now));
    };
    // `create` is a new function in every render; what it makes depends on `key` alone.
  }, [key, wanted]);

  const session = wanted && held?.key === key ? held.session : null;
  const subscribe = useCallback((changed: () => void) => session?.subscribe(changed) ?? (() => {}), [session]);
  const snapshot = useSyncExternalStore(subscribe, () => session?.getSnapshot() ?? null, () => null);
  return session === null || snapshot === null ? null : { session, snapshot };
}

/** location.hash, followed by hashchange. Null in the static HTML and in the first render. */
export function useHash(): string | null {
  const [hash, setHash] = useState<string | null>(null);
  useEffect(() => {
    const read = (): void => setHash(window.location.hash);
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  return hash;
}

/**
 * The clock of the ports, looked at every so often while the page is visible: the simulation has a time of its own. Null
 * before the world is there.
 */
export function useNow(everyMs: number): number | null {
  const ports = useWorld()?.ports;
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!ports) return;
    const { clock, page } = ports;
    let cancel = (): void => {};
    const look = (): void => {
      cancel();
      setNow(clock.now());
      // A hidden page rests. `onVisible` looks at once and starts again.
      cancel = clock.after(everyMs, () => void (page.visible() && look()));
    };
    look();
    const stop = page.onVisible(look);
    return () => {
      cancel();
      stop();
    };
  }, [ports, everyMs]);
  return now;
}
