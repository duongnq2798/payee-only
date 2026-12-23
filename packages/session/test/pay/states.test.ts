// The payer's session when screens come and go, storage fails for a while, and answers arrive late or contradict each other.
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../../src/config.js';
import { ROUTE_SAYS } from '../../src/texts.js';
import type { PaySnapshot } from '../../src/types.js';
import { settled } from '../clock.js';
import { DECLINE, MINE, MINUTE, OTHER, TXID, TXID_2, browser, deposit, later, walletError, world, type World } from './world.js';

const ANSWERS = { walletSynced: true, noActivity: true, balanceUnchanged: true };
const walletCalls = (w: World): string[] => w.calls.filter((c) => c.startsWith('wallet.'));
const status = (state: string, hash?: string) => async (): Promise<unknown> => ({ status: state, swapDetails: hash ? { originChainTxHashes: [{ hash }] } : {} });
const paying = (txid: string, address: string) => ({ txid, version: 6, height: 5, blockTime: 5, transparentInputs: 0, outputs: [{ address, valueZat: 5_000_000n }] });
const event = (w: World): void => [...w.browser.tabs].forEach((l) => l(null));

describe('a screen that is mounted, unmounted and mounted again', () => {
  test('M12 the wallet is not asked while another tab is at it (React StrictMode: start, stop, start)', async () => {
    const shared = browser();
    const a = world({ browser: shared });
    const b = world({ browser: shared, clock: a.clock });
    await a.ready();
    b.account = MINE;
    b.session.start();
    await settled();
    expect(b.snap().wallet.at).toBe('connected');
    b.session.stop();

    a.send = () => later<unknown>().promise;
    void a.session.pay();
    await settled();
    a.pay('wallet');
    const before = walletCalls(b).length;
    // navigator.locks.query() answers each question in a task of its own.
    b.ports.tabs.isHeld = async (name) => {
      await new Promise<void>((r) => void setImmediate(r));
      return shared.held.has(name);
    };
    b.session.start();
    b.session.stop();
    b.session.start();
    await settled();
    b.pay('other-tab');
    expect(walletCalls(b).slice(before)).toEqual([]);
  });

  test('M12 the same with one start after a stop that came before the record was read', async () => {
    const w = world();
    w.seed([{}]);
    const answers = [later<boolean>(), later<boolean>()];
    let n = 0;
    w.ports.tabs.isHeld = () => (answers[n++] as (typeof answers)[number]).promise;
    w.session.start();
    w.session.stop();
    answers[0]?.resolve(true);
    await settled();
    w.session.start();
    await settled();
    // The record is not known to this run yet.
    const asked = walletCalls(w);
    answers[1]?.resolve(true);
    await settled();
    w.pay('other-tab');
    expect(asked).toEqual([]);
  });

  test('stop and start in every view keep the view and leave one timer', async () => {
    const again = async (w: World): Promise<void> => {
      w.session.stop();
      await settled();
      w.session.start();
      await settled();
    };
    const w = world();
    w.price.real = 5_300_000n;
    await w.ready();
    await w.session.pay();
    w.pay('ask-price');
    await again(w);
    w.pay('ask-price');
    w.maximum = async () => null;
    await w.session.pay({ acceptZat: 5_300_000n });
    await again(w);
    w.pay('ask-maximum');
    w.send = async () => { throw new Error('synthetic'); };
    await w.session.pay({ acceptUnreadMaximum: true });
    await again(w);
    w.pay('unclear');
    w.status = status('PROCESSING', TXID);
    await w.session.checkNow();
    await again(w);
    expect(w.pay('sent').track).toMatchObject({ stage: 'converting', polling: true });
    w.status = status('REFUNDED', TXID);
    await w.session.checkNow();
    await settled();
    await again(w);
    expect(w.pay('sent').track).toMatchObject({ stage: 'refunded', polling: false });
    w.session.stop();
    expect(w.clock.timers()).toBe(0);
  });
});

