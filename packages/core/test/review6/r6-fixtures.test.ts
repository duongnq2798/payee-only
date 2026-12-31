// Review 6 (round 3b), part B: the two SYNTHETIC route fixtures, and the regression of the verdict table.
// Nothing here is an answer of the route. The worlds are SIMULATED (../review4/sim.ts). No network, except the one
// opt-in test at the end (R6_LIVE=1): ONE dry quote, of which only key names and JSON kinds are printed; nothing of
// the answer is written to a file.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sha256 } from '@noble/hashes/sha2.js';
import { base58 } from '@scure/base';
import { getAddress } from 'viem';
import { describe, expect, it } from 'vitest';
import { invoiceAddress } from '../../src/invoice.js';
import { RouteClient, buildQuoteRequest, formatZatoshi, parseStatusResponse, readRouteHashes, validateQuoteResponse, type QuoteRequest } from '../../src/route.js';
import type { Terms } from '../../src/terms.js';
import { FLAGS_WITH_TWO_NODES, VERDICT_CODES } from '../two-nodes.js';
import { isMainnetTransparentAddress } from '../../src/zcash/address.js';
import { B_SETTLE, DEST, EXPIRY, TERMS, honestFacts, honestWorld, line, setZcash, verifyWorld, type World } from '../review4/sim.js';

