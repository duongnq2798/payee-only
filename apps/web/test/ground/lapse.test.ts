import type { Clock } from '@payeeonly/session';
import { beforeEach, describe, expect, test } from 'vitest';
import { lapseClock, type LapseClock } from '../../src/ground/lapse.ts';

/** A clock that stands still until the test moves it, and the simulated time beside it: what `advance` of the simulation moves. */
let base: Clock & { pass(ms: number): void };
let clock: LapseClock;
let said: string[];
const timer = (name: string, ms: number): (() => void) => clock.after(ms, () => void said.push(name));

beforeEach(() => {
  let now = 1_000;
  let timers: { due: number; fn: () => void }[] = [];
  base = {
    now: () => now,
    after(ms, fn) {
      const t = { due: now + ms, fn };
      timers.push(t);
      return () => void (timers = timers.filter((x) => x !== t));
    },
    pass(ms) {
      now += ms;
      for (const t of [...timers].sort((a, b) => a.due - b.due)) {
        if (t.due > now || !timers.includes(t)) continue;
        timers = timers.filter((x) => x !== t);
        t.fn();
      }
    },
  };
  clock = lapseClock(base);
  said = [];
});

describe('without a skip', () => {
  test('it is the clock below: the same time, and every timer once', () => {
    timer('a', 100);
    base.pass(99);
    expect([clock.now(), said]).toEqual([1_099, []]);
    base.pass(1);
    base.pass(1_000);
    expect(said).toEqual(['a']);
  });
  test('a timer that was stopped does not run', () => {
    timer('a', 100)();
    base.pass(1_000);
    expect(said).toEqual([]);
  });
});

describe('a skip', () => {
  test('runs what is due by then, in the order of the time, and leaves the rest', () => {
    timer('late', 5_000);
    timer('second', 200);
    timer('first', 100);
    clock.skip(1_000);
    expect(said).toEqual(['first', 'second']);
    base.pass(3_999);
    expect(said).toEqual(['first', 'second']);
    base.pass(1);
    expect(said).toEqual(['first', 'second', 'late']);
  });
  test('says nothing about the time: the world that is moved does that', () => {
    clock.skip(1_000);
    expect(clock.now()).toBe(1_000);
  });
  test('a timer that is set by a timer of the same skip waits its own time from there', () => {
    clock.after(100, () => void timer('next', 500));
    clock.skip(1_000);
    expect(said).toEqual([]);
    base.pass(500);
    expect(said).toEqual(['next']);
  });
  test('a timer can stop another one that is due in the same skip', () => {
    const stop = timer('b', 200);
    clock.after(100, stop);
    clock.skip(1_000);
    expect(said).toEqual([]);
  });
  test('many small ones together reach as far as a large one', () => {
    timer('a', 1_000);
    for (let i = 0; i < 9; i++) clock.skip(100);
    expect(said).toEqual([]);
    clock.skip(100);
    expect(said).toEqual(['a']);
  });
});