describe('after forget()', () => {
  async function refundedByRoute(w: World): Promise<ReturnType<typeof later<unknown>>> {
    const answer = later<unknown>();
    w.send = () => answer.promise;
    await w.ready();
    void w.session.pay();
    await w.clock.advance(LIMITS.walletOverdueMs + 1000);
    w.status = status('REFUNDED', TXID);
    await w.session.checkNow();
    await settled();
    expect(w.pay('sent').track.stage).toBe('refunded');
    expect(await w.session.forget()).toBe(true);
    await settled();
    expect(w.record()).toBeNull();
    return answer;
  }

  test('a late error of the wallet does not lock the request again', async () => {
    const w = world();
    const answer = await refundedByRoute(w);
    answer.reject(walletError('Noir Wallet request timed out.', 4900));
    await settled();
    w.pay('idle');
    expect(w.record()).toBeNull();
  });

  test('a late transaction id of the forgotten payment does not come back as the payment', async () => {
    const w = world();
    const answer = await refundedByRoute(w);
    answer.resolve(TXID);
    await settled();
    expect(w.snap().pay.at).toBe('idle');
    expect(w.record()).toBeNull();
  });

  test('the amount on the screen is renewed: forget is an act of the payer', async () => {
    const w = world();
    await w.ready();
    await w.session.pay();
    await w.clock.advance(15 * MINUTE);
    w.status = status('REFUNDED', TXID);
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent').track.stage).toBe('refunded');
    expect(await w.session.forget()).toBe(true);
    await w.clock.advance(5000);
    const { quote } = w.snap();
    expect(quote.at).toBe('shown');
    if (quote.at === 'shown') expect(w.clock.now() - quote.askedAt).toBeLessThan(LIMITS.quoteRefreshMs);
  });

  test('a removal that works at the second try takes back the note of the first', async () => {
    const w = world();
    await w.ready();
    w.status = status('REFUNDED', TXID);
    await w.session.pay();
    await settled();
    const remove = w.ports.store.remove;
    w.ports.store.remove = () => { throw new Error('synthetic: denied'); };
    expect(await w.session.forget()).toBe(false);
    expect(w.snap().storage?.code).toBe('STORAGE_CHANGE');
    w.ports.store.remove = remove;
    expect(await w.session.forget()).toBe(true);
    await w.clock.advance(2000);
    w.pay('idle');
    expect(w.snap().storage).toBeNull();
  });
});

describe('storage that fails for a while', () => {
  test('M2 a decline that could not be stored is stored later and never shown as "may have been sent"', async () => {
    const w = world();
    await w.ready();
    w.send = async () => {
      // The store is full from now on: the attempt is there, its end does not fit.
      w.storeSet = () => { throw new Error('synthetic: quota'); };
      throw DECLINE();
    };
    await w.session.pay();
    const { pay, storage } = w.snap();
    expect(storage?.code).toBe('STORAGE_CHANGE');
    // The wallet named its answer: "its answer is not known here, the payment may have been sent" is not true.
    expect(pay.at === 'unclear' ? pay.text : null).toBeNull();
    w.storeSet = null;
    w.session.retry();
    await settled();
    expect(w.snap().pay.at).toBe('idle');
  });
  test('M2 until then nothing can be paid, and it is stored without an act of the payer', async () => {
    const w = world();
    await w.ready();
    w.send = async () => {
      w.storeSet = () => { throw new Error('synthetic: quota'); };
      throw DECLINE();
    };
    await w.session.pay();
    expect([w.notice(), w.codes()[0]]).toEqual(['DECLINED', 'STORAGE']);
    await w.clock.advance(MINUTE);
    expect([w.notice(), w.codes()[0]]).toEqual(['DECLINED', 'STORAGE']);
    w.storeSet = null;
    await w.clock.advance(2 * LIMITS.otherTabMs);
    expect(w.record()?.attempts).toMatchObject([{ ended: { why: 'declined' } }]);
    expect([w.notice(), w.codes()]).toEqual(['DECLINED', []]);
    w.send = async () => TXID;
    await w.session.pay();
    w.pay('sent');
  });
});

describe('the wallet and the route contradict each other', () => {
  test('M2 a late decline does not end a payment the route has a deposit for, and the text names both', async () => {
    for (const [answer, words] of [[{ status: 'KNOWN_DEPOSIT_TX', swapDetails: {} }, 'something was seen for it'], ['synthetic', 'cannot read']] as const) {
      const w = world();
      const wallet = later<unknown>();
      w.send = () => wallet.promise;
      await w.ready();
      void w.session.pay();
      w.status = async () => answer;
      await w.clock.advance(LIMITS.walletOverdueMs + LIMITS.pollMs);
      wallet.reject(DECLINE());
      await settled();
      const p = w.pay('unclear');
      expect(p.text).toContain('declined');
      expect(p.text).toContain(words);
      expect(p.giveUp).toMatchObject({ possible: false, why: { code: 'GIVE_UP_ROUTE_SEEN' } });
      expect(w.snap().walletBusy).toBe(false);
      expect(w.record()?.attempts).toMatchObject([{ ended: null }]);
    }
  });
});

