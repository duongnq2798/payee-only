// R2 review: the P0 and P1 findings. Every test in this file states the behaviour the review asks for; each failed
// against the library as reviewed (2026-12-22) and passes now that its finding is fixed.
// SIMULATED sources only, except the one recorded Blockchair answer in ./fixtures.
// Changed after SPEC draft 2: R2-F2 (settlement is read from contract storage, so the fault is a failing eth_call) and
// R2-F7 (one source counted once gives PAID_ON_TIME_SHIELDED_ONE_SOURCE, not NOT_VERIFIABLE).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getAddress } from 'viem';
import { describe, expect, it } from 'vitest';
import { assessRefundAddress } from '../../src/linkability.js';
import { checkQuoteAgainstAddress as validateQuoteResponse } from '../../src/route.js';
import { QuoteValidationError, type QuoteRequest } from '../../src/route.js';
import { newCalls } from '../fake-chain.js';
import { sampleTerms } from '../helpers.js';
import { DEST, OTHER_T, QUOTED, line, routeRec, run, sources, st, terms, zinfo, zsrc } from './harness.js';

describe('R2-F1 [P0] verify.ts: a destination hash listed twice is counted twice', () => {
  // verify.ts lines 220-238: destHashes is used as given; the same transaction is fetched and summed once per listing.
  it.each([
    ['the same hash twice', [DEST, DEST]],
    ['the same hash in another letter case', [DEST, `0x${DEST.slice(2).toUpperCase()}`]],
    ['the same hash with and without 0x', [DEST, DEST.slice(2)]],
  ])('half the amount arrived once, route lists %s: must not read as paid', async (_l, dest) => {
    const r = await run(sources({ route: routeRec({ dest }), bnb: { tx: { logs: [{ value: terms.amount / 2n }] }, settle: [] } }));
    expect(st(r, 'bnb-transfer'), line(r)).not.toBe('pass');
    expect(r.verdict.code, line(r)).toBe('PARTIALLY_PAID');
  });
});

describe('R2-F2 [P1] verify.ts: a settlement lookup that failed is reported as "Paid, awaiting settlement"', () => {
  // As reviewed, settlement was read with eth_getLogs over a range, which the spec's public RPC refuses, and a failed
  // lookup read as "awaiting settlement". Draft 2: the record is read from contract storage with eth_call.
  it('the settlement record cannot be read: the verdict must say that settlement could not be checked', async () => {
    const r = await run(sources({ bnb: { settle: 'throw' } }));
    expect(st(r, 'settlement')).toBe('unavailable');
    expect(r.verdict.code, line(r)).not.toBe('AWAITING_SETTLEMENT');
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
    expect(r.verdict.reason).toMatch(/settlement record could not be read/);
  });
  it('an RPC that refuses every log and receipt query does not change the verdict: the record decides', async () => {
    const calls = newCalls();
    const r = await run(sources({ bnb: { chain: { blockReceipts: 'throw', getLogs: 'throw' }, calls } }));
    expect(line(r)).toBe('PAID_ON_TIME_SHIELDED [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass] {HISTORY_INCOMPLETE}');
    expect(r.settlement.history?.status).toBe('unavailable');
    // every log query was for exactly one block
    for (const c of calls.getLogs) expect(c.fromBlock).toBe(c.toBlock);
  });
});

describe('R2-F3 [P1] verify.ts: a quoted amount of zero switches off the "pays the deposit address" check', () => {
  // verify.ts line 168 accepts "0"; line 205 then computes underpaid = best < 0n = false even with no output to the deposit address.
  it('route record with amountIn "0" and a Zcash transaction that pays someone else: must not pass', async () => {
    const elsewhere = zinfo({ outputs: [{ address: OTHER_T, valueZat: QUOTED }] });
    const r = await run(sources({ route: routeRec({ amountIn: '0' }), a: elsewhere, b: elsewhere }));
    expect(st(r, 'zcash-a'), line(r)).not.toBe('pass');
    expect(st(r, 'zcash-b'), line(r)).not.toBe('pass');
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
  });
  it('a quoted amount that is not a positive integer fails the route check, even when the transaction pays the deposit address', async () => {
    for (const amountIn of ['0', '00', '-1', '1.5', '1e6', '', ' 1500000', '0x16e360', '99999999999999999999']) {
      const r = await run(sources({ route: routeRec({ amountIn }) }));
      expect(st(r, 'route'), `${JSON.stringify(amountIn)}: ${line(r)}`).toBe('fail');
      expect(r.verdict.code).toBe('NOT_VERIFIABLE');
      expect(r.verdict.reason).toMatch(/quoted amountIn/);
    }
    for (const route of [routeRec({ amountIn: undefined }), { ...routeRec(), quoteResponse: { ...routeRec().quoteResponse!, quote: { ...routeRec().quoteResponse!.quote, amountIn: 1500000 as never } } }]) {
      expect(st(await run(sources({ route })), 'route')).toBe('fail');
    }
  });
});

