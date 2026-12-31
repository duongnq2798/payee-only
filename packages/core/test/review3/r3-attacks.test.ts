// Review 3 (2026-12-22): attacks on the reworked parts that the library withstood. EVERY TEST IN THIS FILE PASSES.
// The last block ("CURRENT BEHAVIOUR") pins behaviour that follows SPEC draft 2 as written but that the review
// questions; those tests need a decision on the SPEC, not a code fix.
// SIMULATED sources only, plus the recorded fixtures of the earlier runs. No network.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getAddress, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { readSettlementHistory, readSettlementRecord, type BnbReader } from '../../src/bnb.js';
import { MAX_HISTORY_HOPS } from '../../src/constants.js';
import { checkQuoteAgainstAddress as validateQuoteResponse, type QuoteRulesContext as QuoteContext } from '../../src/route.js';
import { QuoteValidationError, formatZatoshi, type QuoteProblem, type QuoteRequest } from '../../src/route.js';
import { TermsError, decodePayLink, decodeReceiptLink, encodePayLink, encodeReceiptLink, validateTerms } from '../../src/terms.js';
import { NO_SIGNATURE, FLAGS_WITH_TWO_NODES, VERDICT_CODES, verifyReceipt, type VerdictCode, type VerdictFlag } from '../two-nodes.js';
import { SourceError, blockchairSource, chainsafeLightwalletdSource, txInfoProblem, zecblockSource } from '../../src/zcash/sources.js';
import { TruncatedTx, parseTransparentPrefix } from '../../src/zcash/tx.js';
import { blockHashOf, settledLog, type FakeLogFields } from '../fake-chain.js';
import { DEPOSIT, FACTORY, PAYEE, PIN, REFUND, TXID, VAULT_IMPL, goodJson, rawBlob, sampleTerms, SYN_AMOUNT_IN, SYN_INVOICE, SYN_NOW, SYN_TERMS } from '../helpers.js';
import { DEST, EXPIRY, ID, OTHER, PAID_CODES, QUOTED, RH, VAULT, line, routeRec, run, sources, st, terms, zinfo, zsrc } from '../review/harness.js';

const read = (p: string): any => JSON.parse(readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8'));
const paid = PAID_CODES as readonly string[];
const A = terms.amount;
const MAX_UINT256 = (1n << 256n) - 1n;
/** JSON for test labels; bigint written as 5n. */
const J = (v: unknown): string => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? `${x}n` : x)) ?? String(v);

describe('R3 verdict table: every code and every flag is reachable from inputs that support it', () => {
  const cases: Array<[VerdictCode, VerdictFlag[], Parameters<typeof sources>[0]]> = [
    ['PAID_ON_TIME_SHIELDED', [], {}],
    ['PAID_ON_TIME_SHIELDED_ONE_SOURCE', ['SINGLE_ZCASH_SOURCE'], { b: new Error('down') }],
    ['PAID_FROM_TRANSPARENT', ['FUNDED_FROM_TRANSPARENT'], { a: zinfo({ transparentInputs: 1 }), b: zinfo({ transparentInputs: 1 }) }],
    ['PAID_LATE', ['LATE'], { bnb: { tx: { time: EXPIRY + 1 } } }],
    ['PAID_LATE', ['LATE', 'FUNDED_FROM_TRANSPARENT', 'SINGLE_ZCASH_SOURCE', 'OVERPAID', 'HISTORY_INCOMPLETE'], {
      zcash: [zsrc('only', zinfo({ transparentInputs: 3, blockTime: EXPIRY }))],
      bnb: { tx: { time: EXPIRY + 1, logs: [{ value: A + 1n }] }, settle: [{ totalPaid: A + 1n }], chain: { blockReceipts: 'throw', getLogs: 'throw' } },
    }],
    ['AWAITING_SETTLEMENT', [], { bnb: { settle: [] } }],
    ['AWAITING_SETTLEMENT', ['HISTORY_INCOMPLETE'], { bnb: { settle: [{ totalPaid: A / 2n }], chain: { blockReceipts: 'unsupported', getLogs: 'unsupported' } } }],
    ['PARTIALLY_PAID', [], { bnb: { tx: { logs: [{ value: A - 1n }] }, settle: [] } }],
    ['IN_PROGRESS', [], { route: routeRec({ status: 'PROCESSING', dest: [] }), bnb: { settle: [] } }],
    ['IN_PROGRESS', [], { bnb: { tx: { missing: true }, settle: [] } }],
    ['REFUNDED', [], { route: routeRec({ status: 'REFUNDED', dest: [] }), bnb: { settle: [] } }],
    ['NOT_VERIFIABLE', [], { a: new Error('down'), b: new Error('down'), bnb: { settle: [] } }],
    ['PAID_ON_TIME_SHIELDED', ['OVERPAID'], { bnb: { tx: { logs: [{ value: A + 5n }] }, settle: [{ totalPaid: A + 5n }] } }],
  ];
  it.each(cases)('%s with flags %j', async (code, flags, over) => {
    const r = await run(sources(over));
    expect(r.verdict.code, line(r)).toBe(code);
    expect(r.verdict.flags, line(r)).toEqual(flags);
    if (code === 'NOT_VERIFIABLE' || code === 'IN_PROGRESS') expect(r.verdict.reason).toBeTruthy();
  });
  it('the list above reaches all nine codes and all five flags', () => {
    expect(new Set(cases.map((c) => c[0]))).toEqual(new Set(VERDICT_CODES));
    expect(new Set(cases.flatMap((c) => c[1]))).toEqual(new Set(FLAGS_WITH_TWO_NODES));
  });
  it('the boundary of "late": the amount reached exactly at the expiry is on time, one second later is late', async () => {
    expect((await run(sources({ bnb: { tx: { time: EXPIRY } } }))).verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    expect((await run(sources({ bnb: { tx: { time: EXPIRY + 1 } } }))).verdict.code).toBe('PAID_LATE');
  });
  it('late is judged at the transaction that completes the amount, in block order, whatever order the route lists', async () => {
    const h1 = `0x${'a1'.repeat(32)}` as Hex;
    const h2 = `0x${'b2'.repeat(32)}` as Hex;
    const txs = { [h1]: { block: 10n, time: EXPIRY - 10, logs: [{ value: A / 2n }] }, [h2]: { block: 20n, time: EXPIRY + 10, logs: [{ value: A / 2n }] } };
    for (const dest of [[h1, h2], [h2, h1]]) {
      const r = await run(sources({ route: routeRec({ dest }), bnb: { txs } }));
      expect(r.verdict, line(r)).toMatchObject({ code: 'PAID_LATE', flags: ['LATE'] });
    }
    // the first transaction alone already covers the amount: the later one does not make it late
    const early = { [h1]: { block: 10n, time: EXPIRY - 10 }, [h2]: { block: 20n, time: EXPIRY + 10, logs: [{ value: 1n }] } };
    const r = await run(sources({ route: routeRec({ dest: [h2, h1] }), bnb: { txs: early, settle: [{ totalPaid: A + 1n }] } }));
    expect(r.verdict, line(r)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: ['OVERPAID'] });
  });
});

