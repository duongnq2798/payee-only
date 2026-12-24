import type { ReactNode } from 'react';

interface HoldingProps {
  /** A value of the same length, or the part that will show it: `<Address whole …>`. */
  like: ReactNode;
  /** What a screen reader says in its place: "Being read". */
  name: string;
  /** For an address or an id. */
  machine?: boolean;
}

/** The place of a value that is being read. It is as wide, breaks and wraps as the value will, so nothing moves when that
 *  arrives. */
export const Holding = ({ like, name, machine }: HoldingProps) => (
  <span className="holding" data-machine={machine || undefined}>
    <span aria-hidden="true">{like}</span>
    <span className="sr-only">{name}</span>
  </span>
);
