import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getAddress } from 'viem';
import { describe, expect, it } from 'vitest';
import { ASSET_ID_BNB, ASSET_ID_USDT_BNB, MAX_ZATOSHI, ROUTE_STATES, TOKENS_WITH_NATIVE, USDT_BNB } from '../src/constants.js';
// The synthetic quote is made for terms the public functions produce, so the public validateQuoteResponse accepts it
// (tested below). The rule tests run through checkQuoteAgainstAddress, which takes the invoice address as given and is
// not exported from the package entry, so that a rule about the recipient can be changed on its own.
import { checkQuoteAgainstAddress as validateQuoteResponse, type QuoteRulesContext as QuoteContext } from '../src/route.js';
import { invoiceAddress } from '../src/invoice.js';
import { validateQuoteResponse as validatePublicQuote } from '../src/route.js';
import { buildQuoteRequest, formatZatoshi, parseStatusResponse, QuoteValidationError, RouteClient, RouteError, type QuoteProblem, type QuoteRequest } from '../src/route.js';
import { DEPOSIT, nativeTerms, PIN, REFUND, sampleTerms, SYN_AMOUNT_IN, SYN_INVOICE, SYN_NOW, SYN_TERMS, syntheticAddress } from './helpers.js';

const fx = (n: string): any => JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/${n}`, import.meta.url)), 'utf8'));
const NOW = Date.parse('2026-12-22T03:49:12.994Z');

describe('buildQuoteRequest', () => {
  it('matches the spec exactly (snapshot, key order included)', () => {
    const terms = sampleTerms({ expiry: BigInt(Math.floor(NOW / 1000) + 3 * 3600) });
    const req = buildQuoteRequest({ terms, ...PIN, refundTo: REFUND, dry: false, now: NOW });
    // the recipient is derived from the terms and the pinned deployment; the snapshot shows a placeholder for it
    expect(req.recipient).toBe(invoiceAddress(terms, PIN));
    expect(JSON.stringify({ ...req, recipient: '<the derived invoice address>' }, null, 1)).toMatchInlineSnapshot(`
      "{
       "dry": false,
       "swapType": "EXACT_OUTPUT",
       "slippageTolerance": 100,
       "originAsset": "nep141:zec.omft.near",
       "depositType": "ORIGIN_CHAIN",
       "destinationAsset": "nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near",
       "amount": "25000000000000000000",
       "refundTo": "t1SmWZNNQBAAKCz45GwLbwhboGYNrHVpVJv",
       "refundType": "ORIGIN_CHAIN",
       "recipient": "<the derived invoice address>",
       "recipientType": "DESTINATION_CHAIN",
       "deadline": "2026-12-22T05:49:12.994Z",
       "depositMode": "SIMPLE"
      }"
    `);
    expect(req).not.toHaveProperty('confidentiality');
    expect(req).not.toHaveProperty('appFees');
  });
  it('deadline is the earlier of expiry and now + 2 h; dry flag and native asset', () => {
    const soon = sampleTerms({ expiry: BigInt(Math.floor(NOW / 1000) + 600) });
    expect(buildQuoteRequest({ terms: soon, ...PIN, refundTo: REFUND, dry: true, now: new Date(NOW) }).deadline).toBe(new Date(Math.floor(NOW / 1000) * 1000 + 600_000).toISOString());
    // native BNB is off the default allow list (SPEC section 4): the caller must pass the list that has it
    expect(() => buildQuoteRequest({ terms: nativeTerms({ expiry: soon.expiry }), ...PIN, refundTo: REFUND, dry: true, now: NOW })).toThrow(/TOKEN_NOT_ALLOWED/);
    const nat = buildQuoteRequest({ terms: nativeTerms({ expiry: soon.expiry }), ...PIN, refundTo: REFUND, dry: true, now: NOW, allowedTokens: TOKENS_WITH_NATIVE });
    expect(nat.dry).toBe(true);
    expect(nat.destinationAsset).toBe(ASSET_ID_BNB);
    expect(buildQuoteRequest({ terms: soon, ...PIN, refundTo: REFUND, dry: true, now: NOW }).destinationAsset).toBe(ASSET_ID_USDT_BNB);
  });
  it('refuses an expired invoice, a bad refund address and a missing pinned deployment', () => {
    const base = { terms: sampleTerms({ expiry: BigInt(Math.floor(NOW / 1000) + 600) }), ...PIN, refundTo: REFUND, dry: false, now: NOW };
    expect(() => buildQuoteRequest({ ...base, terms: sampleTerms({ expiry: BigInt(Math.floor(NOW / 1000)) }) })).toThrow(/EXPIRED/);
    expect(() => buildQuoteRequest({ ...base, refundTo: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' })).toThrow(RouteError);
    expect(() => buildQuoteRequest({ ...base, factory: undefined as never })).toThrow(RouteError);
    expect(() => buildQuoteRequest({ ...base, vaultImplementation: '0x0000000000000000000000000000000000000000' })).toThrow(RouteError);
  });
});

describe('validateQuoteResponse on the synthetic quote', () => {
  const fixture = fx('route-quote-synthetic.json') as { synthetic: boolean; note: string; request: QuoteRequest; response: any };
  const { request, response } = fixture;
  const terms = SYN_TERMS;
  // SYN_NOW is two hours before the synthetic request deadline and three days and two hours before the quote deadline.
  // The fixture has the form of a real quote (dry: false), so the indicative amount is required: its own amountIn is supplied.
  const ctx: QuoteContext = { terms, invoiceAddress: SYN_INVOICE, now: SYN_NOW, indicativeAmountIn: SYN_AMOUNT_IN };
  const clone = (): any => structuredClone(response);
  /** The same answer as the answer to a dry request: the echo says dry too, and (round 3, R4-F3) it carries no deposit address. */
  const asDry = (r: any): any => {
    const c = structuredClone(r);
    c.quoteRequest.dry = true;
    delete c.quote.depositAddress;
    return c;
  };
  const problemsOf = (res: unknown, req: QuoteRequest = request, c: QuoteContext = ctx): QuoteProblem['code'][] => {
    try {
      validateQuoteResponse(req, res, c);
      return [];
    } catch (e) {
      if (e instanceof QuoteValidationError) return e.problems.map((p) => p.code);
      throw e;
    }
  };
  it('accepts the untouched synthetic response and returns what the wallet needs', () => {
    const v = validateQuoteResponse(request, response, ctx);
    expect(v.depositAddress).toBe(DEPOSIT);
    expect(v.amountInZat).toBe(4321005n);
    expect(v.amountInFormatted).toBe('0.04321005');
  });
  it('the synthetic quote is one the public functions can produce: built request, derived addresses, accepted by the public validator', () => {
    expect(fixture.synthetic).toBe(true);
    expect(fixture.note).toMatch(/NOT an answer of the route/);
    expect(request).toEqual(buildQuoteRequest({ terms, ...PIN, refundTo: syntheticAddress('synthetic fixture: route refund address'), dry: false, now: SYN_NOW }));
    expect(response.quote.depositAddress).toBe(syntheticAddress('synthetic fixture: route deposit address'));
    expect(validatePublicQuote(request, response, { terms, ...PIN, now: SYN_NOW, indicativeAmountIn: SYN_AMOUNT_IN })).toEqual({ depositAddress: DEPOSIT, amountInZat: 4321005n, amountInFormatted: '0.04321005', quoteDeadline: '2026-12-04T14:00:00.000Z' });
  });
  it('rejects a changed recipient', () => {
    const r = clone();
    r.quoteRequest.recipient = '0x1111111111111111111111111111111111111111';
    expect(problemsOf(r)).toContain('RECIPIENT');
    expect(problemsOf(response, request, { ...ctx, invoiceAddress: getAddress('0x1111111111111111111111111111111111111111') })).toContain('RECIPIENT');
  });
  it('rejects a changed destination asset', () => {
    const r = clone();
    r.quoteRequest.destinationAsset = ASSET_ID_BNB;
    expect(problemsOf(r)).toEqual(['DESTINATION_ASSET']);
    expect(problemsOf(response, request, { ...ctx, terms: nativeTerms({ amount: SYN_TERMS.amount }), allowedTokens: TOKENS_WITH_NATIVE })).toEqual(['DESTINATION_ASSET', 'DESTINATION_ASSET']); // the echo and the held request
    // without the wider allow list the terms themselves are refused
    expect(problemsOf(response, request, { ...ctx, terms: nativeTerms({ amount: SYN_TERMS.amount }) })).toContain('TERMS');
  });
  it('rejects a changed amount, and a quote that would deliver less', () => {
    const r = clone();
    r.quoteRequest.amount = '24999999999999999999';
    expect(problemsOf(r)).toEqual(['AMOUNT']);
    const low = clone();
    low.quote.amountOut = '24999999999999999999';
    expect(problemsOf(low)).toContain('AMOUNT_OUT_TOO_LOW');
    const lowMin = clone();
    lowMin.quote.minAmountOut = '1';
    expect(problemsOf(lowMin)).toContain('AMOUNT_OUT_TOO_LOW');
  });
  it('rejects a deposit address that is not a mainnet transparent address', () => {
    for (const bad of ['0x70997970C51812dc3A010C7d01b50e0d17dc79C8', 'zs1abc', 'tmHxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', `${DEPOSIT.slice(0, -1)}4`, '']) {
      const r = clone();
      r.quote.depositAddress = bad;
      expect(problemsOf(r)).toEqual(['DEPOSIT_ADDRESS']);
    }
    const none = clone();
    delete none.quote.depositAddress;
    expect(problemsOf(none)).toEqual(['DEPOSIT_ADDRESS']); // a real quote must carry one
    expect(validateQuoteResponse({ ...request, dry: true }, asDry(none), ctx).depositAddress).toBeNull(); // an indicative quote need not
  });
  it('rejects the other echoed fields that would change what is paid or who is refunded', () => {
    const mut = (f: (r: any) => void): QuoteProblem['code'][] => {
      const r = clone();
      f(r);
      return problemsOf(r);
    };
    expect(mut((r) => (r.quoteRequest.refundTo = 't1SmWZNNQBAAKCz45GwLbwhboGYNrHVpVJv'))).toEqual(['REFUND_TO']);
    expect(mut((r) => (r.quoteRequest.confidentiality = 'private'))).toEqual(['CONFIDENTIALITY']);
    expect(mut((r) => (r.quoteRequest.appFees = [{ recipient: 'x.near', fee: 100 }]))).toEqual(['APP_FEES']);
    expect(mut((r) => (r.quoteRequest.swapType = 'EXACT_INPUT'))).toEqual(['SWAP_TYPE']);
    expect(mut((r) => (r.quoteRequest.originAsset = 'nep141:eth.omft.near'))).toEqual(['ORIGIN_ASSET']);
    expect(mut((r) => (r.quoteRequest.recipientType = 'INTENTS'))).toEqual(['RECIPIENT_TYPE']);
    expect(mut((r) => (r.quote.amountInFormatted = '0.00000001'))).toEqual(['AMOUNT_IN']);
    expect(mut((r) => (r.quote.amountIn = '0'))).toContain('AMOUNT_IN');
    expect(mut((r) => (r.quoteRequest.deadline = '2030-01-01T00:00:00.000Z'))).toEqual(['DEADLINE']);
  });
  it('SPEC 6.5: echoed refund type, deposit type and deposit mode; no deposit memo', () => {
    const mut = (f: (r: any) => void): QuoteProblem['code'][] => {
      const r = clone();
      f(r);
      return problemsOf(r);
    };
    expect(mut((r) => (r.quoteRequest.refundType = 'INTENTS'))).toEqual(['REFUND_TYPE']);
    expect(mut((r) => (r.quoteRequest.depositType = 'INTENTS'))).toEqual(['DEPOSIT_TYPE']);
    expect(mut((r) => (r.quoteRequest.depositMode = 'MEMO'))).toEqual(['DEPOSIT_MODE']);
    expect(mut((r) => delete r.quoteRequest.depositMode)).toEqual(['DEPOSIT_MODE']);
    expect(mut((r) => (r.quote.depositMemo = '12345'))).toEqual(['DEPOSIT_MEMO']);
    expect(mut((r) => (r.quote.depositMemo = ''))).toEqual(['DEPOSIT_MEMO']);
    expect(mut((r) => (r.quote.depositMemo = null))).toEqual([]);
    // the request the caller holds must itself be the request of the spec
    expect(problemsOf(response, { ...request, depositMode: 'MEMO' as never })).toEqual(['DEPOSIT_MODE']);
    expect(problemsOf(response, { ...request, refundTo: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' })).toEqual(['REFUND_TO']);
  });
  it('SPEC 6.5: amountOut and minAmountOut must both be present and cover the amount', () => {
    const none = clone();
    delete none.quote.minAmountOut;
    expect(problemsOf(none)).toEqual(['AMOUNT_OUT_TOO_LOW']);
    const more = clone();
    more.quote.amountOut = '25000000000000000001';
    expect(problemsOf(more)).toEqual([]);
  });
  it('SPEC 6.5: amountIn is a positive integer, at most 21 million ZEC and at most 110% of the indicative quote', () => {
    const withIn = (zat: bigint, c: Partial<QuoteContext> = {}): QuoteProblem['code'][] => {
      const r = clone();
      r.quote.amountIn = zat.toString();
      r.quote.amountInFormatted = formatZatoshi(zat);
      return problemsOf(r, request, { ...ctx, indicativeAmountIn: zat, ...c }); // by default the indicative amount is the amount itself
    };
    expect(withIn(4321005n, { indicativeAmountIn: SYN_AMOUNT_IN })).toEqual([]);
    expect(withIn(110n, { indicativeAmountIn: 100n })).toEqual([]); // exactly 110%
    expect(withIn(111n, { indicativeAmountIn: 100n })).toEqual(['AMOUNT_IN_TOO_HIGH']);
    expect(withIn(4753106n, { indicativeAmountIn: SYN_AMOUNT_IN })).toEqual(['AMOUNT_IN_TOO_HIGH']); // 110% is 4753105.5
    expect(withIn(4753105n, { indicativeAmountIn: SYN_AMOUNT_IN })).toEqual([]);
    expect(withIn(1n, { indicativeAmountIn: SYN_AMOUNT_IN })).toEqual([]); // cheaper is fine
    expect(withIn(MAX_ZATOSHI)).toEqual([]);
    expect(withIn(MAX_ZATOSHI + 1n)).toEqual(['AMOUNT_IN_TOO_HIGH']);
    expect(withIn(MAX_ZATOSHI, { indicativeAmountIn: SYN_AMOUNT_IN })).toEqual(['AMOUNT_IN_TOO_HIGH']);
    expect(() => withIn(4321005n, { indicativeAmountIn: 0n })).toThrow(RouteError);
    expect(() => withIn(4321005n, { indicativeAmountIn: 1.5 as never })).toThrow(RouteError);
  });
  it('SPEC 6.5: amountInFormatted is a plain decimal with at most 8 decimals and equals amountIn exactly', () => {
    const fmt = (f: unknown): QuoteProblem['code'][] => {
      const r = clone();
      r.quote.amountInFormatted = f;
      return problemsOf(r);
    };
    for (const ok of ['0.04321005']) expect(fmt(ok)).toEqual([]);
    for (const bad of ['0.043210050', '0.0432100500', '0.043210049', '.04321005', '00.04321005', '0.04321005 ', '4.321005e-2', '0,04321005', '4321005', '', null, 0.04321005]) expect(fmt(bad), String(bad)).toEqual(['AMOUNT_IN']);
    // a whole number of ZEC may be written with or without decimals, but never rounded
    const whole = clone();
    whole.quote.amountIn = '200000000';
    const ctx2: QuoteContext = { ...ctx, indicativeAmountIn: 200_000_000n };
    for (const f of ['2', '2.0', '2.00000000']) {
      whole.quote.amountInFormatted = f;
      expect(problemsOf(whole, request, ctx2)).toEqual([]);
      expect(validateQuoteResponse(request, whole, ctx2).amountInFormatted).toBe('2'); // what the wallet gets is formatted locally
    }
    whole.quote.amountInFormatted = '2.000000000';
    expect(problemsOf(whole, request, ctx2)).toEqual(['AMOUNT_IN']);
  });
  it('SPEC 6.5: neither the request deadline nor the quote deadline may have passed', () => {
    const at = (now: number | Date): QuoteProblem['code'][] => problemsOf(response, request, { ...ctx, now });
    expect(at(Date.parse('2026-12-01T13:59:59.999Z'))).toEqual([]);
    expect(at(Date.parse('2026-12-01T14:00:00.000Z'))).toEqual(['DEADLINE']); // the request deadline itself
    expect(at(new Date('2026-12-04T14:00:00.000Z'))).toEqual(['DEADLINE', 'QUOTE_DEADLINE']);
    const stale = clone();
    stale.quote.deadline = '2026-12-01T12:00:00.000Z'; // equal to now
    expect(problemsOf(stale)).toEqual(['QUOTE_DEADLINE']);
    for (const bad of ['yesterday', '', 5, {}]) {
      const r = clone();
      r.quote.deadline = bad;
      expect(problemsOf(r), String(bad)).toEqual(['QUOTE_DEADLINE']);
    }
    const none = clone();
    delete none.quote.deadline;
    expect(problemsOf(none)).toEqual(['QUOTE_DEADLINE']); // a real quote must carry its deadline
    expect(problemsOf(asDry(none), { ...request, dry: true })).toEqual([]); // an indicative quote need not
    expect(validateQuoteResponse(request, response, ctx).quoteDeadline).toBe('2026-12-04T14:00:00.000Z');
    expect(() => validateQuoteResponse(request, response, { ...ctx, now: new Date('x') })).toThrow(RouteError);
    expect(() => validateQuoteResponse(request, response, { terms, invoiceAddress: SYN_INVOICE } as never)).toThrow(RouteError);
  });
  it('SPEC 6.5: the terms are validated, and a token without a route asset is a problem of its own', () => {
    expect(problemsOf(response, request, { ...ctx, terms: sampleTerms({ amount: 0n }) })).toContain('TERMS');
    const odd = getAddress('0x2170Ed0880ac9A755fd29B2688956BD959F933F8');
    const r = clone();
    delete r.quoteRequest.destinationAsset;
    expect(problemsOf(r, request, { ...ctx, terms: { ...SYN_TERMS, token: odd }, allowedTokens: [odd] })).toEqual(['DESTINATION_ASSET', 'DESTINATION_ASSET']);
  });
  it('formatZatoshi: 8 decimals at most, no trailing zeros, no exponent, bigint only', () => {
    expect(formatZatoshi(4321005n)).toBe('0.04321005');
    expect(formatZatoshi(1n)).toBe('0.00000001');
    expect(formatZatoshi(0n)).toBe('0');
    expect(formatZatoshi(100_000_000n)).toBe('1');
    expect(formatZatoshi(150_000_000n)).toBe('1.5');
    expect(formatZatoshi(132000n)).toBe('0.00132');
    expect(formatZatoshi(2_099_999_999_999_999n)).toBe('20999999.99999999');
    expect(() => formatZatoshi(-1n)).toThrow(RouteError);
    expect(() => formatZatoshi(1 as never)).toThrow(RouteError);
  });
  it('rejects a malformed response', () => {
    expect(problemsOf(null)).toEqual(['MALFORMED']);
    expect(problemsOf({ quote: {} })).toEqual(['MALFORMED']);
  });
  it('reports every problem at once', () => {
    const r = clone();
    r.quoteRequest.recipient = '0x1111111111111111111111111111111111111111';
    r.quoteRequest.amount = '1';
    expect(problemsOf(r).sort()).toEqual(['AMOUNT', 'RECIPIENT']);
  });
  it('USDT constant is what the synthetic quote targets', () => {
    expect(request.destinationAsset).toBe(ASSET_ID_USDT_BNB);
    expect(USDT_BNB.toLowerCase()).toBe('0x55d398326f99059ff775485246999027b3197955');
  });
});

describe('status', () => {
  it('parses the synthetic PENDING_DEPOSIT response', () => {
    const s = parseStatusResponse(fx('route-status-unfunded-synthetic.json').response);
    expect(s.status).toBe('PENDING_DEPOSIT');
    expect(s.swapDetails.originChainTxHashes).toEqual([]);
    expect(s.quoteResponse?.quoteRequest.recipient).toBe('0x1621309Aa0aD528c8Dc6adc276D263c4936B968C');
  });
  it.each([...ROUTE_STATES])('parses state %s', (state) => {
    const base = fx('route-status-unfunded-synthetic.json').response;
    expect(parseStatusResponse({ ...base, status: state }).status).toBe(state);
  });
  it('rejects an unknown state and a non-object', () => {
    expect(() => parseStatusResponse({ status: 'WAITING' })).toThrow(RouteError);
    expect(() => parseStatusResponse(null)).toThrow(RouteError);
  });
});

describe('RouteClient with an injected fetch', () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const mk = (handler: (url: string, init?: RequestInit) => { status: number; body: unknown }): RouteClient =>
    new RouteClient({
      fetch: (async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        const r = handler(String(url), init);
        return new Response(JSON.stringify(r.body), { status: r.status });
      }) as typeof fetch,
    });
  it('calls the four endpoints with the documented shapes', async () => {
    calls.length = 0;
    const status = fx('route-status-unfunded-synthetic.json').response;
    const c = mk((url) => (url.includes('/v0/tokens') ? { status: 200, body: [{ assetId: ASSET_ID_BNB, decimals: 18, blockchain: 'bsc', symbol: 'BNB' }] } : url.includes('/v0/quote') ? { status: 201, body: fx('route-quote-synthetic.json').response } : { status: 200, body: status }));
    expect((await c.tokens())[0]!.symbol).toBe('BNB');
    const q = await c.quote(fx('route-quote-synthetic.json').request);
    expect(q.quote.depositAddress).toBe(DEPOSIT);
    expect((await c.status('t1abc')).status).toBe('PENDING_DEPOSIT');
    expect((await c.submitDeposit({ txHash: 'ab'.repeat(32), depositAddress: 't1abc' })).status).toBe('PENDING_DEPOSIT');
    expect(calls.map((x) => `${x.init?.method} ${x.url}`)).toEqual([
      'GET https://1click.chaindefuser.com/v0/tokens',
      'POST https://1click.chaindefuser.com/v0/quote',
      'GET https://1click.chaindefuser.com/v0/status?depositAddress=t1abc',
      'POST https://1click.chaindefuser.com/v0/deposit/submit',
    ]);
    expect(JSON.parse(calls[3]!.init!.body as string)).toEqual({ txHash: 'ab'.repeat(32), depositAddress: 't1abc' });
    for (const x of calls) expect(JSON.stringify(x.init?.headers ?? {})).not.toMatch(/authorization|api-key/i);
  });
  it('turns HTTP errors into RouteError with the status', async () => {
    const c = mk(() => ({ status: 404, body: { message: 'Deposit address x not found' } }));
    await expect(c.status('x')).rejects.toMatchObject({ code: 'HTTP', httpStatus: 404 });
  });
});
