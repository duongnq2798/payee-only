// The stored record: read strictly, never overwritten when it cannot be read (docs/SESSION.md section 4).
import { describe, expect, test } from 'vitest';
import { isUsed } from '../../src/pay/record.js';
import { settled } from '../clock.js';
import { DECLINE, MINUTE, TXID, deposit, tAddress, world } from './world.js';

const good = () => {
  const w = world();
  w.seed([{ ended: { at: 5, why: 'declined' } }, { depositAddress: deposit(2) }]);
  return w;
};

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
    ['an unknown reason', (r) => ({ ...r, attempts: [{ ...r.attempts[1], ended: { at: 5, why: 'done' } }] })],
    ['a transaction id without a source', (r) => ({ ...r, attempts: [{ ...r.attempts[1], txid: TXID }] })],
    ['a source without a transaction id', (r) => ({ ...r, attempts: [{ ...r.attempts[1], source: 'typed' }] })],
    ['an id in capital letters', (r) => ({ ...r, attempts: [{ ...r.attempts[1], txid: TXID.toUpperCase(), source: 'typed' }] })],
    ['an ended attempt with a transaction id', (r) => ({ ...r, attempts: [{ ...r.attempts[0], txid: TXID, source: 'typed' }] })],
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

test('a deposit address is used unless every attempt with it was declined', () => {
  const w = world();
  w.seed([{ ended: { at: 5, why: 'declined' } }, { depositAddress: tAddress(5), ended: { at: 5, why: 'gave-up' } }]);
  const r = w.record();
  expect([isUsed(r, deposit(1)), isUsed(r, tAddress(5)), isUsed(r, deposit(9)), isUsed(null, deposit(1))]).toEqual([false, true, false, false]);
});
