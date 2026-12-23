// What a snapshot, a stored value, a link or a table holds, and who is asked what. Every address, id and amount is synthetic.
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../src/config.js';
import { addressHistory } from '../src/browser/history.js';
import { factsOf } from '../src/links.js';
import { createBook } from '../src/payee/book.js';
import { createSettleSession } from '../src/payee/settle.js';
import { settled, testClock } from './clock.js';
import { DECLINE, MINE, SHIELDED, TXID, deposit, tAddress, walletError, world, type World } from './pay/world.js';
import * as payee from './payee/world.js';

const plain = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (typeof x === 'bigint' ? `${x}` : x));
function watch(w: World): () => string {
  const seen = [plain(w.snap())];
  w.session.subscribe(() => seen.push(plain(w.snap())));
  return () => `${seen.join('\n')}\n${[...w.browser.data].join('\n')}`;
}
const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

describe('P1 the history lookup', () => {
  /** The answer of ZecBlock in the shape the library reads, with an address that was used. */
  const zecblock = (address: string) => ({
    data: { address, type: 'transparent', balance: 3.14159265, balanceZat: 314159265, txCount: 4, totalReceived: 9.5, transactions: [{}, {}] },
    meta: { network: 'mainnet', indexedHeight: 3_900_000 },
  });
  const blockchair = (address: string) => ({
    data: { [address]: { address: { type: 'pubkeyhash', balance: 314159265, received: 950000000, output_count: 4, transaction_count: 4 }, transactions: [], utxo: [] } },
    context: { code: 200, state: 3_900_000 },
  });

  test.each([['zecblock', zecblock], ['blockchair', blockchair]] as const)('P1 the balance of the refund address does not reach the snapshot through the answer of %s', async (name, answer) => {
    const w = world();
    const all = watch(w);
    w.ports.history = (address) =>
      addressHistory(address, { fetch: (async (url: string) => (String(url).includes(name) ? json(answer(address)) : new Response('', { status: 500 }))) as unknown as typeof fetch });
    await w.ready();
    expect(w.snap().refund.history).toMatchObject({ at: 'known', outcome: 'HAS_HISTORY' });
    // Which source said what stays, its words do not.
    const { history } = w.snap().refund;
    expect(history.at === 'known' && history.answers.map((a) => Object.keys(a).sort().join())).toContain('outcome,source,txCount');
    expect(all()).not.toMatch(/3\.14159265|314159265/);
  });
});

describe('P1 what is asked about an unclear payment', () => {
  /** Answers with more words than the port promises: about the balance of the deposit address, and out of an error. */
  const words = 'synthetic 3.14159265 ZEC on synthetic-explorer.example';
  test.each(['HAS_HISTORY', 'NO_HISTORY_SEEN', 'COULD_NOT_CHECK'])('P1 no word of a history source or of the NEAR node reaches the snapshot or the store: %s', async (outcome) => {
    const w = world();
    w.send = async () => { throw new Error('x'); };
    w.bridge = async () => { throw new Error(words); };
    const all = watch(w);
    await w.ready();
    w.history = async () => ({ outcome, txCount: 271828, source: words, detail: words, answers: [{ source: words, outcome, detail: words, txCount: 271828 }] });
    await w.session.pay();
    await settled();
    expect(w.pay('unclear').seen.at).not.toBe('asking');
    await w.session.giveUp({ walletSynced: true, noActivity: true, balanceUnchanged: true, declinedMyself: true });
    await settled();
    // Nobody is asked again about a deposit that is known.
    expect(w.count(`history ${deposit(1)}`)).toBe(outcome === 'HAS_HISTORY' ? 1 : 2);
    expect(all()).not.toMatch(/synthetic|3\.14159265|271828/);
  });
});

describe('P2 the look at the bridge', () => {
  test('P2 the question names nobody: the port takes no argument, and none is given', async () => {
    const w = world();
    const asked: unknown[][] = [];
    w.ports.bridge = async (...a: unknown[]) => (asked.push(a), { moving: true });
    await w.ready();
    await w.session.pay();
    expect(asked).toEqual([[]]);
  });
});

describe('P1 the wallet that settles', () => {
  function settling(error: unknown) {
    const chain = payee.fakeChain();
    const e = payee.fakeEvm(chain);
    const t = payee.terms();
    chain.deliver(t);
    e.on.answer = async () => { throw error; };
    const session = createSettleSession({ deployment: payee.DEPLOYMENT, ports: { simulated: false, bnb: chain.bnb, clock: testClock(), evm: e.evm } });
    return { session, facts: factsOf(t, payee.DEPLOYMENT, payee.ORIGIN) };
  }
  test('P1 its balance is not in the text of an error (the usual words of a node without enough BNB)', async () => {
    const { session, facts } = settling(Object.assign(new Error('insufficient funds for gas * price + value: have 271828182845904 want 31000'), { code: -32000 }));
    await session.settle([facts]);
    expect(session.getSnapshot().settle.at).toBe('unclear');
    const view = session.getSnapshot().settle;
    expect(view.at === 'unclear' && view.text).not.toContain('271828182845904');
  });
  test('P1 a shielded address is not either: Noir Wallet is an EVM wallet too', async () => {
    const { session, facts } = settling(Object.assign(new Error(`Cannot use ${SHIELDED.slice(0, 60)}`), { code: -32603 }));
    await session.settle([facts]);
    const view = session.getSnapshot().settle;
    expect(view.at === 'unclear' && view.text).not.toContain(SHIELDED.slice(0, 12));
  });
});

