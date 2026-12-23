// How every session holds its state: one snapshot that is replaced, never changed.

/** Equal by content, for the plain values a snapshot is made of (objects, arrays, bigint, text, numbers, null). */
export function sameContent(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => Object.hasOwn(b, k) && sameContent((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

export interface Live<S extends object> {
  get(): S;
  /** Puts new values in place. A value equal by content keeps its old object; nobody is told when nothing changed. */
  set(change: Partial<S>): void;
  subscribe(listener: () => void): () => void;
}

/** `derive` computes the fields that follow from others (a list of blockers, for example), after every change. */
export function createLive<S extends object>(first: S, derive: (s: S) => Partial<S> = () => ({})): Live<S> {
  const listeners = new Set<() => void>();
  let current: S = { ...first, ...derive(first) };
  const merged = (from: S, change: Partial<S>): S => {
    let next = from;
    for (const k of Object.keys(change) as Array<keyof S>) {
      if (sameContent(from[k], change[k])) continue;
      if (next === from) next = { ...from };
      next[k] = change[k] as S[keyof S];
    }
    return next;
  };
  return {
    get: () => current,
    set(change) {
      let next = merged(current, change);
      next = merged(next, derive(next));
      if (next === current) return;
      current = next;
      for (const l of [...listeners]) {
        try {
          l();
        } catch {
          // A screen that fails to render must not stop a payment from being recorded.
        }
      }
    },
    subscribe(listener) {
      // A wrapper of its own, so that the same function may subscribe twice and leave once.
      const l = (): void => listener();
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
}
