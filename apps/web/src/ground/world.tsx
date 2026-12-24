// The world of a page: what it reads and writes, the deployment it is built for, and the switches of the simulation.
import type { Deployment, Ports } from '@payeeonly/session';
import type { SimulationControl } from '@payeeonly/session/sim';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

export interface WorldValue {
  ports: Ports;
  deployment: Deployment;
  /** Null when the real services are behind the ports. */
  control: SimulationControl | null;
}

const Current = createContext<WorldValue | null>(null);

interface WorldProps {
  /** Runs once per page load, after hydration. */
  make: () => WorldValue | Promise<WorldValue>;
  /** Stands in place of the children when `make` fails, for a world that is one part of its page. Without it the whole page has failed: the error reaches the error boundary. */
  failed?: ReactNode;
  children: ReactNode;
}

export function World({ make, failed, children }: WorldProps): ReactNode {
  const [made, setMade] = useState<{ value: WorldValue } | { error: unknown } | null>(null);
  // StrictMode runs the effect twice in development: the second run finds what the first one asked for.
  const asked = useRef<Promise<WorldValue> | null>(null);
  useEffect(() => {
    let here = true;
    const show = (next: { value: WorldValue } | { error: unknown }): void => {
      if (!here) return;
      // React reports what reaches the boundary. What ends in this component is reported here.
      if ('error' in next && failed !== undefined) console.error(next.error);
      setMade(next);
    };
    // A promise takes both ways to fail: an error thrown by `make`, and a promise of `make` that is rejected.
    asked.current ??= new Promise((done) => done(make()));
    asked.current.then((value) => show({ value }), (error: unknown) => show({ error }));
    return () => {
      here = false;
    };
    // `make` is asked for by the first render only: a page has one world.
  }, []);
  if (made && 'error' in made) {
    if (failed === undefined) throw made.error;
    return failed;
  }
  return <Current value={made && made.value}>{children}</Current>;
}

/** Null in the static HTML and in the first render; from then on the one world of this page load. Null for ever outside <World>. */
export const useWorld = (): WorldValue | null => useContext(Current);
