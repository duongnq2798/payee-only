// The stored record: read strictly, never overwritten when it cannot be read (docs/SESSION.md section 4).
import { describe, expect, test } from 'vitest';
import { isUsed, setFinal, withId, type Attempt, type KnownTxid } from '../../src/pay/record.js';
import { settled } from '../clock.js';
import { DECLINE, MINUTE, TXID, TXID_2, deposit, tAddress, world } from './world.js';

const good = () => {
  const w = world();
  w.seed([{ ended: { at: 5, why: 'declined' } }, { depositAddress: deposit(2) }]);
  return w;
};
/** The record with the open attempt alone, changed. */
const open = (over: object) => (r: any): unknown => ({ ...r, attempts: [{ ...r.attempts[1], ...over }] });
const id = (over: object = {}): object => ({ txid: TXID, source: 'wallet', sentAt: 5, zcash: null, ...over });

describe('M11 stored data that cannot be read means locked', () => {
  const broken: Array<[string, (r: any) => unknown]> = [
    ['another version', (r) => ({ ...r, v: 2 })],
    ['another factory', (r) => ({ ...r, factory: '0x1111111111111111111111111111111111111111' })],
    ['the link of another request', (r) => ({ ...r, payLink: world({ amount: 7n }).facts.payLink })],
    ['a link that does not decode', (r) => ({ ...r, payLink: 'https://pay.example/pay#v1.x' })],
    ['no attempts', (r) => ({ ...r, attempts: [] })],
    ['attempts that are no list', (r) => ({ ...r, attempts: {} })],
    ['a field too many', (r) => ({ ...r, extra: 1 })],
    ['a field too few', ({ final: _f, ...r }) => r],
    ['an end without a payment', (r) => ({ ...r, final: 'settled' })],
    ['an unknown end', (r) => ({ ...r, final: 'done' })],
    ['two open attempts', (r) => ({ ...r, attempts: [r.attempts[1], r.attempts[1]] })],
    ['a deposit address with a wrong checksum', (r) => ({ ...r, attempts: [{ ...r.attempts[1], depositAddress: 't1Jw86jw3LnYi49i7qW1f1zCuem7tZX1BEa' }] })],
    ['an amount of zero', (r) => ({ ...r, attempts: [{ ...r.attempts[1], zat: '0' }] })],
    ['an amount that is a number', (r) => ({ ...r, attempts: [{ ...r.attempts[1], zat: 5 }] })],
    ['a time that is a text', (r) => ({ ...r, attempts: [{ ...r.attempts[1], askedAt: 'now' }] })],
    ['no time until which it is open', (r) => ({ ...r, attempts: [{ ...r.attempts[1], openUntil: undefined }] })],
    ['a time without a limit', (r) => ({ ...r, attempts: [{ ...r.attempts[1], openUntil: 1e300 }] })],
    ['an unknown reason', (r) => ({ ...r, attempts: [{ ...r.attempts[1], ended: { at: 5, why: 'done' } }] })],
    ['ids that are no list', open({ ids: {} })],
    ['an id that is none', open({ ids: [id({ txid: 'x' })] })],
    ['an id in capital letters', open({ ids: [id({ txid: TXID.toUpperCase() })] })],
    ['an id of an unknown source', open({ ids: [id({ source: 'mail' })] })],
    ['an id with a time that is a text', open({ ids: [id({ sentAt: 'now' })] })],
    ['an id of which Zcash said something unknown', open({ ids: [id({ zcash: 'seen' })] })],
    ['an id with a field too many', open({ ids: [id({ extra: 1 })] })],
    ['the same id twice', open({ ids: [id(), id({ source: 'typed' })] })],
    ['an id that counts and is not listed', open({ txid: TXID })],
    ['an id that counts and pays somebody else', open({ ids: [id({ zcash: 'other' })], txid: TXID })],
    ['the shape before the list of ids', open({ ids: undefined, source: 'wallet', sentAt: 5, expired: null })],
    ['an end with a declined attempt that has an id', (r) => ({ ...r, attempts: [{ ...r.attempts[0], ids: [id()], txid: TXID }] })],
    ['an end while no id counts', (r) => ({ ...r, attempts: [{ ...r.attempts[1], ids: [id()] }], final: 'settled' })],
    ['a list', () => []],
    ['null', () => null],
  ];
  test.each(broken)('M11 %s', async (_name, change) => {
    const w = good();
    const raw = JSON.stringify(change(w.record()));
    w.browser.data.set(w.key, raw);
    await w.ready();
    expect(w.snap().storage?.code).toBe('STORAGE_UNREADABLE');
    expect(w.codes()[0]).toBe('STORAGE');
    await w.session.pay();
    w.session.retry();
    await w.clock.advance(MINUTE);
    expect(w.count('wallet.send')).toBe(0);
    expect(w.browser.data.get(w.key)).toBe(raw);
  });

  test('M11 no JSON, and a store that cannot be read', async () => {
    const w = world();
    w.browser.data.set(w.key, '{');
    w.session.start();
    expect(w.snap().storage?.code).toBe('STORAGE_UNREADABLE');
    const x = world();
    x.storeGet = () => {
      throw new Error('blocked');
    };
    x.session.start();
    expect(x.snap().storage?.code).toBe('STORAGE_UNREADABLE');
  });

  test('M2 the record can be read again and says that the payment was given up meanwhile: the screen follows it and stays there', async () => {
    const w = world();
    w.seed([{}]);
    w.session.start();
    await settled();
    w.pay('unclear');
    w.storeGet = () => '{"v":1,"attempts":[';
    w.browser.tabs.forEach((l) => l(w.key));
    await settled();
    expect(w.snap()).toMatchObject({ pay: { at: 'unclear' }, storage: { code: 'STORAGE_UNREADABLE' } });
    // Another tab gave it up, and this one could not read that.
    w.seed([{ ended: { at: w.clock.now(), why: 'gave-up' } }]);
    w.storeGet = null;
    await w.clock.advance(3000);
    expect(w.snap()).toMatchObject({ pay: { at: 'idle' }, storage: null });
    await w.clock.advance(MINUTE);
    w.pay('idle');
  });

  test('M11 a record that turns unreadable during the press stops it and stays as it is', async () => {
    const w = world();
    await w.ready();
    w.browser.data.set(w.key, 'x');
    await w.session.pay();
    expect(w.notice()).toBe('STORAGE');
    expect(w.count('wallet.send')).toBe(0);
    expect(w.browser.data.get(w.key)).toBe('x');
  });

  test.each<[string, () => Promise<unknown>]>([
    ['an id', async () => TXID],
    ['a decline', async () => { throw DECLINE(); }],
    ['no id', async () => 'nothing'],
  ])('M11 a record that turns unreadable while the wallet is open is not overwritten by its answer: %s', async (name, answer) => {
    const w = world();
    w.send = async () => {
      w.browser.data.set(w.key, 'x');
      return answer();
    };
    await w.ready();
    await w.session.pay();
    expect(w.browser.data.get(w.key)).toBe('x');
    expect(w.snap().storage).not.toBeNull();
    // The id is known all the same: the payer can copy the receipt link.
    if (name === 'an id') expect(w.pay('sent')).toMatchObject({ txid: TXID, receiptLink: expect.stringContaining(TXID) });
    await w.session.pay();
    expect(w.count('wallet.send')).toBe(1);
  });

  test('M11 every id that was named is kept, and one of them or none counts', async () => {
    const w = good();
    const ids = [id({ zcash: 'other' }), id({ txid: TXID_2, source: 'typed', sentAt: null }), id({ txid: 'ef'.repeat(32), source: 'route', sentAt: null, zcash: 'paid' })];
    for (const [txid, at] of [[null, 'unclear'], [TXID_2, 'sent']] as const) {
      const x = world({ browser: w.browser, clock: w.clock });
      x.browser.data.set(x.key, JSON.stringify(open({ ids, txid })(x.record() ?? w.record())));
      x.session.start();
      await settled();
      expect([x.snap().storage, x.snap().pay.at]).toEqual([null, at]);
      expect(x.record()?.attempts.at(-1)).toMatchObject({ ids, txid });
      x.session.stop();
      w.seed([{ ended: { at: 5, why: 'declined' } }, { depositAddress: deposit(2) }]);
    }
  });

  test('M11 a record that can be read is taken as it is', async () => {
    const w = good();
    w.session.start();
    await settled();
    expect(w.snap().storage).toBeNull();
    expect(w.pay('unclear').depositAddress).toBe(deposit(2));
  });
});

