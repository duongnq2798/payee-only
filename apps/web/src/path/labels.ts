// The places of the labels. Each hangs on a thing of the picture by a thin line. None covers another one, a gate, the
// blocks of the payment, the stream, or what the page keeps clear, whatever the address and the width.
import { CELL, RAISED, abs, hypot, max, min, type Block, type Camera, type Gate, type GateId, type Scene, type Spot } from './model.ts';

export type LabelId = GateId | 'all' | 'zcash' | 'bnb' | 'home' | 'other';
export interface Size {
  id: LabelId;
  width: number;
  height: number;
}
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export interface Place {
  id: LabelId;
  box: Box;
  /** The line from the thing to the label. The text stands at either side of it. */
  lead: Box | null;
}

/** The gate that a narrow picture names: a closed one, one without a result, or the step that was reached last. */
export function toldOf(scene: Scene): Gate | null {
  if (!scene.home) return null;
  const { gates } = scene;
  const held = gates.find((g) => g.state === 'fail') ?? gates.find((g) => g.state === 'pending' || g.state === 'unavailable');
  return held ?? (gates.length === 6 ? null : (gates.findLast((g) => g.state === 'pass') ?? null));
}

/** From this width on there is room for the names of all gates and for both addresses. */
const BOTH = 900;
/** Which labels a scene has in this form. A narrow one has one gate and one address: those that matter now. */
export function labelsOf(scene: Scene, camera: Camera): LabelId[] {
  const told = toldOf(scene);
  const all = camera.form.world === 'wide';
  const gates: LabelId[] = all ? scene.gates.map((g) => g.id) : told ? [told.id] : scene.gates.length === 6 ? ['all'] : [];
  const home = scene.home && (all ? camera.width >= BOTH : !scene.other);
  return (['zcash', 'bnb', home && 'home', scene.other && 'other', ...gates] as const).filter((id) => !!id) as LabelId[];
}

/** A box of the world as it is seen: how far it reaches along five directions, its own and those of the page. */
type Solid = ReadonlyArray<readonly [dx: number, dy: number, from: number, to: number]>;
function solidOf(camera: Camera, [x0, x1]: readonly [number, number], [y0, y1]: readonly [number, number], [z0, z1]: readonly [number, number]): Solid {
  const [ox, oy] = camera.at(x0, y0, z0);
  const corners = [x0, x1].flatMap((x) => [y0, y1].flatMap((y) => [z0, z1].map((z) => camera.at(x, y, z))));
  const edges = [camera.at(x0 + 1, y0, z0), camera.at(x0, y0 + 1, z0), camera.at(x0, y0, z0 + 1)].map(([x, y]) => {
    const long = hypot(x - ox, y - oy);
    return [(oy - y) / long, (x - ox) / long] as const;
  });
  return [[1, 0] as const, [0, 1] as const, ...edges].map(([dx, dy]) => {
    const along = corners.map(([x, y]) => x * dx + y * dy);
    return [dx, dy, min(...along), max(...along)];
  });
}
const ofBlock = (camera: Camera, b: Block, high = RAISED): Solid => solidOf(camera, [b.x + 0.05, b.x + CELL - 0.05], [0, high], [b.z + 0.05, b.z + CELL - 0.05]);
export const ofGate = (camera: Camera, x: number): Solid => {
  const { half, high, deep } = camera.world.plan.gate;
  const y = camera.world.way(x) - 0.02;
  return solidOf(camera, [x - deep, x + deep], [y, y + high], [-half, half]);
};

/** Whether a box comes nearer to a solid than `room`. Two such shapes are apart only when they are along one of these directions. */
export function meets(solid: Solid, { left, top, right, bottom }: Box, room = 0): boolean {
  return solid.every(([dx, dy, from, to]) => {
    const middle = ((left + right) * dx + (top + bottom) * dy) / 2;
    const reach = ((right - left) * abs(dx) + (bottom - top) * abs(dy)) / 2 + room;
    return middle + reach > from && middle - reach < to;
  });
}
export const touch = (a: Box, b: Box, room = 0): boolean => a.left < b.right + room && b.left < a.right + room && a.top < b.bottom + room && b.top < a.bottom + room;

const ROOM = 6;
/** Between a line and its text. */
const GAP = 8;

interface Way extends Place {
  cost: number;
}
const way = ({ id, width, height }: Size, left: number, top: number, cost: number, line?: readonly [x: number, y: number]): Way => ({
  id,
  box: { left, right: left + width, top, bottom: top + height },
  lead: line ? { left: line[0] - 1, right: line[0] + 1, top: min(line[1], top + 3), bottom: max(line[1], top + height - 3) } : null,
  cost,
});
/** Over (`up`) or under a point. */
type Kind = (size: Size, point: Spot, up: boolean, extra: number) => Way[];
/** On lines of different lengths, at either side of the line. */
const hung: Kind = (size, [x, y], up, extra) => {
  const ways: Way[] = [];
  for (let long = 6; long <= 246; long += 12) {
    const top = up ? y - long - size.height : y + long;
    ways.push(way(size, x + GAP, top, long + extra, [x, y]), way(size, x - GAP - size.width, top, long + 10 + extra, [x, y]));
  }
  return ways;
};
/** Around the point, without a line. */
const around: Kind = (size, [x, y], up, extra) =>
  [10, 24, 38, 56, 80, 110].flatMap((dy) =>
    [0, -30, 30, -60, 60, -100, 100, -150, 150, -210, 210].map((dx) => way(size, x + dx - size.width / 2, up ? y - dy - size.height : y + dy, dy * 1.3 + abs(dx) * 0.7 + extra)),
  );

