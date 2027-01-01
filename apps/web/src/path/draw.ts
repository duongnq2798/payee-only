// The drawing, over a pen with three strokes. The browser gives it a canvas (pen.ts), the script of the still pictures an
// SVG (still.ts).
import { CELL, FORMS, RAISED, abs, between, floor, max, min, round, unit, type Block, type Camera, type Gate, type Scene, type Spot } from './model.ts';

/** `plane` is what the picture stands on. */
export type Ink = 'plane' | 'ink' | 'gold' | 'deep' | 'top' | 'front' | 'side';
/** Points as x, y, x, y. */
export interface Pen {
  /** Dark on a clear ground. Light cannot fall there: the pool is a dark body, and what is gold has an area and a dark edge. */
  clear: boolean;
  face(ink: Ink, alpha: number, points: readonly number[]): void;
  /** One pixel wide. */
  line(ink: Ink, alpha: number, points: readonly number[], dash?: number): void;
  dots(ink: Ink, alpha: number, size: number, points: readonly number[]): void;
}

/** What of the scene is under way. All of it rests when nothing changes. */
export interface Light {
  /** How much light there is at x, 0 to 1. */
  at(x: number): number;
  /** How far the runs in the stream have moved. */
  flow: number;
  /** 0 to 1 by gate: how gold it is, how far a closed one has come down, and how much has piled up before it. */
  lit(gate: Gate): number;
  shut(gate: Gate): number;
  pile(): number;
  /** 0 to 1: how far a block has risen. */
  risen(block: Block): number;
  /** Where the light is running just now. At rest: nowhere, -Infinity. */
  head: number;
}

export const INKS = 'plane ink gold deep top front side'.split(' ') as readonly Ink[];

type Dot = (ink: Ink, alpha: number, size: number, at: Spot) => void;
/** Points of one ink, strength and size are drawn in one go, when all are there. */
function dotted(pen: Pen, make: (dot: Dot) => void): void {
  const all = new Map<number, number[]>();
  make((ink, alpha, size, at) => {
    // Fourteen strengths, and sizes in quarters of a pixel.
    const a = round(unit(alpha) * 14);
    if (!a) return;
    const key = (INKS.indexOf(ink) * 100 + a) * 100 + max(4, round(size * 4));
    const points = all.get(key) ?? [];
    points.push(...at);
    all.set(key, points);
  });
  for (const [key, points] of all) pen.dots(INKS[floor(key / 10000)] as Ink, (floor(key / 100) % 100) / 14, (key % 100) / 4, points);
}

const joined = (camera: Camera, ...points: ReadonlyArray<readonly [number, number, number]>): number[] => points.flatMap((p) => camera.at(...p));
/** The size of a point for a scene of this size, in CSS pixels. */
const sizeFor = ({ scale }: Camera): number => between(scale / 42, 1, 2);

type Span = readonly [from: number, to: number];
/** The three sides of a box that can be seen: towards the reader, towards the pool, and the upper one. */
const sidesOf = (camera: Camera, [x0, x1]: Span, [y0, y1]: Span, [z0, z1]: Span): readonly [near: number[], side: number[], top: number[]] => [
  joined(camera, [x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1]),
  joined(camera, [x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]),
  joined(camera, [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]),
];

/** Around the outermost of these points. */
function around(points: readonly Spot[]): number[] {
  const all = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (): number[] => {
    const edge: Spot[] = [];
    for (const p of all) {
      for (let [a, b] = edge.slice(-2); a && b && (b[0] - a[0]) * (p[1] - a[1]) <= (b[1] - a[1]) * (p[0] - a[0]); [a, b] = edge.slice(-2)) edge.pop();
      edge.push(p);
    }
    return edge.slice(1).flat();
  };
  const upper = half();
  all.reverse();
  return [...upper, ...half()];
}
const closed = (points: readonly number[]): number[] => [...points, ...points.slice(0, 2)];

