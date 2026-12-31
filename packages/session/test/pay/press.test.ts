// The press and what it must never do (docs/SESSION.md sections 2 and 5.4).
import { RouteError } from '@zecpay/core';
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../../src/config.js';
import { settled } from '../clock.js';
import { DECLINE, MINE, MINUTE, OTHER, SHIELDED, TXID, TXID_2, browser, deposit, later, tAddress, walletError, world, type World } from './world.js';

const hash = (h: string): { hash: string } => ({ hash: h });
const pending = (list: unknown = []) => ({ status: 'PENDING_DEPOSIT', swapDetails: { originChainTxHashes: list } });

describe('a payment', () => {
  test('goes from one press to one wallet request, a stored transaction id and a receipt link', async () => {
    const w = world();
    await w.ready();
    expect(w.codes()).toEqual([]);
    await w.session.pay();
    const p = w.pay('sent');
    expect(p).toMatchObject({ txid: TXID, source: 'wallet', sentAt: w.clock.now(), zec: '0.05', depositAddress: deposit(1) });
    expect(p.receiptLink).toMatch(new RegExp(`^https://pay\\.example/r#v1\\.[\\w-]+\\.${deposit(1)}\\.${TXID}$`));
    expect(w.record()).toMatchObject({ v: 1, final: null, attempts: [{ depositAddress: deposit(1), zat: '5000000', ended: null, txid: TXID, ids: [{ txid: TXID, source: 'wallet', sentAt: w.clock.now(), zcash: null }] }] });
    expect(w.codes()).toEqual(['NOT_NOW']);
  });

  test('T2 the route is told of the transaction once, and only when Zcash has it in a block; a failure of that is no failure of the payment', async () => {
    const w = world();
    w.submit = async () => {
      throw new Error('synthetic');
    };
    await w.ready();
    await w.session.pay();
    await w.clock.advance(4 * LIMITS.pollMs);
    // An answer of the route is never the echo of an id that nobody else knows.
    expect(w.count('route.submit')).toBe(0);
    const shows = (height: number | null) => async (txid: string): Promise<unknown> => ({ txid, version: 6, height, blockTime: null, transparentInputs: 0, outputs: [{ address: deposit(1), valueZat: 5_000_000n }] });
    for (const answer of [async () => { throw new Error('synthetic'); }, shows(null)]) {
      w.zcashTx = answer;
      await w.clock.advance(4 * LIMITS.pollMs);
      expect(w.count('route.submit')).toBe(0);
    }
    w.zcashTx = shows(3_800_000);
    await w.clock.advance(10 * LIMITS.pollMs);
    expect([w.count('route.submit'), w.count(`route.submit ${TXID} ${deposit(1)}`)]).toEqual([1, 1]);
    expect(w.pay('sent').txid).toBe(TXID);
    expect(w.snap().storage).toBeNull();
  });

  test('takes a transaction id inside an object as well', async () => {
    const w = world();
    w.send = async () => ({ txid: TXID.toUpperCase() });
    await w.ready();
    await w.session.pay();
    expect(w.pay('sent').txid).toBe(TXID);
  });
});

