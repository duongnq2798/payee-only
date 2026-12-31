// Paying from a wallet that this page cannot reach (docs/SESSION.md section 5.11): the word of the payer locks the request
// for Noir Wallet (M16), and only BNB Chain says that something has arrived.
import { decodeReceiptLink, type Terms } from '@zecpay/core';
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../../src/config.js';
import { factsOf } from '../../src/links.js';
import { otherWay } from '../../src/pay/blockers.js';
import { createPaySession } from '../../src/pay/session.js';
import type { FinderPorts, PayPorts } from '../../src/ports.js';
import { publicFactsOf } from '../../src/public.js';
import { createReceiptFinder } from '../../src/receipt/find.js';
import type { OtherView, PaySnapshot } from '../../src/types.js';
import { settled } from '../clock.js';
import { DEPLOYMENT, sendEvm, setUp, settleData, verify, type Setup } from '../sim/setup.js';
import { DECLINE, MINE, MINUTE, TXID, browser, later, world, type World } from './world.js';

const FULL = 25n * 10n ** 18n;
const markKey = (w: World): string => w.key.replace('.pay.', '.other.');
const mark = (w: World): string | null => w.browser.data.get(markKey(w)) ?? null;
/** What stands there after a word was taken back. */
const BACK = '{"v":1,"at":null}';
/** As another tab, or an earlier page load, has left it. Nobody is told. */
const plant = (w: World, text = JSON.stringify({ v: 1, at: w.clock.now() - MINUTE })): void => void w.browser.data.set(markKey(w), text);
/** Another tab changes the key, and this one hears of it. */
const change = (w: World, text: string | null): void => {
  if (text === null) w.browser.data.delete(markKey(w));
  else plant(w, text);
  w.browser.tabs.forEach((l) => l(markKey(w)));
};
const looks = (w: World): number => w.count('bnb.aggregate3');

function at<A extends OtherView['at']>(w: World, where: A): Extract<OtherView, { at: A }> {
  const { other } = w.snap();
  if (other.at !== where) throw new Error(`it is at ${JSON.stringify(other)}, not at ${where}`);
  return other as Extract<OtherView, { at: A }>;
}
const notice = (w: World): string | null => {
  const { other } = w.snap();
  return other.at === 'closed' ? 'closed' : (other.notice?.code ?? null);
};
/** A page on which the payer has opened this part, without a wallet or accepted terms. */
async function opened(w = world()): Promise<World> {
  w.session.start();
  await settled();
  w.session.openOther();
  at(w, 'open');
  return w;
}
async function told(w = world()): Promise<World> {
  await opened(w);
  await w.session.saidOther();
  at(w, 'said');
  return w;
}

/** The hint that the steps were shown. It is no lock. */
const hint = (w: World): string | null => w.browser.data.get(w.key.replace('.pay.', '.steps.')) ?? null;

describe('whoever has seen the steps is asked first, after a new page load too', () => {
  const asks = (w: World): boolean => at(w, 'open').asks;
  const anew = async (w: World): Promise<World> => {
    w.session.stop();
    const next = world({ clock: w.clock, browser: w.browser });
    next.session.start();
    await settled();
    return next;
  };

  test('a new page asks, shows no address before an answer, and does not ask Noir Wallet meanwhile', async () => {
    const w = await opened();
    expect(asks(w)).toBe(false);
    const next = await anew(w);
    expect(asks(next)).toBe(true);
    expect(next.codes()).toEqual(['OTHER_WALLET']);
    // The steps again: that is a press.
    next.session.openOther();
    expect(asks(next)).toBe(false);
    expect(asks(await anew(next))).toBe(true);
  });
  test('"I have sent it" is stored as ever', async () => {
    const next = await anew(await opened());
    await next.session.saidOther();
    at(next, 'said');
    expect(mark(next)).not.toBeNull();
    // Said and taken back: that is an answer.
    await next.session.takeBackOther();
    at(next, 'closed');
    at(await anew(next), 'closed');
  });
  test('"I sent nothing" ends the question for every later page', async () => {
    const next = await anew(await opened());
    next.session.closeOther();
    at(next, 'closed');
    expect(hint(next)).toBeNull();
    at(await anew(next), 'closed');
  });
  test('the way back asks when the address may be in the other wallet already, and only once', async () => {
    const w = await opened();
    w.session.closeOther(true);
    expect(asks(w)).toBe(true);
    w.session.closeOther(true);
    at(w, 'closed');
    expect(hint(w)).toBeNull();
  });
  test('it asks no more once the full amount is there', async () => {
    const w = await opened();
    w.chain.pending = FULL;
    await w.session.watchOther();
    w.session.closeOther(true);
    at(w, 'closed');
  });
  test('too late for the steps: the question stays, and both answers can be given', async () => {
    const w = await opened(world({ expiresInMs: 45 * MINUTE }));
    await w.clock.advance(20 * MINUTE);
    w.session.closeOther(true);
    w.session.openOther();
    expect(asks(w)).toBe(true);
    await w.session.saidOther();
    at(w, 'said');
  });
  test('it is a hint: without a store the way works, and nobody is asked', async () => {
    const w = world();
    const { store } = w.ports;
    const no = (): never => { throw new Error('synthetic: no store'); };
    const { get, set, remove } = store;
    const isHint = (k: string): boolean => k.includes('.steps.');
    Object.assign(store, { get: (k: string) => (isHint(k) ? no() : get(k)), set: (k: string, v: string) => (isHint(k) ? no() : set(k, v)), remove: (k: string) => (isHint(k) ? no() : remove(k)) });
    await opened(w);
    w.session.closeOther();
    at(w, 'closed');
  });
  test('a payment of Noir Wallet is on the screen first, and the hint needs no tab lock', async () => {
    const w = await opened();
    w.seed([{}]);
    const next = await anew(w);
    expect([next.snap().pay.at, asks(next), next.unlockedWrites]).toEqual(['unclear', true, 0]);
  });
});

