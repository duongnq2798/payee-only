import { useEffect, useRef } from 'react';

/** What stays free under it, in pixels. */
const ROOM = 24;

/**
 * For a sticky block that can be higher than the window: beside a long list its end would only be seen at the end of the
 * page. Its `top` moves with the page between its two ends, so both are a short scroll away.
 */
export function useInView() {
  const block = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const e = block.current;
    const rest = e ? parseFloat(getComputedStyle(e).top) : NaN;
    // On a phone it is not sticky.
    if (!e || Number.isNaN(rest)) return;
    let [top, y] = [rest, window.scrollY];
    const follow = (): void => {
      const lowest = Math.min(rest, window.innerHeight - e.offsetHeight - ROOM);
      top = Math.max(lowest, Math.min(rest, top - (window.scrollY - y)));
      y = window.scrollY;
      e.style.top = `${top}px`;
    };
    window.addEventListener('scroll', follow, { passive: true });
    return () => window.removeEventListener('scroll', follow);
  }, []);
  return block;
}
