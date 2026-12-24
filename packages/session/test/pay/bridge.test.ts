// The look at the bridge that credits ZEC: when it is made, what it stops, what the payer accepts (M13, section 5.7).
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../../src/config.js';
import { settled } from '../clock.js';
import { DECLINE, MINE, MINUTE, OTHER, SHIELDED, TXID, deposit, later, world, type World } from './world.js';

const MOVING = async (): Promise<unknown> => ({ moving: true });
const STILL = async (): Promise<unknown> => ({ moving: false, quietMs: 20 * MINUTE + 59_000 });
const FAILS = async (): Promise<unknown> => { throw new Error('synthetic words of a node'); };
const at = (w: World): string => w.snap().bridge.at;
const text = (w: World): string => {
  const { bridge } = w.snap();
  return 'text' in bridge ? bridge.text : '';
};
const record = (status: string) => async (): Promise<unknown> => ({ status, swapDetails: {} });

async function ready(bridge: () => Promise<unknown> = MOVING): Promise<World> {
  const w = world();
  w.bridge = bridge;
  await w.ready();
  return w;
}
/** The page is hidden for this long, so nothing is renewed by itself. */
async function away(w: World, ms: number): Promise<void> {
  w.visible = false;
  await w.clock.advance(ms);
}

describe('when the bridge is looked at', () => {
  test('P2 never before the terms are accepted, and then with the first quote', async () => {
    const w = world();
    w.account = MINE;
    w.session.start();
    await settled();
    await w.clock.advance(3 * MINUTE);
    for (const l of w.visibleListeners) l();
    await w.session.pay();
    expect(w.count('bridge')).toBe(0);
    expect(w.snap().bridge).toEqual({ at: 'none' });
    w.session.acceptTerms(true);
    expect(w.snap().bridge).toEqual({ at: 'asking' });
    await settled();
    expect([w.count('bridge'), w.count('route.quote dry')]).toEqual([1, 1]);
    expect(w.snap().bridge).toEqual({ at: 'moving', readAt: w.clock.now() });
  });

  test('not while no quote may be asked for: there is no wallet and no refund address', async () => {
    const w = world();
    w.walletThere = false;
    w.session.start();
    w.session.acceptTerms(true);
    await w.clock.advance(3 * MINUTE);
    expect(w.count('bridge')).toBe(0);
  });

  test.each<[string, () => Promise<unknown>, number]>([
    ['it moves', MOVING, LIMITS.bridgeMaxAgeMs],
    ['it stands still', STILL, LIMITS.bridgeAgainMs],
    ['there was no answer', FAILS, LIMITS.bridgeAgainMs],
  ])('again after a while when %s', async (_name, bridge, ms) => {
    const w = await ready(bridge);
    await w.clock.advance(ms - 1000);
    expect(w.count('bridge')).toBe(1);
    await w.clock.advance(1000);
    expect(w.count('bridge')).toBe(2);
    await w.clock.advance(ms - 1000);
    expect(w.count('bridge')).toBe(2);
    await w.clock.advance(1000);
    expect(w.count('bridge')).toBe(3);
  });

  test('only while the page is visible and the payer is there, and at once when the page comes back', async () => {
    const w = await ready();
    await away(w, 5 * MINUTE);
    expect(w.count('bridge')).toBe(1);
    w.visible = true;
    for (const l of w.visibleListeners) l();
    expect(w.count('bridge')).toBe(2);
    await w.clock.advance(LIMITS.quoteIdleMs + 5 * MINUTE);
    const looks = w.count('bridge');
    await w.clock.advance(20 * MINUTE);
    expect(w.count('bridge')).toBe(looks);
    // An act of the payer, also this one, brings it back.
    w.session.acceptStill(true);
    await w.clock.advance(1000);
    expect(w.count('bridge')).toBe(looks + 1);
  });

  test('a payer who waits until it moves again, as the text says, is told when it does', async () => {
    const w = await ready(STILL);
    await w.clock.advance(LIMITS.quoteIdleMs + MINUTE);
    const looks = w.count('bridge');
    const quotes = w.count('route.quote dry');
    await w.clock.advance(60 * MINUTE);
    // Seldom, as the payer does nothing, and nobody else is asked anything.
    expect([w.count('bridge') - looks, w.count('route.quote dry')]).toEqual([60 * MINUTE / LIMITS.bridgeWaitMs, quotes]);
    w.bridge = MOVING;
    await w.clock.advance(LIMITS.bridgeWaitMs);
    expect([at(w), w.codes()]).toEqual(['moving', []]);
    // Then it has said what there was to say.
    const after = w.count('bridge');
    await w.clock.advance(60 * MINUTE);
    expect(w.count('bridge')).toBe(after);
  });

  test('one look at a time, and a renewal shows nothing until it has its answer', async () => {
    const w = await ready();
    const answer = later<unknown>();
    w.bridge = () => answer.promise;
    await w.clock.advance(LIMITS.bridgeMaxAgeMs);
    const before = w.snap().bridge;
    expect(before.at).toBe('moving');
    for (const l of w.visibleListeners) l();
    await w.clock.advance(5000);
    expect(w.count('bridge')).toBe(2);
    expect(w.snap().bridge).toBe(before);
    answer.resolve({ moving: false, quietMs: 20 * MINUTE });
    await settled();
    expect(w.snap().bridge).toMatchObject({ at: 'still', quietMs: 20 * MINUTE, accepted: false, readAt: w.clock.now() });
  });

  test('its age counts from the question, not from the answer', async () => {
    const w = world();
    const answer = later<unknown>();
    w.bridge = () => answer.promise;
    await w.ready();
    await w.clock.advance(9000);
    w.bridge = MOVING;
    answer.resolve({ moving: true });
    await w.clock.advance(LIMITS.bridgeMaxAgeMs - 10_000);
    expect(w.count('bridge')).toBe(1);
    await w.clock.advance(1000);
    expect(w.count('bridge')).toBe(2);
  });

  test('a port that never answers is given up after a while, and its late answer changes nothing', async () => {
    const answer = later<unknown>();
    const w = await ready(() => answer.promise);
    await w.clock.advance(LIMITS.bridgeAnswerMs - 1);
    expect(at(w)).toBe('asking');
    await w.clock.advance(1);
    expect(at(w)).toBe('unread');
    answer.resolve({ moving: false, quietMs: 20 * MINUTE });
    await settled();
    expect(at(w)).toBe('unread');
    expect(w.codes()).toEqual([]);
  });

  test.each<[string, () => any]>([
    ['an error', FAILS],
    ['an error at once', () => { throw new Error('at once'); }],
    ['nothing', async () => undefined],
    ['no object', async () => 5],
    ['an empty object', async () => ({})],
    ['a word in place of yes', async () => ({ moving: 'yes' })],
    ['a stand-still without its length', async () => ({ moving: false })],
    ['a length that is no number', async () => ({ moving: false, quietMs: Number.NaN })],
    ['a length below nothing', async () => ({ moving: false, quietMs: -1 })],
    ['a length that is no stand-still yet', async () => ({ moving: false, quietMs: LIMITS.bridgeQuietMs - 1 })],
    ['a length without end', async () => ({ moving: false, quietMs: Infinity })],
    ['a length as a text', async () => ({ moving: false, quietMs: '900000' })],
  ])('T2 an answer that cannot be used says nothing: %s', async (_name, answer) => {
    const w = world();
    w.ports.bridge = answer;
    await w.ready();
    expect(w.snap().bridge).toEqual({ at: 'unread', readAt: w.clock.now(), text: expect.stringMatching(/could not be checked/) });
    expect(w.codes()).toEqual([]);
  });

  test('nothing is left of a look after stop(), and its answer changes nothing in the next run', async () => {
    const w = world();
    const first = later<unknown>();
    w.bridge = () => first.promise;
    await w.ready();
    w.session.stop();
    expect(w.clock.timers()).toBe(0);
    const second = later<unknown>();
    w.bridge = () => second.promise;
    w.session.start();
    await settled();
    expect(w.count('bridge')).toBe(2);
    first.resolve({ moving: false, quietMs: 20 * MINUTE });
    await settled();
    expect(at(w)).toBe('asking');
    // The look of this run goes on: no other one is started, and its answer is taken.
    await w.clock.advance(1000);
    expect(w.count('bridge')).toBe(2);
    second.resolve({ moving: true });
    await settled();
    expect(at(w)).toBe('moving');
    w.session.stop();
    expect(w.clock.timers()).toBe(0);
  });

  test('a renewal that stop() cut off does not make the look before it younger', async () => {
    const w = await ready();
    w.bridge = () => new Promise(() => {});
    await w.clock.advance(LIMITS.bridgeMaxAgeMs + 5000);
    expect(w.count('bridge')).toBe(2);
    w.session.stop();
    w.bridge = STILL;
    w.session.start();
    await settled();
    await w.session.connect();
    await w.session.pay();
    expect(w.notice()).toBe('BRIDGE_STILL');
    expect(w.count('wallet.send')).toBe(0);
  });
});