/** A block from `low` up to `high`, with light on the two near edges of its upper side. */
function block(pen: Pen, camera: Camera, b: Block, low: number, high: number, lit: 'gold' | 'ink' | null, light = 1): void {
  const g = 0.055;
  const [x0, x1, z0, z1] = [b.x + g, b.x + CELL - g, b.z + g, b.z + CELL - g];
  const [front, side, top] = sidesOf(camera, [x0, x1], [low, high], [z0, z1]);
  const by = (x1 - x0) / 8;
  const s = sizeFor(camera);
  pen.face('front', 1, front);
  pen.face('side', 1, side);
  pen.face('top', 1, top);
  if (lit && light > 0 && pen.clear) {
    const [body, over]: [Ink, Ink] = lit === 'gold' ? ['deep', 'gold'] : ['side', 'top'];
    for (const seen of [front, side, top]) {
      pen.face(seen === top ? over : body, light, seen);
      pen.line('ink', light, closed(seen));
    }
    return;
  }
  if (lit && light > 0) {
    if (lit === 'gold') {
      pen.face('deep', light, front);
      pen.face('deep', light * 0.62, side);
    }
    pen.face(lit, light, top);
    return dotted(pen, (dot) => {
      for (let j = 0; j < floor((high - low) / by); j++) {
        const strength = light * (1 - (j * by) / (high - low + 0.05));
        for (let i = 0; i < 8; i++) {
          dot(lit, strength * 0.85, s, camera.at(x0 + by * (i + 0.5), high - (j + 0.5) * by, z1));
          dot(lit, strength * 0.45, s, camera.at(x0, high - (j + 0.5) * by, z0 + by * (i + 0.5)));
        }
      }
    });
  }
  pen.line('ink', 0.2 * (1 - b.far), joined(camera, [x0, high, z0], [x0, high, z1], [x1, high, z1]));
  // Some hold much, some little.
  if (low < 0) {
    dotted(pen, (dot) => {
      for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) if ((i * 3 + j) % 5 < b.fill && i + j < 5 + b.fill * 2) dot('ink', 0.17, s * 0.8, camera.at(x0 + by * (i + 0.5), high, z0 + by * (j + 0.5)));
    });
  }
  if (b.far > 0) for (const sideOf of [front, side, top]) pen.face('plane', b.far, sideOf);
}

/** What never changes: the pool, its ground, the way, the blocks. */
export function drawGround(pen: Pen, camera: Camera): void {
  const { world } = camera;
  const only = camera.form === FORMS.pool;
  const s = sizeFor(camera);
  // Alone, the pool has its ground around it and not the way that leads on.
  const [px, pr] = world.plan.pool;
  if (pen.clear) pen.face('ink', 1, around(world.pool.map(([x, y, z]) => camera.at(x, y, z))));
  dotted(pen, (dot) => {
    for (const [x, y, z, light] of world.plate) dot('ink', (0.08 + light * 0.24) * (only ? unit((px + pr * 1.9 - x) / 1.6) : 1), s * 0.75, camera.at(x, y, z));
    for (const [x, y, z, light] of world.pool) if (camera.faces(x, y, z)) dot(pen.clear ? 'plane' : 'ink', 0.2 + light * 0.95, s * (0.62 + light * 0.95), camera.at(x, y, z));
    if (!only) for (const [x, y, z] of world.rails) dot('ink', 0.3, s * 0.7, camera.at(x, y, z));
  });
  if (!only) for (const b of world.blocks) block(pen, camera, b, -0.42, b.high, null);
}

