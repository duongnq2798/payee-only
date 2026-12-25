// What moves in the picture, as numbers that go from where they are to where they belong. So every change can be turned
// around half way. Nothing here knows a browser: whoever draws says how much time has passed.
import type { Light } from './draw.ts';
import { abs, between, exp, floor, max, min, unit, type Block, type Gate, type Scene, type World } from './model.ts';

/** Places along the way at which the light is known. */
const PLACES = 120;
/** How long one place needs to light up or go out, in ms. */
const FADE = 130;
/** The easing of the app in this form: 99 of 100 are done after 420 ms, whatever the number was at the start. */
const SOFT = 90;

export interface Moving extends Light {
  /** Goes for a new scene. The light sets out `after` so many ms, and needs `ms` for its way. */
  aim(scene: Scene, ms: number, after?: number): void;
  /** Lets time pass. False: everything stands. */
  pass(ms: number): boolean;
  /** Everything where it belongs, at once. */
  settle(): void;
}

export function lightOf(world: World): Moving {
  const from = world.start;
  const step = (world.end - from) / (PLACES - 1);
  const level = new Float64Array(PLACES);
  const wait = new Float64Array(PLACES);
  const goal = new Uint8Array(PLACES);
  /** By the name of a gate its own gold, by that name and a 1 how far it is closed, by a block how far it has risen. */
  const values = new Map<string | Block, number>();
  const value = (of: string | Block): number => values.get(of) ?? 0;
  let scene: Scene | null = null;
  let still = true;
  let speed = 0;

  const at = (x: number): number => {
    const i = between((x - from) / step, 0, PLACES - 1);
    const low = floor(i);
    const a = level[low] as number;
    return a + ((level[low + 1] ?? a) - a) * (i - low);
  };
  const near = (now: number, to: number, ms: number): number => {
    const next = to + (now - to) * exp(-ms / SOFT);
    return abs(next - to) < 0.004 ? to : next;
  };

  const light: Moving = {
    at,
    flow: 0,
    head: -Infinity,
    lit: (gate: Gate) => (gate.state === 'pass' ? max(at(gate.x), value(gate.id)) : 0),
    shut: (gate: Gate) => value(gate.id + 1),
    risen: value,
    pile: () => value('pile'),

    aim(next, ms, after = 0) {
      scene = next;
      const changes: number[] = [];
      for (let i = 0; i < PLACES; i++) {
        const to = from + i * step <= next.stop;
        goal[i] = +to;
        // A place that is on its way already goes on.
        if (level[i] !== goal[i]) changes.push(i);
      }
      // It runs with the payment, also when it goes out: from the gate that closed to the end.
      const first = changes[0] ?? 0;
      const long = max(1, (changes.at(-1) ?? 0) - first);
      const run = max(0, ms - FADE) * min(1, long / 24);
      for (const i of changes) wait[i] = after + ((i - first) / long) * run;
      still = false;
    },

    pass(ms) {
      if (still || !scene) return false;
      let moves = false;
      light.head = -Infinity;
      for (let i = 0; i < PLACES; i++) {
        const to = goal[i] as number;
        if (level[i] === to) continue;
        moves = true;
        const late = (wait[i] as number) - ms;
        wait[i] = max(0, late);
        if (late >= 0) continue;
        level[i] = unit((level[i] as number) + (to ? -late : late) / FADE);
        if (to) light.head = from + i * step;
      }
      const go = (of: string | Block, on: boolean): void => {
        const to = on ? 1 : 0;
        const then = near(value(of), to, ms);
        moves ||= then !== to;
        values.set(of, then);
      };
      for (const g of scene.gates) {
        go(g.id + 1, g.state === 'fail');
        // One that has passed behind the end of the light has its gold by itself, and keeps it when the light comes.
        go(g.id, g.state === 'pass' && (g.x > scene.stop || value(g.id) > 0));
      }
      for (const b of world.free) go(b, b === scene.other);
      // It piles up once the light has come to the gate.
      go('pile', !!scene.shut && at(scene.shut.x - world.plan.gate.deep - step) > 0.5);
      speed = near(speed, moves ? 1 : 0, ms);
      light.flow += (speed * ms) / 420;
      still = !moves && speed < 0.05;
      return !still;
    },

    settle() {
      // The second time finds that nothing moves any more.
      light.pass(1e4);
      light.pass(1e4);
    },
  };
  return light;
}
