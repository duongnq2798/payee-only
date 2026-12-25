// Every row of docs/WEB.md section 3, `/requests`, on lists that the session read, and what holds when several are true at once.
import { LIMITS } from '@payeeonly/session';
import { describe, expect, test } from 'vitest';
import { fileName } from '../../src/payee/file.ts';
import { listOf, rowOf, sheetOf, trackOf, wordOf, type Entry, type ListView, type TrackView } from '../../src/payee/requests.ts';
import { REQUESTS, type RequestsStage } from '../../src/payee/stages.ts';
import { START } from '../../src/shared/stages.ts';
import { plain } from './plain.ts';

const stage = (name: string): Promise<RequestsStage> => {
  const make = REQUESTS[name];
  if (!make) throw new Error(name);
  return make();
};
const viewOf = async (name: string): Promise<ListView> => {
  const s = await stage(name);
  return listOf(s.book, s.chosen);
};
const listIn = async (name: string): Promise<Extract<ListView, { at: 'list' }>> => {
  const v = await viewOf(name);
  if (v.at !== 'list') throw new Error(`${name} is ${v.at}`);
  return v;
};
/** The entry whose sheet is open in this state. */
const openIn = async (name: string): Promise<{ entry: Entry; now: number }> => {
  const { open } = await listIn(name);
  if (!open) throw new Error('nothing is open');
  return { entry: open, now: (await stage(name)).now };
};

describe('an entry', () => {
  const ROWS: Array<[name: string, word: string, mark: string, settled: string | null, waits: string | null, action: string, remove: string]> = [
    ['requests-open', 'Open', 'waiting', '0.00 USDT', '0.00 USDT', 'Nothing waits to be settled', 'warn'],
    ['requests-no-reference', 'Open', 'waiting', '0.00 USDT', '0.00 USDT', 'Nothing waits to be settled', 'warn'],
    ['requests-part', 'Part of it came', 'partway', '0.00 USDT', '20.00 USDT', 'Nothing waits to be settled', 'no'],
    ['requests-list', 'Arrived', 'partway', '0.00 USDT', '48.50 USDT', 'Nothing waits to be settled', 'no'],
    ['requests-paid', 'Paid', 'done', '120.00 USDT', '0.00 USDT', 'Settled', 'quietly'],
    ['requests-overpaid', 'Overpaid', 'done', '45.00 USDT', '0.00 USDT', 'Settled', 'quietly'],
    ['requests-expired', 'Open, expired', 'waiting', '0.00 USDT', '0.00 USDT', 'Nothing waits to be settled', 'warn'],
    ['requests-over', 'Open, expired', 'waiting', '0.00 USDT', '0.00 USDT', 'Nothing waits to be settled', 'quietly'],
    ['requests-not-read', 'Could not check', 'unknown', 'Not known', 'Not known', 'check', 'warn'],
  ];
  test.each(ROWS)('%s', async (name, word, mark, settled, waits, action, remove) => {
    const { entry, now } = await openIn(name);
    const v = sheetOf(entry, true, now);
    expect(v.state).toEqual({ word, mark });
    expect(plain([v.settledSoFar, v.waitingNow, v.action.at === 'check' ? 'check' : v.action.text, v.remove])).toEqual([settled, waits, action, remove]);
  });

  test('no state yet: its place is held, and nobody can remove what may hold money', async () => {
    const { entries } = await listIn('requests-reading');
    const first = entries[0];
    if (!first) throw new Error('empty');
    expect(wordOf(first)).toBeNull();
    expect(sheetOf(first, true, START)).toMatchObject({ state: null, settledSoFar: null, remove: 'no', action: { at: 'text' }, arrived: { when: 'being read', value: null } });
  });

  test('"Expired" stands beside the state, from the moment after the expiry on', async () => {
    const { entry } = await openIn('requests-list');
    const expiry = Number(entry.terms.expiry) * 1000;
    expect(rowOf(entry, true, expiry).expired).toBe(false);
    expect(rowOf(entry, true, expiry + 1)).toMatchObject({ expired: true, state: { word: 'Arrived' } });
    // The static HTML has no clock.
    expect(rowOf(entry, true, null).expired).toBe(false);
  });

  test('it says when it was read, and with the last answer that a later reading failed', async () => {
    const { entry, now } = await openIn('requests-later-reading-failed');
    const v = plain({ ...sheetOf(entry, true, now) });
    expect(v).toMatchObject({ state: { word: 'Arrived' }, waitingNow: '48.50 USDT', readAt: null });
    expect(v.failed).toMatch(/^The last reading failed: .*[^.]\. Shown is what was read on 3 Jan 2027, \d\d:\d\d UTC\.$/);
    const { entry: read } = await openIn('requests-list');
    expect(plain(sheetOf(read, true, now))).toMatchObject({ failed: null, readAt: expect.stringMatching(/^3 Jan 2027/) });
  });

  test('the question is quiet only when nobody can pay any more: not one moment earlier', async () => {
    const { entry } = await openIn('requests-expired');
    const end = Number(entry.terms.expiry) * 1000 + LIMITS.bookAfterExpiryMs;
    expect([sheetOf(entry, true, end).remove, sheetOf(entry, true, end + 1).remove]).toEqual(['warn', 'quietly']);
  });

  test('what everyone can see: the amount once it arrived, the payee once it was settled', async () => {
    const seen = async (name: string): Promise<unknown> => {
      const { entry, now } = await openIn(name);
      const { arrived, payee } = sheetOf(entry, true, now);
      return plain([arrived.value, payee.is]);
    };
    expect(await seen('requests-open')).toEqual([null, false]);
    expect(await seen('requests-list')).toEqual(['48.50 USDT', false]);
    expect(await seen('requests-paid')).toEqual(['120.00 USDT', true]);
  });
});