describe('R2-F4 [P1] verify.ts: the route record is not checked to be the record of this deposit address', () => {
  // The status record carries quoteResponse.quote.depositAddress (see fixtures/route-status-unfunded.json); verify.ts never reads it.
  it('record whose own deposit address is another address: the route check must fail', async () => {
    const r = await run(sources({ route: routeRec({ depositAddress: OTHER_T }) }));
    expect(st(r, 'route'), line(r)).toBe('fail');
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
  });
});

describe('R2-F5 [P1] route.ts: the ZEC amount string handed to the wallet is the server string, compared after rounding', () => {
  // route.ts lines 313-317 compare parseUnits(amountInFormatted, 8) with amountIn; viem parseUnits ROUNDS extra decimals,
  // and line 329 returns the server string unchanged. SPEC 6.6 passes this string to signAndSendTransaction.
  const fx = JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/route-quote-real.json', import.meta.url)), 'utf8')) as { request: QuoteRequest; response: any };
  const ctx = { terms: sampleTerms({ amount: 10n ** 18n }), invoiceAddress: getAddress('0xdead000000000000000000000000000000000000'), now: Date.parse('2026-12-22T03:49:12.994Z'), indicativeAmountIn: 4321005n };
  it.each([
    ['nine decimals, rounds down to the quoted zatoshi', '0.043210049'],
    ['nine decimals, half a zatoshi less, rounds up', '0.043210045'],
    ['twenty decimals', '0.04321005000000000001'],
    ['no integer part', '.004321005'],
    ['leading zeros', '000.04321005'],
    ['trailing zeros beyond 8 decimals', '0.0432100500'],
  ])('%s (%s): rejected, or replaced by the canonical 8-decimal string', (_l, formatted) => {
    const r = structuredClone(fx.response);
    r.quote.amountInFormatted = formatted;
    let got: string;
    try {
      got = validateQuoteResponse(fx.request, r, ctx).amountInFormatted;
    } catch (e) {
      expect(e).toBeInstanceOf(QuoteValidationError);
      return;
    }
    expect(got).toBe('0.04321005');
  });
});

describe('R2-F6 [P1] linkability.ts: a real Blockchair answer for an address with history is reported as "unavailable"', () => {
  // linkability.ts lines 301-303 read only address.transaction_count. In the recorded answer that field is null while
  // output_count is 4 and received is 169879249 zatoshi.
  const fx = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/blockchair-address-real.json', import.meta.url)), 'utf8')) as { response: { data: Record<string, unknown> } };
  const address = Object.keys(fx.response.data)[0]!;
  it('the recorded address has received outputs: hasHistory must be true', async () => {
    const fetchFn = (async () => new Response(JSON.stringify(fx.response), { status: 200 })) as unknown as typeof fetch;
    const a = await assessRefundAddress(address, fetchFn);
    expect(a.hasHistory).toBe(true);
    expect(a.outcome).toBe('HAS_HISTORY');
    expect(a.source).toBe('blockchair');
  });
});

describe('R2-F7 [P1] verify.ts: one Zcash source passed twice is reported as two agreeing sources', () => {
  // As reviewed the two sources were never compared. Draft 2 (SPEC section 7): the same source object twice, two sources
  // with the same name or two sources of the same operator count as ONE source: zcash-b is unavailable and the verdict
  // is PAID_ON_TIME_SHIELDED_ONE_SOURCE with the flag SINGLE_ZCASH_SOURCE. (The review asked for NOT_VERIFIABLE.)
  it('the same source object twice: zcash-b does not pass and the verdict is not PAID_ON_TIME_SHIELDED', async () => {
    const same = zsrc('only-one', zinfo());
    const r = await run(sources({ zcash: [same, same] }));
    expect(st(r, 'zcash-b'), line(r)).toBe('unavailable');
    expect(r.verdict.code, line(r)).toBe('PAID_ON_TIME_SHIELDED_ONE_SOURCE');
    expect(r.verdict.flags).toEqual(['SINGLE_ZCASH_SOURCE']);
    expect(r.trust.zcashTxMapping).toEqual(['only-one']);
  });
  it('two source objects with the same name: likewise', async () => {
    const r = await run(sources({ zcash: [zsrc('blockchair', zinfo()), zsrc('blockchair', zinfo())] }));
    expect(st(r, 'zcash-b'), line(r)).toBe('unavailable');
    expect(r.verdict.code, line(r)).toBe('PAID_ON_TIME_SHIELDED_ONE_SOURCE');
  });
  it('two sources with different names and the same operator: likewise', async () => {
    const r = await run(sources({ zcash: [zsrc('lightwalletd', zinfo(), 'zec.rocks'), zsrc('chainsafe-lightwalletd', zinfo(), 'zec.rocks')] }));
    expect(st(r, 'zcash-b'), line(r)).toBe('unavailable');
    expect(r.verdict.code, line(r)).toBe('PAID_ON_TIME_SHIELDED_ONE_SOURCE');
  });
  it('a single source in the list: likewise', async () => {
    const r = await run(sources({ zcash: [zsrc('only-one', zinfo())] }));
    expect(line(r)).toBe('PAID_ON_TIME_SHIELDED_ONE_SOURCE [terms:pass route:pass zcash-a:pass zcash-b:unavailable bnb-transfer:pass settlement:pass] {SINGLE_ZCASH_SOURCE}');
  });
});
