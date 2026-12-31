// Everything here is SIMULATED: synthetic addresses, ids and records. No network.
import { ASSET_ID_USDT_BNB, ASSET_ID_ZEC, RouteError, encodeProofLink, encodeReceiptLink, invoiceAddress, invoiceFactoryAbi, payerProofMessage, toContractTerms, verifyReceipt, zcashMessageHash, type StatusResponse, type Terms, type ZcashSource, type ZcashTxInfo } from '@zecpay/core';
import { secp256k1 } from '@noble/curves/secp256k1';
import { bytesToHex, encodeFunctionData, hexToBytes, sha256, stringToBytes, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../src/config.js';
import type { Clock, Ports } from '../../src/ports.js';
import { createReceiptSession, whatIf } from '../../src/receipt/session.js';
import { PAYERS } from '../../src/sim/world.js';
import type { Asked, ReceiptSnapshot } from '../../src/types.js';
import { settled, testClock } from '../clock.js';
import { DEPLOYMENT, ORIGIN, OTHER_PAYEE, fakeChain, fakePage, syntheticAddress, terms, usdt } from '../payee/world.js';
import { SHIELDED_REFUND } from './scenes.js';

const DEPOSIT = syntheticAddress('receipt test: deposit');
const TXID = 'c1'.repeat(32);
const QUOTED = 4_321_005n;
const RECEIPT = { terms: terms(), depositAddress: DEPOSIT, zcashTxid: TXID };
const LINK = encodeReceiptLink(ORIGIN, RECEIPT, DEPLOYMENT);

const wait = (clock: Clock, ms: number): Promise<void> => (ms === 0 ? Promise.resolve() : new Promise((r) => clock.after(ms, r)));

/** A payment of the terms that is delivered, and settled unless `settle` is false. */
function setup(o: { settle?: boolean; simulated?: boolean; ms?: { route?: number; a?: number; b?: number; bnb?: number } } = {}) {
  const chain = fakeChain();
  const clock = testClock(Date.UTC(2027, 0, 5, 10));
  const p = fakePage();
  const t: Terms = terms();
  const destination = chain.deliver(t);
  const settle = (): Hex => chain.execute({ to: DEPLOYMENT.factory, data: encodeFunctionData({ abi: invoiceFactoryAbi, functionName: 'settle', args: [toContractTerms(t)] }) });
  if (o.settle !== false) settle();
  const record: { current: StatusResponse | Error } = {
    current: {
      status: 'SUCCESS',
      swapDetails: { originChainTxHashes: [{ hash: TXID }], destinationChainTxHashes: [{ hash: destination }] },
      quoteResponse: {
        quote: { amountIn: QUOTED.toString(), amountInFormatted: '0.04321005', amountOut: t.amount.toString(), depositAddress: DEPOSIT },
        quoteRequest: { swapType: 'EXACT_OUTPUT', originAsset: ASSET_ID_ZEC, destinationAsset: ASSET_ID_USDT_BNB, amount: t.amount.toString(), recipient: invoiceAddress(t, DEPLOYMENT) },
      },
    },
  };
  const tx: ZcashTxInfo = { txid: TXID, version: 5, height: 3_200_000, blockTime: Number(chain.time(1000n)), transparentInputs: 0, outputs: [{ address: DEPOSIT, valueZat: QUOTED }] };
  const calls = { route: 0 };
  const zcashFault: { b?: Error } = {};
  const zcash = (name: 'a' | 'b'): ZcashSource => ({
    name: `source-${name}`, operator: `operator-${name}`, label: `Source ${name.toUpperCase()}`,
    getTx: async () => {
      await wait(clock, o.ms?.[name] ?? 0);
      if (name === 'b' && zcashFault.b) throw zcashFault.b;
      return tx;
    },
    url: (id) => `https://zcash.example/${name}/${id}`,
  });
  if (o.ms?.bnb) {
    for (const [name, read] of Object.entries(chain.raw)) {
      chain.raw[name] = async (a) => {
        await wait(clock, o.ms?.bnb ?? 0);
        return read(a);
      };
    }
  }
  const ports: Pick<Ports, 'simulated' | 'route' | 'bnb' | 'zcash' | 'clock' | 'page'> = {
    simulated: o.simulated ?? false,
    route: {
      status: async () => {
        calls.route++;
        await wait(clock, o.ms?.route ?? 0);
        if (record.current instanceof Error) throw record.current;
        return record.current;
      },
    } as unknown as Ports['route'],
    bnb: chain.bnb, zcash: [zcash('a'), zcash('b')], clock, page: p.page,
  };
  const open = (link = LINK) => createReceiptSession({ link, deployment: DEPLOYMENT, ports });
  return { chain, clock, p, ports, record, calls, zcashFault, settle, open };
}
const verdict = (s: ReceiptSnapshot) => (s.check.at === 'done' ? s.check.result.verdict.code : s.check.at);
const asked = (s: ReceiptSnapshot): Asked[] => (s.check.at === 'done' || s.check.at === 'running' ? s.check.asked : []);

describe('the link', () => {
  it('is decoded with the pinned deployment; everything else follows from it', () => {
    const s = setup().open(LINK.slice(LINK.indexOf('#'))).getSnapshot();
    expect(s).toMatchObject({ link: { at: 'ok', depositAddress: DEPOSIT, zcashTxid: TXID, receiptLink: LINK, terms: RECEIPT.terms, invoiceAddress: invoiceAddress(RECEIPT.terms, DEPLOYMENT) }, check: { at: 'idle' }, nextCheckAt: null });
  });
  it('refused: the code of the library, and nothing is asked', async () => {
    const w = setup();
    for (const [link, code] of [[`${LINK}0`, 'BAD_TXID'], [LINK.replace('/r#', '/pay#'), 'BAD_LINK'], ['', 'BAD_LINK']] as const) {
      const session = w.open(link);
      session.start();
      await session.check();
      expect(session.getSnapshot()).toMatchObject({ link: { at: 'refused', code }, check: { at: 'idle' }, invoice: null });
      session.stop();
    }
    expect(w.calls.route).toBe(0);
  });
});

describe('the signature of the payer', () => {
  const [A, B] = PAYERS;
  const signed = (key: string, note = 'Order 4711', over: Partial<typeof RECEIPT> = {}): string => {
    const text = payerProofMessage({ ...RECEIPT, ...over }, note, DEPLOYMENT.factory);
    const s = secp256k1.sign(hexToBytes(zcashMessageHash(text)), sha256(stringToBytes(key), 'bytes'));
    return encodeProofLink(ORIGIN, RECEIPT, { note, signature: bytesToHex(Uint8Array.from([31 + s.recovery, ...s.toCompactRawBytes()])).slice(2) }, DEPLOYMENT);
  };
  const read = async (link: string, change: (w: ReturnType<typeof setup>) => void = () => {}) => {
    const w = setup();
    Object.assign((w.record.current as StatusResponse).quoteResponse?.quoteRequest as object, { refundTo: A.address });
    change(w);
    const session = w.open(link);
    const first = session.getSnapshot();
    await session.check();
    return { first, then: session.getSnapshot() };
  };
  it('is read from the link, and fits the refund address in the record of the route', async () => {
    const link = signed(A.key);
    const { first, then } = await read(link);
    expect(first).toMatchObject({ payer: null, link: { at: 'ok', receiptLink: LINK, proofLink: link } });
    expect(then.payer).toEqual({ at: 'signed', address: A.address, note: 'Order 4711' });
    expect(verdict(then)).toBe('PAID_ON_TIME_SHIELDED');
  });
  it('is not there for a plain receipt', async () => {
    const { first, then } = await read(LINK);
    expect([first.link, then.payer]).toMatchObject([{ proofLink: null }, null]);
  });
  it('of another key, or for another transaction, is of somebody else, and the verdict stays the same', async () => {
    for (const link of [signed(B.key), signed(A.key, 'Order 4711', { zcashTxid: 'c2'.repeat(32) })]) {
      const { then } = await read(link);
      expect([then.payer, verdict(then)]).toEqual([{ at: 'other', note: 'Order 4711' }, 'PAID_ON_TIME_SHIELDED']);
    }
  });
  it('is taken off the screen while somebody has it checked again', async () => {
    const w = setup();
    Object.assign((w.record.current as StatusResponse).quoteResponse?.quoteRequest as object, { refundTo: A.address });
    const session = w.open(signed(A.key));
    await session.check();
    expect(session.getSnapshot().payer?.at).toBe('signed');
    w.record.current = new Error('synthetic: silent');
    const again = session.check();
    expect(session.getSnapshot()).toMatchObject({ check: { at: 'running' }, payer: null });
    await again;
    expect(session.getSnapshot().payer?.at).toBe('unknown');
  });
  it('says nothing without a record of the route that fits this receipt', async () => {
    const without: Array<(w: ReturnType<typeof setup>) => void> = [
      (w) => (w.record.current = new Error('synthetic: silent')),
      (w) => Object.assign((w.record.current as StatusResponse).quoteResponse?.quoteRequest as object, { refundTo: undefined }),
      // A shielded address signs nothing that can be checked here, whoever holds the link.
      (w) => Object.assign((w.record.current as StatusResponse).quoteResponse?.quoteRequest as object, { refundTo: SHIELDED_REFUND }),
      // The record of another payment, with the refund address of the one who signs.
      (w) => Object.assign((w.record.current as StatusResponse).quoteResponse?.quoteRequest as object, { recipient: OTHER_PAYEE }),
    ];
    for (const change of without) expect((await read(signed(A.key), change)).then.payer).toEqual({ at: 'unknown', note: 'Order 4711' });
  });
});

describe('the check', () => {
  it('ends in the result of the library, unchanged, with the invoice next to it', async () => {
    const w = setup();
    const session = w.open();
    session.start();
    await settled();
    const s = session.getSnapshot();
    expect(verdict(s)).toBe('PAID_ON_TIME_SHIELDED');
    expect(s.check.at === 'done' && s.check.result.verdict.label).toBe('Paid on time from shielded funds');
    const direct = await verifyReceipt(RECEIPT, { route: w.ports.route, zcash: w.ports.zcash, bnb: w.ports.bnb, ...DEPLOYMENT });
    expect(s.check).toMatchObject({ result: direct, finishedAt: w.clock.now() });
    expect(s.invoice).toMatchObject({ status: 'paid', totalPaid: usdt('25') });
    expect(s.nextCheckAt).toBeNull();
    const before = w.calls.route;
    await w.clock.advance(600_000);
    expect(w.calls.route).toBe(before);
    session.stop();
  });
  it('shows the questions in their real order with their real durations', async () => {
    const w = setup({ ms: { route: 700, a: 300, b: 1200, bnb: 100 } });
    const session = w.open();
    void session.check();
    await w.clock.advance(100);
    expect(asked(session.getSnapshot())).toEqual([
      { source: 'BNB Chain', at: 'asked', ms: null, checks: ['bnb-transfer', 'settlement'] },
      { source: 'The route, NEAR Intents', at: 'asked', ms: null, checks: ['route'] },
      { source: 'Source A', at: 'asked', ms: null, checks: ['zcash-a'] },
      { source: 'Source B', at: 'asked', ms: null, checks: ['zcash-b'] },
    ]);
    await w.clock.advance(300);
    expect(asked(session.getSnapshot())).toMatchObject([{ at: 'answered', ms: 400 }, { at: 'asked' }, { at: 'answered', ms: 300 }, { at: 'asked' }]);
    await w.clock.advance(5000);
    expect(verdict(session.getSnapshot())).toBe('PAID_ON_TIME_SHIELDED');
    // Chain id, last final block, record, status, receipt, block, and one block of events: the time with a question open, without the waits between.
    expect(asked(session.getSnapshot()).map((a) => [a.source, a.at, a.ms])).toEqual([['BNB Chain', 'answered', 700], ['The route, NEAR Intents', 'answered', 700], ['Source A', 'answered', 300], ['Source B', 'answered', 1200]]);
  });
  it('a service without an answer has failed; one that knows no such record has answered', async () => {
    const w = setup();
    w.zcashFault.b = new Error('rate limited');
    const session = w.open();
    await session.check();
    expect(verdict(session.getSnapshot())).toBe('PAID_ON_TIME_SHIELDED_ONE_SOURCE');
    expect(asked(session.getSnapshot()).map((a) => a.at)).toEqual(['answered', 'answered', 'answered', 'failed']);
    w.record.current = new RouteError('HTTP', 'not found', 404);
    w.chain.fault.down = 'rpc down';
    await session.check();
    expect(verdict(session.getSnapshot())).toBe('NOT_VERIFIABLE');
    expect(asked(session.getSnapshot()).map((a) => a.at)).toEqual(['failed', 'answered', 'answered', 'failed']);
    // The state read before stays: an unread chain is no news about the invoice.
    expect(session.getSnapshot().invoice).toMatchObject({ status: 'paid' });
  });
  it('a node without eth_getBlockReceipts has not failed: the library asks for the logs instead', async () => {
    const w = setup();
    const blocks = w.chain.raw.getBlockReceipts as (a: { blockNumber: bigint }) => Promise<Array<{ logs: unknown[] }>>;
    w.chain.raw.getLogs = async (a: { fromBlock: bigint }) => (await blocks({ blockNumber: a.fromBlock })).flatMap((r) => r.logs);
    w.chain.raw.getBlockReceipts = async () => {
      throw new Error('method not found');
    };
    const session = w.open();
    await session.check();
    expect(session.getSnapshot().check).toMatchObject({ result: { verdict: { code: 'PAID_ON_TIME_SHIELDED', flags: ['SINGLE_BNB_NODE'] } } });
    expect(asked(session.getSnapshot())[0]).toMatchObject({ source: 'BNB Chain', at: 'answered' });
  });
  it('two nodes of BNB Chain: a row for each, and no other one is asked while both answer', async () => {
    const w = setup();
    const node = (operator: string, over: object = {}) => ({ operator, read: { ...w.chain.bnb, ...over } });
    const down = Object.fromEntries(Object.keys(w.chain.bnb).map((k) => [k, async () => { throw new Error('synthetic: silent'); }]));
    const check = async (bnbNodes: ReturnType<typeof node>[]) => {
      const session = createReceiptSession({ link: LINK, deployment: DEPLOYMENT, ports: { ...w.ports, bnbNodes } });
      await session.check();
      const s = session.getSnapshot();
      if (s.check.at !== 'done') throw new Error(s.check.at);
      return { rows: asked(s).filter((a) => a.source.startsWith('BNB')).map((a) => [a.source, a.at]), beside: s.check.words.checks[4]?.sources, verdict: s.check.result.verdict, also: s.check.words.also };
    };
    const both = await check([node('one'), node('two'), node('three')]);
    expect([both.rows, both.verdict.flags]).toEqual([[['BNB Chain, one', 'answered'], ['BNB Chain, two', 'answered']], []]);
    // The link to the block explorer stands once.
    expect(both.beside?.map((x) => [x.name, x.url === null])).toEqual([['BNB Chain, one', false], ['BNB Chain, two', true]]);
    const spare = await check([node('one', down), node('two'), node('three')]);
    expect([spare.rows.map((r) => r[1]), spare.verdict.flags, spare.beside?.map((x) => x.name)]).toEqual([['failed', 'answered', 'answered'], [], ['BNB Chain, two', 'BNB Chain, three']]);
    const one = await check([node('one'), node('two', down)]);
    expect([one.verdict.code, one.also]).toEqual(['PAID_ON_TIME_SHIELDED', [{ flag: 'SINGLE_BNB_NODE', text: 'One node alone stands behind the facts about BNB Chain.' }]]);
    const none = await check([node('one', down), node('two', down)]);
    expect([none.verdict.code, none.beside?.map((x) => x.name)]).toEqual(['NOT_VERIFIABLE', ['BNB Chain, one', 'BNB Chain, two']]);
  });
  it('T3: simulated services are called simulated', async () => {
    const session = setup({ simulated: true }).open();
    await session.check();
    expect(session.getSnapshot().simulated).toBe(true);
    expect(asked(session.getSnapshot()).slice(0, 3).map((a) => a.source)).toEqual(['BNB Chain, node A (simulated)', 'BNB Chain, node B (simulated)', 'The route, NEAR Intents (simulated)']);
    const { check } = session.getSnapshot();
    if (check.at !== 'done') throw new Error(check.at);
    // No link of the library leads out of a simulation, and each of its sources says what it is.
    expect(check.result.checks.map((c) => c.url)).toEqual(Array(6).fill(null));
    for (const c of check.result.checks) expect(c.source).toMatch(c.id === 'terms' ? /^local$/ : /simulated/);
    expect(check.result.verdict).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: [] });
    expect(check.result.trust.bnbNodes).toEqual(['node A (simulated)', 'node B (simulated)']);
  });
  it('a second press while a check runs asks nobody twice', async () => {
    const w = setup({ ms: { route: 500 } });
    const session = w.open();
    void session.check();
    void session.check();
    await w.clock.advance(500);
    expect(w.calls.route).toBe(1);
    void session.check();
    expect(verdict(session.getSnapshot())).toBe('running');
    await w.clock.advance(500);
    expect(w.calls.route).toBe(2);
  });
});

