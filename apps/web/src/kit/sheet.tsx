import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Amount } from './amount.tsx';
import { Facts, type Fact } from './facts.tsx';
import { Machine } from './machine.tsx';
import { Crossing, type Crossed } from './strokes.tsx';

interface SheetProps {
  title: string;
  /** A mark with its word, or one word such as "Example", which gets a plane of its own. */
  state?: ReactNode;
  /** The level of the title among the headings of the page. */
  level?: 1 | 2 | 3;
  /** The band under the sheet: what everyone can see. */
  band?: ReactNode;
  children: ReactNode;
}

/** The sheet is what you hold. The plane it lies on is the outside: what everyone can see stands there. */
export function Sheet({ title, state, level = 2, band, children }: SheetProps) {
  const id = useId();
  const Heading = `h${level}` as const;
  return (
    <article aria-labelledby={id} className="sheet-place">
      <div className="sheet-ground">
        <div className="sheet">
          <header className="sheet-head">
            <Heading id={id}>{title}</Heading>
            {state && <div className={typeof state === 'string' ? 'chip' : undefined}>{state}</div>}
          </header>
          {children}
        </div>
        {band}
      </div>
    </article>
  );
}

/** Rows on the page itself, without a sheet around them: the terms of a request beside the sheet that asks for something. */
export const Plain = ({ children }: { children: ReactNode }) => <div className="plain">{children}</div>;

/** One row of a sheet, parted from the next by a hairline. With a name at its left where there is room. */
export const Row = ({ name, children }: { name?: string; children: ReactNode }) => (
  <div className="row" data-named={name !== undefined || undefined}>
    {name !== undefined && <p className="row-name">{name}</p>}
    {name === undefined ? children : <div>{children}</div>}
  </div>
);

/** The row the strokes run across: what is asked for. The text keeps clear of them, crossed or not. */
export const Face = ({ crossed, children }: { crossed: Crossed; children: ReactNode }) => (
  <div className="row face">
    {children}
    <Crossing crossed={crossed} />
  </div>
);

/** Fields one under the other. Their boxes reach into the margin of the sheet, so that the text in them starts where
 *  every other text of the sheet starts, and stays there when the boxes go. */
export const Fields = ({ children }: { children: ReactNode }) => <div className="fields">{children}</div>;

interface TermsProps {
  /** Text of a link, empty when the payee wrote none, or a Holding while it is being read. */
  reference: ReactNode;
  /** The number, or a Holding. */
  amount: ReactNode;
  unit: string;
  on: string;
  /** Payee and expiry, each with its name. */
  facts: readonly Fact[];
  crossed: Crossed;
  /** As on Amount. */
  paid?: boolean | undefined;
}

/** The terms of a request, the same block in every view: request, payment, receipt. The reference is the one text on it that
 *  a stranger wrote, and it can sound like the app: so it says whose it is. */
export const Terms = ({ reference, amount, unit, on, facts, crossed, paid }: TermsProps) => (
  <Face crossed={crossed}>
    <p className="text-mark font-medium text-ink-2">Reference, written by the payee</p>
    <p className="terms-reference">
      {reference === '' ? <span className="text-ink-2">No reference</span> : typeof reference === 'string' ? <Machine>{reference}</Machine> : reference}
    </p>
    <p className="terms-amount">
      <Amount size="large" value={amount} unit={unit} on={on} paid={paid} />
    </p>
    <Facts as="line" facts={facts} />
  </Face>
);

/** A press can take away what was pressed, and the focus would fall to the top of the page. It goes to `next` instead. */
function useKeptFocus(next: () => HTMLElement | null | undefined): { onFocus: () => void; onBlur: () => void } {
  const inside = useRef(false);
  useLayoutEffect(() => {
    const has = document.activeElement;
    if (inside.current && (!has || has === document.body || has.closest('[inert]'))) next()?.focus({ preventScroll: true });
  });
  // What is taken off the page leaves without a word: only a focus that goes elsewhere is a blur.
  return { onFocus: () => void (inside.current = true), onBlur: () => void (inside.current = false) };
}

interface BodyProps {
  view: string;
  /** The highest view of the page. It stands unseen behind the others and gives the body its height, so that the main action
   *  stays where it is in every state. Not for a page that never comes to that view. */
  room?: ReactNode;
  /** What stands in this view has to be done now: the focus goes to it when it comes, or to the heading in it that takes it. */
  takesFocus?: boolean;
  children: ReactNode;
}

const still = (): boolean => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The part of a sheet that changes: form, quote, steps, checks. When `view` changes, the old body fades out and the new one
 * in, in one place. It is at least as high as five steps, so the rows under it stay where they are.
 */
export function Body({ view, room, takesFocus, children }: BodyProps) {
  const [shown, setShown] = useState<{ view: string; leaving: { view: string; children: ReactNode } | null; changed: boolean }>({ view, leaving: null, changed: false });
  const last = useRef({ view, children });
  useLayoutEffect(() => {
    last.current = { view, children };
  });
  if (view !== shown.view) setShown({ view, leaving: still() ? null : last.current, changed: true });
  const { leaving, changed } = shown;
  const place = useRef<HTMLDivElement>(null);
  const kept = useKeptFocus(() => place.current);
  useLayoutEffect(() => {
    if (takesFocus && changed) (place.current?.querySelector<HTMLElement>('[data-takes-focus]') ?? place.current)?.focus();
  }, [view]);
  return (
    <div className="row body" {...kept}>
      {room && (
        <div className="body-view" data-room inert>
          {room}
        </div>
      )}
      {leaving && leaving.view !== view && (
        <div key={leaving.view} className="body-view" data-leaving inert onAnimationEnd={(e) => e.target === e.currentTarget && setShown({ ...shown, leaving: null })}>
          {leaving.children}
        </div>
      )}
      <div key={view} ref={place} tabIndex={-1} className="body-view" data-entering={changed || undefined}>
        {children}
      </div>
    </div>
  );
}

/** The place of the main action: one button, or where nothing can be pressed a sentence that says why. Under it one line that
 *  may be empty. A reason why the button is off stands in that line instead of the note. */
export function Action({ children, note }: { children: ReactNode; note?: ReactNode }) {
  const place = useRef<HTMLDivElement>(null);
  const kept = useKeptFocus(() => place.current?.querySelector<HTMLElement>('button, a, .action-text'));
  return (
    <div ref={place} className="row action" {...kept}>
      {typeof children === 'string' ? (
        <p tabIndex={-1} className="action-text">
          {children}
        </p>
      ) : (
        children
      )}
      <p className="action-note">{note}</p>
    </div>
  );
}
