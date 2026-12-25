// The payment as a small world: x runs along the payment, z across it, y is up. Pure: the same numbers in the browser,
// in the tests and in the script that writes the still pictures.
import type { CheckWords } from '@payeeonly/session';

export type CheckId = CheckWords['id'];
export type StepId = 'sent' | 'seen' | 'converting' | 'delivered' | 'settled';
export type GateId = CheckId | StepId;
/** What a check says. `waiting`: nobody has asked yet. */
export type GateState = CheckWords['status'] | 'waiting';
/** How many of the five steps of a payment have happened. */
export type Reach = 0 | 1 | 2 | 3 | 4 | 5;

/**
 * The gates in the order in which the money comes through them: the six checks, then the five steps. It differs from the
 * order of CHECK_TITLES in one place: the route stands after the two Zcash sources, because a payment is seen on Zcash
 * before the route takes it.
 */
export const GATE_NAMES: Record<GateId, string> = {
  terms: 'Terms and address',
  'zcash-a': 'First Zcash source',
  'zcash-b': 'Second Zcash source',
  route: "The route's record",
  'bnb-transfer': 'USDT arrived',
  settlement: 'Settled to the payee',
  sent: 'Sent from the wallet',
  seen: 'Seen on Zcash',
  converting: 'Taken by the route',
  delivered: 'Arrived on BNB Chain',
  settled: 'Settled to the payee',
};
const GATES = Object.keys(GATE_NAMES);
export const CHECK_GATES = GATES.slice(0, 6) as readonly CheckId[];
export const STEP_GATES = GATES.slice(6) as readonly StepId[];
/** The words of the list of checks (shared/SixChecks.tsx). */
export const GATE_WORDS: Record<GateState, string> = { pass: 'Pass', fail: 'Failed', pending: 'Waiting', unavailable: 'Could not check', waiting: 'Waiting' };

// ---- The world ----

export const CELL = 1.08;
/** A gate: half its width, its height, the strength of its posts, half its depth. */
export interface GateSize {
  half: number;
  high: number;
  post: number;
  deep: number;
}
/** How high a block stands that belongs to the payment. */
export const RAISED = 0.62;

export interface Block {
  x: number;
  z: number;
  high: number;
  /** 0: clear, 1: lost in the ground. The field has no hard end. */
  far: number;
  /** Which of its places are filled, 0: none. */
  fill: number;
}
/** x, y, z, light. */
export type Point = readonly [x: number, y: number, z: number, light: number];
/** A place in the stream: its light runs along the strand from 0 to 1 and begins again. */
export type Grain = readonly [x: number, y: number, z: number, length: number, phase: number];

export interface World {
  plan: Plan;
  pool: readonly Point[];
  plate: readonly Point[];
  rails: readonly Point[];
  grains: readonly Grain[];
  /** Ground near the stream: it takes some of its light. */
  spill: readonly Point[];
  /** What piles up before a closed gate, measured from it, in the order in which it comes. */
  pile: readonly Point[];
  /** From far to near, for the direction of `yaw` between 0 and 60 degrees. */
  blocks: readonly Block[];
  /** The block that the payment went to, and the wallet of the payee. */
  home: Block;
  payee: Block;
  /** Blocks for an address that nothing was paid to. A gate stands before some of them, and hides about half at most. */
  free: readonly Block[];
  start: number;
  end: number;
  /** The height of the way at x. */
  way(x: number): number;
}
export type WorldName = 'wide' | 'tall';

export interface Plan {
  pool: [middle: number, radius: number, high: number];
  plate: [from: number, to: number, half: number];
  shore: number;
  cols: number;
  /** Rows behind the lane, and before it. */
  rows: [far: number, near: number];
  home: number;
  payee: number;
  /** Where the six gates stand. */
  gates: [number, number, number, number, number, number];
  rings: number;
  /** How the stream is made: strands, the step from point to point, points beside it. */
  stream: [strands: number, step: number, single: number];
  gate: GateSize;
  /** How many blocks its corner behind the lane has lost, for the headline that stands there. */
  cut: number;
}
const PLANS: Record<WorldName, Plan> = {
  wide: { pool: [-7.75, 2.4, 2.1], plate: [-11.4, -0.9, 3.9], shore: 2.1, cols: 8, rows: [5, 2], home: 2, payee: 6, gates: [-4.55, -3.1, -1.65, 0.6, 3.72, 6.96], rings: 32, stream: [19, 0.046, 330], cut: 4, gate: { half: 0.78, high: 1.62, post: 0.2, deep: 0.16 } },
  tall: { pool: [-4.55, 1.7, 1.5], plate: [-7.2, -0.2, 2.7], shore: 1.6, cols: 6, rows: [3, 2], home: 1, payee: 3, gates: [-2.45, -1.42, -0.4, 0.75, 2.15, 4.3], rings: 22, stream: [11, 0.075, 150], cut: 2, gate: { half: 0.7, high: 1.4, post: 0.2, deep: 0.13 } },
};

