// Review 5, regressions after the third fix round: the honest payment, every verdict code of the SPEC table reached by
// changing ONE fact, every flag, the SYNTHETIC route fixtures and the recorded real Zcash answers of test/fixtures.
// The worlds are SIMULATED (test/review4/sim.ts and ./r5-chain.ts). Where a recorded REAL answer is read, the test name
// says "recorded real"; everything around it (route record, BNB Chain) stays SIMULATED. No network.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { blockchairAddressSource } from '../../src/linkability.js';
import { QuoteValidationError, checkQuoteAgainstAddress, parseStatusResponse, readRouteHashes, validateQuoteResponse, type QuoteRequest, type QuoteRulesContext } from '../../src/route.js';
import type { Terms } from '../../src/terms.js';
import { FLAGS_WITH_TWO_NODES, zcashPart, VERDICT_CODES, verifyReceipt } from '../two-nodes.js';
import { zecblockSource, type ZcashSource } from '../../src/zcash/sources.js';
import {
  B_SETTLE, DEPOSIT, DEST, EXPIRY, PIN, TERMS, TXID, actualOf, honestFacts, honestWorld, jsonFetch, line, routeBody, setZcash, sourcesOf, statusOf, verifyWorld, type World,
} from '../review4/sim.js';
import { SYN_AMOUNT_IN, SYN_NOW, SYN_TERMS } from '../helpers.js';
import { N, block, chainOf, settle, transfer, tx, verifyOn } from './r5-chain.js';

const fixture = (name: string): any => JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url)), 'utf8'));
const A = TERMS.amount;

describe('review 5 regression: the honest payment from SIMULATED sources', () => {
  it('is PAID_ON_TIME_SHIELDED with six passing checks, no flag, no reason, and a complete history', async () => {
    const r = await verifyWorld(honestWorld());
    expect(line(r)).toBe('PAID_ON_TIME_SHIELDED [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass] {}');
    expect(r.verdict).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', reason: null, flags: [], label: 'Paid on time from shielded funds' });
    expect(r.trust.zcashTxMapping).toEqual(['zecblock', 'blockchair']);
    expect(zcashPart(r.trust.statement)).toBe('Zcash details on this page come from ZecBlock and Blockchair, public services run by others; the page compared their answers and did not check the Zcash chain itself.');
    expect(r.settlement.history).toMatchObject({ status: 'complete', reason: null });
    expect(actualOf(r, 'settlement')).toBe(`totalPaid ${A} of ${A} in 1 settlement(s); last settle in block ${B_SETTLE}, at or after the last transfer of this receipt (block ${N}); 0 waiting at the invoice address; history complete: 1 of 1 event(s) read`);
  });
  it('gives the same result on the block model of this review, and twice in a row', async () => {
    const chain = (): ReturnType<typeof chainOf> => chainOf([block(N, [tx(1, [transfer(A)])]), block(B_SETTLE, [tx(2, [settle(A)])])]);
    const a = await verifyOn(chain(), [tx(1, []).hash]);
    const b = await verifyOn(chain(), [tx(1, []).hash]);
    expect(line(a)).toBe('PAID_ON_TIME_SHIELDED [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass] {}');
    expect(line(b)).toBe(line(a));
    expect(a.checks.map((c) => c.actual)).toEqual(b.checks.map((c) => c.actual));
  });
});