describe('openOther', () => {
  test('needs no wallet and no accepted terms, stores nothing and asks nobody for a quote', async () => {
    const w = world();
    w.walletThere = false;
    await opened(w);
    expect(at(w, 'open').notice).toBeNull();
    expect(mark(w)).toBeNull();
    expect(w.calls.filter((c) => /^(route\.(quote|status)|history|bridge|wallet\.(connect|send))/.test(c))).toEqual([]);
  });

  const refusals: Array<[string, () => Promise<World>]> = [
    ['before the start', async () => world()],
    ['before the stored record was looked at', async () => {
      const w = world();
      w.chain.id = 56;
      w.session.start();
      return w;
    }],
    ['while BNB Chain cannot be read', async () => {
      const w = world();
      w.chain.fails = true;
      w.session.start();
      await settled();
      return w;
    }],
    ['when the amount has arrived', async () => {
      const w = world();
      w.chain.pending = FULL;
      w.session.start();
      await settled();
      return w;
    }],
    ['when the payee is on a sanctions list', async () => {
      const w = world();
      w.chain.flagged = true;
      w.session.start();
      await settled();
      return w;
    }],
    ['when little time is left', async () => {
      const w = world({ expiresInMs: 20 * MINUTE });
      w.session.start();
      await settled();
      return w;
    }],
    ['after the deadline', async () => {
      const w = world({ expiresInMs: 40 * MINUTE });
      w.session.start();
      await w.clock.advance(41 * MINUTE);
      return w;
    }],
    ['in a browser that cannot keep two tabs apart', async () => {
      const w = world();
      w.ports.tabs.available = false;
      w.session.start();
      await settled();
      return w;
    }],
    ['while a stored payment is on the screen', async () => {
      const w = world();
      w.seed([{ txid: TXID }]);
      w.session.start();
      await settled();
      w.pay('sent');
      return w;
    }],
    ['while the wallet has the payment', async () => {
      const w = world();
      w.send = () => new Promise(() => {});
      await w.ready();
      void w.session.pay();
      await settled();
      w.pay('wallet');
      return w;
    }],
    ['during a press', async () => {
      const w = world();
      w.maximum = () => new Promise(() => {});
      await w.ready();
      void w.session.pay();
      await settled();
      w.pay('preparing');
      return w;
    }],
    ['while the wallet has another question of this page', async () => {
      const w = world();
      w.balance = async () => ({ available: '0', shielded: '0', transparent: '1.5' });
      w.shield = () => new Promise(() => {});
      await w.ready();
      void w.session.shield();
      await settled();
      expect(w.snap()).toMatchObject({ walletBusy: true, pay: { at: 'idle' } });
      return w;
    }],
  ];
  test.each(refusals)('does nothing %s', async (name, scene) => {
    const w = await scene();
    // The page asks this before it offers the way. Only the look at the stored record is not in the snapshot.
    if (name !== 'before the stored record was looked at') expect(otherWay(w.snap()).possible).toBe(false);
    w.session.openOther();
    expect(w.snap().other).toEqual({ at: 'closed' });
  });
  test('nor before it is known whether another tab has a payment under way', async () => {
    const w = world();
    w.seed([{}]);
    const isHeld = later<boolean>();
    w.ports.tabs.isHeld = () => isHeld.promise;
    w.session.start();
    await settled();
    expect(w.snap()).toMatchObject({ chain: { at: 'ok' }, pay: { at: 'idle' } });
    w.session.openOther();
    at(w, 'closed');
  });
  test('nor while a press goes on that began before the session was stopped and started', async () => {
    const w = world();
    const maximum = later<unknown>();
    w.maximum = () => maximum.promise;
    await w.ready();
    void w.session.pay();
    await settled();
    w.session.stop();
    w.session.start();
    await settled();
    w.pay('preparing');
    w.session.openOther();
    at(w, 'closed');
  });
  test('nor while BNB Chain is being read for the first time', async () => {
    const w = world();
    const wait = later<unknown>();
    (w.ports.bnb as unknown as { getChainId: () => Promise<unknown> }).getChainId = () => wait.promise;
    w.session.start();
    await settled();
    expect(w.snap().chain.at).toBe('checking');
    w.session.openOther();
    at(w, 'closed');
  });
  test('nor over a refused link', async () => {
    const w = world({ reference: '[simulation] x' });
    w.session.start();
    w.session.openOther();
    await w.session.saidOther();
    await w.session.takeBackOther();
    await w.session.watchOther();
    w.session.closeOther();
    expect(w.snap().other).toEqual({ at: 'closed' });
    expect(w.browser.data.size).toBe(0);
  });

  test('M16 while it is open Pay does nothing, and every screen can say why', async () => {
    const w = world();
    await w.ready();
    expect(w.codes()).toEqual([]);
    w.session.openOther();
    expect(w.codes()).toEqual(['OTHER_WALLET']);
    const before = w.snap();
    await w.session.pay();
    expect(w.snap()).toBe(before);
    expect(w.count('route.quote real') + w.count('wallet.send')).toBe(0);
  });
  test('closing it leads back: the amount is renewed, and Noir Wallet can pay', async () => {
    const w = world();
    await w.ready();
    w.session.openOther();
    const quotes = w.count('route.quote dry');
    await w.clock.advance(5 * MINUTE);
    // The refund address of Noir Wallet is nobody's business while another wallet pays.
    expect(w.count('route.quote dry')).toBe(quotes);
    w.session.closeOther();
    at(w, 'closed');
    await w.clock.advance(1000);
    expect(w.count('route.quote dry')).toBe(quotes + 1);
    expect(w.codes()).toEqual([]);
    await w.session.pay();
    w.pay('sent');
  });
  test('it stays when the session stops and starts: nobody has closed it', async () => {
    const w = await opened();
    w.session.stop();
    w.session.start();
    await settled();
    at(w, 'open');
  });
});

describe('otherWay: whether the page may offer the way, or why not', () => {
  const why = (w: World): string | null => {
    const way = otherWay(w.snap());
    return way.possible ? null : way.why.code;
  };
  const started = async (o: Parameters<typeof world>[0] = {}, change: (w: World) => void = () => {}): Promise<World> => {
    const w = world(o);
    change(w);
    w.session.start();
    await settled();
    return w;
  };

  test('possible: openOther opens it, and it stays possible while the payer looks', async () => {
    const w = await started();
    expect(otherWay(w.snap())).toEqual({ possible: true });
    w.session.openOther();
    at(w, 'open');
    expect(why(w)).toBeNull();
    await w.clock.advance(5 * MINUTE);
    expect(why(w)).toBeNull();
  });
  const reasons: Array<[string, () => Promise<World>]> = [
    ['CHAIN_CHECKING', async () => world()],
    ['CHAIN_UNREAD', () => started({}, (w) => (w.chain.fails = true))],
    ['ALREADY_PAID', () => started({}, (w) => (w.chain.pending = FULL))],
    ['PAYEE_FLAGGED', () => started({}, (w) => (w.chain.flagged = true))],
    ['SIMULATED_REQUEST', () => started({ reference: '[simulation] x' })],
    ['TIME_SHORT', () => started({ expiresInMs: LIMITS.minSendMarginMs - MINUTE })],
    ['EXPIRED', () => started({ expiresInMs: -MINUTE })],
    ['STORAGE', () => started({}, (w) => (w.ports.tabs.available = false))],
    ['NOT_NOW', () => started({}, (w) => w.seed([{ txid: TXID }]))],
    ['NOT_NOW', () => started({}, (w) => w.seed([{}]))],
    ['OTHER_TAB', () => started({}, (w) => (w.seed([{}]), void w.browser.held.add(w.key)))],
    ['OTHER_PART', () => started({}, (w) => (w.chain.pending = 1n))],
    ['OTHER_DECIMALS', () => started({ amount: 25_001n * 10n ** 15n })],
  ];
  test.each(reasons)('%s', async (code, scene) => {
    const w = await scene();
    expect(why(w)).toBe(code);
    w.session.openOther();
    at(w, 'closed');
  });
  test('a link that is refused', () => {
    const w = world();
    expect(otherWay({ ...w.snap(), link: { at: 'refused', code: 'UNREADABLE', text: 'x' } })).toMatchObject({ possible: false, why: { code: 'LINK' } });
  });
  test('two decimals are no obstacle, and three are, however small', async () => {
    for (const [amount, code] of [[2_550n * 10n ** 16n, null], [2_501n * 10n ** 16n, null], [2_501n * 10n ** 16n + 1n, 'OTHER_DECIMALS']] as const) expect(why(await started({ amount }))).toBe(code);
  });
  test('while Noir Wallet is being asked, whatever the question is', async () => {
    const w = world();
    w.price.real = 5_400_000n;
    await w.ready();
    await w.session.pay();
    w.pay('ask-price');
    expect(why(w)).toBe('OTHER_PREPARING');
    w.send = () => new Promise(() => {});
    void w.session.pay({ acceptZat: 5_400_000n });
    w.pay('preparing');
    expect(why(w)).toBe('OTHER_PREPARING');
    await settled();
    w.pay('wallet');
    expect(why(w)).toBe('NOT_NOW');
  });
  test('the time runs out, or a part arrives, while the part is open: it stays open, and the way is not possible any more', async () => {
    const late = await opened(world({ expiresInMs: 35 * MINUTE }));
    expect(why(late)).toBeNull();
    await late.clock.advance(6 * MINUTE);
    at(late, 'open');
    expect(why(late)).toBe('TIME_SHORT');
    await late.clock.advance(30 * MINUTE);
    at(late, 'open');
    expect(why(late)).toBe('EXPIRED');

    const part = await opened();
    part.chain.pending = 10n ** 18n;
    await part.clock.advance(LIMITS.pollMs + 1000);
    at(part, 'open');
    expect(why(part)).toBe('OTHER_PART');
  });
  test('M16 once the payer has said it, stored or not, nothing leads to a second payment', async () => {
    expect(why(await told())).toBe('OTHER_WALLET');
    const w = await opened();
    w.storeSet = () => {};
    await w.session.saidOther();
    expect(at(w, 'open').unsaved).toBe(true);
    expect(why(w)).toBe('OTHER_WALLET');
  });
});