describe('R3 verdict table: one unavailable check at a time never yields a verdict that states a fact', () => {
  const junkRoute: unknown[] = [null, 5, 'x', [], {}, { status: 'DONE' }, { status: 'SUCCESS' }, { status: 'SUCCESS', swapDetails: 5, quoteResponse: 'x' },
    { status: 'SUCCESS', swapDetails: { destinationChainTxHashes: [null, 5, { hash: 5 }, { hash: DEST }], originChainTxHashes: 'x' }, quoteResponse: { quote: [], quoteRequest: null } }];
  it.each(junkRoute.map((j) => [J(j), j]))('route record %s: NOT_VERIFIABLE, no throw', async (_l, j) => {
    const s = sources();
    s.route = { status: async () => j as never };
    const r = await run(s);
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
  });
  const junkZ: unknown[] = [5, 'x', [], {}, { txid: TXID }, { ...zinfo(), outputs: 'x' }, { ...zinfo(), outputs: [{ address: DEPOSIT, valueZat: '1500000' }] },
    { ...zinfo(), outputs: [{ address: DEPOSIT, valueZat: 1500000 }] }, { ...zinfo(), outputs: [{ address: DEPOSIT, valueZat: 1.5 }] }, { ...zinfo(), height: 0 }, { ...zinfo(), height: -1 },
    { ...zinfo(), height: 1.5 }, { ...zinfo(), height: NaN }, { ...zinfo(), height: Infinity }, { ...zinfo(), height: '3700000' }, { ...zinfo(), blockTime: '5' }, { ...zinfo(), blockTime: 0 },
    { ...zinfo(), transparentInputs: -1 }, { ...zinfo(), transparentInputs: '0' }, { ...zinfo(), txid: TXID.toUpperCase() }, { ...zinfo(), txid: `0x${TXID}` }, { ...zinfo(), version: 'five' }];
  it('a Zcash answer of an unexpected shape, from both sources: NOT_VERIFIABLE; from the second only: one-source verdict', async () => {
    for (const j of junkZ) {
      const both = await run(sources({ zcash: [{ name: 'a', getTx: async () => j as never }, { name: 'b', getTx: async () => j as never }] }));
      expect(both.verdict.code, `${J(j)} ${line(both)}`).toBe('NOT_VERIFIABLE');
      expect(st(both, 'zcash-a')).toBe('unavailable');
      const second = await run(sources({ zcash: [zsrc('a', zinfo()), { name: 'b', getTx: async () => j as never }] }));
      expect(line(second), J(j)).toBe('PAID_ON_TIME_SHIELDED_ONE_SOURCE [terms:pass route:pass zcash-a:pass zcash-b:unavailable bnb-transfer:pass settlement:pass] {SINGLE_ZCASH_SOURCE}');
    }
  });
  it('no Zcash source, or a list that holds no usable source: NOT_VERIFIABLE', async () => {
    for (const zcash of [[], [null], [{}], [{ name: 'x' }], [{ getTx: async () => zinfo() }], 'x', null, undefined]) {
      const s = sources();
      (s as { zcash: unknown }).zcash = zcash;
      const r = await run(s);
      expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
    }
  });
  const junkReceipt: unknown[] = [{}, { status: 'success' }, { status: 'success', blockNumber: 5, logs: [] }, { status: 'success', blockNumber: 5n }, { status: 'success', blockNumber: 5n, logs: 'x' },
    { status: '0x1', blockNumber: 5n, logs: [] }, { status: 1, blockNumber: 5n, logs: [] }, 5, 'x', []];
  it('a transaction receipt of an unexpected shape: the transfer check is unavailable, the verdict NOT_VERIFIABLE', async () => {
    for (const j of junkReceipt) {
      const s = sources();
      s.bnb = { ...s.bnb, getTransactionReceipt: (async () => j) as never };
      const r = await run(s);
      expect(st(r, 'bnb-transfer'), `${J(j)} ${line(r)}`).toBe('unavailable');
      expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    }
  });
  it('a missing receipt (null or undefined) is "not visible yet": IN_PROGRESS, never a paid verdict', async () => {
    for (const j of [null, undefined]) {
      const s = sources();
      s.bnb = { ...s.bnb, getTransactionReceipt: (async () => j) as never };
      expect((await run(s)).verdict.code).toBe('IN_PROGRESS');
    }
  });
  it('logs of an unexpected shape inside a good receipt count as no transfer; a block of an unexpected shape makes the check unavailable', async () => {
    const s = sources();
    s.bnb = { ...s.bnb, getTransactionReceipt: (async ({ hash }: { hash: string }) => ({ transactionHash: hash, status: 'success', blockNumber: 5n, blockHash: blockHashOf(5n), logs: [null, 5, 'x', {}, { address: 5 }, { address: terms.token, topics: 'x' }, { address: terms.token, topics: [null] }, { address: terms.token, topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'], data: '0x' }] })) as never };
    const r = await run(s);
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
    expect(r.verdict.reason).toMatch(/carries no transfer/);
    for (const block of [null, {}, { timestamp: 0n }, { timestamp: 1798000000 }, { timestamp: '1798000000' }, { timestamp: 1_798_000_000_000n * 1000n }]) {
      const s2 = sources();
      s2.bnb = { ...s2.bnb, getBlock: (async () => block) as never };
      const r2 = await run(s2);
      expect(st(r2, 'bnb-transfer'), J(block)).toBe('unavailable');
      expect(r2.verdict.code).toBe('NOT_VERIFIABLE');
    }
  });
  it('junk in every source at once: no throw, NOT_VERIFIABLE, five checks that do not pass', async () => {
    const junk = new Proxy({}, { get: () => () => Promise.resolve(Symbol('junk')) });
    const r = await verifyReceipt({ terms, depositAddress: DEPOSIT, zcashTxid: TXID }, { route: junk as never, zcash: [junk as never], bnb: junk as never, factory: FACTORY, vaultImplementation: VAULT_IMPL });
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(r.checks.filter((c) => c.status === 'pass').map((c) => c.id)).toEqual(['terms']);
    // sources that are not objects at all
    for (const s of [null, undefined, 5, {}, { route: null, zcash: null, bnb: null, factory: FACTORY, vaultImplementation: VAULT_IMPL }]) {
      const r2 = await verifyReceipt({ terms, depositAddress: DEPOSIT, zcashTxid: TXID }, s as never);
      expect(r2.verdict.code).toBe('NOT_VERIFIABLE');
    }
    for (const input of [null, undefined, 5, {}, { terms: null }, { terms, depositAddress: 5, zcashTxid: TXID }, { terms, depositAddress: DEPOSIT, zcashTxid: TXID.toUpperCase() }, { terms, depositAddress: DEPOSIT, zcashTxid: `${TXID}\n` }]) {
      const r3 = await verifyReceipt(input as never, sources());
      expect(r3.verdict.code).toBe('NOT_VERIFIABLE');
      expect(r3.checks[0]!.status).toBe('fail');
    }
  });
});

describe('R3 settlement read: the record decides, and only a plausible record', () => {
  const rec = (record: unknown, statusOf?: unknown): Parameters<typeof sources>[0] => ({ bnb: { chain: { record, ...(statusOf === undefined ? {} : { statusOf }) } } });
  it('an answer that is not four unsigned integers (no code at the factory, wrong length, wrong types): unavailable, NOT_VERIFIABLE', async () => {
    for (const record of ['0x', '', null, [], [A], [A, 5001n, 5001n], [A, 5001n, 5001n, 1n, 0n], [Number(A), 5001, 5001, 1], [A.toString(), '5001', '5001', '1'], [-1n, 5001n, 5001n, 1n], { totalPaid: A, firstSettledBlock: 1n, lastSettledBlock: 1n, settlements: 1n }]) {
      const r = await run(sources(rec(record)));
      expect(st(r, 'settlement'), J(record)).toBe('unavailable');
      expect(r.verdict.code).toBe('NOT_VERIFIABLE');
      expect(r.settlement).toEqual({ record: null, history: null });
    }
  });
  it('a record that no settle can produce: unavailable, NOT_VERIFIABLE', async () => {
    for (const record of [[A, 0n, 0n, 0n], [0n, 5n, 5n, 0n], [0n, 5n, 5n, 1n], [A, 0n, 5n, 1n], [A, 9n, 5n, 2n]]) {
      const r = await run(sources(rec(record)));
      expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
      expect(r.verdict.reason).toMatch(/no settle can produce/);
    }
  });
  it('totalPaid at the saturation value: settled, flagged as overpaid, the history cannot be complete', async () => {
    const r = await run(sources(rec([MAX_UINT256, 5001n, 5001n, 1n], [3, MAX_UINT256, 0n])));
    expect(r.verdict, line(r)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: ['OVERPAID', 'HISTORY_INCOMPLETE'] });
    expect(r.settlement.record).toMatchObject({ totalPaid: MAX_UINT256, pending: 0n });
  });
  it('statusOf fails, answers with another shape or with another total: the verdict stays, pending is unknown and the reason is kept', async () => {
    for (const statusOf of ['throw', null, [], [2, A], [2, A, -1n], [2, '25', 0n], [2, A - 1n, 0n], [0, 0n, 0n]]) {
      const r = await run(sources(rec(undefined, statusOf)));
      expect(r.verdict.code, line(r)).toBe('PAID_ON_TIME_SHIELDED');
      expect(r.settlement.record!.pending).toBeNull();
      expect(r.settlement.record!.pendingNote).toBeTruthy();
    }
  });
  it('a pending balance never counts as settled: delivered in full and waiting at the invoice address is AWAITING_SETTLEMENT', async () => {
    const r = await run(sources({ bnb: { settle: [], chain: { pending: A * 10n } } }));
    expect(r.verdict.code).toBe('AWAITING_SETTLEMENT');
    expect(st(r, 'settlement')).toBe('pending');
  });
  it('a log alone never settles: a full, well-formed InvoiceSettled log with an empty record stays AWAITING_SETTLEMENT', async () => {
    const r = await run(sources({ bnb: { settle: [], chain: { extraLogs: [{ block: 5001n, amountSwept: A, totalPaid: A, status: 2 }] } } }));
    expect(r.verdict.code, line(r)).toBe('AWAITING_SETTLEMENT');
    expect(r.settlement.history).toMatchObject({ status: 'complete', events: [], blocksRead: 0 });
  });
  it('readSettlementRecord reads invoices(id) of the pinned factory for the id of these terms', async () => {
    const seen: Array<{ address: unknown; functionName: unknown; args: unknown }> = [];
    const reader = { readContract: async (a: { address: unknown; functionName: unknown; args: unknown }) => (seen.push(a), a.functionName === 'invoices' ? [A, 7n, 9n, 2n] : [2, A, 3n]) } as unknown as BnbReader;
    expect(await readSettlementRecord(reader, { factory: FACTORY, terms })).toEqual({ totalPaid: A, firstSettledBlock: 7n, lastSettledBlock: 9n, settlements: 2n, pending: 3n, pendingNote: null });
    expect(seen[0]).toMatchObject({ address: FACTORY, functionName: 'invoices', args: [ID] });
    expect(seen[1]).toMatchObject({ address: FACTORY, functionName: 'statusOf', args: [{ token: terms.token, payee: PAYEE, amount: A, expiry: terms.expiry, refHash: RH }] });
  });
});

describe('R3 history reader: block by block, bounded, and never "complete" on a broken chain', () => {
  const base: FakeLogFields = { emitter: FACTORY, invoiceId: ID, payee: PAYEE, token: terms.token, amountDue: A, amountSwept: A, totalPaid: A, status: 2, expiry: terms.expiry, refHash: RH, vault: VAULT, previousSettledBlock: 0n, removed: false };
  const expectTerms = { payee: PAYEE, token: terms.token, amountDue: A, expiry: terms.expiry, refHash: RH, vault: VAULT };
  const H = async (blocks: Record<string, unknown>, record: { totalPaid: bigint; lastSettledBlock: bigint; settlements: bigint }, maxHops?: number) => {
    const calls: bigint[] = [];
    const reader = { getBlockReceipts: async ({ blockNumber }: { blockNumber: bigint }) => {
      calls.push(blockNumber);
      const b = blocks[blockNumber.toString()];
      if (b instanceof Error) throw b;
      return b === undefined ? null : b;
    } } as unknown as BnbReader;
    const h = await readSettlementHistory(reader, { factory: FACTORY, invoiceId: ID, record, expect: expectTerms, ...(maxHops === undefined ? {} : { maxHops }) });
    return { h, calls };
  };
  const rc = (logs: unknown[], blockNumber?: bigint): unknown[] => [{ ...(blockNumber === undefined ? {} : { blockNumber }), logs }];
  const one = { totalPaid: A, lastSettledBlock: 100n, settlements: 1n };
  const p1 = settledLog({ ...base, amountSwept: 1n, totalPaid: 1n, status: 1, previousSettledBlock: 0n }, 50n, 0);
  const p2 = settledLog({ ...base, amountSwept: 5n, totalPaid: 6n, status: 1, previousSettledBlock: 50n }, 100n, 3);
  const p3 = settledLog({ ...base, amountSwept: 7n, totalPaid: 13n, status: 1, previousSettledBlock: 100n }, 100n, 1);
  const three = { totalPaid: 13n, lastSettledBlock: 100n, settlements: 3n };

  it('a log that points to a later block is ignored; a log that points at its own block ends the walk: no loop, one block read', async () => {
    const later = await H({ '100': rc([settledLog({ ...base, previousSettledBlock: 500n }, 100n, 0)]) }, one);
    expect(later.h).toMatchObject({ status: 'unavailable', ignoredLogs: 1, blocksRead: 1 });
    expect(later.calls).toEqual([100n]);
    const self = await H({ '100': rc([settledLog({ ...base, previousSettledBlock: 100n }, 100n, 0)]) }, one);
    expect(self.h.status).toBe('partial');
    expect(self.h.reason).toMatch(/chain of previous blocks breaks/);
    expect(self.calls).toEqual([100n]);
  });
  it('two blocks that point at each other cannot be walked twice: the block number only goes down', async () => {
    const a = settledLog({ ...base, amountSwept: 1n, totalPaid: 2n, status: 1, previousSettledBlock: 90n }, 100n, 0);
    const b = settledLog({ ...base, amountSwept: 1n, totalPaid: 1n, status: 1, previousSettledBlock: 100n }, 90n, 0); // points forward
    const { h, calls } = await H({ '100': rc([a]), '90': rc([b]) }, { totalPaid: 2n, lastSettledBlock: 100n, settlements: 2n });
    expect(calls).toEqual([100n, 90n]);
    expect(h.status).toBe('partial');
    expect(h.ignoredLogs).toBe(1);
  });
  it('the same log served twice is counted once; logs out of order are put in order by the running total', async () => {
    const l = settledLog(base, 100n, 0);
    expect((await H({ '100': rc([l, l, l]) }, one)).h).toMatchObject({ status: 'complete', events: [{ amountSwept: A }] });
    const { h, calls } = await H({ '100': rc([p3, p2]), '50': rc([p1]) }, three);
    expect(calls).toEqual([100n, 50n]);
    expect(h.status).toBe('complete');
    expect(h.events.map((e) => e.totalPaid)).toEqual([1n, 6n, 13n]);
  });
  it('an RPC that leaves a log out, or adds one, never gives "complete"', async () => {
    expect((await H({ '100': rc([p3]), '50': rc([p1]) }, three)).h.status).toBe('partial'); // the first settle of block 100 is missing
    expect((await H({ '100': rc([p2]), '50': rc([p1]) }, three)).h.status).toBe('partial'); // the second settle of block 100 is missing
    expect((await H({ '100': rc([p2, p3]) }, three)).h.status).toBe('partial'); // block 50 cannot be read
    const added = settledLog({ ...base, amountSwept: 99n, totalPaid: 112n, status: 1, previousSettledBlock: 100n }, 100n, 9);
    const r = await H({ '100': rc([p2, p3, added]), '50': rc([p1]) }, three);
    expect(r.h.status).toBe('partial');
    expect(r.h.reason).toMatch(/found 4 of 3 events/);
  });
  it('receipts or logs that name another block, a removed log, another emitter, another id, other terms: ignored', async () => {
    const l = settledLog(base, 100n, 0);
    const variants: unknown[][] = [
      rc([l], 101n), rc([{ ...l, blockNumber: 101n }]), rc([{ ...l, blockNumber: '0x64' }]), rc([{ ...l, removed: true }]), rc([{ ...l, address: OTHER }]),
      rc([settledLog({ ...base, invoiceId: `0x${'77'.repeat(32)}` }, 100n, 0)]), rc([settledLog({ ...base, payee: OTHER }, 100n, 0)]), rc([settledLog({ ...base, amountDue: A + 1n }, 100n, 0)]),
      rc([settledLog({ ...base, expiry: terms.expiry + 1n }, 100n, 0)]), rc([settledLog({ ...base, vault: OTHER }, 100n, 0)]), rc([settledLog({ ...base, refHash: `0x${'77'.repeat(32)}` }, 100n, 0)]),
      rc([settledLog({ ...base, status: 9 }, 100n, 0)]), rc([{ ...l, data: '0x12' }]), rc([{ ...l, data: 5 }]), rc([{ ...l, topics: l.topics.slice(0, 2) }]),
    ];
    for (const v of variants) expect((await H({ '100': v }, one)).h).toMatchObject({ status: 'unavailable', events: [] });
  });
  it('answers of any shape, and a failing RPC, never throw', async () => {
    for (const v of [null, 5, 'x', {}, [null, 5, 'x', { logs: 'x' }, { logs: [null, 5, 'x', {}, { topics: 'x' }, { topics: [null] }, { address: 5, topics: [5, 5] }] }], new Error('rpc down')]) {
      const { h } = await H({ '100': v }, one);
      expect(h.status).toBe('unavailable');
      expect(h.reason).toBeTruthy();
    }
  });
  it(`a chain longer than ${MAX_HISTORY_HOPS} blocks stops after ${MAX_HISTORY_HOPS} reads; a block number near 2^64 is asked for once`, async () => {
    const blocks: Record<string, unknown> = {};
    for (let i = 1; i <= 40; i++) blocks[String(i * 10)] = rc([settledLog({ ...base, amountSwept: 1n, totalPaid: BigInt(i), status: 1, previousSettledBlock: BigInt((i - 1) * 10) }, BigInt(i * 10), i)]);
    const long = await H(blocks, { totalPaid: 40n, lastSettledBlock: 400n, settlements: 40n });
    expect(long.calls).toHaveLength(MAX_HISTORY_HOPS);
    expect(long.h).toMatchObject({ status: 'partial', blocksRead: MAX_HISTORY_HOPS });
    expect((await H(blocks, { totalPaid: 25n, lastSettledBlock: 250n, settlements: 25n })).h.status).toBe('complete');
    const huge = await H({}, { totalPaid: A, lastSettledBlock: (1n << 64n) - 1n, settlements: 1n });
    expect(huge.calls).toHaveLength(1);
    expect(huge.h.status).toBe('unavailable');
  });
  it('whatever the history says, the verdict is the one of the record', async () => {
    for (const chain of [{ blockReceipts: 'throw', getLogs: 'throw' }, { blockReceipts: 'null', getLogs: 'unfiltered' }, { missingBlocks: [5001n] }] as const) {
      const r = await run(sources({ bnb: { chain: chain as never } }));
      expect(r.verdict.code, line(r)).toBe('PAID_ON_TIME_SHIELDED');
    }
    const lying = await run(sources({ bnb: { settle: [{ payee: OTHER }] } }));
    expect(lying.verdict).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: ['HISTORY_INCOMPLETE'] });
  });
});

describe('R3 hash normalisation: one transaction is read and counted once, whatever its spelling', () => {
  const counting = (over: Parameters<typeof sources>[0]) => {
    const s = sources(over);
    const seen: string[] = [];
    const inner = s.bnb.getTransactionReceipt.bind(s.bnb);
    s.bnb = { ...s.bnb, getTransactionReceipt: ((a: { hash: Hex }) => (seen.push(a.hash), inner(a as never))) as never };
    return { s, seen };
  };
  const bare = DEST.slice(2);
  it('mixed case, missing 0x and repeats collapse to one read of the lowercase hash', async () => {
    const dest = [DEST, bare, bare.toUpperCase(), `0x${bare.toUpperCase()}`, `0x${bare.slice(0, 32).toUpperCase()}${bare.slice(32)}`, DEST];
    const { s, seen } = counting({ route: routeRec({ dest }), bnb: { tx: { logs: [{ value: A / 2n }] }, settle: [] } });
    const r = await run(s);
    expect(seen).toEqual([DEST]);
    expect(r.verdict.code, line(r)).toBe('PARTIALLY_PAID');
  });
  it('63 or 65 characters, other alphabets, prefixes and wrappers are never read', async () => {
    const junk = [bare.slice(1), `${bare}0`, `0x${bare.slice(1)}`, `0x${bare}0`, `0X${bare}`, ` ${DEST}`, `${DEST} `, `${DEST}\n`, `0x0x${bare}`, bare.replace('1', 'g'), '', '0x', `${DEST},${DEST}`, bare.replace('1', '１')];
    const { s, seen } = counting({ route: routeRec({ dest: junk }) });
    const r = await run(s);
    expect(seen).toEqual([]);
    // Draft 3 (R3-F11): entries that cannot be read are no longer dropped without a word (IN_PROGRESS, route pending).
    // The transfer check is unavailable and names them, and nothing is read, the entries that only carry spaces included.
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
    expect(st(r, 'bnb-transfer')).toBe('unavailable');
    expect(r.checks[4]!.actual).toMatch(/cannot be read as a transaction hash/);
  });
  it('the Zcash id is found among the origin hashes in upper case or with 0x; a near miss is not found', async () => {
    for (const origin of [[TXID.toUpperCase()], [`0x${TXID}`], [`0x${TXID.toUpperCase()}`], [TXID, `0x${TXID}`]]) expect((await run(sources({ route: routeRec({ origin }) }))).verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    // Changed on 2026-12-31 (VER-5): next to another transaction the list alone does not say which one paid for the swap.
    const both = { route: routeRec({ origin: ['ff'.repeat(32), TXID] }) };
    expect((await run(sources(both))).verdict.reason).toMatch(/^route record not tied to this transaction: the route lists several Zcash transactions, and no Zcash source could say/);
    const says = (name: string) => ({ ...zsrc(name, zinfo()), coveringPaymentTo: async () => TXID });
    expect((await run(sources({ ...both, zcash: [says('source-a'), says('source-b')] }))).verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    for (const origin of [[], [TXID.slice(1)], [`${TXID}0`], [` ${TXID}`], [[...TXID].reverse().join('')]]) expect((await run(sources({ route: routeRec({ origin }) }))).verdict.code).toBe('NOT_VERIFIABLE');
  });
  it('a route record for another deposit address, another recipient, asset, amount, swap kind or origin asset is never a paid verdict', async () => {
    const bad = [{ depositAddress: REFUND }, { recipient: OTHER }, { recipient: VAULT.slice(0, 41) }, { asset: 'nep141:bnb.omdep.near' }, { amount: (A + 1n).toString() }, { amount: `${A}.0` }, { swapType: 'EXACT_INPUT' }, { swapType: 'FLEX_INPUT' }, { originAsset: 'nep141:btc.omft.near' }];
    for (const o of bad) {
      const r = await run(sources({ route: routeRec(o) }));
      expect(r.verdict.code, `${JSON.stringify(o)} ${line(r)}`).toBe('NOT_VERIFIABLE');
      expect(st(r, 'route')).toBe('fail');
    }
    // the recipient in another letter case is the same account
    expect((await run(sources({ route: routeRec({ recipient: VAULT.toLowerCase() }) }))).verdict.code).toBe('PAID_ON_TIME_SHIELDED');
  });
});

describe('R3 Zcash sources: answers that must not be used', () => {
  const fx5 = read('../fixtures/spike05-chainsafe-tx-v5.json');
  const fx4 = read('../fixtures/spike05-chainsafe-tx-v4.json');
  const txs = read('../fixtures/zcash-tx.json') as Array<{ label: string; txid: string; version: number; rawHex: string; height: number }>;
  const v4 = txs.find((t) => t.label === 'v4 shielded to transparent')!;
  const v4other = txs.find((t) => t.label === 'v4 transparent only')!;
  const v5 = txs.find((t) => t.label === 'v5 shielded to transparent')!;
  const b64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const bytesFetch = (body: Uint8Array | string, init: { status?: number; headers?: Record<string, string> } = {}): typeof fetch => (async () => new Response(body as never, { status: init.status ?? 200, headers: init.headers ?? { 'content-type': 'application/grpc-web+proto' } })) as unknown as typeof fetch;
  const jsonFetch = (body: unknown, status = 200): typeof fetch => (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as unknown as typeof fetch;
  const frame = (flag: number, payload: Uint8Array): Uint8Array => {
    const f = new Uint8Array(5 + payload.length);
    f[0] = flag;
    new DataView(f.buffer).setUint32(1, payload.length, false);
    f.set(payload, 5);
    return f;
  };
  const cat = (...p: Uint8Array[]): Uint8Array => Uint8Array.from(p.flatMap((x) => [...x]));
  const ok = frame(0x80, new TextEncoder().encode('grpc-status: 0\r\n'));
  const varint = (n: bigint): number[] => {
    const out: number[] = [];
    let x = n;
    do {
      const b = Number(x & 0x7fn);
      x >>= 7n;
      out.push(x > 0n ? b | 0x80 : b);
    } while (x > 0n);
    return out;
  };
  const rawOf = (hex: string): Uint8Array => Uint8Array.from(hex.match(/../g)!, (x) => parseInt(x, 16));
  const message = (raw: Uint8Array, height: bigint | null): Uint8Array => Uint8Array.from([0x0a, ...varint(BigInt(raw.length)), ...raw, ...(height === null ? [] : [0x10, ...varint(height)])]);

  it('ChainSafe: a body that is not gRPC-web (HTML, JSON, base64 text, empty) is an error, never "unknown" and never a transaction', async () => {
    for (const body of ['<html><body>502</body></html>', '{"error":"rate limited"}', fx5.bodyBase64 as string, '', '\u0000']) {
      await expect(chainsafeLightwalletdSource(bytesFetch(body, { headers: { 'content-type': 'text/html' } })).getTx(v5.txid), body.slice(0, 20)).rejects.toBeInstanceOf(SourceError);
    }
  });
  it('ChainSafe: every truncation of the recorded answer is an error', async () => {
    const full = b64(fx5.bodyBase64);
    for (let cut = 0; cut < full.length; cut += 97) await expect(chainsafeLightwalletdSource(bytesFetch(full.subarray(0, cut))).getTx(v5.txid), `cut ${cut}`).rejects.toBeInstanceOf(SourceError);
    await expect(chainsafeLightwalletdSource(bytesFetch(full.subarray(0, full.length - 1))).getTx(v5.txid)).rejects.toBeInstanceOf(SourceError);
    // a message whose inner length field runs past the frame
    const m = message(rawOf(v5.rawHex), 5n);
    await expect(chainsafeLightwalletdSource(bytesFetch(cat(frame(0, m.subarray(0, m.length - 10)), ok))).getTx(v5.txid)).rejects.toBeInstanceOf(SourceError);
  });
  it('ChainSafe: a version 4 answer for another transaction is refused by the hash of its bytes; a trailer that reports a failure wins over a message', async () => {
    await expect(chainsafeLightwalletdSource(bytesFetch(b64(fx4.bodyBase64))).getTx(v4other.txid)).rejects.toThrow(/do not hash/);
    await expect(chainsafeLightwalletdSource(bytesFetch(cat(frame(0, message(rawOf(v4other.rawHex), 5n)), ok))).getTx(v4.txid)).rejects.toThrow(/do not hash/);
    const failed = frame(0x80, new TextEncoder().encode('grpc-status: 13\r\ngrpc-message: internal\r\n'));
    await expect(chainsafeLightwalletdSource(bytesFetch(cat(frame(0, message(rawOf(v5.rawHex), 5n)), failed))).getTx(v5.txid)).rejects.toThrow(/gRPC status 13/);
    // one changed byte at the end of the v4 bytes
    const raw = rawOf(v4.rawHex);
    raw[raw.length - 1] = raw[raw.length - 1]! ^ 1;
    await expect(chainsafeLightwalletdSource(bytesFetch(cat(frame(0, message(raw, 5n)), ok))).getTx(v4.txid)).rejects.toThrow(/do not hash/);
  });
  it('ChainSafe: height 0 and the side-chain marker are "not mined"; a height beyond 2^31 is an error', async () => {
    const get = (h: bigint | null) => chainsafeLightwalletdSource(bytesFetch(cat(frame(0, message(rawOf(v5.rawHex), h)), ok))).getTx(v5.txid);
    expect((await get(0n))!.height).toBeNull();
    expect((await get(null))!.height).toBeNull();
    expect((await get((1n << 64n) - 1n))!.height).toBeNull();
    expect((await get(0x7fffffffn))!.height).toBe(0x7fffffff);
    for (const h of [0x80000000n, 1n << 40n, (1n << 64n) - 2n]) await expect(get(h)).rejects.toThrow(/out of range/);
  });
  it('a transaction that no source reports as mined never gives a paid verdict', async () => {
    const unmined = zinfo({ height: null, blockTime: null });
    for (const over of [{ a: unmined, b: unmined }, { a: unmined, b: new Error('down') }, { a: zinfo(), b: unmined }, { a: unmined, b: zinfo() }]) {
      const r = await run(sources(over));
      expect(paid, line(r)).not.toContain(r.verdict.code);
    }
  });
  it('Blockchair: values as floats, negative numbers, hex or exponent strings, a height of 0, an answer for another id', async () => {
    // Draft 4 (R4-F5): a Blockchair transaction answer is read only with the service's own status code 200 (context.code).
    const body = (tx: Record<string, unknown> = {}, outputs: unknown[] = [{ recipient: DEPOSIT, value: 5 }]): unknown => ({ context: { code: 200 }, data: { [TXID]: { transaction: { hash: TXID, version: 5, block_id: 3_693_577, time: '2026-12-19 15:05:10', input_count: 0, ...tx }, inputs: [], outputs } } });
    const get = (b: unknown) => blockchairSource(jsonFetch(b)).getTx(TXID);
    for (const value of [5.5, -1, '5.5', '-1', '0x5', '5e3', '', ' 5', null, undefined, true, [5], 2_100_000_000_000_001, '2100000000000001', 1e300]) await expect(get(body({}, [{ recipient: DEPOSIT, value }])), String(value)).rejects.toBeInstanceOf(SourceError);
    for (const input_count of [-1, 0.5, '0', null, undefined, 1e300]) await expect(get(body({ input_count })), String(input_count)).rejects.toBeInstanceOf(SourceError);
    for (const block_id of [0, 1.5, '3693577', -2, 1e300]) await expect(get(body({ block_id })), String(block_id)).rejects.toBeInstanceOf(SourceError);
    for (const hash of ['ee'.repeat(32), TXID.toUpperCase(), undefined]) await expect(get(body({ hash })), String(hash)).rejects.toBeInstanceOf(SourceError);
    // the entry is keyed by another id: the source does not know this transaction
    // Draft 4 (R4-F5): "does not know this transaction" is said only under the service's own status code 200.
    expect(await blockchairSource(jsonFetch({ context: { code: 200 }, data: { ['ee'.repeat(32)]: { transaction: { hash: TXID }, outputs: [] } } })).getTx(TXID)).toBeNull();
    // not in a block: no height, no block time
    expect(await get(body({ block_id: -1 }))).toMatchObject({ height: null, blockTime: null });
    // an output to something that is not a mainnet t-address has no address
    expect((await get(body({}, [{ recipient: 'tmTestnetAddress', value: 5 }, { recipient: DEPOSIT.toLowerCase(), value: 6 }, { recipient: null, value: 7 }])))!.outputs.map((o) => o.address)).toEqual([null, null, null]);
    await expect(blockchairSource(jsonFetch('<html>')).getTx(TXID)).rejects.toBeInstanceOf(SourceError);
    await expect(blockchairSource(jsonFetch({}, 430)).getTx(TXID)).rejects.toThrow(/HTTP 430/);
  });
  it('ZecBlock: a height of 0, a height as a string, a block that is not in the main chain, version 4 bytes of another transaction', async () => {
    const z5 = read('../fixtures/spike05-cipherscan-tx-v5.json').body;
    const z4 = read('../fixtures/spike05-cipherscan-tx-v4.json').body;
    const get = async (base: any, m: (b: any) => void, txid: string = base.data.txid): Promise<unknown> => {
      const b = structuredClone(base);
      m(b);
      try {
        return await zecblockSource(jsonFetch(b)).getTx(txid);
      } catch (e) {
        return e;
      }
    };
    for (const height of [0, -1, 1.5, '3693577', 1e300]) expect(await get(z5, (b) => (b.data.decoded.height = height)), String(height)).toBeInstanceOf(SourceError);
    expect(await get(z5, (b) => (b.data.decoded.in_active_chain = false))).toMatchObject({ height: null });
    expect(await get(z4, (b) => (b.data.hex = v4other.rawHex))).toBeInstanceOf(SourceError);
    expect(await get(z4, (b) => (b.data.hex = `${b.data.hex}00`))).toBeInstanceOf(SourceError); // v4: one byte added changes the hash
    expect(await get(z5, (b) => (b.data.hex = 'zz'))).toBeInstanceOf(SourceError);
    expect(await get(z5, (b) => (b.data.hex = b.data.hex.slice(0, 40)))).toBeInstanceOf(SourceError);
    expect(await get(z5, (b) => b.data.decoded.vin.push({}))).toBeInstanceOf(SourceError);
    expect(await get(z5, (b) => b.data.decoded.vout.pop())).toBeInstanceOf(SourceError);
  });
  it('the parser: other version groups, a flipped version, a count that runs past the bytes, a value above 21 million ZEC', () => {
    const swap = (hex: string, at: number, bytes: string): string => hex.slice(0, at * 2) + bytes + hex.slice(at * 2 + bytes.length);
    expect(() => parseTransparentPrefix(swap(v5.rawHex, 4, '85202f89'))).toThrow(/unsupported/); // v5 header with the v4 group
    expect(() => parseTransparentPrefix(swap(v4.rawHex, 4, '0a27a726'))).toThrow(/unsupported/); // v4 header with the v5 group
    expect(() => parseTransparentPrefix(swap(v5.rawHex, 0, '07000080'))).toThrow(/unsupported/); // version 7
    expect(() => parseTransparentPrefix(swap(v5.rawHex, 0, '05000000'))).toThrow(/unsupported/); // no overwinter flag
    expect(() => parseTransparentPrefix(`${v5.rawHex.slice(0, 40)}fdffff`)).toThrow(TruncatedTx); // 65535 inputs, no bytes
    expect(() => parseTransparentPrefix(`${v5.rawHex.slice(0, 40)}0001${'ffffffffffffff7f'}00`)).toThrow(/negative|above/);
    expect(() => parseTransparentPrefix(`${v5.rawHex.slice(0, 40)}0001${'0140075af0750700'}00`)).toThrow(/above the 21 million/); // 21M ZEC + 1 zatoshi
    expect(parseTransparentPrefix(`${v5.rawHex.slice(0, 40)}0001${'0040075af0750700'}00`).outputs[0]!.valueZat).toBe(2_100_000_000_000_000n);
  });
  it('txInfoProblem: strings and floats are not values, heights and counts must be whole and positive', () => {
    const good = zinfo();
    expect(txInfoProblem(good, TXID)).toBeNull();
    for (const bad of [{ height: 0 }, { height: -1 }, { height: 1.5 }, { height: '5' }, { height: Number.MAX_SAFE_INTEGER + 1 }, { blockTime: 0 }, { blockTime: 1.5 }, { transparentInputs: 0.5 }, { transparentInputs: -1 }, { version: -4 }, { txid: TXID.toUpperCase() },
      { outputs: [{ address: null, valueZat: 1 }] }, { outputs: [{ address: null, valueZat: '1' }] }, { outputs: [{ address: null, valueZat: 1.5 }] }, { outputs: [{ address: 5, valueZat: 1n }] }, { outputs: [null] }, { outputs: {} }]) {
      expect(txInfoProblem({ ...good, ...bad }, TXID), J(bad)).not.toBeNull();
    }
  });
});

describe('R3 quote validation: every echoed field altered one at a time, and the bounds at their edges', () => {
  const fx = read('../fixtures/route-quote-synthetic.json') as { request: QuoteRequest; response: any };
  const NOW = SYN_NOW;
  const ctx: QuoteContext = { terms: SYN_TERMS, invoiceAddress: SYN_INVOICE, now: SYN_NOW, indicativeAmountIn: SYN_AMOUNT_IN };
  const codes = (res: unknown, req: QuoteRequest = fx.request, c: QuoteContext = ctx): QuoteProblem['code'][] => {
    try {
      validateQuoteResponse(req, res, c);
      return [];
    } catch (e) {
      if (e instanceof QuoteValidationError) return e.problems.map((p) => p.code);
      throw e;
    }
  };
  const mut = (f: (r: any) => void, req: QuoteRequest = fx.request, c: QuoteContext = ctx): QuoteProblem['code'][] => {
    const r = structuredClone(fx.response);
    f(r);
    return codes(r, req, c);
  };
  const echoed: Array<[string, QuoteProblem['code']]> = [
    ['recipient', 'RECIPIENT'], ['recipientType', 'RECIPIENT_TYPE'], ['destinationAsset', 'DESTINATION_ASSET'], ['amount', 'AMOUNT'], ['swapType', 'SWAP_TYPE'], ['originAsset', 'ORIGIN_ASSET'],
    ['refundTo', 'REFUND_TO'], ['refundType', 'REFUND_TYPE'], ['depositType', 'DEPOSIT_TYPE'], ['depositMode', 'DEPOSIT_MODE'], ['deadline', 'DEADLINE'],
  ];
  it('the untouched synthetic answer passes and returns the locally formatted amount and the route deposit address', () => {
    expect(validateQuoteResponse(fx.request, fx.response, ctx)).toEqual({ depositAddress: fx.response.quote.depositAddress, amountInZat: 4321005n, amountInFormatted: '0.04321005', quoteDeadline: fx.response.quote.deadline });
  });
  it.each(echoed)('echoed %s altered, removed, null or of another type: %s is reported and nothing else', (field, code) => {
    expect(mut((r) => (r.quoteRequest[field] = `${r.quoteRequest[field]}x`))).toEqual([code]);
    expect(mut((r) => delete r.quoteRequest[field])).toEqual([code]);
    expect(mut((r) => (r.quoteRequest[field] = null))).toEqual([code]);
    expect(mut((r) => (r.quoteRequest[field] = [r.quoteRequest[field]]))).toEqual([code]);
  });
  it.each(echoed)('held request %s altered: %s is reported', (field, code) => {
    const req = { ...fx.request, [field]: `${(fx.request as unknown as Record<string, string>)[field]}x` } as QuoteRequest;
    expect(codes(fx.response, req)).toContain(code);
  });
  it('a confidential swap, app fees, a deposit memo, a deposit address that is not mainnet t1/t3', () => {
    expect(mut((r) => (r.quoteRequest.confidentiality = 'private'))).toEqual(['CONFIDENTIALITY']);
    expect(mut((r) => (r.quoteRequest.appFees = [{ recipient: 'x', fee: 1 }]))).toEqual(['APP_FEES']);
    expect(mut((r) => (r.quoteRequest.appFees = 'x'))).toEqual(['APP_FEES']);
    for (const memo of ['memo', '', 0, {}]) expect(mut((r) => (r.quote.depositMemo = memo))).toEqual(['DEPOSIT_MEMO']);
    for (const addr of ['', 'tmYXBYJj1K7vhejSec5osXK2QsGa5MTisUQ', `${DEPOSIT}x`, DEPOSIT.toLowerCase(), ` ${DEPOSIT}`, 'zs1z7rejlpsa98s2rrrfkwmaxu53e4ue0ulcrw0h4x5g8jl04tak0d3mm47vdtahatqrlkngh9sly', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', 5, [DEPOSIT]]) {
      expect(mut((r) => (r.quote.depositAddress = addr)), String(addr)).toEqual(['DEPOSIT_ADDRESS']);
    }
    expect(mut((r) => delete r.quote.depositAddress)).toEqual(['DEPOSIT_ADDRESS']);
  });
  it('the 110% bound at its boundary, in integers', () => {
    const at = (amountIn: bigint, indicative: bigint): QuoteProblem['code'][] => mut((r) => { r.quote.amountIn = amountIn.toString(); r.quote.amountInFormatted = formatZatoshi(amountIn); }, fx.request, { ...ctx, indicativeAmountIn: indicative });
    expect(at(110n, 100n)).toEqual([]);
    expect(at(111n, 100n)).toEqual(['AMOUNT_IN_TOO_HIGH']);
    expect(at(1n, 1n)).toEqual([]);
    expect(at(2n, 1n)).toEqual(['AMOUNT_IN_TOO_HIGH']);
    expect(at(4321005n, 3928187n)).toEqual([]); // 4321005 * 100 = 432100500 <= 3928187 * 110 = 432100570
    expect(at(4321005n, 3928186n)).toEqual(['AMOUNT_IN_TOO_HIGH']); // 3928186 * 110 = 432100460
    expect(at(2_100_000_000_000_000n, 2_100_000_000_000_000n)).toEqual([]);
    expect(at(2_100_000_000_000_001n, 2_100_000_000_000_001n)).toEqual(['AMOUNT_IN_TOO_HIGH']); // above 21 million ZEC, whatever the indicative amount
    expect(at(1n, 1_000_000n)).toEqual([]); // a cheaper quote is fine
  });
  it('deadlines: equal to now has passed; one millisecond later has not', () => {
    expect(mut((r) => (r.quote.deadline = new Date(NOW).toISOString()))).toEqual(['QUOTE_DEADLINE']);
    expect(mut((r) => (r.quote.deadline = new Date(NOW - 1).toISOString()))).toEqual(['QUOTE_DEADLINE']);
    expect(mut((r) => (r.quote.deadline = new Date(NOW + 1).toISOString()))).toEqual([]);
    for (const d of ['soon', '', 0, 1798000000000, {}, true]) expect(mut((r) => (r.quote.deadline = d)), String(d)).toEqual(['QUOTE_DEADLINE']);
    expect(mut((r) => delete r.quote.deadline)).toEqual(['QUOTE_DEADLINE']); // a real quote must carry one
    expect(codes(fx.response, fx.request, { ...ctx, now: Date.parse(fx.request.deadline) })).toEqual(['DEADLINE']);
    expect(codes(fx.response, fx.request, { ...ctx, now: Date.parse(fx.request.deadline) - 1 })).toEqual([]);
    expect(codes(fx.response, fx.request, { ...ctx, now: new Date(Date.parse(fx.request.deadline) - 1) })).toEqual([]);
  });
  it('amountOut and minAmountOut one unit below the terms', () => {
    expect(mut((r) => (r.quote.amountOut = (SYN_TERMS.amount - 1n).toString()))).toEqual(['AMOUNT_OUT_TOO_LOW']);
    expect(mut((r) => (r.quote.minAmountOut = (SYN_TERMS.amount - 1n).toString()))).toEqual(['AMOUNT_OUT_TOO_LOW']);
    expect(mut((r) => delete r.quote.minAmountOut)).toEqual(['AMOUNT_OUT_TOO_LOW']);
  });
  it('every problem is reported, not only the first', () => {
    const all = mut((r) => {
      for (const [field] of echoed) r.quoteRequest[field] = 'x';
      r.quote.amountIn = '0';
      r.quote.amountOut = '0';
      r.quote.minAmountOut = '0';
      r.quote.depositAddress = 'x';
      r.quote.depositMemo = 'm';
      r.quote.deadline = 'x';
    });
    for (const [, code] of echoed) expect(all).toContain(code);
    for (const code of ['AMOUNT_IN', 'AMOUNT_OUT_TOO_LOW', 'DEPOSIT_ADDRESS', 'DEPOSIT_MEMO', 'QUOTE_DEADLINE'] as const) expect(all).toContain(code);
  });
});

describe('R3 amount formatting: the string for the wallet', () => {
  it('8 decimals at most, no trailing zeros, no exponent, exact for every size', () => {
    const cases: Array<[bigint, string]> = [[1n, '0.00000001'], [10n, '0.0000001'], [100_000_000n, '1'], [150_000_000n, '1.5'], [100_000_001n, '1.00000001'], [4321005n, '0.04321005'], [132000n, '0.00132'],
      [2_100_000_000_000_000n, '21000000'], [2_099_999_999_999_999n, '20999999.99999999'], [0n, '0'], [123_456_789_012_345_678_901n, '1234567890123.45678901']];
    for (const [zat, s] of cases) {
      expect(formatZatoshi(zat)).toBe(s);
      expect(formatZatoshi(zat)).toMatch(/^(0|[1-9][0-9]*)(\.[0-9]{1,8})?$/);
      expect(formatZatoshi(zat).endsWith('0') && formatZatoshi(zat).includes('.')).toBe(false);
    }
    for (const bad of [-1n, 1, 1.5, '1', null, undefined]) expect(() => formatZatoshi(bad as never)).toThrow();
  });
  it('round trip over 2000 amounts: the string parses back to the same integer', () => {
    let x = 88172645463325252n;
    for (let i = 0; i < 2000; i++) {
      x ^= (x << 13n) & 0xffffffffffffffffn;
      x ^= x >> 7n;
      x ^= (x << 17n) & 0xffffffffffffffffn;
      const zat = x % 2_100_000_000_000_001n;
      const [whole, frac = ''] = formatZatoshi(zat).split('.');
      expect(BigInt(whole!) * 100_000_000n + BigInt(frac.padEnd(8, '0'))).toBe(zat);
    }
  });
  it('the server string must be the same number written plainly: trailing zeros, leading zeros, more than 8 decimals are refused', () => {
    const fx = read('../fixtures/route-quote-synthetic.json') as { request: QuoteRequest; response: any };
    const ctx: QuoteContext = { terms: SYN_TERMS, invoiceAddress: SYN_INVOICE, now: SYN_NOW, indicativeAmountIn: SYN_AMOUNT_IN };
    for (const f of ['0.043210050', '00.04321005', '0.043210049', '.04321005', '0.04321005 ', '4.321005e-2', '0,04321005', '0.04321006']) {
      const res = structuredClone(fx.response);
      res.quote.amountInFormatted = f;
      expect(() => validateQuoteResponse(fx.request, res, ctx), f).toThrow(QuoteValidationError);
    }
  });
});

describe('R3 link decoding', () => {
  const t = sampleTerms();
  const pay = encodePayLink('https://pay.example', t);
  const receipt = encodeReceiptLink('https://pay.example', { terms: t, depositAddress: DEPOSIT, zcashTxid: TXID });
  const code = (f: () => unknown): string => {
    try {
      f();
      return 'OK';
    } catch (e) {
      return e instanceof TermsError ? e.code : `THROW ${(e as Error).name}`;
    }
  };
  it('every character class the SPEC forbids in a reference is refused with REFERENCE_HIDDEN_CHARACTER, in terms and in a link', () => {
    const ranges: Array<[number, number]> = [[0x00, 0x1f], [0x80, 0x9f], [0x2028, 0x2029], [0x200b, 0x200f], [0x202a, 0x202e], [0x2060, 0x2069], [0xfeff, 0xfeff]];
    let n = 0;
    for (const [from, to] of ranges) {
      for (let cp = from; cp <= to; cp++) {
        const reference = `a${String.fromCodePoint(cp)}b`;
        expect(code(() => validateTerms(sampleTerms({ reference }))), `U+${cp.toString(16)}`).toBe('REFERENCE_HIDDEN_CHARACTER');
        expect(code(() => decodePayLink(`#v1.${rawBlob(goodJson({ r: reference }))}`, PIN)), `U+${cp.toString(16)}`).toBe('REFERENCE_HIDDEN_CHARACTER');
        n++;
      }
    }
    expect(n).toBe(32 + 32 + 2 + 5 + 5 + 10 + 1);
    // at the start, at the end, alone
    for (const reference of ['\u202eabc', 'abc\u200b', '\ufeff']) expect(code(() => validateTerms(sampleTerms({ reference })))).toBe('REFERENCE_HIDDEN_CHARACTER');
    // ordinary text in other scripts, and emoji, pass
    for (const reference of ['Hoá đơn số 12', 'חשבונית 12', 'فاتورة ١٢', '請求書 12', 'Invoice 🧾 #12', '']) expect(code(() => validateTerms(sampleTerms({ reference }))), reference).toBe('OK');
  });
  it('the expiry at both bounds', () => {
    const d = (e: unknown): string => code(() => decodePayLink(`#v1.${rawBlob(goodJson({ e }))}`, PIN));
    expect(d(1)).toBe('OK');
    expect(d(8_640_000_000_000)).toBe('OK');
    for (const e of [0, -1, 8_640_000_000_001, 1.5, 1e21, '1798761600', null, true, [1], Number.MAX_SAFE_INTEGER]) expect(d(e), String(e)).toBe('BAD_EXPIRY');
    expect(code(() => encodePayLink('https://x', sampleTerms({ expiry: 0n })))).toBe('BAD_EXPIRY');
    expect(code(() => encodePayLink('https://x', sampleTerms({ expiry: 8_640_000_000_001n })))).toBe('BAD_EXPIRY');
    expect(code(() => encodePayLink('https://x', sampleTerms({ expiry: 8_640_000_000_000n })))).toBe('OK');
    // the terms themselves accept any uint64, as the contract does
    expect(code(() => validateTerms(sampleTerms({ expiry: 0n })))).toBe('OK');
    expect(code(() => validateTerms(sampleTerms({ expiry: (1n << 64n) - 1n })))).toBe('OK');
    expect(code(() => validateTerms(sampleTerms({ expiry: 1n << 64n })))).toBe('BAD_EXPIRY');
  });
  it('a receipt link does not decode as a pay link and a pay link does not decode as a receipt link, in any of the accepted forms', () => {
    const rFrag = receipt.split('#')[1]!;
    const pFrag = pay.split('#')[1]!;
    for (const s of [receipt, rFrag, `#${rFrag}`, `https://pay.example/pay#${rFrag}`, pay.replace('/pay#', '/r#')]) expect(code(() => decodePayLink(s, PIN)), s.slice(0, 40)).toBe('BAD_LINK');
    for (const s of [pay, pFrag, `#${pFrag}`, `https://pay.example/r#${pFrag}`, receipt.replace('/r#', '/pay#')]) expect(code(() => decodeReceiptLink(s, PIN)), s.slice(0, 40)).toBe('BAD_LINK');
    expect(decodePayLink(pay, PIN)).toEqual(t);
    expect(decodeReceiptLink(receipt, PIN)).toEqual({ terms: t, depositAddress: DEPOSIT, zcashTxid: TXID });
    // re-encoding gives the identical string
    expect(encodePayLink('https://pay.example', decodePayLink(pay, PIN))).toBe(pay);
    expect(encodeReceiptLink('https://pay.example', decodeReceiptLink(receipt, PIN))).toBe(receipt);
  });
  it('each rejection of SPEC section 4 has its own error', () => {
    const d = (over: Record<string, unknown>): string => code(() => decodePayLink(`#v1.${rawBlob(goodJson(over))}`, PIN));
    expect(code(() => decodePayLink(pay.replace('#v1.', '#v2.'), PIN))).toBe('UNKNOWN_VERSION');
    expect(d({ p: PAYEE.toLowerCase() })).toBe('BAD_CHECKSUM');
    expect(d({ t: t.token.toLowerCase() })).toBe('BAD_CHECKSUM');
    expect(d({ p: '0x0000000000000000000000000000000000000000' })).toBe('ZERO_PAYEE');
    expect(d({ a: '0' })).toBe('ZERO_AMOUNT');
    expect(d({ t: '0x0000000000000000000000000000000000000000' })).toBe('TOKEN_NOT_ALLOWED');
    expect(d({ t: getAddress(OTHER) })).toBe('TOKEN_NOT_ALLOWED');
    expect(d({ r: 'x'.repeat(141) })).toBe('REFERENCE_TOO_LONG');
    expect(d({ p: t.token })).toBe('BAD_PAYEE');
    expect(d({ a: '01' })).toBe('NON_CANONICAL');
    expect(d({ a: (1n << 256n).toString() })).toBe('BAD_AMOUNT');
    expect(d({ s: `0x${'AB'.repeat(32)}` })).toBe('BAD_SALT');
    expect(d({ extra: 1 })).toBe('NON_CANONICAL');
    expect(d({ c: 97 })).toBe('BAD_CHAIN');
    // the factory and the vault implementation as payee are refused when the pinned addresses are given
    expect(code(() => decodePayLink(`#v1.${rawBlob(goodJson({ p: FACTORY }))}`, { ...PIN, factory: FACTORY, vaultImplementation: VAULT_IMPL }))).toBe('BAD_PAYEE');
    expect(code(() => decodePayLink(`#v1.${rawBlob(goodJson({ p: VAULT_IMPL }))}`, { ...PIN, factory: FACTORY, vaultImplementation: VAULT_IMPL }))).toBe('BAD_PAYEE');
    // receipt parts
    expect(code(() => decodeReceiptLink(receipt.replace(TXID, TXID.toUpperCase()), PIN))).toBe('BAD_TXID');
    expect(code(() => decodeReceiptLink(receipt.replace(TXID, TXID.slice(1)), PIN))).toBe('BAD_TXID');
    expect(code(() => decodeReceiptLink(receipt.replace(DEPOSIT, `${DEPOSIT.slice(0, -1)}x`), PIN))).toBe('BAD_DEPOSIT_ADDRESS');
  });
});

// REWRITTEN for SPEC draft 3. The first three tests of this block pinned the behaviour of draft 2 ("CURRENT BEHAVIOUR");
// the decisions R3-F11, R3-F12 and R3-F10 replaced it, and each test now states the rule that replaced it.
describe('R3 decisions of SPEC draft 3 on what was CURRENT BEHAVIOUR under draft 2', () => {
  it('R3-F11 (SPEC draft 3): a destination entry in an unusual spelling is trimmed and lowercased; one that still is not a hash makes the check unavailable and is named', async () => {
    const h1 = `0x${'a1'.repeat(32)}`;
    const h2 = `0x${'b2'.repeat(32)}`;
    const txs = { [h1]: { logs: [{ value: A / 2n }] }, [h2]: { logs: [{ value: A / 2n }] } };
    // both transactions are on chain and pay half each; the route lists the second one with a leading space:
    // trimmed, it is the same hash, both are read, and the data reads as paid (draft 2: PARTIALLY_PAID from the first alone)
    const r = await run(sources({ route: routeRec({ dest: [h1, ` ${h2}`] }), bnb: { txs } }));
    expect(r.verdict.code, line(r)).toBe('PAID_ON_TIME_SHIELDED');
    expect(r.checks[1]!.actual).toBe(`status SUCCESS${NO_SIGNATURE}`);
    // upper case and a repeat are the same hash, read once
    expect((await run(sources({ route: routeRec({ dest: [h1, h2.toUpperCase().replace('0X', '0x'), `${h2}\t`] }), bnb: { txs } }))).verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    // an entry that is not a hash after trimming: no verdict from the rest, and the check names the entry
    const cut = await run(sources({ route: routeRec({ dest: [h1, h2.slice(0, -1)] }), bnb: { txs } }));
    expect(cut.verdict.code, line(cut)).toBe('NOT_VERIFIABLE');
    expect(cut.verdict.code).not.toBe('PARTIALLY_PAID');
    expect(st(cut, 'bnb-transfer')).toBe('unavailable');
    // Draft 5 (R5-F2): the entry is named by list, position and kind, never by its value.
    expect(cut.checks[4]!.actual).toContain('entry 2: a text of 65 characters that is not a transaction hash in the destination hash list');
    expect(cut.checks[4]!.actual).not.toContain(h2.slice(0, -1));
    // listed cleanly, the same data reads as paid
    expect((await run(sources({ route: routeRec({ dest: [h1, h2] }), bnb: { txs } }))).verdict.code).toBe('PAID_ON_TIME_SHIELDED');
  });
  it('R3-F12 (SPEC draft 3): the other invisible or direction-changing characters are refused in a reference, in validateTerms and in a link', () => {
    const refused: Record<string, string> = {
      'U+061C ARABIC LETTER MARK (changes direction)': '\u061c', 'U+00AD SOFT HYPHEN': '\u00ad', 'U+180E MONGOLIAN VOWEL SEPARATOR': '\u180e', 'U+034F COMBINING GRAPHEME JOINER': '\u034f',
      'U+3164 HANGUL FILLER': '\u3164', 'U+FFA0 HALFWIDTH HANGUL FILLER': '\uffa0', 'U+115F HANGUL CHOSEONG FILLER': '\u115f', 'U+206A INHIBIT SYMMETRIC SWAPPING': '\u206a', 'U+206F NOMINAL DIGIT SHAPES': '\u206f',
      'U+FFF9 INTERLINEAR ANNOTATION ANCHOR': '\ufff9', 'U+E0001 LANGUAGE TAG': '\u{e0001}', 'U+E0041 TAG LATIN CAPITAL LETTER A': '\u{e0041}', 'U+FE0F VARIATION SELECTOR-16': '\ufe0f', 'U+2800 BRAILLE PATTERN BLANK': '\u2800',
    };
    for (const [name, ch] of Object.entries(refused)) {
      expect(() => validateTerms(sampleTerms({ reference: `Invoice${ch}12` })), name).toThrow(/REFERENCE_HIDDEN_CHARACTER/);
      expect(() => decodePayLink(`#v1.${rawBlob(goodJson({ r: `Invoice${ch}12` }))}`, PIN), name).toThrow(/REFERENCE_HIDDEN_CHARACTER/);
    }
    // visible text in any script, an emoji with its joiner removed, and the plain space stay accepted
    for (const ok of ['Rechnung Nr. 42 — café ☕ 日本', 'فاتورة ١٢', 'a b', '⠁⠃ braille with dots']) expect(() => validateTerms(sampleTerms({ reference: ok })), ok).not.toThrow();
  });
  it('R3-F10 (SPEC draft 3): the echo of dry and slippageTolerance must equal the request; minAmountIn above amountIn and unknown echoed fields are still not looked at', () => {
    const fx = read('../fixtures/route-quote-synthetic.json') as { request: QuoteRequest; response: any };
    const ctx: QuoteContext = { terms: SYN_TERMS, invoiceAddress: SYN_INVOICE, now: SYN_NOW, indicativeAmountIn: SYN_AMOUNT_IN };
    for (const [m, code] of [[(r: any) => (r.quoteRequest.dry = true), /DRY/], [(r: any) => (r.quoteRequest.slippageTolerance = 5000), /SLIPPAGE/], [(r: any) => delete r.quoteRequest.dry, /DRY/], [(r: any) => delete r.quoteRequest.slippageTolerance, /SLIPPAGE/]] as const) {
      const res = structuredClone(fx.response);
      m(res);
      expect(() => validateQuoteResponse(fx.request, res, ctx)).toThrow(code);
    }
    // Draft 4 (R4-F10): the echoed request must not name other routing. An echo that carries virtualChainRecipient was
    // "not looked at" under draft 3; it is now refused with its own problem code. The original point of this test is kept
    // with a field the SPEC does not list (`referral`): such a field is still not compared.
    for (const m of [(r: any) => (r.quote.minAmountIn = '99999999999'), (r: any) => (r.quoteRequest.referral = OTHER)]) {
      const res = structuredClone(fx.response);
      m(res);
      expect(() => validateQuoteResponse(fx.request, res, ctx)).not.toThrow();
    }
    {
      const res = structuredClone(fx.response);
      res.quoteRequest.virtualChainRecipient = OTHER;
      let problems: string[] = [];
      try {
        validateQuoteResponse(fx.request, res, ctx);
      } catch (e) {
        problems = ((e as { problems?: Array<{ code: string }> }).problems ?? []).map((p) => p.code);
      }
      expect(problems).toEqual(['VIRTUAL_CHAIN_RECIPIENT']);
    }
  });
  it('R3-F2 context (SPEC: IN_PROGRESS needs only a matching record): an unfunded quote and any transaction id read as "Payment in progress"', async () => {
    const r = await run(sources({ route: routeRec({ status: 'PENDING_DEPOSIT', origin: [], dest: [] }), a: null, b: null, bnb: { settle: [] } }));
    expect(r.verdict.code).toBe('IN_PROGRESS');
  });
});
