// The checks that stand beside the route's own word: its signature on a quote, the price outside of it, a second node of
// BNB Chain, and whether its record is about this payment (docs/SESSION.md sections 5.4 and 5.6).
import { USDT_BNB } from '@zecpay/core';
import { parseUnits } from 'viem';
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../../src/config.js';
import { settled } from '../clock.js';
import { DECLINE, MINE, MINUTE, TXID, deposit, later, recordOf, tAddress, walletError, world, type World } from './world.js';

const REFUND_LATER = 'could not be checked, so nothing was sent.';
const noticeText = (w: World): string => {
  const p = w.snap().pay;
  return p.at === 'idle' ? (p.notice?.text ?? '') : `at ${p.at}`;
};
const listed = (w: World, status: string, quoteRequest = {}) => async (a: string): Promise<unknown> =>
  recordOf(w, a, { status, swapDetails: { originChainTxHashes: [{ hash: TXID, explorerUrl: '' }] } }, quoteRequest);
/** A payment that was sent, and the first answers about it. */
async function sent(change: (w: World) => void = () => {}): Promise<World> {
  const w = world();
  await w.ready();
  change(w);
  await w.session.pay();
  await settled();
  w.pay('sent');
  return w;
}

describe('M14 the signature of the route', () => {
  test('M14 a real quote that was changed after it was signed asks no wallet and stores nothing', async () => {
    const w = world();
    const signed = new Set<string>();
    w.quoteChange = (answer, req) => {
      signed.add(JSON.stringify(answer));
      return req.dry ? answer : { ...answer, quote: { ...answer.quote, depositAddress: tAddress(99) } };
    };
    w.signature = async (answer) => (signed.has(JSON.stringify(answer)) ? 'valid' : 'invalid');
    await w.ready();
    await w.session.pay();
    expect(w.notice()).toBe('QUOTE_SIGNATURE');
    expect(noticeText(w)).toContain(REFUND_LATER);
    expect([w.count('wallet.send'), w.count('wallet.maximum'), w.record()]).toEqual([0, 0, null]);
  });

  test.each(['invalid', 'missing', 'malformed', 'unsupported', undefined, null, true, 'VALID'])('M14 %s is not valid: nothing is sent', async (said) => {
    const w = world();
    await w.ready();
    w.signature = async () => said;
    await w.session.pay();
    expect(w.notice()).toBe('QUOTE_SIGNATURE');
    expect(noticeText(w)).toContain(REFUND_LATER);
    expect(/too old/.test(noticeText(w))).toBe(said === 'unsupported');
    expect(w.count('wallet.send')).toBe(0);
    // The next press asks for a new quote.
    w.signature = async () => 'valid';
    await w.session.pay();
    expect(w.count('route.quote real')).toBe(2);
    w.pay('sent');
  });
  test('M14 a check that fails is no valid signature', async () => {
    const w = world();
    await w.ready();
    w.signature = async () => Promise.reject(new Error('synthetic'));
    await w.session.pay();
    expect(w.notice()).toBe('QUOTE_SIGNATURE');
    expect(w.count('wallet.send')).toBe(0);
  });

  test('a dry quote stops the way only when its signature is wrong', async () => {
    for (const said of ['missing', 'malformed', 'valid']) {
      const w = world();
      w.signature = async () => said;
      await w.ready();
      expect([said, w.snap().quote.at, w.codes()]).toEqual([said, 'shown', []]);
    }
    const w = world();
    w.signature = async () => 'invalid';
    await w.ready();
    expect(w.snap().quote).toMatchObject({ at: 'refused', why: 'unsafe', smallest: null });
    expect(w.codes()).toEqual(['QUOTE_REFUSED']);
    await w.session.pay();
    expect(w.count('route.quote real')).toBe(0);
  });

  test('M14 a browser that cannot check signatures hears it before it connects anything to a payment, and not at the press', async () => {
    const w = world();
    w.signature = async () => 'unsupported';
    await w.ready();
    expect(w.snap().quote).toMatchObject({ at: 'refused', why: 'unsafe', text: expect.stringContaining('This browser is too old') as string });
    expect(w.codes()).toEqual(['QUOTE_REFUSED']);
  });

  test('F6: a signed quote without a time in it is refused', async () => {
    const w = world();
    await w.ready();
    w.quoteChange = ({ timestamp: _, ...answer }) => answer;
    await w.session.pay();
    expect(w.notice()).toBe('QUOTE_REFUSED');
    expect(noticeText(w)).toContain('TIMESTAMP');
    expect(w.count('wallet.send')).toBe(0);
  });
});

