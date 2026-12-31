// After the wallet was asked: late answers, the unclear outcome, and following a payment to its end (sections 5.4 to 5.6).
import { RouteError } from '@zecpay/core';
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../../src/config.js';
import { settled } from '../clock.js';
import { DECLINE, MINE, MINUTE, SHIELDED, TXID, TXID_2, browser, deposit, later, recordOf, tAddress, walletError, world, type World } from './world.js';

const ALL = { walletSynced: true, noActivity: true, balanceUnchanged: true };
const record = (status: string, origin: unknown = []) => async (): Promise<unknown> => ({ status, swapDetails: { originChainTxHashes: origin } });
const seenAs = (h: string) => [{ hash: h }];
const tx = (over: object = {}) => async (txid: string): Promise<unknown> => ({ txid, version: 5, height: null, blockTime: null, transparentInputs: 0, outputs: [{ address: deposit(1), valueZat: 5_000_000n }], ...over });

/** A payment that waits for the wallet. */
async function atWallet(o: Parameters<typeof world>[0] = {}) {
  const w = world(o);
  const answer = later<unknown>();
  w.send = () => answer.promise;
  await w.ready();
  const paying = w.session.pay();
  await settled();
  w.pay('wallet');
  return { w, answer, paying };
}
/** A payment whose outcome is unclear, as a page load finds it. */
async function unclear(o: Parameters<typeof world>[0] = {}, askedAgo = MINUTE): Promise<World> {
  const w = world(o);
  w.seed([{ askedAt: w.clock.now() - askedAgo }]);
  w.session.start();
  await settled();
  w.pay('unclear');
  return w;
}
async function paid(change: (w: World) => void = () => {}): Promise<World> {
  const w = world();
  change(w);
  w.seed([{ txid: TXID, source: 'wallet', sentAt: w.clock.now() - 1000 }]);
  w.session.start();
  await settled();
  w.pay('sent');
  return w;
}

describe('waiting for the wallet', () => {
  test('shows amount and address, says when the window should have closed, and then that nobody knows', async () => {
    const { w, paying } = await atWallet();
    expect(w.pay('wallet')).toEqual({ at: 'wallet', askedAt: w.clock.now(), zec: '0.05', depositAddress: deposit(1), overdue: false });
    await w.clock.advance(LIMITS.walletWindowMs);
    expect(w.pay('wallet').overdue).toBe(true);
    expect(w.browser.held.size).toBe(1);
    await w.clock.advance(LIMITS.walletOverdueMs - LIMITS.walletWindowMs);
    await paying;
    expect(w.pay('unclear')).toMatchObject({ zec: '0.05', depositAddress: deposit(1), seen: { at: 'nothing-yet' }, giveUp: { possible: false, why: { code: 'GIVE_UP_WAIT' } } });
    expect(w.browser.held.size).toBe(0);
  });

  test('a late transaction id is stored and shown', async () => {
    const { w, answer } = await atWallet();
    await w.clock.advance(LIMITS.walletOverdueMs);
    answer.resolve(TXID);
    await settled();
    expect(w.pay('sent')).toMatchObject({ txid: TXID, source: 'wallet', sentAt: w.clock.now() });
    expect(w.record()?.attempts).toMatchObject([{ txid: TXID, ended: null }]);
    expect(w.unlockedWrites).toBe(0);
  });

  test('a late decline ends the attempt, and a late error changes the words only', async () => {
    const a = await atWallet();
    await a.w.clock.advance(LIMITS.walletOverdueMs);
    a.answer.reject(DECLINE());
    await settled();
    expect(a.w.notice()).toBe('DECLINED');
    expect(a.w.record()?.attempts).toMatchObject([{ ended: { why: 'declined' } }]);
    const b = await atWallet();
    await b.w.clock.advance(LIMITS.walletOverdueMs);
    b.answer.reject(walletError('Noir Wallet request timed out.', 4900));
    await settled();
    expect(b.w.pay('unclear').text).toMatch(/gave no answer in time/);
    expect(b.w.record()?.attempts).toMatchObject([{ ended: null, txid: null }]);
  });

  test('a late answer waits for the tab lock', async () => {
    const { w, answer } = await atWallet();
    await w.clock.advance(LIMITS.walletOverdueMs);
    w.browser.held.add(w.key);
    answer.resolve(TXID);
    await w.clock.advance(5000);
    expect(w.record()?.attempts[0]?.txid).toBeNull();
    w.browser.held.delete(w.key);
    await w.clock.advance(3000);
    expect(w.record()?.attempts[0]?.txid).toBe(TXID);
  });

  test.each([0, LIMITS.walletOverdueMs])('an answer after stop() is still stored (%i ms after the request)', async (after) => {
    const { w, answer, paying } = await atWallet();
    await w.clock.advance(after);
    w.session.stop();
    answer.resolve(TXID);
    await settled();
    await paying;
    expect(w.attempts()).toMatchObject([{ txid: TXID, source: 'wallet' }]);
    expect(w.clock.timers()).toBe(0);
    const reads = w.count('route.status');
    w.session.start();
    await settled();
    expect(w.pay('sent').track.polling).toBe(true);
    expect(w.count('route.status')).toBe(reads + 1);
  });

  test('a session that is started again while the wallet is open keeps the view of the wallet', async () => {
    const { w, answer, paying } = await atWallet();
    w.session.stop();
    w.session.start();
    await settled();
    w.pay('wallet');
    answer.resolve(TXID);
    await paying;
    await settled();
    expect(w.pay('sent').track.polling).toBe(true);
  });

  test('the wallet knows better than the payer: its late answer counts instead of an id that was typed, and both are kept', async () => {
    const { w, answer } = await atWallet();
    await w.clock.advance(LIMITS.walletOverdueMs);
    expect(await w.session.useTxid(TXID_2)).toBeNull();
    expect(w.pay('sent')).toMatchObject({ txid: TXID_2, source: 'typed' });
    answer.resolve(TXID);
    await settled();
    expect(w.pay('sent')).toMatchObject({ txid: TXID, source: 'wallet', receiptLink: expect.stringContaining(TXID) });
    expect(w.attempts()).toMatchObject([{ txid: TXID, source: 'wallet', others: [TXID_2] }]);
    expect(w.unlockedWrites).toBe(0);
  });

  test('a late answer replaces no other id, also one that another tab wrote while the wallet was open, and a decline replaces none', async () => {
    for (const [source, end, stays] of [['route', 'id', TXID_2], ['typed', 'id', TXID], ['route', 'decline', TXID_2], ['typed', 'decline', TXID_2]] as const) {
      const { w, answer, paying } = await atWallet();
      w.seed([{ askedAt: w.clock.now(), txid: TXID_2, source }]);
      if (end === 'id') answer.resolve(TXID);
      else answer.reject(DECLINE());
      await paying;
      expect(w.pay('sent').txid, `${source}, ${end}`).toBe(stays);
      // Whichever of them counts, the other one is kept.
      expect(w.attempts()).toMatchObject([{ txid: stays, ended: null, others: end === 'id' ? [stays === TXID ? TXID_2 : TXID] : [] }]);
    }
  });

  test('nor does a late decline hide an id that another tab stored', async () => {
    const { w, answer } = await atWallet();
    await w.clock.advance(LIMITS.walletOverdueMs);
    w.seed([{ askedAt: w.clock.now(), txid: TXID_2, source: 'typed' }]);
    answer.reject(DECLINE());
    await settled();
    expect(w.pay('sent').txid).toBe(TXID_2);
  });

  test('an id that comes after the payment was given up makes it the payment again', async () => {
    const { w, answer } = await atWallet();
    await w.clock.advance(LIMITS.walletOverdueMs);
    expect(await w.session.giveUp({ ...ALL, declinedMyself: true })).toBeNull();
    expect(w.notice()).toBe('GAVE_UP');
    answer.resolve(TXID);
    await settled();
    expect(w.pay('sent').txid).toBe(TXID);
    await w.session.pay();
    expect(w.count('wallet.send')).toBe(1);
  });

  test('such an id stops a new payment that is at its last check', async () => {
    const { w, answer } = await atWallet();
    await w.clock.advance(LIMITS.walletOverdueMs);
    await w.session.giveUp({ ...ALL, declinedMyself: true });
    await settled();
    const account = later<unknown>();
    w.accountAnswer = () => account.promise;
    const paying = w.session.pay();
    await settled();
    expect(w.pay('preparing').doing).toBe('last-check');
    answer.resolve(TXID);
    await settled();
    account.resolve({ chainId: 'zcash:mainnet', transparent: MINE, shielded: SHIELDED });
    await paying;
    expect(w.count('wallet.send')).toBe(1);
    await w.clock.advance(3000);
    expect(w.pay('sent')).toMatchObject({ txid: TXID, depositAddress: deposit(1) });
  });

  test('a record that disappeared while the wallet was open is written again', async () => {
    const a = await atWallet();
    a.w.browser.data.delete(a.w.key);
    a.answer.resolve(TXID);
    await a.paying;
    expect(a.w.record()?.attempts).toMatchObject([{ depositAddress: deposit(1), txid: TXID }]);
    const b = await atWallet();
    b.w.browser.data.delete(b.w.key);
    b.answer.resolve('no id');
    await b.paying;
    expect(b.w.record()?.attempts).toMatchObject([{ depositAddress: deposit(1), ended: null, txid: null }]);
  });

  test('an id that cannot be stored stays on the screen, also after a retry, until it is stored', async () => {
    const { w, answer, paying } = await atWallet();
    w.storeSet = () => {
      throw new Error('quota');
    };
    answer.resolve(TXID);
    await paying;
    expect(w.pay('sent')).toMatchObject({ txid: TXID, receiptLink: expect.stringContaining(TXID) });
    expect(w.snap().storage?.code).toBe('STORAGE_COPY');
    w.session.retry();
    await settled();
    expect(w.pay('sent').txid).toBe(TXID);
    expect(w.snap().storage?.code).toBe('STORAGE_COPY');
    w.storeSet = null;
    w.session.retry();
    await settled();
    expect(w.snap().storage).toBeNull();
    expect(w.record()?.attempts).toMatchObject([{ txid: TXID }]);
  });
});

