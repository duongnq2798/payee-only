// The marks of the states (design/v3/DIRECTION.md section 5). Each is one shape in one colour with its tick or bar cut out,
// so it stands on every ground.
import type { ReactNode } from 'react';

/** `now` turns, and only as long as this page waits for an answer. `partway` is half full: something has begun and waits for a
 *  person, as money that has arrived waits to be settled. A ring that stands still would look like one that hangs. */
export type MarkState = 'waiting' | 'now' | 'partway' | 'done' | 'refused' | 'unknown';

const SHAPES: Record<MarkState, ReactNode> = {
  waiting: <circle cx="9" cy="9" r="8.25" fill="none" stroke="currentColor" strokeWidth="1.5" />,
  now: (
    <>
      <circle cx="9" cy="9" r="8.25" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.3" />
      <path d="M9 1a8 8 0 0 1 8 8" fill="none" stroke="currentColor" strokeWidth="2" className="mark-quarter" />
    </>
  ),
  partway: (
    <>
      <circle cx="9" cy="9" r="8.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path fill="currentColor" d="M9 3a6 6 0 0 1 0 12z" />
    </>
  ),
  done: <path fill="currentColor" fillRule="evenodd" d="M9 0a9 9 0 1 1 0 18A9 9 0 0 1 9 0zM5.6 8.7 4.4 9.9l3.53 3.54 5.7-6.37-1.26-1.14-4.5 5.03z" />,
  refused: <path fill="currentColor" fillRule="evenodd" d="M1 0h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H1a1 1 0 0 1-1-1V1a1 1 0 0 1 1-1zm3 8v2h10V8z" />,
  unknown: (
    <g fill="none" stroke="currentColor" strokeWidth="1.5">
      <circle cx="9" cy="9" r="8.25" strokeDasharray="3.2 1.984" strokeDashoffset="1.6" />
      <path d="M6.6 7.1a2.45 2.45 0 0 1 4.85.55c0 1.65-2.45 1.9-2.45 3.5M9 12.4v1.6" />
    </g>
  ),
};

/** Only the drawing: for a part of the kit that writes the word elsewhere in its row. `name` says it where it is not written.
 *  `gold` is for the disc with a tick that says something of this payment; in Steps and Checks it is gold by itself. */
export const Drawing = ({ state, name, gold }: { state: MarkState; name?: string; gold?: boolean }) => (
  <svg className="mark" data-state={state} data-gold={gold || undefined} viewBox="0 0 18 18" width="18" height="18" {...(name === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': name })}>
    {SHAPES[state]}
  </svg>
);

/** A mark with its word. */
export const Mark = ({ state, gold, children }: { state: MarkState; gold?: boolean; children: ReactNode }) => (
  <span className="mark-word">
    <Drawing state={state} {...(gold && { gold })} />
    <span>{children}</span>
  </span>
);
