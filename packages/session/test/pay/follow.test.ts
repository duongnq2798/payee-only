// After the wallet was asked: late answers, the unclear outcome, and following a payment to its end (sections 5.4 to 5.6).
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../../src/config.js';
import { settled } from '../clock.js';
import { DECLINE, MINE, MINUTE, SHIELDED, TXID, TXID_2, browser, deposit, later, tAddress, walletError, world, type World } from './world.js';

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
    expect(w.pay('unclear')).toMatchObject({ zec: '0.05', depositAddress: deposit(1), route: { at: 'nothing-yet' }, giveUp: { possible: false, why: { code: 'GIVE_UP_WAIT' } } });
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
    expect(w.record()?.attempts).toMatchObject([{ txid: TXID, source: 'wallet' }]);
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

  test('a late answer never replaces a transaction id that is there', async () => {
    const { w, answer } = await atWallet();
    await w.clock.advance(LIMITS.walletOverdueMs);
    expect(await w.session.useTxid(TXID_2)).toBeNull();
    answer.resolve(TXID);
    await settled();
    expect(w.pay('sent')).toMatchObject({ txid: TXID_2, source: 'typed' });
    expect(w.record()?.attempts).toMatchObject([{ txid: TXID_2, source: 'typed' }]);
  });

  test('nor one that another tab wrote while the wallet was open, not even with a decline', async () => {
    for (const end of ['id', 'decline']) {
      const { w, answer, paying } = await atWallet();
      w.seed([{ askedAt: w.clock.now(), txid: TXID_2, source: 'typed' }]);
      if (end === 'id') answer.resolve(TXID);
      else answer.reject(DECLINE());
      await paying;
      expect(w.pay('sent').txid).toBe(TXID_2);
      expect(w.record()?.attempts).toMatchObject([{ txid: TXID_2, ended: null }]);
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
    expect(w.record()?.attempts).toMatchObject([{ txid: TXID_2, source: 'route', sentAt: null }]);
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
    expect(p.route.at).toBe(at);
    expect(p.giveUp.possible).toBe(at === 'nothing-yet');
    const refused = await w.session.giveUp(ALL);
    expect(refused?.code ?? null).toBe(at === 'nothing-yet' ? null : at === 'unread' ? 'GIVE_UP_ROUTE_UNREAD' : 'GIVE_UP_ROUTE_SEEN');
  });

  test('the text of nothing-yet does not say that nothing was sent', async () => {
    expect((await unclear()).pay('unclear').route.text).toMatch(/does not show that nothing was sent/);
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
    expect(w.record()?.attempts).toMatchObject([{ txid: TXID, source: 'typed', sentAt: null }]);
    expect(w.count(`route.submit ${TXID} ${deposit(1)}`)).toBe(1);
    expect(await w.session.useTxid(TXID)).toMatchObject({ code: 'TXID_NOT_NOW' });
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
    ['settled', 'SUCCESS', [], full, 0n, null, 'settled'],
    ['refunded, whatever BNB Chain shows', 'REFUNDED', [], full, 0n, null, 'refunded'],
    ['failed', 'FAILED', [], 0n, 0n, null, 'failed'],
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
    w.status = record('REFUNDED');
    w.browser.held.add(w.key);
    w.session.start();
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent').track).toMatchObject({ stage: 'refunded', polling: true });
    expect(w.record()?.final).toBeNull();
    w.browser.held.delete(w.key);
    await w.clock.advance(LIMITS.pollMs);
    expect(w.record()?.final).toBe('refunded');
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