describe('M15 the price outside the route', () => {
  /** 25 USDT for 0.05 ZEC are 500 USDT for one. */
  const at = (over: number): number => 500 * over;
  test('M15 more than 5 percent above the pools: the payer is asked once more, with both numbers', async () => {
    const w = world();
    w.pools = [at(1.1), at(1.1), at(1.1)];
    await w.ready();
    await w.session.pay();
    const q = w.pay('ask-price');
    expect(q).toMatchObject({ nowZat: 5_000_000n, shownZec: '0.05', nowZec: '0.05' });
    expect(q.market?.zec).toMatch(/^0\.0454\d+$/);
    expect(q.market?.percent).toBe(10);
    expect(w.count('wallet.send')).toBe(0);
    await w.session.pay({ acceptZat: q.nowZat });
    w.pay('sent');
    expect(w.count('route.quote real')).toBe(1);
  });
  test('the usual cost of the route asks nothing', async () => {
    const w = world();
    w.pools = [at(1.022), at(1.049), at(1.03)];
    await w.ready();
    await w.session.pay();
    w.pay('sent');
  });
  test('the median counts, so one pool alone decides nothing', async () => {
    for (const pools of [[at(1.02), at(9), at(1.02)], [at(9), null, null], [null, null, null]]) {
      const w = world();
      w.pools = pools;
      await w.ready();
      await w.session.pay();
      w.pay('sent');
    }
    const w = world();
    w.pools = [at(1.2), null, at(1.2)];
    await w.ready();
    await w.session.pay();
    expect(w.pay('ask-price').market?.percent).toBe(20);
  });
  test('one question for both reasons', async () => {
    const w = world();
    w.pools = [at(1), at(1), at(1)];
    await w.ready();
    w.price.real = 5_400_000n;
    await w.session.pay();
    const q = w.pay('ask-price');
    expect(q).toMatchObject({ shownZec: '0.05', nowZat: 5_400_000n, market: { percent: 8 } });
    await w.session.pay({ acceptZat: q.nowZat });
    w.pay('sent');
  });
  test('M5 a yes to one amount is no yes to a higher one, also when nothing else would ask', async () => {
    const w = world();
    w.pools = [at(1.2), at(1.2), null];
    await w.ready();
    await w.session.pay();
    const first = w.pay('ask-price');
    expect(first).toMatchObject({ nowZat: 5_000_000n, market: { percent: 20 } });
    // The payer reads for so long that the quote is too old. The new one is 2 percent higher, and the pools say nothing now.
    await w.clock.advance(LIMITS.realQuoteMaxAgeMs + 1000);
    w.pools = [null, null, null];
    w.price.real = 5_100_000n;
    await w.session.pay({ acceptZat: first.nowZat });
    const second = w.pay('ask-price');
    expect(second).toMatchObject({ shownZec: '0.05', nowZec: '0.051', nowZat: 5_100_000n, market: null });
    expect(w.count('wallet.send')).toBe(0);
    await w.session.pay({ acceptZat: second.nowZat });
    w.pay('sent');
  });
  test('an average that no pool can have is no price', async () => {
    for (const tick of [7_000_000n, -7_000_000n, 887_273n]) {
      const w = world();
      const read = w.ports.bnb.readContract;
      (w.ports.bnb as { readContract: unknown }).readContract = async (a: { functionName: string }) => (a.functionName === 'observe' ? [[0n, tick * 1800n]] : read(a as never));
      await w.ready();
      w.price.real = 5_200_000n;
      await w.session.pay();
      expect(w.pay('ask-price').market).toBeNull();
    }
  });
  test('only the amount on the screen changed: no word about a price outside', async () => {
    const w = world();
    await w.ready();
    w.price.real = 5_400_000n;
    await w.session.pay();
    expect(w.pay('ask-price').market).toBeNull();
  });
  test('pools that never answer block nothing', async () => {
    const w = world();
    const read = w.ports.bnb.readContract;
    (w.ports.bnb as { readContract: unknown }).readContract = (a: { functionName: string }) => (a.functionName === 'observe' ? new Promise(() => {}) : read(a as never));
    await w.ready();
    void w.session.pay();
    await settled();
    w.pay('preparing');
    await w.clock.advance(LIMITS.sideAnswerMs + 1000);
    w.pay('sent');
  });
  test('an answer that is no average is no price', async () => {
    for (const answer of [null, [], [[1n]], [['x', 'y']], [[0n, 1n << 60n]], 7]) {
      const w = world();
      const read = w.ports.bnb.readContract;
      (w.ports.bnb as { readContract: unknown }).readContract = async (a: { functionName: string }) => (a.functionName === 'observe' ? answer : read(a as never));
      await w.ready();
      await w.session.pay();
      w.pay('sent');
    }
  });
});

