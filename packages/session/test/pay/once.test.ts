// Nobody pays a request twice by accident: late ids, cleared data, addresses of other requests, clocks that are set back.
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../../src/config.js';
import { EARLIER_SENT, TEXTS } from '../../src/texts.js';
import { settled, testClock, type TestClock } from '../clock.js';
import { DECLINE, MINUTE, TXID, TXID_2, browser, deposit, later, walletError, world, type World } from './world.js';

const GIVE_UP = { walletSynced: true, noActivity: true, balanceUnchanged: true, declinedMyself: true };
const refunded = async (): Promise<unknown> => ({ status: 'REFUNDED', swapDetails: { originChainTxHashes: [{ hash: TXID }] } });

/** Everything the payer can still see or this browser still knows. */
const known = (w: World): string => JSON.stringify([w.snap(), [...w.browser.data]], (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v));

/** The first payment was given up after the wallet was silent for too long; the second one is at the wallet. */
async function secondAtTheWallet() {
  const w = world();
  const first = later<unknown>();
  const second = later<unknown>();
  w.send = () => first.promise;
  // The route knows nothing of the first deposit yet, and could not be told about it either.
  w.submit = async () => {
    throw new Error('synthetic');
  };
  await w.ready();
  void w.session.pay();
  await w.clock.advance(LIMITS.walletOverdueMs);
  expect(await w.session.giveUp(GIVE_UP)).toBeNull();
  await settled();
  w.send = () => second.promise;
  void w.session.pay();
  await settled();
  expect(w.pay('wallet').depositAddress).toBe(deposit(2));
  return { w, first, second };
}

describe('M7 the wallet names an id for a payment given up while another attempt is there', () => {
  test('the other attempt ends with a decline: the request must not be paid a third time', async () => {
    const { w, first, second } = await secondAtTheWallet();
    first.resolve(TXID);
    await w.clock.advance(LIMITS.walletOverdueMs + 3000);
    second.reject(DECLINE());
    await settled();
    // The wallet has said that the first payment was sent. Nothing stops the next press.
    w.send = async () => TXID_2;
    await w.session.pay();
    expect(w.count('wallet.send')).toBe(2);
  });

  test('the other attempt was sent as well: the id of the first payment is kept or shown somewhere', async () => {
    const { w, first, second } = await secondAtTheWallet();
    second.resolve(TXID_2);
    await settled();
    expect(w.pay('sent').txid).toBe(TXID_2);
    first.resolve(TXID);
    await w.clock.advance(3000);
    expect(known(w)).toContain(TXID);
  });
});

