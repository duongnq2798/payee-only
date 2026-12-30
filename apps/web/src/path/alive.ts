// What makes the picture of the landing page a place where something goes on: beside the way the blocks of BNB Chain rise and
// sink, in a wave that goes with the payment, and the light in the stream runs on. It says nothing about a state, so no
// other page has it: there a picture moves only when the payment does. It can be stopped, and it does not run for whoever
// wants less motion, out of sight, or under a window.
import { drawBlocks, drawLight } from './draw.ts';
import { CELL, abs, hypot, max, min, round, sin, unit, type Block } from './model.ts';
import { penOn } from './pen.ts';
import { fill, type Picture } from './picture.ts';

/** Slow things need no more than thirty pictures in a second. A little less than 1000 / 30: a screen is not exact. */
const PAUSE = 30;
/** How long the light needs for the length of one run in the stream, in ms. */
const RUN = 1900;
/**
 * The stream has thousands of points. Where a whole picture takes longer than this, in ms, half of the time there is, the
 * stream stands and the blocks go on. The browser fills the areas after the script, so the end of that is what counts.
 */
const SLOW = 17;
/** Before this many ms the page is still busy with itself, and a measure would tell nothing. */
const WARM = 2500;
/** While the picture is stopped, a changed term still moves its block. After this long it has come to rest. */
const ANSWER = 900;

/** How calm it is at a block, 0 to 1: around the block of another address, that one is to be seen. `risen` says how far each has come up. */
export const calmAt = (b: Block, free: readonly Block[], risen: (other: Block) => number): number =>
  max(0, ...free.map((other) => unit(risen(other) * 3) * unit(2.4 - hypot(b.x - other.x, b.z - other.z) / CELL)));

/** How far the block stands over its own height, `ms` after the start. Never under it: the still blocks lie below. */
export function riseOf(b: Block, ms: number, calm = 0): number {
  const row = round(b.z / CELL + 0.5);
  // The way and the rows beside it carry the stream.
  if (abs(row) < 2) return 0;
  const t = ms / 1000;
  const wave = sin(t * 1.05 - b.x * 0.62 + b.z * 0.5) * 0.75 + sin(t * 0.63 + b.x * 0.35 + b.z * 1.3) * 0.25;
  // Those before the way hide nothing of it, and the skyline stays inside the picture.
  return (row > 0 ? 0.15 : 0.33 + row * 0.02) * (1 + wave) * unit(t / 1.6) * (1 - calm);
}

export interface Alive {
  /** Goes along with a picture until that one ends. */
  along(host: HTMLElement, picture: Picture): void;
  play(on: boolean): void;
}

export function aliveOf(): Alive {
  let plays = true;
  let go = (): void => {};
  return {
    along(host, picture) {
      const still = matchMedia('(prefers-reduced-motion: reduce)');
      // Between what never changes and what the light touches.
      const canvas = document.createElement('canvas');
      canvas.ariaHidden = 'true';
      const [ground, top] = host.querySelectorAll('canvas') as unknown as [HTMLCanvasElement, HTMLCanvasElement];
      ground.after(canvas);
      let seen = false;
      let frame = 0;
      let last = 0;
      let beat = 0;
      let answers = 0;
      let cost = 0;

      const paint = (to: HTMLCanvasElement, what: typeof drawLight): void => {
        const [camera, scene, light, ratio, inks] = picture.now();
        if (!camera || !scene || !light) return;
        const context = fill(to, camera, ratio);
        if (context) what(penOn(context, inks, ratio), camera, scene, light);
      };
      const blocks = (): void =>
        paint(canvas, (pen, camera, _, { risen }) => {
          const up = camera.world.free.filter(risen);
          if (!still.matches) drawBlocks(pen, camera, (b) => riseOf(b, beat, calmAt(b, up, risen)));
        });
      const tick = (at: number): void => {
        // The browser may tell of it later than it is true.
        if (still.matches) return go();
        frame = requestAnimationFrame(tick);
        if (at - last < PAUSE || document.querySelector('dialog[open]')) return;
        // After a time in the background it goes on from where it was.
        const step = min(at - last, 80);
        last = at;
        if (plays) beat += step;
        const began = performance.now();
        blocks();
        if (!plays) {
          if (at > answers) cancelAnimationFrame(frame);
          return;
        }
        const light = picture.now()[2];
        if (!light || cost > SLOW) return;
        light.flow += step / RUN;
        // While the light is on its way the picture draws it.
        if (light.pass(0)) return;
        paint(top, drawLight);
        // One picture that was held up by something else is no slow machine: about a second of them is.
        if (beat > WARM) setTimeout(() => (cost += (min(performance.now() - began, 2 * SLOW) - cost) / 32));
      };
      go = () => {
        cancelAnimationFrame(frame);
        cost = 0;
        if ((plays || performance.now() < answers) && seen && !still.matches) frame = requestAnimationFrame(tick);
        else blocks();
      };
      // After that of the picture, which knows the new size by then.
      const sizes = new ResizeObserver(blocks);
      sizes.observe(host);
      const sight = new IntersectionObserver((all) => {
        seen = all.at(-1)?.isIntersecting ?? false;
        go();
      });
      sight.observe(host);
      still.addEventListener('change', go);
      const { show, end } = picture;
      picture.show = (state, run) => {
        show(state, run);
        answers = performance.now() + ANSWER;
        if (!plays) go();
      };
      picture.end = () => {
        end();
        sizes.disconnect();
        sight.disconnect();
        still.removeEventListener('change', go);
        cancelAnimationFrame(frame);
        canvas.remove();
        go = () => {};
      };
    },
    play(on) {
      plays = on;
      go();
    },
  };
}
