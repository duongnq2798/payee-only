// The pictures of the stage for who gets the page that stands still, drawn from the modules of the moving one. No page loads
// this file: scripts/stills.ts writes the pictures into public/stills, and a test holds them against it. The names in the
// world are type, which a picture in a file of its own does not have: the page lays them over it (Stage.tsx).
import { START, cameraOf, ending, everything, fit, gateAt, rowsOf, type Film, type Room, type Spot } from './camera.ts';
import { unit } from './edge.ts';
import type { Palettes, Rgb } from './inks.ts';
import { POINT, cloudOf, numbers } from './points.ts';
import { insideBy, layOn } from './signs.ts';
import { GATED, GATES, WAY, WAYS, WAY_HIGH, boxesOf, sidesOf, type Box, type Vec } from './world.ts';

const hex = (c: Rgb): string => `#${c.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
const svgOf = (x: number, y: number, w: number, h: number, inside: string): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}">${inside}</svg>\n`;
const soft = (a: number, b: number, x: number): number => {
  const t = unit((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/* ---- The dark: the pool, and for two scenes what runs out of it ---- */

/** Places and sizes in thousandths of the diameter of the pool; 0, 0 is the middle of its ground. */
const R = 500;
/** What a picture of the pool and one of the stream hold: this far to the left, above the ground, wide and high (stage.css places them so). */
const POOL = [-1.4 * R, -1.1 * R, 3.2 * R, 1.9 * R] as const;
const STREAM = [0.6 * R, -1.1 * R, 2.4 * R, 1.9 * R] as const;
/** The same for one that goes up further than that. */
const HIGH = [0.6 * R, -1.9 * R, 2.4 * R, 2.7 * R] as const;
interface Point { x: number; y: number; light: number; size: number }

/** Points of one colour, in as many steps of light as this, from point to point: that keeps the file small. */
function dots(points: readonly Point[], ink: Rgb, steps: number): string {
  const groups = Array.from({ length: steps }, (): Point[] => []);
  for (const p of points) groups[Math.min(steps - 1, Math.floor(p.light * steps))]?.push(p);
  const paths = groups.map((group) => {
    if (!group.length) return '';
    // Along lines, so that the next one is near.
    group.sort((a, b) => Math.round(a.y / 24) - Math.round(b.y / 24) || a.x - b.x);
    const mean = (of: (p: Point) => number): number => group.reduce((sum, p) => sum + of(p), 0) / group.length;
    let d = '';
    let [px, py] = [0, 0];
    for (const p of group) {
      const [x, y] = [Math.round(p.x), Math.round(p.y)];
      d += `m${x - px}${y < py ? '' : ' '}${y - py}h0`;
      [px, py] = [x, y];
    }
    return `<path d="${d}" stroke-width="${mean((p) => p.size).toFixed(1)}" stroke-opacity="${mean((p) => p.light).toFixed(2)}"/>`;
  });
  return `<g fill="none" stroke="${hex(ink)}" stroke-linecap="round">${paths.join('')}</g>`;
}
/** The points as the graphics card puts them (pen.ts), for a pool of 200 pixels. */
const cloud = (kinds: readonly number[]): number[][] => {
  const all = cloudOf(numbers(77));
  return Array.from({ length: all.length / POINT }, (_, i) => all.slice(i * POINT, (i + 1) * POINT)).filter((p) => kinds.includes(p[3] as number));
};
function pool(ink: Rgb): string {
  const [u, v, front] = rowsOf({ yaw: 30, pitch: 20, scale: 1 });
  const dot = (a: Vec, x: number, y: number, z: number): number => a[0] * x + a[1] * y + a[2] * z;
  const points = cloud([0, 1]).flatMap(([x = 0, y = 0, z = 0, kind, light = 0]): Point[] => {
    if (kind === 0 && dot(front, x, y, z) < -0.03) return [];
    const at = { x: dot(u, x, y, z) * R, y: dot(v, x, y, z) * R };
    return [kind === 0 ? { ...at, light: unit(0.13 + light * 0.98), size: 2.4 + light * 4.6 } : { ...at, light: light * 0.42, size: 3 }];
  });
  return dots(points.filter((p) => p.light > 0.05), ink, 8);
}
/** `up`: how far above the ground of the pool the band lies, `half`: half of its height, `meet`: where the stream has become the
 *  band. All in radii of the pool. */
function stream({ up, half, meet }: { up: number; half: number; meet: number }, ink: Rgb): string {
  const [x0, y0, wide, long] = [0.7, -0.3, 0.2, 0.72];
  const g = meet - x0;
  const points = cloud([2]).map(([along = 0, across = 0, , , pace = 1, phase = 0, q = 0]): Point => {
    const x = x0 + along * (g + 0.12);
    const n = unit((x - x0) / g);
    const w = (wide + (half * 0.84 - wide) * soft(0, 1, n)) * (1 + 0.3 * Math.sin(n * 5 + q * 6) * (1 - soft(0.5, 1, n)));
    const run = (n * g) / long / pace - 0.4 + phase;
    const h = run - Math.floor(run);
    return { x: x * R, y: (y0 + (-up - y0) * soft(x0, meet, x) + across * w) * R, light: unit((0.26 + h * h * 0.95) * soft(0, 0.3 + 0.3 * q, n)), size: 3.6 + h ** 3 * 5.4 };
  });
  return dots(points.filter((p) => p.light > 0.05), ink, 6);
}
/** Where the band lies beside the pool in the still compositions of stage.css. */
const STREAMS = {
  'promise-wide': { up: 0.82, half: 0.05, meet: 1.12 },
  'promise-low': { up: 1.15, half: 0.06, meet: 1.12 },
  'promise-tall': { up: 0.18, half: 0.07, meet: 1.02 },
  'crossing-wide': { up: 0.385, half: 0.058, meet: 2.8 },
  'crossing-tall': { up: 0.24, half: 0.066, meet: 1.5 },
} as const;

/* ---- The clear: the world, paid ---- */

interface World { film: Film; w: number; h: number }
const room = (w: number, h: number): Room => ({ w, h, top: 6, side: 6, texts: [] });
const first = /* @__PURE__ */ GATES.slice(0, 5).map((_, i) => gateAt(i));
const ALL = /* @__PURE__ */ GATES.map(() => 1);
const LAST = /* @__PURE__ */ GATES.map((_, i) => (i === 5 ? 1 : 0));
const worldOf = (w: number, h: number, stand: readonly number[], shot: Film['shot']): World => ({ w, h, film: { stop: 99, stand, shot, start: START, low: h } });
/** All is paid: every gate has let the payment through. Marked as pure, because no browser needs them: without that the page would
 *  work them out while it loads. */
export const WORLDS = /* @__PURE__ */ (() =>
  ({
    'gates-wide': worldOf(1280, 600, ALL, fit({ yaw: 47, pitch: 21 }, everything, room(1280, 600))),
    'gates-tall': worldOf(358, 500, ALL, fit({ yaw: 68, pitch: 34 }, first, room(358, 500))),
    'address-wide': worldOf(1280, 600, LAST, fit({ yaw: 40, pitch: 38 }, ending, room(1280, 600))),
    'address-tall': worldOf(358, 360, LAST, fit({ yaw: 54, pitch: 40 }, ending, room(358, 360))),
  }) as const)();
export type WorldName = keyof typeof WORLDS;
/** What stands written in a picture of the world, with the transform that lays it down. Behind the gates the address is no writing: it has the next picture. */
export function namesIn(name: WorldName): Array<readonly [id: string, transform: string]> {
  const { film, w, h } = WORLDS[name];
  const camera = cameraOf(film.shot);
  return [...GATES.keys(), 'home', 'payee'].map(String).filter((id) => (film.stand[Number(id)] ?? 1) > 0 && !(id === 'home' && film.stand[0]) && insideBy(id, camera, w, h) > 0).map((id) => [id, layOn(id, camera).transform] as const);
}

/** Whether one box hides the other when the reader looks from the front, the left and above: 1 when `a` is behind. */
function behind(a: Box, b: Box): number {
  for (const [one, other, side] of [[a, b, 1], [b, a, -1]] as const) {
    if (one.y[1] <= other.y[0] + 1e-9 || one.z[1] <= other.z[0] + 1e-9 || one.x[0] >= other.x[1] - 1e-9) return side;
  }
  return 0;
}
/** From the back to the front. Boxes that do not touch in the picture have no order between them. */
function sorted(boxes: readonly Box[], see: (p: Vec) => Spot): Box[] {
  const frames = boxes.map((b) => {
    const all = b.x.flatMap((x) => b.y.flatMap((y) => b.z.map((z) => see([x, y, z]))));
    return [Math.min(...all.map((p) => p[0])), Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[0])), Math.max(...all.map((p) => p[1]))] as const;
  });
  const meet = (i: number, j: number): boolean => {
    const [a, b] = [frames[i], frames[j]];
    return !!a && !!b && a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  };
  const out: Box[] = [];
  const done = new Set<number>();
  const put = (i: number): void => {
    if (done.has(i)) return;
    done.add(i);
    boxes.forEach((b, j) => void (meet(i, j) && behind(b, boxes[i] as Box) > 0 && put(j)));
    out.push(boxes[i] as Box);
  };
  boxes.forEach((_, i) => put(i));
  return out;
}
function world({ film, w, h }: World, inks: Palettes['clear']): string {
  const see = cameraOf(film.shot);
  const within = (p: Vec): boolean => {
    const [x, y] = see(p);
    return Math.min(x, y, w - x, h - y) > 1;
  };
  // In halves of a pixel, without a point.
  const place = (p: Vec): string => see(p).map((v) => Math.round(v * 2)).join(' ');
  const shape = (points: readonly Vec[]): string => `M${points.map(place).join('L')}`;
  const path = (d: string, look: string): string => `<path d="${d}" ${look}/>`;
  const faded = (c: Rgb, far: number): string => hex(c.map((v, i) => v + ((inks.ground[i] as number) - v) * Math.max(0, far)) as unknown as Rgb);
  const draw = (box: Box): string => {
    const { faces, lines } = sidesOf(box);
    return faces.map((corners, i) => path(`${shape(corners)}z`, `fill="${faded(inks[box.paid[i] as keyof typeof inks], box.far)}"`)).join('') + path(lines.map(shape).join(''), `stroke="${faded(inks[box.edge], box.far)}"`);
  };
  const way = WAYS.map(([from, to]) => {
    // Nothing of it is cut by a side of the picture: it begins and ends inside.
    let [first, last] = [from, to];
    while (first < last && !within([first, WAY_HIGH, WAY])) first += 0.05;
    while (first < last && !within([last, WAY_HIGH, -WAY])) last -= 0.05;
    const [a, b, c, d]: Vec[] = [[first, WAY_HIGH, -WAY], [last, WAY_HIGH, -WAY], [last, WAY_HIGH, WAY], [first, WAY_HIGH, WAY]];
    return path(`${shape([a, b, c, d] as Vec[])}z`, `fill="${hex(inks.gold)}"`) + path(`${shape([a, b] as Vec[])}${shape([c, d] as Vec[])}`, `stroke="${hex(inks.ink)}"`);
  });
  const whole = (b: Box): boolean => b.y.every((y) => b.x.every((x) => b.z.every((z) => within([x, y, z]))));
  const [blocks, gates] = [boxesOf().filter((b) => b.far > GATED && whole(b)), boxesOf().filter((b) => b.far <= GATED && film.stand[GATED - b.far])];
  const [chain, slabs] = [blocks.filter((b) => b.edge === 'line'), blocks.filter((b) => b.edge === 'ink')];
  // The payment lies on the chain, and everything else stands on both.
  return svgOf(0, 0, w * 2, h * 2, `<g fill="none" stroke-width="2.2" stroke-linejoin="round">${sorted(chain, see).map(draw).join('')}${way.join('')}${sorted([...slabs, ...gates], see).map(draw).join('')}</g>`);
}

/** Every still picture by the name of its file. */
export function stillsOf({ dark, clear }: Palettes): Record<string, string> {
  return {
    'pool.svg': svgOf(...POOL, pool(dark.ink)),
    ...Object.fromEntries(Object.entries(STREAMS).map(([name, at]) => [`${name}.svg`, svgOf(...(at.up > 1 ? HIGH : STREAM), stream(at, dark.gold)).replace('>', ' preserveAspectRatio="none">')])),
    ...Object.fromEntries(Object.entries(WORLDS).map(([name, at]) => [`${name}.svg`, world(at, clear)])),
    // One point: the amount in the dark is type that is filled with it.
    'point.svg': svgOf(0, 0, 10, 10, `<circle cx="5" cy="5" r="4" fill="${hex(dark.gold)}"/>`),
  };
}
