// Is a text true in the situation in which it is shown? Synthetic values only.
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../../src/config.js';
import { walletWords } from '../../src/rules.js';
import { settled } from '../clock.js';
import { DECLINE, TXID, deposit, later, walletError, world, type World } from './world.js';

const ALL = { walletSynced: true, noActivity: true, balanceUnchanged: true };
const blocker = (w: World, code: string): string => w.snap().blockers.find((b) => b.code === code)?.text ?? '';
/** The wallet was asked and answered with an error the app does not know. */
async function unclear(w: World): Promise<void> {
  w.send = async () => { throw walletError('synthetic words', -32603); };
  await w.ready();
  await w.session.pay();
  await settled();
  w.pay('unclear');
}

describe('"no price is asked for before that"', () => {
  test('the text about the terms is true: no price was asked for', async () => {
    const w = world();
    w.session.start();
    await settled();
    expect(blocker(w, 'TERMS')).toContain('Accept the terms');
    const asked = w.count('route.tokens') > 0 && w.snap().route.estimate !== null;
    expect(asked && /No price is asked for before/.test(blocker(w, 'TERMS'))).toBe(false);
  });
});

describe('"nothing was sent"', () => {
  test('it is not said right after an earlier payment whose outcome is unknown', async () => {
    const w = world();
    await unclear(w);
    await w.clock.advance(LIMITS.unclearWaitOtherMs);
    expect(await w.session.giveUp(ALL)).toBeNull();
    await settled();
    w.status = async () => { throw new Error('synthetic: no record'); };
    await w.session.pay();
    expect(w.notice()).toBe('ROUTE_UNREAD');
    const text = w.pay('idle').notice?.text ?? '';
    // "You gave up an earlier payment ..., and the route could not be asked about it. Nothing was sent."
    expect(text).not.toMatch(/asked about it\. Nothing was sent/);
  });
  test('the advice to ask for a new request warns that the earlier payment may still go out', async () => {
    const { TEXTS } = await import('../../src/texts.js');
    expect(TEXTS.ROUTE_UNREAD()).toMatch(/new request/);
    expect(TEXTS.ROUTE_UNREAD()).toMatch(/twice|still/);
  });
  test('it is not said while the route has a deposit on record for this very payment', async () => {
    const w = world();
    const answer = later<unknown>();
    w.send = () => answer.promise;
    await w.ready();
    const press = w.session.pay();
    await settled();
    w.status = async () => ({ status: 'KNOWN_DEPOSIT_TX', swapDetails: {} });
    await w.clock.advance(LIMITS.walletOverdueMs + LIMITS.pollMs);
    await press;
    expect(w.pay('unclear').seen.text).toContain('Do not pay again');
    answer.reject(DECLINE());
    await w.clock.advance(0);
    const { pay } = w.snap();
    expect.soft(pay.at === 'idle' ? pay.notice?.text : '').not.toMatch(/Nothing was sent\. You can press Pay again/);
    // And the payer who follows this text is at the wallet with a second payment.
    w.send = async () => TXID;
    await w.session.pay();
    expect(w.count('wallet.send')).toBe(1);
  });
  test('holds after every end before the wallet: the wallet was not asked', async () => {
    const ends: Array<[string, (w: World) => void]> = [
      ['QUOTE_REFUSED', (w) => void (w.quoteFails = () => new Error('synthetic'))],
      ['PRICE_MOVED', (w) => void (w.price.real = 9_000_000n)],
      ['NOT_ENOUGH', (w) => void (w.maximum = async () => ({ maxAmount: '0.001' }))],
      ['CHAIN_UNREAD', (w) => void (w.chain.fails = true)],
      ['WALLET_LOCKED', (w) => void (w.accountAnswer = async () => null)],
      ['ACCOUNT_CHANGED', (w) => void (w.account = deposit(50))],
      ['STORAGE_WRITE', (w) => void (w.storeSet = () => {})],
    ];
    for (const [code, fault] of ends) {
      const w = world();
      await w.ready();
      fault(w);
      await w.session.pay();
      expect(w.notice()).toBe(code);
      expect(w.pay('idle').notice?.text).toContain('Nothing was sent');
      expect(w.count('wallet.send')).toBe(0);
    }
  });
  test('is never said while the outcome is open', async () => {
    const answers: Array<() => Promise<unknown>> = [
      async () => 'no id',
      async () => { throw walletError('User cancelled the transaction', -32603); },
      async () => { throw walletError('Noir Wallet request timed out.', 4900); },
      async () => { throw walletError('Transaction status is not available yet. Check Activity before trying again.', -32603); },
      async () => { throw walletError('User rejected', 5000, 'UserRejectedError'); },
    ];
    for (const send of answers) {
      const w = world();
      w.send = send;
      await w.ready();
      await w.session.pay();
      const p = w.pay('unclear');
      expect(p.text).toMatch(/may have been sent|may still send/);
      expect(JSON.stringify(w.snap().blockers)).not.toContain('Nothing was sent');
    }
  });
});