describe('saidOther', () => {
  test('is stored before it is shown, under the tab lock, and says when', async () => {
    const w = await opened();
    const early: PaySnapshot[] = [];
    w.session.subscribe(() => {
      if (w.snap().other.at === 'said' && mark(w) === null) early.push(w.snap());
    });
    const when = w.clock.now();
    await w.session.saidOther();
    expect(at(w, 'said')).toEqual({ at: 'said', since: when, watching: true, notice: null, reading: null });
    expect(JSON.parse(mark(w) as string)).toEqual({ v: 1, at: when });
    expect(early).toEqual([]);
    expect(w.unlockedWrites).toBe(0);
    expect(w.codes()).toEqual(['OTHER_WALLET']);
  });
  test('does nothing when the part is not open, and only once', async () => {
    const w = world();
    w.session.start();
    await settled();
    await w.session.saidOther();
    expect([w.snap().other.at, mark(w)]).toEqual(['closed', null]);
    w.session.openOther();
    await Promise.all([w.session.saidOther(), w.session.saidOther()]);
    at(w, 'said');
  });
  test('a word that is being stored cannot be closed away', async () => {
    const w = await opened();
    const saying = w.session.saidOther();
    w.session.closeOther();
    await saying;
    at(w, 'said');
  });

  const faults: Array<[string, (w: World) => void]> = [
    ['throws', (w) => void (w.storeSet = () => { throw new Error('synthetic: quota'); })],
    ['drops it', (w) => void (w.storeSet = () => {})],
    ['holds something else', (w) => void (w.storeSet = (k) => void w.browser.data.set(k, '{"v":1'))],
    ['lies when it is read back', (w) => void (w.storeGet = (k, v) => (k === markKey(w) && v !== null ? 'x' : v))],
  ];
  test.each(faults)('a store that %s: the part stays open and says not to pay twice', async (_name, fault) => {
    const w = await opened();
    fault(w);
    await w.session.saidOther();
    expect(at(w, 'open').notice?.code).toBe('OTHER_UNSAVED');
    expect(at(w, 'open').notice?.text).toMatch(/Keep this page open.*do not pay with Noir Wallet/);
    expect(w.codes()).toEqual(['OTHER_WALLET']);
    // Time does not wash it away. What stands there and cannot be read locks the request in every tab (M11), so it counts as said.
    await w.clock.advance(MINUTE);
    expect([w.snap().other.at, notice(w)]).toEqual(mark(w) === null ? ['open', 'OTHER_UNSAVED'] : ['said', 'OTHER_UNREADABLE']);
  });
  test('it can be said again once the store works', async () => {
    const w = await opened();
    w.storeSet = () => {};
    await w.session.saidOther();
    w.storeSet = null;
    await w.session.saidOther();
    expect(at(w, 'said').notice).toBeNull();
  });
  test('M10 not while another tab has the lock', async () => {
    const w = await opened();
    w.browser.held.add(w.key);
    await w.session.saidOther();
    expect([notice(w), mark(w)]).toEqual(['OTHER_LOCK', null]);
    w.browser.held.clear();
    await w.session.saidOther();
    at(w, 'said');
  });
  test('refused when another tab has asked Noir Wallet meanwhile: the page goes to that payment', async () => {
    const w = await opened();
    // Nobody has told this tab.
    w.seed([{ txid: TXID }]);
    await w.session.saidOther();
    await settled();
    expect(w.pay('sent').txid).toBe(TXID);
    expect(mark(w)).toBeNull();
    expect(notice(w)).toBe('OTHER_PAYMENT');
  });
  test('M11 what stands there already stays, whether it can be read or not', async () => {
    for (const text of ['garbage', '{"v":1,"at":1800000000000}']) {
      const w = await opened();
      // Nobody has told this tab.
      plant(w, text);
      await w.session.saidOther();
      expect([at(w, 'said').since, mark(w)]).toEqual([text === 'garbage' ? null : 1_800_000_000_000, text]);
    }
  });
  test('an attempt that has ended is no obstacle', async () => {
    const w = world();
    w.seed([{ ended: { at: w.clock.now(), why: 'declined' } }]);
    await told(w);
  });
  test('M11 a record that cannot be read: nothing is stored', async () => {
    const w = await opened();
    w.browser.data.set(w.key, 'garbage');
    await w.session.saidOther();
    expect([notice(w), mark(w), w.snap().storage?.code]).toEqual(['OTHER_UNSAVED', null, 'STORAGE_UNREADABLE']);
  });
});

describe('M16 Noir Wallet is not asked while it is said', () => {
  /** A press that waits for the wallet's maximum. */
  async function pressing(): Promise<{ w: World; other: World; goOn: () => Promise<void> }> {
    const w = world();
    const other = world({ browser: w.browser, clock: w.clock });
    const maximum = later<unknown>();
    w.maximum = () => maximum.promise;
    await w.ready();
    await opened(other);
    const press = w.session.pay();
    await settled();
    w.pay('preparing');
    return { w, other, goOn: async () => (maximum.resolve({ maxAmount: '1.4' }), press) };
  }
  test('M16 another tab says it between the press and the wallet', async () => {
    const { w, other, goOn } = await pressing();
    await other.session.saidOther();
    at(other, 'said');
    at(w, 'said');
    await goOn();
    expect(w.count('wallet.send')).toBe(0);
    expect(w.record()).toBeNull();
    expect(w.notice()).toBe('OTHER_WALLET');
  });
  test('M16 the same when the browser has told this tab nothing: the store is read again right before the wallet', async () => {
    const { w, other, goOn } = await pressing();
    w.browser.tabs = [];
    await other.session.saidOther();
    at(w, 'closed');
    await goOn();
    expect(w.count('wallet.send')).toBe(0);
    expect(w.record()).toBeNull();
    at(w, 'said');
  });
  test('M16 a store that does not answer right before the wallet stops the press as well', async () => {
    const { w, goOn } = await pressing();
    w.storeGet = (k, v) => {
      if (k === markKey(w)) throw new Error('synthetic: refused');
      return v;
    };
    await goOn();
    expect(w.count('wallet.send')).toBe(0);
    expect(w.notice()).toBe('STORAGE');
  });
  test('M10 the other way round: while the wallet has the payment, nobody can say it', async () => {
    const { w, other, goOn } = await pressing();
    w.send = () => new Promise(() => {});
    void goOn();
    await settled();
    w.pay('wallet');
    await other.session.saidOther();
    expect([notice(other), mark(w)]).toEqual(['OTHER_LOCK', null]);
  });
  test('an open question about the price ends when another tab says it', async () => {
    const w = world();
    w.price.real = 5_400_000n;
    await w.ready();
    await w.session.pay();
    w.pay('ask-price');
    change(w, JSON.stringify({ v: 1, at: w.clock.now() }));
    expect([w.pay('idle').notice, w.snap().other.at]).toEqual([null, 'said']);
  });
  test('it holds after a page load, and in every tab', async () => {
    const w = await told();
    const { since } = at(w, 'said');
    const next = world({ browser: w.browser, clock: w.clock });
    await next.ready();
    expect(at(next, 'said').since).toBe(since);
    await next.session.pay();
    expect(next.count('wallet.send') + next.count('route.quote')).toBe(0);
    expect(next.codes()).toEqual(['OTHER_WALLET']);
  });
  test.each(['garbage', '', 'null', '7', '{}', '{"v":2,"at":1}', '{"at":1,"v":1}', '{"v":1,"at":"1"}', '{"v":1,"at":0}', '{"v":1,"at":9e15}', '{"v":1,"at":1,"x":1}'])('M11 something unreadable counts as said and is not overwritten: %s', async (text) => {
    const w = world();
    plant(w, text);
    await w.ready();
    expect(at(w, 'said')).toMatchObject({ since: null, notice: { code: 'OTHER_UNREADABLE' } });
    await w.session.pay();
    await w.clock.advance(MINUTE);
    expect(w.count('wallet.send')).toBe(0);
    expect(mark(w)).toBe(text);
    // It is the payer who decides what it was.
    await w.session.takeBackOther();
    expect([w.snap().other.at, mark(w)]).toEqual(['closed', BACK]);
  });
  test('M11 a store that refuses the question at the start: locked, and nobody is told that something was said', async () => {
    const w = world();
    let refuses = true;
    w.storeGet = (k, v) => {
      if (refuses && k === markKey(w)) throw new Error('synthetic: refused');
      return v;
    };
    plant(w);
    w.session.start();
    await settled();
    expect(w.snap()).toMatchObject({ other: { at: 'closed' }, storage: { code: 'STORAGE_UNREADABLE' } });
    refuses = false;
    await w.clock.advance(2 * LIMITS.otherTabMs);
    expect(w.snap()).toMatchObject({ other: { at: 'said' }, storage: null });
  });
  test('the data of the browser is cleared under the page: it writes back what it knows', async () => {
    const w = await told();
    const { since } = at(w, 'said');
    w.browser.data.clear();
    w.browser.tabs.forEach((l) => l(null));
    await settled();
    at(w, 'said');
    expect(JSON.parse(mark(w) as string)).toEqual({ v: 1, at: since });
    expect(w.unlockedWrites).toBe(0);
  });
  test('and tries again while another tab has the lock', async () => {
    const w = await told();
    w.browser.data.clear();
    w.browser.held.add(w.key);
    w.visibleListeners.forEach((l) => l());
    await settled();
    expect(mark(w)).toBeNull();
    at(w, 'said');
    w.browser.held.clear();
    await w.clock.advance(2 * LIMITS.otherTabMs);
    expect(mark(w)).not.toBeNull();
  });
});