describe('M2 an unclear outcome', () => {
  test('M2 a page load finds it: unclear when no tab is at the wallet, other-tab while one is', async () => {
    const shared = browser();
    const w = world({ browser: shared });
    w.seed([{}]);
    shared.held.add(w.key);
    w.session.start();
    await settled();
    w.pay('other-tab');
    shared.held.delete(w.key);
    await w.clock.advance(2000);
    expect(w.pay('unclear')).toMatchObject({ zec: '0.05', askedAt: w.clock.now() - 2000 - MINUTE });
  });

  test('the route is read regularly for a limited time, and again after checkNow', async () => {
    const w = await unclear();
    expect(w.count('route.status')).toBe(1);
    await w.clock.advance(LIMITS.pollMs);
    expect(w.count('route.status')).toBe(2);
    await w.clock.advance(LIMITS.trackLimitMs);
    const reads = w.count('route.status');
    expect(reads).toBe(LIMITS.trackLimitMs / LIMITS.pollMs);
    await w.clock.advance(MINUTE);
    expect(w.count('route.status')).toBe(reads);
    await w.session.checkNow();
    await w.clock.advance(LIMITS.pollMs);
    expect(w.count('route.status')).toBe(reads + 2);
  });

  test('a transaction the route names becomes the payment by itself', async () => {
    const w = await unclear();
    w.status = record('PENDING_DEPOSIT', seenAs(`0x${TXID_2.toUpperCase()}`));
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent')).toMatchObject({ txid: TXID_2, source: 'route', sentAt: null });
    expect(w.attempts()).toMatchObject([{ txid: TXID_2, source: 'route', sentAt: null }]);
    expect(w.unlockedWrites).toBe(0);
  });

  test.each<[string, () => Promise<unknown>, string]>([
    ['no deposit', record('PENDING_DEPOSIT'), 'nothing-yet'],
    ['no list yet', record('PENDING_DEPOSIT', null), 'nothing-yet'],
    ['another state', record('KNOWN_DEPOSIT_TX'), 'something'],
    ['a refund', record('REFUNDED'), 'something'],
    ['a list with an entry that cannot be read', record('PENDING_DEPOSIT', [{ hash: TXID }, 7]), 'something'],
    ['a list that is none', record('PENDING_DEPOSIT', 'x'), 'something'],
    ['an unknown state', record('SOON'), 'something'],
    ['no record', async () => null, 'something'],
    ['details that are a text', async () => ({ status: 'PENDING_DEPOSIT', swapDetails: 'x' }), 'something'],
    ['an error', async () => { throw new Error('x'); }, 'unread'],
  ])('%s', async (_name, status, at) => {
    const w = world();
    w.status = status;
    w.seed([{ askedAt: w.clock.now() - 2 * LIMITS.unclearWaitMs }]);
    w.session.start();
    await settled();
    const p = w.pay('unclear');
    expect(p.seen.at).toBe(at);
    expect(p.giveUp.possible).toBe(at === 'nothing-yet');
    const refused = await w.session.giveUp(ALL);
    expect(refused?.code ?? null).toBe(at === 'nothing-yet' ? null : at === 'unread' ? 'GIVE_UP_ROUTE_UNREAD' : 'GIVE_UP_ROUTE_SEEN');
  });

  test('the text of nothing-yet does not say that nothing was sent', async () => {
    expect((await unclear()).pay('unclear').seen.text).toMatch(/does not show that nothing was sent/);
  });
});

