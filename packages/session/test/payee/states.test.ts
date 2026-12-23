// The payee's side and the receipt when services answer late, never, or in another order than they were asked.
import { ASSET_ID_USDT_BNB, ASSET_ID_ZEC, encodeReceiptLink, invoiceAddress, invoiceFactoryAbi, toContractTerms, verifyReceipt, type StatusResponse, type ZcashSource, type ZcashTxInfo } from '@zecpay/core';
import { encodeFunctionData, type Address, type Hex } from 'viem';
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../../src/config.js';
import { factsOf } from '../../src/links.js';
import { createBook } from '../../src/payee/book.js';
import { checkDraft } from '../../src/payee/draft.js';
import { createSettleSession } from '../../src/payee/settle.js';
import type { Ports } from '../../src/ports.js';
import { createReceiptSession } from '../../src/receipt/session.js';
import type { Draft } from '../../src/types.js';
import { settled, testClock } from '../clock.js';
import { DEPLOYMENT, EXPIRY, ORIGIN, PAYEE, fakeChain, fakeEvm, fakePage, fakeStore, hashOf, syntheticAddress, terms, usdt, type FakeChain } from './world.js';

const KEY = 'payeeonly.v1.book';
const HOUR = 3_600_000;
const facts = (n: number, over: Parameters<typeof terms>[0] = {}) => factsOf(terms({ salt: hashOf(n), ...over }), DEPLOYMENT, ORIGIN);
const settleCall = (t = terms()) => ({ to: DEPLOYMENT.factory, data: encodeFunctionData({ abi: invoiceFactoryAbi, functionName: 'settle', args: [toContractTerms(t)] }) });

/** The next multicall answers what is true now, but only when it is let go. */
function holdNextRead(chain: FakeChain): () => void {
  const read = chain.raw.readContract as (a: { functionName: string }) => Promise<unknown>;
  let go!: () => void;
  const gate = new Promise<void>((r) => { go = r; });
  let held = false;
  chain.raw.readContract = (async (a: { functionName: string }) => {
    const answer = await read(a);
    if (!held && a.functionName === 'aggregate3') {
      held = true;
      await gate;
    }
    return answer;
  }) as never;
  return go;
}