describe('takeBackOther', () => {
  test('BNB Chain is read first, then the word is removed, and Noir Wallet can pay', async () => {
    const w = world();
    await w.ready();
    await told(w);
    const before = looks(w);
    await w.session.takeBackOther();
    expect(looks(w)).toBe(before + 1);
    expect([w.snap().other.at, mark(w), w.unlockedWrites]).toEqual(['closed', BACK, 0]);
    await w.clock.advance(1000);
    await w.session.pay();
    w.pay('sent');
  });
  test('nothing is taken back once the amount is there', async () => {
    const w = await told();
    w.chain.pending = FULL;
    await w.session.takeBackOther();
    expect([notice(w), mark(w) !== null]).toEqual(['OTHER_ARRIVED', true]);
    expect(w.snap().chain).toMatchObject({ at: 'blocked', why: { code: 'ALREADY_PAID' } });
    // Neither a node without an answer nor one that is behind changes anything of that.
    w.chain.fails = true;
    await w.session.takeBackOther();
    expect([notice(w), mark(w) !== null]).toEqual(['OTHER_ARRIVED', true]);
    w.chain.fails = false;
    w.chain.pending = 0n;
    await w.session.takeBackOther();
    expect([notice(w), mark(w) !== null]).toEqual(['OTHER_ARRIVED', true]);
  });
  test('nor when the screen does not show the amount yet, because the payee is still being checked', async () => {
    const w = await told();
    const { bnb } = w.ports as unknown as { bnb: { readContract: (a: { functionName: string }) => Promise<unknown> } };
    const read = bnb.readContract;
    bnb.readContract = (a) => (a.functionName === 'isSanctioned' ? new Promise(() => {}) : read(a));
    w.session.retry();
    w.chain.pending = FULL;
    expect(w.snap().chain.at).toBe('checking');
    await w.session.takeBackOther();
    expect([notice(w), mark(w) !== null]).toEqual(['OTHER_ARRIVED', true]);
  });
  test('nor when it arrives while the page waits for the lock', async () => {
    const w = await told();
    const { run } = w.ports.tabs;
    w.ports.tabs.run = async (name, work) => {
      w.chain.pending = FULL;
      await w.session.watchOther();
      await w.clock.advance(LIMITS.pollMs);
      return run(name, work);
    };
    await w.session.takeBackOther();
    expect([notice(w), mark(w) !== null]).toEqual(['OTHER_ARRIVED', true]);
  });
  test('nor while BNB Chain cannot be read', async () => {
    const w = await told();
    w.chain.fails = true;
    await w.session.takeBackOther();
    expect([notice(w), mark(w) !== null]).toEqual(['OTHER_UNCHECKED', true]);
  });
  test('once the amount is there, the page says no longer that it is not known', async () => {
    const w = await told();
    w.chain.fails = true;
    await w.session.takeBackOther();
    Object.assign(w.chain, { fails: false, pending: FULL });
    await w.clock.advance(LIMITS.pollMs);
    expect(at(w, 'said').notice).toBeNull();
  });
  test('a look that began before the press is not enough', async () => {
    const w = await told();
    const { bnb } = w.ports as unknown as { bnb: { readContract: (a: unknown) => Promise<unknown> } };
    const read = bnb.readContract;
    const old = later<void>();
    bnb.readContract = async (a) => {
      const answer = await read(a);
      await old.promise;
      return answer;
    };
    await w.clock.advance(LIMITS.pollMs);
    bnb.readContract = read;
    // It arrives after that look and before the press.
    w.chain.pending = FULL;
    const taking = w.session.takeBackOther();
    old.resolve();
    await taking;
    expect(notice(w)).toBe('OTHER_ARRIVED');
  });
  test('M10 not while another tab has the lock', async () => {
    const w = await told();
    w.browser.held.add(w.key);
    await w.session.takeBackOther();
    expect([notice(w), mark(w) !== null]).toEqual(['LOCK_BUSY', true]);
  });
  test('a store that keeps it: it stays said', async () => {
    const w = await told();
    const word = mark(w);
    w.storeSet = () => {};
    await w.session.takeBackOther();
    expect([notice(w), mark(w)]).toEqual(['OTHER_KEPT', word]);
  });
  test('it does nothing before anything was said', async () => {
    const w = await opened();
    const before = looks(w);
    await w.session.takeBackOther();
    at(w, 'open');
    expect(looks(w)).toBe(before);
  });
  test('the other tabs follow, and none writes it back', async () => {
    const w = await told();
    const next = world({ browser: w.browser, clock: w.clock });
    next.session.start();
    await settled();
    at(next, 'said');
    await w.session.takeBackOther();
    await settled();
    at(next, 'closed');
    next.visibleListeners.forEach((l) => l());
    await next.clock.advance(MINUTE);
    expect(mark(w)).toBe(BACK);
  });
  test('a session that starts again believes the store', async () => {
    const w = await told();
    w.session.stop();
    w.browser.data.delete(markKey(w));
    w.session.start();
    await settled();
    at(w, 'closed');
    expect(mark(w)).toBeNull();
  });
});

