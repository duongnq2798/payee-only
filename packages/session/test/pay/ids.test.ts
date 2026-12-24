// The transaction ids of a payment (docs/SESSION.md sections 5.5 and 5.6). The wallet names one, the payer can type one,
// the route can list one, and Noir Wallet 2.3.0 can send a payment that expired once more, as another transaction, without
// telling the page. Whatever was named is kept, and whatever Zcash has shown stays known: an id that is dropped or
// forgotten is how a request gets paid twice.
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../../src/config.js';
import type { Ports } from '../../src/ports.js';
import { ROUTE_SAYS } from '../../src/texts.js';
import { settled, testClock, type TestClock } from '../clock.js';
import { DECLINE, MINUTE, TXID, TXID_2, browser, deposit, later, tAddress, walletError, world, type World } from './world.js';

const ANSWERS = { walletSynced: true, noActivity: true, balanceUnchanged: true };
/** How long a transaction of the other wallets can be mined, and with it the wait before giving up. */
const WAIT = LIMITS.unclearWaitOtherMs;
/** The same for Noir Wallet 2.3.0. */
const NOIR_WAIT = LIMITS.unclearWaitMs;

/** The route's record with these transactions in its list. What is no text is an entry that cannot be read. */
const says = (status: string, ...listed: unknown[]) => async (): Promise<unknown> => ({ status, swapDetails: { originChainTxHashes: listed.map((x) => (typeof x === 'string' ? { hash: x } : x)) } });
const history = (outcome: string) => async (): Promise<unknown> => ({ outcome, hasHistory: null, txCount: 0, source: 'fake', answers: [] });
const BLOCK = 3_800_000;
/** A transaction that pays the first deposit address. Without a height it waits for a block. */
const pays = (txid: string, height: number | null = null, to = deposit(1)): unknown => ({ txid, version: 5, height, blockTime: null, transparentInputs: 0, outputs: [{ address: to, valueZat: 5_000_000n }] });
/** Zcash knows one transaction and no other. */
const only = (known: string, height: number | null = null, to = deposit(1)) => async (txid: string): Promise<unknown> => (txid === known ? pays(txid, height, to) : null);
const nobody = async (): Promise<unknown> => null;
const fails = async (): Promise<never> => {
  throw new Error('synthetic: HTTP 503');
};
const notSynced = (): Error => walletError('Wait for Zcash sync to finish and try again.', -32603);
/** The wallet leaves the outcome open. */
const crashes = async (): Promise<never> => {
  throw walletError('Worker crashed', -32603);
};

/** The same browser and request, loaded anew. Made at once: later the clock would give the request other terms. */
const anew = (w: World): World => world({ browser: w.browser, clock: w.clock });

/** A payment whose id the wallet named a second ago: it can still be mined for almost half an hour. */
async function sent(change: (w: World) => void = () => {}): Promise<{ w: World; next: World }> {
  const w = world();
  const next = anew(w);
  w.status = says('PENDING_DEPOSIT');
  change(w);
  w.seed([{ txid: TXID, source: 'wallet', sentAt: w.clock.now() - 1000 }]);
  w.realQuotes = 1;
  w.session.start();
  await settled();
  w.pay('sent');
  return { w, next };
}
/** The same, and nobody knew the transaction in time. */
async function expired(): Promise<{ w: World; next: World }> {
  const both = await sent();
  await both.w.clock.advance(NOIR_WAIT + 5 * MINUTE);
  both.w.pay('unclear');
  return both;
}
/** Noir Wallet 2.3.0 has the payment and has not answered. */
async function asked(): Promise<{ w: World; next: World; answer: ReturnType<typeof later<unknown>> }> {
  const w = world();
  const next = anew(w);
  w.version = () => '2.3.0';
  const answer = later<unknown>();
  w.send = () => answer.promise;
  await w.ready();
  void w.session.pay();
  await settled();
  return { w, next, answer };
}
/** The first payment was given up. The wallet leaves the outcome of the second one open, and it is on the screen. */
async function second(first: (w: World) => void = (w) => (w.send = crashes)): Promise<World> {
  const w = world();
  w.version = () => '2.3.0';
  first(w);
  await w.ready();
  await w.session.pay();
  await w.clock.advance(NOIR_WAIT + MINUTE);
  expect(await w.session.giveUp(ANSWERS)).toBeNull();
  await settled();
  w.send = crashes;
  await w.session.pay();
  expect(w.pay('unclear').depositAddress).toBe(deposit(2));
  return w;
}
/** How often the wallet is asked when the payer does everything the screen lets them do to pay once more. */
async function payAgain(w: World): Promise<number> {
  const before = w.count('wallet.send');
  if (w.snap().pay.at === 'unclear') await w.session.giveUp(ANSWERS);
  w.session.acceptTerms(true);
  await settled();
  await w.session.connect();
  await settled();
  await w.session.pay();
  return w.count('wallet.send') - before;
}
const giveUp = async (w: World): Promise<string> => (w.snap().pay.at === 'unclear' ? ((await w.session.giveUp(ANSWERS))?.code ?? 'given up') : `at ${w.snap().pay.at}`);

