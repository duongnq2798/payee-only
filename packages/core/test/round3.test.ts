// Round 3: the rules SPEC draft 4 adds for the findings R4-F1 to R4-F10 of the third independent review.
// One test (or more) per rule; each fails when its rule is switched off (the mutation check of this round).
// Everything here is SIMULATED (fake sources, ./fake-chain.ts, ./review/harness.ts) or SYNTHETIC (the route fixtures)
// except the recorded answers of the Zcash sources in ./fixtures, which are public data recorded earlier. No network.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as entry from '../src/index.js';
import { readDestinationTx, readSettlementHistory, readSettlementRecord, type BnbReader, type HistoryArgs } from '../src/bnb.js';
import { ASSET_ID_BNB, BLOCKCHAIR_ZCASH_ADDRESS_URL, MAX_HISTORY_HOPS, TOKENS_WITH_NATIVE, ZECBLOCK_API_URL } from '../src/constants.js';
import { invoiceAddress, invoiceId } from '../src/invoice.js';
import { assessRefundAddress, blockchairAddressSource, MAX_ANSWER_AGE_SECONDS, zecblockAddressSource, ZCASH_INDEX_HEIGHT_FLOOR, ZECBLOCK_FRESHNESS_STATUS_RECORDED } from '../src/linkability.js';
import { buildQuoteRequest, parseStatusResponse, QuoteValidationError, readRouteHashes, validateQuoteResponse, type QuoteContext, type QuoteProblem, type QuoteRequest, type StatusResponse } from '../src/route.js';
import { refHash } from '../src/terms.js';
import type { VerifyResult, VerifySources } from './two-nodes.js';
import { zcashPart } from './two-nodes.js';
import { blockchairSource, SourceError } from '../src/zcash/sources.js';
import { fakeChain, newCalls, type FakeChainOptions, type FakeSettlement, type FakeTransferTx } from './fake-chain.js';
import { DEPOSIT, FACTORY, nativeTerms, PAYEE, PIN, REFUND, sampleTerms, SYN_AMOUNT_IN, SYN_NOW, TXID, VAULT_IMPL } from './helpers.js';
import { DEST, EXPIRY, ID, RH, VAULT, line, routeRec, run, sources, st, terms, zinfo, zsrc } from './review/harness.js';