describe('M13 a bridge that stands still', () => {
  test('M13 stops the press until the payer accepts it, and says for how long', async () => {
    const w = await ready(STILL);
    expect(w.snap().bridge).toMatchObject({ at: 'still', accepted: false, text: expect.stringMatching(/recorded nothing for at least 20 minutes\./) });
    expect(w.snap().blockers).toEqual([{ code: 'BRIDGE_STILL', text: text(w) }]);
    await w.session.pay();
    expect(w.notice()).toBe('BRIDGE_STILL');
    expect(w.count('wallet.send') + w.count('route.quote real')).toBe(0);
    w.session.acceptStill(true);
    expect(w.snap().bridge).toMatchObject({ at: 'still', accepted: true });
    expect(w.codes()).toEqual([]);
    await w.session.pay();
    expect(w.pay('sent').txid).toBe(TXID);
  });

  test('M13 is the last of the reasons that lie before a press', async () => {
    const w = await ready(STILL);
    w.quoteChange = (a) => ({ ...a, timestamp: new Date(w.clock.now() - 10 * MINUTE).toISOString() });
    w.history = async () => ({ outcome: 'HAS_HISTORY', txCount: 1 });
    await w.session.refreshQuote();
    w.session.useRefundAddress(OTHER, true);
    await settled();
    expect(w.codes()).toEqual(['HISTORY_ACCEPT', 'CLOCK', 'BRIDGE_STILL']);
  });

  test('M13 the payer can take the acceptance back, also during a press', async () => {
    const w = await ready(STILL);
    w.session.acceptStill(true);
    w.session.acceptStill(false);
    expect(w.codes()).toEqual(['BRIDGE_STILL']);
    w.session.acceptStill(true);
    const account = later<unknown>();
    w.accountAnswer = () => account.promise;
    const press = w.session.pay();
    await settled();
    expect(w.pay('preparing').doing).toBe('last-check');
    w.session.acceptStill(false);
    account.resolve({ chainId: 'zcash:mainnet', transparent: MINE, shielded: SHIELDED });
    await press;
    expect(w.notice()).toBe('BRIDGE_STILL');
    expect(w.count('wallet.send')).toBe(0);
  });

  test('M13 the acceptance outlives a look that finds the same, one without an answer, and a new quote', async () => {
    const w = await ready(STILL);
    w.session.acceptStill(true);
    await w.clock.advance(LIMITS.bridgeAgainMs);
    expect(w.count('bridge')).toBe(2);
    expect(w.codes()).toEqual([]);
    const known = w.snap().bridge;
    w.bridge = FAILS;
    await w.clock.advance(LIMITS.bridgeAgainMs);
    // What was found stays, as old as it is.
    expect([w.count('bridge'), w.snap().bridge]).toEqual([3, known]);
    w.bridge = STILL;
    await w.session.refreshQuote();
    await w.clock.advance(LIMITS.bridgeAgainMs);
    expect(w.snap().bridge).toMatchObject({ at: 'still', accepted: true });
    expect(w.codes()).toEqual([]);
  });

  test('M13 the acceptance ends when the bridge moves: the next stand-still is another one', async () => {
    const w = await ready(STILL);
    w.session.acceptStill(true);
    w.bridge = MOVING;
    await w.clock.advance(LIMITS.bridgeAgainMs);
    expect(at(w)).toBe('moving');
    w.bridge = STILL;
    await w.clock.advance(LIMITS.bridgeMaxAgeMs);
    expect(w.codes()).toEqual(['BRIDGE_STILL']);
  });

  test('M13 the acceptance is for one stand-still: a shorter one means that the bridge has moved since', async () => {
    const w = await ready(async () => ({ moving: false, quietMs: 120 * MINUTE }));
    w.session.acceptStill(true);
    await away(w, 3 * 60 * MINUTE);
    // Reaches back to the last look that found the accepted one.
    w.bridge = async () => ({ moving: false, quietMs: 3 * 60 * MINUTE + 5000 });
    w.visible = true;
    await w.session.connect();
    await w.clock.advance(1000);
    expect(w.snap().bridge).toMatchObject({ at: 'still', accepted: true });
    await away(w, 3 * 60 * MINUTE);
    w.bridge = async () => ({ moving: false, quietMs: 30 * MINUTE });
    await w.session.pay();
    expect(w.notice()).toBe('BRIDGE_STILL');
    expect(w.count('wallet.send')).toBe(0);
  });

  test('M13 a look without an answer does not open the way past a stand-still that nobody accepted', async () => {
    const w = await ready(STILL);
    w.bridge = FAILS;
    await w.clock.advance(LIMITS.bridgeAgainMs);
    expect(w.codes()).toEqual(['BRIDGE_STILL']);
    await w.session.pay();
    // Also when the last answer is too old for a press, and its own look fails.
    await away(w, 60 * MINUTE);
    await w.session.pay();
    expect(w.notice()).toBe('BRIDGE_STILL');
    expect(w.count('wallet.send')).toBe(0);
  });

  test('M13 taking the acceptance back counts, whatever the last look said', async () => {
    const w = await ready(STILL);
    w.session.acceptStill(true);
    w.bridge = FAILS;
    await w.clock.advance(LIMITS.bridgeAgainMs);
    w.session.acceptStill(false);
    w.bridge = STILL;
    await w.clock.advance(LIMITS.bridgeAgainMs);
    expect(w.codes()).toEqual(['BRIDGE_STILL']);
  });

  test('M13 a press is not refused for a stand-still that was found long ago and is over', async () => {
    const w = await ready(STILL);
    await w.session.pay();
    expect(w.notice()).toBe('BRIDGE_STILL');
    w.bridge = MOVING;
    await away(w, 3 * 60 * MINUTE);
    await w.session.pay();
    w.pay('sent');
  });

  test('the notice of a refused press goes when the reason is over', async () => {
    const w = await ready(STILL);
    await w.session.pay();
    expect(w.notice()).toBe('BRIDGE_STILL');
    w.bridge = MOVING;
    await w.clock.advance(LIMITS.bridgeAgainMs);
    expect([at(w), w.notice()]).toEqual(['moving', null]);
  });

  test.each([['it moves', MOVING], ['there was no answer', FAILS]])('M13 accepting ahead of time does nothing: %s', async (_name, bridge) => {
    const w = world();
    w.bridge = bridge;
    w.session.acceptStill(true);
    await w.ready();
    w.session.acceptStill(true);
    w.bridge = STILL;
    await w.clock.advance(LIMITS.bridgeMaxAgeMs);
    expect(w.codes()).toEqual(['BRIDGE_STILL']);
  });
});