describe('the data of the browser is cleared under a page that made a payment', () => {
  /** All of it goes, the accepted terms too: those the payer accepts again. */
  async function clear(w: World): Promise<void> {
    w.browser.data.clear();
    w.browser.tabs.forEach((tell) => tell(null));
    await settled();
    w.session.acceptTerms(true);
    await settled();
  }

  test('the receipt link and the id of a payment that was sent stay on the screen', async () => {
    const w = world();
    await w.ready();
    await w.session.pay();
    expect(w.pay('sent').txid).toBe(TXID);
    await clear(w);
    expect(w.snap().pay).toMatchObject({ at: 'sent', txid: TXID });
  });

  test('a payment that was sent a moment ago is not made again by the same page', async () => {
    const w = world();
    await w.ready();
    await w.session.pay();
    expect(w.pay('sent').txid).toBe(TXID);
    await clear(w);
    w.send = async () => TXID_2;
    await w.session.pay();
    expect(w.count('wallet.send')).toBe(1);
  });

  test('nor is one whose outcome the wallet left open', async () => {
    const w = world();
    w.send = async () => {
      throw walletError('Transaction status is not available yet. Check Activity before trying again.', -32603);
    };
    await w.ready();
    await w.session.pay();
    w.pay('unclear');
    await clear(w);
    await w.session.pay();
    expect(w.count('wallet.send')).toBe(1);
  });

  describe('M7 and gave one up before', () => {
    /** The route has the first payment now, and nothing for any other address. */
    const firstArrived = async (a: string): Promise<unknown> =>
      a === deposit(1) ? { status: 'KNOWN_DEPOSIT_TX', swapDetails: { originChainTxHashes: [{ hash: TXID }] } } : { status: 'PENDING_DEPOSIT', swapDetails: {} };

    test('that one is looked for before the next payment, also when another one is on the screen', async () => {
      const { w, second } = await secondAtTheWallet();
      second.reject(walletError('Worker crashed', -32603));
      await settled();
      expect(w.pay('unclear').depositAddress).toBe(deposit(2));
      await clear(w);
      await w.clock.advance(2 * LIMITS.otherTabMs);
      expect(w.attempts()).toMatchObject([{ depositAddress: deposit(1), ended: { why: 'gave-up' } }, { depositAddress: deposit(2), ended: null }]);
      expect(w.unlockedWrites).toBe(0);
      w.status = firstArrived;
      expect(await w.session.giveUp(GIVE_UP)).toBeNull();
      await settled();
      w.send = async () => TXID_2;
      await w.session.pay();
      expect(w.count('wallet.send')).toBe(2);
      expect(w.pay('sent').txid).toBe(TXID);
    });

    test('and when no payment is on the screen', async () => {
      const w = world();
      w.send = () => later<unknown>().promise;
      await w.ready();
      void w.session.pay();
      await w.clock.advance(LIMITS.walletOverdueMs);
      expect(await w.session.giveUp(GIVE_UP)).toBeNull();
      await settled();
      await clear(w);
      expect(w.attempts()).toMatchObject([{ depositAddress: deposit(1), ended: { why: 'gave-up' } }]);
      w.status = firstArrived;
      await w.session.pay();
      expect(w.count('wallet.send')).toBe(1);
    });

    test('its transaction id and receipt link stay on the screen', async () => {
      const { w, first, second } = await secondAtTheWallet();
      second.reject(walletError('Worker crashed', -32603));
      first.resolve(TXID);
      await w.clock.advance(3000);
      const before = w.snap().earlier;
      expect(before?.payments).toMatchObject([{ txid: TXID, depositAddress: deposit(1) }]);
      await clear(w);
      expect(w.snap().earlier).toEqual(before);
      expect(w.attempts()).toMatchObject([{ txid: TXID }, { txid: null, ended: null }]);
    });

    test('a page that waits for another tab writes the payment of that tab back when it is closed', async () => {
      const w = world();
      const next = world({ browser: w.browser, clock: w.clock });
      w.send = () => later<unknown>().promise;
      await w.ready();
      void w.session.pay();
      await settled();
      next.session.start();
      await settled();
      next.pay('other-tab');
      // The tab at the wallet is closed.
      w.session.stop();
      w.browser.held.clear();
      await clear(next);
      await w.clock.advance(2 * LIMITS.otherTabMs);
      expect(next.attempts()).toMatchObject([{ depositAddress: deposit(1), ended: null }]);
    });
  });
});

describe('one deposit address, two requests', () => {
  test('M1 an address that was paid for another request of this browser is not paid again', async () => {
    const shared = browser();
    const a = world({ browser: shared });
    await a.ready();
    await a.session.pay();
    expect(a.pay('sent').depositAddress).toBe(deposit(1));
    // The route answers the quote for another request with the same deposit address. The gate page keeps its send locks
    // by deposit address for all invoices and refuses this (apps/gate/src/store.ts, isLocked).
    const b = world({ browser: shared, clock: a.clock, reference: 'Invoice 2027-002' });
    await b.ready();
    await b.session.pay();
    expect(b.calls.filter((c) => c.startsWith('wallet.send'))).toEqual([]);
  });
});

/** The clock of the computer can be set; the timers go on. The route tells the real time. */
function settableClock(): { clock: TestClock; real: () => number; setBack: (ms: number) => void } {
  const base = testClock();
  let off = 0;
  return { clock: { ...base, now: () => base.now() + off }, real: base.now, setBack: (ms) => void (off -= ms) };
}