function waysOf(size: Size, { world, at }: Camera, scene: Scene): Way[] {
  const { pool: [px, pr], shore, cols, rows: [rows], gate } = world.plan;
  const { id } = size;
  /** What it costs to stand over the thing, and under it. */
  const both = (kind: Kind, over: Spot, under: Spot, up: number, down: number): Way[] => [...kind(size, over, true, up), ...kind(size, under, false, down)];
  const block = (b: Block, up: number, down: number): Way[] => both(hung, at(b.x + CELL / 2, RAISED, b.z + CELL / 2), at(b.x + CELL / 2, b.high, b.z + CELL), up, down);
  if (id === 'zcash') return both(around, at(px, pr * 0.9, 0), at(px - pr * 0.2, 0, pr), 50, 0);
  if (id === 'bnb') return both(around, at(shore + cols * CELL * 0.6, 0.9, (-rows - 0.5) * CELL), at(shore + cols * CELL * 0.45, 0, 3.4 * CELL), 0, 110);
  if (id === 'home') return block(world.home, 30, 0);
  if (id === 'other') return block(scene.other as Block, 0, 20);
  // The one name for all six hangs in their middle.
  const { x } = (scene.gates.find((g) => g.id === id) ?? scene.gates[2]) as Gate;
  const y = world.way(x) - 0.02;
  return both(hung, at(x, y + gate.high, 0), at(x, y, gate.half), 0, 24);
}

/** How many places are tried at most. The first way down gives a good answer already. */
const TRIES = 1200;
const LEFT_OUT = 5000;
const least = (ways: readonly Way[]): number => ways[0]?.cost ?? LEFT_OUT;

/** Whether two labels, with their lines, can stand at these places. */
const fits = (a: Way, b: Way): boolean => !touch(a.box, b.box, ROOM) && !(a.lead && touch(b.box, a.lead, 3)) && !(b.lead && touch(a.box, b.lead, 3));

/**
 * The best place for each label: short lines, over as few blocks as can be. `clear` is what the page itself has put over
 * the picture. A label without any place is left out; the tests hold that this never happens at the widths of the app.
 */
export function placesOf(sizes: readonly Size[], camera: Camera, scene: Scene, clear: readonly Box[] = []): readonly Place[] {
  const { world } = camera;
  const { pool: [px, pr] } = world.plan;
  const marks = [...scene.gates.map((g) => ofGate(camera, g.x)), ...[scene.home && world.home, world.payee, scene.other].flatMap((b) => (b ? [ofBlock(camera, b)] : []))];
  const xs = [world.start, ...scene.gates.map((g) => g.x), world.end];
  const stream = scene.home ? xs.slice(1).map((x, i) => {
    const from = xs[i] as number;
    return solidOf(camera, [from, x], [min(world.way(from), world.way(x)), 0.3], [-0.4, 0.4]);
  }) : [];
  const pool = solidOf(camera, [px - pr * 0.7, px + pr * 0.7], [0, pr * 0.62], [-pr * 0.7, pr * 0.7]);
  const field = world.blocks.filter((b) => b.far < 0.6).map((b) => ofBlock(camera, b, b.high));

  const ways = sizes.map((size) => {
    const left: Way[] = [];
    for (const w of waysOf(size, camera, scene)) {
      const { box, lead } = w;
      if (box.left < 5 || box.top < 4 || box.right > camera.width - 5 || box.bottom > camera.height - 4) continue;
      if (clear.some((c) => touch(c, box, ROOM * 2) || (lead && touch(c, lead, 2)))) continue;
      if (marks.some((m) => meets(m, box, ROOM)) || meets(pool, box, 0) || stream.some((s) => meets(s, box, 3))) continue;
      // The name of a chain stands on calm ground. Any other goes a little further for it.
      left.push({ ...w, cost: w.cost + field.filter((b) => meets(b, box)).length * (lead ? 16 : 60) });
    }
    return left.sort((a, b) => a.cost - b.cost);
  });

  // The label with the fewest places left goes first, and takes from the others what it covers.
  let best: readonly Way[] = [];
  let lowest = Infinity;
  let tries = 0;
  const go = (open: ReadonlyArray<readonly Way[]>, chosen: readonly Way[], cost: number): void => {
    if (cost + open.reduce((sum, w) => sum + least(w), 0) >= lowest) return;
    if (open.length === 0) {
      lowest = cost;
      best = chosen;
      return;
    }
    const next = open.reduce((a, b) => (b.length < a.length ? b : a));
    const others = open.filter((w) => w !== next);
    // Last what would leave another label without any place.
    const late: Array<() => void> = [];
    for (const w of next) {
      if (tries++ > TRIES && lowest < Infinity) break;
      const left = others.map((o) => o.filter((x) => fits(w, x)));
      const on = (): void => go(left, [...chosen, w], cost + w.cost);
      if (left.some((o, i) => o.length === 0 && (others[i] as readonly Way[]).length > 0)) late.push(on);
      else on();
    }
    for (const on of late) on();
    if (next.length === 0) go(others, chosen, cost + LEFT_OUT);
  };
  go(ways, [], 0);
  return best;
}
