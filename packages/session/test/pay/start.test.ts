// Before the press: the link, BNB Chain, the route, the wallet, the refund address, the indicative quote (sections 5.1 to 5.3).
import { RouteError } from '@zecpay/core';
import { describe, expect, test } from 'vitest';
import { LIMITS, TERMS_VERSION } from '../../src/config.js';
import { createPaySession } from '../../src/pay/session.js';
import { settled } from '../clock.js';
import { DEPLOYMENT, MINE, MINUTE, OTHER, SHIELDED, TXID, browser, later, tAddress, walletError, world } from './world.js';

describe('the link', () => {
  test('a refused link: the reason is shown, nothing is read and no action does anything', async () => {
    const w = world();
    const s = createPaySession({ link: 'https://pay.example/pay#v2.xyz', deployment: DEPLOYMENT, ports: w.ports });
    s.start();
    s.acceptTerms(true);
    await s.connect();
    await s.pay();
    s.retry();
    await w.clock.advance(5000);
    expect(s.getSnapshot()).toMatchObject({ link: { at: 'refused', code: 'UNKNOWN_VERSION' }, time: null, pay: { at: 'idle', notice: null }, terms: { accepted: false } });
    expect(s.getSnapshot().blockers.map((b) => b.code)).toEqual(['LINK']);
    expect(await s.useTxid(TXID)).toMatchObject({ code: 'TXID_NOT_NOW' });
    expect(await s.giveUp({ walletSynced: true, noActivity: true, balanceUnchanged: true })).toMatchObject({ code: 'GIVE_UP_NOT_NOW' });
    expect(await s.forget()).toBe(false);
    expect(w.calls).toEqual([]);
    expect(w.clock.timers()).toBe(0);
  });
});

describe('a fresh session', () => {
  test('starts once, shows the blockers in the order a payer solves them, and ends its timers and listeners', async () => {
    const w = world();
    w.session.start();
    w.session.start();
    expect(w.codes()[0]).toBe('CHAIN_CHECKING');
    await settled();
    expect(w.count('wallet.detect')).toBe(1);
    expect(w.codes()).toEqual(['TERMS', 'WALLET_CONNECT', 'QUOTE_NONE']);
    w.session.acceptTerms(true);
    expect(w.codes()).toEqual(['WALLET_CONNECT', 'QUOTE_NONE']);
    await w.session.connect();
    await settled();
    expect(w.codes()).toEqual([]);
    expect(w.clock.timers()).toBe(1);
    w.session.stop();
    w.session.stop();
    expect(w.clock.timers()).toBe(0);
    expect([w.walletListeners.length, w.visibleListeners.length, w.browser.tabs.length]).toEqual([0, 0, 0]);
  });

  test('a wallet that can confirm a payment only in a window of its own is named, and no other version is', async () => {
    for (const [version, expected] of [['2.3.0', true], ['2.3.1', false], ['2.2.1', false], ['', false], [undefined, false], [{ toString: () => '2.3.0' }, false]] as const) {
      const w = world();
      w.version = () => version;
      expect(w.snap().ownWindowOnly).toBe(false);
      await w.ready();
      expect(w.snap().ownWindowOnly, String(version)).toBe(expected);
    }
  });
  test('a wallet whose version cannot be read pays all the same, and an absent one is not asked for it', async () => {
    const w = world();
    w.version = () => {
      throw new Error('no version here');
    };
    await w.ready();
    expect(w.snap()).toMatchObject({ ownWindowOnly: false, blockers: [] });
    const absent = world();
    let asked = 0;
    absent.walletThere = false;
    absent.version = () => (asked++, '2.3.0');
    absent.session.start();
    await settled();
    expect([absent.snap().wallet.at, absent.snap().ownWindowOnly, asked]).toEqual(['absent', false, 0]);
  });

  test('the snapshot stays the same object and nobody is told while nothing visible changed', async () => {
    const w = world();
    await w.ready();
    const before = w.snap();
    let told = 0;
    w.session.subscribe(() => told++);
    await w.clock.advance(30_000);
    expect(told).toBe(0);
    expect(w.snap()).toBe(before);
  });

  test('a connected wallet is known at the start without a window', async () => {
    const w = world();
    w.account = MINE;
    w.session.start();
    await settled();
    expect(w.snap().wallet).toMatchObject({ at: 'connected', transparent: MINE });
    expect(w.count('wallet.connect')).toBe(0);
  });

  test('what was being asked when the session stopped is asked again after the next start', async () => {
    const w = world();
    const slow = later<unknown>();
    w.history = () => slow.promise;
    w.quoteChange = (a) => slow.promise.then(() => a);
    await w.ready();
    expect(w.snap()).toMatchObject({ quote: { at: 'asking' }, refund: { history: { at: 'asking' } } });
    w.session.stop();
    slow.resolve({ outcome: 'NO_HISTORY_SEEN', txCount: 0, source: 'fake', answers: [] });
    await settled();
    w.session.start();
    await settled();
    expect(w.codes()).toEqual([]);
    // One lookup per address, also across a stop.
    expect(w.count('history')).toBe(1);
  });

  test('the terms of use are remembered for their version only', async () => {
    const shared = browser();
    const a = world({ browser: shared });
    a.session.start();
    a.session.acceptTerms(true);
    expect(JSON.parse(shared.data.get('payeeonly.v1.terms') as string)).toEqual({ version: TERMS_VERSION, at: a.clock.now() });
    const b = world({ browser: shared });
    b.session.start();
    expect(b.snap().terms.accepted).toBe(true);
    shared.data.set('payeeonly.v1.terms', JSON.stringify({ version: '2020-01-01', at: 1 }));
    const c = world({ browser: shared });
    c.session.start();
    expect(c.snap().terms.accepted).toBe(false);
    a.session.acceptTerms(false);
    expect(shared.data.has('payeeonly.v1.terms')).toBe(false);
  });
});