describe('M1 one request per deposit address, stored first', () => {
  test('M1 two presses in the same tick give one wallet request', async () => {
    const w = world();
    await w.ready();
    await Promise.all([w.session.pay(), w.session.pay()]);
    expect(w.count('wallet.send')).toBe(1);
    expect(w.count('route.quote real')).toBe(1);
  });

  test('M1 the attempt is in the store, open, at the moment the wallet is asked', async () => {
    const w = world();
    let then: unknown = null;
    w.send = async () => ((then = w.record()), TXID);
    await w.ready();
    await w.session.pay();
    expect(then).toMatchObject({ attempts: [{ depositAddress: deposit(1), ended: null, ids: [], txid: null }] });
  });

  test('M1 a store that throws: the wallet is not asked', async () => {
    const w = world();
    await w.ready();
    w.storeSet = () => {
      throw new Error('quota');
    };
    await w.session.pay();
    expect(w.count('wallet.send')).toBe(0);
    expect(w.notice()).toBe('STORAGE_WRITE');
    expect(w.snap().storage?.code).toBe('STORAGE_WRITE');
    expect(w.codes()[0]).toBe('STORAGE');
  });

  test.each([
    ['nothing', () => null],
    ['another value', (v: string | null) => (v === null ? null : v.replace('5000000', '5000001'))],
  ])('M1 a store that gives back %s after the write: the wallet is not asked', async (_name, change) => {
    const w = world();
    await w.ready();
    w.storeGet = (_k, v) => change(v);
    await w.session.pay();
    expect(w.count('wallet.send')).toBe(0);
    expect(w.notice()).toBe('STORAGE_WRITE');
  });

  test('M1 a write that is kept but cannot be confirmed is taken back: the record never says that the wallet was asked', async () => {
    for (const earlier of [false, true]) {
      const w = world();
      if (earlier) w.seed([{ depositAddress: tAddress(60), ended: { at: 5, why: 'declined' } }]);
      await w.ready();
      let reads = 0;
      let wrote = false;
      w.storeSet = (k, v) => ((wrote = true), void w.browser.data.set(k, v));
      // The first read after the write fails, the later ones do not.
      w.storeGet = (_k, v) => {
        if (wrote && reads++ === 0) throw new Error('busy');
        return v;
      };
      await w.session.pay();
      expect(w.count('wallet.send')).toBe(0);
      expect(w.notice()).toBe('STORAGE_WRITE');
      expect(w.record()?.attempts.map((a) => a.depositAddress) ?? null).toEqual(earlier ? [tAddress(60)] : null);
    }
  });

  test('M1 and it is taken back later when the store cannot be read for a while: no page says that the wallet was asked', async () => {
    const w = world();
    const next = world({ browser: w.browser, clock: w.clock });
    await w.ready();
    w.storeSet = (k, v) => {
      w.browser.data.set(k, v);
      w.storeGet = () => {
        throw new Error('busy');
      };
    };
    await w.session.pay();
    expect(w.record()?.attempts).toHaveLength(1);
    // What the payer is told stays true meanwhile, also after a retry.
    for (const act of [() => {}, () => w.session.retry()]) {
      act();
      await w.clock.advance(3 * LIMITS.otherTabMs);
      expect([w.notice(), w.snap().storage?.code, w.count('wallet.send')]).toEqual(['STORAGE_WRITE', 'STORAGE_WRITE', 0]);
    }
    [w.storeSet, w.storeGet] = [null, null];
    await w.clock.advance(LIMITS.otherTabMs);
    expect(w.record()).toBeNull();
    next.session.start();
    await settled();
    next.pay('idle');
    // Then the request can be paid, with the same quote or another one.
    w.session.retry();
    await settled();
    await w.session.pay();
    expect(w.count('wallet.send')).toBe(1);
    w.pay('sent');
  });

  test('M1 after a refund was forgotten, the old deposit address is not used again', async () => {
    const w = world();
    w.status = async () => ({ status: 'REFUNDED', swapDetails: { originChainTxHashes: [hash(TXID)] } });
    await w.ready();
    await w.session.pay();
    await settled();
    expect(w.pay('sent').track.stage).toBe('refunded');
    expect(await w.session.forget()).toBe(true);
    await settled();
    expect(w.codes()).toEqual([]);
    // Nothing is stored about that address any more, and the route offers it once more.
    w.realQuotes = 0;
    await w.session.pay();
    expect(w.notice()).toBe('DEPOSIT_USED');
    expect(w.count('wallet.send')).toBe(1);
    w.send = async () => TXID_2;
    await w.session.pay();
    expect(w.pay('sent').depositAddress).toBe(deposit(2));
  });

  test('M1 a deposit address the route offers a second time is refused', async () => {
    const w = world();
    w.seed([{ depositAddress: deposit(1), ended: { at: 1, why: 'gave-up' } }]);
    await w.ready();
    await w.session.pay();
    expect(w.notice()).toBe('DEPOSIT_USED');
    expect(w.count('wallet.send')).toBe(0);
  });
});

describe('M2 how an attempt ends', () => {
  test('M2 a decline in the words of Noir Wallet ends it, and the same quote may be paid again', async () => {
    const w = world();
    w.send = async () => {
      throw DECLINE();
    };
    await w.ready();
    await w.session.pay();
    expect(w.notice()).toBe('DECLINED');
    expect(w.record()?.attempts).toMatchObject([{ ended: { why: 'declined', at: w.clock.now() }, txid: null }]);
    expect(w.codes()).toEqual([]);
    w.send = async () => TXID;
    await w.session.pay();
    expect(w.pay('sent').depositAddress).toBe(deposit(1));
    expect(w.count('route.quote real')).toBe(1);
    expect(w.record()?.attempts).toHaveLength(2);
  });

  test.each<[string, () => unknown]>([
    ['the near miss of a hardware wallet', () => walletError('User cancelled the transaction', -32603)],
    ['the decline text with another code', () => walletError('User rejected the transaction', 5000, 'UserRejectedError')],
    ['the decline text with more behind it', () => walletError('User rejected the transaction.', -32603)],
    ['the time limit of the wallet interface', () => walletError('Noir Wallet request timed out.', 4900)],
    ['an unknown status', () => walletError('Transaction status is not available yet. Check Activity before trying again.', -32603)],
    ['a thrown text', () => 'User rejected the transaction'],
    ['nothing at all', () => undefined],
    ['an error whose fields throw', () => Object.defineProperty({}, 'providerCode', { get: () => { throw new Error('trap'); } })],
  ])('M2 %s keeps the request locked', async (_name, error) => {
    const w = world();
    w.send = async () => {
      throw error();
    };
    await w.ready();
    await w.session.pay();
    w.pay('unclear');
    expect(w.record()?.attempts).toMatchObject([{ ended: null, txid: null }]);
    await w.session.pay();
    expect(w.count('wallet.send')).toBe(1);
    expect(w.codes()).toEqual(['NOT_NOW']);
  });

  test.each<[string, unknown]>([
    ['no answer', undefined],
    ['null', null],
    ['a text', 'sent'],
    ['a number', 7],
    ['an id of another length', 'ab'.repeat(31)],
    ['an object with a trap', Object.defineProperty({}, 'txid', { get: () => { throw new Error('trap'); } })],
  ])('M2 %s in place of a transaction id keeps the request locked', async (_name, answer) => {
    const w = world();
    w.send = async () => answer;
    await w.ready();
    await w.session.pay();
    expect(w.pay('unclear').text).toMatch(/no transaction id/);
    expect(w.record()?.attempts).toMatchObject([{ ended: null, txid: null }]);
  });

  test('M2 the id that an error names is shown, and not taken by itself', async () => {
    const w = world();
    w.send = async () => {
      throw walletError(`Transfer was partially submitted (1/2). ${'x'.repeat(90)} ${TXID_2}`, -32603);
    };
    await w.ready();
    await w.session.pay();
    expect(w.pay('unclear').text).toContain(TXID_2);
    expect(w.record()?.attempts[0]?.txid).toBeNull();
  });
});

