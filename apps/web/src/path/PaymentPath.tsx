// The way of one payment as a picture: the shielded pool, the gates, the block on BNB Chain. What it shows is the state it
// is given, and nothing else.
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { shortHex } from '../ground/format.ts';
import '../styles/path.css';
import type { LabelId } from './labels.ts';
import { CHECK_GATES, GATE_NAMES, GATE_WORDS, STEP_GATES, sceneOf, sentenceOf, worldOf, type GateId, type PathState, type View } from './model.ts';
import { pictureIn, type Picture } from './picture.ts';

export interface PaymentPathProps extends PathState {
  /** `hero`: as wide as the page. `strip`: low and wide, for a payment on its way. `card`: beside the terms, in a receipt. */
  view: 'hero' | 'strip' | 'card';
  /** The light runs the way once, when the picture is first seen. Else the first state stands at once. */
  run?: boolean;
  /** Another word under the name of a gate, at most about 24 letters. */
  words?: Partial<Record<GateId, string>>;
  className?: string;
  /** Something that moves along with the picture, from its beginning. It lets go when the picture ends. Always the same function. */
  along?: Along;
}
type Along = (host: HTMLElement, picture: Picture) => void;

function Label({ id, name, word, state }: { id: LabelId; name: string; word?: string | undefined; state?: string | undefined }) {
  return (
    <li className="path-label" data-label={id} data-state={state}>
      <i className="path-lead" aria-hidden="true" />
      <span className="path-name">{name}</span>
      {word !== undefined && <span className="path-word">{word}</span>}
    </li>
  );
}

function Labels({ words, ...state }: PathState & { words?: PaymentPathProps['words'] }) {
  // The world does not matter for the words.
  const { gates, other, home } = sceneOf(state, worldOf('tall'));
  const six = gates.length === CHECK_GATES.length;
  const passed = gates.every((g) => g.state === 'pass');
  return (
    <ul className="path-labels">
      <Label id="zcash" name="Zcash, shielded pool" />
      <Label id="bnb" name="BNB Chain" />
      {gates.map((g) => (
        <Label key={g.id} id={g.id} name={GATE_NAMES[g.id]} state={g.state} word={words?.[g.id] ?? (six ? GATE_WORDS[g.state] : g.state === 'pass' ? 'Done' : 'Waiting')} />
      ))}
      {six && <Label id="all" name="Six checks" state={passed ? 'pass' : 'waiting'} word={passed ? 'Pass' : 'Waiting'} />}
      {state.paidTo && <Label id="home" name="Address of the request" word={shortHex(state.paidTo)} />}
      {other && state.address && <Label id="other" name={home ? 'Changed terms give' : 'This request'} word={shortHex(state.address)} />}
    </ul>
  );
}

/** The place, and the picture in it. The pool alone has no state and only the canvas that never changes. */
function Place({ view, className = '', state, words, run = false, along, children }: { view: View; along?: Along | undefined; className?: string | undefined; state?: PathState; words?: PaymentPathProps['words']; run?: boolean | undefined; children?: ReactNode }) {
  const place = useRef<HTMLDivElement>(null);
  const picture = useRef<Picture>(null);
  useLayoutEffect(() => {
    const host = place.current as HTMLDivElement;
    const one = (picture.current = pictureIn(host, view));
    along?.(host, one);
    return () => one.end();
  }, [view]);
  // After the one above: the first state comes when the picture is there. What it depends on is one text: a caller may make
  // its objects anew on every render.
  useLayoutEffect(() => {
    if (state) picture.current?.show(state, run);
  }, [JSON.stringify([view, state, words])]);
  return (
    <div ref={place} className={`path path-${view} ${className}`}>
      <span className="path-still" />
      <canvas aria-hidden="true" />
      {state && <canvas aria-hidden="true" />}
      {children}
    </div>
  );
}

export function PaymentPath({ view, run, words, className, along, checks, reach, ended, address, paidTo }: PaymentPathProps) {
  const state: PathState = { checks, reach, ended, address, paidTo };
  return (
    <Place view={view} className={className} state={state} words={words} run={run} along={along}>
      <p className="sr-only">{sentenceOf(state)}</p>
      <Labels {...state} words={words} />
    </Place>
  );
}

/** The pool alone, for what stays shielded. The page says in words what is in it. */
export const PoolPicture = ({ className }: { className?: string }) => <Place view="pool" className={className} />;

/** For a table that follows the picture: the checks, or the steps, in the order of the gates. */
export { CHECK_GATES, GATE_NAMES, STEP_GATES };