describe('the clock is set back between two presses', () => {
  test('M9 a quote kept from before is not paid: the clock is off by hours and the deadline is near', async () => {
    const { clock, real, setBack } = settableClock();
    const w = world({ clock });
    let deadline = 0;
    w.quoteChange = (answer, req) => {
      if (!req.dry) deadline = Date.parse(req.deadline);
      return { ...answer, timestamp: new Date(real()).toISOString() };
    };
    w.send = async () => {
      throw DECLINE();
    };
    await w.ready();
    await w.session.pay();
    expect(w.notice()).toBe('DECLINED');
    // The deadline is two hours away. 100 minutes pass with the page in the background, then the clock is set back by two hours.
    w.visible = false;
    await clock.advance(100 * MINUTE);
    setBack(120 * MINUTE);
    w.visible = true;
    w.visibleListeners.forEach((l) => l());
    await settled();
    expect(deadline).toBeGreaterThan(real());
    expect(deadline - real()).toBeLessThan(LIMITS.minSendMarginMs);
    await w.session.pay();
    expect(w.count('wallet.send')).toBe(1);
  });
});

describe('an id that could not be stored at once', () => {
  test('is stored as soon as the store works again, without a press', async () => {
    const w = world();
    const answer = later<unknown>();
    w.send = () => answer.promise;
    await w.ready();
    const paying = w.session.pay();
    await settled();
    w.storeSet = () => {
      throw new Error('quota');
    };
    answer.resolve(TXID);
    await paying;
    expect(w.snap().storage?.code).toBe('STORAGE_COPY');
    w.storeSet = null;
    await w.clock.advance(5 * MINUTE);
    expect(w.record()?.attempts).toMatchObject([{ txid: TXID }]);
  });
});