describe('M3 the quote', () => {
  test('M3 no part of a quote is stored, and a new page load asks for a new one', async () => {
    const w = world();
    w.send = async () => {
      throw DECLINE();
    };
    await w.ready();
    await w.session.pay();
    w.session.stop();
    const stored = [...w.browser.data.values()].join();
    expect(stored).not.toMatch(/deadline|amountIn|quote/i);
    const next = world({ clock: w.clock, browser: w.browser });
    next.realQuotes = 1;
    await next.ready();
    await next.session.pay();
    expect(next.count('route.quote real')).toBe(1);
    expect(next.pay('sent').depositAddress).toBe(deposit(2));
  });

  test('M3 an older quote is not paid: after the age limit a new one is asked for', async () => {
    const w = world();
    w.send = async () => {
      throw DECLINE();
    };
    await w.ready();
    await w.session.pay();
    await w.clock.advance(LIMITS.realQuoteMaxAgeMs + 1000);
    await w.session.pay();
    expect(w.calls.filter((c) => c.startsWith('wallet.send'))).toEqual([`wallet.send ${deposit(1)} 0.05`, `wallet.send ${deposit(2)} 0.05`]);
  });

  test('M3 a kept quote is not used for another refund address', async () => {
    const w = world();
    w.send = async () => {
      throw DECLINE();
    };
    await w.ready();
    await w.session.pay();
    w.session.useRefundAddress(OTHER, true);
    await settled();
    await w.session.pay();
    expect(w.calls.filter((c) => c.startsWith('route.quote real'))).toEqual([`route.quote real ${MINE}`, `route.quote real ${OTHER}`]);
  });

  test('M3 another refund address during the press stops it: the quote was for the old one', async () => {
    const w = world();
    await w.ready();
    const max = later<unknown>();
    w.maximum = () => max.promise;
    const paying = w.session.pay();
    await settled();
    w.session.useRefundAddress(OTHER, true);
    await settled();
    max.resolve({ maxAmount: '1' });
    await paying;
    expect(w.count('wallet.send')).toBe(0);
    expect(w.record()).toBeNull();
    await settled();
    await w.session.pay();
    expect(w.calls.filter((c) => c.startsWith('route.quote real')).at(-1)).toBe(`route.quote real ${OTHER}`);
    w.pay('sent');
  });

  test.each<[string, (a: Record<string, any>) => unknown]>([
    ['another recipient', (a) => ({ ...a, quoteRequest: { ...a.quoteRequest, recipient: '0x2222222222222222222222222222222222222222' } })],
    ['no deposit address', (a) => ({ ...a, quote: { ...a.quote, depositAddress: undefined } })],
    ['a deposit memo', (a) => ({ ...a, quote: { ...a.quote, depositMemo: 'x' } })],
    ['a text', () => 'a text'],
    ['null', () => null],
  ])('M3 a real quote with %s is not paid', async (_name, change) => {
    const w = world();
    await w.ready();
    w.quoteChange = change;
    await w.session.pay();
    expect(w.notice()).toBe('QUOTE_REFUSED');
    expect(w.count('wallet.maximum')).toBe(0);
    expect(w.count('wallet.send')).toBe(0);
  });
});

