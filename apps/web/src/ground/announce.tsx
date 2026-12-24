// One polite live region per page. start() puts it on every page; a screen only says what is to be read out.
import { useEffect, useSyncExternalStore } from 'react';

interface Line {
  n: number;
  text: string;
}
const NONE: readonly Line[] = [];
let lines = NONE;
const listeners = new Set<() => void>();
const subscribe = (changed: () => void): (() => void) => {
  listeners.add(changed);
  return () => void listeners.delete(changed);
};

/** Every sentence is an element of its own: a reader hears what is added, so the same sentence twice is heard twice. */
function say(text: string): void {
  lines = [...lines.slice(-2), { n: (lines.at(-1)?.n ?? 0) + 1, text }];
  for (const l of listeners) l();
}

export function Announcer() {
  const said = useSyncExternalStore(subscribe, () => lines, () => NONE);
  return (
    <div aria-live="polite" className="sr-only">
      {said.map((l) => (
        <p key={l.n}>{l.text}</p>
      ))}
    </div>
  );
}

/** A state that passes faster than this is not worth a sentence. */
const SETTLED_MS = 100;

/** Reads `text` out when it changes. Null says nothing, and the same text after it counts as new. */
export function useAnnounce(text: string | null): void {
  useEffect(() => {
    if (text === null) return;
    const timer = setTimeout(() => say(text), SETTLED_MS);
    return () => clearTimeout(timer);
  }, [text]);
}