describe('a typed transaction id', () => {
  test('has the right form, and pays the deposit address as far as anybody knows', async () => {
    const w = await unclear();
    expect(await w.session.useTxid('ab')).toMatchObject({ code: 'TXID_FORM' });
    w.zcashTx = tx({ outputs: [{ address: tAddress(3), valueZat: 5n }] });
    expect(await w.session.useTxid(TXID)).toMatchObject({ code: 'TXID_OTHER' });
    w.pay('unclear');
    w.zcashTx = tx();
    expect(await w.session.useTxid(` 0x${TXID.toUpperCase()} `)).toBeNull();
    expect(w.pay('sent')).toMatchObject({ txid: TXID, source: 'typed', sentAt: null });
    expect(w.attempts()).toMatchObject([{ txid: TXID, source: 'typed', sentAt: null }]);
    expect(await w.session.useTxid(TXID)).toMatchObject({ code: 'TXID_NOT_NOW' });
    // The route is told as soon as the regular reading has seen the transaction in a block.
    await settled();
    expect(w.count('route.submit')).toBe(0);
    w.zcashTx = tx({ height: 3_800_000 });
    await w.clock.advance(2 * LIMITS.pollMs);
    expect(w.count(`route.submit ${TXID} ${deposit(1)}`)).toBe(1);
  });

  test.each<[string, (id: string) => Promise<unknown>]>([
    ['no source knows it yet', async () => null],
    ['the source fails', async () => { throw new Error('x'); }],
    ['the source answers for another transaction', async () => (await tx()(TXID_2))],
  ])('is taken when %s', async (_name, zcashTx) => {
    const w = await unclear();
    w.zcashTx = zcashTx;
    expect(await w.session.useTxid(TXID)).toBeNull();
    w.pay('sent');
  });

  test('is refused for the moment while another tab writes', async () => {
    const w = await unclear();
    w.browser.held.add(w.key);
    expect(await w.session.useTxid(TXID)).toMatchObject({ code: 'LOCK_BUSY' });
    expect(w.record()?.attempts[0]?.txid).toBeNull();
  });

  test('does not replace the id another tab stored in the meantime', async () => {
    const w = await unclear();
    w.seed([{ txid: TXID_2, source: 'wallet', sentAt: 5 }]);
    expect(await w.session.useTxid(TXID)).toMatchObject({ code: 'TXID_KNOWN' });
    expect(w.pay('sent').txid).toBe(TXID_2);
  });
});

describe('M2 giving up', () => {
  test('M2 needs all three answers, the wait, and a route that has seen nothing', async () => {
    const w = await unclear({}, 0);
    for (const k of ['walletSynced', 'noActivity', 'balanceUnchanged']) expect(await w.session.giveUp({ ...ALL, [k]: false })).toMatchObject({ code: 'GIVE_UP_ANSWERS' });
    expect(await w.session.giveUp(ALL)).toMatchObject({ code: 'GIVE_UP_WAIT' });
    await w.clock.advance(LIMITS.unclearWaitMs - 1000);
    expect(await w.session.giveUp(ALL)).toMatchObject({ code: 'GIVE_UP_WAIT' });
    expect(w.pay('unclear').giveUp).toMatchObject({ possible: false, why: { code: 'GIVE_UP_WAIT' } });
    await w.clock.advance(1000);
    expect(w.pay('unclear').giveUp).toMatchObject({ possible: true, why: null });
    const reads = w.count('bnb.aggregate3');
    expect(await w.session.giveUp(ALL)).toBeNull();
    await settled();
    // Time has passed: the full amount may have arrived.
    expect(w.count('bnb.aggregate3')).toBe(reads + 1);
    expect(w.record()?.attempts).toMatchObject([{ ended: { why: 'gave-up', at: w.clock.now() }, txid: null }]);
    expect(w.pay('idle').notice).toMatchObject({ code: 'GAVE_UP', text: expect.stringMatching(/new deposit address.*paid twice/) });
  });

  test('M2 the wait is not needed when the payer declined, the answers are', async () => {
    const w = await unclear({}, 0);
    expect(await w.session.giveUp({ ...ALL, noActivity: false, declinedMyself: true })).toMatchObject({ code: 'GIVE_UP_ANSWERS' });
    expect(await w.session.giveUp({ ...ALL, declinedMyself: true })).toBeNull();
  });

  test('M2 the route is read at that moment: a deposit seen since then stops it', async () => {
    const w = await unclear({}, LIMITS.unclearWaitMs);
    expect(w.pay('unclear').giveUp.possible).toBe(true);
    w.status = record('PROCESSING');
    expect(await w.session.giveUp(ALL)).toMatchObject({ code: 'GIVE_UP_ROUTE_SEEN' });
    w.status = record('PENDING_DEPOSIT', seenAs(TXID));
    expect(await w.session.giveUp(ALL)).toMatchObject({ code: 'GIVE_UP_ROUTE_SEEN' });
    expect(w.pay('sent').txid).toBe(TXID);
  });

  test('M2 then the request can be paid with a new deposit address', async () => {
    const w = await unclear({}, LIMITS.unclearWaitMs);
    w.realQuotes = 1;
    await w.session.giveUp(ALL);
    w.session.acceptTerms(true);
    await settled();
    await w.session.connect();
    await settled();
    await w.session.pay();
    expect(w.pay('sent').depositAddress).toBe(deposit(2));
    expect(w.record()?.attempts).toHaveLength(2);
  });
});

