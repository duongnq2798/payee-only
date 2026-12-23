// The transaction ids of a payment (docs/SESSION.md sections 5.5 and 5.6). The wallet names one, the payer can type one,
// the route can list one, and Noir Wallet 2.3.0 can send a payment that expired once more, as another transaction, without
// telling the page. Whatever was named is kept, and whatever Zcash has shown stays known: an id that is dropped or
// forgotten is how a request gets paid twice.
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../../src/config.js';
import type { Ports } from '../../src/ports.js';
import { ROUTE_SAYS } from '../../src/texts.js';
import { settled, testClock, type TestClock } from '../clock.js';
import { DECLINE, MINUTE, TXID, TXID_2, deposit, later, tAddress, walletError, world, type World } from './world.js';

const ANSWERS = { walletSynced: true, noActivity: true, balanceUnchanged: true };
/** How long a transaction of the other wallets can be mined, and with it the wait before giving up. */
const WAIT = LIMITS.unclearWaitOtherMs;
/** The same for Noir Wallet 2.3.0. */
const NOIR_WAIT = LIMITS.unclearWaitMs;

const says = (status: string, ...listed: string[]) => async (): Promise<unknown> => ({ status, swapDetails: { originChainTxHashes: listed.map((hash) => ({ hash })) } });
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