describe('M4 what the wallet is handed', () => {
  test('M4 the amount is made from the integer, never the text of the route, and nothing else is passed', async () => {
    const w = world();
    const handed: unknown[] = [];
    w.send = async (a) => (handed.push(a), TXID);
    w.price = { dry: 4_321_000n, real: 4_321_000n };
    // The same value with zeros behind it: the library accepts it, the wallet must not get it.
    w.quoteChange = (a) => ({ ...a, quote: { ...a.quote, amountInFormatted: '0.04321000' } });
    await w.ready();
    await w.session.pay();
    expect(handed).toEqual([{ to: deposit(1), amount: '0.04321' }]);
  });
});

describe('M5 the price', () => {
  test('M5 up to 2 percent above the amount on the screen is paid without a question', async () => {
    const w = world();
    w.price = { dry: 5_000_000n, real: 5_100_000n };
    await w.ready();
    expect(w.snap().quote).toMatchObject({ at: 'shown', zec: '0.05', mostZec: '0.051' });
    await w.session.pay();
    expect(w.pay('sent').zec).toBe('0.051');
  });

  test('M5 above it the payer is asked, and only the accepted amount goes on', async () => {
    const w = world();
    w.price = { dry: 5_000_000n, real: 5_100_001n };
    await w.ready();
    await w.session.pay();
    expect(w.pay('ask-price')).toEqual({ at: 'ask-price', market: null, shownZec: '0.05', nowZec: '0.05100001', nowZat: 5_100_001n });
    expect(w.count('wallet.maximum')).toBe(0);
    await w.session.pay();
    w.pay('ask-price');
    await w.session.pay({ acceptZat: 5_100_000n });
    w.pay('ask-price');
    await w.session.pay({ acceptZat: 5_100_001n });
    expect(w.pay('sent').zec).toBe('0.05100001');
    expect(w.count('route.quote real')).toBe(1);
  });

  test('M5 more than 110 percent is refused, also when the payer had accepted it, and the amount is asked for again', async () => {
    const w = world();
    w.price = { dry: 5_000_000n, real: 5_500_001n };
    await w.ready();
    await w.session.pay({ acceptZat: 9_000_000n });
    expect(w.notice()).toBe('PRICE_MOVED');
    expect(w.count('wallet.send')).toBe(0);
    await settled();
    expect(w.count('route.quote dry')).toBe(2);
    expect(w.notice()).toBe('PRICE_MOVED');
  });

  test('M5 a kept quote above 110 percent of a newer, lower amount is not used', async () => {
    const w = world();
    w.send = async () => {
      throw DECLINE();
    };
    await w.ready();
    await w.session.pay();
    w.price = { dry: 4_000_000n, real: 4_000_000n };
    await w.session.refreshQuote();
    w.send = async () => TXID;
    await w.session.pay();
    expect(w.pay('sent').zec).toBe('0.04');
  });

  test('M5 the accepted price still counts after the question about the maximum', async () => {
    const w = world();
    w.price = { dry: 5_000_000n, real: 5_200_000n };
    w.maximum = async () => 'something';
    await w.ready();
    await w.session.pay();
    await w.session.pay({ acceptZat: w.pay('ask-price').nowZat });
    w.pay('ask-maximum');
    await w.session.pay({ acceptUnreadMaximum: true });
    expect(w.pay('sent').zec).toBe('0.052');
  });

  test('M5 an accepted price counts for that payment only: after a decline it is asked again', async () => {
    const w = world();
    w.price = { dry: 5_000_000n, real: 5_200_000n };
    w.send = async () => {
      throw DECLINE();
    };
    await w.ready();
    await w.session.pay();
    await w.session.pay({ acceptZat: 5_200_000n });
    expect(w.notice()).toBe('DECLINED');
    await w.session.pay();
    w.pay('ask-price');
    expect(w.count('wallet.send')).toBe(1);
  });

  test('M5 an answer to an older question does not change the amount while a press goes on', async () => {
    const w = world();
    await w.ready();
    const slow = later<void>();
    w.quoteChange = (a, req) => (req.dry ? slow.promise.then(() => a) : a);
    w.price = { dry: 6_000_000n, real: 5_100_000n };
    await w.clock.advance(LIMITS.quoteRefreshMs + 1000);
    const max = later<unknown>();
    w.maximum = () => max.promise;
    const paying = w.session.pay();
    await settled();
    slow.resolve();
    await settled();
    expect(w.snap().quote).toMatchObject({ zec: '0.05' });
    max.resolve({ maxAmount: '1' });
    await paying;
    w.pay('sent');
  });
});