describe('what BNB Chain shows while the payer waits', () => {
  const chainOf = (w: World): unknown => {
    const { chain } = w.snap();
    return chain.at === 'ok' ? ['ok', chain.invoice.status] : chain.at === 'blocked' ? [chain.why.code, chain.invoice?.status] : [chain.at];
  };
  test('T2 before anything arrives the page claims nothing', async () => {
    const w = await told();
    await w.clock.advance(MINUTE);
    expect(chainOf(w)).toEqual(['ok', 'open']);
    // The payer may have sent it, and nobody has shown it.
    expect(publicFactsOf(w.snap())).toEqual({ sent: { at: 'maybe' }, refund: { at: 'maybe' }, arrived: { at: 'no' }, settled: { at: 'no' } });
    expect(w.calls.filter((c) => /^(route\.(quote|status)|zcash|history|second)/.test(c))).toEqual([]);
  });
  test.each([['part', 10n, 'ok', 'part'], ['all', 25n, 'ALREADY_PAID', 'arrived'], ['more', 30n, 'ALREADY_PAID', 'arrived']] as const)('%s of it arrives', async (_name, usdt, where, status) => {
    const w = await told();
    w.chain.pending = usdt * 10n ** 18n;
    await w.clock.advance(LIMITS.pollMs);
    expect(chainOf(w)).toEqual([where, status]);
    expect(w.snap().chain).toMatchObject({ invoice: { pending: usdt * 10n ** 18n } });
    // It stays the word of the payer, also after a page load.
    expect(at(w, 'said')).toMatchObject({ watching: true, notice: null });
    expect(mark(w)).not.toBeNull();
  });
  test('it is watched as soon as the part is open, too', async () => {
    const w = await opened();
    w.chain.pending = FULL;
    await w.clock.advance(LIMITS.pollMs);
    expect(chainOf(w)).toEqual(['ALREADY_PAID', 'arrived']);
    expect(w.codes()).toEqual(['ALREADY_PAID']);
  });
  test('waiting becomes settled by itself, at a slower pace, and then nobody is asked any more', async () => {
    const w = await told();
    w.chain.pending = FULL;
    await w.clock.advance(LIMITS.pollMs);
    const before = looks(w);
    await w.clock.advance(2 * MINUTE);
    expect(looks(w) - before).toBe(2);
    Object.assign(w.chain, { paid: FULL, pending: 0n });
    await w.clock.advance(MINUTE);
    expect(chainOf(w)).toEqual(['ALREADY_PAID', 'paid']);
    expect(at(w, 'said')).toMatchObject({ watching: false, notice: null });
    const after = looks(w);
    await w.clock.advance(10 * MINUTE);
    expect(looks(w)).toBe(after);
  });
  test('a chain that fails for a while: the page says so, keeps what was seen, and goes on', async () => {
    const w = await told();
    w.chain.pending = 10n ** 18n;
    await w.clock.advance(LIMITS.pollMs);
    w.chain.fails = true;
    await w.clock.advance(LIMITS.pollMs);
    expect([chainOf(w), reading(w)]).toEqual([['ok', 'part'], 'OTHER_UNREAD']);
    w.chain.fails = false;
    await w.clock.advance(LIMITS.pollMs);
    expect([chainOf(w), reading(w)]).toEqual([['ok', 'part'], null]);
  });
  test('a node that is behind does not take away what was seen', async () => {
    const w = await told();
    w.chain.pending = 10n ** 18n;
    await w.clock.advance(LIMITS.pollMs);
    w.chain.pending = 0n;
    await w.clock.advance(LIMITS.pollMs);
    expect(chainOf(w)).toEqual(['ok', 'part']);
  });
  test('nor does it make an amount that is settled wait again', async () => {
    const w = await told();
    Object.assign(w.chain, { paid: FULL, pending: 0n });
    await w.clock.advance(LIMITS.pollMs);
    Object.assign(w.chain, { paid: 0n, pending: FULL });
    await w.session.watchOther();
    expect(chainOf(w)).toEqual(['ALREADY_PAID', 'paid']);
  });
  test('a page that is loaded while BNB Chain does not answer finds its way back by itself', async () => {
    const w = world();
    plant(w);
    w.chain.fails = true;
    w.session.start();
    await settled();
    const seen = new Set<string>();
    w.session.subscribe(() => seen.add(w.snap().chain.at));
    await w.clock.advance(MINUTE);
    expect(chainOf(w)).toEqual(['unread']);
    expect([...seen]).toEqual(['unread']);
    Object.assign(w.chain, { fails: false, pending: FULL });
    await w.clock.advance(LIMITS.pollMs);
    expect(chainOf(w)).toEqual(['ALREADY_PAID', 'arrived']);
    expect(reading(w)).toBeNull();
    // The screen did not go back to "checking" in between.
    expect([...seen]).toEqual(['unread', 'blocked']);
  });
  test('one look at a time, and a node that never answers does not end the watching', async () => {
    const w = await told();
    const { bnb } = w.ports as unknown as { bnb: { readContract: (a: unknown) => Promise<unknown> } };
    const read = bnb.readContract;
    let open = 0;
    let most = 0;
    bnb.readContract = async (a) => {
      most = Math.max(most, ++open);
      await new Promise<void>((r) => void w.clock.after(18_000, r));
      open--;
      return read(a);
    };
    await w.clock.advance(2 * MINUTE);
    expect(most).toBe(1);
    bnb.readContract = () => new Promise(() => {});
    await w.clock.advance(MINUTE);
    expect(reading(w)).toBe('OTHER_UNREAD');
    bnb.readContract = read;
    w.chain.pending = FULL;
    await w.clock.advance(MINUTE);
    expect(chainOf(w)).toEqual(['ALREADY_PAID', 'arrived']);
  });
  test('an answer that comes too late for its look counts all the same', async () => {
    const w = await told();
    const { bnb } = w.ports as unknown as { bnb: { readContract: (a: unknown) => Promise<unknown> } };
    const read = bnb.readContract;
    w.chain.pending = FULL;
    bnb.readContract = async (a) => {
      const answer = await read(a);
      await new Promise<void>((r) => void w.clock.after(30_000, r));
      return answer;
    };
    await w.clock.advance(LIMITS.pollMs + 30_000);
    expect(chainOf(w)).toEqual(['ALREADY_PAID', 'arrived']);
  });

  test('the deadline passes: what was said stays, and money that comes late is still shown', async () => {
    const w = await told(world({ expiresInMs: 35 * MINUTE }));
    await w.clock.advance(36 * MINUTE);
    expect(w.snap().time?.state).toBe('passed');
    expect(at(w, 'said').watching).toBe(true);
    w.chain.pending = FULL;
    await w.clock.advance(LIMITS.pollMs);
    expect(chainOf(w)).toEqual(['ALREADY_PAID', 'arrived']);
    at(w, 'said');
  });
  test('the deadline passes before the payer comes back to say it: that is possible still', async () => {
    const w = await opened(world({ expiresInMs: 35 * MINUTE }));
    await w.clock.advance(36 * MINUTE);
    await w.session.saidOther();
    at(w, 'said');
  });

  test('a hidden page asks nothing, and looks at once when it is seen again', async () => {
    const w = await told();
    w.visible = false;
    const before = looks(w);
    await w.clock.advance(10 * MINUTE);
    expect(looks(w)).toBe(before);
    w.visible = true;
    w.visibleListeners.forEach((l) => l());
    await settled();
    expect(looks(w)).toBe(before + 1);
    // The last look is fresh: no second one.
    w.visibleListeners.forEach((l) => l());
    await settled();
    expect(looks(w)).toBe(before + 1);
  });
  test('it ends after a while, says so, and goes on when the payer asks', async () => {
    const w = await told();
    await w.clock.advance(LIMITS.trackLimitMs + MINUTE);
    expect(at(w, 'said')).toMatchObject({ watching: false, notice: null, reading: { code: 'OTHER_LIMIT' } });
    const before = looks(w);
    await w.clock.advance(10 * MINUTE);
    expect(looks(w)).toBe(before);
    w.chain.pending = 10n ** 18n;
    await w.session.watchOther();
    expect(looks(w)).toBe(before + 1);
    expect(at(w, 'said')).toMatchObject({ watching: true, notice: null, reading: null });
    expect(chainOf(w)).toEqual(['ok', 'part']);
    await w.clock.advance(LIMITS.pollMs);
    expect(looks(w)).toBe(before + 2);
  });
  test('the time counts from the last act of the payer', async () => {
    const w = await opened();
    await w.clock.advance(LIMITS.trackLimitMs - MINUTE);
    await w.session.saidOther();
    await w.clock.advance(5 * MINUTE);
    expect(at(w, 'said').watching).toBe(true);
  });
  test('nobody is asked after stop, and it goes on after the next start', async () => {
    const w = await told();
    w.session.stop();
    const before = looks(w);
    await w.clock.advance(5 * MINUTE);
    expect([looks(w), w.clock.timers()]).toEqual([before, 0]);
    w.session.start();
    await settled();
    const { watching } = at(w, 'said');
    expect(watching).toBe(true);
    const started = looks(w);
    await w.clock.advance(LIMITS.pollMs);
    expect(looks(w)).toBe(started + 1);
  });
  test('stopped in the middle of a look or of a word', async () => {
    const w = await opened();
    const saying = w.session.saidOther();
    w.session.stop();
    await saying;
    w.session.start();
    await settled();
    await w.clock.advance(3000);
    // The word was stored, or is still to be said: the part is not closed either way.
    expect(w.snap().other.at).toBe(mark(w) ? 'said' : 'open');
    if (w.snap().other.at === 'open') await w.session.saidOther();
    at(w, 'said');
    const before = looks(w);
    await w.clock.advance(LIMITS.pollMs);
    expect(looks(w)).toBeGreaterThan(before);
  });
});

describe('next to a payment of Noir Wallet', () => {
  test('the stored payment is on the screen, and what was said stays', async () => {
    const w = world();
    w.seed([{ txid: TXID }]);
    plant(w);
    w.session.start();
    await settled();
    w.pay('sent');
    at(w, 'said');
    expect(w.codes()).toEqual(['NOT_NOW']);
    expect(mark(w)).not.toBeNull();
  });
  test('forget() removes the payment and not the word: Noir Wallet is still not asked', async () => {
    const w = world();
    w.account = MINE;
    w.seed([{ txid: TXID }]);
    plant(w);
    w.status = async (a) => ({ status: 'REFUNDED', swapDetails: { originChainTxHashes: [{ hash: TXID, explorerUrl: '' }] }, quoteResponse: { quote: { depositAddress: a }, quoteRequest: { dry: false, recipient: w.facts.invoiceAddress, amount: w.terms.amount.toString(), refundTo: MINE } } });
    await w.ready();
    expect(w.pay('sent').track.stage).toBe('refunded');
    expect(await w.session.forget()).toBe(true);
    expect([w.pay('idle').notice, w.snap().other.at, w.record()]).toEqual([null, 'said', null]);
    await w.session.pay();
    expect(w.count('wallet.send')).toBe(0);
    await w.session.takeBackOther();
    await w.clock.advance(1000);
    // The address of the payment that was removed is never used again (M1).
    w.realQuotes = 1;
    await w.session.pay();
    expect(w.count('wallet.send')).toBe(1);
  });
});

/** Another tab of the same browser, about the same request. */
const nextTab = (w: World): World => world({ browser: w.browser, clock: w.clock, expiresInMs: Number(w.terms.expiry) * 1000 - w.clock.now() });
/** The questions of BNB Chain that a test answers itself. */
type Read = (a: { functionName: string }) => Promise<unknown>;
const bnbOf = (w: World) => w.ports.bnb as unknown as { getChainId: () => Promise<unknown>; readContract: Read };
const reading = (w: World): string | null => {
  const { other } = w.snap();
  return other.at === 'closed' ? 'closed' : (other.reading?.code ?? null);
};
const YES = { walletSynced: true, noActivity: true, balanceUnchanged: true, declinedMyself: true } as const;