describe('M6 a second node before the wallet is asked', () => {
  const amount = parseUnits('25', 18);
  test('M6 the second operator says that it is paid, the first one does not: nothing is sent', async () => {
    for (const second of [{ paid: amount }, { pending: amount }, { paid: amount - 1n, pending: 1n }]) {
      const w = world();
      await w.ready();
      Object.assign(w.second, second);
      await w.session.pay();
      // The first one says "open", and the page shows that: it must not say that nothing is left to pay.
      expect(w.notice()).toBe('NODES_DIFFER');
      expect([w.count('wallet.send'), w.record()]).toEqual([0, null]);
    }
  });
  test('M6 both say that it is paid, or the first one alone: that is what the payer reads', async () => {
    for (const second of [{ paid: amount }, {}]) {
      const w = world();
      await w.ready();
      Object.assign(w.second, second);
      w.chain.paid = amount;
      await w.session.pay();
      expect([w.notice(), w.count('wallet.send')]).toEqual(['ALREADY_PAID', 0]);
    }
  });
  test.each([
    ['fails', (w: World) => void (w.second.fails = true)],
    ['is on another chain', (w: World) => void Object.assign(w.second, { id: 1, paid: amount })],
    ['answers with something else', (w: World) => void Object.assign(w.second, { paid: 'x' })],
    ['has less than the amount', (w: World) => void Object.assign(w.second, { paid: amount - 1n })],
  ])('it %s: the first one decides', async (_name, change) => {
    const w = world();
    await w.ready();
    change(w);
    await w.session.pay();
    w.pay('sent');
  });
  test('it never answers: the press goes on after a moment', async () => {
    const w = world();
    (w.ports.secondNode as { readContract: unknown }).readContract = () => new Promise(() => {});
    await w.ready();
    void w.session.pay();
    await settled();
    expect(w.pay('preparing').doing).toBe('last-check');
    await w.clock.advance(LIMITS.sideAnswerMs + 1000);
    w.pay('sent');
  });
  test('P4 it is asked once, in the press, and hears the id and the address of the request, nothing else of the terms', async () => {
    const w = world();
    await w.ready();
    expect(w.second.args).toEqual([]);
    await w.session.pay();
    w.pay('sent');
    const { factory } = (await import('./world.js')).DEPLOYMENT;
    expect(w.second.args).toHaveLength(2);
    expect(w.second.args).toEqual(expect.arrayContaining([[factory, 'invoices', w.facts.invoiceId], [USDT_BNB, 'balanceOf', w.facts.invoiceAddress]]));
  });
});

