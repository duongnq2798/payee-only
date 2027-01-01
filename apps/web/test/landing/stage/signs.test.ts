// What stands written in the world: there only when it can be read, whole, and never before its thing is there.
import { describe, expect, test } from 'vitest';
import { cameraOf, filmOf, keysOf, type Room } from '../../../src/landing/stage/camera.ts';
import { insideBy, layOn, placeSigns } from '../../../src/landing/stage/signs.ts';
import { GATES } from '../../../src/landing/stage/world.ts';

const DESK: Room = { w: 1440, h: 900, top: 85, side: 88, texts: [[88, 110, 640, 290], [88, 310, 460, 470]] };
const SMALL: Room = { w: 320, h: 640, top: 76, side: 16, texts: [[16, 80, 260, 160], [16, 170, 304, 300]] };
const IDS = [...GATES.keys(), 'home', 'payee'].map(String);

/** As much of an element as placeSigns touches. */
function signs() {
  const all = IDS.map((id) => {
    const marks = new Set<string>();
    return { id, marks, el: { dataset: { sign: id }, style: {} as Record<string, string>, toggleAttribute: (name: string, on: boolean) => void (on ? marks.add(name) : marks.delete(name)) } };
  });
  return {
    place: (room: Room, at: number | null, down = 0) => placeSigns(all.map((s) => s.el as unknown as HTMLElement), at === null ? null : filmOf(keysOf(room), at), down, room.top - 12, room.w, room.h),
    on: () => all.filter((s) => s.marks.has('data-on')).map((s) => s.id),
    style: (id: string) => all.find((s) => s.id === id)!.el.style,
  };
}

describe('a name on a gate', () => {
  test('is laid down with letters as large as the camera makes them', () => {
    const camera = cameraOf(filmOf(keysOf(DESK), 0.3).shot);
    expect(layOn('1', camera).transform).toMatch(/^matrix\((-?[\d.]+,){5}-?[\d.]+\)$/);
    expect(layOn('1', camera).size).toBeGreaterThan(layOn('1', cameraOf(filmOf(keysOf(DESK), 0.1).shot)).size);
  });
  test('is there only from nine pixels on: not in the first shot of a narrow window, and there where the payment comes through', () => {
    const narrow = signs();
    narrow.place(SMALL, 0.1);
    expect(narrow.on()).toEqual([]);
    narrow.place(SMALL, 0.3);
    expect(narrow.on()).toContain('1');
    for (const room of [DESK, SMALL]) {
      for (let at = 0; at <= 1; at += 0.02) {
        const { shot } = filmOf(keysOf(room), at);
        const now = signs();
        now.place(room, at);
        for (const id of now.on().filter((name) => /^\d$/.test(name))) expect(layOn(id, cameraOf(shot)).size).toBeGreaterThan(9);
      }
    }
  });
  test('is there only as a whole, and only on a gate that stands whole', () => {
    for (let at = 0; at <= 1; at += 0.02) {
      const now = signs();
      now.place(DESK, at);
      const film = filmOf(keysOf(DESK), at);
      const camera = cameraOf(film.shot);
      for (const id of now.on().filter((name) => /^\d$/.test(name))) expect(film.stand[Number(id)]).toBe(1);
      for (const id of now.on().filter((name) => /^\d$/.test(name))) expect(insideBy(id, camera, DESK.w, DESK.h, DESK.top - 12)).toBeGreaterThan(0);
    }
  });
});
describe('the address', () => {
  test('has its writing with the gold, and not before', () => {
    const now = signs();
    now.place(DESK, 0.5);
    expect(now.on()).not.toContain('home');
    now.place(DESK, 0.72);
    expect(now.on()).toContain('home');
  });
  test('keeps it while the scene goes out of the window: the same line cuts both', () => {
    const now = signs();
    now.place(DESK, 1, -300);
    expect(now.on()).toEqual(expect.arrayContaining(['home', 'payee']));
  });
  test('and the payee has its own at the end', () => {
    const now = signs();
    now.place(DESK, 1);
    expect(now.on()).toEqual(expect.arrayContaining(['home', 'payee']));
  });
});
test('without a world in the window nothing is written, also when it was before', () => {
  const now = signs();
  now.place(DESK, 0.3);
  expect(now.on().length).toBeGreaterThan(0);
  now.place(DESK, 0.3, 900);
  expect(now.on()).toEqual([]);
  now.place(DESK, null);
  expect(now.on()).toEqual([]);
});
