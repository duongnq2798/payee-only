// The camera over the chain: where it stands for a place of the page, and where a place of the world is in the picture. No shot
// is set by hand: each one is the largest that holds its things whole in the room that the text leaves.
import { SLANT, mix, unit } from './edge.ts';
import { GATE, GATES, HOME, PAYEE, SHORE, WAY, WAYS, type Vec } from './world.ts';

export interface Look { yaw: number; pitch: number }
export interface Shot extends Look {
  /** Pixels for one unit. */
  scale: number;
  /** This place of the world stands at `x`, `y` of the pane. */
  middle: Vec;
  x: number;
  y: number;
}
export type Spot = readonly [x: number, y: number];
/** Left, upper, right and lower side. */
export type Frame = readonly [x0: number, y0: number, x1: number, y1: number];
/** The pane of the scene, without the head and the margins, and the texts in it. */
export interface Room { w: number; h: number; top: number; side: number; texts: readonly Frame[] }

/** From the world to the pane: two rows for x and y, one for what hides what. */
export function rowsOf({ yaw, pitch, scale }: Look & Pick<Shot, 'scale'>): readonly [Vec, Vec, Vec] {
  const r = Math.PI / 180;
  const [cy, sy, cp, sp] = [Math.cos(yaw * r), Math.sin(yaw * r), Math.cos(pitch * r), Math.sin(pitch * r)];
  return [[cy * scale, 0, sy * scale], [-sy * sp * scale, -cp * scale, cy * sp * scale], [-sy * cp, sp, cy * cp]];
}
const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cameraOf = (shot: Shot): ((p: Vec) => Spot) => {
  const [u, v] = rowsOf(shot);
  const [mx, my] = [shot.x - dot(u, shot.middle), shot.y - dot(v, shot.middle)];
  return (p) => [dot(u, p) + mx, dot(v, p) + my];
};

/** A thing of the world as x0, x1, height, z0, z1. */
export type Block = readonly [x0: number, x1: number, high: number, z0: number, z1: number];
export const gateAt = (i: number): Block => {
  const x = GATES[i] as number;
  return [x - GATE.deep, x + GATE.deep, GATE.high, -GATE.half, GATE.half];
};
export const blockAt = (b: typeof HOME | typeof PAYEE): Block => [b.x, b.x + b.long, b.high, b.z, b.z + b.wide];
/** Places on all edges of a block, close enough that no text comes between them. */
function rimOf([x0, x1, high, z0, z1]: Block): Vec[] {
  const out: Vec[] = [];
  for (const y of [0, high]) for (let i = 0; i <= 6; i++) for (const z of [z0, z1]) out.push([mix(x0, x1, i / 6), y, z], [i % 2 ? x0 : x1, y, mix(z0, z1, i / 6)]);
  return out;
}
/** How far a place is from a text. */
const away = ([x, y]: Spot, [x0, y0, x1, y1]: Frame): number => Math.hypot(Math.max(x0 - x, x - x1, 0), Math.max(y0 - y, y - y1, 0));
/** More than the distance at which the pen begins to take a block away before a text. */
const PAD = 46;

/** The largest shot that holds these things whole, with the way behind them clear of the text. */
export function fit(look: Look, things: readonly Block[], { w, h, top, side, texts }: Room, focus: Vec = [0, 0, 0]): Shot {
  const see = cameraOf({ ...look, scale: 1, middle: [0, 0, 0], x: 0, y: 0 });
  const rim = things.flatMap(rimOf).map(see);
  const from = Math.min(...things.map((t) => t[0]));
  const way: Spot[] = [];
  for (let i = 0; i < 40; i++) for (const z of [-WAY, WAY]) way.push(see([from - i * 0.4, 0.13, z]));
  const [xs, ys] = [rim.map((p) => p[0]), rim.map((p) => p[1])];
  const [l, r, t, b] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const [right, low] = [w - side, h - Math.min(side, 28)];
  const shotAt = (scale: number, x: number, y: number): Shot => {
    const [fx, fy] = see(focus);
    return { ...look, scale, middle: focus, x: x + fx * scale, y: y + fy * scale };
  };
  for (let s = Math.min((right - side) / (r - l), (low - top) / (b - t)); s > 4; s *= 0.98) {
    const free = (x: number, y: number): boolean =>
      x + l * s >= side - 1 && y + t * s >= top - 1 && rim.every((p) => texts.every((f) => away([x + p[0] * s, y + p[1] * s], f) >= PAD)) && way.every((p) => x + p[0] * s < 0 || texts.every((f) => away([x + p[0] * s, y + p[1] * s], f) >= PAD));
    const [x, y] = [right - r * s, low - b * s];
    if (!free(x, y)) continue;
    // Not pressed into the corner: in the middle of the room that is left.
    const room = (ok: (d: number) => boolean): number => {
      let d = 0;
      while (d < Math.max(w, h) && ok(d + 4)) d += 4;
      return d / 2;
    };
    const up = room((d) => free(x, y - d));
    return shotAt(s, x - room((d) => free(x - d, y - up)), y - up);
  }
  return shotAt(4, right - r * 4, low - b * 4);
}

