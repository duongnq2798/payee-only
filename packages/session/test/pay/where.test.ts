// What public data knows about a payment to a deposit address (`whereItIs`, section 5.5), and the three that decide by
// it: the regular reading of an unclear payment, giving up, and M7.
import { ZCASH_INDEX_HEIGHT_FLOOR } from '@zecpay/core';
import { describe, expect, test } from 'vitest';
import { addressHistory, zcashHeightAt } from '../../src/browser/history.js';
import { LIMITS } from '../../src/config.js';
import { ROUTE_SAYS, UNCLEAR, type Words } from '../../src/texts.js';
import { settled } from '../clock.js';
import { DECLINE, MINE, MINUTE, SHIELDED, TXID, TXID_2, deposit, later, tAddress, world, type World } from './world.js';

const ALL = { walletSynced: true, noActivity: true, balanceUnchanged: true };
const FOUND = { outcome: 'HAS_HISTORY', txCount: 1 };
const NOTHING = { outcome: 'NO_HISTORY_SEEN', txCount: 0 };
const UNREADABLE = { outcome: 'COULD_NOT_CHECK', txCount: null };
const STILL = { moving: false, quietMs: 20 * MINUTE };
const FAILS = async (): Promise<unknown> => { throw new Error('synthetic'); };
/** The words about a payment for which something was seen. */
const say = (words: Words): string => (typeof words === 'string' ? words : words({ seen: { at: 'something', readable: true }, earlier: false }));
const record = (status: string, hashes: unknown = []) => async (): Promise<unknown> => ({ status, swapDetails: { originChainTxHashes: hashes } });

/** Zcash answers this for the deposit addresses, and nothing for the address of the wallet. */
const onZcash = (w: World, answer: unknown): void => void (w.history = async (a) => (a === MINE ? NOTHING : answer));
function accepted(): World {
  const w = world();
  w.browser.data.set('payeeonly.v1.terms', JSON.stringify({ version: w.snap().terms.version, at: 1 }));
  return w;
}
async function unclear(change: (w: World) => void = () => {}, askedAgo: number = 2 * LIMITS.unclearWaitMs): Promise<World> {
  const w = accepted();
  change(w);
  w.seed([{ askedAt: w.clock.now() - askedAgo }]);
  w.session.start();
  await settled();
  w.pay('unclear');
  return w;
}
const seen = (w: World) => w.pay('unclear').seen;

type Case = [name: string, zcash: unknown, bridge: () => Promise<unknown>, at: 'something' | 'nothing-yet' | 'unread', says: string];
const CASES: Case[] = [
  ['Zcash has a deposit', FOUND, async () => ({ moving: true }), 'something', ROUTE_SAYS['something-on-zcash']()],
  ['Zcash has none', NOTHING, async () => STILL, 'nothing-yet', ROUTE_SAYS['nothing-on-zcash']()],
  ['Zcash cannot be checked, the bridge moves', UNREADABLE, async () => ({ moving: true }), 'nothing-yet', ROUTE_SAYS['bridge-moving']()],
  ['Zcash cannot be checked, the bridge stands still', UNREADABLE, async () => STILL, 'unread', ROUTE_SAYS['bridge-still']()],
  ['Zcash cannot be checked, the bridge gives no answer', UNREADABLE, async () => { throw new Error('x'); }, 'unread', ROUTE_SAYS['bridge-unread']()],
  ['T2 Zcash answers nonsense, the bridge stands still', 5, async () => STILL, 'unread', ROUTE_SAYS['bridge-still']()],
];