describe('T2 a record of the route that is about another payment', () => {
  const others: Array<[string, Record<string, unknown>]> = [
    ['another recipient', { recipient: `0x${'22'.repeat(20)}` }],
    ['another amount', { amount: '1' }],
    ['a dry quote', { dry: true }],
  ];
  test.each(others)('%s: it says nothing about this one', async (_name, quoteRequest) => {
    const w = await sent();
    w.status = listed(w, 'REFUNDED', { ...quoteRequest, refundTo: tAddress(77) });
    await w.session.checkNow();
    const { track } = w.pay('sent');
    expect(track).toMatchObject({ stage: 'sent', route: { state: 'PENDING_DEPOSIT', refundTo: null } });
    expect(track.route.problem).toContain('another payment');
    expect(await w.session.forget()).toBe(false);
  });
  test('another deposit address', async () => {
    const w = await sent();
    w.status = async () => recordOf(w, tAddress(88), { status: 'SUCCESS' });
    await w.session.checkNow();
    expect(w.pay('sent').track).toMatchObject({ stage: 'sent', route: { state: 'PENDING_DEPOSIT', problem: expect.stringContaining('another payment') as string } });
  });
  test('it never clears a payment: an unclear one cannot be given up', async () => {
    const w = world();
    await w.ready();
    w.send = async () => Promise.reject(walletError('what', 1));
    w.status = async (a) => recordOf(w, a, {}, { amount: '7' });
    await w.session.pay();
    await w.clock.advance(100 * MINUTE);
    expect(w.pay('unclear').seen).toMatchObject({ at: 'something', readable: false });
    expect((await w.session.giveUp({ walletSynced: true, noActivity: true, balanceUnchanged: true, declinedMyself: true }))?.code).toBe('GIVE_UP_ROUTE_SEEN');
  });
  test('a record without its quote still counts, and names no refund address', async () => {
    const w = await sent();
    w.status = async () => ({ status: 'PROCESSING', swapDetails: {}, quoteResponse: { quoteRequest: { refundTo: MINE } } });
    await w.session.checkNow();
    expect(w.pay('sent').track).toMatchObject({ stage: 'converting', route: { refundTo: null, problem: null } });
  });
});

describe('forget asks the route once more', () => {
  test.each(['REFUNDED', 'FAILED'])('%s, and then it goes on after all: the payment is followed again', async (end) => {
    const w = await sent();
    w.status = listed(w, end);
    await w.session.checkNow();
    expect(w.record()?.final).toBe(end.toLowerCase());
    w.status = listed(w, 'PROCESSING');
    expect(await w.session.forget()).toBe(false);
    expect(w.pay('sent').track).toMatchObject({ stage: 'converting', polling: true, stopped: null });
    expect(w.record()).toMatchObject({ final: null, attempts: [{ depositAddress: deposit(1), txid: TXID }] });
    // It arrives, and that is told.
    w.status = listed(w, 'SUCCESS');
    w.chain.paid = w.terms.amount;
    await w.clock.advance(2 * LIMITS.pollMs);
    expect(w.pay('sent').track.stage).toBe('settled');
  });
  test('one end becomes the other', async () => {
    const w = await sent();
    w.status = listed(w, 'FAILED');
    await w.session.checkNow();
    w.status = listed(w, 'REFUNDED');
    expect(await w.session.forget()).toBe(true);
    expect(w.record()).toBeNull();
  });
  test.each([
    ['it cannot be read', () => async (): Promise<unknown> => Promise.reject(new Error('synthetic'))],
    ['its record is about another payment', (w: World) => listed(w, 'REFUNDED', { amount: '1' })],
  ])('%s: the payment stays on the screen', async (_name, status) => {
    const w = await sent();
    w.status = listed(w, 'REFUNDED');
    await w.session.checkNow();
    w.status = status(w);
    expect(await w.session.forget()).toBe(false);
    const { track } = w.pay('sent');
    expect(track.stage).toBe('refunded');
    expect(track.error ?? track.route.problem).toEqual(expect.any(String));
    expect(w.record()?.final).toBe('refunded');
    w.status = listed(w, 'REFUNDED');
    expect(await w.session.forget()).toBe(true);
  });
  test('a payment that arrived is removed without a question', async () => {
    const w = await sent();
    w.status = listed(w, 'SUCCESS');
    w.chain.paid = w.terms.amount;
    await w.session.checkNow();
    const asked = w.count('route.status');
    expect(await w.session.forget()).toBe(true);
    expect(w.count('route.status')).toBe(asked);
  });
});