describe('P1 the payer: more ways for the wallet to say too much', () => {
  test.each([
    ['a viewing key', 'Bad key uview1qqqqsyntheticqqqq0000'],
    ['a Sapling address', 'Cannot spend from zs1syntheticqqqqqqqqqq'],
    ['a balance in another notation', 'have 7,654321 ZEC'],
    ['a balance glued to a word', 'balance:7.654321'],
    ['an address behind brackets', `(${SHIELDED})`],
    ['an address as a link', `zcash:${SHIELDED}?amount=7.654321`],
  ])('P1 %s in an error of any question is in no snapshot and not stored', async (_n, text) => {
    for (const where of ['accountAnswer', 'connectAnswer', 'maximum', 'balance', 'send'] as const) {
      const w = world();
      const all = watch(w);
      w[where] = async () => { throw walletError(text, -32603); };
      await w.ready();
      await w.session.pay();
      await settled();
      expect(all()).not.toMatch(/synthetic|qqqq|7[.,]654321/);
    }
  });
  test('P1 a shielded address typed as refund address or as transaction id is not kept', async () => {
    const w = world();
    const all = watch(w);
    w.send = async () => { throw new Error('synthetic text'); };
    await w.ready();
    w.session.useRefundAddress(SHIELDED, true);
    expect(w.snap().refund).toMatchObject({ address: MINE, problem: { code: 'REFUND_ADDRESS' } });
    await settled();
    await w.session.pay();
    expect((await w.session.useTxid(SHIELDED))?.code).toBe('TXID_FORM');
    expect(all()).not.toContain(SHIELDED.slice(0, 14));
  });
});

describe('P2 who is asked what, and when', () => {
  test('P2 before the terms are accepted no service hears the refund address, whatever the payer does', async () => {
    const w = world();
    w.account = MINE;
    w.session.start();
    await settled();
    w.session.useRefundAddress(tAddress(9), true);
    w.session.acceptHistory(true);
    w.session.retry();
    await w.session.connect();
    await w.session.pay({ acceptUnreadMaximum: true, acceptZat: 10n ** 9n });
    for (const l of w.visibleListeners) l();
    await w.clock.advance(5 * LIMITS.quoteRefreshMs);
    const outside = w.calls.filter((c) => !c.startsWith('wallet.'));
    expect(outside.filter((c) => c.includes(MINE) || c.includes(tAddress(9)))).toEqual([]);
    expect([...new Set(outside.map((c) => c.split(' ')[0]))].sort()).toEqual(['bnb.aggregate3', 'bnb.isSanctioned', 'route.tokens']);
  });
  test('P2 an address that is not called own goes nowhere, also after the terms', async () => {
    const w = world();
    await w.ready();
    w.session.useRefundAddress(tAddress(9), false);
    await w.session.refreshQuote();
    await w.session.pay();
    await w.clock.advance(3 * LIMITS.quoteRefreshMs);
    expect(w.calls.filter((c) => c.includes(tAddress(9)))).toEqual([]);
  });
});

describe('what is stored', () => {
  test('P1 a whole payment stores the two documented keys and nothing of the wallet but the amount asked for', async () => {
    const w = world();
    await w.ready();
    w.send = async () => { throw DECLINE(); };
    await w.session.pay();
    w.send = async () => TXID;
    await w.session.pay();
    w.pay('sent');
    expect([...w.browser.data.keys()].sort()).toEqual([w.key, 'payeeonly.v1.terms'].sort());
    const text = [...w.browser.data.values()].join();
    expect(text).not.toContain(MINE);
    expect(text).not.toMatch(/quote|refund/i);
  });
});

describe('T2 the table for a spreadsheet', () => {
  test('T2 a state that could not be read again is not exported as the state of now', async () => {
    const chain = payee.fakeChain();
    const clock = testClock();
    const ports = { simulated: false, bnb: chain.bnb, clock, page: payee.fakePage().page, store: payee.fakeStore().store };
    const book = createBook({ deployment: payee.DEPLOYMENT, ports });
    const t = chain.learn(payee.terms());
    book.add(factsOf(t, payee.DEPLOYMENT, payee.ORIGIN));
    await book.refresh();
    const before = book.csv();
    expect(before).toContain(',open,0,0,');
    chain.deliver(t);
    chain.fault.down = 'synthetic: no node answered';
    await clock.advance(8 * 3_600_000);
    await book.refresh();
    expect(book.getSnapshot().entries[0]?.error).toContain('could not be read');
    // Eight hours later the money is there, nothing could be read, and the table says "open, 0, 0" without a mark.
    expect(book.csv()).not.toBe(before);
  });
});