describe('M2 the wallet says that it did not send', () => {
  const notSynced = () => walletError('Wait for Zcash sync to finish and try again.', -32603);

  test('M2 the lock stays, and the payer may give it up after a shorter wait, also after a new page load', async () => {
    const w = world();
    w.send = async () => { throw notSynced(); };
    await w.ready();
    await w.session.pay();
    const askedAt = w.clock.now();
    expect(w.pay('unclear')).toMatchObject({
      text: expect.stringContaining('this payment did not go through (Wait for Zcash sync to finish and try again)'),
      giveUp: { possible: false, notBefore: askedAt + LIMITS.notSentWaitMs, why: { code: 'GIVE_UP_WAIT' } },
    });
    expect(w.record()?.attempts).toMatchObject([{ ended: null, txid: null, openUntil: askedAt + LIMITS.notSentWaitMs }]);
    expect(w.unlockedWrites).toBe(0);
    await w.session.pay();
    expect(w.count('wallet.send')).toBe(1);
    expect(await w.session.giveUp(ALL)).toMatchObject({ code: 'GIVE_UP_WAIT' });
    w.session.stop();
    const later = world({ browser: w.browser, clock: w.clock });
    later.session.start();
    await w.clock.advance(LIMITS.notSentWaitMs);
    expect(later.pay('unclear').giveUp).toMatchObject({ possible: true, why: null });
    expect(await later.session.giveUp(ALL)).toBeNull();
  });

  test('M2 the shorter wait that could not be stored at once is stored later, and counts from the answer', async () => {
    const w = world();
    w.send = async () => {
      w.storeSet = () => {
        throw new Error('synthetic: quota');
      };
      throw notSynced();
    };
    await w.ready();
    await w.session.pay();
    const answeredAt = w.clock.now();
    // The payment stays on the screen, and its address stays used.
    expect(w.pay('unclear').text).toContain('did not go through');
    expect(w.snap().storage?.code).toBe('STORAGE_CHANGE');
    await w.clock.advance(MINUTE);
    w.pay('unclear');
    w.storeSet = null;
    await w.clock.advance(LIMITS.otherTabMs);
    expect(w.pay('unclear').giveUp.notBefore).toBe(answeredAt + LIMITS.notSentWaitMs);
    expect(w.snap().storage).toBeNull();
    expect(w.record()?.attempts).toMatchObject([{ ended: null, openUntil: answeredAt + LIMITS.notSentWaitMs }]);
  });

  test('M2 a payment that went out all the same is found', async () => {
    const w = world();
    w.send = async () => { throw notSynced(); };
    await w.ready();
    await w.session.pay();
    w.status = record('PENDING_DEPOSIT', seenAs(TXID));
    await w.clock.advance(LIMITS.notSentWaitMs);
    expect(w.pay('sent')).toMatchObject({ txid: TXID, source: 'route' });
  });

  test('M2 the shorter wait begins with that answer, however late it comes', async () => {
    const w = world();
    const answer = later<unknown>();
    w.version = () => '2.3.0';
    w.send = () => answer.promise;
    await w.ready();
    void w.session.pay();
    await w.clock.advance(LIMITS.unclearWaitMs - MINUTE);
    answer.reject(notSynced());
    await settled();
    expect(w.pay('unclear')).toMatchObject({ text: expect.stringContaining('did not go through'), giveUp: { possible: false, notBefore: w.clock.now() + LIMITS.notSentWaitMs } });
  });

  test.each([['2.3.0', LIMITS.unclearWaitMs], ['2.3.1', LIMITS.unclearWaitOtherMs], ['2.4.0', LIMITS.unclearWaitOtherMs], [undefined, LIMITS.unclearWaitOtherMs]])('M2 the wait follows the version of the wallet: %s', async (version, wait) => {
    const w = world();
    w.version = () => version;
    w.send = async () => { throw walletError('synthetic', -32603); };
    await w.ready();
    await w.session.pay();
    expect(w.pay('unclear').giveUp).toMatchObject({ notBefore: w.clock.now() + wait, why: { code: 'GIVE_UP_WAIT' } });
  });

  test('M2 a wallet that cannot say its version is asked all the same, and the longer wait holds', async () => {
    const w = world();
    await w.ready();
    w.version = () => { throw new Error('synthetic'); };
    await w.session.pay();
    expect(w.record()?.attempts).toMatchObject([{ txid: TXID, openUntil: w.clock.now() + LIMITS.unclearWaitOtherMs }]);
  });
});