describe('the route has seen nothing', () => {
  test.each(CASES)('%s', async (_name, zcash, bridge, at, says) => {
    const w = await unclear((x) => {
      onZcash(x, zcash);
      x.bridge = bridge;
    });
    expect(seen(w)).toEqual({ at, readable: true, text: says, readAt: w.clock.now() });
    expect(w.pay('unclear').giveUp.possible).toBe(at === 'nothing-yet');
  });

  test.each(CASES)('M2 giving up: %s', async (_name, zcash, bridge, at) => {
    // What is on the screen says nothing against it. The answers change before the payer decides.
    const w = await unclear();
    onZcash(w, zcash);
    w.bridge = bridge;
    expect(w.pay('unclear').giveUp.possible).toBe(true);
    const no = await w.session.giveUp(ALL);
    expect(no?.code ?? null).toBe(at === 'nothing-yet' ? null : at === 'unread' ? 'GIVE_UP_ROUTE_UNREAD' : 'GIVE_UP_ROUTE_SEEN');
    expect(w.record()?.attempts[0]?.ended?.why ?? null).toBe(at === 'nothing-yet' ? 'gave-up' : null);
    if (at !== 'nothing-yet') expect(seen(w).at).toBe(at);
  });

  test.each(CASES)('M7 paying again after giving up: %s', async (_name, zcash, bridge, at) => {
    const w = accepted();
    onZcash(w, zcash);
    w.realQuotes = 1;
    w.seed([{ ended: { why: 'gave-up', at: w.clock.now() - 1000 } }]);
    await w.ready();
    w.session.acceptStill(true);
    w.bridge = bridge;
    w.session.acceptHistory(true);
    await w.session.pay();
    expect(w.count(`history ${deposit(1)}`)).toBeGreaterThan(0);
    expect(w.count('wallet.send')).toBe(at === 'nothing-yet' ? 1 : 0);
    if (at === 'unread') expect(w.notice()).toBe('ROUTE_UNREAD');
    if (at === 'something') expect(w.pay('unclear')).toMatchObject({ depositAddress: deposit(1), text: say(UNCLEAR.earlier()) });
    expect(w.record()?.attempts[0]?.ended === null).toBe(at === 'something');
  });

  test('P2 the bridge is not asked while the terms are not accepted: nothing is known then', async () => {
    const w = world();
    onZcash(w, UNREADABLE);
    w.seed([{ askedAt: w.clock.now() - 2 * LIMITS.unclearWaitMs }]);
    w.session.start();
    await settled();
    expect(seen(w).at).toBe('unread');
    expect(await w.session.giveUp(ALL)).toMatchObject({ code: 'GIVE_UP_ROUTE_UNREAD' });
    expect(w.count('bridge')).toBe(0);
  });

  test('the look at the bridge is made at that moment, however new the last one is', async () => {
    const w = await unclear((x) => onZcash(x, UNREADABLE));
    expect(w.count('bridge')).toBe(1);
    w.bridge = async () => STILL;
    expect(await w.session.giveUp(ALL)).toMatchObject({ code: 'GIVE_UP_ROUTE_UNREAD' });
    expect(w.count('bridge')).toBe(2);
  });

  test('M7 every payment that was given up is looked for', async () => {
    const w = accepted();
    const [one, two] = [tAddress(50), tAddress(51)];
    w.seed([one, two].map((depositAddress) => ({ depositAddress, ended: { why: 'gave-up' as const, at: 1 } })));
    w.history = async (a) => (a === two ? FOUND : NOTHING);
    await w.ready();
    await w.session.pay();
    expect(w.pay('unclear').depositAddress).toBe(two);
    expect(w.count(`history ${one}`)).toBe(1);
    expect(w.count('wallet.send')).toBe(0);
  });

  test('M7 stop() while the bridge is asked ends the press without a word', async () => {
    const w = accepted();
    onZcash(w, UNREADABLE);
    w.seed([{ depositAddress: tAddress(50), ended: { why: 'gave-up', at: 1 } }]);
    await w.ready();
    w.bridge = () => new Promise(() => {});
    const press = w.session.pay();
    await settled();
    expect(w.pay('preparing').doing).toBe('last-check');
    w.session.stop();
    await press;
    expect(w.pay('idle').notice).toBeNull();
    expect([w.clock.timers(), w.browser.held.size, w.count('wallet.send')]).toEqual([0, 0, 0]);
  });

  test('M7 stop() while Zcash is asked: the bridge is not asked any more', async () => {
    const w = accepted();
    w.seed([{ depositAddress: tAddress(50), ended: { why: 'gave-up', at: 1 } }]);
    await w.ready();
    const history = later<unknown>();
    w.history = () => history.promise;
    const press = w.session.pay();
    await settled();
    w.session.stop();
    history.resolve(UNREADABLE);
    await press;
    expect(w.pay('idle').notice).toBeNull();
    expect([w.count('bridge'), w.clock.timers(), w.count('wallet.send')]).toEqual([1, 0, 0]);
  });

  test('M2 what the regular reading hears while a payment is given up counts too', async () => {
    const w = await unclear();
    const history = later<unknown>();
    w.history = () => history.promise;
    const answer = w.session.giveUp(ALL);
    await settled();
    // The route had nothing a moment ago, and has something now.
    w.status = record('KNOWN_DEPOSIT_TX');
    await w.clock.advance(LIMITS.pollMs);
    expect(seen(w).at).toBe('something');
    history.resolve(NOTHING);
    expect(await answer).toMatchObject({ code: 'GIVE_UP_ROUTE_SEEN' });
    expect(w.record()?.attempts[0]?.ended).toBeNull();
    expect(seen(w).at).toBe('something');
  });

  test('M2 a deposit that Zcash has shown once is not taken back: not by sources that fail, and not by one that has nothing', async () => {
    const w = await unclear((x) => onZcash(x, FOUND));
    for (const answer of [UNREADABLE, NOTHING]) {
      onZcash(w, answer);
      expect(await w.session.giveUp(ALL)).toMatchObject({ code: 'GIVE_UP_ROUTE_SEEN' });
      expect(seen(w).text).toBe(ROUTE_SAYS['something-on-zcash']());
    }
  });
});