describe('an id that the payer typed', () => {
  test('M2 is looked for as long as one of the wallet: it was sent a second ago, and Zcash knows it 40 seconds later', async () => {
    const { w } = await expired();
    const from = w.clock.now();
    w.zcashTx = async (id) => (id === TXID_2 && w.clock.now() >= from + 40_000 ? pays(id) : null);
    expect(await w.session.useTxid(TXID_2)).toBeNull();
    await w.clock.advance(1000);
    expect(w.pay('sent').txid).toBe(TXID_2);
    await w.clock.advance(5 * MINUTE);
    expect(w.pay('sent')).toMatchObject({ txid: TXID_2, source: 'typed', track: { zcash: { at: 'waiting' } } });
    expect(await payAgain(w)).toBe(0);
  });
  test('stays when a source knows it at once', async () => {
    const { w } = await expired();
    w.zcashTx = only(TXID_2);
    expect(await w.session.useTxid(TXID_2)).toBeNull();
    await w.clock.advance(10 * MINUTE);
    expect(w.pay('sent').txid).toBe(TXID_2);
  });
  test('gets the whole time in which it can be mined, also after the wallet said that the payment did not go through', async () => {
    const { w, answer } = await asked();
    answer.reject(notSynced());
    await settled();
    await w.clock.advance(MINUTE);
    expect(await w.session.useTxid(TXID_2)).toBeNull();
    await w.clock.advance(NOIR_WAIT - MINUTE);
    w.pay('sent');
    await w.clock.advance(2 * MINUTE);
    w.pay('unclear');
  });
  test('and pays somebody else, which Zcash shows only later: it does not count, the route is not told, and the payer has a way out', async () => {
    const { w, next, answer } = await asked();
    answer.reject(walletError('synthetic', -32603));
    await settled();
    w.zcashTx = fails;
    expect(await w.session.useTxid(TXID_2)).toBeNull();
    w.zcashTx = only(TXID_2, BLOCK, tAddress(3));
    await w.clock.advance(2 * LIMITS.pollMs);
    expect(w.pay('unclear').text).toContain(`${TXID_2} that was named for this payment pays another address`);
    expect(w.count('route.submit')).toBe(0);
    // Naming it once more changes nothing.
    expect(await w.session.useTxid(TXID_2)).toMatchObject({ code: 'TXID_OTHER' });
    w.session.stop();
    next.zcashTx = w.zcashTx;
    next.session.start();
    await w.clock.advance(24 * 60 * MINUTE);
    next.pay('unclear');
    expect(await next.session.forget()).toBe(false);
    expect(await giveUp(next)).toBe('given up');
  });
  test('and nobody knew in time is named in the words, not the one before it, and typing it once more is refused', async () => {
    const { w } = await expired();
    expect(await w.session.useTxid(TXID_2)).toBeNull();
    await w.clock.advance(WAIT + 5 * MINUTE);
    expect(w.pay('unclear').text).toContain(TXID_2);
    expect(await w.session.useTxid(TXID_2)).toMatchObject({ code: 'TXID_UNSEEN' });
    expect(await w.session.useTxid(TXID)).toMatchObject({ code: 'TXID_UNSEEN' });
  });
  test('M2 in a block it is the payment, also while another id still counts', async () => {
    const { w, answer } = await asked();
    await w.clock.advance(LIMITS.walletOverdueMs + 1000);
    // The payer had the field open. The wallet answers while Zcash is asked for what they typed.
    const looked = later<unknown>();
    w.zcashTx = () => looked.promise;
    const typed = w.session.useTxid(TXID_2);
    answer.resolve(TXID);
    await settled();
    looked.resolve(pays(TXID_2, BLOCK));
    expect(await typed).toBeNull();
    expect(w.pay('sent').txid).toBe(TXID_2);
    expect(w.attempts()).toMatchObject([{ txid: TXID_2, others: [TXID] }]);
  });
  test.each([['in a block', BLOCK], ['waiting for a block', null]] as const)('M2 is the payment although the wallet declines while Zcash is asked for it (%s)', async (_name, height) => {
    const { w, answer } = await asked();
    await w.clock.advance(LIMITS.walletOverdueMs + 1000);
    const looked = later<unknown>();
    w.zcashTx = () => looked.promise;
    const typed = w.session.useTxid(TXID_2);
    await settled();
    answer.reject(DECLINE());
    await settled();
    // Nothing is decided before the answer of Zcash, and nothing on the screen leads to a second payment meanwhile.
    expect(w.pay('unclear').text).toMatch(/declined, but that is not certain|give it up here, then you can pay again/);
    looked.resolve(pays(TXID_2, height));
    expect(await typed).toBeNull();
    expect(w.pay('sent').txid).toBe(TXID_2);
    expect(await payAgain(w)).toBe(0);
  });
  test('and that nobody knows leaves the payment open when the wallet declined meanwhile', async () => {
    const { w, answer } = await asked();
    await w.clock.advance(LIMITS.walletOverdueMs + 1000);
    const looked = later<unknown>();
    w.zcashTx = () => looked.promise;
    const typed = w.session.useTxid(TXID_2);
    answer.reject(DECLINE());
    await settled();
    looked.resolve(pays(TXID_2, BLOCK, tAddress(3)));
    expect(await typed).toMatchObject({ code: 'TXID_OTHER' });
    expect(w.pay('unclear').text).toContain('The wallet says that this payment was declined');
    expect(w.attempts()).toMatchObject([{ ended: null, txid: null }]);
    // The payer knows whether they declined it.
    expect(await w.session.giveUp({ ...ANSWERS, declinedMyself: true })).toBeNull();
  });
  test('M2 and that nobody could show in time still speaks against a decline that comes later: only the payer can end the payment', async () => {
    const { w, answer } = await asked();
    await w.clock.advance(LIMITS.walletOverdueMs + 1000);
    expect(await w.session.useTxid(TXID_2)).toBeNull();
    await w.clock.advance(NOIR_WAIT + 5 * MINUTE);
    expect(w.pay('unclear').text).toContain('does not know the transaction');
    answer.reject(DECLINE());
    await settled();
    expect(w.pay('unclear').text).toContain('The wallet says that this payment was declined, and nothing is seen for it now');
    expect(w.attempts()).toMatchObject([{ ended: null, others: [TXID_2] }]);
    // Given up, it is looked for before the next payment. Declined, it would not be.
    expect(await giveUp(w)).toBe('given up');
    await settled();
    w.status = says('KNOWN_DEPOSIT_TX', TXID_2);
    await w.session.pay();
    expect(w.count('wallet.send')).toBe(1);
    expect(w.pay('sent').txid).toBe(TXID_2);
  });
  test('M7 of the payment that was given up belongs to that one: it stands next to this one, and nothing more is paid', async () => {
    const w = await second();
    w.zcashTx = only(TXID, BLOCK, deposit(1));
    expect(await w.session.useTxid(TXID)).toMatchObject({ code: 'TXID_EARLIER' });
    expect(w.pay('unclear').depositAddress).toBe(deposit(2));
    expect(w.snap().earlier?.payments).toMatchObject([{ txid: TXID, depositAddress: deposit(1) }]);
    expect(w.attempts()).toMatchObject([{ txid: TXID, source: 'typed', ended: { why: 'gave-up' } }, { txid: null, ended: null }]);
    await w.clock.advance(NOIR_WAIT);
    expect(await payAgain(w)).toBe(0);
    expect(w.pay('sent').txid).toBe(TXID);
  });
  test('M7 the same when nobody could tell at first whom it pays', async () => {
    const w = await second();
    w.zcashTx = fails;
    expect(await w.session.useTxid(TXID)).toBeNull();
    expect(w.pay('sent')).toMatchObject({ txid: TXID, depositAddress: deposit(2) });
    w.zcashTx = only(TXID, BLOCK, deposit(1));
    await w.clock.advance(MINUTE);
    expect(w.pay('unclear').depositAddress).toBe(deposit(2));
    expect(w.snap().earlier?.payments).toMatchObject([{ txid: TXID, depositAddress: deposit(1) }]);
  });
  test('M7 next to another id of that payment is looked for as well', async () => {
    const w = await second();
    w.zcashTx = only(TXID, null, deposit(1));
    expect(await w.session.useTxid(TXID)).toMatchObject({ code: 'TXID_EARLIER' });
    // No block took that one, and a Speed Up sent another.
    w.zcashTx = only(TXID_2, null, deposit(1));
    expect(await w.session.useTxid(TXID_2)).toMatchObject({ code: 'TXID_EARLIER' });
    expect(w.attempts()[0]).toMatchObject({ txid: TXID, others: [TXID_2] });
    await w.clock.advance(NOIR_WAIT + MINUTE);
    expect(await giveUp(w)).toBe('given up');
    await w.clock.advance(MINUTE);
    expect(w.pay('sent')).toMatchObject({ txid: TXID_2, depositAddress: deposit(1) });
  });
  test('is not taken for this payment when the wallet named it for the one that was given up', async () => {
    const w = await second((x) => (x.send = async () => TXID));
    expect(await w.session.useTxid(TXID)).toMatchObject({ code: 'TXID_UNSEEN' });
    w.zcashTx = fails;
    // Then nobody has said that Zcash does not know it.
    expect(await w.session.useTxid(TXID)).toMatchObject({ code: 'TXID_UNREAD' });
    expect(w.pay('unclear').depositAddress).toBe(deposit(2));
  });
});

