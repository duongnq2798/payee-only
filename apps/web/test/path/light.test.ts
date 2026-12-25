// What moves in the picture: it comes to where it belongs, in time, and a change half way turns it around without a jump.
import { describe, expect, test } from 'vitest';
import { lightOf } from '../../src/path/light.ts';
import { CHECK_GATES, sceneOf, worldOf, type GateState, type PathState } from '../../src/path/model.ts';

const PAID = '0x743d35Cc6634C0532925a3b844Bc454e44387F6a';
const OTHER = '0x24661111111111111111111111111111111102A2';
const world = worldOf('wide');
const all = (state: GateState) => Object.fromEntries(CHECK_GATES.map((id) => [id, state]));
const good = sceneOf({ address: PAID, paidTo: PAID, checks: all('pass') }, world);
const broken = sceneOf({ address: OTHER, paidTo: PAID, checks: { ...all('pass'), route: 'fail', 'bnb-transfer': 'fail', settlement: 'pending' } }, world);
const route = broken.gates[3] as (typeof broken.gates)[number];
const xs = Array.from({ length: 200 }, (_, i) => world.start + ((world.end - world.start) * i) / 199);

/** Everything that can be seen to move, as numbers between 0 and 1. */
const seen = (light: ReturnType<typeof lightOf>): number[] => [...xs.map(light.at), light.shut(route), light.pile(), broken.other ? light.risen(broken.other) : 0];
function run(light: ReturnType<typeof lightOf>, until: number, step = 16): { ms: number; jump: number } {
  let ms = 0;
  let jump = 0;
  let before = seen(light);
  while (ms < until && light.pass(step)) {
    ms += step;
    const now = seen(light);
    jump = Math.max(jump, ...now.map((n, i) => Math.abs(n - (before[i] as number))));
    before = now;
  }
  return { ms, jump };
}

test('the light runs the whole way in at most 1.4 s, from the pool to the payee', () => {
  const light = lightOf(world);
  light.aim(good, 1250);
  run(light, 300);
  expect(light.at(world.start)).toBe(1);
  expect(light.at(world.end)).toBe(0);
  run(light, 1100);
  expect(xs.every((x) => light.at(x) === 1)).toBe(true);
});
test('a change shuts the gate, puts out what lies behind it, and raises the other block', () => {
  const light = lightOf(world);
  light.aim(good, 0);
  light.settle();
  light.aim(broken, 500);
  run(light, 200);
  // It goes out from the gate on.
  expect(light.at(route.x + 0.8)).toBeLessThan(light.at(world.end - 0.2));
  run(light, 400);
  expect(light.at(world.end)).toBe(0);
  expect(light.at(route.x - 0.6)).toBe(1);
  expect(light.shut(route)).toBeGreaterThan(0.98);
  expect(light.risen(broken.other as NonNullable<typeof broken.other>)).toBeGreaterThan(0.98);
});
test('a second change half way turns it around from where it is', () => {
  const light = lightOf(world);
  light.aim(good, 0);
  light.settle();
  light.aim(broken, 500);
  const there = run(light, 250);
  const before = seen(light);
  light.aim(good, 500);
  expect(seen(light)).toEqual(before);
  const back = run(light, 5000);
  expect(Math.max(there.jump, back.jump)).toBeLessThan(0.18);
  expect(seen(light)).toEqual([...xs.map(() => 1), 0, 0, 0]);
});
test('then it rests: no time passes any more', () => {
  const light = lightOf(world);
  light.aim(broken, 500);
  expect(run(light, 5000).ms).toBeLessThan(1300);
  const flow = light.flow;
  expect(light.pass(1000)).toBe(false);
  expect(light.flow).toBe(flow);
});

test('a check that has passed is gold by itself, also behind the end of the light', () => {
  const scene = sceneOf({ address: PAID, paidTo: PAID, checks: { ...all('pass'), 'zcash-b': 'unavailable' } }, world);
  const light = lightOf(world);
  light.aim(scene, 0);
  light.settle();
  expect(scene.gates.map((g) => light.lit(g))).toEqual([1, 1, 0, 1, 1, 1]);
  expect(light.at(world.end)).toBe(0);
  // The source answers: the light goes on, and no gate behind it goes out for that.
  light.aim(good, 500);
  while (light.pass(16)) expect(good.gates.slice(3).map((g) => light.lit(g))).toEqual([1, 1, 1]);
  expect(light.at(world.end)).toBe(1);
});

describe('how far the light comes', () => {
  const stop = (state: PathState): number => sceneOf({ address: PAID, paidTo: PAID, ...state }, world).stop;
  test('by the five steps', () => {
    const stops = ([0, 1, 2, 3, 4, 5] as const).map((reach) => stop({ reach }));
    expect(stops[0]).toBe(-Infinity);
    expect(stops[5]).toBe(Infinity);
    expect(stops).toEqual([...stops].sort((a, b) => a - b));
    // Arrived, not settled: it lies on the block of the request.
    expect(stops[4]).toBeGreaterThan(world.home.x);
    expect(stops[4]).toBeLessThan(world.home.x + 1.08);
  });
  test('up to every gate that failed, whatever stands behind it', () => {
    for (const id of CHECK_GATES) {
      const before = (world.plan.gates[CHECK_GATES.indexOf(id)] as number) - world.plan.gate.deep;
      // Nothing was seen on BNB Chain then: the light touches none of its blocks.
      expect(stop({ checks: { ...all('pass'), [id]: 'fail' } }), id).toBeCloseTo(id === 'bnb-transfer' ? world.plan.shore : before);
    }
  });
  test('up to the first gate that has not passed, whatever stands behind it', () => {
    for (const id of CHECK_GATES.slice(0, 4)) {
      for (const state of ['unavailable', 'pending', 'waiting'] as const) {
        expect(stop({ checks: { ...all('pass'), [id]: state } }), `${id} ${state}`).toBeCloseTo((world.plan.gates[CHECK_GATES.indexOf(id)] as number) - world.plan.gate.deep);
      }
    }
  });
  test('nowhere, until one of the two Zcash sources has seen the payment leave the pool', () => {
    expect(stop({ checks: { terms: 'pass' } })).toBe(-Infinity);
    expect(stop({ checks: { ...all('unavailable'), terms: 'pass' } })).toBe(-Infinity);
    // A payment from transparent funds: both sources refuse it.
    expect(stop({ checks: { ...all('pass'), 'zcash-a': 'fail', 'zcash-b': 'fail' } })).toBe(-Infinity);
  });
  test('not onto BNB Chain, while nothing has arrived there, and to no further step once a payment has ended', () => {
    expect(stop({ reach: 3 })).toBeLessThanOrEqual(world.plan.shore);
    const refunded = sceneOf({ address: PAID, paidTo: PAID, reach: 3, ended: true }, world);
    expect(refunded.stop).toBeLessThanOrEqual(world.plan.shore);
    expect(refunded.shut?.id).toBe('delivered');
    const light = lightOf(world);
    light.aim(refunded, 0);
    light.settle();
    // It went back. Nothing lies before the closed gate on BNB Chain.
    expect(light.pile()).toBe(0);
  });
  test('nowhere, while nothing is paid', () => expect(sceneOf({ address: PAID, checks: all('pass') }, world).stop).toBe(-Infinity));
});
