import { useLayoutEffect, useRef } from 'react';
import { groups } from '../ground/format.ts';

/** With `--time-draw` for one character, the last of them stands after half a second. */
const TURN = { duration: 240, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)', fill: 'backwards' } as const;
const AFTER = 6;
/** 0x stays. */
const FIRST = 2;

/** An address that turns over, character by character, when it becomes another one. All of them turn after the 0x, also the few
 *  that happen to be the same: alone in the empty line they would look like a fault. A reader hears the whole one at once. */
export function Turning({ address }: { address: string }) {
  const place = useRef<HTMLSpanElement>(null);
  const before = useRef(address);
  useLayoutEffect(() => {
    const old = before.current;
    before.current = address;
    if (old === address || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    place.current?.querySelectorAll('i').forEach((cell, i) => {
      if (i >= FIRST) cell.animate([{ transform: 'translateY(-0.5em)', opacity: 0 }, {}], { ...TURN, delay: i * AFTER });
    });
  }, [address]);
  return (
    <>
      <span className="sr-only select-none">{address}</span>
      <span ref={place} aria-hidden="true">
        {groups(address).map((piece, i) => (
          <span key={i} className="cent-piece">
            {[...piece].map((c, k) => (
              <i key={k}>{c}</i>
            ))}
          </span>
        ))}
      </span>
    </>
  );
}
