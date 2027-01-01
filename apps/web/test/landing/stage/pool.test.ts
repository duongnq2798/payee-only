import { describe, expect, test } from 'vitest';
import { poolsAt, type PoolPlan } from '../../../src/landing/stage/pool.ts';

const WIDE: PoolPlan = { h: 900, spots: [{ x: 300, y: 880, r: 210 }, { x: 1300, y: 1650, r: 500 }, { x: -100, y: 800, r: 420 }], between: null };
const HIGH: PoolPlan = { h: 844, spots: [{ x: 40, y: 800, r: 165 }, { x: 200, y: 1600, r: 220 }, { x: -100, y: 680, r: 150 }], between: { x: 195, y: 1000, r: 180 } };
/** The way from the first scene to the third, a window and a half of scrolling. */
const WAY = Array.from({ length: 101 }, (_, i) => i / 100);
const along = (plan: PoolPlan) => WAY.map((on) => poolsAt(plan, Math.min(1, on * 1.6), on, on * 1.5 * plan.h, (1 - on) * plan.h));

describe('the pool on its way through three scenes', () => {
  test('begins where the first scene has it, and ends in the third', () => {
    for (const plan of [WIDE, HIGH]) {
      const [first] = poolsAt(plan, 0, 0, 0, plan.h);
      expect(first).toMatchObject(plan.spots[0]);
      const [last] = poolsAt(plan, 1, 1, 1.5 * plan.h, 0);
      expect([last.x, last.r]).toEqual([plan.spots[2].x, plan.spots[2].r]);
    }
  });
  test('is always in the window: one of the two at least', () => {
    for (const plan of [WIDE, HIGH]) for (const pools of along(plan)) expect(pools.some((p) => p && p.y - p.r < plan.h && p.y > 0)).toBe(true);
  });
  test('the payment leaves the same pool from step to step: it does not jump', () => {
    const wide = along(WIDE).map(([p]) => p);
    wide.slice(1).forEach((p, i) => expect(Math.hypot(p.x - wide[i]!.x, p.y - wide[i]!.y)).toBeLessThan(WIDE.h / 6));
  });
  test('there is a second one in a high window only', () => {
    expect(poolsAt(WIDE, 0.5, 0.3, 300, 600)[1]).toBeNull();
    expect(poolsAt(HIGH, 0.5, 0.3, 300, 600)[1]).not.toBeNull();
  });
});