describe('settle', () => {
  const open = (ids = ['w1']) => {
    const chain = fakeChain();
    const clock = testClock();
    const e = fakeEvm(chain, ids);
    const session = createSettleSession({ deployment: DEPLOYMENT, ports: { simulated: false, bnb: chain.bnb, clock, evm: e.evm } });
    session.start();
    return { chain, clock, e, session };
  };

  test('a wallet that never answers the connect question does not hold the page for ever', async () => {
    const w = open(['locked', 'other']);
    w.chain.deliver(terms({ salt: hashOf(1) }));
    w.e.on.prepare = () => new Promise<Address>(() => {});
    w.session.pick('locked');
    void w.session.settle([facts(1)]);
    await w.clock.advance(HOUR);
    // Nothing was handed to a wallet, so another one may be tried.
    w.session.reset();
    delete w.e.on.prepare;
    w.session.pick('other');
    await w.session.settle([facts(1)]);
    expect(w.session.getSnapshot().settle.at).toBe('done');
  });

  test('a wallet that never answers the transaction becomes unclear after a while', async () => {
    const w = open();
    w.chain.deliver(terms({ salt: hashOf(1) }));
    w.e.on.answer = () => new Promise<Hex>(() => {});
    void w.session.settle([facts(1)]);
    await w.clock.advance(HOUR);
    expect(w.session.getSnapshot().settle.at).toBe('unclear');
  });

  test('a hash that comes after that is still followed to its end', async () => {
    const w = open();
    w.chain.deliver(terms({ salt: hashOf(1) }));
    let answer = (_: Hex): void => {};
    w.e.on.answer = () => new Promise<Hex>((r) => { answer = r; });
    const pressed = w.session.settle([facts(1)]);
    await w.clock.advance(LIMITS.walletOverdueMs);
    // The press does not wait for ever either.
    await pressed;
    expect(w.session.getSnapshot().settle).toMatchObject({ at: 'unclear', hash: null });
    answer(w.chain.execute(settleCall(terms({ salt: hashOf(1) }))));
    await settled();
    expect(w.session.getSnapshot().settle).toMatchObject({ at: 'done', results: [{ swept: usdt('25') }] });
    expect(w.clock.timers()).toBe(0);
  });

  test('an answer to a settle that was left changes nothing, and a settle left before the wallet was asked opens no window', async () => {
    const w = open();
    w.chain.deliver(terms({ salt: hashOf(1) }));
    let decline = (_: unknown): void => {};
    w.e.on.answer = () => new Promise<Hex>((_r, no) => { decline = no; });
    void w.session.settle([facts(1)]);
    await w.clock.advance(LIMITS.walletOverdueMs);
    w.session.reset();
    decline(new Error('synthetic'));
    await settled();
    expect(w.session.getSnapshot().settle).toEqual({ at: 'idle', notice: null });

    let connect = (_: Address): void => {};
    w.e.on.prepare = () => new Promise<Address>((r) => { connect = r; });
    const sent = w.e.sent.length;
    void w.session.settle([facts(1)]);
    await settled();
    w.session.reset();
    connect(PAYEE);
    await settled();
    // The same when it is left between the account and the request itself.
    delete w.e.on.prepare;
    w.e.on.beforeAsked = async () => w.session.reset();
    await w.session.settle([facts(1)]);
    expect(w.e.sent).toHaveLength(sent);
    expect(w.session.getSnapshot().settle).toEqual({ at: 'idle', notice: null });
  });

  test('a batch that somebody else settled first moves nothing and says the totals', async () => {
    const w = open();
    const all = [1, 2].map((n) => terms({ salt: hashOf(n), reference: `R${n}` }));
    all.forEach((t) => w.chain.deliver(t));
    w.e.on.beforeAsked = async () => all.forEach((t) => void w.chain.execute(settleCall(t)));
    await w.session.settle(all.map((t) => factsOf(t, DEPLOYMENT, ORIGIN)));
    expect(w.session.getSnapshot().settle).toMatchObject({ at: 'done', results: [{ swept: null, totalPaid: usdt('25') }, { swept: null, totalPaid: usdt('25') }] });
  });
});