describe('a word that could not be stored is not lost', () => {
  test('M16 it was said while Noir Wallet had the payment: stored as soon as that is declined', async () => {
    const a = world();
    await a.ready();
    const b = nextTab(a);
    await opened(b);
    const answer = later<unknown>();
    a.send = () => answer.promise;
    const press = a.session.pay();
    await settled();
    a.pay('wallet');
    await b.session.saidOther();
    expect([at(b, 'open').unsaved, notice(b), mark(b)]).toEqual([true, 'OTHER_LOCK', null]);
    // The lock is not asked for again and again: what stands in the way can be read.
    await b.clock.advance(LIMITS.otherTabMs);
    expect(notice(b)).toBe('OTHER_PAYMENT');
    answer.reject(DECLINE());
    await press;
    await b.clock.advance(2 * LIMITS.otherTabMs);
    expect([at(b, 'said').notice, at(a, 'said').notice]).toEqual([null, null]);
    await a.session.pay();
    expect(a.count('wallet.send')).toBe(1);
  });
  test('M16 the same after an unclear payment that is given up, and a new page load knows it', async () => {
    const a = world();
    await a.ready();
    const b = nextTab(a);
    b.realQuotes = 10;
    await b.ready();
    b.session.openOther();
    a.send = () => new Promise(() => {});
    void a.session.pay();
    await settled();
    await a.clock.advance(LIMITS.walletOverdueMs + 1000);
    await b.session.saidOther();
    expect([notice(b), mark(b)]).toEqual(['OTHER_PAYMENT', null]);
    await b.clock.advance(MINUTE);
    expect(await b.session.giveUp(YES)).toBeNull();
    await b.clock.advance(2 * LIMITS.otherTabMs);
    at(b, 'said');
    const c = nextTab(a);
    c.realQuotes = 20;
    await c.ready();
    await c.session.pay();
    expect([c.snap().other.at, c.count('wallet.send')]).toEqual(['said', 0]);
  });
  test('the time of it is the first time it was said', async () => {
    const w = await opened();
    w.browser.held.add(w.key);
    const when = w.clock.now();
    await w.session.saidOther();
    await w.clock.advance(MINUTE);
    await w.session.saidOther();
    expect(mark(w)).toBeNull();
    w.browser.held.clear();
    await w.clock.advance(2 * LIMITS.otherTabMs);
    expect(at(w, 'said').since).toBe(when);
    expect(w.unlockedWrites).toBe(0);
  });
  test('closing does not lead back to Noir Wallet: the payer has to say that nothing was sent', async () => {
    const w = world();
    await w.ready();
    w.session.openOther();
    w.storeSet = () => {};
    await w.session.saidOther();
    w.session.closeOther();
    expect(at(w, 'open').unsaved).toBe(true);
    expect(w.snap().blockers.map((b) => b.text).join()).toMatch(/You said that you paid.*take that back/);
    // The store fails still, and nothing has to be stored for this.
    await w.session.takeBackOther();
    at(w, 'closed');
    await w.clock.advance(MINUTE);
    expect([w.snap().other.at, mark(w)]).toEqual(['closed', null]);
    await w.clock.advance(1000);
    expect(w.codes()).toEqual([]);
  });
  test('nor is it taken back once the amount is there; closing is possible then', async () => {
    const w = await opened();
    w.storeSet = () => {};
    await w.session.saidOther();
    w.chain.pending = FULL;
    await w.session.takeBackOther();
    expect([at(w, 'open').unsaved, notice(w)]).toEqual([true, 'OTHER_ARRIVED']);
    w.session.closeOther();
    at(w, 'closed');
    expect(w.codes()[0]).toBe('ALREADY_PAID');
  });
  test('why it was not taken back stays to be read, although the page goes on trying to store it', async () => {
    const w = await opened();
    w.storeSet = () => {};
    await w.session.saidOther();
    w.second.pending = FULL;
    await w.session.takeBackOther();
    await w.clock.advance(MINUTE);
    expect([at(w, 'open').unsaved, notice(w)]).toEqual([true, 'OTHER_NODES']);
    w.storeSet = null;
    await w.clock.advance(2 * LIMITS.otherTabMs);
    expect(at(w, 'said').notice).toBeNull();
  });
  test('before anything was said, taking back does nothing', async () => {
    const w = await opened();
    await w.session.takeBackOther();
    expect(at(w, 'open')).toEqual({ at: 'open', asks: false, unsaved: false, watching: true, notice: null, reading: null });
  });
  test('T2 what is public may be public already', async () => {
    const w = await opened();
    w.storeSet = () => {};
    await w.session.saidOther();
    expect(publicFactsOf(w.snap())).toMatchObject({ sent: { at: 'maybe' }, refund: { at: 'maybe' } });
  });
});

describe('two tabs and one word', () => {
  test('M16 an older taking back does not remove a newer word', async () => {
    const a = world();
    await a.ready();
    await told(a);
    const b = nextTab(a);
    await b.ready();
    at(b, 'said');
    // The browser tells tab A nothing, and its node is slow.
    a.browser.tabs = [];
    const slow = later<unknown>();
    bnbOf(a).getChainId = () => slow.promise;
    const back = a.session.takeBackOther();
    await settled();
    await b.session.takeBackOther();
    await a.clock.advance(5000);
    b.session.openOther();
    await b.session.saidOther();
    const { since } = at(b, 'said');
    slow.resolve(56);
    await back;
    expect(JSON.parse(mark(b) as string)).toEqual({ v: 1, at: since });
    expect(at(a, 'said').since).toBe(since);
    await a.session.pay();
    await b.session.pay();
    expect(a.count('wallet.send') + b.count('wallet.send')).toBe(0);
  });
  test('taken back here while another tab is taking it back as well: that one is done, and free for the next word', async () => {
    const a = await told();
    const b = nextTab(a);
    b.session.start();
    await settled();
    const slow = later<unknown>();
    const { getChainId } = bnbOf(a);
    bnbOf(a).getChainId = () => slow.promise;
    const back = a.session.takeBackOther();
    await settled();
    await b.session.takeBackOther();
    at(a, 'closed');
    bnbOf(a).getChainId = getChainId;
    a.session.openOther();
    await a.session.saidOther();
    const word = mark(a);
    slow.resolve(56);
    await back;
    at(a, 'said');
    expect(mark(a)).toBe(word);
  });
  test('a page that slept believes that it was taken back, and writes nothing', async () => {
    const a = await told();
    const b = nextTab(a);
    await b.ready();
    a.browser.tabs = [];
    await b.session.takeBackOther();
    const after = mark(b);
    a.visibleListeners.forEach((l) => l());
    await settled();
    at(a, 'closed');
    expect(mark(a)).toBe(after);
    // A page that is loaded later sees nothing of it either.
    const c = nextTab(a);
    c.session.start();
    await settled();
    at(c, 'closed');
    expect(c.snap().storage).toBeNull();
  });
  test('cleared data is no taking back: a page that slept through that writes the word back as it was', async () => {
    for (const text of ['{"v":1,"at":1800000000000}', 'garbage']) {
      const w = world();
      plant(w, text);
      w.session.start();
      await settled();
      const before = at(w, 'said');
      w.browser.data.clear();
      w.visibleListeners.forEach((l) => l());
      await settled();
      expect([mark(w), at(w, 'said')]).toEqual([text, before]);
    }
  });
  test('nor does a page write it back that was taken back while it waited for the lock', async () => {
    const w = await told();
    const { run } = w.ports.tabs;
    w.ports.tabs.run = async (name, work) => {
      w.browser.data.set(markKey(w), BACK);
      return run(name, work);
    };
    w.browser.data.clear();
    w.visibleListeners.forEach((l) => l());
    await settled();
    expect(mark(w)).toBe(BACK);
  });
  test.each(['ask-price', 'ask-maximum'] as const)('another tab says it during the press, before a question: %s is not shown', async (what) => {
    const w = world();
    await w.ready();
    const b = nextTab(w);
    await opened(b);
    const wait = later<void>();
    if (what === 'ask-price') {
      w.price.real = 5_400_000n;
      w.signature = () => wait.promise.then(() => 'valid');
    } else w.maximum = () => wait.promise.then(() => Promise.reject(new Error('synthetic')));
    const press = w.session.pay();
    await settled();
    w.pay('preparing');
    await b.session.saidOther();
    wait.resolve();
    await press;
    expect([w.notice(), w.snap().other.at]).toEqual(['OTHER_WALLET', 'said']);
    // And that note goes when it is taken back.
    await b.session.takeBackOther();
    await settled();
    expect([w.pay('idle').notice, w.snap().other.at]).toEqual([null, 'closed']);
  });
  test('stopped while the word waits for the lock: nothing is stored after that, and the word is not lost', async () => {
    const w = await opened();
    const gate = later<void>();
    const { run } = w.ports.tabs;
    w.ports.tabs.run = async (name, work) => (await gate.promise, run(name, work));
    const saying = w.session.saidOther();
    await settled();
    w.session.stop();
    gate.resolve();
    await saying;
    await settled();
    expect(mark(w)).toBeNull();
    w.session.start();
    await settled();
    await w.clock.advance(2 * LIMITS.otherTabMs);
    at(w, 'said');
    expect(mark(w)).not.toBeNull();
  });
  test('stopped while the taking back waits for the lock: the word stays, on the screen and in the store', async () => {
    const w = await told();
    const gate = later<void>();
    const { run } = w.ports.tabs;
    w.ports.tabs.run = async (name, work) => (await gate.promise, run(name, work));
    const word = mark(w);
    const back = w.session.takeBackOther();
    await settled();
    w.session.stop();
    w.session.start();
    await settled();
    gate.resolve();
    await back;
    await w.clock.advance(MINUTE);
    expect([w.snap().other.at, mark(w)]).toEqual(['said', word]);
  });
});