describe('the repeats', () => {
  it('awaiting settlement: every 30 seconds, the last verdict stays on the screen, until it is settled', async () => {
    const w = setup({ settle: false });
    const session = w.open();
    const seen: string[] = [];
    session.start();
    session.start();
    await settled();
    expect(verdict(session.getSnapshot())).toBe('AWAITING_SETTLEMENT');
    expect(session.getSnapshot()).toMatchObject({ nextCheckAt: w.clock.now() + 30_000, invoice: { status: 'arrived' } });
    session.subscribe(() => seen.push(verdict(session.getSnapshot())));
    await w.clock.advance(30_000);
    expect(w.calls.route).toBe(2);
    expect(new Set(seen)).toEqual(new Set(['AWAITING_SETTLEMENT']));
    w.settle();
    await w.clock.advance(30_000);
    expect(verdict(session.getSnapshot())).toBe('PAID_ON_TIME_SHIELDED');
    expect(session.getSnapshot()).toMatchObject({ nextCheckAt: null, invoice: { status: 'paid' } });
    await w.clock.advance(600_000);
    expect(w.calls.route).toBe(3);
    session.stop();
  });
  it('a block that is not final yet: again after 3 seconds, and then the full verdict', async () => {
    const w = setup();
    w.chain.fault.finalBlock = 1000n;
    const session = w.open();
    session.start();
    await settled();
    expect([verdict(session.getSnapshot()), session.getSnapshot().nextCheckAt]).toEqual(['IN_PROGRESS', w.clock.now() + 3_000]);
    // The transfer is final, the settle is not.
    w.chain.fault.finalBlock = 1001n;
    await w.clock.advance(3_000);
    expect([verdict(session.getSnapshot()), session.getSnapshot().nextCheckAt]).toEqual(['AWAITING_SETTLEMENT', w.clock.now() + 3_000]);
    w.chain.fault.finalBlock = undefined;
    await w.clock.advance(3_000);
    expect([verdict(session.getSnapshot()), session.getSnapshot().nextCheckAt]).toEqual(['PAID_ON_TIME_SHIELDED', null]);
    session.stop();
  });
  it('a node that stays behind: the pauses get longer, so that the public services are not asked without end', async () => {
    const w = setup();
    w.chain.fault.finalBlock = 1000n;
    const session = w.open();
    session.start();
    await settled();
    const pauses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const ms = (session.getSnapshot().nextCheckAt as number) - w.clock.now();
      pauses.push(ms / 1000);
      await w.clock.advance(ms);
    }
    expect(pauses).toEqual([3, 3, 3, 10, 30, 30]);
    // A press starts anew.
    await session.check();
    expect((session.getSnapshot().nextCheckAt as number) - w.clock.now()).toBe(3_000);
    session.stop();
  });
  it('in progress: 30 seconds; not verifiable with an unread service: 60; not verifiable for another reason: never', async () => {
    const w = setup();
    const good = w.record.current as StatusResponse;
    const next = async (now: StatusResponse | Error): Promise<number | null> => {
      w.record.current = now;
      const session = w.open();
      session.start();
      await settled();
      const { nextCheckAt } = session.getSnapshot();
      session.stop();
      return nextCheckAt === null ? null : nextCheckAt - w.clock.now();
    };
    expect(await next({ ...good, status: 'PROCESSING' })).toBe(30_000);
    expect(await next(new Error('timeout'))).toBe(60_000);
    expect(await next({ ...good, status: 'FAILED' })).toBeNull();
    expect(await next({ ...good, status: 'REFUNDED' })).toBeNull();
  });
  it('a repeat keeps the time at which it was due, so that no time always means that nothing more is looked for', async () => {
    const w = setup({ settle: false, ms: { route: 500 } });
    const session = w.open();
    session.start();
    await w.clock.advance(500);
    const due = session.getSnapshot().nextCheckAt;
    expect(due).toBe(w.clock.now() + 30_000);
    await w.clock.advance(30_000);
    expect(session.getSnapshot()).toMatchObject({ check: { at: 'done' }, nextCheckAt: due });
    await w.clock.advance(500);
    expect(session.getSnapshot().nextCheckAt).toBe(w.clock.now() + 30_000);
    void session.check();
    expect(session.getSnapshot()).toMatchObject({ check: { at: 'running' }, nextCheckAt: null });
    session.stop();
  });
  it('not while hidden, at once when visible again, and for at most the track limit after the last press', async () => {
    const w = setup({ settle: false });
    const session = w.open();
    const limit = w.clock.now() + LIMITS.trackLimitMs;
    const planned: number[] = [];
    session.subscribe(() => planned.push(session.getSnapshot().nextCheckAt ?? 0));
    session.start();
    await w.clock.advance(30_000);
    expect(w.calls.route).toBe(2);
    w.p.show(false);
    await w.clock.advance(300_000);
    expect(w.calls.route).toBe(2);
    w.p.show(true);
    await settled();
    expect(w.calls.route).toBe(3);
    await w.clock.advance(LIMITS.trackLimitMs);
    const atEnd = w.calls.route;
    expect(Math.max(...planned)).toBeLessThanOrEqual(limit);
    expect(Math.max(...planned)).toBeGreaterThan(limit - 30_000);
    expect(session.getSnapshot().nextCheckAt).toBeNull();
    await w.clock.advance(600_000);
    expect(w.calls.route).toBe(atEnd);
    await session.check();
    await w.clock.advance(30_000);
    expect(w.calls.route).toBe(atEnd + 2);
    session.stop();
  });
  it('stop() ends timers, listeners and the check under way; a new start checks again', async () => {
    const w = setup({ ms: { route: 500 } });
    const session = w.open();
    session.start();
    session.stop();
    await w.clock.advance(1000);
    expect(session.getSnapshot()).toMatchObject({ check: { at: 'idle' }, invoice: null, nextCheckAt: null });
    expect([w.clock.timers(), w.p.listeners.size]).toEqual([0, 0]);
    session.start();
    await w.clock.advance(1000);
    expect(verdict(session.getSnapshot())).toBe('PAID_ON_TIME_SHIELDED');
    session.stop();
  });
});