describe('M13 the look of a press', () => {
  test('M13 a look that is recent is enough, up to its last moment', async () => {
    const w = await ready();
    await away(w, LIMITS.bridgeMaxAgeMs);
    w.bridge = STILL;
    await w.session.pay();
    w.pay('sent');
    expect(w.count('bridge')).toBe(1);
  });

  test('M13 an older one is renewed: the bridge stopped since, and nothing is sent', async () => {
    const w = await ready();
    await away(w, LIMITS.bridgeMaxAgeMs + 1);
    w.bridge = STILL;
    expect(w.codes()).toEqual([]);
    await w.session.pay();
    expect(w.count('bridge')).toBe(2);
    expect(w.pay('idle').notice).toEqual({ code: 'BRIDGE_STILL', text: `${text(w)} Nothing was sent.` });
    expect(w.count('wallet.send')).toBe(0);
    expect(w.record()).toBeNull();
    // Accepted, the same real quote is used.
    w.session.acceptStill(true);
    await w.session.pay();
    w.pay('sent');
    expect(w.count('route.quote real')).toBe(1);
  });

  test('M13 a clock that was set back makes the last look worth nothing', async () => {
    const w = await ready();
    const real = w.clock.now;
    w.clock.now = () => real() - 3 * MINUTE;
    w.bridge = STILL;
    await w.session.pay();
    expect(w.count('bridge')).toBe(2);
    expect(w.notice()).toBe('BRIDGE_STILL');
  });

  test('M13 one without an answer is made again, and a second failure stops nothing', async () => {
    const w = await ready(FAILS);
    await w.session.pay();
    w.pay('sent');
    expect(w.count('bridge')).toBe(2);
    const x = await ready(FAILS);
    x.bridge = STILL;
    await x.session.pay();
    expect(x.notice()).toBe('BRIDGE_STILL');
  });

  test('M13 it is made next to the quote, and the press waits for it before it takes the tab lock', async () => {
    const w = await ready();
    await away(w, 3 * MINUTE);
    const quote = later<void>();
    const { quote: ask } = w.ports.route;
    w.ports.route.quote = async (req) => {
      const answer = await ask(req);
      await quote.promise;
      return answer;
    };
    const look = later<unknown>();
    w.bridge = () => look.promise;
    const press = w.session.pay();
    await settled();
    expect(w.pay('preparing').doing).toBe('quote');
    expect(w.count('bridge')).toBe(2);
    quote.resolve();
    await w.clock.advance(3000);
    expect(w.pay('preparing').doing).toBe('maximum');
    expect(w.browser.held.size).toBe(0);
    look.resolve({ moving: true });
    await press;
    expect(w.pay('sent').txid).toBe(TXID);
  });

  test('M13 it waits also for a renewal that is under way, although the last look is recent enough', async () => {
    const w = await ready(STILL);
    w.session.acceptStill(true);
    const look = later<unknown>();
    w.bridge = () => look.promise;
    await w.clock.advance(LIMITS.bridgeAgainMs);
    const press = w.session.pay();
    await w.clock.advance(2000);
    expect(w.count('bridge')).toBe(2);
    expect(w.pay('preparing').doing).toBe('maximum');
    look.resolve({ moving: true });
    await press;
    w.pay('sent');
  });

  test('M13 a bridge that never answers holds a press for a limited time', async () => {
    const w = await ready();
    await away(w, 3 * MINUTE);
    w.bridge = () => new Promise(() => {});
    const press = w.session.pay();
    await w.clock.advance(LIMITS.bridgeAnswerMs - 1);
    w.pay('preparing');
    await w.clock.advance(1);
    await press;
    expect(w.pay('sent').txid).toBe(TXID);
  });

  test('M13 stop() ends a press that waits for the look: nothing is sent, nothing is left', async () => {
    const w = await ready();
    await away(w, 3 * MINUTE);
    w.bridge = () => new Promise(() => {});
    const press = w.session.pay();
    await settled();
    w.session.stop();
    expect(w.clock.timers()).toBe(0);
    const asked = w.calls.length;
    await press;
    expect(w.pay('idle').notice).toBeNull();
    // Nobody is asked anything any more: not BNB Chain, not the wallet.
    expect(w.calls.length).toBe(asked);
    w.bridge = MOVING;
    w.session.start();
    await settled();
    await w.session.pay();
    w.pay('sent');
  });
});

