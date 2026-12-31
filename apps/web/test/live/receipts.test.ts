import type { ReceiptSnapshot } from '@payeeonly/session';
import { LIMITS } from '@payeeonly/session';
import { afterEach, expect, test, vi } from 'vitest';
import { createReceipts, isOver, isUnread } from '../../src/live/receipts.ts';
import { rowOf } from '../../src/live/view.ts';
import { paid } from '../../src/shared/stages.ts';

afterEach(() => void vi.useRealTimers());
const p = await paid();
const table = () => createReceipts({ links: [p.receiptLink, p.receiptLink, p.receiptLink], ...p.at });
const realTimeout = globalThis.setTimeout;
/**
 * In small steps: the simulated services answer at once, but take a few turns of the event loop for it. Signatures are
 * checked on a thread of their own, which a clock that is not real does not wait for: every step leaves it a real moment.
 */
const passes = async (ms: number): Promise<void> => {
  for (let i = 0; i < 40; i++) {
    await vi.advanceTimersByTimeAsync(ms / 40);
    await new Promise((r) => realTimeout(r, 1));
  }
};
type Seen = ReadonlyArray<ReceiptSnapshot | null>;
const now = (seen: Seen): string => seen.map((r) => (r === null ? '.' : isUnread(r) ? '?' : isOver(r) ? 'x' : 'o')).join('');

test('one after the other, and each row fills from the answers', async () => {
  const receipts = table();
  const seen: string[] = [];
  receipts.subscribe(() => seen.push(now(receipts.getSnapshot())));
  expect(now(receipts.getSnapshot())).toBe('...');
  receipts.start();
  receipts.start();
  await vi.waitFor(() => expect(now(receipts.getSnapshot())).toBe('xxx'));
  receipts.stop();
  expect([...new Set(seen)].filter((s) => (s.match(/o/g) ?? []).length > 1)).toEqual([]);
  for (const r of receipts.getSnapshot()) expect(rowOf(r)).toMatchObject({ passed: true, mark: 'done', word: 'Paid on time from shielded funds', seconds: expect.any(Number) });
  expect(rowOf(null)).toEqual({ passed: false, amount: null, zec: null, seconds: null, mark: 'waiting', word: 'Waiting' });
});

test('a page that nobody looks at waits with the next one', async () => {
  let visible = false;
  const shown = new Set<() => void>();
  const page = { ...p.at.ports.page, visible: () => visible, onVisible: (l: () => void) => (shown.add(l), () => void shown.delete(l)) };
  const receipts = createReceipts({ links: [p.receiptLink], deployment: p.at.deployment, ports: { ...p.at.ports, page } });
  receipts.start();
  await new Promise((r) => setTimeout(r, 50));
  expect(now(receipts.getSnapshot())).toBe('.');
  visible = true;
  for (const l of [...shown]) l();
  await vi.waitFor(() => expect(now(receipts.getSnapshot())).toBe('x'));
  receipts.stop();
  expect(shown.size).toBe(0);
});

test('a question that hangs holds nobody up', async () => {
  vi.useFakeTimers({ now: Date.now() });
  const [first] = p.at.ports.zcash;
  let asked = 0;
  // The first question of all has no end.
  const hangs = { ...first, getTx: (id: string) => (asked++ === 0 ? new Promise<never>(() => {}) : first?.getTx(id)) } as typeof first;
  const receipts = createReceipts({ links: [p.receiptLink, p.receiptLink, p.receiptLink], deployment: p.at.deployment, ports: { ...p.at.ports, zcash: [hangs, ...p.at.ports.zcash.slice(1)] } as typeof p.at.ports });
  receipts.start();
  await vi.advanceTimersByTimeAsync(1900);
  expect(now(receipts.getSnapshot())).toBe('o..');
  await passes(2000);
  expect(now(receipts.getSnapshot())).toBe('oxx');
  receipts.stop();
  expect(vi.getTimerCount()).toBe(0);
});

test('without an answer the next one has its turn all the same, and the first is asked for again by itself', async () => {
  vi.useFakeTimers({ now: Date.now() });
  p.at.control.set('zcash-down');
  const receipts = table();
  receipts.start();
  for (let i = 0; i < 40 && now(receipts.getSnapshot()) !== '???'; i++) await vi.advanceTimersByTimeAsync(1000);
  expect(now(receipts.getSnapshot())).toBe('???');
  expect(rowOf(receipts.getSnapshot()[0] ?? null).word).toBe('No answer yet');
  p.at.control.clear('zcash-down');
  await passes(3 * LIMITS.receiptRepeatUnavailableMs);
  expect(now(receipts.getSnapshot())).toBe('xxx');
  receipts.stop();
});
