// Review 3 (2026-12-22): findings. EVERY TEST IN THIS FILE FAILS ON PURPOSE against the library as reviewed.
// Each test states the behaviour the review asks for and carries the name of its finding (R3-Fn).
// SIMULATED sources only, plus the recorded fixtures of the earlier runs. No network.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getAddress } from 'viem';
import { describe, expect, it } from 'vitest';
import { readSettlementHistory, type BnbReader } from '../../src/bnb.js';
import { blockchairAddressSource, zecblockAddressSource } from '../../src/linkability.js';
import { checkQuoteAgainstAddress as validateQuoteResponse, type QuoteRulesContext as QuoteContext } from '../../src/route.js';
import type { QuoteRequest } from '../../src/route.js';
import { blockchairSource, txInfoProblem, zecblockSource } from '../../src/zcash/sources.js';
import { settledLog, type FakeLogFields } from '../fake-chain.js';
import { DEPOSIT, FACTORY, PAYEE, TXID, sampleTerms } from '../helpers.js';
import { EXPIRY, ID, QUOTED, RH, SETTLED_CODES, VAULT, line, routeRec, run, sources, st, terms, zinfo, zsrc } from '../review/harness.js';

const read = (p: string): any => JSON.parse(readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8'));
const settled = SETTLED_CODES as readonly string[];
const jsonFetch = (body: unknown, status = 200): typeof fetch => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe('R3-F1 [P1] verify.ts: the rule "the Zcash block is not later than the BNB transfer plus two hours" is skipped when no source gives a block time', () => {
  // verify.ts line 383 takes the first block time that is not null; line 425 makes orderBad false when there is none;
  // line 452 then lets bnb-transfer pass with the text "Zcash block time unknown, order not checked".
  // The ChainSafe source never gives a block time, and the Blockchair source gives none when `time` is missing.
  it('one source without a block time: bnb-transfer must not pass and no settled verdict may be given', async () => {
    const r = await run(sources({ zcash: [zsrc('chainsafe-lightwalletd', zinfo({ blockTime: null }), 'zec.rocks')] }));
    expect(r.checks[4]!.actual).toMatch(/order not checked/);
    expect(st(r, 'bnb-transfer'), line(r)).not.toBe('pass');
    expect(settled, line(r)).not.toContain(r.verdict.code);
  });
  it('two sources without a block time: PAID_ON_TIME_SHIELDED ("all six checks pass") must not be given', async () => {
    const r = await run(sources({ a: zinfo({ blockTime: null }), b: zinfo({ blockTime: null }) }));
    expect(st(r, 'bnb-transfer'), line(r)).not.toBe('pass');
    expect(r.verdict.code, line(r)).not.toBe('PAID_ON_TIME_SHIELDED');
  });
});

describe('R3-F2 [P2, SPEC decision] verify.ts: REFUNDED is stated for a receipt whose Zcash transaction the route record does not list', () => {
  // verify.ts lines 271-274 compare the origin hashes with the receipt's transaction id only when the status is SUCCESS.
  // SPEC section 7 lists "origin hashes contain zcashTxid" as part of the route check without that condition, but its
  // verdict row for REFUNDED asks only for "a record that matches the terms": the code follows the verdict row.
  it('refunded record that lists another origin transaction; no Zcash source knows the receipt transaction: not REFUNDED', async () => {
    const r = await run(sources({ route: routeRec({ status: 'REFUNDED', origin: ['ee'.repeat(32)], dest: [] }), a: null, b: null }));
    expect(r.verdict.code, line(r)).not.toBe('REFUNDED');
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
  });
});

describe('R3-F3 [P2] route.ts: the 110% bound of SPEC 6.5 is skipped without notice when a real quote is validated without the indicative amount', () => {
  // route.ts lines 393-399: the bound is applied only when ctx.indicativeAmountIn is given. apps/gate passes
  // `dry?.amountInZat`, which is undefined when no indicative quote is held; the app blocks that path itself today
  // (App.tsx: "an indicative quote first"), so the library is the only layer that fails open.
  const fx = read('../fixtures/route-quote-real.json') as { request: QuoteRequest; response: any };
  const ctx: QuoteContext = { terms: sampleTerms({ amount: 10n ** 18n }), invoiceAddress: getAddress('0xdead000000000000000000000000000000000000'), now: Date.parse('2026-12-22T03:49:12.994Z') };
  it('a real quote (dry: false) of 21 million ZEC for 1 USDT, no indicative amount given: must be refused', () => {
    expect(fx.request.dry).toBe(false);
    const res = structuredClone(fx.response);
    res.quote.amountIn = '2100000000000000';
    res.quote.amountInFormatted = '21000000';
    expect(() => validateQuoteResponse(fx.request, res, ctx)).toThrow();
  });
  it('the untouched real quote, no indicative amount given: must be refused too (the rule cannot be applied)', () => {
    expect(() => validateQuoteResponse(fx.request, fx.response, ctx)).toThrow();
  });
});

describe('R3-F4 [P2] verify.ts / sources.ts: a second source that reports other outputs is counted as agreeing', () => {
  // verify.ts line 123 (sigOf) joins "address:value" with commas and writes "-" for no address; txInfoProblem
  // (sources.ts line 75) accepts any string as an output address. Only a source written elsewhere can do this:
  // the three built-in sources return a checked t-address or null.
  it('source B reports one 5-zatoshi output to a string that is not an address: zcash-b must not pass', async () => {
    const a = zinfo({ outputs: [{ address: DEPOSIT, valueZat: QUOTED }, { address: 't1zzz', valueZat: 5n }] });
    const b = zinfo({ outputs: [{ address: `${DEPOSIT}:${QUOTED},t1zzz`, valueZat: 5n }] });
    const r = await run(sources({ a, b }));
    expect(st(r, 'zcash-b'), line(r)).not.toBe('pass');
    expect(r.verdict.code, line(r)).not.toBe('PAID_ON_TIME_SHIELDED');
  });
  it('an output address that is not a mainnet t1/t3 address is a problem of the answer', () => {
    expect(txInfoProblem(zinfo({ outputs: [{ address: '-', valueZat: 5n }] }), TXID)).not.toBeNull();
    expect(txInfoProblem(zinfo({ outputs: [{ address: `${DEPOSIT}:5,x`, valueZat: 5n }] }), TXID)).not.toBeNull();
  });
});

describe('R3-F5 [P1, low impact] verify.ts: "single source" is reported when two sources answered (only next to NOT_VERIFIABLE)', () => {
  it('two agreeing sources and an unusable quoted amount: the flag SINGLE_ZCASH_SOURCE must not be set', async () => {
    const r = await run(sources({ route: routeRec({ amountIn: 'x' }) }));
    expect(r.trust.zcashTxMapping).toEqual(['source-a', 'source-b']);
    expect(r.verdict.flags, line(r)).not.toContain('SINGLE_ZCASH_SOURCE');
  });
  it('two agreeing sources and a route that is down: the flag SINGLE_ZCASH_SOURCE must not be set', async () => {
    const r = await run(sources({ route: new Error('route down') }));
    expect(r.trust.zcashTxMapping).toEqual(['source-a', 'source-b']);
    expect(r.verdict.flags, line(r)).not.toContain('SINGLE_ZCASH_SOURCE');
  });
  it('two sources that disagree: the trust sentence must not say that only one answered', async () => {
    const r = await run(sources({ b: zinfo({ transparentInputs: 2 }) }));
    expect(r.verdict.reason).toMatch(/disagree/);
    expect(r.trust.statement).not.toMatch(/^Only source-a answered/);
  });
});

describe('R3-F6 [P2] verify.ts: source names and operators are compared exactly, so one service under two spellings counts as two sources', () => {
  it.each([
    ['names that differ in letter case', [zsrc('blockchair', zinfo()), zsrc('Blockchair', zinfo())]],
    ['names that differ by a trailing space', [zsrc('blockchair', zinfo()), zsrc('blockchair ', zinfo())]],
    ['operators that differ in letter case', [zsrc('a', zinfo(), 'zec.rocks'), zsrc('b', zinfo(), 'Zec.Rocks')]],
  ])('%s: zcash-b must be unavailable', async (_l, zcash) => {
    const r = await run(sources({ zcash }));
    expect(st(r, 'zcash-b'), line(r)).toBe('unavailable');
    expect(r.verdict.code, line(r)).toBe('PAID_ON_TIME_SHIELDED_ONE_SOURCE');
  });
});

describe('R3-F7 [P2] bnb.ts: the history is reported "complete" although its events contradict the record', () => {
  const A = terms.amount;
  const base: FakeLogFields = { emitter: FACTORY, invoiceId: ID, payee: PAYEE, token: terms.token, amountDue: A, amountSwept: A, totalPaid: A, status: 2, expiry: terms.expiry, refHash: RH, vault: VAULT, previousSettledBlock: 0n, removed: false };
  const reader = (logs: unknown[]): BnbReader => ({ getBlockReceipts: async () => [{ logs }] }) as unknown as BnbReader;
  const expectTerms = { payee: PAYEE, token: terms.token, amountDue: A, expiry: terms.expiry, refHash: RH, vault: VAULT };
  it('an event whose running total and status differ from the record (totalPaid 1, Partial) while the record says paid in full', async () => {
    const h = await readSettlementHistory(reader([settledLog({ ...base, totalPaid: 1n, status: 1 }, 100n, 0)]), { factory: FACTORY, invoiceId: ID, record: { totalPaid: A, lastSettledBlock: 100n, settlements: 1n }, expect: expectTerms });
    expect(h.status).not.toBe('complete');
  });
  it('the same first-settle log served twice under two log indexes, for a record of two settles', async () => {
    const l = settledLog(base, 100n, 0);
    const h = await readSettlementHistory(reader([l, { ...l, logIndex: 5 }]), { factory: FACTORY, invoiceId: ID, record: { totalPaid: 2n * A, lastSettledBlock: 100n, settlements: 2n }, expect: expectTerms });
    // both logs claim previousSettledBlock 0 and totalPaid A: the second cannot be the second settle of this invoice
    expect(h.status).not.toBe('complete');
  });
  it('a transaction hash that is not 0x + 64 hex is not handed on (verify.ts builds a link from it)', async () => {
    const l = { ...settledLog(base, 100n, 0), transactionHash: '0x12/../../address/0xdead?a=' };
    const h = await readSettlementHistory(reader([l]), { factory: FACTORY, invoiceId: ID, record: { totalPaid: A, lastSettledBlock: 100n, settlements: 1n }, expect: expectTerms });
    expect(h.events[0]?.txHash ?? null).toBeNull();
  });
});

describe('R3-F8 [P2] zcash/sources.ts: fields of one answer are not checked against each other', () => {
  const body = (tx: Record<string, unknown> = {}, outputs: unknown[] = [{ recipient: DEPOSIT, value: 5 }], extra: Record<string, unknown> = {}): unknown => ({
    data: { [TXID]: { transaction: { hash: TXID, version: 5, block_id: 3_693_577, time: '2026-12-19 15:05:10', input_count: 0, ...tx }, inputs: [], outputs, ...extra } },
  });
  it('Blockchair: input_count 0 next to a list of three transparent inputs must not read as "no transparent inputs"', async () => {
    await expect(blockchairSource(jsonFetch(body({}, undefined, { inputs: [{ recipient: 't1x' }, {}, {}] }))).getTx(TXID)).rejects.toThrow();
  });
  it('Blockchair: an output that names another transaction is not an output of this one', async () => {
    await expect(blockchairSource(jsonFetch(body({}, [{ recipient: DEPOSIT, value: 5, transaction_hash: 'ee'.repeat(32) }]))).getTx(TXID)).rejects.toThrow();
  });
  it('Blockchair: output_count 9 next to one listed output', async () => {
    await expect(blockchairSource(jsonFetch(body({ output_count: 9 }))).getTx(TXID)).rejects.toThrow();
  });
  it('ZecBlock: the decoded outputs must equal the outputs read from the bytes (value and address), not only their number', async () => {
    const fx = read('../fixtures/spike05-cipherscan-tx-v5.json');
    const b = structuredClone(fx.body);
    b.data.decoded.vout[0].valueZat = 1;
    b.data.decoded.vout[0].scriptPubKey.addresses = ['t1SomeoneElse'];
    await expect(zecblockSource(jsonFetch(b)).getTx(b.data.txid)).rejects.toThrow();
  });
  it('ZecBlock: bytes cut off right after the transparent part of a version 5 transaction are not a transaction', async () => {
    const fx = read('../fixtures/spike05-cipherscan-tx-v5.json');
    const b = structuredClone(fx.body);
    b.data.hex = b.data.hex.slice(0, 120);
    await expect(zecblockSource(jsonFetch(b)).getTx(b.data.txid)).rejects.toThrow();
  });
});

describe('R3-F9 [P2] linkability.ts: "no history seen" from an answer that carries a sign of history or of a stale index', () => {
  const unused = read('../fixtures/spike05-cipherscan-address-unused.json').body;
  const ADDR = unused.data.address as string;
  const zb = async (m: (b: any) => void): Promise<string> => {
    const b = structuredClone(unused);
    m(b);
    return (await zecblockAddressSource(jsonFetch(b)).lookup(ADDR)).outcome;
  };
  it.each([
    ['lastSeen is set', (b: any) => (b.data.lastSeen = '1797692710')],
    ['pagination.total is 3', (b: any) => (b.data.pagination.total = 3)],
    ['firstFunding is present', (b: any) => (b.data.firstFunding = { txid: 'ab'.repeat(32), blockTime: 1794719969 })],
    ['totalSent is "1.5"', (b: any) => (b.data.totalSent = '1.5')],
    ['meta.freshness says stale', (b: any) => (b.meta.freshness = { status: 'stale', ageSeconds: 864000 })],
    ['the address type is not transparent', (b: any) => (b.data.type = 'shielded')],
  ])('ZecBlock, %s: not NO_HISTORY_SEEN', async (_l, m) => {
    expect(await zb(m)).not.toBe('NO_HISTORY_SEEN');
  });
  const bc = (over: Record<string, unknown> = {}, context: Record<string, unknown> = { code: 200, state: 3_702_527 }): unknown => ({
    data: { [ADDR]: { address: { type: null, balance: 0, received: 0, spent: 0, output_count: 0, unspent_output_count: 0, first_seen_receiving: null, last_seen_receiving: null, first_seen_spending: null, last_seen_spending: null, transaction_count: 0, ...over }, transactions: [], utxo: [] } },
    context,
  });
  it.each([
    ['unspent_output_count is 2', bc({ unspent_output_count: 2 })],
    ['last_seen_receiving is set', bc({ last_seen_receiving: '2026-12-19 15:05:10' })],
    ['spent is "1.5"', bc({ spent: '1.5' })],
    ['context.code is 430 inside an HTTP 200 answer', bc({}, { code: 430, state: 3_702_527 })],
  ])('Blockchair, %s: not NO_HISTORY_SEEN', async (_l, body) => {
    expect((await blockchairAddressSource(jsonFetch(body)).lookup(ADDR)).outcome).not.toBe('NO_HISTORY_SEEN');
  });
});

describe('R3-F10 [P2] route.ts: validateQuoteResponse accepts a request that is not the request of the terms in time', () => {
  const fx = read('../fixtures/route-quote-real.json') as { request: QuoteRequest; response: any };
  const INVOICE = getAddress('0xdead000000000000000000000000000000000000');
  const NOW = Date.parse('2026-12-22T03:49:12.994Z');
  const ctx: QuoteContext = { terms: sampleTerms({ amount: 10n ** 18n }), invoiceAddress: INVOICE, now: NOW, indicativeAmountIn: 4321005n };
  it('an invoice that expired before `now` (the request deadline lies after the expiry)', () => {
    const expired = sampleTerms({ amount: 10n ** 18n, expiry: BigInt(Math.floor(NOW / 1000) - 1000) });
    expect(() => validateQuoteResponse(fx.request, fx.response, { ...ctx, terms: expired })).toThrow();
  });
  it('`now` given in seconds instead of milliseconds switches every deadline check off', () => {
    const afterEverything = Math.floor(Date.parse('2027-06-01T00:00:00Z') / 1000);
    expect(() => validateQuoteResponse(fx.request, fx.response, { ...ctx, now: afterEverything })).toThrow();
  });
  it.each(['2027', 'December 25, 2026', '2026-12-25', '2026-12-04T14:00:00.000'])('a quote deadline that is not an ISO time with a zone (%s)', (deadline) => {
    const res = structuredClone(fx.response);
    res.quote.deadline = deadline;
    expect(() => validateQuoteResponse(fx.request, res, ctx)).toThrow();
  });
});

describe('R3-F13 [P2] verify.ts: two sources that give different block times for the same height count as agreeing', () => {
  it('source B puts the block three days after the BNB transfer: the first time found is used and the check passes', async () => {
    const r = await run(sources({ a: zinfo({ blockTime: EXPIRY - 4000 }), b: zinfo({ blockTime: EXPIRY + 300_000 }) }));
    expect(r.verdict.code, line(r)).not.toBe('PAID_ON_TIME_SHIELDED');
  });
});