describe('notes beside a payment', () => {
  const tx = (zat: bigint) => async (txid: string): Promise<unknown> => ({ txid, version: 6, height: 10, blockTime: 1, transparentInputs: 0, outputs: [{ address: deposit(1), valueZat: zat }] });
  const notes = (w: World) => w.pay('sent').track.notes;
  test('Zcash shows less than the route asked for', async () => {
    const w = await sent((x) => (x.zcashTx = tx(2_000_000n)));
    expect(notes(w)).toEqual([{ code: 'PAID_LESS', text: expect.stringContaining('This transaction pays 0.02\u00a0ZEC, the route asked for 0.05\u00a0ZEC. The route may send it back.') as string }]);
    expect(notes(w)[0]?.text).toContain('new request');
    w.status = listed(w, 'INCOMPLETE_DEPOSIT');
    await w.session.checkNow();
    expect([w.pay('sent').track.stage, notes(w).length]).toEqual(['short', 1]);
    w.status = listed(w, 'REFUNDED');
    await w.session.checkNow();
    expect(notes(w)).toEqual([]);
  });
  test('the whole amount, more, or several transactions: no such note', async () => {
    for (const zat of [5_000_000n, 6_000_000n]) expect(notes(await sent((x) => (x.zcashTx = tx(zat))))).toEqual([]);
    const w = await sent((x) => {
      x.zcashTx = tx(2_000_000n);
      x.status = async (a) => recordOf(x, a, { status: 'KNOWN_DEPOSIT_TX', swapDetails: { originChainTxHashes: [TXID, 'ef'.repeat(32)].map((hash) => ({ hash, explorerUrl: '' })) } });
    });
    expect(notes(w)).toEqual([]);
  });
  test('the payee got more than was asked', async () => {
    const w = await sent();
    w.status = listed(w, 'SUCCESS');
    w.chain.paid = 2n * w.terms.amount;
    await w.session.checkNow();
    expect(notes(w)).toEqual([{ code: 'PAID_MORE', text: 'The payee got 50.00\u00a0USDT, the request asked for 25.00\u00a0USDT. Ask the payee about the difference.' }]);
    const x = await sent();
    x.status = listed(x, 'SUCCESS');
    x.chain.paid = x.terms.amount;
    await x.session.checkNow();
    expect(notes(x)).toEqual([]);
  });
  test('dust that a stranger sent to the address of the request is no difference to ask about', async () => {
    const cent = parseUnits('0.01', 18);
    for (const [more, noted] of [[1n, 0], [cent - 1n, 0], [cent, 1], [100n * cent, 1]] as const) {
      const w = await sent();
      w.chain.pending = w.terms.amount + more;
      await w.session.checkNow();
      expect([more, notes(w).length]).toEqual([more, noted]);
    }
  });
  test('more has arrived and is not settled yet: nobody says that the payee got it', async () => {
    const w = await sent();
    w.chain.pending = 2n * w.terms.amount;
    await w.session.checkNow();
    expect(notes(w)[0]).toMatchObject({ code: 'PAID_MORE', text: expect.stringMatching(/^This request received 50\.00.USDT, and it asked for 25\.00.USDT\./) as string });
  });
});

