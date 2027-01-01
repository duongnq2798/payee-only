// The camera over the chain: every shot holds its things whole and keeps clear of the text, whatever the window, and one
// place of the page gives one picture.
import { describe, expect, test } from 'vitest';
import { blockAt, cameraOf, ending, everything, filmOf, gateAt, keysOf, passed, type Block, type Frame, type Room, type Shot } from '../../../src/landing/stage/camera.ts';
import { GATES, HOME, type Vec } from '../../../src/landing/stage/world.ts';

/** About what the style sheet gives at these windows: the heading, and the lines of the checks. */
const ROOMS: ReadonlyArray<[name: string, room: Room]> = [
  ['1440 by 900', { w: 1440, h: 900, top: 85, side: 88, texts: [[88, 110, 640, 290], [88, 310, 460, 470]] }],
  ['1920 by 1080', { w: 1920, h: 1080, top: 85, side: 320, texts: [[320, 120, 900, 320], [320, 340, 760, 500]] }],
  ['1024 by 768', { w: 1024, h: 768, top: 85, side: 62, texts: [[62, 100, 500, 240], [62, 250, 400, 400]] }],
  ['768 by 1024', { w: 768, h: 1024, top: 77, side: 39, texts: [[39, 90, 480, 240], [39, 250, 729, 390]] }],
  ['390 by 844', { w: 390, h: 844, top: 76, side: 16, texts: [[16, 80, 300, 170], [16, 180, 374, 310]] }],
  ['320 by 640', { w: 320, h: 640, top: 76, side: 16, texts: [[16, 80, 260, 160], [16, 170, 304, 300]] }],
];
const cornersOf = ([x0, x1, high, z0, z1]: Block): Vec[] => [x0, x1].flatMap((x) => [0, high].flatMap((y) => [z0, z1].map((z): Vec => [x, y, z])));
const seen = (shot: Shot, things: readonly Block[]) => things.flatMap(cornersOf).map(cameraOf(shot));
const over = ([x, y]: readonly [number, number], [x0, y0, x1, y1]: Frame): boolean => x > x0 && x < x1 && y > y0 && y < y1;

describe.each(ROOMS)('at %s', (_, room) => {
  const keys = keysOf(room);
  const film = (at: number) => filmOf(keys, at);
  test.each([['all gates and both addresses, before the checks', 0.1, everything], ['the address', 0.72, [blockAt(HOME)]], ['the address, the last gate and the payee', 1, ending]] as const)('%s: whole in the window, and clear of the text', (_name, at, things) => {
    for (const p of seen(film(at).shot, things)) {
      expect(p[0]).toBeGreaterThanOrEqual(room.side - 2);
      expect(p[0]).toBeLessThanOrEqual(room.w - room.side + 2);
      expect(p[1]).toBeGreaterThanOrEqual(room.top - 2);
      expect(p[1]).toBeLessThanOrEqual(room.h);
      expect(room.texts.some((t) => over(p, t))).toBe(false);
    }
  });
  test('each gate is whole in the window when the payment comes through it', () => {
    for (const i of [1, 2, 3, 4]) {
      const at = Array.from({ length: 1000 }, (_x, k) => k / 1000).find((k) => film(k).stop > (GATES[i] as number)) as number;
      for (const [x, y] of seen(film(at).shot, [gateAt(i)])) expect([x > 0 && x < room.w, y > room.top && y < room.h]).toEqual([true, true]);
      expect(film(at).stand[i]).toBe(1);
    }
  });
  test('the first shot stands from before the scene is pinned', () => expect(film(-0.5).shot).toEqual(film(0.1).shot));
  test('nothing jumps: between two hundredths of the scene a thing moves by less than a sixth of the window', () => {
    let before = seen(film(0).shot, [blockAt(HOME)]);
    for (let at = 0.01; at <= 1; at += 0.01) {
      const now = seen(film(at).shot, [blockAt(HOME)]);
      now.forEach(([x, y], i) => expect(Math.hypot(x - before[i]![0], y - before[i]![1])).toBeLessThan(Math.max(room.w, room.h) / 6));
      before = now;
    }
  });
});

describe('the payment', () => {
  const keys = keysOf(ROOMS[0]![1]);
  const stops = Array.from({ length: 161 }, (_, i) => filmOf(keys, i / 100 - 0.6).stop);
  test('only goes on, through one gate after the other, to the payee', () => {
    expect(stops.every((x, i) => i === 0 || x >= (stops[i - 1] as number))).toBe(true);
    expect([...new Set(stops.map(passed))]).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
  test('waits at the address, between the fifth check and the last', () => {
    for (const at of [0.655, 0.72, 0.785]) expect([passed(filmOf(keys, at).stop), filmOf(keys, at).stop > HOME.x]).toEqual([5, true]);
  });
});