interface Key { at: number; shot: Shot }
/** `tail`: where the gold begins in the last shot. */
export interface Keys { shots: readonly Key[]; room: Room; tail: number }
export interface Film {
  shot: Shot;
  /** How far the payment has come. */
  stop: number;
  /** How much of each gate stands, 1 to 0. The others have gone into the ground. */
  stand: readonly number[];
  /** Where the gold begins. In the last shot all of the payment has come: a bar with two ends, whole in the picture. */
  start: number;
  /** No block of the ground reaches further down in the pane. In the last shot that is its lower side, where the page goes on. */
  low: number;
}
export const START = WAYS[0][0];
/** The first place of the gold that stands clear above the lower side of the pane, on BNB Chain and before the address. */
export function tailOf(shot: Shot, h: number): number {
  const see = cameraOf(shot);
  let x = SHORE + 0.05;
  while (x < HOME.x && see([x - WAY * SLANT, 0.13, WAY])[1] > h - 20) x += 0.05;
  return x;
}
const homeAt: Vec = [HOME.x + HOME.long / 2, HOME.high, HOME.z + HOME.wide / 2];
const WIDE = { far: { yaw: 57, pitch: 30 }, near: { yaw: 46, pitch: 22 }, home: { yaw: 17, pitch: 47 }, end: { yaw: 46, pitch: 36 } } as const;
/** In a high window the way goes up. */
const HIGH = { far: { yaw: 68, pitch: 36 }, near: { yaw: 62, pitch: 27 }, home: { yaw: 14, pitch: 50 }, end: { yaw: 54, pitch: 40 } } as const;
/** How far the last shot may turn from there, for an address as large as it can be. */
const TURNS = [0, 4, 8, 12, 16] as const;
/** Pixels of one unit down the lines of the address. */
const down = (shot: Shot): number => Math.hypot(rowsOf(shot)[0][2], rowsOf(shot)[1][2]);
export const everything: readonly Block[] = /* @__PURE__ */ (() => [...GATES.map((_, i) => gateAt(i)), blockAt(HOME), blockAt(PAYEE)])();
export const ending: readonly Block[] = /* @__PURE__ */ (() => [blockAt(HOME), gateAt(5), blockAt(PAYEE)])();

/** From here to there the camera goes from the address to the last shot. */
const [LEAVES, ENDS] = [0.785, 0.875];

