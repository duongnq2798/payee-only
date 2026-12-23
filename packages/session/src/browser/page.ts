// What the browser itself gives: storage, locks between tabs, clock, visibility.
import type { Clock, Page, Store, TabLocks } from '../ports.js';
import { AppError } from '../rules.js';

export type BrowserWindow = Window & typeof globalThis;

/** Every call goes to the browser as it is: one that is refused (blocked storage, a full one) throws. */
export function browserStore(win: BrowserWindow): Store {
  return {
    get: (key) => win.localStorage.getItem(key),
    set: (key, value) => win.localStorage.setItem(key, value),
    remove: (key) => win.localStorage.removeItem(key),
    keys: () => Array.from({ length: win.localStorage.length }, (_, i) => win.localStorage.key(i)).filter((k) => k !== null),
    onChange(listener) {
      const l = (e: StorageEvent): void => {
        if (e.storageArea === null || e.storageArea === win.localStorage) listener(e.key);
      };
      win.addEventListener('storage', l);
      return () => win.removeEventListener('storage', l);
    },
  };
}

export function browserTabs(win: BrowserWindow): TabLocks {
  const locks = (): LockManager | undefined => win.navigator.locks;
  return {
    available: locks() !== undefined,
    async run(name, work) {
      const manager = locks();
      if (!manager) throw new AppError('this browser cannot keep two tabs apart');
      return manager.request(name, { ifAvailable: true }, async (lock) => (lock ? { held: true as const, value: await work() } : { held: false as const }));
    },
    // Without a lock manager no tab can hold a lock.
    isHeld: async (name) => (await locks()?.query())?.held?.some((l) => l.name === name) ?? false,
  };
}

/** The longest wait a browser timer takes; a longer one would fire at once. */
const LONGEST_TIMER = 2 ** 31 - 1;

export function browserClock(win: BrowserWindow): Clock {
  return {
    now: () => Date.now(),
    after(ms, fn) {
      let left = ms;
      let timer: number;
      const arm = (): void => {
        const part = Math.min(left, LONGEST_TIMER);
        left -= part;
        timer = win.setTimeout(() => (left > 0 ? arm() : fn()), part);
      };
      arm();
      return () => win.clearTimeout(timer);
    },
  };
}

export function browserPage(win: BrowserWindow): Page {
  const { document: doc } = win;
  const visible = (): boolean => doc.visibilityState === 'visible';
  return {
    visible,
    onVisible(listener) {
      const l = (): void => {
        if (visible()) listener();
      };
      doc.addEventListener('visibilitychange', l);
      return () => doc.removeEventListener('visibilitychange', l);
    },
    origin: win.location.origin,
  };
}