describe('the list', () => {
  const AT: Array<[string, ListView['at']]> = [
    ['requests-static', 'held'],
    ['requests-empty', 'empty'],
    ['requests-nothing', 'nothing'],
    ['requests-unreadable', 'unreadable'],
    ['requests-storage-off', 'unreadable'],
    ['requests-left-out', 'list'],
  ];
  test.each(AT)('%s', async (name, at) => expect((await viewOf(name)).at).toBe(at));

  test('the raw text is there to copy when there is one', async () => {
    expect(await viewOf('requests-unreadable')).toMatchObject({ raw: '[{"payLink":"https://' });
    expect(await viewOf('requests-storage-off')).toMatchObject({ raw: '' });
  });

  test('the error of the list stands above its entries', async () => {
    expect((await listIn('requests-left-out')).error).toMatch(/^1 stored request cannot be used/);
  });

  test('the newest first, and open is what was chosen, then what needs the payee, then the newest', async () => {
    const s = await stage('requests-list');
    const v = await listIn('requests-list');
    expect(v.entries.map((e) => e.createdAt)).toEqual(v.entries.map((e) => e.createdAt).toSorted((a, b) => b - a));
    expect(v.open?.state?.status).toBe('arrived');
    const last = v.entries.at(-1);
    if (!s.book || !last) throw new Error('empty');
    expect(listOf(s.book, last.invoiceId)).toMatchObject({ open: { invoiceId: last.invoiceId } });
    const none = { ...s.book, entries: s.book.entries.filter((e) => e.state?.pending === 0n) };
    expect(listOf(none, null)).toMatchObject({ open: { invoiceId: none.entries.toSorted((a, b) => b.createdAt - a.createdAt)[0]?.invoiceId } });
    // The chosen one was removed, in another tab perhaps.
    expect(listOf(none, v.open?.invoiceId ?? null)).toMatchObject({ open: { invoiceId: v.entries[0]?.invoiceId } });
  });

  test('before the first answer nothing is open by itself: the answer decides which request needs the payee', async () => {
    const s = await stage('requests-reading');
    expect(listOf(s.book, null)).toMatchObject({ open: null, waits: null, readAt: null });
    expect(listOf(s.book, s.book?.entries[0]?.invoiceId ?? null)).toMatchObject({ open: { state: null } });
  });

  test('how much waits, in words', async () => {
    const waits = async (name: string): Promise<string | null> => plain((await listIn(name)).waits);
    expect(await waits('requests-list')).toBe('68.50 USDT wait in 2 requests');
    expect(await waits('requests-one-waits')).toBe('48.50 USDT waits in 1 request');
    expect(await waits('requests-settled-all')).toBe('Nothing waits to be settled');
    expect(await waits('requests-not-read')).toBe('What waits is not known');
  });
});

test('the file has its date in the name, and a simulated one says so', () => {
  expect(fileName(START, false)).toBe('payee-only-requests-2027-01-03.csv');
  expect(fileName(START, true)).toBe('payee-only-simulated-requests-2027-01-03.csv');
});

describe('the track of a request', () => {
  const TRACKS: Array<[name: string, track: TrackView]> = [
    ['requests-open', { at: 'read', reach: 'start', address: 'empty', payee: 0 }],
    ['requests-part', { at: 'read', reach: 'address', address: 25, payee: 0 }],
    ['requests-list', { at: 'read', reach: 'address', address: 100, payee: 0 }],
    // Of the address it says how much has come in all: 25 of 100 are settled, and 40 more are here.
    ['requests-part-settled', { at: 'read', reach: 'payee', address: 65, payee: 25 }],
    ['requests-paid', { at: 'read', reach: 'payee', address: 'passed', payee: 100 }],
    ['requests-overpaid', { at: 'read', reach: 'payee', address: 'passed', payee: 100 }],
    ['requests-not-read', { at: 'unknown', reach: 'start', address: 'empty', payee: 0 }],
    // What was read before still counts when the next reading fails.
    ['requests-later-reading-failed', { at: 'read', reach: 'address', address: 100, payee: 0 }],
  ];
  test.each(TRACKS)('%s', async (name, track) => {
    expect(trackOf((await openIn(name)).entry, false)).toEqual(track);
  });

  test('before the first answer there is a track without places', async () => {
    const { entry } = await openIn('requests-list');
    expect(trackOf({ ...entry, state: null, error: null }, false)).toEqual({ at: 'unread', reach: 'start', address: 'empty', payee: 0 });
  });

  test('a transaction that is sent brings the line between the strokes, and only where money waits', async () => {
    const waits = (await openIn('requests-list')).entry;
    expect(trackOf(waits, true)).toEqual({ ...trackOf(waits, false), reach: 'crossing' });
    const open = (await openIn('requests-open')).entry;
    expect(trackOf(open, true)).toEqual(trackOf(open, false));
  });

  test('a share is never drawn as none or as all of it when it is neither', async () => {
    const { entry } = await openIn('requests-part');
    const { state } = entry;
    if (!state) throw new Error('not read');
    const addressWith = (pending: bigint) => trackOf({ ...entry, state: { ...state, pending } }, false).address;
    expect([addressWith(1n), addressWith(state.amount - 1n), addressWith(state.amount)]).toEqual([1, 99, 100]);
  });
});