describe('BNB Chain', () => {
  test.each<[string, (w: ReturnType<typeof world>) => void, string]>([
    ['no code at the factory', (w) => (w.chain.code = '0x'), 'NO_FACTORY'],
    ['a payee on the list', (w) => (w.chain.flagged = true), 'PAYEE_FLAGGED'],
    ['an amount that is covered', (w) => (w.chain.pending = w.terms.amount), 'ALREADY_PAID'],
  ])('%s blocks the request', async (_name, change, code) => {
    const w = world();
    change(w);
    await w.ready();
    expect(w.snap().chain).toMatchObject({ at: 'blocked', why: { code } });
    expect(w.codes()[0]).toBe(code);
    expect(w.count('route.quote')).toBe(0);
  });

  test('an amount above the limit is not paid', async () => {
    const w = world({ amount: LIMITS.maxRequest + 1n });
    await w.ready();
    expect(w.codes()[0]).toBe('ABOVE_LIMIT');
    const at = world({ amount: LIMITS.maxRequest });
    await at.ready();
    expect(at.codes()).toEqual([]);
  });

  test('a failed read concludes nothing, and retry asks again', async () => {
    const w = world();
    w.chain.fails = true;
    await w.ready();
    expect(w.snap().chain.at).toBe('unread');
    expect(w.codes()).toEqual(['CHAIN_UNREAD', 'QUOTE_NONE']);
    w.chain.fails = false;
    w.session.retry();
    await settled();
    expect(w.codes()).toEqual([]);
  });

  test('another chain is never read as BNB Chain', async () => {
    const w = world();
    w.chain.id = 97;
    await w.ready();
    expect(w.snap().chain).toMatchObject({ at: 'unread' });
  });
});

describe('the estimate from the list of the route', () => {
  const listed = async (change: (list: any[]) => unknown) => {
    const w = world();
    const list = (await w.tokens()) as any[];
    w.tokens = async () => change(list);
    w.session.start();
    await settled();
    return w.snap().route;
  };
  test('is the amount in ZEC by the listed prices, rounded up to a zatoshi', async () => {
    expect(await listed((l) => l)).toEqual({ state: 'answers', estimate: { zec: '0.05', usdPerZec: 500, at: expect.any(Number) } });
    expect(await listed((l) => [{ ...l[0], price: 3 }, l[1]])).toMatchObject({ estimate: { zec: '8.33333334' } });
  });
  test.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, '500', null, undefined, 1e300])('is absent for the price %s', async (price) => {
    expect(await listed((l) => [{ ...l[0], price }, l[1]])).toEqual({ state: 'answers', estimate: null });
  });
  test('a pair that is not listed, and a list that cannot be read', async () => {
    expect(await listed((l) => [l[0]])).toEqual({ state: 'pair-missing', estimate: null });
    expect(await listed((l) => [null, 7, l[1]])).toEqual({ state: 'pair-missing', estimate: null });
    expect(await listed(() => 'maintenance')).toEqual({ state: 'silent', estimate: null });
    expect(await listed(() => { throw new RouteError('HTTP', 'x', 500); })).toEqual({ state: 'silent', estimate: null });
  });
});