test('a terms store that fails is said before anything is quoted', async () => {
  const w = world();
  w.ports.store.set = () => {
    throw new Error('blocked');
  };
  await w.ready();
  expect(w.snap().storage?.code).toBe('STORAGE_OFF');
  expect(w.count('route.quote')).toBe(0);
});

test('M10 a browser that cannot keep two tabs apart is told before anything is quoted, also after a retry', async () => {
  const w = world();
  w.ports.tabs.available = false;
  await w.ready();
  expect(w.snap().storage?.code).toBe('TABS_OFF');
  expect(w.codes()).toContain('STORAGE');
  w.session.retry();
  await settled();
  expect(w.snap().storage?.code).toBe('TABS_OFF');
  expect([w.count('route.quote'), w.count('wallet.send')]).toEqual([0, 0]);
});

test('the end of a payment is not the end of another one that has the same transaction id', () => {
  // The payer typed the id of the first one for the second one, while no Zcash source could say which of them it pays.
  const w = world();
  w.seed([{ ended: { at: 5, why: 'gave-up' } }, { depositAddress: deposit(2), txid: TXID }]);
  const end = (depositAddress: string) => setFinal({ depositAddress, txid: TXID }, 'refunded')(w.record());
  expect(end(deposit(1))).toBeNull();
  expect(end(deposit(2))).toMatchObject({ final: 'refunded' });
});

test('M2 a second id moves the time until which the payment is open, whether it counts or not', () => {
  const one: KnownTxid = { txid: TXID, source: 'wallet', sentAt: 1, zcash: null };
  const a: Attempt = { depositAddress: deposit(1), zat: '1', askedAt: 1, openUntil: 100, ended: null, ids: [one], txid: TXID };
  const typed = { ...one, txid: TXID_2, source: 'typed' as const, sentAt: null };
  const both = withId(a, typed, 200);
  expect(both).toMatchObject({ txid: TXID, openUntil: 200, ids: [one, typed] });
  // One that is known already, and one that pays somebody else, say nothing about how long this payment is open.
  expect(withId(both, typed, 300).openUntil).toBe(200);
  expect(withId(a, { ...typed, zcash: 'other' }, 300).openUntil).toBe(100);
});

test('a deposit address is used unless every attempt with it was declined', () => {
  const w = world();
  w.seed([{ ended: { at: 5, why: 'declined' } }, { depositAddress: tAddress(5), ended: { at: 5, why: 'gave-up' } }]);
  const r = w.record();
  expect([isUsed(r, deposit(1)), isUsed(r, tAddress(5)), isUsed(r, deposit(9)), isUsed(null, deposit(1))]).toEqual([false, true, false, false]);
});