describe('review 5 regression: every verdict code of the SPEC table is reached by changing ONE fact of the honest SIMULATED payment', () => {
  const ONE_FACT: Array<[string, string, (w: World) => void, string[]]> = [
    ['NOT_VERIFIABLE', 'the route has no record of the deposit address', (w) => void (w.route = { http: 404, body: { message: 'not found' } }), []],
    ['REFUNDED', 'the route reports REFUNDED', (w) => void ((w.route.body as any).status = 'REFUNDED'), []],
    ['IN_PROGRESS', 'the route reports PROCESSING', (w) => void ((w.route.body as any).status = 'PROCESSING'), []],
    ['PARTIALLY_PAID', 'the destination transaction carries half the amount', (w) => void (w.chain.txs[DEST]!.transfers = [{ value: A / 2n }]), []],
    ['AWAITING_SETTLEMENT', 'nobody called settle', (w) => void (w.chain.settles = []), []],
    ['PAID_LATE', 'the block of the transfer is one second after the expiry', (w) => void (w.chain.timeOf = () => EXPIRY + 1), ['LATE']],
    ['PAID_FROM_TRANSPARENT', 'the Zcash transaction has one transparent input', (w) => setZcash(w, { ...honestFacts(), transparentInputs: 1 }), ['FUNDED_FROM_TRANSPARENT']],
    ['PAID_ON_TIME_SHIELDED_ONE_SOURCE', 'the second Zcash service answers HTTP 500', (w) => void (w.blockchair = { http: 500, body: {} }), ['SINGLE_ZCASH_SOURCE']],
    ['PAID_ON_TIME_SHIELDED', 'nothing', () => {}, []],
  ];
  it.each(ONE_FACT)('%s: %s', async (code, _what, change, flags) => {
    const w = honestWorld();
    change(w);
    const r = await verifyWorld(w);
    expect(r.verdict.code, line(r)).toBe(code);
    expect(r.verdict.flags, line(r)).toEqual(flags);
  });
  it('the table above names every code of the library, and every code has its headline', () => {
    expect(ONE_FACT.map((x) => x[0]).sort()).toEqual([...VERDICT_CODES].sort());
  });
  it('every flag is reached by one fact, next to a paid verdict', async () => {
    const seen = new Set<string>();
    const cases: Array<[string, (w: World) => void, string]> = [
      ['LATE', (w) => void (w.chain.timeOf = () => EXPIRY + 1), 'PAID_LATE'],
      ['FUNDED_FROM_TRANSPARENT', (w) => setZcash(w, { ...honestFacts(), transparentInputs: 2 }), 'PAID_FROM_TRANSPARENT'],
      ['SINGLE_ZCASH_SOURCE', (w) => void (w.zecblock = { http: 503, body: {} }), 'PAID_ON_TIME_SHIELDED_ONE_SOURCE'],
      ['OVERPAID', (w) => void (w.chain.settles = [{ block: B_SETTLE, swept: A + 1n }]), 'PAID_ON_TIME_SHIELDED'],
      ['HISTORY_INCOMPLETE', (w) => void (w.chain.serveHistory = false), 'PAID_ON_TIME_SHIELDED'],
    ];
    for (const [flag, change, code] of cases) {
      const w = honestWorld();
      change(w);
      const r = await verifyWorld(w);
      expect(r.verdict, `${flag}: ${line(r)}`).toMatchObject({ code, flags: [flag] });
      seen.add(flag);
    }
    expect([...seen].sort()).toEqual([...FLAGS_WITH_TWO_NODES].sort());
  });
  it('the reasons of the three verdicts that state no payment name the fact that was changed', async () => {
    const reasonOf = async (change: (w: World) => void): Promise<string | null> => {
      const w = honestWorld();
      change(w);
      return (await verifyWorld(w)).verdict.reason;
    };
    expect(await reasonOf((w) => void (w.route = { http: 404, body: {} }))).toBe('route record unavailable: the route has no record of this deposit address (records may expire)');
    expect(await reasonOf((w) => void ((w.route.body as any).status = 'PROCESSING'))).toBe('the route is in state PROCESSING');
    expect(await reasonOf((w) => void ((w.route.body as any).status = 'FAILED'))).toBe('the route reports FAILED');
    expect(await reasonOf((w) => void (w.chain.settles = []))).toBeNull();
  });
});