describe('the book', () => {
  const open = () => {
    const chain = fakeChain();
    const clock = testClock();
    const s = fakeStore();
    const p = fakePage();
    chain.learn(terms({ salt: hashOf(1) }));
    return { chain, clock, s, p, book: createBook({ deployment: DEPLOYMENT, ports: { simulated: false, bnb: chain.bnb, clock, page: p.page, store: s.store } }) };
  };

  test('refresh() after a settle ends with the state after the settle, also when a read was under way', async () => {
    const w = open();
    w.book.add(facts(1));
    w.chain.deliver(terms({ salt: hashOf(1) }));
    const go = holdNextRead(w.chain);
    w.book.start();
    await settled();
    w.chain.execute(settleCall(terms({ salt: hashOf(1) })));
    const done = w.book.refresh();
    go();
    await done;
    expect(w.book.getSnapshot().entries[0]?.state?.status).toBe('paid');
    w.book.stop();
  });

  test('an answer from before a stop never overwrites a newer one', async () => {
    const w = open();
    w.book.add(facts(1));
    w.chain.deliver(terms({ salt: hashOf(1) }));
    const go = holdNextRead(w.chain);
    w.book.start();
    await settled();
    w.book.stop();
    w.chain.execute(settleCall(terms({ salt: hashOf(1) })));
    w.book.start();
    await settled();
    go();
    await settled();
    expect(w.book.getSnapshot().entries[0]?.state?.status).toBe('paid');
    expect(w.book.getSnapshot().reading).toBe(false);
    w.book.stop();
    expect([w.clock.timers(), w.p.listeners.size, w.s.listeners.size]).toEqual([0, 0, 0]);
  });

  test('hostile references and the furthest expiry stay one field each in the table', () => {
    const w = open();
    const refs = ['=HYPERLINK("https://x.example","a")', '+1', '@SUM(1)', '-2', 'Hoá đơn tháng 1, "gấp"', "'=1"];
    refs.forEach((reference, i) => w.book.add(facts(10 + i, { reference, expiry: 8_640_000_000_000n })));
    const lines = w.book.csv().split('\r\n');
    expect(lines).toHaveLength(refs.length + 2);
    expect(lines[1]).toContain(`"'=HYPERLINK(""https://x.example"",""a"")"`);
    expect(lines[5]).toContain('"Hoá đơn tháng 1, ""gấp"""');
    for (const l of lines.slice(1, -1)) expect(l).not.toMatch(/(^|,)"?[=+@-]/);
  });

  test('a list another tab damages and repairs comes back', async () => {
    const w = open();
    w.book.add(facts(1));
    w.book.start();
    await settled();
    const good = w.s.data.get(KEY) as string;
    w.s.external(KEY, `${good.slice(0, 40)}`);
    expect(w.book.getSnapshot()).toMatchObject({ entries: [], unreadable: { raw: good.slice(0, 40) } });
    expect(w.book.add(facts(2))).toBe(false);
    expect(w.s.data.get(KEY)).toBe(good.slice(0, 40));
    w.s.external(KEY, good);
    expect(w.book.getSnapshot()).toMatchObject({ entries: [{ invoiceId: facts(1).invoiceId }], unreadable: null });
    w.book.stop();
  });
});

describe('drafts', () => {
  const now = Date.UTC(2027, 0, 5, 9);
  const check = (over: Partial<Draft>) => checkDraft({ payee: PAYEE, amount: '25', expiry: EXPIRY, reference: '', ...over }, { now, deployment: DEPLOYMENT, simulated: false });
  const codes = (over: Partial<Draft>): string[] => check(over).problems.map((p) => p.code);
  test('digits of other scripts, limits, pasted spaces and Vietnamese text', () => {
    for (const amount of ['２５', '٢٥', '1e2', '0x19', '25.', '.5', '2 5', '+25', '-25', 'Infinity']) expect(codes({ amount })).toEqual(['AMOUNT_FORM']);
    expect(codes({ amount: '25,5' })).toEqual(['AMOUNT_COMMA']);
    expect([codes({ amount: '1.5' }), codes({ amount: '500' }), codes({ amount: '1.499999' }), codes({ amount: '500.000001' }), codes({ amount: '99999999999' })]).toEqual([[], [], ['AMOUNT_SMALL'], ['AMOUNT_LARGE'], ['AMOUNT_LARGE']]);
    expect(check({ payee: ` \u00A0${PAYEE}\r\n` }).terms?.payee).toBe(PAYEE);
    expect(codes({ payee: PAYEE.replace('0x', '０x') })).toEqual(['PAYEE_FORM']);
    expect(codes({ payee: `${PAYEE.slice(0, 20)} ${PAYEE.slice(20)}` })).toEqual(['PAYEE_FORM']);
    expect(codes({ payee: `\u200B${PAYEE}` })).toEqual(['PAYEE_FORM']);
    const text = 'Thiết kế áo dài cho chị Nguyễn, đợt 2';
    expect(check({ reference: ` ${text}\u3000` }).terms?.reference).toBe(text);
    expect(check({ reference: text.normalize('NFD') }).terms?.reference).toBe(text.normalize('NFD'));
    expect(codes({ reference: 'ặ'.repeat(46) })).toEqual([]);
    expect(codes({ reference: 'ặ'.repeat(47) })).toEqual(['REFERENCE_LONG']);
  });
});

describe('the receipt', () => {
  const DEPOSIT = syntheticAddress('review: deposit');
  const TXID = 'c1'.repeat(32);
  const QUOTED = 4_321_005n;
  const RECEIPT = { terms: terms(), depositAddress: DEPOSIT, zcashTxid: TXID };
  function open(o: { settle?: boolean } = {}) {
    const chain = fakeChain();
    const clock = testClock(Date.UTC(2027, 0, 5, 10));
    const p = fakePage();
    const t = terms();
    const destination = chain.deliver(t);
    if (o.settle !== false) chain.execute(settleCall());
    const record: { status: StatusResponse['status'] } = { status: 'SUCCESS' };
    const tx: ZcashTxInfo = { txid: TXID, version: 5, height: 3_200_000, blockTime: Number(chain.time(1000n)), transparentInputs: 0, outputs: [{ address: DEPOSIT, valueZat: QUOTED }] };
    const second: { knows: boolean } = { knows: true };
    const zcash: ZcashSource[] = ['a', 'b'].map((n) => ({ name: `source-${n}`, operator: `operator-${n}`, getTx: async () => (n === 'b' && !second.knows ? null : tx) }));
    const route = {
      status: async () => ({
        status: record.status,
        swapDetails: { originChainTxHashes: [{ hash: TXID }], destinationChainTxHashes: [{ hash: destination }] },
        quoteResponse: {
          quote: { amountIn: QUOTED.toString(), amountInFormatted: '0.04321005', amountOut: t.amount.toString(), depositAddress: DEPOSIT },
          quoteRequest: { swapType: 'EXACT_OUTPUT', originAsset: ASSET_ID_ZEC, destinationAsset: ASSET_ID_USDT_BNB, amount: t.amount.toString(), recipient: invoiceAddress(t, DEPLOYMENT) },
        },
      }),
    } as unknown as Ports['route'];
    const ports = { simulated: false, route, bnb: chain.bnb, zcash, clock, page: p.page };
    return { chain, clock, p, ports, record, second, session: createReceiptSession({ link: encodeReceiptLink(ORIGIN, RECEIPT, DEPLOYMENT), deployment: DEPLOYMENT, ports }) };
  }
  const code = (w: ReturnType<typeof open>): string => {
    const { check } = w.session.getSnapshot();
    return check.at === 'done' ? check.result.verdict.code : check.at;
  };

  test('an older state of the invoice never overwrites a newer one', async () => {
    const w = open({ settle: false });
    const go = holdNextRead(w.chain);
    w.session.start();
    await settled();
    expect(code(w)).toBe('AWAITING_SETTLEMENT');
    w.chain.execute(settleCall());
    void w.session.check();
    await settled();
    expect(code(w)).toBe('PAID_ON_TIME_SHIELDED');
    expect(w.session.getSnapshot().invoice?.status).toBe('paid');
    go();
    await settled();
    expect(w.session.getSnapshot().invoice?.status).toBe('paid');
    w.session.stop();
  });

  test('a verdict that waits for the second Zcash source changes by itself when that source has caught up', async () => {
    const w = open();
    w.second.knows = false;
    w.session.start();
    await settled();
    expect(code(w)).toBe('NOT_VERIFIABLE');
    w.second.knows = true;
    await w.clock.advance(5 * 60_000);
    expect(code(w)).toBe('PAID_ON_TIME_SHIELDED');
    w.session.stop();
  });

  test('it does not repeat for a source when the record of the route does not fit: that stays', async () => {
    const w = open();
    w.second.knows = false;
    w.record.status = 'FAILED';
    w.session.start();
    await settled();
    expect([code(w), w.session.getSnapshot().nextCheckAt]).toEqual(['NOT_VERIFIABLE', null]);
    w.session.stop();
  });

  test('the verdict is the one of the library in every state of the route, and stop leaves nothing', async () => {
    for (const status of ['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'INCOMPLETE_DEPOSIT', 'PROCESSING', 'SUCCESS', 'REFUNDED', 'FAILED'] as const) {
      const w = open();
      w.record.status = status;
      w.session.start();
      await settled();
      const direct = await verifyReceipt(RECEIPT, { route: w.ports.route, zcash: w.ports.zcash, bnb: w.ports.bnb, ...DEPLOYMENT });
      expect(w.session.getSnapshot().check).toMatchObject({ at: 'done', result: direct });
      expect(w.session.getSnapshot().nextCheckAt !== null).toBe(direct.verdict.code === 'IN_PROGRESS');
      w.session.stop();
      expect([w.clock.timers(), w.p.listeners.size]).toEqual([0, 0]);
    }
  });
});
