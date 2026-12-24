import { createBook, createReceiptSession } from '@payeeonly/session';
import { expect, test } from 'vitest';
import { fillList, makeReceipt } from '../../src/example/list.ts';
import { soon, world } from './world.ts';

test('the examples of the list: one of every kind, the newest open, all of the last day, and nothing else has changed', async () => {
  const at = world();
  at.control.set('bridge-still');
  const before = at.ports.clock.now() - Date.now();
  const began = performance.now();
  await fillList(at);
  expect(performance.now() - began).toBeLessThan(1_000);
  expect(Math.abs(at.ports.clock.now() - Date.now() - before)).toBeLessThan(50);
  expect(at.ports.store.keys().filter((k) => k.endsWith('.terms'))).toEqual([]);
  expect(at.control.faults()).toEqual(['bridge-still']);
  const book = createBook(at);
  book.start();
  await soon(() => book.getSnapshot().entries.length === 7 && !book.getSnapshot().reading);
  book.stop();
  const { entries } = book.getSnapshot();
  const now = at.ports.clock.now();
  expect(entries.map((e) => [e.terms.reference.replace('[simulation]', '').trim(), e.state?.status, Number(e.terms.expiry) * 1000 > now])).toEqual([
    ['Translation, three pages', 'open', false],
    ['Logo, second draft', 'paid', true],
    ['Domain for a year', 'overpaid', true],
    ['', 'open', true],
    ['Workshop, two seats', 'part', true],
    ['Hosting, fourth quarter', 'arrived', true],
    ['Server rent, January', 'open', true],
  ]);
  for (const e of entries) {
    expect(e.createdAt).toBeGreaterThan(now - 27 * 3_600_000);
    expect(e.createdAt).toBeLessThanOrEqual(now);
  }
});

test('the example receipt passes its checks, and the time is what it was', async () => {
  const at = world();
  const link = await makeReceipt(at);
  expect(Math.abs(at.ports.clock.now() - Date.now())).toBeLessThan(50);
  const receipt = createReceiptSession({ link, ...at });
  receipt.start();
  await soon(() => receipt.getSnapshot().check.at === 'done');
  receipt.stop();
  const { check } = receipt.getSnapshot();
  expect(check.at === 'done' && check.result.verdict.code).toBe('PAID_ON_TIME_SHIELDED');
});
