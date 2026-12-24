import type { ReactNode } from 'react';
import { Drawing, type MarkState } from './mark.tsx';

export interface CheckSource {
  text: string;
  /** Where a person can look at the same record. */
  href?: string;
  /** How long its answer took: "0.8 s". */
  took?: string;
}

export interface Check {
  mark: MarkState;
  /** "Pass", "Failed", "Could not check", "Waiting" */
  word: string;
  what: string;
  /** Both have their place from the start, a line for each. What takes more is a Holding while it is being read. */
  expected?: ReactNode;
  found?: ReactNode;
  sources: readonly CheckSource[];
}

interface ChecksProps {
  name: string;
  heads: { word: string; what: string; seen: string; expected: string; found: string; source: string };
  checks: readonly Check[];
}

/** The checks of a receipt, as rows of the sheet: they stand in it directly, not in a Row. A table where there is room,
 *  and where there is not, what is checked and under it what came out. The roles are written out, because a table that is
 *  laid out in another way loses them in some browsers. */
export const Checks = ({ name, heads, checks }: ChecksProps) => (
  <div className="checks-place">
    <div role="table" aria-label={name} className="checks">
      <div role="row" className="checks-head">
        <span role="columnheader" className="check-what">
          {heads.what}
        </span>
        <span role="columnheader" className="check-word">
          {heads.word}
        </span>
        <span role="columnheader" className="sr-only">
          {heads.seen}
        </span>
        <span role="columnheader" className="check-sources">
          {heads.source}
        </span>
      </div>
      {checks.map((c) => (
        <div role="row" key={c.what} className="check" data-mark={c.mark}>
          <span role="cell" className="check-what">
            {c.what}
          </span>{' '}
          <span role="cell" className="check-word">
            <Drawing state={c.mark} />
            <span>{c.word}</span>
          </span>{' '}
          <span role="cell" className="check-seen">
            {c.expected && (
              <span className="check-expected">
                {heads.expected} {c.expected}
              </span>
            )}{' '}
            {c.found && (
              <span>
                {heads.found} {c.found}
              </span>
            )}
          </span>{' '}
          <span role="cell" className="check-sources">
            {c.sources.map((s) => (
              <span key={s.text}>
                {s.href ? (
                  <a href={s.href} target="_blank" rel="noreferrer">
                    {s.text}
                  </a>
                ) : (
                  s.text
                )}
                {s.took && (
                  <>
                    {' '}
                    <small>{s.took}</small>
                  </>
                )}
              </span>
            ))}
          </span>
        </div>
      ))}
    </div>
  </div>
);