describe('what public data has shown stays known', () => {
  test.each([['an id is known that nobody knew in time', TXID], ['no id is known', null]] as const)('M2 the history of the address counts at once, although another question still waits: %s', async (_name, id) => {
    const w = world();
    w.history = history('HAS_HISTORY');
    let n = 0;
    w.zcashTx = async () => {
      if (n++ === 0) await new Promise<void>((r) => void w.clock.after(LIMITS.answerWithinMs - 2000, r));
      return null;
    };
    w.seed([{ askedAt: w.clock.now() - NOIR_WAIT - MINUTE, expired: id }]);
    w.session.start();
    w.session.acceptTerms(true);
    await settled();
    expect(w.count('history')).toBe(1);
    w.history = history('COULD_NOT_CHECK');
    expect(await giveUp(w)).toBe('GIVE_UP_ROUTE_SEEN');
  });
  test('M2 a transaction that waited for a block can still be mined when the next answer does not know it', async () => {
    const { w } = await sent((x) => (x.zcashTx = only(TXID)));
    await w.clock.advance(NOIR_WAIT - 80_000);
    expect(w.pay('sent').track.zcash?.at).toBe('waiting');
    w.zcashTx = nobody;
    await w.clock.advance(10 * MINUTE);
    expect(await payAgain(w)).toBe(0);
  });
  test('M2 the same for a typed one, and a late decline of the wallet does not end that payment', async () => {
    const { w, answer } = await asked();
    await w.clock.advance(NOIR_WAIT + MINUTE);
    w.zcashTx = only(TXID_2);
    expect(await w.session.useTxid(TXID_2)).toBeNull();
    await w.clock.advance(MINUTE);
    expect(w.pay('sent').track.zcash?.at).toBe('waiting');
    w.zcashTx = nobody;
    await w.clock.advance(35_000);
    answer.reject(DECLINE());
    await settled();
    expect(await payAgain(w)).toBe(0);
  });
  test('M2 a transaction in a block does not give way to a late id of the wallet that nobody knows', async () => {
    const { w, answer } = await asked();
    await w.clock.advance(LIMITS.walletOverdueMs + 1000);
    w.zcashTx = only(TXID_2, BLOCK);
    expect(await w.session.useTxid(TXID_2)).toBeNull();
    await w.clock.advance(MINUTE);
    expect(w.pay('sent').track.zcash?.at).toBe('mined');
    answer.resolve(TXID);
    await w.clock.advance(NOIR_WAIT + MINUTE);
    expect(w.pay('sent').receiptLink).toContain(TXID_2);
    expect(await payAgain(w)).toBe(0);
  });
  test('5.4 the route is told once Zcash knows the transaction, also when the page was loaded anew in between', async () => {
    const w = world();
    const next = anew(w);
    await w.ready();
    await w.session.pay();
    w.pay('sent');
    w.session.stop();
    next.zcashTx = async (id) => pays(id, BLOCK);
    next.session.start();
    await w.clock.advance(5 * MINUTE);
    expect([w.count('route.submit'), next.count('route.submit')]).toEqual([0, 1]);
  });
  test('5.4 the route is not told of one that waits for a block: it could repeat it, and when no block takes it nothing was paid', async () => {
    const { w } = await sent((x) => {
      x.zcashTx = only(TXID);
      x.submit = async () => (x.status = says('KNOWN_DEPOSIT_TX'))();
    });
    await w.clock.advance(5 * MINUTE);
    expect(w.pay('sent').track.zcash?.at).toBe('waiting');
    expect(w.count('route.submit')).toBe(0);
    // It expired. From now on every Zcash source says truthfully that there is no such transaction.
    w.zcashTx = nobody;
    await w.clock.advance(WAIT + 5 * MINUTE);
    expect(w.pay('unclear').giveUp.possible).toBe(true);
  });
  test('a source that knows the transaction only every other minute does not make the steps go back and forth', async () => {
    const { w } = await sent((x) => (x.zcashTx = async (id) => (Math.floor(x.clock.now() / MINUTE) % 2 === 0 ? pays(id) : null)));
    const stages: string[] = [];
    w.session.subscribe(() => {
      const p = w.snap().pay;
      const stage = p.at === 'sent' ? p.track.stage : p.at;
      if (stage !== stages.at(-1)) stages.push(stage);
    });
    await w.clock.advance(25 * MINUTE);
    expect(stages.length).toBeLessThanOrEqual(2);
    expect(w.pay('sent').track.stage).toBe('seen');
  });
});