function gate(pen: Pen, camera: Camera, g: Gate, light: Light): void {
  const { half, high, post, deep } = camera.world.plan.gate;
  const y0 = camera.world.way(g.x) - 0.02;
  const y1 = y0 + high;
  const lit = light.lit(g);
  const a = g.x - deep;
  const inner = half - post;
  const thick: Span = [a, g.x + deep];
  const frame: Array<readonly [Span, Span]> = [[[-half, -inner], [y0, y1]], [[-inner, inner], [y1 - post, y1]], [[inner, half], [y0, y1]]];
  /** An upright rectangle across the way, on the side of the pool. */
  const upright = (z: number, low: number, high: number): number[] => joined(camera, [a, low, -z], [a, high, -z], [a, high, z], [a, low, z]);

  if (g.state === 'waiting' && pen.clear) {
    // A body, lighter than one that is paid: in lines alone it would be a frame before the blocks, and the picture would be empty.
    for (const [z, y] of frame) sidesOf(camera, thick, y, z).slice(0, 2).forEach((points, i) => pen.face(i ? 'front' : 'side', 1, points));
    const top = sidesOf(camera, thick, [y0, y1], [-half, half])[2];
    pen.face('plane', 1, top);
    pen.line('ink', 0.8, closed(top));
    pen.line('ink', 0.8, upright(half, y0, y1));
    pen.line('ink', 0.8, upright(inner, y0, y1 - post));
    return;
  }
  if (g.state === 'waiting' || g.state === 'unavailable') {
    const [alpha, dash] = g.state === 'waiting' ? [0.5, 0] : [0.8, 3];
    pen.line('ink', alpha, upright(half, y0, y1), dash);
    pen.line('ink', alpha, upright(inner, y0, y1 - post), dash);
    return;
  }
  const pending = g.state === 'pending';
  // Half drawn: one post and half of the beam.
  if (pending) frame.splice(1, 2, [[-inner, 0], [y1 - post, y1]]);
  // The slab comes down from the beam, and goes up again from wherever it is.
  const shut = light.shut(g);
  const cover = (inks: readonly [near: Ink, side: Ink, top: Ink], alpha: number): void => {
    for (const [z, y] of frame) sidesOf(camera, thick, y, z).slice(0, 2).forEach((points, i) => pen.face(inks[i] as Ink, alpha, points));
    pen.face(inks[2], alpha, sidesOf(camera, thick, [y0, y1], [-half, pending ? 0 : half])[2]);
  };
  if (shut < 1) cover(['side', 'front', 'top'], 1);
  if (lit > 0 && pen.clear) {
    cover(['ink', 'ink', 'gold'], lit);
    // The side towards the reader is a little lighter than the one towards the pool.
    for (const [z, y] of frame) pen.face('plane', 0.16 * lit, sidesOf(camera, thick, y, z)[0]);
    return pen.line('ink', lit, closed(sidesOf(camera, thick, [y0, y1], [-half, half])[2]));
  }
  if (lit > 0) cover(['front', 'deep', 'gold'], lit);
  if (pending || (shut > 0 && shut < 1)) cover(['top', 'ink', 'ink'], pending ? 0.85 : shut);
  if (pending) return pen.line('ink', 0.5, joined(camera, [a, y1, 0], [a, y1, half], [a, y0, half]));
  if (shut > 0) {
    const low = y1 - high * shut;
    const [near, side, top] = sidesOf(camera, thick, [low, y1], [-half, half]);
    pen.face('top', 1, near);
    pen.face('ink', 1, top);
    pen.face('ink', 1, side);
    // Its bar is that of the mark for a refusal.
    const middle = low + high / 2;
    if (middle + 0.13 < y1) pen.face('plane', 1, upright(0.44, middle - 0.12, middle + 0.12));
  }
  if (g.state === 'fail' || pen.clear) return;
  const step = camera.scale > 45 ? 0.0667 : 0.1;
  const s = sizeFor(camera) * 0.95;
  const [nz, ny] = [round((2 * half) / step), round(high / step)];
  const [ink, strength] = lit > 0.5 ? (['gold', lit] as const) : (['ink', 0.4] as const);
  dotted(pen, (dot) => {
    for (let j = 0; j < ny; j++) {
      const y = y0 + ((j + 0.5) / ny) * high;
      const beam = y > y1 - post;
      for (let i = 0; i < nz; i++) {
        const z = -half + ((i + 0.5) / nz) * 2 * half;
        if (abs(z) < inner && !beam) continue;
        dot('ink', 0.5 * (1 - lit), s, camera.at(a, y, z));
        dot('gold', lit, s * 1.1, camera.at(a, y, z));
      }
      // The side towards the reader, in points that go out to the ground.
      for (let i = 0; i < 4; i++) for (const z of beam ? [half] : [-inner, half]) dot(ink, (0.25 + 0.55 * (j / ny)) * strength, s * 0.9, camera.at(a + ((i + 0.5) / 2) * deep, y, z));
    }
  });
  pen.line(ink, strength, joined(camera, [a, y0, half], [a, y1, half], [a, y1, -half]));
}

