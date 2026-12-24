import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useAnnounce } from '../ground/announce.tsx';
import { Labels, type ButtonKind } from './button.tsx';
import { Mark } from './mark.tsx';

/** As long as a person needs to see it. */
const SHOWN_MS = 2_000;

interface CopyProps {
  text: string;
  /** Puts it on the clipboard. False: the browser refused. */
  copy: (text: string) => Promise<boolean>;
  children: ReactNode;
  kind?: ButtonKind;
  wide?: boolean;
  copied?: string;
  byHand?: string;
}

/** Copies a text and says so in its own place. When the browser refuses, the text stands under it, selected. */
export function Copy({ text, copy, children, kind = 'outline', wide, copied = 'Copied', byHand = 'This browser did not copy it. Copy the text here.' }: CopyProps) {
  const [state, setState] = useState<'idle' | 'copied' | 'refused'>('idle');
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  useAnnounce(state === 'copied' ? copied : null);
  useEffect(() => {
    // Once: a page that counts seconds renders all the time, and must not take the focus back each time.
    if (state === 'refused') field.current?.focus();
    if (state !== 'copied') return;
    const timer = setTimeout(() => setState('idle'), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [state]);

  return (
    <>
      <button type="button" className="button" data-kind={kind} data-wide={wide || undefined} onClick={async () => setState((await copy(text)) ? 'copied' : 'refused')}>
        <Labels first={children} second={<Mark state="done">{copied}</Mark>} showSecond={state === 'copied'} />
      </button>
      {state === 'refused' && (
        <div className="reason">
          <label htmlFor={id}>{byHand}</label>
          <textarea id={id} className="by-hand" readOnly rows={3} value={text} ref={field} onFocus={(e) => e.currentTarget.select()} />
        </div>
      )}
    </>
  );
}
