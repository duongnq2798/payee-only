import type { ReactNode } from 'react';
import { Drawing, type MarkState } from './mark.tsx';

interface NoticeProps {
  mark: MarkState;
  /** The word of the mark: "Refused", "Could not check". */
  word: string;
  /** What happened, then what to do: a sentence, or paragraphs. */
  children: ReactNode;
  /** At most one: a Button or a Copy. */
  action?: ReactNode;
  /** The word is what must not be missed: larger than the titles around it. */
  loud?: boolean;
}

/** What a session has to say, at the place where it matters. */
export const Notice = ({ mark, word, children, action, loud }: NoticeProps) => (
  <div className="notice" data-loud={loud || undefined}>
    <Drawing state={mark} />
    <div>
      <p className="notice-word">{word}</p>
      <div className="notice-text">{children}</div>
      {action && <div className="notice-action">{action}</div>}
    </div>
  </div>
);
