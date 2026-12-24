// For the states of every package on /_states: what a session makes is made when somebody first looks at it, and once.
import { Suspense, use, type ReactElement, type ReactNode } from 'react';

export interface State {
  name: string;
  element: ReactElement;
}

export const once = <T,>(make: () => Promise<T>): (() => Promise<T>) => {
  let made: Promise<T> | null = null;
  return () => (made ??= make());
};
export const there = <T,>(value: T | undefined): T => {
  if (value === undefined) throw new Error('the simulation did not come to this state');
  return value;
};

const Shown = <T,>({ made, children }: { made: () => Promise<T>; children: (value: T) => ReactNode }) => children(use(made()));
export function staged<T>(name: string, make: () => T | Promise<T>, show: (value: T) => ReactNode): State {
  const made = once(async () => make());
  return {
    name,
    element: (
      <Suspense key={name} fallback={null}>
        <Shown made={made}>{show}</Shown>
      </Suspense>
    ),
  };
}