describe('the time in which a transaction can be mined', () => {
  test('M7 begins when the wallet names it: the computer slept while the window of the wallet was open', async () => {
    const { w, answer } = await asked();
    await w.clock.advance(NOIR_WAIT + MINUTE);
    answer.resolve(TXID);
    await settled();
    await w.clock.advance(MINUTE);
    w.pay('sent');
    expect(await payAgain(w)).toBe(0);
    await w.clock.advance(NOIR_WAIT);
    expect(w.pay('unclear').giveUp.possible).toBe(true);
  });
  test('M7 a wallet that says late that nothing went through leaves the payer time to look all the same', async () => {
    const { w, answer } = await asked();
    await w.clock.advance(NOIR_WAIT + MINUTE);
    answer.reject(notSynced());
    await settled();
    await w.clock.advance(1000);
    expect(w.pay('unclear').giveUp).toMatchObject({ possible: false, why: { code: 'GIVE_UP_WAIT' } });
    await w.clock.advance(LIMITS.notSentWaitMs);
    expect(w.pay('unclear').giveUp.possible).toBe(true);
  });
  test.each([
    ['nobody acts', false],
    ['the payer gives the payment up as soon as the screen lets them', true],
  ])('ends once for two tabs of which only the first one saw it wait for a block: %s', async (_, givesUp) => {
    const { w, next, answer } = await asked();
    next.version = w.version;
    let shownAt = 0;
    w.zcashTx = async (id) => ((shownAt = w.clock.now()), pays(id));
    answer.resolve(TXID);
    await w.clock.advance(100_000);
    // It expired. The second tab is opened later and never saw it.
    w.zcashTx = nobody;
    await w.clock.advance(3 * MINUTE);
    next.session.start();
    await settled();
    next.pay('sent');
    while (next.snap().pay.at !== 'unclear') await w.clock.advance(1000);
    expect(w.clock.now() - shownAt).toBeGreaterThanOrEqual(NOIR_WAIT);
    if (givesUp) expect(await next.session.giveUp(ANSWERS)).toBeNull();
    await w.clock.advance(5 * MINUTE);
    for (const x of [w, next]) {
      const p = x.snap().pay;
      expect(p.at === 'unclear' ? p.giveUp.possible : p.at).toBe(givesUp ? 'idle' : true);
    }
  });
  test('ends once also when the store could not keep the last time at which a source showed it', async () => {
    const { w, next, answer } = await asked();
    next.version = w.version;
    w.zcashTx = only(TXID);
    answer.resolve(TXID);
    await settled();
    w.storeSet = () => {
      throw new Error('synthetic: quota');
    };
    await w.clock.advance(5 * MINUTE);
    w.storeSet = null;
    const shownAt = w.clock.now();
    w.zcashTx = nobody;
    next.session.start();
    await w.clock.advance(NOIR_WAIT + 3 * MINUTE);
    expect(w.clock.now() - shownAt).toBeLessThan(NOIR_WAIT + 4 * MINUTE);
    for (const x of [w, next]) expect(x.pay('unclear').giveUp.possible).toBe(true);
  });
});

describe('an id that did not count any more, and that Zcash shows once', () => {
  /** Nobody knew TXID in time. Then a source shows it for a moment. */
  async function shownOnce(): Promise<{ w: World; next: World }> {
    const both = await expired();
    const { w } = both;
    w.zcashTx = only(TXID);
    await w.session.checkNow();
    await w.clock.advance(2 * LIMITS.pollMs);
    expect(w.pay('sent')).toMatchObject({ txid: TXID, source: 'wallet' });
    w.zcashTx = nobody;
    return both;
  }
  test('locks nobody out: its time ends again, also after a new page load', async () => {
    const { w, next } = await shownOnce();
    w.session.stop();
    next.status = says('PENDING_DEPOSIT');
    next.session.start();
    await w.clock.advance(24 * 60 * MINUTE);
    next.pay('unclear');
    expect(await giveUp(next)).toBe('given up');
  });
  test('stays in the record when the route then lists the transaction of a Speed Up', async () => {
    const { w } = await shownOnce();
    w.zcashTx = only(TXID_2, BLOCK);
    w.status = says('KNOWN_DEPOSIT_TX', TXID_2);
    await w.clock.advance(2 * LIMITS.pollMs);
    expect(w.pay('sent').txid).toBe(TXID_2);
    expect(w.attempts()).toMatchObject([{ txid: TXID_2, others: [TXID] }]);
  });
});

describe('the record', () => {
  test('M11 can be read after the data was cleared and the route lists an id that did not count any more', async () => {
    const { w, next } = await expired();
    w.browser.data.delete(w.key);
    w.status = says('KNOWN_DEPOSIT_TX', TXID);
    await w.clock.advance(LIMITS.pollMs);
    expect(w.snap().storage).toBeNull();
    w.session.stop();
    next.status = w.status;
    next.session.start();
    await w.clock.advance(60 * MINUTE);
    expect(next.snap().storage).toBeNull();
    expect(next.pay('sent').txid).toBe(TXID);
  });
  test('keeps the id of the wallet that came after the route had listed another one', async () => {
    const { w, answer } = await asked();
    await w.clock.advance(LIMITS.walletOverdueMs + 1000);
    w.status = says('KNOWN_DEPOSIT_TX', TXID_2);
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent').txid).toBe(TXID_2);
    answer.resolve(TXID);
    await w.clock.advance(MINUTE);
    expect(w.attempts()).toMatchObject([{ txid: TXID_2, others: [TXID] }]);
  });
  test('keeps the id of the wallet that could not be stored, when the route lists another one as the store works again', async () => {
    const w = world();
    await w.ready();
    w.send = async () => {
      w.storeSet = () => {
        throw new Error('synthetic: quota');
      };
      return TXID;
    };
    await w.session.pay();
    expect(w.snap().storage).toMatchObject({ code: 'STORAGE_COPY' });
    w.status = says('KNOWN_DEPOSIT_TX', TXID_2);
    w.zcashTx = only(TXID_2);
    w.storeSet = null;
    await w.session.checkNow();
    await settled();
    expect(w.attempts()).toMatchObject([{ txid: TXID_2, others: [TXID] }]);
    expect(w.snap().storage).toBeNull();
  });
});

describe('a store that keeps a change and cannot be read right after it', () => {
  /** The next write is kept, and every read after it fails until the store is well again. */
  function forgetful(w: World): void {
    w.storeSet = (key, value) => {
      w.browser.data.set(key, value);
      w.storeSet = null;
      w.storeGet = () => {
        throw new Error('synthetic: the store cannot be read');
      };
    };
  }
  test('the screen says the same as the record afterwards: nobody knew the transaction in time', async () => {
    const { w } = await sent();
    await w.clock.advance(NOIR_WAIT - 3 * MINUTE);
    w.pay('sent');
    forgetful(w);
    await w.clock.advance(5 * MINUTE);
    expect(w.storeSet).toBeNull();
    w.storeGet = null;
    await w.clock.advance(LIMITS.pollMs * 2);
    expect(w.pay('unclear').giveUp.possible).toBe(true);
    expect(w.snap().storage).toBeNull();
    expect(await giveUp(w)).toBe('given up');
  });
  test('and with the transaction that the route lists', async () => {
    const { w } = await sent();
    w.zcashTx = only(TXID_2, BLOCK);
    w.status = says('KNOWN_DEPOSIT_TX', TXID_2);
    forgetful(w);
    await w.clock.advance(MINUTE);
    expect(w.storeSet).toBeNull();
    w.storeGet = null;
    await w.clock.advance(LIMITS.pollMs * 2);
    expect(w.pay('sent')).toMatchObject({ txid: TXID_2, source: 'route' });
    expect(w.snap().storage).toBeNull();
  });
});

