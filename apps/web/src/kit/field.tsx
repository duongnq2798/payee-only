import { useId, type ChangeEvent, type KeyboardEvent, type ReactNode } from 'react';
import { moment } from '../ground/format.ts';
import { Pieces } from './address.tsx';
import { Unit, charsOf } from './amount.tsx';
import { Drawing } from './mark.tsx';

interface FieldProps {
  label: string;
  hint?: string;
  /** What is wrong, and what to do. Stands under the field and is read with it. */
  problem?: string | null;
  /** A text or an address is in the machine voice, because it will come out of a link. A moment is `2027-01-05T12:00`, in UTC. */
  kind: 'text' | 'amount' | 'address' | 'moment';
  value: string;
  onChange: (value: string) => void;
  /** The person has left the field: the time to say what is wrong. */
  onLeave?: () => void;
  /** The currency of an amount, and its network. */
  unit?: string;
  on?: string;
  placeholder?: string;
  /** What can come into the field by itself, as an example or the wallet of the last request. Its lines have their place before, so
   *  that nothing under the field moves. */
  room?: string | undefined;
  /** The terms are fixed: the same text, in the same size and place, without the box. */
  fixed?: boolean;
}

/** Neither the browser nor a keyboard may change what goes into a link, and no spelling service may read it. */
const AS_TYPED = { autoComplete: 'off', autoCorrect: 'off', autoCapitalize: 'none', spellCheck: false } as const;

/** Text and addresses wrap, so that the whole of them is seen. A line break is none of their characters. */
const oneLine = { text: (v: string): string => v.replace(/\s*[\r\n]+\s*/g, ' '), address: (v: string): string => v.replace(/\s+/g, '') };
const submit = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
  e.preventDefault();
  e.currentTarget.form?.requestSubmit();
};

/** The keypad of a phone has one key for decimals, and in half of the world that key is a comma: there it is typed as the
 *  point it means. On a keyboard, and in a pasted text, a comma stays and is refused: it can part the thousands. */
function digits(e: ChangeEvent<HTMLInputElement>): string {
  const input = e.currentTarget;
  if ((e.nativeEvent as InputEvent).data === ',' && matchMedia('(pointer: coarse)').matches && /^\d*,\d*$/.test(input.value)) {
    const at = input.value.indexOf(',');
    input.setRangeText('.', at, at + 1, 'end');
  }
  return input.value;
}

let pressed = false;
if (typeof document !== 'undefined') {
  // No `mouseup` comes after a menu or a drag. A key says as well that the press is over.
  for (const [event, is] of [['mousedown', true], ['mouseup', false], ['keydown', false]] as const) document.addEventListener(event, () => void (pressed = is), true);
}
/** A press on a button takes the focus from a field first. What the page then changes could move the button away from under
 *  the pointer, and the press would be lost: so it waits until the press has done what it does. */
const afterPress = (then: () => void): void => {
  if (pressed) document.addEventListener('mouseup', () => setTimeout(then), { once: true, capture: true });
  else then();
};

/** What stands in the field at rest, where a person reads it better than what was typed. Not as long as a moment is typed in
 *  part: then only the browser can show what is there. */
function atRest(kind: FieldProps['kind'], value: string): ReactNode {
  if (kind === 'address' && value) return <Pieces address={value} />;
  const at = kind === 'moment' ? Date.parse(`${value}Z`) : NaN;
  return Number.isNaN(at) ? null : moment(at);
}

/**
 * A field is two layers in one place: the text as it will stand when the terms are fixed, and over it the input. The
 * text gives the place its size, so the input grows with it, and fixing the terms moves nothing.
 */
export function Field({ label, hint, problem, kind, value, onChange, onLeave, unit, on, placeholder = '', room, fixed }: FieldProps) {
  const id = useId();
  const described = [problem && 'problem', unit && 'unit', hint && 'hint'].filter(Boolean).map((part) => `${id}-${part}`);
  // The text of a link runs in its own direction, here as on the page of the payer.
  const dir = kind === 'text' ? 'auto' : undefined;
  const read = atRest(kind, value);
  const input = {
    ...AS_TYPED,
    id,
    dir,
    value,
    placeholder,
    className: 'field-input',
    onBlur: onLeave && (() => afterPress(onLeave)),
    'aria-invalid': problem ? true : undefined,
    'aria-describedby': described.join(' ') || undefined,
  } as const;
  return (
    <div className="field" data-kind={kind} data-fixed={fixed || undefined} data-wrong={(!fixed && problem) ? true : undefined} data-read={read !== null || undefined} data-chars={kind === 'amount' ? charsOf(value) : undefined}>
      <div className="field-box">
        <div className="field-names">
          {fixed ? <span>{label}</span> : <label htmlFor={id}>{label}</label>}
          {hint && (
            <span id={`${id}-hint`} className="field-hint" aria-hidden={fixed || undefined}>
              {hint}
            </span>
          )}
        </div>
        <div className="field-value">
          <span className="field-place">
            <span dir={dir} className="field-text" aria-hidden={!fixed || undefined}>
              {read ?? (value || placeholder)}
            </span>
            {room && (
              <span aria-hidden="true" className="invisible wrap-anywhere">
                {atRest(kind, room) ?? room}
              </span>
            )}
            {!fixed && (kind === 'text' || kind === 'address') && <textarea {...input} rows={1} enterKeyHint="done" onKeyDown={submit} onChange={(e) => onChange(oneLine[kind](e.target.value))} />}
            {!fixed && kind === 'amount' && <input {...input} type="text" inputMode="decimal" size={1} onChange={(e) => onChange(digits(e))} />}
            {!fixed && kind === 'moment' && <input {...input} type="datetime-local" onChange={(e) => onChange(e.target.value)} />}
          </span>
          {unit && <Unit id={`${id}-unit`} unit={unit} on={on} />}
        </div>
      </div>
      {!fixed && problem && (
        <p id={`${id}-problem`} className="field-problem">
          <Drawing state="refused" />
          <span>{problem}</span>
        </p>
      )}
    </div>
  );
}