describe('what BNB Chain has shown stays, whoever is asked', () => {
  test('M16 also after retry(): a node that is behind frees nothing', async () => {
    const w = world();
    await w.ready();
    await told(w);
    w.chain.pending = FULL;
    await w.clock.advance(LIMITS.pollMs);
    w.chain.pending = 0n;
    w.second.fails = true;
    w.session.retry();
    await settled();
    expect(w.snap().chain).toMatchObject({ at: 'blocked', why: { code: 'ALREADY_PAID' }, invoice: { pending: FULL } });
    await w.session.takeBackOther();
    expect([notice(w), mark(w) !== null]).toEqual(['OTHER_ARRIVED', true]);
  });
  test('a part that was seen stays, too, and is back once BNB Chain answers again', async () => {
    const w = await told();
    w.chain.pending = 10n ** 19n;
    await w.clock.advance(LIMITS.pollMs);
    w.chain.fails = true;
    w.session.retry();
    await settled();
    expect(w.snap().chain.at).toBe('unread');
    expect(publicFactsOf(w.snap())).toMatchObject({ arrived: { at: 'maybe' }, settled: { at: 'maybe' } });
    Object.assign(w.chain, { fails: false, pending: 0n });
    await w.clock.advance(MINUTE);
    expect(w.snap().chain).toMatchObject({ at: 'ok', invoice: { status: 'part', pending: 10n ** 19n } });
  });
  test('T2 said, and BNB Chain not read since the page was loaded: nobody says that nothing has arrived', async () => {
    const w = world();
    plant(w);
    w.chain.fails = true;
    w.session.start();
    await settled();
    expect(publicFactsOf(w.snap())).toEqual({ sent: { at: 'maybe' }, refund: { at: 'maybe' }, arrived: { at: 'maybe' }, settled: { at: 'maybe' } });
  });
  test('M16 the second operator shows the full amount: nothing is taken back', async () => {
    const w = await told();
    w.second.pending = FULL;
    await w.session.takeBackOther();
    expect([notice(w), mark(w) !== null]).toEqual(['OTHER_NODES', true]);
    // P4: the id and the address, and nothing else of the terms.
    expect(JSON.stringify(w.second.args)).not.toContain(w.terms.payee);
    w.second.pending = 0n;
    await w.session.takeBackOther();
    at(w, 'closed');
  });
  test('a second operator that is silent stops nobody for long', async () => {
    const w = await told();
    (w.ports.secondNode as unknown as { readContract: () => Promise<unknown> }).readContract = () => new Promise(() => {});
    const back = w.session.takeBackOther();
    await w.clock.advance(LIMITS.sideAnswerMs);
    await back;
    at(w, 'closed');
  });
  test('P4 the second operator hears nothing before that', async () => {
    const w = await told();
    await w.clock.advance(5 * MINUTE);
    expect(w.second.args).toEqual([]);
  });
});

describe('the watching says what is so', () => {
  /** The check of the payee gets no answer while `hangs` says so. */
  function hanging(w: World): { stop: () => void } {
    const bnb = bnbOf(w);
    const read = bnb.readContract;
    let hangs = true;
    bnb.readContract = (a) => (hangs && a.functionName === 'isSanctioned' ? new Promise(() => {}) : read(a));
    return { stop: () => void (hangs = false) };
  }
  test('one question without an answer does not end it: after an unread start', async () => {
    const w = world();
    plant(w);
    w.chain.fails = true;
    w.session.start();
    await settled();
    const hang = hanging(w);
    w.chain.fails = false;
    w.chain.pending = FULL;
    await w.clock.advance(2 * MINUTE);
    expect([w.snap().chain.at, reading(w)]).toEqual(['unread', 'OTHER_UNREAD']);
    let ended = false;
    void w.session.takeBackOther().then(() => (ended = true));
    await w.clock.advance(MINUTE);
    expect([ended, notice(w), mark(w) !== null]).toEqual([true, 'OTHER_ARRIVED', true]);
    hang.stop();
    await w.clock.advance(MINUTE);
    expect(w.snap().chain).toMatchObject({ at: 'blocked', invoice: { pending: FULL } });
    expect(reading(w)).toBeNull();
  });
  test('nor after retry()', async () => {
    const w = await told();
    const hang = hanging(w);
    w.session.retry();
    await settled();
    w.chain.pending = FULL;
    const before = looks(w);
    await w.clock.advance(3 * MINUTE);
    expect(looks(w)).toBeGreaterThan(before);
    expect(reading(w)).toBe('OTHER_UNREAD');
    hang.stop();
    await w.clock.advance(MINUTE);
    expect(w.snap().chain).toMatchObject({ at: 'blocked', invoice: { pending: FULL } });
  });
  test('nor is an answer lost that always takes longer than a look waits', async () => {
    const w = world();
    plant(w);
    w.chain.fails = true;
    w.session.start();
    await settled();
    const bnb = bnbOf(w);
    const read = bnb.readContract;
    bnb.readContract = async (a) => {
      if (a.functionName === 'isSanctioned') await new Promise<void>((r) => void w.clock.after(45_000, r));
      return read(a);
    };
    Object.assign(w.chain, { fails: false, pending: FULL });
    await w.clock.advance(2 * MINUTE);
    expect(w.snap().chain).toMatchObject({ at: 'blocked', invoice: { pending: FULL } });
  });
  test('all of it is settled, and the screen has lost that: it is looked for until it is back', async () => {
    const w = await told();
    Object.assign(w.chain, { paid: FULL, pending: 0n });
    await w.clock.advance(LIMITS.pollMs);
    expect(at(w, 'said').watching).toBe(false);
    w.chain.fails = true;
    w.session.retry();
    await w.clock.advance(MINUTE);
    expect(w.snap().chain.at).toBe('unread');
    expect(at(w, 'said')).toMatchObject({ watching: true, reading: { code: 'OTHER_UNREAD' } });
    w.chain.fails = false;
    await w.clock.advance(LIMITS.pollMs);
    expect(w.snap().chain).toMatchObject({ at: 'blocked', invoice: { totalPaid: FULL } });
    expect(at(w, 'said')).toMatchObject({ watching: false, reading: null });
  });
  test('its end is told beside a word that could not be stored', async () => {
    const w = await opened();
    w.storeSet = () => {};
    await w.session.saidOther();
    expect(at(w, 'open')).toMatchObject({ watching: true, reading: null });
    await w.clock.advance(LIMITS.trackLimitMs + MINUTE);
    expect(at(w, 'open')).toMatchObject({ watching: false, notice: { code: 'OTHER_UNSAVED' }, reading: { code: 'OTHER_LIMIT' } });
    w.chain.pending = FULL;
    await w.session.watchOther();
    expect(w.snap().chain.at).toBe('blocked');
  });
  test('and beside a word that cannot be read', async () => {
    const w = world();
    plant(w, 'garbage');
    w.session.start();
    await settled();
    w.chain.fails = true;
    await w.clock.advance(MINUTE);
    expect([notice(w), reading(w)]).toEqual(['OTHER_UNREADABLE', 'OTHER_UNREAD']);
  });
  test('T2 an hour without one answer is not called an hour of reading', async () => {
    const w = await told();
    w.chain.fails = true;
    await w.clock.advance(LIMITS.trackLimitMs + MINUTE);
    expect(at(w, 'said').reading?.code).toBe('OTHER_LIMIT');
    expect(at(w, 'said').reading?.text).toMatch(/could not be read the last time/);
    w.chain.fails = false;
    await w.session.watchOther();
    await w.clock.advance(LIMITS.trackLimitMs + MINUTE);
    expect(at(w, 'said').reading?.text).toBe('This page has stopped looking at BNB Chain. Press Check again for what is known now.');
  });
  test('"it is not known whether the amount has arrived" goes with the next answer', async () => {
    const w = await told();
    w.chain.fails = true;
    await w.session.takeBackOther();
    expect(notice(w)).toBe('OTHER_UNCHECKED');
    await w.clock.advance(MINUTE);
    expect(notice(w)).toBe('OTHER_UNCHECKED');
    w.chain.fails = false;
    await w.clock.advance(LIMITS.pollMs);
    expect([notice(w), reading(w)]).toEqual([null, null]);
  });
});