describe('hints and ids', () => {
  test('enough follows a balance that changed while the amount stayed the same', async () => {
    const w = world();
    w.balance = async () => ({ available: '0.01' });
    await w.ready();
    expect(w.snap().wallet).toMatchObject({ enough: 'no' });
    w.balance = async () => ({ available: '3' });
    w.visibleListeners.forEach((l) => l());
    await w.clock.advance(5 * MINUTE);
    w.session.retry();
    await settled();
    expect(w.count('route.quote dry')).toBeGreaterThan(3);
    expect(w.snap().wallet).toMatchObject({ enough: 'yes' });
  });

  test('a typed id that the route contradicts later is not passed over in silence', async () => {
    const w = world();
    w.send = async () => { throw new Error('synthetic'); };
    await w.ready();
    await w.session.pay();
    expect(await w.session.useTxid(TXID_2)).toBeNull();
    w.status = status('SUCCESS', TXID);
    w.chain.pending = w.terms.amount;
    await w.session.checkNow();
    const p = w.pay('sent');
    expect(p.track.stage).toBe('delivered');
    const said = p.txid === TXID || p.track.error !== null || p.track.route.problem !== null || p.track.otherDeposits > 0;
    expect(said).toBe(true);
  });
});

describe('an id the route does not list', () => {
  test('a typed one is replaced in the record by the one the route lists, and what was read stays', async () => {
    const w = world();
    w.send = async () => { throw new Error('synthetic'); };
    await w.ready();
    await w.session.pay();
    await w.session.useTxid(TXID_2);
    w.status = status('PROCESSING', TXID);
    await w.session.checkNow();
    expect(w.pay('sent')).toMatchObject({ txid: TXID, source: 'route', receiptLink: expect.stringContaining(TXID), track: { stage: 'converting', route: { problem: null } } });
    expect(w.attempts()).toMatchObject([{ txid: TXID, source: 'route', others: [TXID_2] }]);
    expect(w.unlockedWrites).toBe(0);
  });
  test.each<[string, World['zcashTx']]>([
    ['Zcash knows it', async (txid) => paying(txid, deposit(1))],
    ['nobody can say whether Zcash knows it', async () => { throw new Error('synthetic'); }],
    ['Zcash does not know the listed one either', async () => null],
    ['the listed one pays another address', async (txid) => (txid === TXID ? null : paying(txid, deposit(2)))],
  ])('the one the wallet named stays while %s, and the difference is said', async (_name, zcashTx) => {
    const w = world();
    await w.ready();
    await w.session.pay();
    w.zcashTx = zcashTx;
    w.status = status('PROCESSING', TXID_2);
    await w.session.checkNow();
    expect(w.pay('sent')).toMatchObject({ txid: TXID, source: 'wallet', track: { route: { problem: ROUTE_SAYS.otherId() } } });
    w.status = status('PROCESSING', TXID);
    await w.session.checkNow();
    expect(w.pay('sent').track.route.problem).toBeNull();
  });
  test('a transaction that Zcash knows is asked for once, however long the route lists another one', async () => {
    const w = world();
    await w.ready();
    await w.session.pay();
    w.zcashTx = async (txid) => paying(txid, deposit(1));
    w.status = status('PROCESSING', TXID_2);
    await w.session.checkNow();
    const asked = w.count('zcash.tx');
    await w.clock.advance(20 * LIMITS.pollMs);
    expect(w.count('zcash.tx')).toBe(asked);
  });
  test('the wallet let its payment expire and sent it again (Speed Up): the receipt names the transaction that the route lists', async () => {
    const w = world();
    await w.ready();
    await w.session.pay();
    expect(w.pay('sent')).toMatchObject({ txid: TXID, source: 'wallet' });
    w.zcashTx = async (txid) => (txid === TXID ? null : paying(txid, deposit(1)));
    w.status = status('KNOWN_DEPOSIT_TX', TXID_2);
    // Zcash is asked about both transactions in every second round.
    await w.clock.advance(2 * LIMITS.pollMs);
    const p = w.pay('sent');
    expect(p).toMatchObject({ txid: TXID_2, source: 'route', receiptLink: expect.stringContaining(TXID_2), track: { stage: 'seen', route: { problem: null } } });
    expect(p.receiptLink).not.toContain(TXID);
    // The id that the wallet named is not lost.
    expect(w.attempts()).toMatchObject([{ txid: TXID_2, source: 'route', depositAddress: deposit(1), ended: null, others: [TXID] }]);
    expect([w.unlockedWrites, w.count('wallet.send')]).toEqual([0, 1]);
  });
  test('the same when this page is opened only after the payment came to its end', async () => {
    const w = world();
    w.seed([{ txid: TXID, source: 'wallet', sentAt: w.clock.now() - 1000 }]);
    w.zcashTx = async (txid) => (txid === TXID ? null : paying(txid, deposit(1)));
    w.status = status('SUCCESS', TXID_2);
    w.chain.paid = w.terms.amount;
    w.session.start();
    await settled();
    expect(w.pay('sent')).toMatchObject({ txid: TXID_2, receiptLink: expect.stringContaining(TXID_2), track: { stage: 'settled', stopped: { code: 'TRACK_DONE' }, route: { problem: null } } });
    expect(w.record()?.final).toBe('settled');
    expect(w.attempts()).toMatchObject([{ txid: TXID_2, source: 'route', others: [TXID] }]);
  });
});