describe('the receipt names the transaction that paid', () => {
  const arrived = (w: World): void => {
    w.status = says('SUCCESS', TXID_2);
    w.chain.paid = w.terms.amount;
  };
  /** On the page that saw the end, there after Check now, and on a page that is opened later. */
  async function names(w: World, next: World): Promise<string[]> {
    const ids = [w.pay('sent').txid];
    await w.session.checkNow();
    await settled();
    ids.push(w.pay('sent').txid);
    w.session.stop();
    next.zcashTx = w.zcashTx;
    arrived(next);
    next.session.start();
    await w.clock.advance(60 * MINUTE);
    return [...ids, next.pay('sent').txid];
  }
  test('when the one that expired was still known for a while after the route had listed the Speed Up', async () => {
    const { w, next } = await sent((x) => {
      x.zcashTx = async (id) => pays(id);
      x.status = says('KNOWN_DEPOSIT_TX', TXID_2);
    });
    await w.clock.advance(MINUTE);
    w.zcashTx = only(TXID_2, BLOCK);
    await w.clock.advance(30 * MINUTE);
    arrived(w);
    await w.clock.advance(MINUTE);
    expect(await names(w, next)).toEqual([TXID_2, TXID_2, TXID_2]);
  });
  test('when Zcash could not be read at the moment in which the page heard of the end', async () => {
    const { w, next } = await sent((x) => {
      x.zcashTx = fails;
      arrived(x);
    });
    expect(w.record()?.final).toBeNull();
    w.zcashTx = only(TXID_2, BLOCK);
    await w.clock.advance(60 * MINUTE);
    expect(await names(w, next)).toEqual([TXID_2, TXID_2, TXID_2]);
    expect(next.record()?.final).toBe('settled');
  });
  test('when a part of the list of the route could not be read at the end', async () => {
    const { w, next } = await sent((x) => {
      x.zcashTx = only(TXID_2, BLOCK);
      x.status = says('SUCCESS', TXID_2, 7);
      x.chain.paid = x.terms.amount;
    });
    await w.clock.advance(3 * LIMITS.pollMs);
    expect(w.pay('sent').track).toMatchObject({ stage: 'settled', route: { problem: expect.stringMatching(/has a part that this page cannot read \(.+\)\.$/) } });
    expect(await names(w, next)).toEqual([TXID_2, TXID_2, TXID_2]);
  });
  test.each<[string, () => Promise<unknown>]>([
    ['an empty list', says('SUCCESS')],
    ['no list', async () => ({ status: 'SUCCESS', swapDetails: {} })],
  ])('when the route named none at the end: %s', async (_, end) => {
    const { w, next } = await sent((x) => {
      x.status = end;
      x.chain.paid = x.terms.amount;
    });
    await w.clock.advance(3 * LIMITS.pollMs);
    expect(w.pay('sent').track).toMatchObject({ stage: 'settled', polling: true });
    expect(w.record()?.final).toBeNull();
    w.zcashTx = only(TXID_2, BLOCK);
    arrived(w);
    await w.clock.advance(MINUTE);
    expect(await names(w, next)).toEqual([TXID_2, TXID_2, TXID_2]);
  });
  test('and the end is stored without the word of the route once Zcash has it in a block', async () => {
    const { w } = await sent((x) => {
      x.status = says('SUCCESS');
      x.chain.paid = x.terms.amount;
    });
    expect(w.record()?.final).toBeNull();
    w.zcashTx = only(TXID, BLOCK);
    await w.clock.advance(MINUTE);
    expect(w.record()?.final).toBe('settled');
    expect(w.pay('sent')).toMatchObject({ txid: TXID, track: { polling: false } });
  });
  test('also a typed one, which may stand in the part of the list that cannot be read', async () => {
    const { w } = await asked();
    await w.clock.advance(LIMITS.walletOverdueMs + 1000);
    w.zcashTx = fails;
    expect(await w.session.useTxid(TXID)).toBeNull();
    w.status = says('PROCESSING', TXID_2, 7);
    await w.clock.advance(MINUTE);
    expect(w.pay('sent').txid).toBe(TXID);
    // Zcash can be read again, and has the one that the route lists.
    w.zcashTx = only(TXID_2, BLOCK);
    await w.clock.advance(MINUTE);
    expect(w.pay('sent').txid).toBe(TXID_2);
  });
  describe('also when the payer typed it, and the wallet names the one that expired after that', () => {
    /** Noir Wallet does not answer in time. The payer has pressed Speed Up there and types the id of the new transaction. */
    async function typed(zcash: World['zcashTx']): Promise<{ w: World; next: World; answer: ReturnType<typeof later<unknown>> }> {
      const all = await asked();
      all.w.zcashTx = zcash;
      await all.w.clock.advance(LIMITS.walletOverdueMs + MINUTE);
      expect(await all.w.session.useTxid(TXID_2)).toBeNull();
      return all;
    }
    test('when the end was stored before: a late answer of the wallet does not change the receipt', async () => {
      const { w, next, answer } = await typed(fails);
      w.status = says('REFUNDED', TXID_2);
      await w.clock.advance(MINUTE);
      expect(w.record()?.final).toBe('refunded');
      answer.resolve(TXID);
      await settled();
      expect(w.pay('sent').txid).toBe(TXID_2);
      // What was named is kept all the same.
      expect(w.attempts()).toMatchObject([{ txid: TXID_2, others: [TXID] }]);
      w.session.stop();
      next.session.start();
      await settled();
      expect(next.pay('sent')).toMatchObject({ txid: TXID_2, track: { stage: 'refunded' } });
    });
    test('when that cannot be stored either', async () => {
      const { w, answer } = await typed(fails);
      w.status = says('REFUNDED', TXID_2);
      await w.clock.advance(MINUTE);
      w.storeSet = () => {
        throw new Error('synthetic: quota');
      };
      answer.resolve(TXID);
      await settled();
      expect([w.pay('sent').txid, w.snap().storage?.code]).toEqual([TXID_2, 'STORAGE_COPY']);
    });
    test('as soon as Zcash has it in a block, although the route has seen nothing', async () => {
      const { w, answer } = await typed(only(TXID_2));
      answer.resolve(TXID);
      await settled();
      expect(w.pay('sent').txid).toBe(TXID);
      w.zcashTx = only(TXID_2, BLOCK);
      await w.clock.advance(2 * MINUTE);
      expect(w.pay('sent').txid).toBe(TXID_2);
      expect(w.attempts()).toMatchObject([{ txid: TXID_2, others: [TXID] }]);
    });
    test('when the route comes to its end before that and names none', async () => {
      const { w, answer } = await typed(only(TXID_2));
      answer.resolve(TXID);
      await settled();
      w.status = says('REFUNDED');
      await w.clock.advance(3 * MINUTE);
      expect([w.pay('sent').txid, w.record()?.final]).toEqual([TXID, null]);
      w.zcashTx = only(TXID_2, BLOCK);
      await w.clock.advance(2 * MINUTE);
      expect([w.pay('sent').txid, w.record()?.final]).toEqual([TXID_2, 'refunded']);
    });
    test('and nobody is asked for the other one once the route lists the one on the screen', async () => {
      const { w, answer } = await typed(nobody);
      answer.resolve(TXID);
      w.status = says('PROCESSING', TXID);
      await w.clock.advance(MINUTE);
      const asked = w.count(`zcash.tx ${TXID_2}`);
      await w.clock.advance(5 * MINUTE);
      expect(w.count(`zcash.tx ${TXID_2}`)).toBe(asked);
    });
  });
  test('and the page does not tell the payer to compare it with the one that the route lists, when both are the same', async () => {
    const { w } = await sent();
    // Zcash answers after 18 seconds, so that one round begins before the last one has ended.
    w.zcashTx = async (id) => {
      await new Promise<void>((r) => void w.clock.after(18_000, r));
      return id === TXID_2 ? pays(id, BLOCK) : null;
    };
    w.status = says('PROCESSING', TXID_2);
    await w.clock.advance(40_000);
    arrived(w);
    await w.clock.advance(10 * MINUTE);
    expect(w.pay('sent').txid).toBe(TXID_2);
    expect(w.pay('sent').track.route.problem).not.toBe(ROUTE_SAYS.otherId());
  });
});

