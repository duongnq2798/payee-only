// Everything here is SIMULATED: fake sources with synthetic data (./review/harness.ts, ./fake-chain.ts), no network.
import { describe, expect, it } from 'vitest';
import { TOKENS_WITH_NATIVE } from '../src/constants.js';
import { invoiceAddress } from '../src/invoice.js';
import { RouteError, type StatusResponse } from '../src/route.js';
import { zcashPart, VERDICT_CODES, VERDICT_FLAGS, VERDICT_HEADLINES, verifyReceipt, type VerdictCode, type VerdictFlag } from './two-nodes.js';
import { fakeChain } from './fake-chain.js';
import { DEPOSIT, FACTORY, nativeTerms, PAYEE, TXID, VAULT_IMPL } from './helpers.js';
import { DEST, EXPIRY, OTHER, QUOTED, line, routeRec, run, sources, st, terms, zinfo, zsrc } from './review/harness.js';
import { ASSET_ID_BNB } from '../src/constants.js';
import { invoiceId } from '../src/invoice.js';
import { refHash } from '../src/terms.js';

const FORBIDDEN = /anonymous|untraceable|private payment|zero risk|production secure|guaranteed/i;

describe('verifyReceipt: one test per verdict code (SPEC section 7 table)', () => {
  it('PAID_ON_TIME_SHIELDED: all six checks pass', async () => {
    const r = await run(sources());
    expect(r.verdict).toEqual({ code: 'PAID_ON_TIME_SHIELDED', label: 'Paid on time from shielded funds', reason: null, flags: [] });
    expect(line(r)).toBe('PAID_ON_TIME_SHIELDED [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass]');
    expect(r.checks.map((c) => c.id)).toEqual(['terms', 'route', 'zcash-a', 'zcash-b', 'bnb-transfer', 'settlement']);
    expect(r.trust.zcashTxMapping).toEqual(['source-a', 'source-b']);
    expect(r.trust.idRecomputedBy).toEqual([]);
    expect(r.trust.bnbNodes).toEqual(['node-a', 'node-b']);
    expect(r.trust.statement).toBe('Zcash details on this page come from source-a and source-b, public services run by others; the page compared their answers and did not check the Zcash chain itself. The BNB Chain details come from nodes of node-a and node-b; the page compared their answers. That this ZEC paid for this USDT is said by the route alone.');
    expect(r.trust.note).toMatch(/^The id of a transaction is recomputed from its bytes where a source hands them over: .*The block of the transaction, its time and the order of payments always rest on the sources\.$/);
    for (const c of r.checks) expect(c).toEqual({ id: expect.any(String), status: expect.any(String), expected: expect.any(String), actual: expect.any(String), source: expect.any(String), url: expect.toSatisfy((u) => u === null || typeof u === 'string') });
    expect(r.settlement.record).toMatchObject({ totalPaid: terms.amount, settlements: 1n, firstSettledBlock: 5001n, lastSettledBlock: 5001n });
    expect(r.settlement.history).toMatchObject({ status: 'complete', reason: null, blocksRead: 1, ignoredLogs: 0 });
  });
  it('PAID_ON_TIME_SHIELDED_ONE_SOURCE: the second source did not answer', async () => {
    const r = await run(sources({ b: new Error('rate limited') }));
    expect(r.verdict).toEqual({ code: 'PAID_ON_TIME_SHIELDED_ONE_SOURCE', label: 'Paid on time; shielded funding seen by one Zcash source only', reason: null, flags: ['SINGLE_ZCASH_SOURCE'] });
    expect(st(r, 'zcash-b')).toBe('unavailable');
    expect(r.trust.zcashTxMapping).toEqual(['source-a']);
    expect(r.trust.statement).toMatch(/^Only source-a answered/);
  });
  it('PAID_FROM_TRANSPARENT: the Zcash transaction has transparent inputs', async () => {
    const t = zinfo({ transparentInputs: 2 });
    const r = await run(sources({ a: t, b: t }));
    expect(r.verdict).toMatchObject({ code: 'PAID_FROM_TRANSPARENT', label: "Paid from transparent funds (the payer's address is visible)", flags: ['FUNDED_FROM_TRANSPARENT'] });
    expect(st(r, 'zcash-a')).toBe('fail');
  });
  it('PAID_LATE: the amount was reached after the expiry', async () => {
    const r = await run(sources({ bnb: { tx: { time: EXPIRY + 60 } } }));
    expect(r.verdict).toMatchObject({ code: 'PAID_LATE', label: 'Paid after the expiry', flags: ['LATE'] });
    expect(st(r, 'bnb-transfer')).toBe('fail');
    expect(r.checks[4]!.actual).toContain('late by 60 s');
  });
  it('on time at the exact expiry second', async () => {
    expect((await run(sources({ bnb: { tx: { time: EXPIRY } } }))).verdict.code).toBe('PAID_ON_TIME_SHIELDED');
  });
  it('AWAITING_SETTLEMENT: the transfer arrived and the record shows nothing settled', async () => {
    const r = await run(sources({ bnb: { settle: [], chain: { pending: terms.amount } } }));
    expect(r.verdict).toMatchObject({ code: 'AWAITING_SETTLEMENT', label: 'Delivered to the invoice address, not yet settled to the payee', flags: [] });
    expect(st(r, 'settlement')).toBe('pending');
    expect(r.checks[5]!.actual).toContain(`${terms.amount} waiting at the invoice address`);
  });
  it('AWAITING_SETTLEMENT: the transfer is complete and only a part is settled so far', async () => {
    const r = await run(sources({ bnb: { settle: [{ totalPaid: terms.amount / 2n }] } }));
    expect(r.verdict.code).toBe('AWAITING_SETTLEMENT');
    expect(st(r, 'settlement')).toBe('pending');
  });
  it('PARTIALLY_PAID: the transfers sum to less than the amount', async () => {
    const r = await run(sources({ bnb: { tx: { logs: [{ value: terms.amount / 2n }] }, settle: [{ totalPaid: terms.amount / 2n }] } }));
    expect(r.verdict).toMatchObject({ code: 'PARTIALLY_PAID', label: 'Partially paid', flags: [] });
    expect(st(r, 'bnb-transfer')).toBe('fail');
    expect(st(r, 'settlement')).toBe('fail');
  });
  it('IN_PROGRESS: the route is in each of its four working states', async () => {
    for (const status of ['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'INCOMPLETE_DEPOSIT', 'PROCESSING'] as const) {
      const r = await run(sources({ route: routeRec({ status, dest: [], origin: [] }) }));
      expect(r.verdict).toMatchObject({ code: 'IN_PROGRESS', label: 'Payment in progress', flags: [] });
      expect(r.verdict.reason).toContain(status);
      expect(st(r, 'route')).toBe('pending');
    }
  });
  it('IN_PROGRESS: the route reports SUCCESS and the destination transfer is not visible yet', async () => {
    const noHash = await run(sources({ route: routeRec({ dest: [] }) }));
    expect(noHash.verdict.code).toBe('IN_PROGRESS');
    expect(st(noHash, 'route')).toBe('pending');
    const notSeen = await run(sources({ bnb: { tx: { missing: true }, settle: [] } }));
    expect(notSeen.verdict.code).toBe('IN_PROGRESS');
    expect(notSeen.verdict.reason).toMatch(/not visible/);
    expect(st(notSeen, 'bnb-transfer')).toBe('pending');
  });
  it('REFUNDED: route status REFUNDED on a record that matches the terms', async () => {
    const r = await run(sources({ route: routeRec({ status: 'REFUNDED', dest: [] }) }));
    expect(r.verdict).toMatchObject({ code: 'REFUNDED', label: 'Refunded by the route' });
    // a refunded record that does not match the terms is not this invoice's refund
    expect((await run(sources({ route: routeRec({ status: 'REFUNDED', dest: [], recipient: OTHER }) }))).verdict.code).toBe('NOT_VERIFIABLE');
  });
  it('NOT_VERIFIABLE: always with a reason', async () => {
    const gone = await run(sources({ route: new RouteError('HTTP', 'not found', 404) }));
    expect(gone.verdict).toMatchObject({ code: 'NOT_VERIFIABLE', label: 'Not verifiable' });
    expect(gone.verdict.reason).toMatch(/route record unavailable/);
    expect(st(gone, 'route')).toBe('unavailable');
    expect((await run(sources({ route: routeRec({ status: 'FAILED', dest: [] }) }))).verdict.reason).toMatch(/FAILED/);
  });
  it('the codes and headlines are exactly the nine of the spec, in table order', () => {
    expect(VERDICT_CODES).toEqual(['NOT_VERIFIABLE', 'REFUNDED', 'IN_PROGRESS', 'PARTIALLY_PAID', 'AWAITING_SETTLEMENT', 'PAID_LATE', 'PAID_FROM_TRANSPARENT', 'PAID_ON_TIME_SHIELDED_ONE_SOURCE', 'PAID_ON_TIME_SHIELDED']);
    expect(VERDICT_HEADLINES).toEqual({
      NOT_VERIFIABLE: 'Not verifiable',
      REFUNDED: 'Refunded by the route',
      IN_PROGRESS: 'Payment in progress',
      PARTIALLY_PAID: 'Partially paid',
      AWAITING_SETTLEMENT: 'Delivered to the invoice address, not yet settled to the payee',
      PAID_LATE: 'Paid after the expiry',
      PAID_FROM_TRANSPARENT: "Paid from transparent funds (the payer's address is visible)",
      PAID_ON_TIME_SHIELDED_ONE_SOURCE: 'Paid on time; shielded funding seen by one Zcash source only',
      PAID_ON_TIME_SHIELDED: 'Paid on time from shielded funds',
    } satisfies Record<VerdictCode, string>);
    for (const h of Object.values(VERDICT_HEADLINES)) expect(h).not.toMatch(FORBIDDEN);
  });
});

describe('verifyReceipt: one test per flag', () => {
  const flagsOf = async (o: Parameters<typeof sources>[0]): Promise<VerdictFlag[]> => (await run(sources(o))).verdict.flags;
  it('the flags are the six of the spec, reported in that order', async () => {
    expect(VERDICT_FLAGS).toEqual(['LATE', 'FUNDED_FROM_TRANSPARENT', 'SINGLE_ZCASH_SOURCE', 'SINGLE_BNB_NODE', 'OVERPAID', 'HISTORY_INCOMPLETE']);
    // every fact at once: late, transparent, one source, one node, overpaid, history unreadable
    const t = zinfo({ transparentInputs: 1 });
    const s = sources({ zcash: [zsrc('only', t)], bnb: { tx: { time: EXPIRY + 1, logs: [{ value: terms.amount + 5n }] }, settle: [{ totalPaid: terms.amount + 5n }], chain: { blockReceipts: 'throw', getLogs: 'throw' } } });
    const r = await run({ ...s, bnb: [{ operator: 'node-a', read: s.bnb }] });
    expect(r.verdict.code).toBe('PAID_LATE');
    expect(r.verdict.flags).toEqual([...VERDICT_FLAGS]);
  });
  it('LATE', async () => {
    expect(await flagsOf({ bnb: { tx: { time: EXPIRY + 1 } } })).toEqual(['LATE']);
    // also while the payee is not paid yet: the headline is "awaiting settlement", the flag carries the lateness
    const r = await run(sources({ bnb: { tx: { time: EXPIRY + 1 }, settle: [] } }));
    expect(r.verdict).toMatchObject({ code: 'AWAITING_SETTLEMENT', flags: ['LATE'] });
  });
  it('FUNDED_FROM_TRANSPARENT, on every verdict that reports money', async () => {
    const t = zinfo({ transparentInputs: 3 });
    expect(await flagsOf({ a: t, b: t })).toEqual(['FUNDED_FROM_TRANSPARENT']);
    expect(await flagsOf({ a: t, b: t, bnb: { tx: { time: EXPIRY + 5 } } })).toEqual(['LATE', 'FUNDED_FROM_TRANSPARENT']);
    expect(await flagsOf({ a: t, b: t, bnb: { settle: [] } })).toEqual(['FUNDED_FROM_TRANSPARENT']);
  });
  it('SINGLE_ZCASH_SOURCE', async () => {
    expect(await flagsOf({ a: new Error('down') })).toEqual(['SINGLE_ZCASH_SOURCE']);
    expect(await flagsOf({ zcash: [zsrc('x', zinfo())] })).toEqual(['SINGLE_ZCASH_SOURCE']);
    expect(await flagsOf({})).toEqual([]);
  });
  it('OVERPAID: the record or the transfers exceed the amount', async () => {
    const over = await run(sources({ bnb: { tx: { logs: [{ value: terms.amount + 1n }] }, settle: [{ totalPaid: terms.amount + 1n }] } }));
    expect(over.verdict).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: ['OVERPAID'] });
    // money that reached the invoice address by another way than the route still shows in the record
    expect(await flagsOf({ bnb: { settle: [{ totalPaid: terms.amount }, { totalPaid: terms.amount * 2n }] } })).toEqual(['OVERPAID']);
  });
  it('HISTORY_INCOMPLETE: the record is settled and the events could not all be read', async () => {
    expect(await flagsOf({ bnb: { chain: { blockReceipts: 'throw', getLogs: 'throw' } } })).toEqual(['HISTORY_INCOMPLETE']);
    expect(await flagsOf({ bnb: { settle: [{ payee: OTHER }] } })).toEqual(['HISTORY_INCOMPLETE']);
    // nothing settled yet: there is no history to miss
    expect(await flagsOf({ bnb: { settle: [], chain: { blockReceipts: 'throw', getLogs: 'throw' } } })).toEqual([]);
  });
});