describe('M2 a transaction that no block took', () => {
  /** Sent 10 seconds ago, as Noir Wallet 2.3.0 sends: nobody has seen it. */
  const due = LIMITS.unclearWaitMs;
  const quiet = (w: World) => (w.status = record('PENDING_DEPOSIT'));

  test('M2 once its time is over the outcome is unclear again, and the payer can give it up and pay anew', async () => {
    const w = await paid(quiet);
    const again = world({ browser: w.browser, clock: w.clock });
    w.realQuotes = 1;
    await w.clock.advance(due - 3 * MINUTE);
    expect(w.pay('sent')).toMatchObject({ txid: TXID, track: { stage: 'sent' } });
    await w.clock.advance(4 * MINUTE);
    expect(w.pay('unclear')).toMatchObject({ text: expect.stringMatching(new RegExp(`${TXID}.*Speed Up`)), depositAddress: deposit(1), seen: { at: 'nothing-yet' }, giveUp: { possible: true } });
    expect(w.attempts()).toMatchObject([{ ended: null, txid: null, others: [TXID] }]);
    expect(w.unlockedWrites).toBe(0);
    // The same after a new page load.
    again.session.start();
    await settled();
    expect(again.pay('unclear').text).toBe(w.pay('unclear').text);
    again.session.stop();
    expect(await w.session.giveUp(ALL)).toBeNull();
    w.session.acceptTerms(true);
    await settled();
    await w.session.connect();
    await settled();
    await w.session.pay();
    expect(w.pay('sent').depositAddress).toBe(deposit(2));
  });

  test('M2 an id that the payer types then has the whole time to be mined, and goes the same way after it', async () => {
    const w = await paid(quiet);
    await w.clock.advance(due);
    const typedAt = w.clock.now();
    expect(await w.session.useTxid(TXID_2)).toBeNull();
    expect(w.attempts()).toMatchObject([{ txid: TXID_2, source: 'typed', others: [TXID], openUntil: typedAt + LIMITS.unclearWaitOtherMs }]);
    await w.clock.advance(LIMITS.unclearWaitOtherMs - MINUTE);
    expect(w.pay('sent')).toMatchObject({ txid: TXID_2, source: 'typed' });
    await w.clock.advance(2 * MINUTE);
    // The words name the one that was named last, and none of them is lost.
    expect(w.pay('unclear').text).toContain(TXID_2);
    expect(w.attempts()).toMatchObject([{ txid: null, others: [TXID, TXID_2] }]);
  });

  test('M2 a transaction that Zcash knows later after all is the payment again', async () => {
    const w = await paid(quiet);
    await w.clock.advance(due);
    w.pay('unclear');
    w.zcashTx = tx();
    expect(await w.session.giveUp(ALL)).toMatchObject({ code: 'GIVE_UP_ROUTE_SEEN' });
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent')).toMatchObject({ txid: TXID, track: { stage: 'seen' } });
    expect(w.attempts()).toMatchObject([{ txid: TXID, source: 'wallet', others: [], ended: null }]);
  });

  test('M7 also when it was given up: then the wallet is not asked for another one', async () => {
    const w = await paid(quiet);
    w.realQuotes = 1;
    await w.clock.advance(due);
    expect(await w.session.giveUp(ALL)).toBeNull();
    w.session.acceptTerms(true);
    await settled();
    await w.session.connect();
    await settled();
    w.zcashTx = tx();
    await w.session.pay();
    expect(w.pay('sent')).toMatchObject({ txid: TXID, depositAddress: deposit(1) });
    expect(w.count('wallet.send')).toBe(0);
  });

  test('M2 when the wallet sent it again after all, that transaction is the payment', async () => {
    const w = await paid(quiet);
    await w.clock.advance(due);
    w.pay('unclear');
    w.status = record('KNOWN_DEPOSIT_TX', seenAs(TXID_2));
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent')).toMatchObject({ txid: TXID_2, source: 'route', receiptLink: expect.stringContaining(TXID_2) });
  });

  test.each<[string, (w: World) => unknown]>([
    ['a Zcash source knows it', (w) => (w.zcashTx = tx())],
    ['the second Zcash source knows it', (w) => (w.ports.zcash as unknown[]).push({ name: 'second', getTx: tx() })],
    ['no Zcash source answers', (w) => (w.zcashTx = async () => { throw new Error('synthetic'); })],
    ['the route cannot be read', (w) => (w.status = async () => { throw new Error('synthetic'); })],
    ['the route has seen something', (w) => (w.status = record('KNOWN_DEPOSIT_TX'))],
    ['the route has seen something before, and nothing now', (w) => {
      let reads = 0;
      w.status = () => record(reads++ === 0 ? 'KNOWN_DEPOSIT_TX' : 'PENDING_DEPOSIT')();
    }],
    ['the route has a list that cannot be read', (w) => (w.status = record('PENDING_DEPOSIT', [{ hash: 'x' }]))],
  ])('M2 it stays sent while %s', async (_name, change) => {
    const w = await paid((x) => {
      quiet(x);
      change(x);
    });
    await w.clock.advance(due + 5 * MINUTE);
    expect(w.pay('sent')).toMatchObject({ txid: TXID, source: 'wallet' });
    expect(w.record()?.attempts).toMatchObject([{ txid: TXID, ended: null }]);
  });

  test('M10 another tab shows the same', async () => {
    const shared = browser();
    const a = world({ browser: shared });
    a.seed([{ txid: TXID, source: 'wallet', sentAt: a.clock.now() }]);
    const b = world({ browser: shared, clock: a.clock });
    a.session.start();
    b.session.start();
    await a.clock.advance(due + MINUTE);
    expect([a.pay('unclear').depositAddress, b.pay('unclear').depositAddress]).toEqual([deposit(1), deposit(1)]);
    expect(a.unlockedWrites + b.unlockedWrites).toBe(0);
  });
});

