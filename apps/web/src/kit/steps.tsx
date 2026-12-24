import { Drawing, type MarkState } from './mark.tsx';

export interface Step {
  mark: MarkState;
  text: string;
  /** The word of the mark: "Done", "Waiting", "Failed". It stands in the place of the time, until there is one. The text of the
   *  current step says it already, "Waiting for the route": there the word is only heard. */
  word: string;
  time?: string;
  /** Under the step: what happened and what to do. */
  note?: string;
}

/** The way of a payment. A step is done when its data has arrived, never by a clock. */
export const Steps = ({ name, steps }: { name: string; steps: readonly Step[] }) => (
  <ol aria-label={name} className="steps">
    {steps.map((s) => {
      const current = s.mark === 'now' || s.mark === 'partway';
      // A time says as much as "Done". Where something is wrong both stand there.
      const silent = current || (s.mark === 'done' && s.time !== undefined);
      return (
        <li key={s.text} data-mark={s.mark} aria-current={current ? 'step' : undefined}>
          <Drawing state={s.mark} {...(silent ? { name: s.word } : {})} />
          <span className="step-text">{s.text}</span>
          {(!silent || s.time) && (
            <span className="step-at">
              {!silent && <span>{s.word}</span>}
              {s.time && <span className="font-mono">{s.time}</span>}
            </span>
          )}
          {s.note && <span className="step-note">{s.note}</span>}
        </li>
      );
    })}
  </ol>
);