describe('M7 a payment given up went out after all', () => {
  test('its id is stored at once, also while the wallet has the next payment, and the screen says so', async () => {
    const { w, first, second } = await secondAtTheWallet();
    first.resolve(TXID);
    await settled();
    expect(w.attempts()).toMatchObject([{ ended: { why: 'gave-up' }, txid: TXID, source: 'wallet' }, { ended: null, txid: null }]);
    w.pay('wallet');
    expect(w.snap().earlier).toMatchObject({ text: EARLIER_SENT.open(), payments: [{ txid: TXID, depositAddress: deposit(1), zec: '0.05' }] });
    second.resolve(TXID_2);
    await settled();
    expect(w.pay('sent').txid).toBe(TXID_2);
    expect(w.snap().earlier).toMatchObject({ text: EARLIER_SENT.sent(), payments: [{ txid: TXID, receiptLink: expect.stringContaining(TXID) }] });
    expect(w.unlockedWrites).toBe(0);
  });

  test('it becomes the payment when the other one is declined or removed after its end, without a question to the route', async () => {
    const declined = await secondAtTheWallet();
    declined.first.resolve(TXID);
    await settled();
    declined.second.reject(DECLINE());
    await settled();
    expect(declined.w.pay('sent')).toMatchObject({ txid: TXID, depositAddress: deposit(1) });
    expect(declined.w.snap().earlier).toBeNull();

    const { w, first, second } = await secondAtTheWallet();
    w.status = async (a) => (a === deposit(2) ? { status: 'REFUNDED', swapDetails: { originChainTxHashes: [{ hash: TXID_2 }] } } : { status: 'PENDING_DEPOSIT', swapDetails: {} });
    first.resolve(TXID);
    second.resolve(TXID_2);
    await settled();
    expect(w.pay('sent').track.stage).toBe('refunded');
    expect(await w.session.forget()).toBe(true);
    expect(w.pay('sent').txid).toBe(TXID);
    expect(w.record()).toMatchObject({ final: null, attempts: [{ depositAddress: deposit(1), txid: TXID }] });
  });

  test('nothing on the screen promises another payment when the second one comes back, or calls it harmless to finish both', async () => {
    const { w, first, second } = await secondAtTheWallet();
    w.status = async (a) => (a === deposit(2) ? { status: 'REFUNDED', swapDetails: { originChainTxHashes: [{ hash: TXID_2 }] } } : { status: 'PENDING_DEPOSIT', swapDetails: {} });
    first.resolve(TXID);
    await settled();
    expect(w.snap().earlier?.text).toMatch(/the payee is paid twice/);
    second.resolve(TXID_2);
    await settled();
    expect(w.pay('sent').track.stage).toBe('refunded');
    expect(w.snap().blockers.map((b) => b.text)).toEqual([TEXTS.NOT_NOW(true, true)]);
  });

  test('a store that fails now and then does not take it from the screen', async () => {
    const { w, first, second } = await secondAtTheWallet();
    first.resolve(TXID);
    second.reject(walletError('Worker crashed', -32603));
    await settled();
    const before = w.snap().earlier;
    expect(before?.payments).toMatchObject([{ txid: TXID }]);
    let n = 0;
    w.storeGet = (_key, value) => {
      if (n++ % 2 === 1) throw new Error('synthetic');
      return value;
    };
    for (let i = 0; i < 4; i++) {
      w.browser.tabs.forEach((tell) => tell(w.key));
      await settled();
      expect(w.snap().earlier).toEqual(before);
    }
    expect(n).toBeGreaterThan(4);
  });

  test('a reload finds it, and nothing can be paid again', async () => {
    const w = world();
    w.seed([{ ended: { at: 5, why: 'gave-up' }, txid: TXID, source: 'wallet', sentAt: 6 }, { depositAddress: deposit(2), ended: { at: 7, why: 'declined' } }]);
    w.session.start();
    await settled();
    expect(w.pay('sent').txid).toBe(TXID);
    expect(w.codes()).toEqual(['NOT_NOW']);
  });

  test('two ids that could not be stored are both kept, and both stored later', async () => {
    const { w, first, second } = await secondAtTheWallet();
    w.storeSet = () => {
      throw new Error('quota');
    };
    first.resolve(TXID);
    await settled();
    second.resolve(TXID_2);
    await settled();
    expect(known(w)).toContain(TXID);
    expect(known(w)).toContain(TXID_2);
    w.storeSet = null;
    await w.clock.advance(2 * LIMITS.otherTabMs);
    expect(w.record()?.attempts.map((a) => a.txid)).toEqual([TXID, TXID_2]);
    expect(w.snap().storage).toBeNull();
    expect(w.pay('sent').txid).toBe(TXID_2);
  });

  test('a late id that waits for the lock of another tab is not forgotten when another late answer comes', async () => {
    const { w, first, second } = await secondAtTheWallet();
    await w.clock.advance(LIMITS.walletOverdueMs);
    w.pay('unclear');
    w.browser.held.add(w.key);
    first.resolve(TXID);
    second.reject(DECLINE());
    await w.clock.advance(2 * LIMITS.otherTabMs);
    w.browser.held.delete(w.key);
    await w.clock.advance(2 * LIMITS.otherTabMs);
    expect(w.pay('sent').txid).toBe(TXID);
  });
});

describe('a press while such an id waits', () => {
  test('nothing is sent before the id is stored, also when the press gets the lock first', async () => {
    const w = world();
    const first = later<unknown>();
    w.send = () => first.promise;
    w.submit = async () => { throw new Error('synthetic'); };
    await w.ready();
    void w.session.pay();
    await w.clock.advance(LIMITS.walletOverdueMs);
    expect(await w.session.giveUp(GIVE_UP)).toBeNull();
    await settled();
    const maximum = later<unknown>();
    w.maximum = () => maximum.promise;
    const paying = w.session.pay();
    await settled();
    // Another tab has the lock when the wallet names the id, and leaves it before this page asks for it again.
    w.browser.held.add(w.key);
    first.resolve(TXID);
    await settled();
    w.browser.held.delete(w.key);
    maximum.resolve({ maxAmount: '1.4' });
    await paying;
    expect(w.count('wallet.send')).toBe(1);
    await w.clock.advance(2 * LIMITS.otherTabMs);
    expect(w.pay('sent').txid).toBe(TXID);
  });
});