describe('verifyReceipt: failures that must not be hidden', () => {
  it('the two Zcash sources disagree', async () => {
    const r = await run(sources({ b: zinfo({ outputs: [{ address: DEPOSIT, valueZat: QUOTED + 1n }] }) }));
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(r.verdict.reason).toMatch(/disagree/);
    expect(r.checks[3]).toMatchObject({ id: 'zcash-b', status: 'fail' });
    expect((await run(sources({ b: zinfo({ transparentInputs: 1 }) }))).verdict.reason).toMatch(/disagree/);
    expect((await run(sources({ b: zinfo({ height: 3_700_001 }) }))).verdict.reason).toMatch(/disagree/);
  });
  it('a third source that disagrees outweighs two that agree', async () => {
    const r = await run(sources({ zcash: [zsrc('a', zinfo()), zsrc('b', zinfo()), zsrc('c', zinfo({ transparentInputs: 1 }))] }));
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(r.verdict.reason).toMatch(/disagree/);
    expect(r.verdict.flags).toContain('FUNDED_FROM_TRANSPARENT');
  });
  it('a second source that does not know the transaction is not the same as a second source that is down', async () => {
    const unknown = await run(sources({ b: null }));
    expect(unknown.verdict.code).toBe('NOT_VERIFIABLE');
    expect(st(unknown, 'zcash-b')).toBe('pending');
    const down = await run(sources({ b: new Error('rate limited') }));
    expect(st(down, 'zcash-b')).toBe('unavailable');
    expect(down.verdict.code).toBe('PAID_ON_TIME_SHIELDED_ONE_SOURCE');
  });
  it('sources are used in list order; a later source steps in when an earlier one is down', async () => {
    const r = await run(sources({ zcash: [zsrc('first', new Error('down')), zsrc('second', zinfo()), zsrc('third', zinfo())] }));
    expect(r.verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    expect(r.checks[2]!.source).toBe('second');
    expect(r.checks[3]!.source).toBe('third');
    expect(r.trust.zcashTxMapping).toEqual(['second', 'third']);
  });
  it('the trust statement names the sources by their labels and says which of them recomputed the id', async () => {
    const a = { ...zsrc('zecblock', zinfo({ idCheckedFromBytes: true })), label: 'ZecBlock' };
    const b = { ...zsrc('blockchair', zinfo({ idCheckedFromBytes: false })), label: 'Blockchair' };
    const r = await run(sources({ zcash: [a, b] }));
    expect(r.verdict.code).toBe('PAID_ON_TIME_SHIELDED'); // idCheckedFromBytes is not part of the comparison
    expect(r.trust).toMatchObject({ zcashTxMapping: ['zecblock', 'blockchair'], idRecomputedBy: ['zecblock'] });
    expect(r.trust.statement).toBe('Zcash details on this page come from ZecBlock and Blockchair, public services run by others; the page compared their answers and did not check the Zcash chain itself. What the transaction pays, and from what, follows from its id, which was recomputed from the bytes that ZecBlock handed over. Its block, its time and the order of payments rest on the services. The BNB Chain details come from nodes of node-a and node-b; the page compared their answers. That this ZEC paid for this USDT is said by the route alone.');
    const one = await run(sources({ zcash: [a] }));
    expect(zcashPart(one.trust.statement)).toBe('Only ZecBlock answered, so the Zcash payment is not confirmed by a second source.');
    const none = await run(sources({ a: null, b: null }));
    expect([none.trust.zcashTxMapping, zcashPart(none.trust.statement)]).toEqual([[], 'No Zcash source confirmed the transaction.']);
  });
  it('no Zcash source at all, or none that answers', async () => {
    const none = await run(sources({ zcash: [] }));
    expect(none.verdict.code).toBe('NOT_VERIFIABLE');
    expect(st(none, 'zcash-a')).toBe('unavailable');
    const down = await run(sources({ a: new Error('x'), b: new Error('y') }));
    expect(down.verdict.code).toBe('NOT_VERIFIABLE');
    expect(down.verdict.reason).toMatch(/no Zcash source could be read/);
  });
  it('Zcash transaction not mined, or paying too little', async () => {
    expect((await run(sources({ a: zinfo({ height: null }), b: zinfo({ height: null }) }))).verdict.code).toBe('NOT_VERIFIABLE');
    const low = zinfo({ outputs: [{ address: DEPOSIT, valueZat: QUOTED - 1n }] });
    const r = await run(sources({ a: low, b: low }));
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(st(r, 'zcash-a')).toBe('fail');
  });
  it('route record that does not match the terms', async () => {
    const r = await run(sources({ route: routeRec({ recipient: OTHER }) }));
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(st(r, 'route')).toBe('fail');
    expect(st(await run(sources({ route: routeRec({ amount: '1' }) })), 'route')).toBe('fail');
    expect(st(await run(sources({ route: routeRec({ origin: ['ff'.repeat(32)] }) })), 'route')).toBe('fail');
  });
  it('invalid terms or receipt data', async () => {
    const r = await run(sources(), { terms: { ...terms, amount: 0n } });
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(st(r, 'terms')).toBe('fail');
    expect(r.checks.slice(1).every((c) => c.status === 'unavailable')).toBe(true);
    const bad = await verifyReceipt({ terms, depositAddress: 'nope', zcashTxid: TXID }, sources());
    expect(st(bad, 'terms')).toBe('fail');
    // a payee that the contract refuses (the factory or the vault implementation)
    for (const payee of [FACTORY, VAULT_IMPL]) expect(st(await run(sources(), { terms: { ...terms, payee } }), 'terms')).toBe('fail');
    // input that is not even an object
    const junk = await verifyReceipt(null as never, sources());
    expect(junk.verdict.code).toBe('NOT_VERIFIABLE');
  });
  it('a settlement event with the wrong payee is ignored; it can neither make nor break the verdict', async () => {
    // The record in contract storage decides. A log is detail, and a log that does not match the terms is not used.
    const r = await run(sources({ bnb: { settle: [{ payee: OTHER }] } }));
    expect(st(r, 'settlement')).toBe('pass');
    expect(r.verdict).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: ['HISTORY_INCOMPLETE'] });
    expect(r.settlement.history).toMatchObject({ status: 'unavailable', events: [], ignoredLogs: 1 });
  });
  it('a failed destination transaction; an unreadable record; unreadable logs', async () => {
    expect((await run(sources({ bnb: { tx: { status: 'reverted' } } }))).verdict.code).toBe('NOT_VERIFIABLE');
    const noRecord = await run(sources({ bnb: { settle: 'throw' } }));
    expect(st(noRecord, 'settlement')).toBe('unavailable');
    expect(noRecord.verdict.code).toBe('NOT_VERIFIABLE');
    const noLogs = await run(sources({ bnb: { chain: { blockReceipts: 'throw', getLogs: 'throw' } } }));
    expect(st(noLogs, 'settlement')).toBe('pass');
    expect(noLogs.verdict.code).toBe('PAID_ON_TIME_SHIELDED');
  });
  it('cumulative settles: the record holds the running total and the history lists both events', async () => {
    const r = await run(sources({ bnb: { settle: [{ totalPaid: terms.amount / 2n }, { totalPaid: terms.amount }] } }));
    expect(r.verdict).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: [] });
    expect(r.settlement.history?.events.map((e) => [e.blockNumber, e.amountSwept, e.previousSettledBlock])).toEqual([[5001n, terms.amount / 2n, 0n], [5002n, terms.amount / 2n, 5001n]]);
  });
});