describe('the wallet', () => {
  test('is absent when it is not there, and found by retry when it is installed', async () => {
    const w = world();
    w.walletThere = false;
    w.session.start();
    await settled();
    expect(w.snap().wallet).toEqual({ at: 'absent' });
    expect(w.codes()).toContain('WALLET_ABSENT');
    w.walletThere = true;
    w.session.retry();
    await settled();
    expect(w.snap().wallet).toEqual({ at: 'found', notice: null });
  });

  test('a connection that is declined, fails or names no account goes back to found with a notice', async () => {
    const w = world();
    w.session.start();
    await settled();
    w.connectAnswer = async () => { throw walletError('User rejected', 4001, 'UserRejectedError'); };
    await w.session.connect();
    expect(w.snap().wallet).toMatchObject({ at: 'found', notice: { code: 'CONNECT_DECLINED' } });
    w.connectAnswer = async () => { throw new Error('Wallet is temporarily busy.'); };
    await w.session.connect();
    expect(w.snap().wallet).toMatchObject({ notice: { code: 'CONNECT_FAILED', text: expect.stringContaining('Wallet is temporarily busy') } });
    w.connectAnswer = async () => null;
    await w.session.connect();
    expect(w.snap().wallet).toMatchObject({ at: 'found', notice: { code: 'CONNECT_FAILED' } });
  });

  test('one window at a time, and a change event while it is open waits', async () => {
    const w = world();
    w.session.start();
    await settled();
    const answer = later<unknown>();
    w.connectAnswer = () => answer.promise;
    const first = w.session.connect();
    await w.session.connect();
    expect(w.snap().wallet).toEqual({ at: 'connecting' });
    expect(w.codes()).toContain('WALLET_CONNECT');
    const before = w.count('wallet.account');
    w.walletListeners.forEach((l) => l());
    await settled();
    expect(w.count('wallet.connect')).toBe(1);
    expect(w.count('wallet.account')).toBe(before);
    w.account = MINE;
    answer.resolve({ chainId: 'zcash:mainnet', transparent: MINE, shielded: SHIELDED });
    await first;
    await settled();
    expect(w.snap().wallet).toMatchObject({ at: 'connected', transparent: MINE });
    expect(w.count('wallet.account')).toBe(before + 1);
  });

  test('another network is not used', async () => {
    const w = world();
    w.account = { chainId: 'zcash:testnet', transparent: MINE, shielded: SHIELDED };
    await w.ready();
    expect(w.snap().wallet).toEqual({ at: 'wrong-network' });
    expect(w.codes()).toEqual(['WALLET_NETWORK', 'QUOTE_NONE']);
    expect(w.count('history')).toBe(0);
  });

  test('another account changes the refund address and drops what was accepted for the old one', async () => {
    const w = world();
    w.history = async () => ({ outcome: 'HAS_HISTORY', txCount: 3, source: 'fake', answers: [] });
    await w.ready();
    w.session.acceptHistory(true);
    expect(w.codes()).toEqual([]);
    w.account = OTHER;
    w.walletListeners.forEach((l) => l());
    await settled();
    expect(w.snap().refund).toMatchObject({ address: OTHER, source: 'wallet', accepted: false });
    expect(w.codes()).toEqual(['HISTORY_ACCEPT']);
    expect(w.calls.filter((c) => c.startsWith('route.quote')).at(-1)).toBe(`route.quote dry ${OTHER}`);
  });

  test('a lock and an unlock with the same account keep the refund address and its acceptance', async () => {
    const w = world();
    w.history = async () => ({ outcome: 'HAS_HISTORY', txCount: 3, source: 'fake', answers: [] });
    await w.ready();
    w.session.acceptHistory(true);
    w.account = null;
    w.walletListeners.forEach((l) => l());
    await settled();
    expect(w.codes()).toEqual(['WALLET_CONNECT']);
    w.account = MINE;
    w.walletListeners.forEach((l) => l());
    await settled();
    expect(w.codes()).toEqual([]);
  });

  test('a wallet that was locked or unlocked without a word is noticed when the page becomes visible', async () => {
    const w = world();
    await w.ready();
    w.account = null;
    w.visibleListeners.forEach((l) => l());
    await settled();
    expect(w.snap().wallet).toEqual({ at: 'found', notice: null });
    w.account = MINE;
    w.visibleListeners.forEach((l) => l());
    await settled();
    expect(w.snap().wallet).toMatchObject({ at: 'connected', transparent: MINE });
    expect(w.codes()).toEqual([]);
    expect(w.count('wallet.connect')).toBe(1);
  });

  test('enough compares the balance with the amount on the screen, and never blocks', async () => {
    const w = world();
    w.balance = async () => ({ available: '0.05' });
    await w.ready();
    expect(w.snap().wallet).toMatchObject({ enough: 'yes' });
    w.price.dry = 5_000_001n;
    await w.session.refreshQuote();
    await settled();
    expect(w.snap().wallet).toMatchObject({ enough: 'no' });
    expect(w.codes()).toEqual([]);
    w.balance = async () => { throw new Error('no'); };
    w.price.dry = 5_000_002n;
    await w.session.refreshQuote();
    await settled();
    expect(w.snap().wallet).toMatchObject({ enough: 'unknown' });
  });
});