describe('nobody is locked out when nothing was paid', () => {
  test('5.6 although the first Zcash source fails, when others answer and do not know the transaction', async () => {
    const { w } = await sent((x) => {
      x.zcashTx = fails;
      (x.ports as Ports).zcash.push({ name: 'second', getTx: async () => null }, { name: 'third', getTx: async () => null });
    });
    await w.clock.advance(6 * 60 * MINUTE);
    await w.session.checkNow();
    await settled();
    expect(w.pay('unclear').giveUp.possible).toBe(true);
  });
  test('M2 although an answer of the route could not be read once, when it says clearly later that it has none', async () => {
    let n = 0;
    const { w } = await sent((x) => (x.status = async () => (n++ === 0 ? { status: 'PENDING_DEPOSIT', swapDetails: { originChainTxHashes: 'x' } } : says('PENDING_DEPOSIT')())));
    await w.clock.advance(6 * 60 * MINUTE);
    await w.session.checkNow();
    await w.clock.advance(MINUTE);
    expect(w.pay('unclear').giveUp.possible).toBe(true);
  });
});

describe('one screen tells one story', () => {
  /** A computer that sleeps: its clock goes on, and no timer runs. */
  function sleeper(): { base: TestClock; clock: TestClock; sleep: (ms: number) => void } {
    const base = testClock();
    let ahead = 0;
    return { base, clock: { ...base, now: () => base.now() + ahead }, sleep: (ms) => void (ahead += ms) };
  }
  test('a transaction that Zcash shows after all is the payment again', async () => {
    const { w } = await sent();
    await w.clock.advance(3 * 60 * MINUTE);
    expect(w.pay('unclear').text).toContain('Public Zcash data does not know the transaction');
    w.zcashTx = only(TXID, BLOCK);
    expect(await giveUp(w)).toBe('GIVE_UP_ROUTE_SEEN');
    expect(w.pay('sent').txid).toBe(TXID);
  });
  test('when only the history of the address shows something, no words lead to a second payment', async () => {
    const { w } = await sent();
    await w.clock.advance(3 * 60 * MINUTE);
    w.history = history('HAS_HISTORY');
    expect(await giveUp(w)).toBe('GIVE_UP_ROUTE_SEEN');
    const p = w.pay('unclear');
    expect(p.seen.text).toContain('something was sent to the deposit address');
    expect(p.text).toMatch(/that was named for this payment, but something was seen for it\. Do not pay again\./);
    expect(p.giveUp.possible).toBe(false);
  });
  test('a wallet that says "did not go through" does not outweigh what the route has seen', async () => {
    const { w, answer } = await asked();
    await w.clock.advance(LIMITS.walletOverdueMs + 1000);
    w.status = says('PROCESSING');
    await w.clock.advance(MINUTE);
    answer.reject(notSynced());
    await settled();
    const p = w.pay('unclear');
    expect(p.seen.text).toContain('Do not pay again');
    expect(p.text).toContain('Do not pay again');
    expect(p.text).not.toContain('before you pay again');
  });
  test('"then pay again" and "Do not pay again now" do not stand next to each other when nobody can say whether it went out', async () => {
    const { w } = await expired();
    expect(w.pay('unclear').text).toMatch(/give the payment up here, then pay again\.$/);
    w.history = history('COULD_NOT_CHECK');
    w.bridge = async () => ({ moving: false, quietMs: LIMITS.bridgeQuietMs });
    await w.session.checkNow();
    await settled();
    const p = w.pay('unclear');
    expect(p.seen.text).toContain('Do not pay again now');
    expect(p.giveUp.why?.text).toContain('cannot be given up now');
    expect(p.text).toMatch(/because the offer of the route may have ended\.$/);
  });
  test('a tab whose reading has ended names the transaction of another tab, and says nothing against it', async () => {
    const shared = browser();
    const [a, b] = [world({ browser: shared }), world({ browser: shared })];
    const second = world({ browser: shared, clock: a.clock });
    b.session.stop();
    a.status = second.status = says('KNOWN_DEPOSIT_TX', TXID_2);
    a.zcashTx = second.zcashTx = fails;
    await a.ready();
    await a.session.pay();
    await a.clock.advance(LIMITS.trackLimitMs / 2);
    second.session.start();
    await a.clock.advance(LIMITS.trackLimitMs / 2 + MINUTE);
    expect(a.pay('sent').track).toMatchObject({ polling: false, route: { problem: ROUTE_SAYS.otherId() } });
    a.zcashTx = second.zcashTx = only(TXID_2, BLOCK);
    await a.clock.advance(2 * MINUTE);
    for (const w of [a, second]) expect(w.pay('sent')).toMatchObject({ txid: TXID_2, track: { route: { problem: null } } });
  });
  test('the limit of the reading is one of its own waits, not of the time that a computer slept', async () => {
    const { base, clock, sleep } = sleeper();
    const w = world({ clock });
    w.status = says('PROCESSING');
    w.seed([{ txid: TXID, source: 'wallet', sentAt: w.clock.now() - 1000 }]);
    w.session.start();
    await base.advance(MINUTE);
    const before = w.count('route.status');
    sleep(2 * 60 * MINUTE);
    await base.advance(MINUTE);
    expect(w.count('route.status')).toBeGreaterThan(before);
    expect(w.pay('sent').track).toMatchObject({ polling: true, stopped: null });
  });
  test('the wait before giving up can be read, also when the clock of the computer was set back', async () => {
    const { clock, sleep } = sleeper();
    const w = world({ clock });
    const answer = later<unknown>();
    w.send = () => answer.promise;
    await w.ready();
    void w.session.pay();
    await settled();
    sleep(-60 * MINUTE);
    answer.reject(notSynced());
    await settled();
    expect(w.pay('unclear').giveUp.why).toMatchObject({ code: 'GIVE_UP_WAIT', text: expect.not.stringMatching(/\d/) });
  });
  test('a slow answer of the route names the transaction of a payment that was given up, while the wallet has the next one', async () => {
    const { w } = await asked();
    await w.clock.advance(LIMITS.walletOverdueMs + NOIR_WAIT);
    const slow = later<unknown>();
    let isListed = false;
    let isFirst = true;
    w.status = async (to) => {
      if (to !== deposit(1)) return says('PENDING_DEPOSIT')();
      if (!isFirst) return says(isListed ? 'KNOWN_DEPOSIT_TX' : 'PENDING_DEPOSIT', ...(isListed ? [TXID] : []))();
      isFirst = false;
      return slow.promise;
    };
    void w.session.checkNow();
    await settled();
    expect(await w.session.giveUp(ANSWERS)).toBeNull();
    await settled();
    const second = later<unknown>();
    w.send = () => second.promise;
    void w.session.pay();
    await settled();
    expect(w.pay('wallet').depositAddress).toBe(deposit(2));
    isListed = true;
    slow.resolve(await says('KNOWN_DEPOSIT_TX', TXID)());
    await settled();
    // The payer reads of it before approving the second one, and the record has it.
    expect(w.pay('wallet').depositAddress).toBe(deposit(2));
    const first = { txid: TXID, depositAddress: deposit(1) };
    expect(w.snap().earlier).toMatchObject({ text: expect.stringContaining('decline it'), payments: [first] });
    expect(w.record()?.attempts[0]).toMatchObject({ ...first, ended: { why: 'gave-up' }, ids: [{ source: 'route' }] });
    second.resolve(TXID_2);
    await w.clock.advance(MINUTE);
    expect(w.pay('sent').txid).toBe(TXID_2);
    expect(w.snap().earlier?.payments).toMatchObject([first]);
  });
  test('the same with a store that keeps nothing: the payment at the wallet stays on the screen, and the earlier one next to it', async () => {
    const { w, answer } = await asked();
    await w.clock.advance(LIMITS.walletOverdueMs + NOIR_WAIT);
    expect(await w.session.giveUp(ANSWERS)).toBeNull();
    await settled();
    const second = later<unknown>();
    w.send = () => second.promise;
    void w.session.pay();
    await settled();
    w.storeSet = () => {
      throw new Error('synthetic: quota');
    };
    answer.resolve(TXID);
    await settled();
    expect(w.pay('wallet').depositAddress).toBe(deposit(2));
    expect(w.snap()).toMatchObject({ earlier: { payments: [{ txid: TXID }] }, storage: { code: 'STORAGE_COPY' } });
    second.resolve(TXID_2);
    await settled();
    expect(w.pay('sent').txid).toBe(TXID_2);
    w.storeSet = null;
    await w.clock.advance(MINUTE);
    expect(w.snap()).toMatchObject({ pay: { txid: TXID_2 }, earlier: { payments: [{ txid: TXID }] }, storage: null });
    expect(w.record()?.attempts.map((x) => x.txid)).toEqual([TXID, TXID_2]);
  });
  test('an earlier payment is found also when the next address was declined once before', async () => {
    const { w } = await asked();
    await w.clock.advance(LIMITS.walletOverdueMs + NOIR_WAIT);
    const slow = later<unknown>();
    let isFirst = true;
    w.status = async (to) => {
      if (to !== deposit(1)) return says('KNOWN_DEPOSIT_TX', TXID_2)();
      if (!isFirst) return says('PENDING_DEPOSIT')();
      isFirst = false;
      return slow.promise;
    };
    void w.session.checkNow();
    await settled();
    expect(await w.session.giveUp(ANSWERS)).toBeNull();
    await settled();
    w.send = async () => {
      throw DECLINE();
    };
    await w.session.pay();
    w.send = async () => TXID_2;
    await w.session.pay();
    expect(w.pay('sent').depositAddress).toBe(deposit(2));
    slow.resolve(await says('KNOWN_DEPOSIT_TX', TXID)());
    await w.clock.advance(MINUTE);
    expect(w.snap().earlier?.payments).toMatchObject([{ txid: TXID, depositAddress: deposit(1) }]);
  });
  test('a record that could not be read for a while is read again, and the screen says what it holds', async () => {
    const { w, next, answer } = await asked();
    await w.clock.advance(LIMITS.walletOverdueMs + NOIR_WAIT);
    expect(await w.session.giveUp(ANSWERS)).toBeNull();
    await settled();
    w.send = crashes;
    await w.session.pay();
    next.session.start();
    await settled();
    const { get } = next.ports.store;
    next.ports.store.get = () => {
      throw new Error('synthetic: storage is refused');
    };
    answer.resolve(TXID);
    await w.clock.advance(MINUTE);
    expect(next.snap()).toMatchObject({ pay: { at: 'unclear', depositAddress: deposit(2) }, storage: { code: 'STORAGE_UNREADABLE' }, earlier: null });
    next.ports.store.get = get;
    await w.clock.advance(LIMITS.otherTabMs);
    expect(next.snap()).toMatchObject({ pay: { at: 'unclear', depositAddress: deposit(2) }, storage: null, earlier: { payments: [{ txid: TXID }] } });
  });
  test.each([1, 2, 3, 4, 5, 6])('the store fails once, at reading %i of the record: the earlier payment is on the screen all the same', async (which) => {
    const { w, next, answer } = await asked();
    await w.clock.advance(LIMITS.walletOverdueMs + NOIR_WAIT);
    expect(await w.session.giveUp(ANSWERS)).toBeNull();
    await settled();
    w.send = crashes;
    await w.session.pay();
    answer.resolve(TXID);
    await settled();
    expect(w.record()?.attempts).toMatchObject([{ txid: TXID, ended: { why: 'gave-up' } }, { txid: null, ended: null }]);
    const { get } = next.ports.store;
    let readings = 0;
    next.ports.store.get = (key) => {
      const value = get(key);
      if (value?.includes('"attempts"') && ++readings === which) throw new Error('synthetic: storage is refused');
      return value;
    };
    next.session.start();
    await w.clock.advance(MINUTE);
    expect(readings).toBeGreaterThanOrEqual(which);
    expect(next.snap()).toMatchObject({ pay: { at: 'unclear', depositAddress: deposit(2) }, storage: null, earlier: { payments: [{ txid: TXID }] } });
  });
  test('an id of a payment that was given up is not called one that arrived', async () => {
    const { w, answer } = await asked();
    await w.clock.advance(LIMITS.walletOverdueMs + 1000);
    // The payer says that they declined it, so the wait does not count.
    expect(await w.session.giveUp({ ...ANSWERS, declinedMyself: true })).toBeNull();
    await settled();
    w.send = async () => TXID_2;
    await w.session.pay();
    answer.resolve(TXID);
    w.zcashTx = only(TXID_2, BLOCK, deposit(2));
    await w.clock.advance(24 * 60 * MINUTE);
    expect(w.snap().earlier).toMatchObject({ text: expect.stringContaining('If both payments arrive'), payments: [{ txid: TXID }] });
  });
});