const read = (p: string): any => JSON.parse(readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8'));
const actual = (r: VerifyResult, id: string): string => r.checks.find((c) => c.id === id)!.actual;
const PAID = ['PAID_ON_TIME_SHIELDED', 'PAID_ON_TIME_SHIELDED_ONE_SOURCE', 'PAID_FROM_TRANSPARENT', 'PAID_LATE'];
const A = terms.amount;

// ---------------------------------------------------------------------------------------------------------------
describe('R4-F1: the trust sentence follows the facts in use (SIMULATED sources)', () => {
  const none = zsrc('source-c', null); // answers, and does not know the transaction
  const stmt = async (zcash: ReturnType<typeof zsrc>[]): Promise<VerifyResult> => run(sources({ zcash }));

  it('one independent source reports and no other answered: the sentence says so', async () => {
    const r = await stmt([zsrc('source-a', zinfo()), zsrc('source-b', new Error('down'))]);
    expect(zcashPart(r.trust.statement)).toBe('Only source-a answered, so the Zcash payment is not confirmed by a second source.');
    expect(r.verdict.flags).toContain('SINGLE_ZCASH_SOURCE');
  });
  it('one source reports and another answered without it: not confirmed by a second source', async () => {
    const r = await stmt([zsrc('source-a', zinfo()), none]);
    expect(zcashPart(r.trust.statement)).toBe('source-a reports the transaction as mined; source-c answered and does not, so the Zcash payment is not confirmed by a second source.');
    expect(r.trust.zcashTxMapping).toEqual(['source-a']);
  });
  it('two sources agree and a third answered without it: both are named, the third is added, and the payment is never called unconfirmed', async () => {
    for (const zcash of [[none, zsrc('source-a', zinfo()), zsrc('source-b', zinfo())], [zsrc('source-a', zinfo()), none, zsrc('source-b', zinfo())]]) {
      const r = await stmt(zcash);
      expect(r.verdict, line(r)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: [] });
      expect(r.trust.zcashTxMapping).toEqual(['source-a', 'source-b']);
      expect(zcashPart(r.trust.statement)).toBe(
        'Zcash details on this page come from source-a and source-b, public services run by others; the page compared their answers and did not check the Zcash chain itself. source-c answered and does not report the transaction as mined.',
      );
      expect(r.trust.statement).not.toMatch(/not confirmed/);
    }
  });
  it('two sources agree and two answered without it: "do not"', async () => {
    const r = await stmt([none, zsrc('source-d', zinfo({ height: null, blockTime: null })), zsrc('source-a', zinfo()), zsrc('source-b', zinfo())]);
    expect(r.verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    expect(r.trust.statement).toMatch(/come from source-a and source-b, public services run by others/);
    expect(zcashPart(r.trust.statement)).toMatch(/ source-c and source-d answered and do not report the transaction as mined\.$/);
    expect(r.trust.statement).not.toMatch(/not confirmed/);
  });
  it('two sources agree and nothing else answered: the sentence of the earlier drafts, word for word', async () => {
    const r = await stmt([zsrc('source-a', zinfo()), zsrc('source-b', zinfo())]);
    expect(zcashPart(r.trust.statement)).toBe('Zcash details on this page come from source-a and source-b, public services run by others; the page compared their answers and did not check the Zcash chain itself.');
  });
  it('sources that report differ: the sentence says they differ, and there is no paid verdict', async () => {
    const r = await stmt([zsrc('source-a', zinfo()), zsrc('source-b', zinfo({ transparentInputs: 3 }))]);
    expect(r.trust.statement).toMatch(/source-a and source-b answered and report different details of this transaction, so the Zcash payment is not confirmed\./);
    expect(PAID).not.toContain(r.verdict.code);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('R4-F2: the hash lists of a route record are kept as sent and read by ONE function', () => {
  const SECRET = 'do-not-print-this-text-0123456789';
  const raw = (over: Record<string, unknown>): unknown => ({ ...(routeRec() as object), swapDetails: over });

  it('parseStatusResponse filters nothing and defaults nothing', () => {
    const odd = [{ hash: 'aa' }, 5, null, 'x', { hash: 7 }, [], {}];
    const kept = parseStatusResponse(raw({ originChainTxHashes: odd, destinationChainTxHashes: 'not a list', amountIn: '5' }));
    expect(kept.swapDetails.originChainTxHashes).toEqual(odd);
    expect(kept.swapDetails.destinationChainTxHashes).toBe('not a list');
    expect(kept.swapDetails.amountIn).toBe('5');
    const absent = parseStatusResponse(raw({}));
    expect('originChainTxHashes' in absent.swapDetails).toBe(false);
    expect('destinationChainTxHashes' in absent.swapDetails).toBe(false);
    expect(parseStatusResponse(raw({ originChainTxHashes: null })).swapDetails.originChainTxHashes).toBeNull();
    // the synthetic unfunded answer: both lists are there and empty
    const unfunded = parseStatusResponse(read('./fixtures/route-status-unfunded-synthetic.json').response);
    expect(unfunded.swapDetails.originChainTxHashes).toEqual([]);
    expect(unfunded.swapDetails.destinationChainTxHashes).toEqual([]);
  });
  it('readRouteHashes: absent or null is "not reported yet" (no hash, no problem); a list of objects with a transaction hash is read whole', () => {
    for (const v of [undefined, null]) expect(readRouteHashes(v, 'origin')).toEqual({ hashes: [], positions: [], problems: [] });
    expect(readRouteHashes([], 'destination')).toEqual({ hashes: [], positions: [], problems: [] });
    // Draft 5 (R5-F2): an entry is read only when its hash is 64 hexadecimal digits, with or without 0x (was: any text)
    expect(readRouteHashes([{ hash: 'aa'.repeat(32), explorerUrl: 'u' }, { hash: `0x${'BB'.repeat(32)}` }], 'origin')).toEqual({ hashes: ['aa'.repeat(32), `0x${'BB'.repeat(32)}`], positions: [1, 2], problems: [] });
    expect(entry.readRouteHashes).toBe(readRouteHashes); // exported from the package entry
  });
  it('readRouteHashes: a value that is not a list is one problem', () => {
    const cases: Array<[unknown, string]> = [
      ['abc', 'the list itself: a text of 3 characters in place of the origin hash list'],
      [5, 'the list itself: a number in place of the origin hash list'],
      [true, 'the list itself: a truth value in place of the origin hash list'],
      [{ hash: TXID }, 'the list itself: an object in place of the origin hash list'],
    ];
    for (const [v, text] of cases) expect(readRouteHashes(v, 'origin'), text).toEqual({ hashes: [], positions: [], problems: [text] });
    expect(readRouteHashes(0, 'destination').problems).toEqual(['the list itself: a number in place of the destination hash list']);
  });
  it('readRouteHashes: an entry that is not an object with a text hash is a problem that names the list, the position from 1 and the kind of value', () => {
    // Draft 5 (R5-F2): the two readable entries carry transaction hashes (was: the texts 'aa' and 'bb')
    const got = readRouteHashes([{ hash: 'aa'.repeat(32) }, 12345, null, SECRET, { hash: 12345 }, {}, [SECRET], { hash: 'bb'.repeat(32) }, true, { hash: null }, undefined], 'destination');
    expect(got.hashes).toEqual(['aa'.repeat(32), 'bb'.repeat(32)]);
    expect(got.positions).toEqual([1, 8]);
    expect(got.problems).toEqual([
      'entry 2: a number in the destination hash list',
      'entry 3: null in the destination hash list',
      `entry 4: a text of ${SECRET.length} characters in the destination hash list`,
      'entry 5: an object without a text hash in the destination hash list',
      'entry 6: an object without a text hash in the destination hash list',
      'entry 7: a list in the destination hash list',
      'entry 9: a truth value in the destination hash list',
      'entry 10: an object without a text hash in the destination hash list',
      'entry 11: nothing in the destination hash list',
    ]);
  });
  it('readRouteHashes: a problem text never carries the value itself', () => {
    const values: unknown[] = [SECRET, [SECRET], { note: SECRET }, { hash: [SECRET] }, 987654321, { hash: 987654321 }];
    for (const v of values) {
      for (const text of [...readRouteHashes([v], 'origin').problems, ...readRouteHashes(v, 'origin').problems]) {
        expect(text).not.toContain(SECRET);
        expect(text).not.toContain('987654321');
      }
    }
    expect(readRouteHashes(SECRET, 'origin').problems).toHaveLength(1);
  });

  const withLists = (status: StatusResponse['status'], lists: { origin?: unknown; dest?: unknown }): StatusResponse => {
    const r = routeRec({ status }) as unknown as { swapDetails: Record<string, unknown> };
    if ('origin' in lists) r.swapDetails.originChainTxHashes = lists.origin;
    if ('dest' in lists) r.swapDetails.destinationChainTxHashes = lists.dest;
    return r as unknown as StatusResponse;
  };
  const STATES = ['SUCCESS', 'PROCESSING', 'PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'INCOMPLETE_DEPOSIT', 'REFUNDED'] as const;
  const BAD_ORIGIN: unknown[] = [[{ hash: TXID }, 5], [null, { hash: TXID }], 'text', [{ hash: TXID }, { hash: 5 }], [[{ hash: TXID }]], { hash: TXID }];
  const BAD_DEST: unknown[] = [[{ hash: DEST }, 5], [null, { hash: DEST }], 'text', [{ hash: DEST }, { hash: 5 }], [[{ hash: DEST }]], { hash: DEST }];

  it('verifyReceipt: a problem in the origin list makes the route check unavailable and the verdict NOT_VERIFIABLE, in every route state', async () => {
    for (const status of STATES) {
      for (const origin of BAD_ORIGIN) {
        const r = await run(sources({ route: withLists(status, { origin }) }));
        const what = `${status} ${JSON.stringify(origin)} -> ${line(r)}`;
        expect(st(r, 'route'), what).toBe('unavailable');
        expect(r.verdict.code, what).toBe('NOT_VERIFIABLE');
        expect(actual(r, 'route'), what).toMatch(/the origin hash list cannot be read in full \((entry \d+|the list itself): /);
        expect(actual(r, 'route'), what).toMatch(/nothing is stated from a record that was only partly read/);
      }
    }
  });
  it('verifyReceipt: a problem in the destination list makes the transfer check unavailable and the verdict NOT_VERIFIABLE, in every route state', async () => {
    for (const status of STATES) {
      for (const dest of BAD_DEST) {
        // a part payment as well: the readable entry alone would read as "partially paid"
        for (const bnb of [undefined, { tx: { logs: [{ value: A / 2n }] }, settle: [{ totalPaid: A / 2n }] }]) {
          const r = await run(sources({ route: withLists(status, { dest }), ...(bnb ? { bnb } : {}) }));
          const what = `${status} ${JSON.stringify(dest)} -> ${line(r)}`;
          expect(st(r, 'bnb-transfer'), what).toBe('unavailable');
          expect(r.verdict.code, what).toBe('NOT_VERIFIABLE');
          expect(r.verdict.reason, what).toMatch(/the destination hash list of the route record cannot be read in full/);
          expect(actual(r, 'bnb-transfer'), what).toMatch(/(entry \d+|the list itself): /);
        }
      }
    }
  });
  it('verifyReceipt: lists that are absent or null are "not reported yet", and good lists read as before', async () => {
    for (const status of ['PENDING_DEPOSIT', 'PROCESSING'] as const) {
      for (const lists of [{ origin: undefined, dest: undefined }, { origin: null, dest: null }, { origin: [], dest: [] }]) {
        const r = await run(sources({ route: withLists(status, lists) }));
        expect(r.verdict.code, line(r)).toBe('IN_PROGRESS');
      }
    }
    expect((await run(sources())).verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    // a destination hash written without 0x stays accepted
    const bare = await run(sources({ route: withLists('SUCCESS', { dest: [{ hash: DEST.slice(2) }] }) }));
    expect(bare.verdict.code, line(bare)).toBe('PAID_ON_TIME_SHIELDED');
  });
  it('verifyReceipt: the texts of the page never carry a value from a broken list', async () => {
    const r1 = await run(sources({ route: withLists('SUCCESS', { origin: [{ hash: TXID }, SECRET], dest: [{ hash: DEST }, { hash: [SECRET] }, { note: SECRET }] }) }));
    const r2 = await run(sources({ route: withLists('SUCCESS', { origin: SECRET, dest: SECRET }) }));
    for (const r of [r1, r2]) {
      expect(r.verdict.code).toBe('NOT_VERIFIABLE');
      expect(JSON.stringify(r, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).not.toContain(SECRET);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('R4-F3 and R4-F10: the quote rules of SPEC draft 4, through the public validateQuoteResponse', () => {
  const NOW = SYN_NOW;
  const t = sampleTerms({ expiry: BigInt(Math.floor(NOW / 1000) + 24 * 3600) });
  const ctx: QuoteContext = { terms: t, ...PIN, now: NOW, indicativeAmountIn: SYN_AMOUNT_IN };
  const request = (dry: boolean): QuoteRequest => buildQuoteRequest({ terms: t, ...PIN, refundTo: REFUND, dry, now: NOW });
  /** A SIMULATED answer of the route to `req`: the synthetic quote, with the echo of this request. */
  const answer = (req: QuoteRequest): any => {
    const fx = read('./fixtures/route-quote-synthetic.json') as { response: any };
    const res = structuredClone(fx.response);
    res.quoteRequest = { ...res.quoteRequest, ...req };
    if (req.dry) delete res.quote.depositAddress;
    return res;
  };
  const codes = (req: QuoteRequest, res: unknown, c: QuoteContext = ctx): QuoteProblem['code'][] => {
    try {
      validateQuoteResponse(req, res, c);
      return [];
    } catch (e) {
      if (e instanceof QuoteValidationError) return e.problems.map((p) => p.code);
      throw e;
    }
  };

  it('the SIMULATED answers validate as they are: a real quote hands out its deposit address, a dry quote hands out none', () => {
    expect(validateQuoteResponse(request(false), answer(request(false)), ctx).depositAddress).toBe(DEPOSIT);
    expect(validateQuoteResponse(request(true), answer(request(true)), ctx).depositAddress).toBeNull();
  });
  it('R4-F3: an answer to a dry request that carries a deposit address is refused with its own problem', () => {
    const dry = request(true);
    const res = answer(dry);
    res.quote.depositAddress = DEPOSIT;
    expect(codes(dry, res)).toEqual(['DRY_DEPOSIT_ADDRESS']);
    expect(codes(dry, res, { ...ctx, indicativeAmountIn: undefined })).toEqual(['DRY_DEPOSIT_ADDRESS']);
    try {
      validateQuoteResponse(dry, res, ctx);
      expect.unreachable();
    } catch (e) {
      expect((e as QuoteValidationError).problems[0]).toMatchObject({ code: 'DRY_DEPOSIT_ADDRESS', expected: 'no deposit address in the answer to a dry request' });
    }
    // an address that is no mainnet transparent address is refused as before, under its old code
    res.quote.depositAddress = 'tmHxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx';
    expect(codes(dry, res)).toEqual(['DEPOSIT_ADDRESS']);
    // null and absent are "no deposit address"
    res.quote.depositAddress = null;
    expect(codes(dry, res)).toEqual([]);
  });
  it('R4-F10: virtualChainRecipient, virtualChainRefundRecipient and customRecipientMsg must be absent or null in the echo; one problem per key', () => {
    const req = request(false);
    const KEYS = [['virtualChainRecipient', 'VIRTUAL_CHAIN_RECIPIENT'], ['virtualChainRefundRecipient', 'VIRTUAL_CHAIN_REFUND_RECIPIENT'], ['customRecipientMsg', 'CUSTOM_RECIPIENT_MSG']] as const;
    for (const [key, code] of KEYS) {
      for (const value of ['0x1111111111111111111111111111111111111111', 'x', '', 0, false, {}, []]) {
        const res = answer(req);
        res.quoteRequest[key] = value;
        expect(codes(req, res), `${key} ${JSON.stringify(value)}`).toEqual([code]);
      }
      const asNull = answer(req);
      asNull.quoteRequest[key] = null;
      expect(codes(req, asNull), `${key} null`).toEqual([]);
      // the request the caller holds must not name other routing either
      expect(codes({ ...req, [key]: 'x' } as QuoteRequest, answer(req)), `${key} in the request`).toEqual([code]);
    }
    const all = answer(req);
    Object.assign(all.quoteRequest, { virtualChainRecipient: 'a', virtualChainRefundRecipient: 'b', customRecipientMsg: 'c' });
    expect(codes(req, all)).toEqual(['VIRTUAL_CHAIN_RECIPIENT', 'VIRTUAL_CHAIN_REFUND_RECIPIENT', 'CUSTOM_RECIPIENT_MSG']);
    // the same for a dry request
    const dry = request(true);
    const dryRes = answer(dry);
    dryRes.quoteRequest.customRecipientMsg = 'x';
    expect(codes(dry, dryRes)).toEqual(['CUSTOM_RECIPIENT_MSG']);
  });
  it('R4-F10: the synthetic fixtures name no other routing', () => {
    const quote = read('./fixtures/route-quote-synthetic.json').response.quoteRequest;
    const status = read('./fixtures/route-status-unfunded-synthetic.json').response.quoteResponse.quoteRequest;
    for (const key of ['virtualChainRecipient', 'virtualChainRefundRecipient', 'customRecipientMsg']) {
      expect(quote[key] ?? null, `quote ${key}`).toBeNull();
      expect(status[key] ?? null, `status ${key}`).toBeNull();
    }
    expect(status.virtualChainRecipient).toBeNull(); // the synthetic status record echoes the key, as null
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('R4-F4: stale marks of the linkability check (recorded real answers of spike 05, changed in one place: SIMULATED)', () => {
  const usedFx = read('./fixtures/spike05-cipherscan-address-used.json');
  const unusedFx = read('./fixtures/spike05-cipherscan-address-unused.json');
  const USED = usedFx.body.data.address as string;
  const UNUSED = unusedFx.body.data.address as string;
  const fetchOf = (host: 'zecblock' | 'blockchair', body: unknown): typeof fetch =>
    (async (url: string) => {
      if (!String(url).startsWith(host === 'zecblock' ? ZECBLOCK_API_URL : BLOCKCHAIR_ZCASH_ADDRESS_URL)) throw new Error(`unexpected request to ${url}`);
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
  const ask = async (change: (b: any) => void, base: any = unusedFx.body) => {
    const b = structuredClone(base);
    change(b);
    return zecblockAddressSource(fetchOf('zecblock', b)).lookup(b.data.address as string);
  };

  it('the recorded real answers give the outcomes they gave before', async () => {
    expect(await ask(() => undefined)).toMatchObject({ outcome: 'NO_HISTORY_SEEN', txCount: 0 });
    expect(await ask(() => undefined, usedFx.body)).toMatchObject({ outcome: 'HAS_HISTORY' });
    expect((await assessRefundAddress(UNUSED, fetchOf('zecblock', unusedFx.body))).outcome).toBe('NO_HISTORY_SEEN');
    expect((await assessRefundAddress(USED, fetchOf('zecblock', usedFx.body))).outcome).toBe('HAS_HISTORY');
    // what the recorded answers carry in the fields the stale marks read
    expect(unusedFx.body.meta.freshness).toEqual({ status: 'unknown', ageSeconds: null });
    expect(unusedFx.body.meta.cache.ageSeconds).toBeNull();
    expect(ZECBLOCK_FRESHNESS_STATUS_RECORDED).toEqual(['unknown']);
    expect(MAX_ANSWER_AGE_SECONDS).toBe(900);
  });
  const marks: Array<[string, (b: any) => void, RegExp]> = [
    ['meta.stale true', (b) => (b.meta.stale = true), /marked stale \(meta\.stale\)/],
    ['a freshness status other than the recorded "unknown"', (b) => (b.meta.freshness.status = 'fresh'), /freshness status this check does not know/],
    ['a freshness status "ok"', (b) => (b.meta.freshness.status = 'ok'), /freshness status this check does not know/],
    ['a freshness status that is no text', (b) => (b.meta.freshness.status = null), /freshness status this check does not know/],
    ['ageSeconds above 900 in freshness', (b) => (b.meta.freshness.ageSeconds = 901), /more than 900 seconds old \(meta\.freshness\.ageSeconds\)/],
    ['ageSeconds above 900 in cache', (b) => (b.meta.cache.ageSeconds = 86_400), /more than 900 seconds old \(meta\.cache\.ageSeconds\)/],
    ['ageSeconds as text', (b) => (b.meta.freshness.ageSeconds = '5'), /age of the answer cannot be read \(meta\.freshness\.ageSeconds\)/],
    ['ageSeconds negative', (b) => (b.meta.cache.ageSeconds = -1), /age of the answer cannot be read \(meta\.cache\.ageSeconds\)/],
    ['ageSeconds as an object', (b) => (b.meta.cache.ageSeconds = {}), /age of the answer cannot be read \(meta\.cache\.ageSeconds\)/],
    ['meta.source.indexedHeight below the floor', (b) => (b.meta.source = { ...(b.meta.source ?? {}), indexedHeight: ZCASH_INDEX_HEIGHT_FLOOR - 1 }), /index height of the data source, \d+, is below/],
    ['meta.source.indexedHeight that is no height', (b) => (b.meta.source = { ...(b.meta.source ?? {}), indexedHeight: '3702722' }), /index height of the data source cannot be read/],
  ];
  it.each(marks)('ZecBlock, %s: could not check, with a reason', async (_name, change, reason) => {
    const got = await ask(change);
    expect(got.outcome).toBe('COULD_NOT_CHECK');
    expect(got.detail).toMatch(reason);
    // through the public check with no second source that can answer: never "no history"
    const b = structuredClone(unusedFx.body);
    change(b);
    const only = await assessRefundAddress(UNUSED, { sources: [zecblockAddressSource(fetchOf('zecblock', b))] });
    expect(only).toMatchObject({ outcome: 'COULD_NOT_CHECK', hasHistory: null });
  });
  it('ZecBlock: values that are no stale mark keep "no history seen"', async () => {
    const fine: Array<(b: any) => void> = [
      (b) => (b.meta.freshness.ageSeconds = 0), (b) => (b.meta.freshness.ageSeconds = 900), (b) => (b.meta.cache.ageSeconds = 12.5), (b) => (b.meta.stale = false),
      (b) => (b.meta.source = { ...(b.meta.source ?? {}), indexedHeight: ZCASH_INDEX_HEIGHT_FLOOR }), (b) => (b.meta.source = { ...(b.meta.source ?? {}), indexedHeight: null }),
    ];
    for (const f of fine) expect((await ask(f)).outcome).toBe('NO_HISTORY_SEEN');
    // a stale mark never hides history
    expect((await ask((b) => (b.meta.stale = true), usedFx.body)).outcome).toBe('HAS_HISTORY');
  });
  it('Blockchair: context.cache.live false is a stale mark', async () => {
    const body = (cache: unknown): unknown => ({
      data: { [UNUSED]: { address: { type: null, balance: 0, received: 0, spent: 0, output_count: 0, unspent_output_count: 0, first_seen_receiving: null, last_seen_receiving: null, first_seen_spending: null, last_seen_spending: null, transaction_count: 0 }, transactions: [], utxo: [] } },
      context: { code: 200, state: ZCASH_INDEX_HEIGHT_FLOOR + 10, ...(cache === undefined ? {} : { cache }) },
    });
    const lookup = (cache: unknown) => blockchairAddressSource(fetchOf('blockchair', body(cache))).lookup(UNUSED);
    expect((await lookup(undefined)).outcome).toBe('NO_HISTORY_SEEN');
    expect((await lookup({ live: true, duration: 60 })).outcome).toBe('NO_HISTORY_SEEN');
    const stale = await lookup({ live: false, duration: 60, since: '2026-12-22 03:00:00' });
    expect(stale.outcome).toBe('COULD_NOT_CHECK');
    expect(stale.detail).toMatch(/not live \(context\.cache\.live is false\)/);
    // the recorded real Blockchair answer of the review still reads as history
    const real = read('./review/fixtures/blockchair-address-real.json');
    const usedAddress = Object.keys(real.response.data)[0]!;
    expect((await blockchairAddressSource(fetchOf('blockchair', real.response)).lookup(usedAddress)).outcome).toBe('HAS_HISTORY');
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('R4-F5: Blockchair transaction answers (SIMULATED answers)', () => {
  const body = (tx: Record<string, unknown> = {}, top: Record<string, unknown> = { context: { code: 200 } }): unknown => ({
    data: { [TXID]: { transaction: { hash: TXID, version: 5, block_id: 3_700_000, time: '2026-12-01 00:00:00', input_count: 0, ...tx }, inputs: [], outputs: [{ recipient: DEPOSIT, value: 5 }] } },
    ...top,
  });
  const ask = (b: unknown, status = 200) =>
    blockchairSource((async () => new Response(JSON.stringify(b), { status })) as unknown as typeof fetch).getTx(TXID);

  it('an answer with context.code 200 is read', async () => {
    expect(await ask(body())).toMatchObject({ txid: TXID, transparentInputs: 0, height: 3_700_000 });
    expect(await ask({ data: [], context: { code: 200 } })).toBeNull(); // code 200 and no entry: unknown to the source
  });
  it('the context must be an object: without it the read fails, and it is never "unknown"', async () => {
    for (const top of [{}, { context: null }, { context: 'ok' }, { context: 200 }, { context: [] }]) {
      await expect(ask(body({}, top)), JSON.stringify(top)).rejects.toBeInstanceOf(SourceError);
      await expect(ask({ data: [], ...top }), JSON.stringify(top)).rejects.toBeInstanceOf(SourceError);
      await expect(ask({ data: null, ...top }), JSON.stringify(top)).rejects.toBeInstanceOf(SourceError);
    }
    await expect(ask(body({}, {}))).rejects.toThrow(/no context object/);
  });
  it('the context must carry code 200: another code, a code as text or no code fails the read', async () => {
    for (const code of [undefined, null, '200', 430, 402, 0, true]) {
      await expect(ask(body({}, { context: code === undefined ? {} : { code } })), String(code)).rejects.toBeInstanceOf(SourceError);
      await expect(ask({ data: [], context: code === undefined ? {} : { code } }), String(code)).rejects.toBeInstanceOf(SourceError);
    }
    await expect(ask(body({}, { context: {} }))).rejects.toThrow(/no status code of the service/);
    await expect(ask(body({}, { context: { code: 430 } }))).rejects.toThrow(/status code 430/);
  });
  it('a coinbase transaction counts as one transparent input', async () => {
    expect((await ask(body({ is_coinbase: true })))!.transparentInputs).toBe(1);
    expect((await ask(body({ is_coinbase: false })))!.transparentInputs).toBe(0);
    expect((await ask(body({ is_coinbase: null })))!.transparentInputs).toBe(0);
    for (const bad of ['true', 1, 0, {}]) await expect(ask(body({ is_coinbase: bad })), String(bad)).rejects.toThrow(/is_coinbase is neither true nor false/);
  });
  it('through verifyReceipt: a coinbase answer never gives the verdict "from shielded funds"', async () => {
    // the SIMULATED Blockchair answer as the only Zcash source, with the outputs and the block time of the harness
    const answer = (is_coinbase: boolean): unknown => ({
      data: { [TXID]: { transaction: { hash: TXID, version: 5, block_id: 3_700_000, time: '2026-12-23 04:26:40', input_count: 0, is_coinbase }, inputs: [], outputs: [{ recipient: DEPOSIT, value: 1_500_000 }] } },
      context: { code: 200 },
    });
    const only = (is_coinbase: boolean) => run(sources({ zcash: [blockchairSource((async () => new Response(JSON.stringify(answer(is_coinbase)), { status: 200 })) as unknown as typeof fetch)] }));
    expect((await only(false)).verdict.code).toBe('PAID_ON_TIME_SHIELDED_ONE_SOURCE');
    const coinbase = await only(true);
    expect(coinbase.verdict.code, line(coinbase)).toBe('PAID_FROM_TRANSPARENT');
    expect(coinbase.verdict.flags).toContain('FUNDED_FROM_TRANSPARENT');
  });
});

// ---------------------------------------------------------------------------------------------------------------
const chainOf = (o: Partial<FakeChainOptions> = {}): BnbReader =>
  fakeChain({ factory: FACTORY, invoiceId: ID, vault: VAULT, token: terms.token, payee: PAYEE, amountDue: A, expiry: terms.expiry, refHash: RH, defaultTime: EXPIRY - 3600, ...o });
const withBnb = (bnb: BnbReader): VerifySources => ({ ...sources(), bnb });

describe('R4-F6: the block returned must be the block asked for (SIMULATED chain)', () => {
  const args = { txHash: DEST, token: terms.token, invoiceAddress: VAULT };
  const otherBlock = (answer: (asked: bigint, real: { number: bigint; timestamp: bigint }) => unknown): BnbReader => {
    const c = chainOf({ tx: { block: 5000n } });
    return { ...c, getBlock: (async (a: { blockNumber: bigint }) => answer(a.blockNumber, (await c.getBlock(a as never)) as never)) as never } as BnbReader;
  };
  it('the block asked for is read: bigint or number', async () => {
    expect(await readDestinationTx(chainOf({ tx: { block: 5000n } }), args)).toMatchObject({ state: 'success', blockNumber: 5000n, blockTime: EXPIRY - 3600 });
    expect(await readDestinationTx(otherBlock((_n, b) => ({ ...b, number: 5000 })), args)).toMatchObject({ state: 'success', blockNumber: 5000n });
  });
  it('another block, or a block without a number, fails the read', async () => {
    const answers: Array<[string, (asked: bigint, real: { number: bigint; timestamp: bigint }) => unknown]> = [
      ['an earlier block', (n, b) => ({ ...b, number: n - 1n, timestamp: b.timestamp - 7200n })],
      ['a later block', (n, b) => ({ ...b, number: n + 1n })],
      ['a number as text', (n, b) => ({ ...b, number: n.toString() })],
      ['no number', (_n, b) => ({ timestamp: b.timestamp })],
      ['number null', (_n, b) => ({ ...b, number: null })],
      ['a fractional number', (_n, b) => ({ ...b, number: 5000.5 })],
    ];
    for (const [name, answer] of answers) await expect(readDestinationTx(otherBlock(answer), args), name).rejects.toThrow(/the block returned is not the block asked for/);
  });
  it('through verifyReceipt: an earlier block handed out for a late transfer does not make the payment "on time"', async () => {
    // the transfer is late (one hour after the expiry); the RPC answers the block read with an earlier block and its time
    const late = chainOf({ tx: { block: 5000n, time: EXPIRY + 3600 }, settlements: [{}] });
    const honest = await run(withBnb(late));
    expect(honest.verdict.code).toBe('PAID_LATE');
    const lying = { ...late, getBlock: (async (a: { blockNumber: bigint }) => (a.blockNumber === undefined ? late.getBlock(a as never) : { number: a.blockNumber - 9n, timestamp: BigInt(EXPIRY - 3600) })) as never } as BnbReader;
    const r = await run(withBnb(lying));
    expect(st(r, 'bnb-transfer'), line(r)).toBe('unavailable');
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(actual(r, 'bnb-transfer')).toMatch(/the block returned is not the block asked for/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe(`R4-F7: at the ${MAX_HISTORY_HOPS}-block bound the first settlement is claimed only when it was found (SIMULATED chain)`, () => {
  const expectTerms: HistoryArgs['expect'] = { payee: PAYEE, token: terms.token, amountDue: A, expiry: terms.expiry, refHash: RH, vault: VAULT };
  const many: FakeSettlement[] = Array.from({ length: 30 }, (_, i) => ({ block: 1000n + BigInt(i) * 10n, swept: 1n }));
  const historyWith = async (first: bigint | undefined, o: Partial<FakeChainOptions> = {}) => {
    const calls = newCalls();
    const c = chainOf({ settlements: many, calls, ...o });
    const record = await readSettlementRecord(c, { factory: FACTORY, terms });
    const h = await readSettlementHistory(c, { factory: FACTORY, invoiceId: ID, record: first === undefined ? record : { ...record, firstSettledBlock: first }, expect: expectTerms });
    return { h, calls };
  };
  it('the event with previousSettledBlock 0 is in the block named as first: the reason says the first settlement was read', async () => {
    const { h } = await historyWith(undefined);
    expect(h.status).toBe('partial');
    expect(h.events[0]).toMatchObject({ blockNumber: 1000n, previousSettledBlock: 0n });
    expect(h.reason).toMatch(/; the block of the first settlement \(1000\) was read as well$/);
    expect(h.reason).not.toMatch(/holds no first settlement/);
  });
  it('the block named as first holds a later settlement of this invoice: the reason says that block holds no first settlement', async () => {
    const { h, calls } = await historyWith(1010n);
    expect(calls.blockReceipts[25]).toBe(1010n);
    expect(h.status).toBe('partial');
    // the event of that block is real and is shown, but it is not the first settlement
    expect(h.events[0]).toMatchObject({ blockNumber: 1010n, previousSettledBlock: 1000n });
    expect(h.events).toHaveLength(26);
    expect(h.reason).toMatch(/; the block named as first \(1010\) holds no first settlement: no event of this invoice there has previousSettledBlock 0$/);
    expect(h.reason).not.toMatch(/the block of the first settlement \(1010\) was read as well/);
  });
  it('the block named as first holds no event of this invoice: the reason says so too', async () => {
    const { h } = await historyWith(995n);
    expect(h.events).toHaveLength(25);
    expect(h.reason).toMatch(/; the block named as first \(995\) holds no first settlement: no InvoiceSettled event of this invoice there passes the checks$/);
  });
  it('the block named as first cannot be read: the reason says that, and claims nothing', async () => {
    const { h } = await historyWith(undefined, { missingBlocks: [1000n] });
    expect(h.reason).toMatch(/the block of the first settlement \(1000\) could not be read/);
    expect(h.reason).not.toMatch(/was read as well/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('R4-F8: the last settle and the last transfer of the receipt in ONE block (SIMULATED chain; the transfer is in block 5000)', () => {
  const verify = (tx: FakeTransferTx, settlements: FakeSettlement[], o: Partial<FakeChainOptions> = {}): Promise<VerifyResult> =>
    run(withBnb(chainOf({ tx: { block: 5000n, ...tx }, settlements, ...o })));

  it('the settle after the transfer in the same block: settled', async () => {
    const r = await verify({ firstLogIndex: 7 }, [{ block: 5000n, logIndex: 8 }]);
    expect(line(r)).toBe('PAID_ON_TIME_SHIELDED [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass]');
    expect(r.verdict.reason).toBeNull();
    expect(actual(r, 'settlement')).toContain('last settle in block 5000, at or after the last transfer of this receipt (block 5000): the same block, the settle after the transfer (log index 8 of the last settle, 7 of the transfer)');
  });
  it('the settle before the transfer in the same block: AWAITING_SETTLEMENT, with a reason', async () => {
    const r = await verify({ firstLogIndex: 9 }, [{ block: 4000n }, { block: 5000n, swept: 1n, logIndex: 8 }], { pending: A });
    expect(line(r)).toBe('AWAITING_SETTLEMENT [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pending] {OVERPAID}');
    expect(r.verdict.reason).toBe('the last settle of block 5000 ran BEFORE the transfer of this receipt in the same block (log index 8 of the last settle, 9 of the transfer)');
    expect(actual(r, 'settlement')).toContain('this payment counts as not yet settled');
    // equal positions cannot be "after"
    const equal = await verify({ firstLogIndex: 8 }, [{ block: 5000n, logIndex: 8 }]);
    expect(equal.verdict.code).toBe('AWAITING_SETTLEMENT');
  });
  it('two settles in the block: the LAST InvoiceSettled event of the block decides', async () => {
    const before = [{ block: 5000n, swept: A, logIndex: 2 }, { block: 5000n, swept: 1n, logIndex: 4 }];
    expect((await verify({ firstLogIndex: 5 }, before)).verdict.code).toBe('AWAITING_SETTLEMENT');
    expect((await verify({ firstLogIndex: 3 }, before)).verdict.code).toBe('PAID_ON_TIME_SHIELDED');
  });
  it('a transaction with several transfers to the invoice address: its LAST transfer decides', async () => {
    const tx: FakeTransferTx = { logs: [{ value: A / 2n }, { value: A / 2n }], firstLogIndex: 10 }; // log indexes 10 and 11
    expect((await verify(tx, [{ block: 5000n, logIndex: 11 }])).verdict.code).toBe('AWAITING_SETTLEMENT');
    expect((await verify(tx, [{ block: 5000n, logIndex: 12 }])).verdict.code).toBe('PAID_ON_TIME_SHIELDED');
  });
  it('a settle in a later block: settled as before, whatever the positions say', async () => {
    const r = await verify({ firstLogIndex: 500 }, [{ block: 5001n, logIndex: 0 }]);
    expect(r.verdict).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', reason: null, flags: [] });
    expect(actual(r, 'settlement')).toMatch(/last settle in block 5001, at or after the last transfer of this receipt \(block 5000\); 0 waiting at the invoice address; history complete/);
    // positions that cannot be read do not matter across blocks
    const noPositions = await verify({ firstLogIndex: null, transactionIndex: null }, [{ block: 5001n, logIndex: null, transactionIndex: null }]);
    expect(noPositions.verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    // and a settle in an earlier block is "before", as in draft 3
    const earlier = await verify({}, [{ block: 4999n }]);
    expect(earlier.verdict).toMatchObject({ code: 'AWAITING_SETTLEMENT', reason: null });
  });
  it('the order cannot be read (the transfer log carries no log index): AWAITING_SETTLEMENT, and the reason says so', async () => {
    const r = await verify({ firstLogIndex: null }, [{ block: 5000n }]);
    expect(line(r)).toBe('AWAITING_SETTLEMENT [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pending]');
    expect(r.verdict.reason).toBe('the last settle and the last transfer of this receipt are both in block 5000, and the order inside the block could not be read: the transfer of this receipt carries no log index');
  });
  it('the order cannot be read (the InvoiceSettled log carries no log index): AWAITING_SETTLEMENT', async () => {
    const r = await verify({}, [{ block: 5000n, logIndex: null }]);
    expect(r.verdict.code).toBe('AWAITING_SETTLEMENT');
    expect(r.verdict.reason).toMatch(/the order inside the block could not be read: an InvoiceSettled event of block 5000 carries no log index/);
  });
  it('the order cannot be read (the events of that block cannot be read at all): AWAITING_SETTLEMENT', async () => {
    for (const o of [{ blockReceipts: 'throw', getLogs: 'throw' }, { missingBlocks: [5000n] }, { blockReceipts: 'unsupported', getLogs: 'unsupported' }] as Array<Partial<FakeChainOptions>>) {
      const r = await verify({}, [{ block: 5000n }], o);
      expect(r.verdict.code, line(r)).toBe('AWAITING_SETTLEMENT');
      expect(st(r, 'settlement')).toBe('pending');
      expect(r.verdict.reason).toMatch(/the order inside the block could not be read: the InvoiceSettled events of block 5000 were not read/);
    }
    // the same RPC with the settle in a later block: the record alone decides, as before
    const later = await verify({}, [{ block: 5001n }], { blockReceipts: 'throw', getLogs: 'throw' });
    expect(PAID).toContain(later.verdict.code);
  });
  it('native BNB: a plain transfer has no log, so the transaction indexes are compared', async () => {
    const nt = nativeTerms({ expiry: BigInt(EXPIRY) });
    const vault = invoiceAddress(nt, { factory: FACTORY, vaultImplementation: VAULT_IMPL });
    const native = (transactionIndex: number | null, settle: FakeSettlement): Promise<VerifyResult> =>
      run(
        {
          ...sources({ route: routeRec({ recipient: vault, asset: ASSET_ID_BNB, amount: nt.amount.toString() }) }),
          allowedTokens: TOKENS_WITH_NATIVE,
          bnb: fakeChain({
            factory: FACTORY, invoiceId: invoiceId(nt, FACTORY), vault, token: nt.token, payee: PAYEE, amountDue: nt.amount, expiry: nt.expiry, refHash: refHash(nt), defaultTime: EXPIRY - 3600,
            tx: { block: 5000n, nativeValue: nt.amount, logs: [], transactionIndex }, settlements: [{ block: 5000n, ...settle }],
          }),
        },
        { terms: nt },
      );
    const after = await native(3, { transactionIndex: 4 });
    expect(after.verdict.code, line(after)).toBe('PAID_ON_TIME_SHIELDED');
    expect(actual(after, 'settlement')).toContain('the same block, the settle after the transfer (transaction index 4 of the last settle, 3 of the transfer)');
    const before = await native(5, { transactionIndex: 4 });
    expect(before.verdict.code).toBe('AWAITING_SETTLEMENT');
    expect(before.verdict.reason).toMatch(/ran BEFORE the transfer of this receipt in the same block \(transaction index 4 of the last settle, 5 of the transfer\)/);
    const unread = await native(null, { transactionIndex: 4 });
    expect(unread.verdict.code).toBe('AWAITING_SETTLEMENT');
    expect(unread.verdict.reason).toMatch(/the transfer of this receipt carries no transaction index/);
    expect((await native(3, { transactionIndex: null })).verdict.reason).toMatch(/an InvoiceSettled event of block 5000 carries no transaction index/);
  });
  it('readDestinationTx reports the position of the last transfer to the invoice address', async () => {
    const args = { txHash: DEST, token: terms.token, invoiceAddress: VAULT };
    const OTHER = '0x1111111111111111111111111111111111111111' as const;
    const tx: FakeTransferTx = { firstLogIndex: 20, transactionIndex: 6, logs: [{ value: 1n }, { value: 2n }, { to: OTHER, value: 9n }, { value: 0n }] };
    expect(await readDestinationTx(chainOf({ tx }), args)).toMatchObject({ amount: 3n, logIndex: 21, transactionIndex: 6 });
    expect(await readDestinationTx(chainOf({ tx: { ...tx, firstLogIndex: null, transactionIndex: null } }), args)).toMatchObject({ amount: 3n, logIndex: null, transactionIndex: null });
    expect(await readDestinationTx(chainOf({ tx: { logs: [{ to: OTHER }] } }), args)).toMatchObject({ amount: 0n, logIndex: null });
  });
  it('verifyReceipt still does not read the clock', async () => {
    const realNow = Date.now;
    Date.now = () => { throw new Error('clock read'); };
    try {
      expect((await verify({ firstLogIndex: 9 }, [{ block: 5000n, logIndex: 8 }])).verdict.code).toBe('AWAITING_SETTLEMENT');
    } finally {
      Date.now = realNow;
    }
  });
});