describe('the route decides before Zcash', () => {
  test.each<[string, () => Promise<unknown>, string]>([
    ['has seen something', record('KNOWN_DEPOSIT_TX'), 'something'],
    ['has a record that cannot be read', async () => null, 'something'],
    ['gives no answer', async () => { throw new Error('x'); }, 'unread'],
  ])('when it %s nobody else is asked', async (_name, status, at) => {
    const w = await unclear((x) => {
      x.status = status;
      onZcash(x, NOTHING);
    });
    expect(seen(w).at).toBe(at);
    await w.session.giveUp(ALL);
    expect(w.count('history') + w.count('bridge')).toBe(0);
  });
});

describe('the regular reading', () => {
  test('looks on Zcash in the first round and in every fourth one after it, and the last outcome counts in between', async () => {
    const w = await unclear(() => {}, MINUTE);
    const history = `history ${deposit(1)}`;
    expect(w.count(history)).toBe(1);
    onZcash(w, FOUND);
    await w.clock.advance(3 * LIMITS.pollMs);
    expect([w.count('route.status'), w.count(history)]).toEqual([4, 1]);
    expect(seen(w)).toMatchObject({ at: 'nothing-yet', text: ROUTE_SAYS['nothing-on-zcash'](), readAt: w.clock.now() });
    await w.clock.advance(LIMITS.pollMs);
    expect(w.count(history)).toBe(2);
    expect(seen(w).at).toBe('something');
    // Nothing is left to find out there: only the route can still name the transaction.
    await w.clock.advance(8 * LIMITS.pollMs);
    expect([w.count('route.status'), w.count(history)]).toEqual([13, 2]);
    expect(seen(w)).toMatchObject({ at: 'something', text: ROUTE_SAYS['something-on-zcash'](), readAt: w.clock.now() });
  });

  test('says at once what the route says, and goes on while a lookup never ends', async () => {
    const w = await unclear((x) => void (x.history = () => new Promise(() => {})));
    expect(seen(w)).toMatchObject({ at: 'nothing-yet', text: ROUTE_SAYS['nothing-yet']() });
    await w.clock.advance(4 * LIMITS.pollMs);
    expect([w.count('route.status'), w.count('history')]).toEqual([5, 2]);
    w.status = record('PENDING_DEPOSIT', [{ hash: TXID }]);
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent')).toMatchObject({ txid: TXID, source: 'route' });
  });

  test('goes on while a look at the bridge never ends', async () => {
    const w = await unclear((x) => {
      onZcash(x, UNREADABLE);
      x.bridge = () => new Promise(() => {});
    });
    expect(seen(w).at).toBe('nothing-yet');
    await w.clock.advance(LIMITS.bridgeAnswerMs);
    expect(seen(w)).toMatchObject({ at: 'unread', text: ROUTE_SAYS['bridge-unread']() });
    await w.clock.advance(3 * LIMITS.pollMs);
    expect(w.count('route.status')).toBe(4);
  });

  test('the word of the route takes the place of an older lookup, and a route that fails takes nothing back', async () => {
    const w = await unclear();
    w.status = FAILS;
    await w.clock.advance(LIMITS.pollMs);
    expect(seen(w).at).toBe('unread');
    w.status = record('PROCESSING');
    await w.clock.advance(LIMITS.pollMs);
    const known = seen(w);
    expect(known).toMatchObject({ at: 'something', text: ROUTE_SAYS.something(true), readAt: w.clock.now() });
    w.status = FAILS;
    await w.clock.advance(LIMITS.pollMs);
    // It is as old as the last answer.
    expect(seen(w)).toEqual(known);
  });

  test('a record of the route that could not be read is no deposit any more once the route can be read and has nothing', async () => {
    const w = await unclear((x) => void (x.status = async () => null));
    expect(seen(w)).toMatchObject({ at: 'something', readable: false });
    w.status = record('PENDING_DEPOSIT');
    await w.clock.advance(LIMITS.pollMs);
    expect(seen(w).at).toBe('nothing-yet');
  });

  test('one screen does not say that the bridge moves and that it recorded nothing', async () => {
    const w = await unclear((x) => onZcash(x, UNREADABLE), LIMITS.bridgeTrackAfterMs - 30_000);
    expect(seen(w).text).toBe(ROUTE_SAYS['bridge-moving']());
    w.bridge = async () => STILL;
    const both: string[] = [];
    w.session.subscribe(() => {
      const { bridge, pay } = w.snap();
      if (bridge.at === 'still' && pay.at === 'unclear' && pay.seen.text === ROUTE_SAYS['bridge-moving']()) both.push(bridge.text);
    });
    for (let i = 0; i < 60; i++) await w.clock.advance(1000);
    expect([both, w.snap().bridge.at, seen(w).text]).toEqual([[], 'still', ROUTE_SAYS['bridge-still']()]);
  });

  test('P2 stop() while the route is asked: Zcash is not asked any more', async () => {
    const route = later<unknown>();
    const w = await unclear((x) => void (x.status = () => route.promise));
    w.session.stop();
    const asked = w.calls.length;
    route.resolve({ status: 'PENDING_DEPOSIT', swapDetails: {} });
    await settled();
    expect(w.calls.slice(asked)).toEqual([]);
  });

  /** A payment whose id nobody knew in time. In the round that finds this out the first question to this service gets its answer after `stop()`. */
  test.each(['route', 'zcash'] as const)('stop() while a service is asked for an id whose time is over: nobody else is asked and nothing is stored (%s)', async (service) => {
    const w = accepted();
    w.seed([{ txid: TXID, source: 'wallet', sentAt: w.clock.now(), openUntil: w.clock.now() + 1000 }]);
    w.session.start();
    await w.clock.advance(LIMITS.pollMs + 1000);
    w.pay('sent');
    const answer = later<unknown>();
    if (service === 'route') w.status = () => answer.promise;
    else w.zcashTx = () => answer.promise;
    await w.clock.advance(LIMITS.pollMs);
    w.session.stop();
    const asked = w.calls.length;
    const before = JSON.stringify(w.record());
    answer.resolve(service === 'route' ? { status: 'PENDING_DEPOSIT', swapDetails: {} } : null);
    await w.clock.advance(MINUTE);
    expect(w.calls.slice(asked)).toEqual([]);
    expect(JSON.stringify(w.record())).toBe(before);
    w.pay('sent');
  });

  test('an older lookup that answers late does not take the place of a newer one', async () => {
    const first = later<unknown>();
    const w = await unclear((x) => void (x.history = () => first.promise));
    onZcash(w, FOUND);
    await w.clock.advance(4 * LIMITS.pollMs);
    expect(seen(w).at).toBe('something');
    first.resolve(NOTHING);
    await settled();
    expect(seen(w).at).toBe('something');
  });

  test('what was heard about one payment says nothing about the next one', async () => {
    const w = await unclear((x) => onZcash(x, NOTHING));
    expect(await w.session.giveUp(ALL)).toBeNull();
    w.realQuotes = 1;
    w.send = async () => { throw new Error('synthetic'); };
    const history = later<unknown>();
    await settled();
    await w.session.connect();
    await settled();
    w.history = (a) => (a === deposit(2) ? history.promise : Promise.resolve(NOTHING));
    await w.session.pay();
    await settled();
    expect(w.pay('unclear').depositAddress).toBe(deposit(2));
    expect(seen(w).text).toBe(ROUTE_SAYS['nothing-yet']());
  });
});

