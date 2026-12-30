// The blocks that rise and sink beside the way on the landing page.
import { expect, test } from 'vitest';
import { calmAt, riseOf } from '../../src/path/alive.ts';
import { CELL, WIDE, cameraOf, formOf, worldOf, type Block, type World } from '../../src/path/model.ts';

const worlds = [worldOf('wide'), worldOf('tall')];
const times = Array.from({ length: 1500 }, (_, i) => i * 170);
const beside = ({ blocks }: World): Block[] => blocks.filter((b) => Math.abs(Math.round(b.z / CELL + 0.5)) < 2);

test('the way and the rows beside it stand still: the stream and the gates are on them', () => {
  for (const world of worlds) {
    const still = beside(world);
    expect(still).toEqual(expect.arrayContaining([world.home, world.payee]));
    expect(times.every((t) => still.every((b) => riseOf(b, t) === 0))).toBe(true);
  }
});
test('it begins with the picture that stands there, without a jump', () => {
  for (const { blocks } of worlds) {
    expect(blocks.every((b) => riseOf(b, 0) === 0)).toBe(true);
    for (const b of blocks) for (const t of times) expect(Math.abs(riseOf(b, t + 33) - riseOf(b, t))).toBeLessThan(0.025);
  }
});
test('every other block moves, and none goes under the still one below it', () => {
  for (const world of worlds) {
    const still = new Set(beside(world));
    for (const b of world.blocks.filter((one) => !still.has(one))) {
      const all = times.map((t) => riseOf(b, t));
      expect(Math.min(...all)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...all)).toBeGreaterThan(0.2);
    }
  }
});
test('it is calm around the block of another address', () => {
  for (const { blocks, free } of worlds) {
    for (const other of free) {
      const risen = (b: Block): number => (b === other ? 1 : 0);
      const near = blocks.filter((b) => Math.hypot(b.x - other.x, b.z - other.z) < CELL * 1.1);
      expect(near.length).toBeGreaterThan(2);
      expect(near.every((b) => calmAt(b, free, risen) === 1 && times.every((t) => riseOf(b, t, 1) === 0))).toBe(true);
      expect(blocks.some((b) => calmAt(b, free, risen) === 0)).toBe(true);
    }
  }
});
test('from one other address to the next nothing jumps', () => {
  const { blocks, free } = worldOf('wide');
  const [a, b] = [free[0], free[1]] as [Block, Block];
  // One goes down while the next one comes up.
  const at = (k: number) => (one: Block): number => (one === a ? 1 - k : one === b ? k : 0);
  for (const block of blocks) for (let k = 0; k < 1; k += 0.05) expect(Math.abs(calmAt(block, free, at(k + 0.05)) - calmAt(block, free, at(k)))).toBeLessThan(0.16);
});
// The heights are those of landing.css.
test.each([[320, 216], [390, 192], [640, 416], [959, 416], [960, 352], [1024, 352], [WIDE - 1, 352], [WIDE, 720], [1440, 828], [2560, 816]])('at %i pixels no block leaves the picture', (width, height) => {
  const camera = cameraOf(formOf('hero', width), width, height);
  const highest = Math.min(...camera.world.blocks.flatMap((b) => times.map((t) => camera.at(b.x + CELL, b.high + riseOf(b, t), b.z)[1])));
  expect(highest).toBeGreaterThan(0);
});