describe('M6 an amount that already arrived', () => {
  test.each([
    ['waits at the invoice address', { paid: 0n, pending: 25n * 10n ** 18n }],
    ['is settled', { paid: 25n * 10n ** 18n, pending: 0n }],
    ['is part settled, part waiting', { paid: 10n * 10n ** 18n, pending: 15n * 10n ** 18n }],
  ])('M6 is not paid a second time when it %s', async (_name, came) => {
    const w = world();
    await w.ready();
    Object.assign(w.chain, came);
    await w.session.pay();
    expect(w.notice()).toBe('ALREADY_PAID');
    expect(w.snap().chain).toMatchObject({ at: 'blocked', why: { code: 'ALREADY_PAID' }, invoice: { covered: true } });
    expect(w.count('wallet.send')).toBe(0);
    expect(w.record()).toBeNull();
  });

  test('M6 a late answer to an earlier question counts as well', async () => {
    const w = world();
    const slow = later<void>();
    const { readContract } = w.ports.bnb;
    let questions = 0;
    w.ports.bnb.readContract = (async (a: never) => {
      const { functionName } = a as { functionName: string };
      if (functionName === 'aggregate3' && ++questions === 1) await slow.promise;
      return readContract(a);
    }) as typeof readContract;
    // No answer for a while: the payer presses "Try again", and the second question is answered first.
    await w.ready();
    w.session.retry();
    await settled();
    expect(w.snap().chain.at).toBe('ok');
    const account = later<void>();
    const { ports } = w;
    const ask = ports.wallet.account;
    ports.wallet.account = async () => {
      await account.promise;
      return ask();
    };
    const paying = w.session.pay();
    await settled();
    w.pay('preparing');
    w.chain.pending = w.terms.amount;
    slow.resolve();
    await settled();
    account.resolve();
    await paying;
    expect(w.notice()).toBe('ALREADY_PAID');
    expect(w.count('wallet.send')).toBe(0);
    expect(w.record()).toBeNull();
  });

  test('M6 BNB Chain that cannot be read stops the press', async () => {
    const w = world();
    await w.ready();
    w.chain.fails = true;
    await w.session.pay();
    expect(w.notice()).toBe('CHAIN_UNREAD');
    expect(w.count('wallet.send')).toBe(0);
    w.chain.fails = false;
    await w.session.pay();
    w.pay('sent');
  });
});

describe('M7 payments that were given up', () => {
  const givenUp = (w: World): void => w.seed([{ depositAddress: tAddress(50), ended: { at: w.clock.now(), why: 'gave-up' } }, { depositAddress: tAddress(51), ended: { at: w.clock.now(), why: 'declined' } }]);

  test('M7 the route is asked about each of them right before the wallet, and about no declined one', async () => {
    const w = world();
    givenUp(w);
    await w.ready();
    await w.session.pay();
    w.pay('sent');
    const asked = w.calls.filter((c) => c.startsWith('route.status') || c.startsWith('wallet.send'));
    expect(asked.slice(0, 2)).toEqual([`route.status ${tAddress(50)}`, `wallet.send ${deposit(1)} 0.05`]);
    expect(asked).not.toContain(`route.status ${tAddress(51)}`);
  });

  test('M7 a transaction seen there becomes the payment', async () => {
    const w = world();
    givenUp(w);
    w.status = async () => pending([hash(`0x${TXID_2.toUpperCase()}`)]);
    await w.ready();
    await w.session.pay();
    expect(w.pay('sent')).toMatchObject({ txid: TXID_2, source: 'route', sentAt: null, depositAddress: tAddress(50) });
    expect(w.count('wallet.send')).toBe(0);
    expect(w.record()?.attempts).toMatchObject([{ txid: TXID_2, ended: null }, { ended: { why: 'declined' } }]);
  });

  test('M7 something that cannot be read counts as seen: the payment is unclear again', async () => {
    const w = world();
    givenUp(w);
    w.status = async () => pending([7]);
    await w.ready();
    await w.session.pay();
    await settled();
    expect(w.pay('unclear')).toMatchObject({ depositAddress: tAddress(50), seen: { at: 'something' }, giveUp: { possible: false } });
    expect(w.count('wallet.send')).toBe(0);
    expect(w.record()?.attempts[0]).toMatchObject({ ended: null, txid: null });
  });

  test.each<[string, () => unknown]>([
    ['cannot be read', () => new Error('synthetic')],
    ['has no record of the address any more', () => new RouteError('HTTP', 'not found', 404)],
  ])('M7 a route that %s stops the press', async (_name, fails) => {
    const w = world();
    givenUp(w);
    w.status = async () => {
      throw fails();
    };
    await w.ready();
    await w.session.pay();
    expect(w.notice()).toBe('ROUTE_UNREAD');
    expect(w.count('wallet.send')).toBe(0);
  });
});