describe('whatIf', () => {
  const x = { deployment: DEPLOYMENT, origin: ORIGIN };
  it('gives the receipt itself back when nothing changes', () => {
    expect(whatIf(RECEIPT, {}, x)).toMatchObject({ receiptLink: LINK, invoiceAddress: invoiceAddress(RECEIPT.terms, DEPLOYMENT) });
  });
  it('a forged receipt ends in the verdict of the library, whichever field was changed', async () => {
    const w = setup();
    for (const change of [{ payee: OTHER_PAYEE }, { amount: usdt('2.5') }, { reference: 'Invoice 8' }, { expiry: RECEIPT.terms.expiry + 1n }] satisfies Array<Partial<Terms>>) {
      const forged = whatIf(RECEIPT, change, x);
      expect(forged.invoiceAddress).not.toBe(invoiceAddress(RECEIPT.terms, DEPLOYMENT));
      w.chain.learn({ ...RECEIPT.terms, ...change });
      const session = w.open(forged.receiptLink);
      await session.check();
      const s = session.getSnapshot();
      expect(s.link).toMatchObject({ at: 'ok', invoiceId: forged.invoiceId, invoiceAddress: forged.invoiceAddress, receiptLink: forged.receiptLink });
      expect(s.check).toMatchObject({ at: 'done', result: { verdict: { code: 'NOT_VERIFIABLE', reason: expect.stringContaining('is not the invoice address') } } });
      expect(s.invoice).toMatchObject({ status: 'open', totalPaid: 0n });
    }
  });
  it('refuses terms that may not stand in a link', () => {
    expect(() => whatIf(RECEIPT, { payee: DEPLOYMENT.factory }, x)).toThrow('BAD_PAYEE');
  });
});
