// The chain as a small world on clear ground: x runs along the payment, z across it, y is up. The moving page has it as corners
// for the graphics card, built once; still.ts draws the same boxes as a file.

export type Vec = readonly [x: number, y: number, z: number];
/** Colours of the world, in the order in which the pen gets them. */
export const INKS = ['top', 'front', 'side', 'ink', 'post', 'gold', 'deep', 'line', 'ground'] as const;
export type Ink = (typeof INKS)[number];

export const GATE = { half: 1.12, high: 1.84, post: 0.27, beam: 0.47, deep: 0.17 } as const;
/** Five gates stand before the address, the last one between the address and the payee. */
export const GATES = [0, 2.05, 4.1, 6.15, 8.2, 13.6] as const;
const LOW = 0.1;
/** The slab with the amount and the address on it, and the one of the payee: of plaster like the chain, and gold once paid. */
export const HOME = { x: 9.35, z: -0.82, long: 2.9, wide: 1.64, high: 0.5 } as const;
export const PAYEE = { x: 15.3, z: -0.58, long: 1.9, wide: 1.16, high: 0.5 } as const;
/** Here BNB Chain begins. */
export const SHORE = 6.95;
const CELL = 1.06;
const NEVER = 999;

/** The payment: one band, straight, half as wide as this, at this height, in these two parts. */
export const WAY = 0.3;
export const WAY_HIGH = LOW + 0.03;
export const WAYS = [[-16, HOME.x + 0.1], [HOME.x + HOME.long - 0.1, PAYEE.x + 0.1]] as const;

/** x y z, the other end x y z of a line, its side, then: ink, ink once the payment came, where that is, how far it fades into the
 *  ground; the middle of its box x y z, half of its size x y z, and 1 for a block of the ground. */
export const STRIDE = 18;
/** `once` of the payment itself, which ends where it has come to. */
export const RUNS = -2;
/** `far` of the first gate, which can go into the ground; the next one has one less. */
export const GATED = -1;

/** Only three sides of it are ever seen: the one to the reader, the one to the pool, and the upper one. */
export interface Box {
  x: readonly [from: number, to: number];
  y: readonly [from: number, to: number];
  z: readonly [from: number, to: number];
  inks: readonly [front: Ink, side: Ink, top: Ink];
  /** The inks once the payment has come to the place `at`. */
  paid: readonly [front: Ink, side: Ink, top: Ink];
  at: number;
  /** The ink of its lines, and whether the upper side has one all around. */
  edge: Ink;
  ring: boolean;
  far: number;
}

/** A block of the chain, and nothing that stands on it. */
const isGround = (box: Box): boolean => box.edge === 'line';

const gateOf = (x: number, i: number): Box[] => {
  const { half, high, post, beam, deep } = GATE;
  const plain = ['post', 'ink', 'post'] as const;
  const part = { x: [x - deep, x + deep], at: x, far: GATED - i, inks: plain, edge: 'ink' } as const;
  // Legs and beam have the same dark line on their sides: one outline, without a step where they meet.
  const legs = [-half, half - post].map((z): Box => ({ ...part, y: [x > SHORE ? LOW : 0, high - beam], z: [z, z + post], paid: plain, ring: false }));
  return [...legs, { ...part, y: [high - beam, high], z: [-half, half], paid: ['post', 'ink', 'gold'], ring: true }];
};

export function boxesOf(): Box[] {
  const out: Box[] = [];
  // Always the same numbers.
  let seed = 41;
  const random = (): number => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let row = -3; row <= 3; row++) {
    for (let col = 0; col < 11; col++) {
      const r = random();
      const [x, z] = [SHORE + col * CELL, row * CELL];
      // Ragged at its ends, and lower to the reader: nothing stands before the way.
      const away = Math.max(0, Math.abs(row) - 1);
      if (away && r < 0.14) continue;
      // Behind the way it begins late: the text stands there.
      if (row < 0 ? col < ([0, 3, 7, 8][-row] ?? 0) : away && col < away) continue;
      const high = Math.abs(row) < 2 ? LOW : row > 0 ? LOW * (1 - 0.4 * away) : 0.16 + r * r * 0.34 * away;
      const g = 0.045;
      const inks = ['front', 'side', 'top'] as const;
      out.push({ x: [x + g, x + CELL - g], y: [-0.34, high], z: [z - CELL / 2 + g, z + CELL / 2 - g], inks, paid: inks, at: NEVER, edge: 'line', ring: true, far: away === 2 ? 0.45 : 0 });
    }
  }
  for (const b of [HOME, PAYEE]) {
    out.push({ x: [b.x, b.x + b.long], y: [LOW, b.high], z: [b.z, b.z + b.wide], inks: ['front', 'side', 'top'], paid: ['deep', 'deep', 'gold'], at: b.x - 0.1, edge: 'ink', ring: true, far: 0 });
  }
  return [...out, ...GATES.flatMap(gateOf)];
}

/** The three sides of a box that are seen, each around its corners, and its lines from end to end. */
export function sidesOf({ x: [x0, x1], y: [y0, y1], z: [z0, z1], ring }: Box): { faces: readonly (readonly Vec[])[]; lines: ReadonlyArray<readonly [Vec, Vec]> } {
  const rim: readonly Vec[] = [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]];
  return {
    faces: [
      [[x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1]],
      [[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]],
      rim,
    ],
    lines: [
      ...(ring ? rim.map((p, n) => [p, rim[(n + 1) % 4] as Vec] as const) : []),
      ...([[x0, z0], [x0, z1], [x1, z1]] as const).map(([x, z]) => [[x, y1, z], [x, y0, z]] as const),
    ],
  };
}

export function buildWorld(): Float32Array<ArrayBuffer> {
  const out: number[] = [];
  let place: readonly number[] = [0, 0, 0, 0, 0, 0, 0];
  const ink = (i: Ink): number => INKS.indexOf(i);
  const face = (corners: readonly Vec[], look: readonly number[]): void => {
    for (const i of [0, 1, 2, 0, 2, 3]) out.push(...(corners[i] as Vec), ...(corners[i] as Vec), 0, ...look, ...place);
  };
  const line = (a: Vec, b: Vec, look: readonly number[]): void => {
    for (const [p, q, side] of [[a, b, 1], [b, a, -1], [a, b, -1], [a, b, -1], [b, a, -1], [b, a, 1]] as const) out.push(...p, ...q, side, ...look, ...place);
  };
  for (const box of boxesOf()) {
    const { faces, lines } = sidesOf(box);
    const all = [box.x, box.y, box.z];
    place = [...all.map(([a, b]) => (a + b) / 2), ...all.map(([a, b]) => (b - a) / 2), isGround(box) ? 1 : 0];
    faces.forEach((corners, i) => face(corners, [ink(box.inks[i] as Ink), ink(box.paid[i] as Ink), box.at, box.far]));
    for (const [a, b] of lines) line(a, b, [ink(box.edge), ink(box.edge), box.at, box.far]);
  }
  place = [0, 0, 0, 0, 0, 0, 0];
  for (const [from, to] of WAYS) {
    face([[from, WAY_HIGH, -WAY], [to, WAY_HIGH, -WAY], [to, WAY_HIGH, WAY], [from, WAY_HIGH, WAY]], [ink('gold'), RUNS, NEVER, 0]);
    for (const z of [-WAY, WAY]) line([from, WAY_HIGH, z], [to, WAY_HIGH, z], [ink('ink'), RUNS, NEVER, 0]);
  }
  return new Float32Array(out);
}
