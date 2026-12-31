// What everyone can see of a payment, on the page that pays. SIMULATED: synthetic addresses and ids, no network.
import { describe, expect, test } from 'vitest';
import { publicFactsOf } from '../../src/public.js';
import { settled } from '../clock.js';
import { MINE, MINUTE, TXID, deposit, later, recordOf, world, type World } from './world.js';

const facts = (w: World) => publicFactsOf(w.snap());
const states = (w: World) => {
  const f = facts(w);
  return f && { sent: f.sent.at, refund: f.refund.at, arrived: f.arrived.at, settled: f.settled.at };
};
const record = (w: World, status: string, refundTo: unknown = MINE) => async (a: string): Promise<unknown> => recordOf(w, a, { status }, { refundTo });
const tx = (over: object = {}) => async (txid: string): Promise<unknown> => ({ txid, version: 5, height: null, blockTime: null, transparentInputs: 0, outputs: [{ address: deposit(1), valueZat: 5_000_123n }], ...over });
const ALL_NO = { sent: 'no', refund: 'no', arrived: 'no', settled: 'no' };

async function sent(change: (w: World) => void = () => {}, final: Parameters<World['seed']>[1] = null): Promise<World> {
  const w = world();
  change(w);
  w.seed([{ txid: TXID, source: 'wallet', sentAt: w.clock.now() - 1000 }], final);
  w.session.start();
  await settled();
  w.pay('sent');
  return w;
}

describe('before anything was sent', () => {
  test('nothing is public, whatever the page still reads', async () => {
    const w = world();
    expect(states(w)).toEqual(ALL_NO);
    w.chain.fails = true;
    w.session.start();
    await settled();
    expect(states(w)).toEqual(ALL_NO);
  });
  test('the wallet is asked: still nothing', async () => {
    const w = world();
    w.send = () => later<unknown>().promise;
    await w.ready();
    void w.session.pay();
    await settled();
    w.pay('wallet');
    expect(states(w)).toEqual(ALL_NO);
  });
  test('a refused link has no payment', () => {
    const w = world();
    expect(publicFactsOf({ ...w.snap(), link: { at: 'refused', code: 'UNREADABLE', text: 'x' } })).toBeNull();
  });
  test('money of an earlier payment to this request is public with its payee', async () => {
    const w = world();
    Object.assign(w.chain, { paid: 10n ** 18n, pending: 5n });
    w.session.start();
    await settled();
    expect(facts(w)).toEqual({ sent: { at: 'no' }, refund: { at: 'no' }, arrived: { at: 'yes', amount: 10n ** 18n + 5n, time: null }, settled: { at: 'yes', payee: w.terms.payee } });
  });
});

describe('nobody knows whether it was sent', () => {
  const unclear = async (change: (w: World) => void = () => {}): Promise<World> => {
    const w = world();
    change(w);
    w.seed([{ askedAt: w.clock.now() - MINUTE }]);
    w.session.start();
    await settled();
    return w;
  };
  test('it may be public already', async () => {
    const w = await unclear();
    w.pay('unclear');
    expect(states(w)).toEqual({ ...ALL_NO, sent: 'maybe', refund: 'maybe' });
  });
  test('once the route has seen something it is public, and was not read here', async () => {
    const w = await unclear((x) => (x.status = record(x, 'KNOWN_DEPOSIT_TX')));
    expect(w.pay('unclear').seen.at).toBe('something');
    expect(facts(w)).toMatchObject({ sent: { at: 'yes', zat: null, time: null }, refund: { at: 'yes', address: null } });
  });
});

describe('after it was sent', () => {
  test('the wallet has named an id that nobody shows yet', async () => {
    expect(states(await sent())).toEqual({ ...ALL_NO, sent: 'maybe', refund: 'maybe' });
  });
  test('a Zcash source shows it: amount, time of the block, refund address', async () => {
    const w = await sent((x) => {
      x.status = record(x, 'PENDING_DEPOSIT');
      x.zcashTx = tx({ height: 3_800_000, blockTime: 1_800_000_000 });
    });
    expect(facts(w)).toEqual({ sent: { at: 'yes', zat: 5_000_123n, time: 1_800_000_000_000 }, refund: { at: 'yes', address: MINE }, arrived: { at: 'no' }, settled: { at: 'no' } });
  });
  test('only the route shows it: then the amount is the one that the wallet was asked for', async () => {
    expect(facts(await sent((x) => (x.status = record(x, 'KNOWN_DEPOSIT_TX'))))).toMatchObject({ sent: { at: 'yes', zat: 5_000_000n, time: null }, refund: { at: 'yes', address: MINE } });
  });
  test('a refund address that is none is not shown, and public all the same', async () => {
    expect(facts(await sent((x) => (x.status = record(x, 'KNOWN_DEPOSIT_TX', 'somewhere'))))?.refund).toEqual({ at: 'yes', address: null });
  });
  test('while the route converts, a chain that cannot be read leaves open whether the USDT is there', async () => {
    const reading = await sent((x) => (x.status = record(x, 'PROCESSING')));
    expect(states(reading)).toMatchObject({ arrived: 'no', settled: 'no' });
    const silent = await sent((x) => {
      x.status = record(x, 'PROCESSING');
      x.chain.fails = true;
    });
    expect(states(silent)).toMatchObject({ arrived: 'maybe', settled: 'maybe' });
  });
  test('it arrived, and then it was settled', async () => {
    const w = await sent((x) => {
      x.status = record(x, 'SUCCESS');
      x.chain.pending = x.terms.amount;
    });
    expect(facts(w)).toMatchObject({ arrived: { at: 'yes', amount: w.terms.amount }, settled: { at: 'no' } });
    Object.assign(w.chain, { paid: w.terms.amount, pending: 0n });
    await w.session.checkNow();
    expect(facts(w)).toMatchObject({ arrived: { at: 'yes', amount: w.terms.amount }, settled: { at: 'yes', payee: w.terms.payee } });
  });
});

describe('a payment that was over before this page was opened', () => {
  test('settled: all of it is public, with what the record and the terms tell', async () => {
    const w = await sent((x) => (x.chain.fails = true), 'settled');
    expect(w.count('route.status')).toBe(0);
    expect(facts(w)).toEqual({
      sent: { at: 'yes', zat: 5_000_000n, time: null },
      refund: { at: 'yes', address: null },
      arrived: { at: 'yes', amount: w.terms.amount, time: null },
      settled: { at: 'yes', payee: w.terms.payee },
    });
  });
  test('refunded: the ZEC and the refund address are public, and no USDT came', async () => {
    expect(states(await sent(() => {}, 'refunded'))).toEqual({ ...ALL_NO, sent: 'yes', refund: 'yes' });
  });
});