test('a lookup for a payment that was declined says nothing about the one after it', async () => {
  const w = world();
  const [wallet, history] = [later<unknown>(), later<unknown>()];
  w.send = () => wallet.promise;
  await w.ready();
  // The refund address is looked up again, because its answer has become old as well.
  w.history = (a) => (a === deposit(1) ? history.promise : a === MINE ? Promise.resolve(NOTHING) : new Promise(() => {}));
  const press = w.session.pay();
  await w.clock.advance(LIMITS.walletOverdueMs);
  await press;
  expect(w.count(`history ${deposit(1)}`)).toBe(1);
  wallet.reject(DECLINE());
  await settled();
  w.send = async () => { throw new Error('synthetic'); };
  // The quote of that payment has become too old, so the next one goes to another address.
  await w.clock.advance(LIMITS.realQuoteMaxAgeMs + 1000);
  await w.session.pay();
  expect(w.pay('unclear').depositAddress).toBe(deposit(2));
  history.resolve(FOUND);
  await settled();
  expect(seen(w)).toMatchObject({ at: 'nothing-yet', text: ROUTE_SAYS['nothing-yet']() });
});

describe('a decline while public data has seen the payment', () => {
  test.each<[string, (w: World) => void, RegExp]>([
    ['the route', (w) => void (w.status = record('KNOWN_DEPOSIT_TX')), /declined, but something was seen for it/],
    ['a record that cannot be read', (w) => void (w.status = async () => null), /declined, but the route has a record for it that this page cannot read/],
    ['Zcash', (w) => onZcash(w, FOUND), /declined, but something was seen for it/],
  ])('M2 the lock stays, and the text names both: %s', async (_name, change, says) => {
    const w = world();
    const answer = later<unknown>();
    w.send = () => answer.promise;
    await w.ready();
    const press = w.session.pay();
    await settled();
    change(w);
    await w.clock.advance(LIMITS.walletOverdueMs);
    await press;
    expect(seen(w).at).toBe('something');
    answer.reject(DECLINE());
    await settled();
    expect(w.pay('unclear').text).toMatch(says);
    expect(w.record()?.attempts[0]?.ended).toBeNull();
    expect(w.codes()).toEqual(['NOT_NOW']);
  });
});