describe('the route lists a transaction, and later lists nothing', () => {
  /** Both tabs know what the wallet named. The first one heard it from the route as well, until this minute. */
  async function twoTabs(until: number, status = 'KNOWN_DEPOSIT_TX'): Promise<{ a: World; b: World; views: string[] }> {
    const { w: a, next: b } = await sent((w) => (w.version = () => '2.3.0'));
    b.version = a.version;
    const begun = a.clock.now();
    a.zcashTx = b.zcashTx = async (id) => (id === TXID && a.clock.now() < begun + 2 * MINUTE ? pays(id) : null);
    a.status = b.status = async () => (a.clock.now() < begun + until * MINUTE ? says(status, TXID) : says('PENDING_DEPOSIT'))();
    await a.clock.advance((until + 1) * MINUTE);
    const views: string[] = [];
    b.session.subscribe(() => {
      const { at } = b.snap().pay;
      if (views.at(-1) !== at) views.push(at);
    });
    b.session.start();
    return { a, b, views };
  }
  test.each([2, 20])('5.6 two tabs come to the same end once, and the reading ends (listed for %i minutes)', async (until) => {
    const { a, b, views } = await twoTabs(until);
    await a.clock.advance(4 * 60 * MINUTE);
    expect(views.filter((x) => x === 'unclear')).toHaveLength(1);
    const asked = a.count('route.status') + b.count('route.status');
    await a.clock.advance(60 * MINUTE);
    expect(a.count('route.status') + b.count('route.status')).toBe(asked);
    for (const w of [a, b]) expect(w.pay('unclear').giveUp.possible).toBe(true);
  });
  test('M2 the tab that heard of it does not let it be given up before that time is over', async () => {
    const { a, b } = await twoTabs(20);
    await a.clock.advance(20 * MINUTE);
    b.pay('unclear');
    expect(await a.session.giveUp(ANSWERS)).toMatchObject({ code: 'GIVE_UP_ROUTE_SEEN' });
    await a.clock.advance(11 * MINUTE);
    expect(await a.session.giveUp(ANSWERS)).toBeNull();
  });
  test('M2 one that the route had begun to work with counts for good', async () => {
    const { a } = await twoTabs(2, 'PROCESSING');
    await a.clock.advance(24 * 60 * MINUTE);
    expect(a.pay('sent').txid).toBe(TXID);
  });
});