describe('verifyReceipt: native BNB (off the default allow list)', () => {
  const nt = nativeTerms({ expiry: BigInt(EXPIRY) });
  const vault = invoiceAddress(nt, { factory: FACTORY, vaultImplementation: VAULT_IMPL });
  const chain = (tx: Parameters<typeof fakeChain>[0]['tx'], settled: boolean) =>
    fakeChain({ factory: FACTORY, invoiceId: invoiceId(nt, FACTORY), vault, token: nt.token, payee: PAYEE, amountDue: nt.amount, expiry: nt.expiry, refHash: refHash(nt), defaultTime: EXPIRY - 3600, tx, settlements: settled ? [{}] : [] });
  const route = routeRec({ recipient: vault, asset: ASSET_ID_BNB, amount: nt.amount.toString() });
  const base = sources({ route });
  it('is refused by default and accepted when the caller passes the list with native BNB', async () => {
    const refused = await run({ ...base, bnb: chain({ nativeValue: nt.amount, logs: [] }, true) }, { terms: nt });
    expect(st(refused, 'terms')).toBe('fail');
    expect(refused.verdict.reason).toMatch(/TOKEN_NOT_ALLOWED/);
    const r = await run({ ...base, allowedTokens: TOKENS_WITH_NATIVE, bnb: chain({ nativeValue: nt.amount, logs: [] }, true) }, { terms: nt });
    expect(line(r)).toBe('PAID_ON_TIME_SHIELDED [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass]');
  });
  it('native BNB delivered inside a contract call is not visible: the check is unavailable, never a failure or a pass', async () => {
    const r = await run({ ...base, allowedTokens: TOKENS_WITH_NATIVE, bnb: chain({ nativeTo: OTHER, nativeValue: nt.amount, logs: [] }, true) }, { terms: nt });
    expect(st(r, 'bnb-transfer')).toBe('unavailable');
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(r.verdict.reason).toMatch(/not visible without traces/);
  });
});