/** What the light touches, from far to near: the ground beside it, the stream, the gates, the blocks of the payment. */
export function drawLight(pen: Pen, camera: Camera, scene: Scene, light: Light): void {
  const { world } = camera;
  const { home, payee } = world;
  const s = sizeFor(camera);
  if (scene.home && !pen.clear) dotted(pen, (dot) => world.spill.forEach(([x, , , strength], i) => dot('gold', strength * 0.5 * light.at(x), s * 0.8, camera.spill[i] as Spot)));

  const raised = (b: Block, lit: 'gold' | 'ink', strength: number, up = 1): void => {
    if (up > 0.001) block(pen, camera, b, b.high, b.high + (RAISED - b.high) * up, lit, strength);
  };
  const rise = (near: boolean): void => {
    for (const b of world.free) if (b.z >= 0 === near) raised(b, scene.home ? 'ink' : 'gold', min(1, light.risen(b) * 1.4), light.risen(b));
  };
  rise(false);

  // Before a closed gate that the light never came to there is nothing.
  const empty = scene.gates.filter((g) => g.state === 'fail');
  const away = (x: number): boolean => empty.some((g) => x > g.x - 1.1 && x < g.x + 0.1);
  /** In the clear the stream is a band, as on the landing page. */
  const band = (from: number, to: number): void => {
    let run: number[] = [];
    const draw = (): void => {
      const [far, near] = [-0.3, 0.3].map((z) => joined(camera, ...run.map((x) => [x, world.way(x) + 0.05, z] as const))) as [number[], number[]];
      const back: number[] = [];
      for (let i = near.length - 2; i >= 0; i -= 2) back.push(...near.slice(i, i + 2));
      if (run.length > 1) {
        pen.face('gold', 1, [...far, ...back]);
        pen.line('ink', 1, far);
        pen.line('ink', 1, near);
      }
      run = [];
    };
    const [first, last] = [max(from, world.start), min(to, world.end)];
    for (let i = 0; first + i * 0.06 < last + 0.06; i++) {
      const x = min(first + i * 0.06, last);
      if (light.at(x) > 0.5 && !away(x)) run.push(x);
      else draw();
    }
    draw();
  };
  const stream = (from: number, to: number): void => {
    if (scene.home && pen.clear) band(from, to);
    else if (scene.home) dotted(pen, (dot) => world.grains.forEach(([x, , , length, phase], i) => {
      if (x < from || x >= to) return;
      const lit = light.at(x);
      const p = camera.grains[i] as Spot;
      const run = (((x - light.flow) / length + phase) % 1 + 1) % 1;
      if (lit < 0.98 && !away(x)) dot('top', (0.35 + run * 0.6) * (1 - lit), s * 0.8, p);
      if (lit <= 0.02) return;
      const hot = abs(light.head - 0.2 - x) < 0.3;
      dot(hot ? 'ink' : 'gold', lit * (0.3 + run * run * 0.9), s * (0.75 + run ** 3 * 1.05) * (hot ? 1.25 : 1), p);
    }));
  };
  // A row of what stands on the way, from its end to the pool. Each hides what comes behind it.
  const things: Array<readonly [x: number, draw: () => void]> = [
    [payee.x, () => raised(payee, 'gold', scene.home ? light.at(world.end) : 0)],
    [home.x, () => scene.home && raised(home, 'gold', light.at(home.x + 0.3))],
    ...scene.gates.map((g) => [g.x, () => {
      gate(pen, camera, g, light);
      if (g === scene.shut && !pen.clear) dotted(pen, (dot) => {
        for (const [x, up, z, strength] of world.pile.slice(0, world.pile.length * light.pile())) dot('gold', strength, s * (0.7 + strength * 0.6), camera.at(g.x + x, world.way(g.x) + up, z));
      });
    }] as const),
  ];
  things.sort((a, b) => b[0] - a[0]);
  let from = world.end + 1;
  for (const [x, draw] of things) {
    stream(x, from);
    draw();
    from = x;
  }
  stream(world.start - 1, from);
  rise(true);
}