describe('T2 the stage of a sent payment', () => {
  const full = 25n * 10n ** 18n;
  test.each<[string, string, unknown, bigint, bigint, unknown, string]>([
    ['nothing known', 'PENDING_DEPOSIT', [], 0n, 0n, null, 'sent'],
    ['known to the route', 'KNOWN_DEPOSIT_TX', [], 0n, 0n, null, 'seen'],
    ['listed by the route', 'PENDING_DEPOSIT', seenAs(TXID), 0n, 0n, null, 'seen'],
    ['known to a Zcash source', 'PENDING_DEPOSIT', [], 0n, 0n, 3_800_000, 'seen'],
    ['converting', 'PROCESSING', [], 0n, 0n, null, 'converting'],
    ['the word of the route alone', 'SUCCESS', [], 0n, 0n, null, 'converting'],
    ['less than the amount', 'SUCCESS', [], 0n, full - 1n, null, 'converting'],
    ['BNB Chain alone', 'PROCESSING', [], full, 0n, null, 'converting'],
    ['delivered', 'SUCCESS', [], 0n, full, null, 'delivered'],
    ['settled, but more waits', 'SUCCESS', [], full, 1n, null, 'delivered'],
    ['settled', 'SUCCESS', seenAs(TXID), full, 0n, null, 'settled'],
    ['refunded, whatever BNB Chain shows', 'REFUNDED', seenAs(TXID), full, 0n, null, 'refunded'],
    ['failed', 'FAILED', seenAs(TXID), 0n, 0n, null, 'failed'],
    ['too little deposited', 'INCOMPLETE_DEPOSIT', [], 0n, 0n, null, 'short'],
  ])('T2 %s', async (_name, status, list, settledAmount, waiting, height, stage) => {
    const w = await paid((x) => {
      x.status = record(status, list);
      Object.assign(x.chain, { paid: settledAmount, pending: waiting });
      if (height !== null) x.zcashTx = tx({ height });
    });
    const track = w.pay('sent').track;
    expect(track.stage).toBe(stage);
    const end = ['settled', 'refunded', 'failed'].includes(stage);
    expect(w.record()?.final).toBe(end ? stage : null);
    expect(track.polling).toBe(!end);
    expect(track.stopped?.code ?? null).toBe(end ? 'TRACK_DONE' : null);
    const reads = w.count('route.status');
    await w.clock.advance(LIMITS.pollMs * 4);
    expect(w.count('route.status') > reads).toBe(!end);
  });

  test('T2 a finished route that never lists the Zcash transaction: the end is stored once Zcash shows this one', async () => {
    const w = await paid((x) => {
      x.status = record('SUCCESS', []);
      x.chain.paid = full;
    });
    expect([w.pay('sent').track.route.problem, w.record()?.final]).toEqual([null, null]);
    w.zcashTx = tx({ height: 3_800_000, blockTime: 1_800_000_000 });
    await w.clock.advance(LIMITS.pollMs * 4);
    expect(w.pay('sent').track).toMatchObject({ stage: 'settled', route: { problem: null }, polling: false });
    expect(w.record()?.final).toBe('settled');
  });

  test('T2 an answer that fails or cannot be read takes back nothing and claims nothing', async () => {
    const w = await paid((x) => {
      x.status = record('SUCCESS');
      x.chain.pending = full;
    });
    expect(w.pay('sent').track.stage).toBe('delivered');
    w.status = async () => { throw new Error('x'); };
    w.chain.fails = true;
    await w.session.checkNow();
    expect(w.pay('sent').track).toMatchObject({ stage: 'delivered', error: expect.stringContaining('could not be read') });
    w.status = async () => ({ status: 'SUCCESS', swapDetails: 5 });
    w.chain.fails = false;
    await w.session.checkNow();
    expect(w.pay('sent').track).toMatchObject({ stage: 'delivered', error: null, route: { state: 'SUCCESS', problem: expect.stringContaining('swapDetails') } });
  });
});

describe('the facts of a sent payment', () => {
  const quoted = (w: World, refundTo: unknown) => async (a: string): Promise<unknown> => recordOf(w, a, { status: 'PROCESSING' }, { refundTo });
  test('the ZEC that reached the deposit address, and the time of its block', async () => {
    const w = await paid((x) => {
      const outputs = [{ address: deposit(1), valueZat: 5_000_000n }, { address: MINE, valueZat: 7n }, { address: null, valueZat: 9n }, { address: deposit(1), valueZat: 11n }];
      x.zcashTx = tx({ height: 3_800_000, blockTime: 1_800_000_000, outputs });
    });
    expect(w.pay('sent').track.zcash).toMatchObject({ zat: 5_000_011n, time: 1_800_000_000_000 });
  });
  test('a source that does not know the transaction names no amount and no time', async () => {
    expect((await paid()).pay('sent').track.zcash).toEqual({ at: 'unseen', height: null, transparentInputs: null, source: 'fake zcash', zat: null, time: null });
  });
  test('the refund address comes from the record of the route, and only when it is one', async () => {
    const w = await paid((x) => (x.status = quoted(x, MINE)));
    expect(w.pay('sent').track.route.refundTo).toBe(MINE);
    for (const other of [SHIELDED, 'tmXyz', 7, null, undefined, { a: MINE }]) expect((await paid((x) => (x.status = quoted(x, other)))).pay('sent').track.route.refundTo).toBeNull();
    expect((await paid()).pay('sent').track.route.refundTo).toBeNull();
  });

  test('a stage that begins while the page looks gets its time, and keeps it', async () => {
    const w = await paid();
    expect(w.pay('sent').track).toMatchObject({ stage: 'sent', since: {} });
    w.status = record('KNOWN_DEPOSIT_TX');
    await w.clock.advance(LIMITS.pollMs);
    const seen = w.clock.now();
    expect(w.pay('sent').track).toMatchObject({ stage: 'seen', since: { seen } });
    w.status = record('PROCESSING');
    await w.clock.advance(3 * LIMITS.pollMs);
    const converting = seen + LIMITS.pollMs;
    expect(w.pay('sent').track.since).toEqual({ seen, converting });
    w.status = record('SUCCESS');
    w.chain.pending = w.terms.amount;
    await w.clock.advance(LIMITS.pollMs);
    const delivered = w.clock.now();
    await w.clock.advance(LIMITS.pollMs);
    // From here on the page looks at a quarter of the pace.
    w.chain.pending = 0n;
    w.chain.paid = w.terms.amount;
    await w.clock.advance(4 * LIMITS.pollMs);
    expect(w.pay('sent').track.stage).toBe('settled');
    expect(w.pay('sent').track.since).toEqual({ seen, converting, delivered, settled: delivered + 5 * LIMITS.pollMs });
  });
  test('a stage that had begun before the page load has no time', async () => {
    const w = await paid((x) => (x.status = record('PROCESSING')));
    expect([w.pay('sent').track.stage, w.pay('sent').track.since]).toEqual(['converting', {}]);
  });
  test('a stage that began while nobody looked has no time', async () => {
    const w = await paid();
    w.session.stop();
    w.status = record('PROCESSING');
    await w.clock.advance(20 * MINUTE);
    w.session.start();
    await settled();
    expect([w.pay('sent').track.stage, w.pay('sent').track.since]).toEqual(['converting', {}]);
    w.status = record('REFUNDED');
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent').track.since).toEqual({ refunded: w.clock.now() });
  });
  test('the time of another transaction id does not stay with a new one', async () => {
    const { w, answer } = await atWallet();
    await w.clock.advance(LIMITS.walletOverdueMs);
    expect(await w.session.useTxid(TXID)).toBeNull();
    await w.clock.advance(LIMITS.pollMs);
    w.zcashTx = async (id) => (id === TXID ? tx()(id) : null);
    await w.clock.advance(2 * LIMITS.pollMs);
    expect(w.pay('sent')).toMatchObject({ txid: TXID, track: { stage: 'seen', since: { seen: expect.any(Number) } } });
    answer.resolve(TXID_2);
    await settled();
    expect(w.pay('sent').txid).toBe(TXID_2);
    expect([w.pay('sent').track.stage, w.pay('sent').track.since]).toEqual(['sent', {}]);
  });
});

