// A window with only what a test gives it.
import type { BrowserWindow } from '../../src/browser/index.js';

export type FakeWindow = BrowserWindow & { fire(type: string, fields?: object): void };

export function fakeWindow(parts: object = {}): FakeWindow {
  const win = new EventTarget() as unknown as FakeWindow;
  const own = { fire: (type: string, fields: object = {}) => win.dispatchEvent(Object.assign(new Event(type), fields)) };
  return Object.assign(win, own, parts);
}

/** localStorage with room for `room` characters. */
export function fakeLocalStorage(room = Infinity): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem(k: string, v: string) {
      if (v.length > room) throw new Error('the storage is full');
      map.set(k, v);
    },
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
  };
}