describe('the refund address', () => {
  test('a typed address must be called own before it is used', async () => {
    const w = world();
    await w.ready();
    w.session.useRefundAddress(` ${OTHER} `, false);
    await settled();
    expect(w.snap().refund).toMatchObject({ address: OTHER, source: 'typed', own: false, history: { at: 'none' } });
    expect(w.codes()).toEqual(['REFUND_OWN', 'QUOTE_NONE']);
    expect(w.calls.join()).not.toContain(OTHER);
    w.session.useRefundAddress(OTHER, true);
    await settled();
    expect(w.codes()).toEqual([]);
    w.session.useRefundAddress(null, true);
    await settled();
    expect(w.snap().refund).toMatchObject({ address: MINE, source: 'wallet' });
    expect(w.count(`history ${MINE}`)).toBe(1);
  });

  test.each(['t1abc', SHIELDED, '', 'tmXyz'])('the text "%.12s" is not used', async (text) => {
    const w = world();
    await w.ready();
    w.session.useRefundAddress(text, true);
    expect(w.snap().refund).toMatchObject({ address: MINE, source: 'wallet', problem: { code: 'REFUND_ADDRESS' } });
    expect(JSON.stringify(w.snap().refund)).not.toContain(SHIELDED);
  });

  test('T2 a history that could not be checked is never shown as none', async () => {
    for (const answer of [{ outcome: 'COULD_NOT_CHECK', answers: [] }, null, 'x', { outcome: 'FINE' }, new Error('x')]) {
      const w = world();
      w.history = async () => {
        if (answer instanceof Error) throw answer;
        return answer;
      };
      await w.ready();
      expect(w.snap().refund.history).toMatchObject({ at: 'known', outcome: 'COULD_NOT_CHECK' });
      expect(w.snap().blockers).toMatchObject([{ code: 'HISTORY_ACCEPT', text: expect.stringContaining('could not be checked') }]);
      await w.session.pay();
      expect(w.count('wallet.send')).toBe(0);
      w.session.acceptHistory(true);
      expect(w.codes()).toEqual([]);
    }
  });

  test('while the history is asked nothing can be accepted or paid', async () => {
    const w = world();
    const slow = later<unknown>();
    w.history = () => slow.promise;
    await w.ready();
    w.session.acceptHistory(true);
    expect(w.codes()).toEqual(['HISTORY_ASKING']);
    slow.resolve({ outcome: 'HAS_HISTORY', txCount: 1, source: 'fake', answers: [] });
    await settled();
    expect(w.codes()).toEqual(['HISTORY_ACCEPT']);
  });
});

