// The edge between dark and clear: where it is for a place of the page, and what it cuts.
import { describe, expect, test } from 'vitest';
import { OUT_LEFT, SLANT, TRAVEL, arrived, edgeAt, edgeOf, leaving, outRight, sideOf, sweep, type EdgePlan } from '../../../src/landing/stage/edge.ts';

const desk: EdgePlan = { w: 1440, h: 900, promise: 1020, leaves: 240, rest: 1010, whole: 620, stands: 2400, holds: 540 };
const phone: EdgePlan = { w: 390, h: 844, promise: 395, leaves: 330, rest: 396, whole: null, stands: 1680, holds: 372 };
const plans = [['a desk', desk], ['a phone', phone]] as const;
const path = (plan: EdgePlan): number[] => Array.from({ length: plan.stands + plan.holds + plan.h }, (_, at) => edgeOf(plan, at, at));

describe.each(plans)('on %s', (_, plan) => {
  const right = outRight(plan.w, plan.h);
  test('it begins at the request and goes up with the page', () => {
    expect(edgeOf(plan, 0, 0)).toBe(plan.promise);
    expect(edgeOf(plan, 100, 100)).toBe(plan.promise - 100 * SLANT);
  });
  test('it is outside between the two scenes: nothing of the clear ground is under the words of the second', () => {
    const gone = plan.leaves + TRAVEL.leave * plan.h;
    expect(leaving(plan, gone)).toBe(1);
    expect(edgeOf(plan, gone, gone)).toBeCloseTo(right);
    // The lower left corner of the clear side is where the edge meets the last line of the window.
    expect(edgeAt(right, plan.h)).toBeGreaterThan(plan.w);
  });
  test('it halts where the style sheet has its anchor, for a fifth of a window at least', () => {
    const stands = path(plan).filter((x) => Math.abs(x - plan.rest) < 0.5).length;
    expect(arrived(plan, plan.stands + TRAVEL.settle * plan.h)).toBe(1);
    expect(stands).toBeGreaterThanOrEqual(Math.floor(TRAVEL.halt * plan.h));
  });
  test('it goes out at the other side before the scene is let go', () => {
    const at = plan.stands + plan.holds + TRAVEL.go * plan.h;
    expect(edgeOf(plan, at, at)).toBe(OUT_LEFT);
  });
  test('it never jumps: from one pixel of the page to the next it moves by less than nine', () => {
    const all = path(plan);
    expect(Math.max(...all.slice(1).map((x, i) => Math.abs(x - (all[i] as number))))).toBeLessThan(9);
  });
  test('in the crossing it goes one way only', () => {
    const all = path(plan).slice(Math.ceil(plan.stands - TRAVEL.come * plan.h));
    expect(all.slice(1).every((x, i) => x <= (all[i] as number) + 1e-9)).toBe(true);
  });
});
test('with room for it, it halts a second time where the whole figure is seen', () => {
  expect(path(desk).filter((x) => x === desk.whole).length).toBeGreaterThan(50);
});
test('the movement starts and ends slowly, and is done', () => {
  expect([sweep(-1), sweep(0), sweep(1), sweep(2)]).toEqual([0, 0, 1, 1]);
  expect(sweep(0.5)).toBeCloseTo(0.5);
  expect(sweep(0.02)).toBeLessThan(0.01);
});

describe('what is cut of a box', () => {
  const cut = (side: 'clear' | 'dark', top: number) => sideOf(side, top, 100, 50, 200, 100);
  test('a box beside the edge is whole on its own side and away on the other one', () => {
    expect([cut('clear', 100), cut('dark', 100)]).toEqual(['none', 'inset(50%)']);
    expect([cut('clear', 400), cut('dark', 400)]).toEqual(['inset(50%)', 'none']);
  });
  test('both sides of one edge meet in the same line', () => {
    // At the upper side of the box the edge is at 200, at its lower one at 160: 100 and 60 from its left side.
    for (const shape of [cut('clear', 220), cut('dark', 220)]) expect(shape).toMatch(/^polygon\(100\.0px 0px,.*,60\.0px 100\.0px\)$/);
  });
});