describe('M8 the account is asked for again', () => {
  test.each<[string, (w: World) => void, string, string]>([
    ['locked', (w) => (w.account = null), 'WALLET_LOCKED', 'found'],
    ['an error', (w) => (w.accountAnswer = async () => { throw new Error('busy'); }), 'WALLET_LOCKED', 'found'],
    ['no object', (w) => (w.accountAnswer = async () => 'yes'), 'WALLET_LOCKED', 'found'],
    ['another network', (w) => (w.account = { chainId: 'zcash:testnet', transparent: MINE, shielded: SHIELDED }), 'WALLET_NETWORK', 'wrong-network'],
    ['another account', (w) => (w.account = OTHER), 'ACCOUNT_CHANGED', 'connected'],
  ])('M8 %s: nothing is sent', async (_name, change, code, at) => {
    const w = world();
    await w.ready();
    change(w);
    await w.session.pay();
    expect(w.notice()).toBe(code);
    expect(w.snap().wallet.at).toBe(at);
    expect(w.count('wallet.send')).toBe(0);
    expect(w.record()).toBeNull();
  });

  test('M8 another account stops the press also when the refund goes to a typed address', async () => {
    const w = world();
    await w.ready();
    w.session.useRefundAddress(tAddress(9), true);
    await settled();
    w.account = OTHER;
    await w.session.pay();
    expect(w.notice()).toBe('ACCOUNT_CHANGED');
    expect(w.count('wallet.send')).toBe(0);
  });
});

describe('M9 time', () => {
  test('M9 nothing is sent with less than the margin before the expiry', async () => {
    const w = world({ expiresInMs: LIMITS.minSendMarginMs + 2 * MINUTE });
    await w.ready();
    expect(w.codes()).toEqual([]);
    await w.clock.advance(3 * MINUTE);
    expect(w.snap().time?.state).toBe('short');
    await w.session.pay();
    expect(w.notice()).toBe('TIME_SHORT');
    expect(w.count('route.quote real')).toBe(0);
  });

  test('M9 the margin is checked again after the last answer', async () => {
    const w = world({ expiresInMs: LIMITS.minSendMarginMs + 2 * MINUTE });
    await w.ready();
    w.accountAnswer = async () => {
      await w.clock.advance(3 * MINUTE);
      return { chainId: 'zcash:mainnet', transparent: MINE, shielded: SHIELDED };
    };
    await w.session.pay();
    expect(w.notice()).toBe('TIME_SHORT');
    expect(w.count('wallet.send')).toBe(0);
  });

  test('M9 the deadline of the quote counts as well', async () => {
    const w = world();
    await w.ready();
    w.quoteChange = (a) => ({ ...a, quote: { ...a.quote, deadline: new Date(w.clock.now() + LIMITS.minSendMarginMs - 1000).toISOString() } });
    await w.session.pay();
    expect(w.notice()).toBe('QUOTE_TIME');
    expect(w.count('wallet.send')).toBe(0);
  });

  test('M9 the deadline of the quote is checked again after the last answer', async () => {
    const w = world();
    await w.ready();
    w.quoteChange = (a) => ({ ...a, quote: { ...a.quote, deadline: new Date(w.clock.now() + LIMITS.minSendMarginMs + 2 * MINUTE).toISOString() } });
    w.accountAnswer = async () => {
      await w.clock.advance(3 * MINUTE);
      return { chainId: 'zcash:mainnet', transparent: MINE, shielded: SHIELDED };
    };
    await w.session.pay();
    expect(w.notice()).toBe('QUOTE_TIME');
    expect(w.count('wallet.send')).toBe(0);
  });

  test.each([1, -1])('M9 nothing is sent with a clock that is off by more than the limit (%i)', async (sign) => {
    const w = world();
    await w.ready();
    w.quoteChange = (a) => ({ ...a, timestamp: new Date(w.clock.now() + sign * (LIMITS.clockBlockMs + 1000)).toISOString() });
    await w.session.pay();
    expect(w.notice()).toBe('CLOCK');
    expect(w.count('wallet.send')).toBe(0);
    await w.session.refreshQuote();
    expect(w.codes()).toEqual(['CLOCK']);
  });
});