/** A press whose wallet says nothing for six minutes. `change`: what the outside knows by then. */
async function overdue(change: (w: World) => void = () => {}) {
  const w = world();
  const answer = later<unknown>();
  w.send = () => answer.promise;
  await w.ready();
  const press = w.session.pay();
  await settled();
  change(w);
  await w.clock.advance(LIMITS.walletOverdueMs);
  await press;
  w.pay('unclear');
  /** The payer presses again, and this is where the wallet was asked to pay to in all. */
  const paidTo = async (): Promise<string[]> => {
    w.send = async () => TXID_2;
    await w.clock.advance(1000);
    await w.session.pay();
    return w.calls.filter((c) => c.startsWith('wallet.send')).map((c) => c.split(' ')[1] as string);
  };
  return { w, answer, paidTo };
}

describe('M2 a deposit that was seen, and an attempt that ends', () => {
  test.each<[string, (w: World) => void]>([
    ['Zcash', (w) => onZcash(w, FOUND)],
    ['the route', (w) => void (w.status = record('KNOWN_DEPOSIT_TX'))],
  ])('M2 a decline while the route fails for a moment ends nothing: seen by %s', async (_name, change) => {
    const { w, answer, paidTo } = await overdue(change);
    w.status = FAILS;
    await w.clock.advance(LIMITS.pollMs);
    expect(seen(w).at).toBe('something');
    answer.reject(DECLINE());
    await settled();
    expect(w.pay('unclear').text).toMatch(/declined, but/);
    w.status = record('PENDING_DEPOSIT');
    expect(await paidTo()).toEqual([deposit(1)]);
  });

  test('M2 a lookup that finds the deposit after the decline makes the attempt the payment again', async () => {
    const history = later<unknown>();
    const { w, answer, paidTo } = await overdue((x) => void (x.history = (a) => (a === MINE ? Promise.resolve(NOTHING) : history.promise)));
    answer.reject(DECLINE());
    await settled();
    expect(w.notice()).toBe('DECLINED');
    history.resolve(FOUND);
    await settled();
    expect(w.pay('unclear')).toMatchObject({ depositAddress: deposit(1), text: say(UNCLEAR.declined()) });
    expect(w.record()?.attempts[0]?.ended).toBeNull();
    expect(await paidTo()).toEqual([deposit(1)]);
  });

  test('M2 M7 a deposit that is found while the payer presses again: the wallet is not asked', async () => {
    const [history, account] = [later<unknown>(), later<unknown>()];
    const { w, answer } = await overdue((x) => void (x.history = (a) => (a === MINE ? Promise.resolve(NOTHING) : history.promise)));
    answer.reject(DECLINE());
    await settled();
    w.accountAnswer = () => account.promise;
    const press = w.session.pay();
    await settled();
    expect(w.pay('preparing').doing).toBe('last-check');
    history.resolve(FOUND);
    await settled();
    account.resolve({ chainId: 'zcash:mainnet', transparent: MINE, shielded: SHIELDED });
    await press;
    expect(w.count('wallet.send')).toBe(1);
    expect(w.pay('unclear')).toMatchObject({ depositAddress: deposit(1), text: say(UNCLEAR.declined()) });
  });

  test('M2 giving up: a record of the route that nobody can read counts, although Zcash has nothing', async () => {
    const w = await unclear();
    const history = later<unknown>();
    w.history = () => history.promise;
    const answer = w.session.giveUp(ALL);
    await settled();
    w.status = async () => null;
    await w.clock.advance(LIMITS.pollMs);
    expect(seen(w)).toMatchObject({ at: 'something', readable: false });
    history.resolve(NOTHING);
    expect(await answer).toMatchObject({ code: 'GIVE_UP_ROUTE_SEEN' });
    expect(w.record()?.attempts[0]?.ended).toBeNull();
  });

  test('P2 a lookup for a payment that is not on the screen any more asks nobody else', async () => {
    const history = later<unknown>();
    const { w, answer } = await overdue((x) => void (x.history = (a) => (a === MINE ? Promise.resolve(NOTHING) : history.promise)));
    answer.reject(DECLINE());
    await settled();
    const looks = w.count('bridge');
    history.resolve(UNREADABLE);
    await settled();
    expect([w.notice(), w.count('bridge')]).toEqual(['DECLINED', looks]);
  });

  test('M2 giving up: a deposit that is found while the page waits for the lock counts too', async () => {
    const w = await unclear();
    const { run } = w.ports.tabs;
    const lock = later<void>();
    w.ports.tabs.run = async (name, work) => {
      await lock.promise;
      return run(name, work);
    };
    const answer = w.session.giveUp(ALL);
    await settled();
    w.status = record('KNOWN_DEPOSIT_TX');
    await w.clock.advance(LIMITS.pollMs);
    expect(seen(w).at).toBe('something');
    lock.resolve();
    expect(await answer).toMatchObject({ code: 'GIVE_UP_ROUTE_SEEN' });
    expect(w.record()?.attempts[0]?.ended).toBeNull();
  });

  test('M2 the same while another tab has the lock: this tab comes back to it', async () => {
    const history = later<unknown>();
    const { w, answer } = await overdue((x) => void (x.history = (a) => (a === MINE ? Promise.resolve(NOTHING) : history.promise)));
    answer.reject(DECLINE());
    await settled();
    w.browser.held.add(w.key);
    history.resolve(FOUND);
    await settled();
    w.browser.held.delete(w.key);
    await w.clock.advance(LIMITS.otherTabMs + 1000);
    expect(w.pay('unclear').depositAddress).toBe(deposit(1));
  });

  test('M2 what is heard while the payment is given up counts, also when the route fails after it', async () => {
    const w = await unclear();
    await w.clock.advance(3 * LIMITS.pollMs);
    const slow = later<unknown>();
    w.history = () => slow.promise;
    const answer = w.session.giveUp(ALL);
    await settled();
    onZcash(w, FOUND);
    await w.clock.advance(LIMITS.pollMs);
    expect(seen(w).text).toBe(ROUTE_SAYS['something-on-zcash']());
    w.status = FAILS;
    await w.clock.advance(LIMITS.pollMs);
    slow.resolve(NOTHING);
    expect(await answer).toMatchObject({ code: 'GIVE_UP_ROUTE_SEEN' });
    expect(w.record()?.attempts[0]?.ended).toBeNull();
  });
});

