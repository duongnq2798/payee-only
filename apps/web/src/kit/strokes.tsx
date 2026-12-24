// Two strokes across a cheque: it can be paid only to the payee. They are the logo, and they stand on a request whose
// terms are fixed. Nowhere else.
import type { ReactNode } from 'react';

/** The strokes of the logo. The name of the product stands next to them. */
export const Strokes = () => (
  <svg className="strokes" viewBox="0 0 17 16" width="17" height="16" aria-hidden="true">
    <path d="M1 15.5l6-15M10 15.5l6-15" fill="none" stroke="currentColor" strokeWidth="2.25" />
  </svg>
);

/** `drawing` plays the crossing once and ends as `drawn`. */
export type Crossed = 'no' | 'drawing' | 'drawn';

/** Zero is the lower right corner. The strokes stand there at the same place however high the face is, so they never run
 *  into its last line, and its edges cut them. */
const Layer = ({ children }: { children: ReactNode }) => (
  <svg width="100%" height="100%">
    <svg x="100%" y="100%" overflow="visible">
      {children}
    </svg>
  </svg>
);

/** At the angle of the logo: 15 up for 6 to the right. In rem, so that the words fit between them at every text size. */
const Stroke = ({ x }: { x: number }) => <line x1={`${x - 1}rem`} y1="2.5rem" x2={`${x + 25}rem`} y2="-62.5rem" />;

/** The strokes over the face of a request, from its lower edge to its upper one. */
export function Crossing({ crossed }: { crossed: Crossed }) {
  if (crossed === 'no') return null;
  return (
    <div className="crossing" data-drawing={crossed === 'drawing' || undefined} role="img" aria-label="Crossed with two strokes and the words payee only: the terms are fixed">
      <Layer>
        <Stroke x={-7} />
      </Layer>
      <Layer>
        <Stroke x={-5} />
      </Layer>
      <Layer>
        <svg x="-6rem" overflow="visible">
          <g className="crossing-words">
            <text transform="rotate(-68.2)" textAnchor="middle" dy="0.33em">
              payee only
            </text>
          </g>
        </svg>
      </Layer>
    </div>
  );
}