describe('a payment that needs no wallet', () => {
  test('a reload in unclear does not say for ever that the wallet is being looked for', async () => {
    const w = world();
    w.seed([{}]);
    w.session.start();
    await w.clock.advance(10 * MINUTE);
    w.pay('unclear');
    expect(walletCalls(w)).toEqual([]);
    expect(w.codes()).not.toContain('WALLET_LOOKING');
  });
});

describe('what holds', () => {
  test('an older answer never overwrites a newer one: chain, health, route and invoice', async () => {
    const w = world();
    await w.ready();
    const read = w.ports.bnb.readContract as (a: never) => Promise<unknown>;
    const gate = later<void>();
    let first = true;
    (w.ports.bnb as unknown as Record<string, unknown>).readContract = async (a: never) => {
      const answer = await read(a);
      if (first) { first = false; await gate.promise; }
      return answer;
    };
    w.session.retry();
    await settled();
    w.chain.pending = w.terms.amount;
    w.session.retry();
    await settled();
    expect(w.codes()).toContain('ALREADY_PAID');
    gate.resolve();
    await settled();
    expect(w.codes()).toContain('ALREADY_PAID');
  });

  test('an account that changes while the maximum is asked ends the press, and the next one uses the new address', async () => {
    const w = world();
    const max = later<unknown>();
    w.maximum = () => max.promise;
    await w.ready();
    const paying = w.session.pay();
    await settled();
    w.account = OTHER;
    w.walletListeners.forEach((l) => l());
    await settled();
    max.resolve({ maxAmount: '1' });
    await paying;
    await settled();
    expect(w.count('wallet.send')).toBe(0);
    expect(w.snap().refund.address).toBe(OTHER);
    expect(w.snap().quote.at).toBe('shown');
    await w.session.pay();
    expect(w.pay('sent').depositAddress).toBe(deposit(2));
    expect(w.calls.filter((c) => c.startsWith('route.quote real')).at(-1)).toContain(OTHER);
  });

  test('a page hidden for an hour comes back to a new amount and a wallet that was asked again', async () => {
    const w = world();
    await w.ready();
    w.visible = false;
    await w.clock.advance(60 * MINUTE);
    const [quotes, accounts] = [w.count('route.quote'), w.count('wallet.account')];
    w.visible = true;
    w.visibleListeners.forEach((l) => l());
    await settled();
    expect(w.count('route.quote')).toBe(quotes + 1);
    expect(w.count('wallet.account')).toBe(accounts + 1);
    expect(w.codes()).toEqual([]);
  });

  test('two tabs agree after give-up, a late id and forget', async () => {
    const shared = browser();
    const a = world({ browser: shared });
    const b = world({ browser: shared, clock: a.clock });
    const answer = later<unknown>();
    a.send = () => answer.promise;
    await a.ready();
    b.session.start();
    await settled();
    void a.session.pay();
    await a.clock.advance(2500);
    b.pay('other-tab');
    await a.clock.advance(LIMITS.walletOverdueMs + 3000);
    expect([a.snap().pay.at, b.snap().pay.at]).toEqual(['unclear', 'unclear']);
    expect(await b.session.giveUp({ ...ANSWERS, declinedMyself: true })).toBeNull();
    await settled();
    expect([a.snap().pay.at, b.snap().pay.at]).toEqual(['idle', 'idle']);
    answer.resolve(TXID);
    await a.clock.advance(3000);
    expect([a.pay('sent').txid, b.pay('sent').txid]).toEqual([TXID, TXID]);
    a.status = b.status = status('REFUNDED', TXID);
    await a.clock.advance(2 * LIMITS.pollMs);
    expect(await b.session.forget()).toBe(true);
    await a.clock.advance(1000);
    expect([a.snap().pay.at, b.snap().pay.at]).toEqual(['idle', 'idle']);
  });

  test('getSnapshot and subscribe work without their object, a snapshot is replaced only with a notification', async () => {
    const w = world();
    const { getSnapshot, subscribe } = w.session;
    let last: PaySnapshot = getSnapshot();
    let same = 0;
    const leave = subscribe(() => {
      if (getSnapshot() === last) same++;
      last = getSnapshot();
    });
    await w.ready();
    await w.session.pay();
    await w.clock.advance(5 * MINUTE);
    expect(getSnapshot()).toBe(last);
    expect(same).toBe(0);
    leave();
  });

  test('the browser data is cleared after the payment came to its end: the view follows the record', async () => {
    const w = world();
    await w.ready();
    w.status = status('REFUNDED', TXID);
    await w.session.pay();
    await settled();
    expect(w.pay('sent').track.stage).toBe('refunded');
    w.browser.data.clear();
    event(w);
    await settled();
    w.pay('idle');
    expect(w.codes()).toContain('TERMS');
  });
});
