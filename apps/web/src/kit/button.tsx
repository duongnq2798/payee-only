import { useId, type ReactNode } from 'react';
import { useAnnounce } from '../ground/announce.tsx';
import { Mark } from './mark.tsx';

/** `gold` is the one press that moves this payment on: one on a screen, and it is the main action. `ink`, ivory on the plane of a
 *  field, is a main action that only tries again or leads back. Every other button is an outline, or plain. */
export type ButtonKind = 'gold' | 'ink' | 'outline' | 'text';

interface Look {
  kind?: ButtonKind;
  /** As wide as its place: the main action of a sheet. */
  wide?: boolean;
  children: ReactNode;
}

interface LinkProps extends Look {
  href: string;
  /** Another site: it opens beside this page. */
  away?: boolean;
}

interface PressProps extends Look {
  href?: never;
  onPress?: () => void;
  submit?: boolean;
  /** What is under way, once it is. Give `busyWord` from the start: the button is as wide as the longer of the two. */
  busy?: boolean;
  busyWord?: string;
  /** Why it cannot be pressed. It can still be reached by keyboard, and then says so. */
  off?: string | null;
  /** The id of what says that already, where it stands on the page. */
  offBy?: string | undefined;
  /** Another press has only just stood here, and what this one means has to be read first. */
  early?: boolean;
}

/** Two labels in one place, one of them shown. The place is as wide as the longer one, so a change moves nothing. */
export const Labels = ({ first, second, showSecond }: { first: ReactNode; second: ReactNode; showSecond: boolean }) => (
  <span className="labels">
    <span aria-hidden={showSecond || undefined}>{first}</span>
    <span aria-hidden={!showSecond || undefined}>{second}</span>
  </span>
);

export function Button(props: LinkProps | PressProps) {
  const { kind = 'ink', wide, children } = props;
  const reason = useId();
  const busy = props.href === undefined && props.busy === true;
  useAnnounce(busy ? (props.busyWord ?? null) : null);
  const look = { className: 'button', 'data-kind': kind, 'data-wide': wide || undefined };

  if (props.href !== undefined) {
    return (
      <a {...look} href={props.href} {...(props.away ? { target: '_blank', rel: 'noreferrer' } : {})}>
        {children}
      </a>
    );
  }
  const { onPress, submit, busyWord, off, offBy, early } = props;
  const still = busy || Boolean(off) || offBy !== undefined || early === true;
  return (
    <>
      <button
        {...look}
        type={submit ? 'submit' : 'button'}
        aria-disabled={still || undefined}
        aria-busy={busy || undefined}
        aria-describedby={off ? reason : offBy}
        // Not `disabled`: that would take the focus away, and with it the way to the reason.
        // A press counts once. The second of a double click and a key that is held could answer a question that has only
        // just come in the place of this button.
        onClick={(e) => (still || e.detail > 1 ? e.preventDefault() : onPress?.())}
        onKeyDown={(e) => e.key === 'Enter' && e.repeat && e.preventDefault()}
      >
        {busyWord === undefined ? children : <Labels first={children} second={<Mark state="now">{busyWord}</Mark>} showSecond={busy} />}
      </button>
      {off && (
        <p id={reason} className="reason">
          {off}
        </p>
      )}
    </>
  );
}
