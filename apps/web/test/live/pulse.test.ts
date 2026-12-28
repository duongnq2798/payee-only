import type { Ports } from '@payeeonly/session';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { FIRST, createPulse, isOld } from '../../src/live/pulse.ts';

const START = Date.UTC(2026, 11, 28, 5, 0, 0);
beforeEach(() => void vi.useFakeTimers({ now: START }));
afterEach(() => void vi.useRealTimers());

/** ZecBlock and a BNB node that can fall silent, and a NEAR node that always is. */
function world() {
  const w = { visible: true, silent: false, blocks: 0, near: 0, shown: new Set<() => void>() };
  const bnb = {
    async getBlock() {
      w.blocks++;
      if (w.silent) throw new Error('silent');
      return { number: BigInt(100 + w.blocks), timestamp: BigInt(Math.floor(Date.now() / 1000)) };
    },
  };
  const ports = {
    bnb,
    clock: { now: () => Date.now(), after: (ms: number, fn: () => void) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } },
    page: { visible: () => w.visible, onVisible: (l: () => void) => { w.shown.add(l); return () => void w.shown.delete(l); }, origin: '' },
  } as unknown as Ports;
  const ask = (async (url: string) => {
    if (!url.includes('zecblock')) { w.near++; throw new Error('silent'); }
    return new Response(JSON.stringify({ data: [{ height: '5', timestamp: `${Math.floor(Date.now() / 1000)}` }] }));
  }) as unknown as typeof fetch;
  return { w, pulse: createPulse({ ports, ask }) };
}
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

test('each service has a state of its own, and is asked again', async () => {
  const { w, pulse } = world();
  expect(pulse.getSnapshot()).toBe(FIRST);
  pulse.start();
  pulse.start();
  await pass(0);
  expect(pulse.getSnapshot()).toEqual({ zcash: { at: 'read', value: { height: 5, time: START }, readAt: START }, bnb: { at: 'read', value: { height: 101, time: START }, readAt: START }, bridge: { at: 'silent', last: null } });
  expect(w.near).toBe(1);
  await pass(20_000);
  expect(w.near).toBe(2);
  expect(w.blocks).toBe(2);
  pulse.stop();
  await pass(600_000);
  expect(w.blocks).toBe(2);
});

test('a service that falls silent keeps its last number with the time of that number', async () => {
  const { w, pulse } = world();
  pulse.start();
  await pass(0);
  w.silent = true;
  await pass(15_000);
  const last = { value: { height: 101, time: START }, readAt: START };
  expect(pulse.getSnapshot().bnb).toMatchObject({ at: 'silent', last });
  await pass(20_000);
  expect(pulse.getSnapshot().bnb).toMatchObject({ at: 'silent', last });
  w.silent = false;
  await pass(20_000);
  expect(pulse.getSnapshot().bnb).toMatchObject({ at: 'read', readAt: START + 55_000 });
  pulse.stop();
});

test('a page that is opened in the background asks when it is seen, and an old number is not one of now', async () => {
  const { w, pulse } = world();
  w.visible = false;
  pulse.start();
  await pass(600_000);
  expect([w.blocks, w.near]).toEqual([0, 0]);
  w.visible = true;
  for (const l of w.shown) l();
  await pass(0);
  expect([w.blocks, w.near]).toEqual([1, 1]);
  const { bnb } = pulse.getSnapshot();
  expect([isOld(bnb, null), isOld(bnb, Date.now() + 119_000), isOld(bnb, Date.now() + 121_000), isOld(FIRST.bnb, Date.now())]).toEqual([false, false, true, false]);
  pulse.stop();
});

test('a hidden page asks nobody, and asks at once when it is seen again', async () => {
  const { w, pulse } = world();
  pulse.start();
  await pass(0);
  w.visible = false;
  await pass(3_600_000);
  expect(w.blocks).toBe(1);
  w.visible = true;
  for (const l of w.shown) l();
  await pass(0);
  expect(w.blocks).toBe(2);
  // Seen again a moment later: the number is still one of now.
  for (const l of w.shown) l();
  await pass(0);
  expect(w.blocks).toBe(2);
  pulse.stop();
  expect(w.shown.size).toBe(0);
});
