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
  /** What takes more than a line is a Holding while it is being read. */
  expected?: ReactNode;
  found?: ReactNode;
  /** What this browser computed by itself, one sentence after the other. */
  computed?: readonly string[];
  sources: readonly CheckSource[];
}

interface ChecksProps {
  name: string;
  /** What stands before the values of a row that is unfolded. */
  heads: { expected: string; found: string; computed?: string; source: string };
  checks: readonly Check[];
}

const Sources = ({ sources, links }: { sources: readonly CheckSource[]; links: boolean }) =>
  sources.map((s) => (
    <span key={s.text}>
      {links && s.href ? (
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
  ));

/** What is checked, who was asked, and what came out. All of it can be seen without a press. */
const Line = ({ check: { mark, word, what, sources }, more }: { check: Check; more: boolean }) => (
  <>
    <Drawing state={mark} />
    <span className="check-what">{what}</span>{' '}
    <span className="check-asked">
      <Sources sources={sources} links={false} />
    </span>{' '}
    <span className="check-word">{word}</span>
    <svg className="check-more" viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">
      {more && <path d="M4.5 6.75 9 11.25l4.5-4.5" fill="none" stroke="currentColor" strokeWidth="1.5" />}
    </svg>
  </>
);

/** The checks of a receipt, as rows of the sheet: they stand in it directly, not in a Row. A press unfolds what was expected,
 *  what was found, and the way to the same record. A check that did not pass is unfolded from the start, and on paper all are. */
export const Checks = ({ name, heads, checks }: ChecksProps) => (
  <div className="checks-place">
    <ul aria-label={name} role="list" className="checks">
      {checks.map((c) => {
        const linked = c.sources.some((s) => s.href);
        return (
          <li key={c.what} className="check" data-mark={c.mark}>
            {c.expected || c.found || linked ? (
              <details open={c.mark === 'refused' || c.mark === 'unknown'}>
                <summary>
                  <Line check={c} more />
                </summary>
                <dl className="check-seen">
                  {c.expected && (
                    <div>
                      <dt>{heads.expected}</dt> <dd>{c.expected}</dd>
                    </div>
                  )}{' '}
                  {c.found && (
                    <div>
                      <dt>{heads.found}</dt> <dd>{c.found}</dd>
                    </div>
                  )}{' '}
                  {heads.computed && c.computed && c.computed.length > 0 && (
                    <>
                      <div className="check-computed">
                        <dt>{heads.computed}</dt>{' '}
                        <dd>
                          {c.computed.map((text) => (
                            <p key={text}>{text}</p>
                          ))}
                        </dd>
                      </div>{' '}
                    </>
                  )}
                  {linked && (
                    <div className="check-sources">
                      <dt>{heads.source}</dt>{' '}
                      <dd>
                        <Sources sources={c.sources} links />
                      </dd>
                    </div>
                  )}
                </dl>
              </details>
            ) : (
              <div className="check-line">
                <Line check={c} more={false} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  </div>
);