const json = (p: string): any => JSON.parse(readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8'));
const quoteFx = json('../fixtures/route-quote-synthetic.json') as { synthetic: boolean; note: string; request: QuoteRequest; response: any };
const statusFx = json('../fixtures/route-status-unfunded-synthetic.json') as { synthetic: boolean; note: string; response: any };
const vector = (json('../../../../contracts/test-vectors/invoices.json') as any[])[0];

/** Written here on its own, not taken from test/helpers.ts: Base58Check of the mainnet P2PKH prefix 0x1CB8 and the first 20 bytes of SHA-256(label). */
const addressOfLabel = (label: string): string => {
  const payload = new Uint8Array([0x1c, 0xb8, ...sha256(new TextEncoder().encode(label)).slice(0, 20)]);
  return base58.encode(new Uint8Array([...payload, ...sha256(sha256(payload)).slice(0, 4)]));
};
const leavesOf = (v: unknown, at = '', out: Array<[string, unknown]> = []): Array<[string, unknown]> => {
  if (v !== null && typeof v === 'object') for (const [k, x] of Object.entries(v)) leavesOf(x, at === '' ? k : `${at}.${k}`, out);
  else out.push([at, v]);
  return out;
};

const terms: Terms = { chainId: vector.chainId, token: getAddress(vector.terms.token), payee: getAddress(vector.terms.payee), amount: BigInt(vector.terms.amount), expiry: BigInt(vector.terms.expiry), reference: vector.terms.reference, salt: vector.terms.salt };
const pin = { factory: getAddress(vector.factory), vaultImplementation: getAddress(vector.vaultImplementation) };
const NOW = Date.parse('2026-12-01T12:00:00.000Z');

describe('review 6, B1 (d): the SYNTHETIC quote is one the public functions produce and accept', () => {
  it('both files say what they are', () => {
    for (const fx of [quoteFx, statusFx]) {
      expect(fx.synthetic).toBe(true);
      expect(fx.note).toMatch(/^SYNTHETIC /);
      expect(fx.note).toMatch(/NOT an answer of the route/);
    }
  });

  it('the request is exactly what buildQuoteRequest makes for vector 1 of contracts/test-vectors/invoices.json, and its recipient is the invoice address of that vector', () => {
    expect(invoiceAddress(terms, pin)).toBe(getAddress(vector.vault));
    const refundTo = addressOfLabel('synthetic fixture: route refund address');
    const built = buildQuoteRequest({ terms, ...pin, refundTo, dry: false, now: NOW });
    expect(quoteFx.request).toEqual(built);
    expect(Object.keys(quoteFx.request)).toEqual(Object.keys(built)); // key order too
    expect(quoteFx.request.recipient).toBe(getAddress(vector.vault));
    // the echo carries every key of the request with the same value
    for (const [k, v] of Object.entries(quoteFx.request)) expect(quoteFx.response.quoteRequest[k], k).toEqual(v);
  });

  it('the public validateQuoteResponse accepts it, untouched, for those terms', () => {
    const v = validateQuoteResponse(quoteFx.request, quoteFx.response, { terms, ...pin, now: NOW, indicativeAmountIn: 4_321_005n });
    expect(v).toEqual({ depositAddress: addressOfLabel('synthetic fixture: route deposit address'), amountInZat: 4_321_005n, amountInFormatted: '0.04321005', quoteDeadline: '2026-12-04T14:00:00.000Z' });
    // and at the edge of the 110% bound of its own amount
    expect(() => validateQuoteResponse(quoteFx.request, quoteFx.response, { terms, ...pin, now: NOW, indicativeAmountIn: 3_928_187n })).not.toThrow();
    expect(() => validateQuoteResponse(quoteFx.request, quoteFx.response, { terms, ...pin, now: NOW, indicativeAmountIn: 3_928_186n })).toThrow(/AMOUNT_IN_TOO_HIGH/);
    // the dry form of the same answer (no deposit address, no deadlines) passes for a dry request of the same terms
    const dryRequest = buildQuoteRequest({ terms, ...pin, refundTo: quoteFx.request.refundTo, dry: true, now: NOW });
    const dry = structuredClone(quoteFx.response);
    dry.quoteRequest.dry = true;
    for (const k of ['depositAddress', 'deadline', 'timeWhenInactive']) delete dry.quote[k];
    expect(validateQuoteResponse(dryRequest, dry, { terms, ...pin, now: NOW })).toMatchObject({ depositAddress: null, amountInZat: 4_321_005n });
  });

  it('every address is a valid mainnet t1 address made from the label its note states', () => {
    const made = {
      quoteDeposit: addressOfLabel('synthetic fixture: route deposit address'),
      refund: addressOfLabel('synthetic fixture: route refund address'),
      statusDeposit: addressOfLabel('synthetic fixture: route status deposit address'),
    };
    expect(quoteFx.response.quote.depositAddress).toBe(made.quoteDeposit);
    expect(quoteFx.request.refundTo).toBe(made.refund);
    expect(statusFx.response.quoteResponse.quote.depositAddress).toBe(made.statusDeposit);
    expect(statusFx.response.quoteResponse.quoteRequest.refundTo).toBe(made.refund);
    for (const [name, a] of Object.entries(made)) {
      expect(a, name).toMatch(/^t1[1-9A-HJ-NP-Za-km-z]{33}$/);
      expect(isMainnetTransparentAddress(a), name).toBe(true);
    }
    expect(new Set(Object.values(made)).size).toBe(3);
    // each label is quoted in the note of the file that uses it
    expect(quoteFx.note).toContain('"synthetic fixture: route deposit address"');
    expect(quoteFx.note).toContain('"synthetic fixture: route refund address"');
    expect(statusFx.note).toContain('"synthetic fixture: route status deposit address"');
  });

  it('the numbers of the quote agree with each other, and the times are fixed and in order', () => {
    const q = quoteFx.response.quote;
    expect(q.amountInFormatted).toBe(formatZatoshi(BigInt(q.amountIn)));
    expect(BigInt(q.minAmountIn)).toBeLessThanOrEqual(BigInt(q.amountIn));
    expect(BigInt(q.amountOut)).toBeGreaterThanOrEqual(terms.amount);
    expect(BigInt(q.minAmountOut)).toBeGreaterThanOrEqual(terms.amount);
    expect(Number(q.amountOutFormatted)).toBe(Number(BigInt(q.amountOut) / 10n ** 16n) / 100);
    expect(quoteFx.response.timestamp).toBe(new Date(NOW).toISOString());
    expect(Date.parse(quoteFx.request.deadline)).toBe(NOW + 2 * 3600_000);
    expect(Date.parse(q.deadline)).toBe(Date.parse(quoteFx.request.deadline) + 3 * 24 * 3600_000);
    expect(q.timeWhenInactive).toBe(q.deadline);
    const s = statusFx.response.quoteResponse.quote;
    expect(s.amountInFormatted).toBe(formatZatoshi(BigInt(s.amountIn)));
    expect(statusFx.response.quoteResponse.quoteRequest.amount).toBe(s.amountIn); // EXACT_INPUT: the amount is the amount in
  });

  it('no value of either file has the form of a route signature, of a correlation id of the route, of a transaction hash or of a NEAR account that is not a constant of the request', () => {
    for (const fx of [quoteFx, statusFx]) {
      for (const [path, v] of leavesOf(fx)) {
        if (typeof v !== 'string') continue;
        expect(v, path).not.toMatch(/ed25519:/);
        expect(v, path).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
        expect(v, path).not.toMatch(/\b[0-9a-f]{64}\b/i);
        if (/signature$|correlationId$/.test(path)) expect(v, path).toMatch(/^synthetic-.*not-from-the-route$/);
      }
    }
  });

  it('the SYNTHETIC status record is read as an unfunded record, and is the record of no terms of the tests', () => {
    const parsed = parseStatusResponse(statusFx.response);
    expect(parsed.status).toBe('PENDING_DEPOSIT');
    expect(readRouteHashes(parsed.swapDetails.originChainTxHashes, 'origin')).toEqual({ hashes: [], positions: [], problems: [] });
    expect(readRouteHashes(parsed.swapDetails.destinationChainTxHashes, 'destination')).toEqual({ hashes: [], positions: [], problems: [] });
    expect(parsed.quoteResponse?.quoteRequest.swapType).toBe('EXACT_INPUT');
    expect(parsed.quoteResponse?.quoteRequest.recipient).toBe(getAddress(vector.vault));
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('review 6, regression: the honest SIMULATED payment, and every verdict code by ONE changed fact', () => {
  const A = TERMS.amount;
  it('the honest payment is PAID_ON_TIME_SHIELDED: six passing checks, no flag, no reason', async () => {
    const r = await verifyWorld(honestWorld());
    expect(line(r)).toBe('PAID_ON_TIME_SHIELDED [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass] {}');
    expect(r.verdict.flags).toEqual([]);
    expect(r.verdict.reason).toBeNull();
    expect(r.checks.map((c) => c.status)).toEqual(['pass', 'pass', 'pass', 'pass', 'pass', 'pass']);
  });

  // Other facts than test/review5/r5-regression.test.ts uses for the same codes.
  const ONE_FACT: Array<[string, string, (w: World) => void, string[]]> = [
    ['NOT_VERIFIABLE', 'the route reports FAILED', (w) => void ((w.route.body as any).status = 'FAILED'), []],
    ['REFUNDED', 'the route reports REFUNDED', (w) => void ((w.route.body as any).status = 'REFUNDED'), []],
    ['IN_PROGRESS', 'the route reports KNOWN_DEPOSIT_TX', (w) => void ((w.route.body as any).status = 'KNOWN_DEPOSIT_TX'), []],
    ['PARTIALLY_PAID', 'the destination transaction carries one unit less than the amount', (w) => void (w.chain.txs[DEST]!.transfers = [{ value: A - 1n }]), []],
    ['AWAITING_SETTLEMENT', 'the settlement record is empty', (w) => void (w.chain.settles = []), []],
    ['PAID_LATE', 'the transfer is in a block one hour after the expiry', (w) => void (w.chain.timeOf = () => EXPIRY + 3600), ['LATE']],
    ['PAID_FROM_TRANSPARENT', 'the Zcash transaction has three transparent inputs', (w) => setZcash(w, { ...honestFacts(), transparentInputs: 3 }), ['FUNDED_FROM_TRANSPARENT']],
    ['PAID_ON_TIME_SHIELDED_ONE_SOURCE', 'the first Zcash service answers HTTP 503', (w) => void (w.zecblock = { http: 503, body: {} }), ['SINGLE_ZCASH_SOURCE']],
    ['PAID_ON_TIME_SHIELDED', 'nothing is changed', () => {}, []],
  ];
  it.each(ONE_FACT)('%s: %s', async (code, _what, change, flags) => {
    const w = honestWorld();
    change(w);
    const r = await verifyWorld(w);
    expect(r.verdict.code, line(r)).toBe(code);
    expect(r.verdict.flags, line(r)).toEqual(flags);
    if (code === 'NOT_VERIFIABLE') expect(r.verdict.reason).toBe('the route reports FAILED');
  });
  it('the table names every verdict code of the library once; the two remaining flags are reached by one fact each', async () => {
    expect(ONE_FACT.map((x) => x[0]).sort()).toEqual([...VERDICT_CODES].sort());
    const over = honestWorld();
    over.chain.settles = [{ block: B_SETTLE, swept: A + 5n }];
    expect((await verifyWorld(over)).verdict).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: ['OVERPAID'] });
    const noHistory = honestWorld();
    noHistory.chain.serveHistory = false;
    expect((await verifyWorld(noHistory)).verdict).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: ['HISTORY_INCOMPLETE'] });
    expect([...ONE_FACT.flatMap((x) => x[3]), 'OVERPAID', 'HISTORY_INCOMPLETE'].sort()).toEqual([...FLAGS_WITH_TWO_NODES].sort());
  });
});

// ---------------------------------------------------------------------------------------------------------------
// OPT-IN, LIVE: R6_LIVE=1. ONE dry quote ("dry": true: the route creates no deposit address). The answer stays in
// memory; what is printed is key names and JSON kinds, never a value. Nothing is written to a file.
const kindOf = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'list' : typeof v);
const shapeOf = (v: unknown, at = '', out = new Map<string, string>()): Map<string, string> => {
  if (Array.isArray(v)) for (const x of v) shapeOf(x, `${at}[]`, out);
  else if (typeof v === 'object' && v !== null) {
    for (const [k, x] of Object.entries(v)) {
      const p = at === '' ? k : `${at}.${k}`;
      out.set(p, kindOf(x));
      shapeOf(x, p, out);
    }
  }
  return out;
};