describe('the same address is asked for again after a decline', () => {
  /** How often the record is written while two pages are looked at once a minute. */
  async function writes(a: World, b: World): Promise<number> {
    let n = 0;
    const set = a.browser.data.set.bind(a.browser.data);
    a.browser.data.set = (k, v) => {
      if (k === a.key) n++;
      return set(k, v);
    };
    for (let i = 0; i < 10; i++) {
      for (const l of [...a.visibleListeners, ...b.visibleListeners]) l();
      await a.clock.advance(MINUTE);
    }
    return n;
  }
  async function declinedOnce(): Promise<{ a: World; b: World }> {
    const a = world();
    const b = anew(a);
    a.version = b.version = () => '2.3.0';
    a.send = async () => {
      throw DECLINE();
    };
    await a.ready();
    await a.session.pay();
    await a.clock.advance(MINUTE);
    return { a, b };
  }
  test('5.6 and paid: pages that only follow write nothing, and no note says that something could not be stored', async () => {
    const { a, b } = await declinedOnce();
    a.send = async () => TXID;
    await a.session.pay();
    expect(a.record()?.attempts.map((x) => [x.depositAddress, x.txid])).toEqual([[deposit(1), null], [deposit(1), TXID]]);
    a.status = b.status = says('KNOWN_DEPOSIT_TX', TXID);
    b.session.start();
    await a.clock.advance(MINUTE);
    expect(await writes(a, b)).toBe(0);
    a.storeSet = () => {
      throw new Error('synthetic: quota');
    };
    for (const l of a.visibleListeners) l();
    await settled();
    expect(a.snap().storage).toBeNull();
  });
  test('5.6 and given up, and the route names its transaction when the next one was sent: that is stored once', async () => {
    const { a, b } = await declinedOnce();
    a.send = crashes;
    await a.session.pay();
    await a.clock.advance(NOIR_WAIT);
    const slow = later<unknown>();
    let isFirst = true;
    a.status = async (to) => {
      if (to !== deposit(1)) return says('KNOWN_DEPOSIT_TX', TXID_2)();
      if (!isFirst) return says('PENDING_DEPOSIT')();
      isFirst = false;
      return slow.promise;
    };
    b.status = says('KNOWN_DEPOSIT_TX', TXID_2);
    void a.session.checkNow();
    await settled();
    expect(await a.session.giveUp(ANSWERS)).toBeNull();
    await settled();
    a.send = async () => TXID_2;
    await a.session.pay();
    slow.resolve(await says('KNOWN_DEPOSIT_TX', TXID)());
    b.session.start();
    await a.clock.advance(MINUTE);
    expect(a.record()?.attempts.map((x) => [x.ended?.why ?? null, x.txid])).toEqual([['declined', null], ['gave-up', TXID], [null, TXID_2]]);
    expect(await writes(a, b)).toBe(0);
  });
});