describe('following a sent payment', () => {
  test('counts further deposits, and asks the Zcash source every second round until it has a height', async () => {
    const w = await paid((x) => {
      x.status = record('PENDING_DEPOSIT', [{ hash: TXID }, { hash: TXID_2 }]);
      x.zcashTx = tx();
    });
    expect(w.pay('sent').track).toMatchObject({ otherDeposits: 1, zcash: { at: 'waiting', height: null, transparentInputs: 0, source: 'fake zcash' } });
    expect(w.count('zcash.tx')).toBe(1);
    await w.clock.advance(LIMITS.pollMs);
    expect(w.count('zcash.tx')).toBe(1);
    w.zcashTx = tx({ height: 3_800_000 });
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent').track.zcash).toMatchObject({ at: 'mined', height: 3_800_000 });
    await w.clock.advance(4 * LIMITS.pollMs);
    expect(w.count('zcash.tx')).toBe(2);
  });

  test('goes on at a quarter of the pace once it is delivered, and stops after the limit', async () => {
    const w = await paid((x) => {
      x.status = record('SUCCESS');
      x.chain.pending = x.terms.amount;
    });
    await w.clock.advance(LIMITS.pollMs);
    const reads = w.count('route.status');
    await w.clock.advance(4 * LIMITS.pollMs);
    expect(w.count('route.status')).toBe(reads + 1);
    await w.clock.advance(LIMITS.trackLimitMs);
    expect(w.pay('sent').track).toMatchObject({ polling: false, stopped: { code: 'TRACK_LIMIT' } });
    await w.session.checkNow();
    expect(w.pay('sent').track).toMatchObject({ polling: true, stopped: null });
  });

  test('a question that is never answered does not end the reading', async () => {
    const w = await paid((x) => (x.status = () => later<unknown>().promise));
    w.status = record('PROCESSING');
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent').track.stage).toBe('converting');
  });

  test('an end that is stored needs no reading after a page load', async () => {
    const w = world();
    w.seed([{ txid: TXID, source: 'wallet', sentAt: 5 }], 'refunded');
    w.session.start();
    await w.clock.advance(MINUTE);
    expect(w.pay('sent').track).toMatchObject({ stage: 'refunded', polling: false, stopped: { code: 'TRACK_DONE' } });
    expect(w.count('route.status')).toBe(0);
    expect(w.calls.some((c) => c.startsWith('wallet.'))).toBe(false);
  });

  test('the end is stored when the tab lock is free again', async () => {
    const w = world();
    w.seed([{ txid: TXID, source: 'wallet', sentAt: 5 }]);
    w.status = record('REFUNDED', seenAs(TXID));
    w.browser.held.add(w.key);
    w.session.start();
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent').track).toMatchObject({ stage: 'refunded', polling: true });
    expect(w.record()?.final).toBeNull();
    w.browser.held.delete(w.key);
    await w.clock.advance(LIMITS.pollMs);
    expect(w.record()?.final).toBe('refunded');
  });

  test('the end is stored when the store works again, and the note about the storage goes away', async () => {
    const w = await paid();
    w.status = record('REFUNDED', seenAs(TXID));
    w.storeSet = () => {
      throw new Error('synthetic: quota');
    };
    await w.clock.advance(2 * LIMITS.pollMs);
    expect(w.pay('sent').track).toMatchObject({ stage: 'refunded', polling: true });
    expect([w.record()?.final, w.snap().storage?.code]).toEqual([null, 'STORAGE_CHANGE']);
    w.storeSet = null;
    await w.clock.advance(LIMITS.pollMs);
    expect([w.record()?.final, w.snap().storage]).toEqual(['refunded', null]);
    expect(w.pay('sent').track).toMatchObject({ polling: false, stopped: { code: 'TRACK_DONE' } });
  });

  test('an end that another tab has stored already ends the reading here as well', async () => {
    const w = await paid();
    const stored = w.record();
    // Without an event of the store.
    w.browser.data.set(w.key, JSON.stringify({ ...stored, final: 'refunded' }));
    w.status = record('REFUNDED', seenAs(TXID));
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent').track).toMatchObject({ stage: 'refunded', polling: false, stopped: { code: 'TRACK_DONE' } });
  });
});