describe('after the wallet was asked', () => {
  /** An unclear payment, `askedAgo` after the wallet was asked for it. */
  async function unclear(askedAgo: number, bridge: () => Promise<unknown>): Promise<World> {
    const w = world();
    w.bridge = bridge;
    w.browser.data.set('payeeonly.v1.terms', JSON.stringify({ version: w.snap().terms.version, at: 1 }));
    w.seed([{ askedAt: w.clock.now() - askedAgo }]);
    w.session.start();
    await settled();
    w.pay('unclear');
    return w;
  }

  test('an unclear payment: from 5 minutes on every minute, and the text says what that may mean', async () => {
    const w = await unclear(LIMITS.bridgeTrackAfterMs - MINUTE, STILL);
    await w.clock.advance(MINUTE - 1000);
    expect(w.count('bridge')).toBe(0);
    expect(w.snap().bridge).toEqual({ at: 'none' });
    await w.clock.advance(1000);
    expect(w.count('bridge')).toBe(1);
    expect(text(w)).toMatch(/nothing for at least 20 minutes\. If this payment was sent, it is not known when, or whether, the bridge will record it\./);
    w.bridge = MOVING;
    await w.clock.advance(LIMITS.bridgeAgainMs - 1000);
    expect(w.count('bridge')).toBe(1);
    await w.clock.advance(1000);
    expect([w.count('bridge'), at(w)]).toEqual([2, 'moving']);
    await w.clock.advance(LIMITS.bridgeAgainMs);
    expect(w.count('bridge')).toBe(3);
    expect(w.codes()).toEqual(['NOT_NOW']);
  });

  test('M13 a question about a payment that is over asks the bridge nothing, so no look runs next to the one of the next press', async () => {
    const w = await ready();
    const answer = later<unknown>();
    w.send = () => answer.promise;
    void w.session.pay();
    await w.clock.advance(LIMITS.walletOverdueMs);
    w.pay('unclear');
    w.history = async () => ({ outcome: 'COULD_NOT_CHECK' });
    const route = later<unknown>();
    w.status = () => route.promise;
    const givingUp = w.session.giveUp({ walletSynced: true, noActivity: true, balanceUnchanged: true, declinedMyself: true });
    await settled();
    answer.reject(DECLINE());
    await settled();
    expect(w.notice()).toBe('DECLINED');
    const looks = w.count('bridge');
    route.resolve({ status: 'PENDING_DEPOSIT', swapDetails: {} });
    expect(await givingUp).toMatchObject({ code: 'GIVE_UP_NOT_NOW' });
    expect(w.count('bridge')).toBe(looks);
  });

  test('P2 no look after the acceptance of the terms was taken back', async () => {
    const w = await unclear(LIMITS.bridgeTrackAfterMs, STILL);
    await w.clock.advance(1000);
    expect(w.count('bridge')).toBe(1);
    w.session.acceptTerms(false);
    await w.clock.advance(5 * MINUTE);
    expect(w.count('bridge')).toBe(1);
  });

  test('a sent payment: until the route works on it, then the bridge has done its part', async () => {
    const w = await ready();
    await w.session.pay();
    w.pay('sent');
    w.bridge = STILL;
    await w.clock.advance(LIMITS.bridgeTrackAfterMs - 1000);
    expect(w.count('bridge')).toBe(1);
    w.status = record('KNOWN_DEPOSIT_TX');
    await w.clock.advance(MINUTE);
    expect(w.pay('sent').track.stage).toBe('seen');
    expect(w.count('bridge')).toBe(2);
    expect(text(w)).toMatch(/If it has not recorded this payment yet, it is not known when, or whether, it will\. Do not pay again\./);
    w.status = record('PROCESSING');
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent').track.stage).toBe('converting');
    expect(w.snap().bridge).toEqual({ at: 'none' });
    const looks = w.count('bridge');
    await w.clock.advance(5 * MINUTE);
    expect(w.count('bridge')).toBe(looks);
  });

  test('a sent payment without an answer about the bridge', async () => {
    const w = await ready();
    await w.session.pay();
    w.bridge = FAILS;
    await w.clock.advance(LIMITS.bridgeTrackAfterMs);
    expect(w.pay('sent').track.stage).toBe('sent');
    expect(w.snap().bridge).toMatchObject({ at: 'unread', text: expect.stringMatching(/Nothing is known from this about your payment/) });
  });

  test('a sent payment: nothing about the bridge once BNB Chain shows the money, also while the route cannot be read', async () => {
    const w = await ready();
    await w.session.pay();
    w.status = FAILS;
    w.bridge = STILL;
    await w.clock.advance(LIMITS.bridgeTrackAfterMs);
    expect(at(w)).toBe('still');
    w.chain.pending = w.terms.amount;
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent').track.invoice?.covered).toBe(true);
    expect(w.snap().bridge).toEqual({ at: 'none' });
    const looks = w.count('bridge');
    await w.clock.advance(5 * MINUTE);
    expect(w.count('bridge')).toBe(looks);
  });

  test.each<[string, () => Promise<unknown>]>([['stands still', STILL], ['gives no answer', FAILS]])('while the wallet decides nothing is said about a bridge that %s: the text is about a button that was pressed', async (_name, bridge) => {
    const w = await ready(bridge);
    w.session.acceptStill(true);
    const answer = later<unknown>();
    w.send = () => answer.promise;
    const press = w.session.pay();
    await settled();
    w.pay('wallet');
    expect(w.snap().bridge).toEqual({ at: 'none' });
    answer.resolve(TXID);
    await press;
  });

  test('nothing is said about it while another tab has the payment', async () => {
    const w = await ready(FAILS);
    w.browser.held.add(w.key);
    w.seed([{ askedAt: w.clock.now() }]);
    for (const l of w.browser.tabs) l(w.key);
    await settled();
    w.pay('other-tab');
    expect(w.snap().bridge).toEqual({ at: 'none' });
  });

  test('the text follows the payment without a new look, and the stand-still that is on the screen is looked at again after a minute', async () => {
    const w = await ready(STILL);
    expect(text(w)).toMatch(/confirm that you want to pay all the same/);
    w.session.acceptStill(true);
    await w.session.pay();
    w.pay('sent');
    expect(w.count('bridge')).toBe(1);
    expect(text(w)).toMatch(/it is not known when, or whether, it will\. Do not pay again\./);
    w.bridge = MOVING;
    await w.clock.advance(LIMITS.bridgeAgainMs);
    expect([w.count('bridge'), at(w)]).toEqual([2, 'moving']);
  });

  test('a stand-still does not stay on the screen when nobody looks any more', async () => {
    const w = await unclear(LIMITS.bridgeTrackAfterMs, STILL);
    w.history = async () => ({ outcome: 'COULD_NOT_CHECK' });
    await w.clock.advance(MINUTE);
    expect(at(w)).toBe('still');
    await w.clock.advance(LIMITS.trackLimitMs + MINUTE);
    expect(w.snap().bridge).toEqual({ at: 'none' });
    await w.session.checkNow();
    await w.clock.advance(1000);
    expect(at(w)).toBe('still');
  });

  test('the looks end with the regular reading, and go on after checkNow', async () => {
    const w = await unclear(MINUTE, MOVING);
    await w.clock.advance(LIMITS.trackLimitMs + MINUTE);
    const looks = w.count('bridge');
    expect(looks).toBeGreaterThan(50);
    await w.clock.advance(5 * MINUTE);
    expect(w.count('bridge')).toBe(looks);
    await w.session.checkNow();
    await w.clock.advance(1000);
    expect(w.count('bridge')).toBe(looks + 1);
  });

  test('M13 after a refund the bridge is looked at anew, and what was accepted before counts no more', async () => {
    const w = await ready(STILL);
    w.session.acceptStill(true);
    await w.session.pay();
    w.status = record('REFUNDED');
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent').track.stage).toBe('refunded');
    expect(await w.session.forget()).toBe(true);
    expect(w.codes()).toContain('BRIDGE_STILL');
    await w.clock.advance(1000);
    expect(w.count('bridge')).toBe(2);
    expect(w.codes()).toEqual(['BRIDGE_STILL']);
    expect(w.record()).toBeNull();
    expect(w.count(`wallet.send ${deposit(1)}`)).toBe(1);
  });

  test('M13 the stand-still that was found stays known when a payment ends: a look without an answer after it does not open the way', async () => {
    const w = await ready(STILL);
    w.session.acceptStill(true);
    await w.session.pay();
    w.status = record('REFUNDED');
    w.bridge = FAILS;
    await w.clock.advance(LIMITS.pollMs);
    expect(await w.session.forget()).toBe(true);
    await w.clock.advance(1000);
    expect(w.count('bridge')).toBe(2);
    await w.session.pay();
    expect(w.notice()).toBe('BRIDGE_STILL');
    expect(w.count('wallet.send')).toBe(1);
  });

  test('M13 nobody can accept a stand-still that is not on the screen', async () => {
    const w = await ready(STILL);
    w.session.acceptStill(true);
    const answer = later<unknown>();
    w.send = () => answer.promise;
    const press = w.session.pay();
    await settled();
    w.session.acceptStill(false);
    expect(w.snap().bridge).toEqual({ at: 'none' });
    w.session.acceptStill(true);
    answer.reject(DECLINE());
    await press;
    expect(w.codes()).toEqual(['BRIDGE_STILL']);
  });

  test('M13 the same when a look is under way at the end of that payment', async () => {
    const w = await ready(STILL);
    w.session.acceptStill(true);
    await w.session.pay();
    const look = later<unknown>();
    w.bridge = () => look.promise;
    await w.clock.advance(LIMITS.bridgeAgainMs);
    expect(w.count('bridge')).toBe(2);
    w.status = record('REFUNDED');
    await w.session.checkNow();
    expect(await w.session.forget()).toBe(true);
    await settled();
    look.resolve({ moving: false, quietMs: 30 * MINUTE });
    await settled();
    expect(w.codes()).toEqual(['BRIDGE_STILL']);
  });
});