describe('the record of the payment on the screen is gone', () => {
  test('it is written back under the lock when the payment is not over', async () => {
    const w = world();
    await w.ready();
    await w.session.pay();
    const before = w.record();
    w.browser.data.delete(w.key);
    w.browser.tabs.forEach((tell) => tell(w.key));
    await settled();
    expect(w.record()).toEqual(before);
    expect(w.unlockedWrites).toBe(0);
  });

  test('it is not when public data shows that the payment came to its end: another tab may have removed it', async () => {
    const w = world();
    await w.ready();
    await w.session.pay();
    w.status = refunded;
    w.browser.data.delete(w.key);
    w.browser.tabs.forEach((tell) => tell(w.key));
    await settled();
    expect(w.pay('sent').track.stage).toBe('refunded');
    await w.clock.advance(3 * LIMITS.otherTabMs);
    expect(w.record()).toBeNull();
  });

  test('it is not when another tab removed the payment after its end', async () => {
    const shared = browser();
    const a = world({ browser: shared });
    const b = world({ browser: shared, clock: a.clock });
    await a.ready();
    await a.session.pay();
    b.session.start();
    await settled();
    b.pay('sent');
    a.status = b.status = refunded;
    await a.session.checkNow();
    expect(await a.session.forget()).toBe(true);
    await settled();
    b.pay('idle');
    a.pay('idle');
    expect(a.record()).toBeNull();
  });

  test('a late answer about a payment that another tab removed after its end writes nothing', async () => {
    const shared = browser();
    const a = world({ browser: shared });
    const b = world({ browser: shared, clock: a.clock });
    const answer = later<unknown>();
    a.send = () => answer.promise;
    await a.ready();
    b.session.start();
    void a.session.pay();
    await a.clock.advance(LIMITS.walletOverdueMs + LIMITS.otherTabMs);
    a.status = b.status = refunded;
    await a.clock.advance(LIMITS.pollMs);
    expect([a.pay('sent').track.stage, b.pay('sent').track.stage]).toEqual(['refunded', 'refunded']);
    expect(await b.session.forget()).toBe(true);
    await settled();
    answer.reject(new Error('synthetic'));
    await a.clock.advance(LIMITS.otherTabMs);
    a.pay('idle');
    expect(a.record()).toBeNull();
  });

  /** The wallet of the first tab has not answered in time, and its session was stopped: the payer went to another page of the app. */
  async function left() {
    const a = world();
    const b = world({ browser: a.browser, clock: a.clock });
    const answer = later<unknown>();
    a.send = () => answer.promise;
    await a.ready();
    void a.session.pay();
    await a.clock.advance(LIMITS.walletOverdueMs);
    a.pay('unclear');
    b.session.start();
    await settled();
    a.session.stop();
    return { a, b, answer };
  }
  /** The second tab hears that the money came back, and the payer removes the payment there. */
  async function removedIn(a: World, b: World): Promise<void> {
    a.status = b.status = refunded;
    await b.clock.advance(MINUTE);
    expect(b.pay('sent').track.stage).toBe('refunded');
    expect(await b.session.forget()).toBe(true);
    b.pay('idle');
  }

  test.each<[string, (answer: ReturnType<typeof later<unknown>>) => void]>([
    ['a transaction id', (answer) => answer.resolve(TXID)],
    ['an error', (answer) => answer.reject(new Error('synthetic'))],
    ['a decline', (answer) => answer.reject(DECLINE())],
  ])('nor does one that reaches a session which was stopped before the removal: %s', async (_, comes) => {
    const { a, b, answer } = await left();
    await removedIn(a, b);
    comes(answer);
    await b.clock.advance(MINUTE);
    expect([b.pay('idle').at, b.record(), b.snap().earlier]).toEqual(['idle', null, null]);
  });

  test('M2 such an answer is stored when the route knows no end: then the data of the browser was cleared', async () => {
    for (const status of [undefined, async () => Promise.reject(new Error('synthetic'))]) {
      const { a, b, answer } = await left();
      if (status) a.status = status;
      b.session.stop();
      a.browser.data.clear();
      answer.resolve(TXID);
      await a.clock.advance(MINUTE);
      expect(a.attempts()).toMatchObject([{ depositAddress: deposit(1), txid: TXID, ended: null }]);
    }
  });

  test('a session that starts again after the removal does not bring the payment back', async () => {
    const { a, b } = await left();
    await removedIn(a, b);
    a.zcashTx = async (txid) => ({ txid, version: 5, height: 3_800_000, blockTime: null, transparentInputs: 0, outputs: [{ address: deposit(1), valueZat: 5_000_000n }] });
    a.session.start();
    await a.clock.advance(5 * MINUTE);
    for (const w of [a, b]) w.pay('idle');
    expect(a.record()).toBeNull();
  });

  test('a tab that has not heard of the end waits for the route, however long that takes', async () => {
    const a = world();
    const b = world({ browser: a.browser, clock: a.clock });
    await a.ready();
    await a.session.pay();
    b.session.start();
    await settled();
    for (const w of [a, b]) {
      w.chain.pending = w.terms.amount;
      w.status = async () => {
        if (w === b) await new Promise<void>((r) => void w.clock.after(3 * LIMITS.otherTabMs, r));
        return { status: 'SUCCESS', swapDetails: { originChainTxHashes: [{ hash: TXID }] } };
      };
    }
    await a.session.checkNow();
    expect(a.pay('sent').track.stage).toBe('delivered');
    expect(await a.session.forget()).toBe(true);
    await a.clock.advance(MINUTE);
    for (const w of [a, b]) w.pay('idle');
    expect(a.record()).toBeNull();
  });

  test('nor does a press in another tab that takes so long that the payment is sent, over and removed meanwhile', async () => {
    const a = world();
    const b = world({ browser: a.browser, clock: a.clock });
    b.realQuotes = 50;
    await a.ready();
    await b.ready();
    const answer = later<unknown>();
    a.send = () => answer.promise;
    // The second tab reads that the payment is at the wallet, and its payer presses before the browser has said who holds the lock.
    b.ports.tabs.isHeld = () => new Promise(() => {});
    void a.session.pay();
    await settled();
    const maximum = later<unknown>();
    b.maximum = () => maximum.promise;
    b.pay('idle');
    const press = b.session.pay();
    await settled();
    expect(b.pay('preparing').doing).toBe('maximum');
    answer.resolve(TXID);
    a.status = b.status = refunded;
    await a.clock.advance(1000);
    await a.session.checkNow();
    expect(await a.session.forget()).toBe(true);
    maximum.resolve({ maxAmount: '1.4' });
    await press;
    // It is a new payment, to its own address.
    expect(b.pay('sent').depositAddress).toBe(deposit(51));
    expect(b.attempts()).toHaveLength(1);
  });

  test('a payment that the browser loses twice in the same second is asked for each time', async () => {
    const a = world();
    const b = world({ browser: a.browser, clock: a.clock });
    await a.ready();
    await a.session.pay();
    b.session.start();
    await settled();
    // It is lost, and the second tab writes it back while the route has seen nothing.
    a.browser.data.delete(a.key);
    for (const l of [...a.browser.tabs].reverse()) l(null);
    await settled();
    expect(a.record()).not.toBeNull();
    // It arrives, the first tab hears of it, and the payer removes the payment there.
    for (const w of [a, b]) {
      w.chain.pending = w.terms.amount;
      w.status = async () => ({ status: 'SUCCESS', swapDetails: { originChainTxHashes: [{ hash: TXID }] } });
    }
    await a.session.checkNow();
    expect(a.pay('sent').track.stage).toBe('delivered');
    expect(await a.session.forget()).toBe(true);
    await a.clock.advance(MINUTE);
    for (const w of [a, b]) w.pay('idle');
    expect(a.record()).toBeNull();
  });

  test('an id that the payer typed for it, and that Zcash shows after the removal, says nothing about the next payment', async () => {
    const w = world();
    await w.ready();
    w.send = async () => {
      throw walletError('synthetic', -32603);
    };
    await w.session.pay();
    w.pay('unclear');
    w.status = async (d) => (d === deposit(1) ? refunded() : { status: 'PENDING_DEPOSIT', swapDetails: {} });
    const zcash = later<unknown>();
    w.zcashTx = () => zcash.promise;
    const typed = w.session.useTxid(TXID);
    await w.session.checkNow();
    expect(w.pay('sent').track.stage).toBe('refunded');
    expect(await w.session.forget()).toBe(true);
    w.send = async () => TXID_2;
    await w.clock.advance(1000);
    await w.session.pay();
    expect(w.pay('sent').txid).toBe(TXID_2);
    zcash.resolve({ txid: TXID, version: 5, height: 3_800_000, blockTime: null, transparentInputs: 0, outputs: [{ address: deposit(1), valueZat: 5_000_000n }] });
    expect(await typed).toMatchObject({ code: 'TXID_NOT_NOW' });
    await w.clock.advance(MINUTE);
    expect(w.snap().earlier).toBeNull();
    expect(w.attempts()).toMatchObject([{ depositAddress: deposit(2), txid: TXID_2 }]);
  });
});