describe.skipIf(process.env.R6_LIVE !== '1')('review 6, B1 (g), LIVE (R6_LIVE=1): one dry quote against the key set of the SYNTHETIC quote', () => {
  it('the keys of a live dry answer, at every level, are the keys of the synthetic quote less the three a dry answer does not carry', async () => {
    const now = Date.now();
    const liveTerms: Terms = { ...terms, expiry: BigInt(Math.floor(now / 1000) + 24 * 3600) };
    const request = buildQuoteRequest({ terms: liveTerms, ...pin, refundTo: addressOfLabel('synthetic fixture: route refund address'), dry: true, now });
    expect(request.dry).toBe(true);
    let requests = 0;
    let http = 0;
    const counting: typeof fetch = async (...a) => {
      requests++;
      const res = await globalThis.fetch(...a);
      http = res.status;
      return res;
    };
    const answer = await new RouteClient({ fetch: counting }).quote(request);
    expect(requests).toBe(1);
    const live = shapeOf(answer);
    const synthetic = shapeOf(quoteFx.response);
    const onlyInLive = [...live.keys()].filter((k) => !synthetic.has(k)).sort();
    const onlyInSynthetic = [...synthetic.keys()].filter((k) => !live.has(k)).sort();
    const otherKind = [...live.entries()].filter(([k, kind]) => synthetic.has(k) && synthetic.get(k) !== kind).map(([k, kind]) => `${k}: live ${kind}, synthetic ${synthetic.get(k)}`);
    let validation = 'accepted by validateQuoteResponse';
    try {
      const v = validateQuoteResponse(request, answer, { terms: liveTerms, ...pin, now: Date.now() });
      if (v.depositAddress !== null) validation = 'accepted, but WITH a deposit address';
    } catch (e) {
      validation = `refused: ${((e as { problems?: Array<{ code: string }> }).problems ?? []).map((p) => p.code).join(',') || (e as Error).name}`;
    }
    console.log(`R6 LIVE dry quote: HTTP ${http}; ${requests} request; live keys ${live.size}, synthetic keys ${synthetic.size}`);
    console.log(`R6 LIVE only in the live answer: ${JSON.stringify(onlyInLive)}`);
    console.log(`R6 LIVE only in the synthetic quote: ${JSON.stringify(onlyInSynthetic)}`);
    console.log(`R6 LIVE same key, other JSON kind: ${JSON.stringify(otherKind)}`);
    console.log(`R6 LIVE the live dry answer is ${validation}`);
    expect({ onlyInLive, onlyInSynthetic, otherKind }).toEqual({ onlyInLive: [], onlyInSynthetic: ['quote.deadline', 'quote.depositAddress', 'quote.timeWhenInactive'], otherKind: [] });
    expect(validation).toBe('accepted by validateQuoteResponse');
  }, 60_000);
});