describe('review 5 regression: the synthetic route fixtures and the recorded real Zcash answers of test/fixtures', () => {
  const quoteFx = fixture('route-quote-synthetic.json') as { note: string; request: QuoteRequest; response: any };
  const statusFx = fixture('route-status-unfunded-synthetic.json') as { response: any };
  const NOW = SYN_NOW;
  /** Other terms than the synthetic quote was made for, with the same amount. */
  const t: Terms = { ...TERMS, expiry: 1_798_761_600n };
  const codesOf = (f: () => unknown): string[] => {
    try {
      f();
      return [];
    } catch (e) {
      if (e instanceof QuoteValidationError) return e.problems.map((p) => p.code);
      throw e;
    }
  };

  it('synthetic quote (dry false): every rule passes for the recipient it was made for; the public validator accepts it for its own terms and refuses it under other terms for the recipient only', () => {
    const ctx: QuoteRulesContext = { terms: t, invoiceAddress: quoteFx.request.recipient as `0x${string}`, now: NOW, indicativeAmountIn: SYN_AMOUNT_IN };
    expect(checkQuoteAgainstAddress(quoteFx.request, quoteFx.response, ctx)).toEqual({ depositAddress: 't1LFZPC9XRNnLjsSnGaW56SNdf4iGzhi4wr', amountInZat: 4321005n, amountInFormatted: '0.04321005', quoteDeadline: '2026-12-04T14:00:00.000Z' });
    expect(codesOf(() => validateQuoteResponse(quoteFx.request, quoteFx.response, { terms: SYN_TERMS, ...PIN, now: NOW, indicativeAmountIn: SYN_AMOUNT_IN }))).toEqual([]);
    expect(codesOf(() => validateQuoteResponse(quoteFx.request, quoteFx.response, { terms: t, ...PIN, now: NOW, indicativeAmountIn: SYN_AMOUNT_IN }))).toEqual(['RECIPIENT', 'RECIPIENT']);
    // the synthetic echo carries none of the three routing keys
    for (const k of ['virtualChainRecipient', 'virtualChainRefundRecipient', 'customRecipientMsg']) expect(quoteFx.response.quoteRequest[k] ?? null, k).toBeNull();
  });
  it('synthetic quote turned into a dry one by hand (SIMULATED edit): with its deposit address it is refused (R4-F3), without it it passes', () => {
    const ctx: QuoteRulesContext = { terms: t, invoiceAddress: quoteFx.request.recipient as `0x${string}`, now: NOW };
    const dryRequest = { ...quoteFx.request, dry: true };
    const withAddress = structuredClone(quoteFx.response);
    withAddress.quoteRequest.dry = true;
    expect(codesOf(() => checkQuoteAgainstAddress(dryRequest, withAddress, ctx))).toEqual(['DRY_DEPOSIT_ADDRESS']);
    const without = structuredClone(withAddress);
    delete without.quote.depositAddress;
    expect(checkQuoteAgainstAddress(dryRequest, without, ctx)).toMatchObject({ depositAddress: null, amountInZat: 4321005n });
  });
  it('synthetic status record (PENDING_DEPOSIT, unfunded): the lists are kept as sent and read without a problem', () => {
    const parsed = parseStatusResponse(statusFx.response);
    expect(parsed.status).toBe('PENDING_DEPOSIT');
    expect(parsed.swapDetails.originChainTxHashes).toEqual([]);
    expect(parsed.swapDetails.destinationChainTxHashes).toEqual([]);
    expect(readRouteHashes(parsed.swapDetails.originChainTxHashes, 'origin')).toEqual({ hashes: [], positions: [], problems: [] });
    expect(readRouteHashes(parsed.swapDetails.destinationChainTxHashes, 'destination')).toEqual({ hashes: [], positions: [], problems: [] });
  });
  it('synthetic status record through verifyReceipt: it is the record of other terms, so nothing is stated (route and BNB Chain around it SIMULATED)', async () => {
    const w = honestWorld();
    w.route.body = statusFx.response;
    const r = await verifyWorld(w);
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
    expect(statusOf(r, 'route')).toBe('fail');
    expect(r.verdict.reason).toBe(
      `route record does not match the terms or the deposit address: the record is for deposit address t1YzBVvXhUEGK8qVXhSL7nYx4KECnr9VCKZ, not for this one; swap type EXACT_INPUT is not EXACT_OUTPUT; recipient 0x1621309Aa0aD528c8Dc6adc276D263c4936B968C is not the invoice address; amount 750000 differs from the terms`,
    );
    // for the deposit address of that record the other three differences remain
    const own = await verifyReceipt({ terms: TERMS, depositAddress: 't1YzBVvXhUEGK8qVXhSL7nYx4KECnr9VCKZ', zcashTxid: TXID }, sourcesOf(w));
    expect(own.verdict.reason).toBe('route record does not match the terms or the deposit address: swap type EXACT_INPUT is not EXACT_OUTPUT; recipient 0x1621309Aa0aD528c8Dc6adc276D263c4936B968C is not the invoice address; amount 750000 differs from the terms');
  });

  const txs = fixture('zcash-tx.json') as Array<{ label: string; txid: string; height: number; version: number }>;
  const byLabel = (label: string): { txid: string; height: number; version: number } => txs.find((x) => x.label === label)!;
  it('recorded real ZecBlock transaction answers (v4, v5, v6): height, version, no transparent input, one output', async () => {
    for (const [v, label] of [[4, 'v4 shielded to transparent'], [5, 'v5 shielded to transparent'], [6, 'v6 shielded to transparent']] as const) {
      const want = byLabel(label);
      const fx = fixture(`spike05-cipherscan-tx-v${v}.json`);
      const info = await zecblockSource(jsonFetch(fx.body)).getTx(want.txid);
      expect(info, label).toMatchObject({ txid: want.txid, version: v, height: want.height, transparentInputs: 0, blockTime: fx.body.data.decoded.blocktime, idCheckedFromBytes: true });
      expect(info!.outputs, label).toHaveLength(1);
    }
  });
  it('recorded real Blockchair address answer (a used address): "has history"', async () => {
    const fx = JSON.parse(readFileSync(fileURLToPath(new URL('../review/fixtures/blockchair-address-real.json', import.meta.url)), 'utf8')) as { response: unknown };
    const got = await blockchairAddressSource(jsonFetch(fx.response)).lookup('t1SmWZNNQBAAKCz45GwLbwhboGYNrHVpVJv');
    expect(got).toMatchObject({ outcome: 'HAS_HISTORY', source: 'blockchair' });
  });
  it('a receipt whose Zcash facts are the recorded real ZecBlock answer of a v5 shielded transaction (route record and BNB Chain SIMULATED): one source, then two', async () => {
    const real = byLabel('v5 shielded to transparent');
    const fx = fixture('spike05-cipherscan-tx-v5.json');
    const zecblock = zecblockSource(jsonFetch(fx.body));
    const info = (await zecblock.getTx(real.txid))!;
    const paid = info.outputs[0]!;
    expect(paid).toEqual({ address: 't1SmWZNNQBAAKCz45GwLbwhboGYNrHVpVJv', valueZat: 74_903_608n });
    const w = honestWorld();
    w.route.body = routeBody({ origin: [{ hash: real.txid }], quote: { depositAddress: paid.address, amountIn: paid.valueZat.toString(), amountInFormatted: '0.74903608' } });
    const input = { terms: TERMS, depositAddress: paid.address as string, zcashTxid: real.txid };
    const one = await verifyReceipt(input, { ...sourcesOf(w), zcash: [zecblock] });
    expect(line(one)).toBe('PAID_ON_TIME_SHIELDED_ONE_SOURCE [terms:pass route:pass zcash-a:pass zcash-b:unavailable bnb-transfer:pass settlement:pass] {SINGLE_ZCASH_SOURCE}');
    // a second source that repeats the same facts (a SIMULATED source object, another name and operator)
    const second: ZcashSource = { name: 'sim-second', operator: 'sim-operator', label: 'SIMULATED second source', getTx: async () => ({ ...info, idCheckedFromBytes: false }) };
    const two = await verifyReceipt(input, { ...sourcesOf(w), zcash: [zecblock, second] });
    expect(line(two)).toBe('PAID_ON_TIME_SHIELDED [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass] {}');
    // the quoted amount one zatoshi above what the real transaction pays: not verifiable
    w.route.body = routeBody({ origin: [{ hash: real.txid }], quote: { depositAddress: paid.address, amountIn: (paid.valueZat + 1n).toString() } });
    const under = await verifyReceipt(input, { ...sourcesOf(w), zcash: [zecblock, second] });
    expect(under.verdict, line(under)).toMatchObject({ code: 'NOT_VERIFIABLE', reason: 'the Zcash transaction does not pay the deposit address the quoted amount' });
  });
  it('the deposit address of the SIMULATED worlds is not an address of a synthetic route fixture', () => {
    expect([quoteFx.response.quote.depositAddress, statusFx.response.quoteResponse.quote.depositAddress]).not.toContain(DEPOSIT);
  });
});
