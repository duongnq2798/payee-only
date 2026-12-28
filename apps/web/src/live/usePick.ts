import { useState, type FocusEvent, type KeyboardEvent, type PointerEvent } from 'react';

/** Where a value stands in its plot: from 0 to 1, from the left and from below. */
export interface Place {
  x: number;
  y: number;
}
/** A finger or a pointer this far from a value still means it, in pixels. */
const REACH = 40;

/** The value of a plot that a person looks at: the nearest one to the pointer, or the next one with the arrow keys. */
export function usePick(places: readonly Place[], { along = false }: { along?: boolean } = {}) {
  const [picked, setPicked] = useState<number | null>(null);
  const at = picked !== null && picked < places.length ? picked : null;
  const last = places.length - 1;

  const point = (e: PointerEvent<HTMLElement>): void => {
    const { left, top, width, height } = e.currentTarget.getBoundingClientRect();
    const [px, py] = [e.clientX - left, e.clientY - top];
    let nearest: { i: number; far: number } | null = null;
    places.forEach(({ x, y }, i) => {
      const far = along ? Math.abs(x * width - px) : Math.hypot(x * width - px, (1 - y) * height - py);
      if (!nearest || far < nearest.far) nearest = { i, far };
    });
    const found = nearest as { i: number; far: number } | null;
    setPicked(found && (along || found.far <= REACH) ? found.i : null);
  };
  const key = (e: KeyboardEvent): void => {
    // Alt and an arrow is the way back in the browser.
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const from = at ?? last;
    const to = { ArrowLeft: from - 1, ArrowDown: from - 1, ArrowRight: from + 1, ArrowUp: from + 1, PageDown: from - 20, PageUp: from + 20, Home: 0, End: last }[e.key];
    if (e.key === 'Escape') return setPicked(null);
    if (to === undefined) return;
    e.preventDefault();
    setPicked(Math.max(0, Math.min(last, to)));
  };
  // A finger leaves as soon as it is lifted, and what it tapped stays. When it scrolls instead, the browser cancels it.
  const leave = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch') setPicked(null);
  };
  /** Only who comes with the keyboard starts at the last value: a press has its own. */
  const focus = (e: FocusEvent<HTMLElement>): void => {
    if (e.currentTarget.matches(':focus-visible')) setPicked((p) => p ?? last);
  };
  return {
    at,
    /** For the plot itself. The value is said as the text of a slider, which arrow keys move. */
    handlers: { onPointerMove: point, onPointerDown: point, onPointerLeave: leave, onPointerCancel: () => setPicked(null), onKeyDown: key, onFocus: focus, onBlur: () => setPicked(null) },
  };
}