describe('verifyReceipt is deterministic, pure, and does not throw on malformed source data', () => {
  it('same inputs, same output, and it does not touch the clock', async () => {
    const realNow = Date.now;
    Date.now = () => { throw new Error('clock read'); };
    try {
      const a = await run(sources());
      const b = await run(sources());
      expect(a).toEqual(b);
    } finally {
      Date.now = realNow;
    }
  });
  it('route records of any shape give a result, never an exception', async () => {
    const shapes: unknown[] = [null, undefined, 1, 'x', [], {}, { status: 'SUCCESS' }, { status: 'NOPE' }, { status: 'SUCCESS', swapDetails: null }, { status: 'SUCCESS', swapDetails: { destinationChainTxHashes: 'x', originChainTxHashes: [null, 1, {}] } },
      { status: 'SUCCESS', swapDetails: {}, quoteResponse: null }, { status: 'SUCCESS', swapDetails: {}, quoteResponse: { quote: null, quoteRequest: [] } }, { status: 'SUCCESS', swapDetails: {}, quoteResponse: { quote: { amountIn: {} }, quoteRequest: { recipient: 5, amount: null } } }];
    for (const shape of shapes) {
      const r = await run({ ...sources(), route: { status: async () => shape as StatusResponse } });
      expect(r.verdict.code, JSON.stringify(shape)).toBe('NOT_VERIFIABLE');
      expect(r.verdict.reason).toBeTruthy();
      expect(r.checks).toHaveLength(6);
    }
  });
  it('Zcash answers of any shape make that source unavailable', async () => {
    const shapes: unknown[] = [1, 'x', [], {}, { txid: TXID }, { ...zinfo(), outputs: 'x' }, { ...zinfo(), outputs: [{ address: 5, valueZat: 1n }] }, { ...zinfo(), outputs: [{ address: DEPOSIT, valueZat: 1.5 }] }, { ...zinfo(), outputs: [{ address: DEPOSIT, valueZat: -1n }] },
      { ...zinfo(), height: -1 }, { ...zinfo(), height: 1.5 }, { ...zinfo(), transparentInputs: -1 }, { ...zinfo(), transparentInputs: '0' }, { ...zinfo(), blockTime: 'x' }, { ...zinfo(), txid: 'ee'.repeat(32) }];
    for (const shape of shapes) {
      const r = await run(sources({ a: shape as never, b: shape as never }));
      expect(r.verdict.code, JSON.stringify(shape, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v))).toBe('NOT_VERIFIABLE');
      expect(st(r, 'zcash-a')).toBe('unavailable');
      // with one good source next to it, the bad one is simply not counted
      const one = await run(sources({ a: shape as never }));
      expect(one.verdict.code).toBe('PAID_ON_TIME_SHIELDED_ONE_SOURCE');
    }
  });
  it('BNB Chain answers of any shape make the check unavailable', async () => {
    const good = sources();
    const broken = (over: Record<string, unknown>) => ({ ...good, bnb: { ...(good.bnb as object), ...over } as never });
    for (const over of [
      { getTransactionReceipt: async () => ({}) }, { getTransactionReceipt: async () => ({ status: 'success', blockNumber: 5, logs: [] }) }, { getTransactionReceipt: async () => ({ status: 'success', blockNumber: 5n, logs: 'x' }) },
      { getBlock: async () => null }, { getBlock: async () => ({ timestamp: 'x' }) }, { getBlock: async () => ({ timestamp: 0n }) },
    ]) {
      const r = await run(broken(over));
      expect(st(r, 'bnb-transfer')).toBe('unavailable');
      expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    }
    for (const record of [null, [], [1n, 2n, 3n], [terms.amount, 5001n, 5001n, '1'], [-1n, 0n, 0n, 0n], [terms.amount, 0n, 0n, 0n], [0n, 5n, 5n, 1n], [terms.amount, 9n, 5n, 1n], { totalPaid: terms.amount }]) {
      const r = await run(sources({ bnb: { chain: { record } } }));
      expect(st(r, 'settlement'), String(record)).toBe('unavailable');
      expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    }
    // statusOf is detail: when it fails, the record still decides
    const r = await run(sources({ bnb: { chain: { statusOf: 'throw' } } }));
    expect(r.verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    expect(r.settlement.record?.pending).toBeNull();
  });
  it('a destination entry that is not a transaction hash makes the transfer check unavailable: no verdict from a partly read record', async () => {
    // Draft 3 (R3-F11): the entry is named, nothing is read, and the verdict is NOT_VERIFIABLE (draft 2 dropped it without a word)
    const r = await run(sources({ route: routeRec({ dest: ['0x1234', 'not a hash', DEST] }) }));
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(st(r, 'bnb-transfer')).toBe('unavailable');
    // Draft 5 (R5-F2): the entry is named by position and kind; the text the route chose is never shown
    expect(r.checks[4]!.actual).toContain('entry 1: a text of 6 characters that is not a transaction hash in the destination hash list');
    expect(r.checks[4]!.actual).toContain('entry 2: a text of 10 characters that is not a transaction hash in the destination hash list');
    expect(r.checks[4]!.actual).not.toContain('0x1234');
    expect(r.checks[4]!.actual).not.toContain('not a hash');
    const none = await run(sources({ route: routeRec({ dest: ['0x1234', ''] }) }));
    expect(none.verdict.code).toBe('NOT_VERIFIABLE');
    // trimmed and lowercased, the same hash twice is one hash
    const spelled = await run(sources({ route: routeRec({ dest: [` ${DEST.toUpperCase().replace('0X', '0x')}\n`, DEST] }) }));
    expect(spelled.verdict.code).toBe('PAID_ON_TIME_SHIELDED');
  });
  it('user-facing text of a result carries none of the forbidden words', async () => {
    for (const o of [{}, { b: new Error('x') }, { bnb: { settle: [] as [] } }, { route: routeRec({ status: 'PROCESSING' as const }) }, { a: null, b: null }]) {
      const r = await run(sources(o));
      expect(JSON.stringify(r, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).not.toMatch(FORBIDDEN);
    }
  });
});
