import { play, type Play } from '../../src/landing/play.ts';
import type { Played } from '../../src/landing/run.ts';
import { TYPED } from '../../src/landing/run.ts';

/** The example of the page without a browser: what its world asks of a window is here. */
export function played(show: (now: Played) => void = () => {}): Play {
  const nothing = (): void => {};
  Object.assign(globalThis, {
    window: Object.assign(new EventTarget(), { setTimeout, clearTimeout, setInterval, clearInterval, location: { origin: 'http://localhost', hash: '', href: 'http://localhost/' }, document: Object.assign(new EventTarget(), { visibilityState: 'visible' }), focus: nothing }),
  });
  return play(TYPED, show);
}