test('M2 what the payer said about one request to the wallet does not give up the next one to the same address', async () => {
  const { w, answer } = await overdue();
  const slow = later<unknown>();
  w.history = (a) => (a === MINE ? Promise.resolve(NOTHING) : slow.promise);
  const givingUp = w.session.giveUp({ ...ALL, declinedMyself: true });
  await settled();
  answer.reject(DECLINE());
  await settled();
  expect(w.notice()).toBe('DECLINED');
  // The quote is still good, so the second request goes to the same address. How it ended is not known.
  w.send = async () => { throw new Error('synthetic'); };
  await w.clock.advance(1000);
  await w.session.pay();
  expect(w.pay('unclear').depositAddress).toBe(deposit(1));
  slow.resolve(NOTHING);
  expect(await givingUp).toMatchObject({ code: 'GIVE_UP_NOT_NOW' });
  expect(w.record()?.attempts.map((a) => a.ended?.why ?? null)).toEqual(['declined', null]);
});

describe('T2 an index of Zcash that hangs behind has not seen the block of the payment', () => {
  /** The real reader over made-up answers: the first index has nothing for a deposit address and ends at this height, the second fails. */
  const endsAt = (height: number) => (address: string, upTo?: number) =>
    addressHistory(
      address,
      {
        fetch: (async (url: unknown) => {
          if (!String(url).includes('zecblock')) throw new Error('synthetic');
          const data = { address, type: 'transparent', txCount: 0, transactions: [], totalReceived: 0, balance: 0 };
          return new Response(JSON.stringify({ data, meta: { network: 'mainnet', indexedHeight: height } }));
        }) as typeof fetch,
      },
      upTo,
    );
  const TWO_WEEKS_OLD = ZCASH_INDEX_HEIGHT_FLOOR + 1;

  test.each([[TWO_WEEKS_OLD, 'unread', 'GIVE_UP_ROUTE_UNREAD'], [zcashHeightAt(Date.UTC(2100, 0, 1)), 'nothing-yet', null]] as const)('M2 giving up: it ends at %i', async (height, at, no) => {
    const w = await unclear((x) => {
      x.history = endsAt(height);
      x.bridge = async () => STILL;
    });
    expect(seen(w).at).toBe(at);
    expect((await w.session.giveUp(ALL))?.code ?? null).toBe(no);
  });

  test('M7 the wallet is not asked again on its word', async () => {
    const w = accepted();
    w.history = endsAt(TWO_WEEKS_OLD);
    w.bridge = async () => STILL;
    w.realQuotes = 1;
    w.seed([{ askedAt: w.clock.now() - 40 * MINUTE, ended: { why: 'gave-up', at: w.clock.now() - 1000 } }]);
    await w.ready();
    w.session.acceptStill(true);
    await w.session.pay();
    expect([w.notice(), w.count('wallet.send')]).toEqual(['ROUTE_UNREAD', 0]);
  });

  test('the time is named for a deposit address only: what the payer sees about the own address does not get stricter', async () => {
    const w = accepted();
    const asked: Array<[string, boolean]> = [];
    w.history = async (a, upTo) => (asked.push([a, upTo !== undefined]), NOTHING);
    w.realQuotes = 1;
    w.seed([{ ended: { why: 'gave-up', at: 1 } }]);
    await w.ready();
    await w.session.pay();
    expect(asked).toEqual([[MINE, false], [deposit(1), true]]);
  });
});
