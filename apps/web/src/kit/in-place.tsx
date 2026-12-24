import type { ReactNode } from 'react';

/** What changes, in a place that is as high and as wide as `room` from the start: nothing around it moves. */
export const InPlace = ({ room, children }: { room: ReactNode; children: ReactNode }) => (
  <div className="in-place">
    <div aria-hidden="true">{room}</div>
    <div>{children}</div>
  </div>
);