describe('P6 what the page knows of the refund address by itself', () => {
  const holds = (available: string, transparent: string) => async (): Promise<unknown> => ({ available, shielded: available, transparent });
  test('the wallet has transparent funds: its address has a history, whatever an index says', async () => {
    const w = world();
    w.balance = holds('1.5', '0.3');
    await w.ready();
    expect(w.snap().refund).toMatchObject({ address: MINE, history: { at: 'known', outcome: 'HAS_HISTORY' }, accepted: false });
    expect(w.codes()).toEqual(['HISTORY_ACCEPT']);
    w.session.acceptHistory(true);
    await w.session.pay();
    w.pay('sent');
  });
  test('funds came and were shielded from here after the address was looked up: that has to be accepted', async () => {
    const w = world();
    w.balance = holds('0', '0');
    await w.ready();
    expect(w.snap().refund.history).toMatchObject({ outcome: 'NO_HISTORY_SEEN' });
    // An acceptance of before is none of this.
    w.session.acceptHistory(true);
    w.balance = holds('0', '1.5');
    w.walletListeners.forEach((l) => l());
    await settled();
    expect(w.snap().wallet).toMatchObject({ enough: 'after-shielding' });
    await w.session.shield();
    w.balance = holds('1.4', '0');
    await w.clock.advance(LIMITS.shieldAgainMs + 1000);
    expect(w.snap().wallet).toMatchObject({ enough: 'yes' });
    expect(w.codes()).toEqual(['HISTORY_ACCEPT']);
    await w.session.pay();
    expect([w.notice(), w.count('wallet.send')]).toEqual(['HISTORY_ACCEPT', 0]);
    // Another address and back again changes nothing of it.
    w.session.useRefundAddress(tAddress(8), true);
    await settled();
    expect(w.codes()).toEqual([]);
    w.session.useRefundAddress(null, true);
    await settled();
    expect(w.codes()).toEqual(['HISTORY_ACCEPT']);
  });
  test('a balance that names no transparent funds, or cannot be read, says nothing', async () => {
    for (const transparent of ['0', '0.0', undefined, 'x', null]) {
      const w = world();
      w.balance = async () => ({ available: '1.5', transparent });
      await w.ready();
      expect(w.codes()).toEqual([]);
    }
  });
  test('an answer of long ago is asked for again before the wallet is asked', async () => {
    const w = world();
    await w.ready();
    await w.clock.advance(LIMITS.historyMaxAgeMs + 1000);
    const before = w.count(`history ${MINE}`);
    w.history = async () => ({ outcome: 'HAS_HISTORY', txCount: 2, source: 'fake', answers: [] });
    await w.session.pay();
    expect([w.notice(), w.count('wallet.send'), w.count(`history ${MINE}`)]).toEqual(['HISTORY_ACCEPT', 0, before + 1]);
    w.session.acceptHistory(true);
    await w.session.pay();
    w.pay('sent');
  });
  test('it cannot be asked for again: then nobody says any more that there is none', async () => {
    const w = world();
    await w.ready();
    const slow = later<unknown>();
    w.history = () => slow.promise;
    await w.clock.advance(LIMITS.historyMaxAgeMs + 1000);
    void w.session.pay();
    await w.clock.advance(LIMITS.answerWithinMs + 1000);
    expect(w.notice()).toBe('HISTORY_ACCEPT');
    expect(w.snap().refund.history).toMatchObject({ outcome: 'COULD_NOT_CHECK' });
    expect(w.count('wallet.send')).toBe(0);
  });
  test('a recent answer is not asked for twice, also after a decline', async () => {
    const w = world();
    await w.ready();
    w.send = async () => Promise.reject(DECLINE());
    await w.session.pay();
    await w.session.pay();
    expect(w.count(`history ${MINE}`)).toBe(1);
  });
});
