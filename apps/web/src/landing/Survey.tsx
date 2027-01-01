// What the route did for others: one point for each payment that was counted.
import { REPOSITORY } from '../ground/links.ts';
import { Link } from '../kit/index.ts';
import { SURVEY } from './facts.ts';

/** One point for each payment that was counted: those that were taken as a full field, and the one that was not, open, after the
 *  last of them. They stand there twice: pale, and counted. */
function Points({ row, after: [x, y], className }: { row: number; after: readonly [x: number, y: number]; className: string }) {
  const taken = Array.from({ length: SURVEY.credited }, (_, i) => `M${(i % row) + 0.5} ${Math.floor(i / row) + 0.5}h0`).join('');
  return (
    <svg className={`points ${className}`} viewBox={`0 0 ${x + 1} ${y + 1}`} aria-hidden="true">
      <defs>
        <g id={className}>
          <path d={taken} strokeWidth="0.42" strokeLinecap="round" />
          <circle cx={x + 0.5} cy={y + 0.5} r="0.38" strokeWidth="0.16" />
        </g>
      </defs>
      <use href={`#${className}`} />
      <use href={`#${className}`} />
    </svg>
  );
}

export const Survey = () => (
  <section aria-labelledby="survey" className="scene px-frame">
    <div className="survey">
      <h2 id="survey">
        <span className="survey-figure">
          {SURVEY.credited} of {SURVEY.of}
        </span>{' '}
        <span className="text-section">payments were taken in full</span>
      </h2>
      {/* 472 is 8 rows of 59, and 473 is 11 of 43. */}
      <Points row={59} after={[59, 7]} className="points-wide" />
      <Points row={43} after={[42, 10]} className="points-narrow" />
    </div>
    <div className="survey-text">
      <p>
        One point is one payment from shielded ZEC by somebody else that reached the bridge of this route within {SURVEY.hours} hours, on 22 and 23 December 2026. The open one was refused: it was below the minimum. What the route paid out for them is not part of this{'\u00a0'}count.
      </p>
      <div>
        <p className="text-ink-2">The numbers come from the public records of the chains. We counted twice, from different sources.</p>
        {REPOSITORY !== null && (
          <p className="mt-2">
            <Link away href={`${REPOSITORY}/tree/main/${SURVEY.method}`}>How we counted</Link>
          </p>
        )}
      </div>
    </div>
  </section>
);