describe('M10 one tab at a time', () => {
  test('M10 every write of the record happens while the lock is held', async () => {
    const w = world();
    let phase = 0;
    w.send = async () => {
      if (phase++ === 0) throw DECLINE();
      return TXID;
    };
    await w.ready();
    await w.session.pay();
    await w.session.pay();
    w.chain.paid = w.terms.amount;
    w.status = async () => ({ status: 'SUCCESS', swapDetails: { originChainTxHashes: [{ hash: TXID }] } });
    await w.clock.advance(LIMITS.pollMs);
    expect(w.record()?.final).toBe('settled');
    await w.session.forget();
    expect(w.record()).toBeNull();
    expect(w.unlockedWrites).toBe(0);
  });

  test('M10 while another tab is at the wallet this one sends nothing and follows', async () => {
    const shared = browser();
    const a = world({ browser: shared });
    const b = world({ browser: shared, clock: a.clock });
    const answer = later<unknown>();
    a.send = () => answer.promise;
    await a.ready();
    await b.ready();
    void a.session.pay();
    await settled();
    a.pay('wallet');
    b.pay('other-tab');
    expect(b.codes()).toContain('OTHER_TAB');
    await b.session.pay();
    expect(b.count('wallet.send')).toBe(0);
    answer.resolve(TXID);
    await settled();
    expect(a.pay('sent').txid).toBe(TXID);
    expect(b.pay('sent').txid).toBe(TXID);
  });

  test('M10 a press while the lock is held ends in other-tab, and in idle again when the lock is free', async () => {
    const w = world();
    await w.ready();
    w.browser.held.add(w.key);
    await w.session.pay();
    w.pay('other-tab');
    expect(w.count('wallet.send')).toBe(0);
    await w.clock.advance(3000);
    w.pay('other-tab');
    w.browser.held.delete(w.key);
    await w.clock.advance(3000);
    expect(w.notice()).toBeNull();
  });

  test('M10 a payment another tab made since is found under the lock', async () => {
    const w = world();
    await w.ready();
    // Written without an event, as when the event is still on its way.
    w.seed([{ depositAddress: tAddress(77), txid: TXID_2, source: 'wallet', sentAt: 5 }]);
    const asked = w.count('wallet.account');
    await w.session.pay();
    expect(w.pay('sent')).toMatchObject({ txid: TXID_2, depositAddress: tAddress(77) });
    expect(w.count('wallet.send')).toBe(0);
    expect(w.count('wallet.account')).toBe(asked);
  });

  test('M10 what another tab stored during a press is on the screen when the press ends with a question', async () => {
    const w = world();
    await w.ready();
    const max = later<unknown>();
    w.maximum = () => max.promise;
    const paying = w.session.pay();
    await settled();
    w.seed([{ depositAddress: tAddress(77), txid: TXID_2, source: 'wallet', sentAt: 5 }]);
    w.browser.tabs.forEach((tell) => tell(w.key));
    max.resolve('something');
    await paying;
    expect(w.pay('sent').txid).toBe(TXID_2);
  });

  test('M10 a tab lock that fails: nothing is sent, and the work it had begun cannot send later', async () => {
    const w = world();
    await w.ready();
    const slow = later<void>();
    w.ports.tabs.run = async (_n, work) => {
      void slow.promise.then(work);
      throw new Error('the lock was stolen');
    };
    await w.session.pay();
    expect(w.notice()).toBe('UNEXPECTED');
    slow.resolve();
    await settled();
    expect(w.count('wallet.send')).toBe(0);
    expect(w.record()).toBeNull();
  });
});

describe('M12 the wallet has a payment request', () => {
  const others = (w: World): string[] => w.calls.slice(w.calls.findIndex((c) => c.startsWith('wallet.send')) + 1).filter((c) => c.startsWith('wallet.'));

  test('M12 no other request goes to it, whatever happens on the page', async () => {
    const w = world();
    const answer = later<unknown>();
    w.send = () => answer.promise;
    await w.ready();
    const paying = w.session.pay();
    await settled();
    w.walletListeners.forEach((l) => l());
    w.visibleListeners.forEach((l) => l());
    await w.session.connect();
    w.session.retry();
    await w.session.refreshQuote();
    await w.session.pay();
    await w.clock.advance(3 * MINUTE);
    expect(others(w)).toEqual([]);
    answer.reject(DECLINE());
    await paying;
    await settled();
    expect(others(w)).toContain('wallet.account');
  });

  test('M12 nor when another tab gave the payment up while the window of this one is still open', async () => {
    const shared = browser();
    const a = world({ browser: shared });
    const b = world({ browser: shared, clock: a.clock });
    b.realQuotes = a.realQuotes = 0;
    const answer = later<unknown>();
    a.send = () => answer.promise;
    await a.ready();
    b.session.start();
    void a.session.pay();
    await a.clock.advance(LIMITS.walletOverdueMs + 3000);
    b.pay('unclear');
    expect(await b.session.giveUp({ walletSynced: true, noActivity: true, balanceUnchanged: true, declinedMyself: true })).toBeNull();
    await settled();
    a.pay('idle');
    // The screen knows it before a press.
    expect(a.snap().walletBusy).toBe(true);
    expect(a.codes()).toEqual(['WALLET_BUSY']);
    a.walletListeners.forEach((l) => l());
    a.visibleListeners.forEach((l) => l());
    await a.session.refreshQuote();
    await a.session.pay();
    await a.clock.advance(5000);
    expect(a.notice()).toBe('WALLET_BUSY');
    expect(others(a)).toEqual([]);
    a.send = async () => TXID;
    answer.reject(DECLINE());
    await settled();
    expect(others(a)).toContain('wallet.account');
    expect(a.snap().walletBusy).toBe(false);
    expect(a.codes()).toEqual([]);
    await a.session.pay();
    expect(a.pay('sent').depositAddress).toBe(deposit(2));
  });

  test('M12 nor when the data of the browser is cleared while the window is still open', async () => {
    const w = world();
    const answer = later<unknown>();
    w.send = () => answer.promise;
    await w.ready();
    void w.session.pay();
    await w.clock.advance(LIMITS.walletOverdueMs + 1000);
    w.browser.data.clear();
    w.browser.tabs.forEach((tell) => tell(null));
    w.walletListeners.forEach((l) => l());
    await w.clock.advance(5000);
    w.pay('unclear');
    await w.session.pay();
    expect(others(w)).toEqual([]);
    answer.resolve(TXID);
    await settled();
    expect(w.pay('sent').txid).toBe(TXID);
    expect(w.record()?.attempts).toMatchObject([{ depositAddress: deposit(1), txid: TXID }]);
  });

  test('M12 nor while an overdue answer is still awaited, nor from a page that finds an open attempt', async () => {
    const w = world();
    w.send = () => later<unknown>().promise;
    await w.ready();
    void w.session.pay();
    await w.clock.advance(LIMITS.walletOverdueMs + 1000);
    w.pay('unclear');
    w.walletListeners.forEach((l) => l());
    w.session.retry();
    await settled();
    expect(others(w)).toEqual([]);

    const reloaded = world();
    reloaded.seed([{}]);
    reloaded.session.start();
    await reloaded.clock.advance(5000);
    reloaded.pay('unclear');
    expect(reloaded.calls.filter((c) => c.startsWith('wallet.'))).toEqual([]);
  });

  test('M12 nor before the stored record says whether the payment needs the wallet', async () => {
    const w = world();
    w.seed([{}]);
    const held = later<boolean>();
    w.ports.tabs.isHeld = () => held.promise;
    w.session.start();
    w.walletListeners.forEach((l) => l());
    w.visibleListeners.forEach((l) => l());
    await settled();
    held.resolve(false);
    await settled();
    w.pay('unclear');
    expect(w.calls.filter((c) => c.startsWith('wallet.'))).toEqual([]);
  });
});