export const { PI, abs, cos, exp, floor, hypot, imul, max, min, round, sin, sqrt } = Math;
export const between = (v: number, low: number, high: number): number => min(high, max(low, v));
export const unit = (v: number): number => between(v, 0, 1);

function build(plan: Plan): World {
  const { pool: [px, radius, high], plate: [from, to, half], shore, cols, rows: [far, near], gates, rings, stream: [strands, step, single], cut, gate } = plan;
  // Always the same numbers.
  let seed = 77;
  const random = (): number => (seed = (imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const way = (x: number): number => (x >= shore ? 0.1 : sin(unit((x - to) / (shore - to)) * PI) * 0.34);

  // The pool: a dome in rings, each point like the next one. The light comes from the upper left.
  const pool: Point[] = [];
  for (let i = 0; i <= rings; i++) {
    const a = ((i / rings) * PI) / 2;
    const r = cos(a) * radius;
    const n = max(1, round((2 * PI * r) / (radius / 22)));
    for (let k = 0; k < n; k++) {
      const b = (k / n) * PI * 2 + i * 0.5;
      const [nx, ny, nz] = [cos(b) * cos(a), sin(a), sin(b) * cos(a)];
      pool.push([px + nx * radius, ny * high, nz * radius, unit(-nx * 0.6 + ny * 0.62 + nz * 0.1)]);
    }
  }
  // The ground of Zcash: fine and even, thinner to its edge.
  const plate: Point[] = [];
  for (let x = from; x < to; x += 0.19) {
    for (let z = -half; z <= half; z += 0.19) {
      const edge = unit((x - from) / 3.2) * unit((half - abs(z)) / 2) * unit((to - x) / 0.8 + 0.3);
      if (hypot(x - px, z) > radius * 1.03 && random() < edge) plate.push([x, 0, z, edge]);
    }
  }

  // BNB Chain: blocks, each one an address. Low before the lane, a skyline behind it.
  const blocks: Block[] = [];
  const lane: Block[] = [];
  const free: Block[] = [];
  for (let q = -far; q <= near; q++) {
    for (let c = cols - 1; c >= 0; c--) {
      const v = random();
      const h = random();
      const edge = max(0, c - (cols - 4)) * 0.17 + max(0, -q - far + 2) * 0.2;
      // The second row behind the lane and the last before it hold the places for another address.
      const place = (q === -2 || q === near) && c >= 1 && c <= cols - 2;
      const beside = q === -1 || q === 1;
      // Without its two far corners the field is no carpet.
      if (-q - far + cut > c || (q === -far && c > cols - 3)) continue;
      if (q !== 0 && !place && !beside && (v < 0.12 || (c === 0 && v < 0.45) || (c === cols - 1 && v < 0.35))) continue;
      const block: Block = {
        x: shore + c * CELL,
        z: q * CELL - CELL / 2,
        high: q === 0 || beside ? 0.1 : place ? 0.16 : q > 0 ? 0.1 : 0.2 + h * h * (0.35 + 0.2 * -q),
        far: min(edge, 0.86),
        fill: q === 0 ? 0 : floor(v * 40) % 5,
      };
      blocks.push(block);
      if (q === 0) lane[c] = block;
      if (place) free.push(block);
    }
  }
  const [home, payee] = [lane[plan.home] as Block, lane[plan.payee] as Block];

  const start = px + radius * 0.8;
  const end = payee.x + 0.08;
  const hidden = (x: number): boolean => abs(x - home.x - CELL / 2) < CELL / 2 + 0.02;

  // The payment: strands that narrow at every gate and open behind it. In each strand the light comes in runs.
  const grains: Grain[] = [];
  const waist = (x: number): number => min(...gates.map((g) => unit(abs(x - g) / 0.9)));
  for (let i = 0; i < strands; i++) {
    const side = (i / (strands - 1)) * 2 - 1;
    const [length, phase, wave] = [0.9 + random() * 1.1, random(), random() * 6];
    for (let x = start + random() * 0.4; x < end; x += step) {
      if (hidden(x)) continue;
      const open = 0.24 + 0.17 * waist(x);
      const mouth = unit(1 - (x - start) / 1.3) * 0.5;
      const z = side * (open + mouth) + sin(x * 1.7 + wave) * 0.05;
      const y = way(x) + 0.05 + (1 - side * side) * 0.1 * waist(x) + sin(x * 2.3 + wave * 2) * 0.03;
      grains.push([x, y, z, length, phase + random() * 0.05]);
    }
  }
  // Single ones that fly beside the stream.
  for (let i = 0; i < single; i++) {
    const x = start + 0.6 + random() * (end - start - 0.6);
    if (!hidden(x)) grains.push([x, way(x) + 0.04 + random() * random() * 0.42, (random() + random() - 1) * 0.62, 1.4, random()]);
  }
  const spill: Point[] = [];
  for (let x = start + 0.4; x < end - 0.1; x += 0.115) {
    if (x > to && x < shore) continue;
    for (let z = -1.5; z <= 1.5; z += 0.115) {
      const d = abs(z);
      if (d < 0.46 || hidden(x) || random() > (1.5 - d) * 0.85) continue;
      spill.push([x, x < to ? 0 : 0.1, z, (1.55 - d) ** 2 * 0.75]);
    }
  }
  const pile: Point[] = [];
  for (let i = 0; i < 640; i++) {
    const back = random() ** 1.7 * 1.7;
    const z = (random() * 2 - 1) * (0.74 - back * 0.2);
    const top = (1 - back / 1.75) ** 1.5 * 0.5 * (1 - (z / 0.95) ** 2);
    pile.push([-gate.deep - 0.04 - back, 0.03 + top * sqrt(random()), z, 0.45 + random() * 0.55]);
  }
  pile.sort((a, b) => a[1] - b[1]);
  const rails: Point[] = [];
  for (let x = start + 0.5; x < end; x += 0.075) if (!hidden(x)) for (const z of [-0.56, 0.56]) rails.push([x, way(x), z, 1]);

  return { plan, pool, plate, rails, grains, spill, pile, blocks, home, payee, free, start, end, way };
}

const built = new Map<WorldName, World>();
/** Built when it is first asked for: the narrow window does not pay for the wide one. */
export function worldOf(name: WorldName): World {
  const world = built.get(name) ?? build(PLANS[name]);
  built.set(name, world);
  return world;
}

/** An address always lands on the same block. */
export function blockOf(address: string, { free }: World): Block {
  let n = 0;
  for (const c of address.toLowerCase()) n = (imul(n, 31) + c.charCodeAt(0)) >>> 0;
  return free[n % free.length] as Block;
}

// ---- The camera ----

export type View = 'hero' | 'strip' | 'card' | 'pool';
export type FormName = 'hero' | 'low' | 'tall' | 'flat' | 'pool';
export interface Form {
  world: WorldName;
  yaw: number;
  pitch: number;
  /** The scene is made for a place of this size. In any other it is as large as it can be without losing a side. */
  box: readonly [width: number, height: number];
  /** Pixels for one unit in that place, and what stands in its middle. */
  scale: number;
  middle: readonly [x: number, y: number, z: number];
}
export const FORMS: Record<FormName, Form> = {
  hero: { world: 'wide', yaw: 31, pitch: 31, box: [1440, 800], scale: 70, middle: [0.2, 1.7, 0] },
  low: { world: 'wide', yaw: 22, pitch: 21, box: [1200, 405], scale: 56, middle: [0.55, 0.88, 0] },
  tall: { world: 'tall', yaw: 38, pitch: 30, box: [390, 280], scale: 28.4, middle: [1.6, 0.75, 0] },
  flat: { world: 'tall', yaw: 22, pitch: 22, box: [390, 200], scale: 26, middle: [1.35, 0.75, 0] },
  pool: { world: 'wide', yaw: 30, pitch: 24, box: [560, 400], scale: 84, middle: [-7.4, 0.8, 0] },
};
/** Narrower than this a view has its tall form. */
export const NARROW = 700;
/** From here the hero has its headline and its instrument over the picture. The style sheet gives it the height for that at
 *  a window of 1200: a little more than this, for the scroll bar. */
export const WIDE = 1160;
export function formOf(view: View, width: number): Form {
  if (view === 'pool') return FORMS.pool;
  if (view === 'hero' && width >= WIDE) return FORMS.hero;
  if (width >= NARROW) return FORMS.low;
  return view === 'strip' ? FORMS.flat : FORMS.tall;
}

export type Spot = [x: number, y: number];
export interface Camera {
  form: Form;
  world: World;
  width: number;
  height: number;
  /** Pixels for one unit. */
  scale: number;
  at(x: number, y: number, z: number): Spot;
  /** Where the points of the stream and beside it stand on the page: once, and not for every frame. */
  grains: Spot[];
  spill: Spot[];
  /** Whether the side of the pool with this point can be seen. */
  faces(x: number, y: number, z: number): boolean;
}
/** No scene grows over this, however wide the window is. */
const LARGEST = 1.25;

export function cameraOf(form: Form, width: number, height: number): Camera {
  const world = worldOf(form.world);
  const [cy = 0, sy = 0, cp = 0, sp = 0] = [form.yaw, form.pitch].flatMap((degrees) => [cos((degrees * PI) / 180), sin((degrees * PI) / 180)]);
  const scale = form.scale * min(width / form.box[0], height / form.box[1], form.world === 'tall' ? 2 : LARGEST);
  const flat = (x: number, y: number, z: number): [number, number] => [(x * cy + z * sy) * scale, ((-x * sy + z * cy) * sp - y * cp) * scale];
  const [mx, my] = flat(...form.middle);
  const [px, pr] = world.plan.pool;
  const at = (x: number, y: number, z: number): Spot => {
    const [u, v] = flat(x, y, z);
    return [u - mx + width / 2, v - my + height / 2];
  };
  return {
    form,
    world,
    width,
    height,
    scale,
    at,
    grains: world.grains.map(([x, y, z]) => at(x, y, z)),
    spill: world.spill.map(([x, y, z]) => at(x, y, z)),
    faces: (x, y, z) => ((-(x - px) * sy + z * cy) / pr) * cp + (y / pr) * sp > -0.03,
  };
}

// ---- What the picture shows ----

export interface PathState {
  /** The results by check. Six gates; one without a result waits. */
  checks?: Partial<Record<CheckId, GateState>> | null | undefined;
  /** How far the money has come. Without `checks` the gates are the five steps. */
  reach?: Reach | undefined;
  /** It comes no further: the step after those is closed. */
  ended?: boolean | undefined;
  /** The address that the terms give now. Null: there is none yet. */
  address?: string | null | undefined;
  /** The address that the payment went to, or goes to. The way ends there. Without it nothing is paid. */
  paidTo?: string | null | undefined;
}
export interface Gate {
  id: GateId;
  x: number;
  state: GateState;
}
export interface Scene {
  gates: readonly Gate[];
  /** Up to here the light comes. */
  stop: number;
  /** The gate that holds it, when one is closed. */
  shut: Gate | null;
  /** The block of `address`, when the payment did not go there. */
  other: Block | null;
  /** The block at the end of the way is that of a request. Else nothing is paid, and `other` is the block of this request. */
  home: boolean;
}

/** Whoever saw the money leave the pool: one of the two Zcash sources, or the wallet that sent it. */
const SAW = /zcash|sent/;

export function sceneOf({ checks, reach, ended, address, paidTo }: PathState, world: World): Scene {
  const at = world.plan.gates;
  // The two Zcash sources see one event: that step has its gate between theirs.
  const gates: Gate[] = checks || reach == null
    ? CHECK_GATES.map((id, i) => ({ id, x: at[i] as number, state: checks?.[id] ?? 'waiting' }))
    : STEP_GATES.map((id, i) => ({ id, x: i === 1 ? (at[1] + at[2]) / 2 : (at[i && i + 1] as number), state: i < reach ? 'pass' : ended && i === reach ? 'fail' : 'waiting' }));
  const home = !!paidTo;
  const other = address && address.toLowerCase() !== paidTo?.toLowerCase() ? blockOf(address, world) : null;
  // The light is what has been verified: the first gate that has not passed holds it, whatever stands behind that one.
  const holds = gates.find((g) => g.state !== 'pass');
  const last = holds === gates.at(-1);
  const shut = holds?.state === 'fail' ? holds : null;
  const before = (holds?.x ?? Infinity) - world.plan.gate.deep;
  const stop =
    !home || !gates.some((g) => g.state === 'pass' && SAW.test(g.id)) ? -Infinity
    // Before the last gate it lies on the block of the request.
    : last && !shut ? world.home.x + CELL * 0.7
    // Money that has not been seen on BNB Chain touches none of its blocks.
    : holds && !last ? min(before, world.plan.shore)
    : before;
  return { gates, stop, shut, other, home };
}

/** One sentence for whoever does not see the picture. */
export function sentenceOf(state: PathState): string {
  const { gates, shut, other, home } = sceneOf(state, worldOf('tall'));
  const open = gates.filter((g) => g.state === 'pass').map((g) => GATE_NAMES[g.id]);
  const six = gates.length === CHECK_GATES.length;
  const way = 'Picture: the way of a payment, from the shielded pool of Zcash to an address on BNB Chain';
  const ends = shut ? ` The way ends at: ${GATE_NAMES[shut.id]}.` : '';
  if (!home) return `${way}. Nothing is paid yet.`;
  if (!six) return `${way}, in five steps. Reached: ${open.at(-1) ?? 'none yet'}.${ends}`;
  const said = gates.filter((g) => g.state !== 'pass' && g.state !== 'waiting').map((g) => ` ${GATE_NAMES[g.id]}: ${GATE_WORDS[g.state]}.`);
  return `${way}, through six checks. ${open.length < 6 ? open.length + ' of 6' : 'All six'} pass.${said.join('')}${ends}${other ? ' The changed terms give another address, which nothing was paid to.' : ''}`;
}
