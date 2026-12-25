import { Drawing } from '../kit/mark.tsx';
import { REFUSED } from './first.ts';

/** A function: a value of the module would stay in the bundle of the browser (Kept.tsx). */
const others = (): ReadonlyArray<{ title: string; text: string }> => [
  { title: 'ZEC lost value between looking and paying', text: REFUSED.price },
  { title: 'Somebody presses Pay a second time', text: REFUSED.asked },
  { title: 'The link hides a character in the reference', text: REFUSED.hidden },
];

/** Three refusals that nobody can try here. The sentences are those of the sessions (first.ts), so they are the ones that a person meets. */
export const Others = () => (
  <ul>
    {others().map(({ title, text }) => (
      <li key={title}>
        <h3 className="font-medium">{title}</h3>
        <p className="mt-1 flex gap-2 text-small text-ink-2">
          <span className="text-ink">
            <Drawing state="refused" name="Refused" />
          </span>
          <span>{text}</span>
        </p>
      </li>
    ))}
  </ul>
);