/** Places of the scene: under 0 in windows before it stands, from 0 to 1 as long as it stands. */
export function keysOf(given: Room): Keys {
  const under = given.h - Math.max(...given.texts.map((t) => t[3]));
  const high = under > given.w * 0.9;
  const looks = high ? HIGH : WIDE;
  // Where the world is under the text, nothing of it stands beside the text either.
  const room: Room = high ? { ...given, texts: given.texts.map(([x0, y0, , y1]): Frame => [x0, y0, given.w, y1]) } : given;
  const gate = (i: number): Vec => [GATES[i] as number, 0.9, 0];
  const far = fit(looks.far, everything, room, gate(1));
  const near = fit(looks.near, [gateAt(1), gateAt(2)], room, gate(1));
  const home = fit(looks.home, [blockAt(HOME)], room, homeAt);
  const end = TURNS.map((turn) => fit({ ...looks.end, yaw: looks.end.yaw + turn }, ending, room, homeAt)).reduce((a, b) => (down(b) > down(a) * 1.02 ? b : a));
  return {
    room,
    tail: tailOf(end, given.h),
    shots: [
      { at: 0.1, shot: far },
      { at: 0.215, shot: near },
      { at: 0.56, shot: { ...near, middle: gate(4) } },
      { at: 0.655, shot: home },
      { at: LEAVES, shot: home },
      { at: ENDS, shot: end },
    ],
  };
}
/** The payment: its place for a place of the scene. Each of the first five checks has the same share. */
const STOPS = [[-0.6, -5], [0, -1.3], [0.1, 0.16], [0.212, 2.21], [0.324, 4.26], [0.436, 6.31], [0.548, 8.36], [0.65, 12.1], [0.785, 12.35], [0.85, 13.8], [0.88, 17.2]] as const;

/** A curve through all places without a halt at each (monotone cubic): one move. */
function through(xs: readonly number[], ys: readonly number[], x: number): number {
  const n = xs.length;
  const X = (i: number): number => xs[i] as number;
  const Y = (i: number): number => ys[i] as number;
  if (x <= X(0)) return Y(0);
  if (x >= X(n - 1)) return Y(n - 1);
  const rise = (i: number): number => (Y(i + 1) - Y(i)) / (X(i + 1) - X(i));
  const slope = (i: number): number => {
    if (i === 0 || i === n - 1) return 0;
    const [a, b] = [rise(i - 1), rise(i)];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  let i = 0;
  while (x > X(i + 1)) i++;
  const d = X(i + 1) - X(i);
  const t = (x - X(i)) / d;
  const [a, b] = [(1 - t) ** 2, t ** 2];
  return (1 + 2 * t) * a * Y(i) + t * a * d * slope(i) + b * (3 - 2 * t) * Y(i + 1) + b * (t - 1) * d * slope(i + 1);
}

export function filmOf({ shots, room, tail }: Keys, at: number): Film {
  const xs = shots.map((k) => k.at);
  const of = (pick: (s: Shot) => number): number => through(xs, shots.map((k) => pick(k.shot)), at);
  const shot: Shot = {
    yaw: of((s) => s.yaw),
    pitch: of((s) => s.pitch),
    // Zoom goes by factors.
    scale: Math.exp(of((s) => Math.log(s.scale))),
    middle: [of((s) => s.middle[0]), of((s) => s.middle[1]), of((s) => s.middle[2])],
    x: of((s) => s.x),
    y: of((s) => s.y),
  };
  const stop = through(STOPS.map((s) => s[0]), STOPS.map((s) => s[1]), at);
  // A gate goes when the payment is well past it, and before that if it would come near a text.
  const see = cameraOf(shot);
  const stand = GATES.map((_, i) => {
    const near = Math.min(...rimOf(gateAt(i)).map(see).flatMap((p) => room.texts.map((t) => away(p, t))));
    return Math.min(unit((near - 8) / 18), i < 5 ? 1 - unit((stop - (GATES[i] as number) - 2.5) / 0.9) : 1);
  });
  const last = unit((at - LEAVES) / (ENDS - LEAVES));
  return { stop, stand, shot, start: mix(START, tail, last ** 0.3), low: last > 0 ? room.h * (1 + (1 - last) ** 2) : 1e5 };
}
/** Gates that the payment has passed. */
export const passed = (stop: number): number => GATES.filter((x) => stop > x + 0.15).length;

/** Lays a text on a plane of the world: `from` is its upper left corner, `along` runs with the line, `down` down the lines, `em` is its size. */
export function layOf(camera: (p: Vec) => Spot, from: Vec, along: Vec, down: Vec, em: number, px: number): string {
  const [x, y] = camera(from);
  const to = (d: Vec): Spot => camera([from[0] + d[0], from[1] + d[1], from[2] + d[2]]);
  const [[ux, uy], [vx, vy]] = [to(along), to(down)];
  const k = em / px;
  return `matrix(${[(ux - x) * k, (uy - y) * k, (vx - x) * k, (vy - y) * k, x, y].map((n) => n.toFixed(4)).join()})`;
}