describe('the indicative quote', () => {
  test('is renewed at its age while the page is visible and the payer is active, and not longer', async () => {
    const w = world();
    await w.ready();
    await w.clock.advance(LIMITS.quoteRefreshMs - 1000);
    expect(w.count('route.quote dry')).toBe(1);
    await w.clock.advance(2000);
    expect(w.count('route.quote dry')).toBe(2);
    await w.clock.advance(LIMITS.quoteIdleMs + 5 * MINUTE);
    const idle = w.count('route.quote dry');
    expect(idle).toBeLessThanOrEqual(11);
    await w.clock.advance(5 * MINUTE);
    expect(w.count('route.quote dry')).toBe(idle);
    // Coming back to the page renews an old amount once.
    w.visibleListeners.forEach((l) => l());
    w.visibleListeners.forEach((l) => l());
    await settled();
    expect(w.count('route.quote dry')).toBe(idle + 1);
  });

  test('is not renewed while the page is hidden', async () => {
    const w = world();
    await w.ready();
    w.visible = false;
    await w.clock.advance(5 * MINUTE);
    expect(w.count('route.quote dry')).toBe(1);
  });

  test('a renewal that fails keeps the amount until it is three times the age', async () => {
    const w = world();
    await w.ready();
    w.quoteFails = () => new RouteError('NETWORK', 'x');
    await w.clock.advance(3 * LIMITS.quoteRefreshMs - 2000);
    expect(w.snap().quote).toMatchObject({ at: 'shown', zec: '0.05' });
    await w.clock.advance(LIMITS.quoteRefreshMs);
    expect(w.snap().quote).toMatchObject({ at: 'refused', why: 'unreachable' });
    expect(w.codes()).toEqual(['QUOTE_REFUSED']);
    w.quoteFails = null;
    await w.clock.advance(LIMITS.quoteRefreshMs);
    expect(w.codes()).toEqual([]);
  });

  test('a press of refresh shows that it is asked, with the old amount', async () => {
    const w = world();
    await w.ready();
    const slow = later<void>();
    w.quoteChange = (a) => slow.promise.then(() => a);
    const asked = w.session.refreshQuote();
    expect(w.snap().quote).toEqual({ at: 'asking', previousZec: '0.05' });
    expect(w.codes()).toEqual(['QUOTE_ASKING']);
    slow.resolve();
    await asked;
    expect(w.snap().quote.at).toBe('shown');
  });

  test('shows the values of the route only when they can be read', async () => {
    const w = world();
    await w.ready();
    expect(w.snap().quote).toMatchObject({ usd: { in: '25.30', out: '24.98' }, estimateSeconds: 480, clock: null });
    w.quoteChange = (a) => ({ ...a, timestamp: 'soon', quote: { ...a.quote, amountInUsd: '<b>1</b>', timeEstimate: '5' } });
    await w.session.refreshQuote();
    expect(w.snap().quote).toMatchObject({ at: 'shown', usd: null, estimateSeconds: null, clock: null });
    w.quoteChange = (a) => ({ ...a, timestamp: new Date(w.clock.now() - 2 * MINUTE).toISOString() });
    await w.session.refreshQuote();
    expect(w.snap().quote).toMatchObject({ clock: { code: 'CLOCK_WARN' } });
    expect(w.codes()).toEqual([]);
  });

  const refusal = async (fails: () => unknown) => {
    const w = world();
    w.quoteFails = fails;
    await w.ready();
    const q = w.snap().quote;
    if (q.at !== 'refused') throw new Error(q.at);
    return q;
  };
  test.each<[string, () => unknown, string]>([
    ['the pair is not quoted', () => new RouteError('HTTP', 'Quoting for this pair is not available at the moment', 400), 'paused'],
    ['the route is down', () => new RouteError('HTTP', 'x', 503), 'paused'],
    ['the same words with another status', () => new RouteError('HTTP', 'Quoting for this pair is not available', 403), 'other'],
    ['the words are not at the start', () => new RouteError('HTTP', 'No: Amount is too low for bridge', 400), 'other'],
    ['too many questions', () => new RouteError('HTTP', 'x', 429), 'busy'],
    ['no network', () => new RouteError('NETWORK', 'Failed to fetch'), 'unreachable'],
    ['an unknown error', () => new TypeError('x'), 'other'],
    ['no error at all', () => undefined, 'other'],
  ])('is refused when %s', async (_name, fails, why) => {
    expect((await refusal(fails)).why).toBe(why);
  });

  test.each([
    ['try at least 1030000000000000000', '1.03'],
    ['try at least 1030000000000000001', '1.04'],
    ['try at least 2000000000000000000', '2.00'],
    ['try at least 1.5', null],
    [`try at least ${'9'.repeat(31)}`, null],
    ['', null],
  ])('names the smallest amount from "%s"', async (words, smallest) => {
    const q = await refusal(() => new RouteError('HTTP', `Amount is too low for bridge, ${words}`, 400));
    expect(q).toMatchObject({ why: 'too-small', smallest });
    expect(q.text.includes('USDT')).toBe(smallest !== null);
  });

  test('a deposit address in the answer to a dry request is refused and never shown', async () => {
    const w = world();
    w.quoteChange = (a) => ({ ...a, quote: { ...a.quote, depositAddress: tAddress(99) } });
    await w.ready();
    expect(w.snap().quote).toMatchObject({ at: 'refused', why: 'unsafe', text: expect.stringContaining('DRY_DEPOSIT_ADDRESS') });
    expect(JSON.stringify(w.snap().quote)).not.toContain(tAddress(99));
  });
});