describe('"the route has seen something"', () => {
  test.each([
    ['a state this app does not know', { status: 'SYNTHETIC_STATE', swapDetails: {} }],
    ['details that are no object', { status: 'PENDING_DEPOSIT', swapDetails: 'synthetic' }],
    ['no object at all', 'synthetic'],
  ])('T2 it is not said when the answer of the route could not be read: %s', async (_n, answer) => {
    const w = world();
    w.status = async () => answer;
    await unclear(w);
    const { seen, giveUp } = w.pay('unclear');
    expect(seen.text).not.toContain('has seen something');
    expect(giveUp.why?.text ?? '').not.toContain('has seen something');
  });
});

describe('after a refund', () => {
  test('the reason why Pay is off is true: the request can be paid again', async () => {
    const w = world();
    await w.ready();
    await w.session.pay();
    w.status = async () => ({ status: 'REFUNDED', swapDetails: { originChainTxHashes: [{ hash: TXID }] } });
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent').track.stage).toBe('refunded');
    const text = blocker(w, 'NOT_NOW');
    expect(await w.session.forget()).toBe(true);
    await settled();
    w.status = async () => ({ status: 'PENDING_DEPOSIT', swapDetails: {} });
    await w.session.pay();
    // The wallet was asked a second time, on the way the product offers.
    expect(w.count('wallet.send')).toBe(2);
    expect(text).not.toContain('It is not asked a second time');
  });
});

describe('T2 delivered, settled, history', () => {
  test('T2 the word of the route alone gives neither', async () => {
    const w = world();
    await w.ready();
    await w.session.pay();
    w.status = async () => ({ status: 'SUCCESS', swapDetails: { originChainTxHashes: [{ hash: TXID }], destinationChainTxHashes: [{ hash: TXID }] } });
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent').track.stage).toBe('converting');
    w.chain.fails = true;
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent').track.stage).toBe('converting');
    w.chain.fails = false;
    w.chain.pending = w.terms.amount - 1n;
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent').track.stage).toBe('converting');
    w.chain.pending = w.terms.amount;
    await w.clock.advance(LIMITS.pollMs);
    expect(w.pay('sent').track.stage).toBe('delivered');
  });
  test('T2 a lookup that fails or answers nonsense is "could not check", and needs a decision', async () => {
    for (const answer of [async () => { throw new Error('x'); }, async () => null, async () => ({ outcome: 'NONE' }), async () => ({ outcome: 'COULD_NOT_CHECK', answers: 5 })]) {
      const w = world();
      w.history = answer;
      await w.ready();
      expect(w.snap().refund.history).toMatchObject({ at: 'known', outcome: 'COULD_NOT_CHECK' });
      expect(blocker(w, 'HISTORY_ACCEPT')).toContain('could not be checked');
    }
  });
});

describe('the words of the wallet', () => {
  test('a long error of the wallet does not leave a loose bracket and the word "characters"', () => {
    const words = walletWords(new Error('Transfer was partially submitted and the wallet could not finish the remaining steps because the node was not ready'));
    expect(words).not.toMatch(/characters\)/);
  });
});
