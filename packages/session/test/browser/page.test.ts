import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserPorts } from '../../src/browser/index.js';
import { browserClock, browserPage, browserStore, browserTabs } from '../../src/browser/page.js';
import { payerPorts } from '../../src/browser/payer.js';
import { receiptPorts } from '../../src/browser/receipt.js';
import { sourcePorts } from '../../src/browser/sources.js';
import type { Ports } from '../../src/ports.js';
import { settled } from '../clock.js';
import { fakeLocalStorage, fakeWindow } from './fakes.js';

/** One lock manager for all tabs of a browser. */
function fakeLocks() {
  const held = new Set<string>();
  return {
    async request(name: string, o: { ifAvailable?: boolean }, work: (lock: object | null) => Promise<unknown>) {
      if (!o.ifAvailable) throw new Error('would wait');
      if (held.has(name)) return work(null);
      held.add(name);
      return work({}).finally(() => held.delete(name));
    },
    query: async () => ({ held: [...held].map((name) => ({ name })) }),
  };
}

describe('the storage', () => {
  it('M1 throws when a value cannot be stored', () => {
    const store = browserStore(fakeWindow({ localStorage: fakeLocalStorage(5) }));
    store.set('a', '12345');
    expect(() => store.set('b', '123456')).toThrow('full');
    expect([store.get('a'), store.get('b'), store.keys()]).toEqual(['12345', null, ['a']]);
    store.remove('a');
    expect(store.keys()).toEqual([]);
  });
  it('tells about changes of another tab, not about the session storage', () => {
    const localStorage = fakeLocalStorage();
    const win = fakeWindow({ localStorage });
    const seen: Array<string | null> = [];
    const stop = browserStore(win).onChange((k) => seen.push(k));
    win.fire('storage', { key: 'a', storageArea: localStorage });
    win.fire('storage', { key: 'b', storageArea: fakeLocalStorage() });
    win.fire('storage', { key: null, storageArea: localStorage });
    stop();
    win.fire('storage', { key: 'c', storageArea: localStorage });
    expect(seen).toEqual(['a', null]);
  });
});

describe('the locks', () => {
  it('M10 a second tab does not wait: it is told at once that the lock is held', async () => {
    const locks = fakeLocks();
    const [one, two] = [0, 1].map(() => browserTabs(fakeWindow({ navigator: { locks } })));
    let done = (): void => {};
    const first = one!.run('pay', () => new Promise<string>((r) => (done = () => r('paid'))));
    expect(await two!.run('pay', async () => 'second')).toEqual({ held: false });
    expect([await two!.isHeld('pay'), await two!.isHeld('other')]).toEqual([true, false]);
    done();
    expect(await first).toEqual({ held: true, value: 'paid' });
    expect(await two!.run('pay', async () => 'second')).toEqual({ held: true, value: 'second' });
  });
  it('M10 nothing runs in a browser without locks', async () => {
    const tabs = browserTabs(fakeWindow({ navigator: {} }));
    expect([tabs.available, browserTabs(fakeWindow({ navigator: { locks: fakeLocks() } })).available]).toEqual([false, true]);
    const work = vi.fn(async () => {});
    await expect(tabs.run('pay', work)).rejects.toThrow('two tabs');
    expect(work).not.toHaveBeenCalled();
    expect(await tabs.isHeld('pay')).toBe(false);
  });
});

it('a wait longer than a browser timer does not end at once', () => {
  const set: Array<{ ms: number; fn: () => void }> = [];
  const cleared: number[] = [];
  const clock = browserClock(fakeWindow({ setTimeout: (fn: () => void, ms: number) => set.push({ ms, fn }), clearTimeout: (id: number) => cleared.push(id) }));
  let called = 0;
  const stop = clock.after(2 ** 31 + 1000, () => called++);
  expect(set.map((t) => t.ms)).toEqual([2 ** 31 - 1]);
  set[0]!.fn();
  expect([called, set[1]?.ms]).toEqual([0, 1001]);
  set[1]!.fn();
  expect(called).toBe(1);
  stop();
  expect(cleared).toEqual([2]);
});

it('tells when the page becomes visible, not when it is hidden', () => {
  const document = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
  const page = browserPage(fakeWindow({ document, location: { origin: 'https://pay.example' } }));
  let seen = 0;
  const stop = page.onVisible(() => seen++);
  document.dispatchEvent(new Event('visibilitychange'));
  expect([page.visible(), seen, page.origin]).toEqual([false, 0, 'https://pay.example']);
  document.visibilityState = 'visible';
  document.dispatchEvent(new Event('visibilitychange'));
  stop();
  document.dispatchEvent(new Event('visibilitychange'));
  expect([page.visible(), seen]).toEqual([true, 1]);
});

describe('the real ports', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('load without a window, ask nobody anything when they are made, and are all of them in three parts', async () => {
    expect(typeof window).toBe('undefined');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const win = fakeWindow({ fetch, crypto: globalThis.crypto, localStorage: fakeLocalStorage(), navigator: { locks: fakeLocks() }, location: { origin: 'https://pay.example' }, document });
    const ports: Ports = { ...browserPorts(win), ...sourcePorts(win), ...payerPorts(win) };
    await settled();
    expect(fetch).not.toHaveBeenCalled();
    expect(ports.simulated).toBe(false);
    expect(ports.zcash.map((z) => z.name)).toEqual(['zecblock', 'blockchair', 'chainsafe-lightwalletd']);
    const salts = [ports.salt(), ports.salt()];
    for (const s of salts) expect(s).toMatch(/^0x[0-9a-f]{64}$/);
    expect(salts[0]).not.toBe(salts[1]);
  });
  it('a receipt has nodes of several operators besides, asks nobody when they are made, and each one is asked at its own address', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request) => { urls.push(new URL(url instanceof Request ? url.url : url).hostname); return new Response('{"jsonrpc":"2.0","id":1,"result":"0x38"}', { headers: { 'content-type': 'application/json' } }); }));
    const { bnbNodes = [], zcash } = receiptPorts(fakeWindow({ fetch }));
    await settled();
    expect([urls, zcash.length]).toEqual([[], 3]);
    expect(bnbNodes.map((n) => n.operator)).toEqual(['bnbchain.org', 'pocket.network', 'publicnode.com', 'blockmachine.io']);
    for (const n of bnbNodes) expect(await n.read.getChainId()).toBe(56);
    expect(urls).toEqual(['bsc-dataseed.bnbchain.org', 'bsc.api.pocket.network', 'bsc-rpc.publicnode.com', 'rpc-bnb.blockmachine.io']);
    // The page of the payer does without them.
    expect(sourcePorts(fakeWindow({ fetch })).bnbNodes).toBeUndefined();
  });
  it('give every question to the route a time limit', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response('[]'));
    expect(await sourcePorts(fakeWindow({ fetch })).route.tokens()).toEqual([]);
    expect(fetch.mock.calls[0]?.[1].signal).toBeInstanceOf(AbortSignal);
  });
  it('T2 a history that cannot be looked up is COULD_NOT_CHECK, never an error and never "no history"', async () => {
    const ports = payerPorts(fakeWindow({ fetch: async () => { throw new Error('offline'); } }));
    expect((await ports.history('t1SmWZNNQBAAKCz45GwLbwhboGYNrHVpVJv')).outcome).toBe('COULD_NOT_CHECK');
    expect((await ports.history('no address')).outcome).toBe('COULD_NOT_CHECK');
  });
});