describe('T2 no reason beside Pay promises what is not so', () => {
  const texts = (w: World): string => w.snap().blockers.map((b) => b.text).join(' ');
  test('the amount has arrived: that is the only reason, whether it was said or not', async () => {
    for (const say of [false, true]) {
      const w = await (say ? told() : opened());
      w.chain.pending = FULL;
      await w.clock.advance(LIMITS.pollMs);
      expect(w.codes()).toEqual(['ALREADY_PAID']);
      const before = w.count('wallet');
      await w.session.pay();
      expect(w.count('wallet')).toBe(before);
    }
  });
  test('the deadline has passed while the part is open', async () => {
    const w = await opened(world({ expiresInMs: 35 * MINUTE }));
    expect(texts(w)).not.toMatch(/you can pay/);
    await w.clock.advance(10 * MINUTE);
    expect(w.codes()).toEqual(['TIME_SHORT', 'OTHER_WALLET']);
    await w.clock.advance(26 * MINUTE);
    expect(w.codes()).toEqual(['EXPIRED', 'OTHER_WALLET']);
    // Whoever has paid is not told to ask for a new request.
    await w.session.saidOther();
    expect(w.codes()).toEqual(['OTHER_WALLET']);
  });
});

test('T3 a simulated word and a real one lie apart, and each belongs to one request', async () => {
  const data = browser();
  const simulated = world({ simulated: true, browser: data });
  await told(simulated);
  expect(markKey(simulated)).toBe(`payeeonly.sim.v1.other.${simulated.facts.invoiceId}`);
  const real = world({ browser: data, clock: simulated.clock });
  real.session.start();
  await settled();
  at(real, 'closed');
  expect(markKey(real)).toBe(`payeeonly.v1.other.${real.facts.invoiceId}`);
  const another = world({ simulated: true, browser: data, clock: simulated.clock, reference: 'another' });
  another.session.start();
  await settled();
  at(another, 'closed');
});

describe('SIMULATED a wallet outside the page pays', () => {
  const ORIGIN = 'https://pay.example';
  /** The pay page over the simulation, with this part open. */
  async function scene(s: Setup = setUp()) {
    const terms = s.terms();
    const request = factsOf(terms, DEPLOYMENT, ORIGIN);
    const session = createPaySession({ link: request.payLink, deployment: DEPLOYMENT, ports: s.ports });
    const texts = new Set<string>();
    session.subscribe(() => texts.add(JSON.stringify(session.getSnapshot(), (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v))));
    session.start();
    await settled();
    session.openOther();
    return { ...s, terms, request, session, texts, other: () => session.getSnapshot().other, chain: () => session.getSnapshot().chain };
  }
  const settle = (s: Pick<Setup, 'ports'>, terms: Terms) => sendEvm(s, { to: DEPLOYMENT.factory, data: settleData(terms) });

  test('from the press to the receipt that is found and passes every check', async () => {
    const s = await scene();
    expect(await s.control.payElsewhere()).toBe(true);
    await s.session.saidOther();
    expect(s.other()).toMatchObject({ at: 'said', watching: true });
    // The page has asked neither the route nor the wallet for anything.
    expect(s.control.calls()).toMatchObject({ routeQuoteDry: 0, routeQuoteReal: 0, walletSend: 0, index: 0 });
    await s.clock.advance(2 * MINUTE);
    expect(s.chain()).toMatchObject({ at: 'ok', invoice: { status: 'open' } });
    await s.clock.advance(8 * MINUTE);
    expect(s.chain()).toMatchObject({ at: 'blocked', why: { code: 'ALREADY_PAID' }, invoice: { status: 'arrived', pending: s.terms.amount } });

    // What the page of the payer has, with the nodes that `finderPorts()` brings.
    const { bnb } = s.ports;
    const { getChainId, getCode, readContract } = bnb;
    const ports: PayPorts & FinderPorts = {
      ...s.ports, bnb: { getChainId, getCode, readContract }, hints: s.ports.hints as FinderPorts['hints'], bnbNodes: ['node A', 'node B'].map((operator) => ({ operator, read: { ...bnb } })),
    };
    const finder = createReceiptFinder({ request: s.request, deployment: DEPLOYMENT, ports });
    await finder.look();
    const { find } = finder.getSnapshot();
    if (find.at !== 'found') throw new Error(JSON.stringify(find));
    expect(find.code).toBe('AWAITING_SETTLEMENT');
    // Another wallet names itself in the record of the route, in letters that an address can have.
    const record = await s.ports.route.status(decodeReceiptLink(find.receiptLink, DEPLOYMENT).depositAddress);
    expect(record.quoteResponse?.quoteRequest?.refundTo).toMatch(/^t1SimuLatedotherWaLLet/);
    await settle(s, s.terms);
    await s.clock.advance(2 * MINUTE);
    expect(s.chain()).toMatchObject({ at: 'blocked', invoice: { status: 'paid', pending: 0n } });
    expect(s.other()).toMatchObject({ at: 'said', watching: false, notice: null });
    const { verdict, checks } = await verify(s, decodeReceiptLink(find.receiptLink, DEPLOYMENT));
    expect([verdict.code, checks.map((c) => c.status)]).toEqual(['PAID_ON_TIME_SHIELDED', Array(6).fill('pass')]);
  });
  test('less than the request asks, then the rest', async () => {
    const s = await scene();
    expect(await s.control.payElsewhere({ usdt: 10n * 10n ** 18n })).toBe(true);
    await s.session.saidOther();
    await s.clock.advance(9 * MINUTE);
    expect(s.chain()).toMatchObject({ at: 'ok', invoice: { status: 'part', pending: 10n * 10n ** 18n } });
    expect(await s.control.payElsewhere({ usdt: 15n * 10n ** 18n })).toBe(true);
    await s.clock.advance(9 * MINUTE);
    expect(s.chain()).toMatchObject({ at: 'blocked', invoice: { status: 'arrived', pending: FULL } });
  });
  test('more than it asks', async () => {
    const s = await scene();
    expect(await s.control.payElsewhere({ usdt: 30n * 10n ** 18n })).toBe(true);
    await s.clock.advance(9 * MINUTE);
    await settle(s, s.terms);
    await s.clock.advance(2 * MINUTE);
    expect(s.chain()).toMatchObject({ at: 'blocked', invoice: { status: 'overpaid', totalPaid: 30n * 10n ** 18n } });
    // The quote in the record of the route is about another amount than the terms, so no receipt holds.
    const finder = createReceiptFinder({ request: s.request, deployment: DEPLOYMENT, ports: s.ports });
    finder.start();
    await s.clock.advance(LIMITS.findForMs + MINUTE);
    expect(finder.getSnapshot().find).toMatchObject({ at: 'none', note: { code: 'FIND_NOTHING' } });
  });
  test('it says when nothing was sent: no request was read, no amount, or no quote', async () => {
    const s = setUp();
    expect(await s.control.payElsewhere()).toBe(false);
    const open = await scene(s);
    expect(await open.control.payElsewhere({ usdt: 0n })).toBe(false);
    open.control.set('route-paused');
    expect(await open.control.payElsewhere()).toBe(false);
    open.control.clear();
    // Who changes the quotes of the page does not reach another wallet.
    open.control.set('quote-swapped');
    expect(await open.control.payElsewhere()).toBe(true);
    await open.clock.advance(9 * MINUTE);
    expect(open.chain()).toMatchObject({ at: 'blocked', invoice: { status: 'arrived' } });
    open.control.reset();
    expect(await open.control.payElsewhere()).toBe(false);
  });
  test('no snapshot on the way holds a word that is forbidden, and none claims more than the payer said', async () => {
    const s = await scene();
    s.control.set('chain-unreadable');
    await s.session.saidOther();
    await s.clock.advance(MINUTE);
    await s.session.takeBackOther();
    s.control.clear();
    await s.control.payElsewhere();
    await s.clock.advance(LIMITS.trackLimitMs + 10 * MINUTE);
    await s.session.takeBackOther();
    expect(s.other()).toMatchObject({ at: 'said', notice: { code: 'OTHER_ARRIVED' } });
    const all = [...s.texts].join('\n');
    expect(s.texts.size).toBeGreaterThan(5);
    for (const code of ['OTHER_WALLET', 'OTHER_UNREAD', 'OTHER_UNCHECKED', 'OTHER_ARRIVED']) expect(all).toContain(code);
    expect(all).not.toMatch(/anonymous|untraceable|private payment|zero risk|guaranteed|production secure/i);
  });
});