describe('the answers a press can end with', () => {
  test('too little in the wallet', async () => {
    const w = world();
    w.maximum = async () => ({ maxAmount: '0.04999999' });
    await w.ready();
    await w.session.pay();
    expect(w.notice()).toBe('NOT_ENOUGH');
    expect(w.count('wallet.send')).toBe(0);
  });

  test.each<[string, () => Promise<unknown>]>([
    ['an error', async () => { throw new Error('no'); }],
    ['no object', async () => null],
    ['a number that could be zatoshi', async () => ({ maxAmount: '5000000' })],
  ])('a maximum that cannot be read (%s) is a question', async (_name, maximum) => {
    const w = world();
    w.maximum = maximum;
    await w.ready();
    await w.session.pay();
    w.pay('ask-maximum');
    expect(w.count('wallet.send')).toBe(0);
    await w.session.pay({ acceptUnreadMaximum: true });
    w.pay('sent');
  });

  test('a blocker changes nothing but the notice', async () => {
    const w = world();
    w.session.start();
    await settled();
    const before = w.snap();
    await w.session.pay();
    const { pay, ...rest } = w.snap();
    const { pay: _old, ...same } = before;
    expect(pay).toEqual({ at: 'idle', notice: before.blockers[0] });
    expect(rest).toEqual(same);
    expect(w.count('route.quote')).toBe(0);
  });

  test('a session that was stopped before the wallet is asked does not ask it', async () => {
    const w = world();
    await w.ready();
    const max = later<unknown>();
    w.maximum = () => max.promise;
    const paying = w.session.pay();
    await settled();
    w.session.stop();
    max.resolve({ maxAmount: '1' });
    await paying;
    expect(w.count('wallet.send')).toBe(0);
    expect(w.record()).toBeNull();
  });

  test.each([
    ['for the tab lock', 0],
    ['for BNB Chain', 1],
  ])('a session that was stopped while the last check waits %s asks nobody after that', async (_, answers) => {
    const w = world();
    await w.ready();
    const wait = later<void>();
    const { run } = w.ports.tabs;
    const read = w.ports.bnb.readContract;
    if (answers === 0) w.ports.tabs.run = async (name, work) => (await wait.promise, run(name, work));
    const paying = w.session.pay();
    if (answers === 1) Object.assign(w.ports.bnb, { readContract: async (a: never) => (await wait.promise, read(a)) });
    await settled();
    expect(w.pay('preparing').doing).toBe('last-check');
    w.session.stop();
    const asked = w.calls.length;
    wait.resolve();
    await paying;
    expect(w.calls.slice(asked).filter((c) => !c.startsWith('bnb.'))).toEqual([]);
    expect(w.calls.length - asked).toBe(answers);
    expect(w.pay('idle').notice).toBeNull();
  });

  test('terms that are taken back during the press stop it', async () => {
    const w = world();
    await w.ready();
    const max = later<unknown>();
    w.maximum = () => max.promise;
    const paying = w.session.pay();
    await settled();
    w.session.acceptTerms(false);
    max.resolve({ maxAmount: '1' });
    await paying;
    expect(w.notice()).toBe('TERMS');
    expect(w.count('wallet.send')).toBe(0);
  });
});
