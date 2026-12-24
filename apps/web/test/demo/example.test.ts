import { createBook, createReceiptSession } from '@payeeonly/session';
import { describe, expect, test } from 'vitest';
import { EXAMPLE, makeRequest, payRequest, settleRequests } from '../../src/example/example.ts';
import { soon, world } from './world.ts';

const DAY = 86_400_000;

describe('the examples are made by the app itself', () => {
  test('a request: marked as simulated, due at noon in three days, and in the list of the payee', async () => {
    const at = world();
    const facts = await makeRequest(at);
    expect(facts.payLink).toMatch(/^http:\/\/localhost:5175\/demo\/pay#/);
    expect(facts.terms).toMatchObject({ payee: EXAMPLE.payee, reference: `[simulation] ${EXAMPLE.reference}` });
    const due = Number(facts.terms.expiry) * 1000;
    expect(due % DAY).toBe(DAY / 2);
    expect(due - Date.now()).toBeGreaterThan(2 * DAY);
    expect(due - Date.now()).toBeLessThan(4 * DAY);
    const book = createBook(at);
    book.start();
    await soon(() => book.getSnapshot().entries.length === 1);
    book.stop();
    expect(book.getSnapshot().entries[0]?.invoiceId).toBe(facts.invoiceId);
  });

  test('a paid one: its receipt passes all six checks', async () => {
    const at = world();
    const link = await payRequest(at, await makeRequest(at));
    const receipt = createReceiptSession({ link, ...at });
    receipt.start();
    await soon(() => receipt.getSnapshot().check.at === 'done');
    const { check } = receipt.getSnapshot();
    receipt.stop();
    expect(check.at === 'done' && check.result.checks.map((c) => c.status)).toEqual(['pass', 'pass', 'pass', 'pass', 'pass', 'pass']);
    expect(check.at === 'done' && check.result.verdict).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: [] });
  });

  test('one that is paid and not settled, and one that is settled later', async () => {
    const at = world();
    const facts = await makeRequest(at, { reference: '', amount: '97' });
    await payRequest(at, facts, false);
    const book = createBook(at);
    book.start();
    const status = (): string | undefined => book.getSnapshot().entries[0]?.state?.status;
    await soon(() => status() !== undefined);
    const before = status();
    await settleRequests(at, [facts]);
    await book.refresh();
    const after = status();
    book.stop();
    expect([before, after]).toEqual(['arrived', 'paid']);
  });

  test('a draft that the app refuses is an error, not an empty example', async () => {
    await expect(makeRequest(world(), { amount: '0.5' })).rejects.toThrow('the example was refused');
  });
});