describe('which deposit address may be paid', () => {
  test('M1 none that stands in a record of another request, also in one nobody can read, and none when the store does not answer', async () => {
    const other = 'payeeonly.v1.pay.0x01';
    for (const change of [(w: World) => void w.browser.data.set(other, `damaged ${deposit(1)}`), (w: World) => void (w.ports.store.keys = () => { throw new Error('denied'); })]) {
      const w = world();
      await w.ready();
      change(w);
      await w.session.pay();
      expect(w.notice()).toBe('DEPOSIT_USED');
      expect(w.count('wallet.send')).toBe(0);
    }
    const w = world();
    w.browser.data.set(other, deposit(9));
    await w.ready();
    await w.session.pay();
    w.pay('sent');
  });
  test('M1 none of a payment that this page has shown and another tab removed after its end', async () => {
    const shared = browser();
    const a = world({ browser: shared });
    const b = world({ browser: shared, clock: a.clock });
    await a.ready();
    await a.session.pay();
    b.session.start();
    await settled();
    b.pay('sent');
    a.status = b.status = refunded;
    await Promise.all([a.session.checkNow(), b.session.checkNow()]);
    expect(await a.session.forget()).toBe(true);
    await b.ready();
    // The route offers the other page the address of the payment that is over.
    b.realQuotes = 0;
    await b.session.pay();
    expect(b.notice()).toBe('DEPOSIT_USED');
    expect(b.count('wallet.send')).toBe(0);
    b.send = async () => TXID_2;
    await b.session.pay();
    expect(b.pay('sent').depositAddress).toBe(deposit(2));
  });
  test('M1 the address is looked for once more under the lock', async () => {
    const w = world();
    await w.ready();
    w.maximum = async () => {
      w.browser.data.set('payeeonly.v1.pay.0x01', deposit(1));
      return { maxAmount: '1.4' };
    };
    await w.session.pay();
    expect(w.notice()).toBe('DEPOSIT_USED');
  });
});

describe('M9 a clock that is set back', () => {
  test('during the press: the offer comes from the future and is not paid', async () => {
    const { clock, setBack } = settableClock();
    const w = world({ clock });
    await w.ready();
    w.maximum = async () => {
      setBack(1);
      return { maxAmount: '1.4' };
    };
    await w.session.pay();
    expect(w.notice()).toBe('QUOTE_UNUSABLE');
    expect(w.count('wallet.send')).toBe(0);
  });
  test('the amount on the screen is asked for again', async () => {
    const { clock, setBack } = settableClock();
    const w = world({ clock });
    await w.ready();
    const asked = w.count('route.quote dry');
    setBack(60 * MINUTE);
    await clock.advance(2000);
    expect(w.count('route.quote dry')).toBeGreaterThan(asked);
  });
});