describe('forget', () => {
  test('does nothing while the payment is not finished', async () => {
    for (const status of ['PENDING_DEPOSIT', 'PROCESSING', 'INCOMPLETE_DEPOSIT']) {
      const w = await paid((x) => (x.status = record(status)));
      expect(await w.session.forget()).toBe(false);
      await settled();
      w.pay('sent');
      expect(w.record()).not.toBeNull();
    }
    expect(await (await unclear()).session.forget()).toBe(false);
  });

  test('M7 keeps what was given up, removes the rest, and BNB Chain is read before the next payment', async () => {
    const w = world();
    w.seed([
      { depositAddress: tAddress(30), ended: { at: 5, why: 'gave-up' } },
      { depositAddress: tAddress(31), ended: { at: 6, why: 'declined' } },
      { txid: TXID, source: 'wallet', sentAt: 7 },
    ], 'refunded');
    w.status = record('REFUNDED', seenAs(TXID));
    w.session.start();
    await settled();
    const reads = w.count('bnb.aggregate3');
    const seen: string[] = [];
    w.session.subscribe(() => seen.push(`${w.snap().pay.at} ${w.codes()[0]}`));
    expect(await w.session.forget()).toBe(true);
    expect(w.pay('idle').notice).toBeNull();
    expect(seen).toContain('idle CHAIN_CHECKING');
    await settled();
    expect(w.record()).toMatchObject({ final: null, attempts: [{ depositAddress: tAddress(30), ended: { why: 'gave-up' } }] });
    expect(w.record()?.attempts).toHaveLength(1);
    expect(w.count('bnb.aggregate3')).toBe(reads + 1);
    expect(w.snap().chain.at).toBe('ok');
  });

  test('works for a delivered payment, which is then not paid again', async () => {
    const w = await paid((x) => {
      x.status = record('SUCCESS');
      x.chain.pending = x.terms.amount;
    });
    expect(await w.session.forget()).toBe(true);
    expect(w.record()).toBeNull();
    expect(w.codes()[0]).toBe('ALREADY_PAID');
  });

  test('a refund that this browser has stored can be removed when the route no longer has the record, and not when it does not answer', async () => {
    const answers: Array<[Error, boolean]> = [
      [new RouteError('HTTP', 'not found', 404), true],
      [new RouteError('HTTP', 'bad gateway', 502), false],
      [new RouteError('NETWORK', 'offline'), false],
      [new RouteError('BAD_RESPONSE', 'something else'), false],
    ];
    for (const [answer, isRemoved] of answers) {
      const w = await paid((x) => (x.status = record('REFUNDED', seenAs(TXID))));
      expect(w.record()?.final).toBe('refunded');
      w.status = async () => Promise.reject(answer);
      expect([answer.message, await w.session.forget()]).toEqual([answer.message, isRemoved]);
      w.pay(isRemoved ? 'idle' : 'sent');
    }
  });

  test('a payment that could not be removed stays on the screen', async () => {
    const w = await paid((x) => (x.status = record('REFUNDED')));
    const seen = new Set<string>();
    w.session.subscribe(() => seen.add(w.snap().pay.at));
    w.browser.held.add(w.key);
    expect(await w.session.forget()).toBe(false);
    w.browser.held.delete(w.key);
    w.storeGet = () => {
      throw new Error('denied');
    };
    expect(await w.session.forget()).toBe(false);
    expect(w.snap().storage?.code).toBe('STORAGE_CHANGE');
    expect(w.pay('sent').txid).toBe(TXID);
    expect([...seen].filter((at) => at !== 'sent')).toEqual([]);
  });

  test('what another tab paid after it had removed the payment is shown, not removed', async () => {
    const w = await paid((x) => (x.status = record('REFUNDED')));
    // Written without an event, as when the event is still on its way.
    w.seed([{ depositAddress: deposit(2), txid: TXID_2, source: 'wallet', sentAt: 9 }]);
    await w.session.forget();
    expect(w.pay('sent')).toMatchObject({ txid: TXID_2, depositAddress: deposit(2) });
    expect(w.record()?.attempts).toMatchObject([{ txid: TXID_2 }]);
  });
});

describe('a payment that was removed after its end, and a tab that could not store what it knew of it', () => {
  test.each([
    ['has heard of the end', 'REFUNDED'],
    ['has not heard of the end', 'KNOWN_DEPOSIT_TX'],
  ])('it does not come back when that tab %s', async (_name, heard) => {
    const shared = browser();
    const a = await unclear({ browser: shared });
    const b = world({ browser: shared, clock: a.clock });
    b.session.start();
    await settled();
    b.pay('unclear');
    b.storeGet = () => {
      throw new Error('denied');
    };
    b.status = record(heard, seenAs(TXID));
    b.session.checkNow();
    await settled();
    expect(b.pay('sent').txid).toBe(TXID);
    expect(b.snap().storage?.code).toBe('STORAGE_COPY');
    a.status = record('REFUNDED', seenAs(TXID));
    a.session.checkNow();
    await settled();
    expect(a.pay('sent').track.stage).toBe('refunded');
    expect(await a.session.forget()).toBe(true);
    expect(a.record()).toBeNull();
    let writes = 0;
    b.storeSet = () => void writes++;
    b.storeGet = null;
    b.status = record('REFUNDED', seenAs(TXID));
    await a.clock.advance(5 * MINUTE);
    expect(writes).toBe(0);
    expect(a.record()).toBeNull();
    expect(b.snap()).toMatchObject({ storage: null });
    a.pay('idle');
  });
});

describe('M10 a second tab follows the record', () => {
  test('M10 from the decline of the first tab to idle, and from its end to the same end', async () => {
    const shared = browser();
    const a = world({ browser: shared });
    const b = world({ browser: shared, clock: a.clock });
    const answer = later<unknown>();
    a.send = () => answer.promise;
    await a.ready();
    await b.ready();
    void a.session.pay();
    await settled();
    b.pay('other-tab');
    answer.reject(DECLINE());
    await settled();
    await a.clock.advance(2000);
    expect(b.notice()).toBeNull();
    a.send = async () => TXID;
    await a.session.pay();
    await settled();
    b.pay('sent');
    a.status = b.status = record('REFUNDED');
    await a.clock.advance(LIMITS.pollMs);
    expect(b.pay('sent').track.stage).toBe('refunded');
    await a.session.forget();
    await settled();
    expect(a.notice()).toBeNull();
    expect(b.notice()).toBeNull();
  });

  test('M10 a payment that another tab gave up is over here as well', async () => {
    const shared = browser();
    const a = await unclear({ browser: shared }, LIMITS.unclearWaitMs);
    const b = world({ browser: shared, clock: a.clock });
    b.session.start();
    await settled();
    b.pay('unclear');
    expect(await a.session.giveUp(ALL)).toBeNull();
    await settled();
    b.pay('idle');
  });
});
