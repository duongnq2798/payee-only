// Review 6 (round 3b), item A3, second rule (SPEC draft 5, section 7, "Values of a remote answer in a text").
// The claim under test: no value chosen by the route, by a Zcash source or by a BNB Chain node reaches a text of the
// result (expected, actual, source, url, the reason of the verdict, the sentence that names the sources, a note of the
// settlement part, a problem message) longer than 80 characters or with a control or direction character.
//
// Method: a hostile value of every JSON kind is put at EVERY place of an answer, one place at a time, and every text
// of the result is searched. The answers are SIMULATED (../review4/sim.ts: the library's own RouteClient and its own
// Zcash sources over a fake fetch, a model of the factory as the BNB Chain reader). No network.
import { describe, expect, it } from 'vitest';
import type { BnbReader } from '../../src/bnb.js';
import { remoteText } from '../../src/errors.js';
import { assessRefundAddress, blockchairAddressSource, zecblockAddressSource } from '../../src/linkability.js';
import { RouteClient, RouteError, QuoteValidationError, buildQuoteRequest, parseStatusResponse, readRouteHashes, validateQuoteResponse } from '../../src/route.js';
import { verifyReceipt, type VerifyResult } from '../../src/verify.js';
import { blockchairSource, chainsafeLightwalletdSource, zecblockSource, type ZcashSource } from '../../src/zcash/sources.js';
import { lightwalletdSource } from '../../src/node/lightwalletd.js';
import { DEPOSIT, FACTORY, PIN, TERMS, TXID, VAULT_IMPL, honestWorld, jsonFetch, routeBody, simReader, sourcesOf, verifyWorld, type World } from '../review4/sim.js';
import { BOTH, CTRL, FORBIDDEN, FULL, LONG, MODE, PAID, dirty, part, hostileValues, longestRun, objectPathsOf, pathsOf, showPath, shownOf, textsOf, withAt, withKey } from './r6-kit.js';

const HONEST = 'PAID_ON_TIME_SHIELDED';
const report = (bad: string[]): string => `${bad.length} place(s):\n${bad.slice(0, 12).join('\n')}`;

describe('review 6, A3: the kit finds what it looks for (so a clean result below means something)', () => {
  it('a text with a direction character, and one with 81 characters of the long value, are both reported', () => {
    expect(dirty({ a: `x\u202Ey` })).toHaveLength(1);
    expect(dirty({ a: LONG.slice(5, 86) })).toHaveLength(1);
    expect(dirty({ a: LONG.slice(5, 85) })).toHaveLength(0);
    expect(dirty({ a: remoteText(BOTH), b: remoteText(LONG), c: remoteText(CTRL) })).toEqual([]);
    expect(longestRun(remoteText(LONG))).toBe(80);
  }, 180_000);
  it('the honest SIMULATED world is paid, and its texts are clean', async () => {
    const r = await verifyWorld(honestWorld());
    expect(r.verdict.code).toBe(HONEST);
    expect(r.verdict.flags).toEqual([]);
    expect(dirty(shownOf(r))).toEqual([]);
  }, 180_000);
});

describe(`review 6, A3: a hostile value at the places of the route record (SIMULATED, through RouteClient) [${MODE}]`, () => {
  const base = routeBody();
  const paths = pathsOf(base);
  // The fields a paid verdict rests on. A hostile value in one of them must never leave a paid verdict standing.
  const decisive = new Set([
    'status', 'swapDetails', 'swapDetails.originChainTxHashes', 'swapDetails.originChainTxHashes.0', 'swapDetails.originChainTxHashes.0.hash',
    'swapDetails.destinationChainTxHashes', 'swapDetails.destinationChainTxHashes.0', 'swapDetails.destinationChainTxHashes.0.hash',
    'quoteResponse', 'quoteResponse.quoteRequest', 'quoteResponse.quote', 'quoteResponse.quoteRequest.swapType', 'quoteResponse.quoteRequest.originAsset',
    'quoteResponse.quoteRequest.destinationAsset', 'quoteResponse.quoteRequest.amount', 'quoteResponse.quoteRequest.recipient', 'quoteResponse.quote.amountIn', 'quoteResponse.quote.depositAddress',
  ]);

  it(`every one of the ${paths.length} places, with every kind of hostile value: no text of the result carries it`, async () => {
    const bad: string[] = [];
    const paidOnHostile: string[] = [];
    /** The places whose long hostile value IS shown, cut to exactly 80 characters. */
    const shownCut: string[] = [];
    let runs = 0;
    for (const p of paths) {
      for (const [kind, v] of hostileValues()) {
        const w = honestWorld();
        w.route.body = withAt(base, p, v);
        const r = await verifyWorld(w);
        runs++;
        for (const d of dirty(shownOf(r))) bad.push(`route.${showPath(p)} = ${kind}: ${d}`);
        if (kind === 'a long text' && Math.max(...textsOf(shownOf(r)).map((t) => longestRun(t.text))) === 80) shownCut.push(showPath(p));
        // An empty list in place of the origin or destination ENTRY list reads as "nothing reported": not paid either.
        if (decisive.has(showPath(p)) && (PAID as readonly string[]).includes(r.verdict.code)) paidOnHostile.push(`route.${showPath(p)} = ${kind}: ${r.verdict.code}`);
      }
    }
    expect(runs).toBeGreaterThan(FULL ? 400 : 150);
    expect(bad, report(bad)).toEqual([]);
    expect(paidOnHostile, report(paidOnHostile)).toEqual([]);
    // The walk is not blind: these are the fields of the record whose value the route check shows (cut), and the state.
    expect(shownCut.sort()).toEqual([
      'quoteResponse.quote.amountIn', 'quoteResponse.quote.depositAddress', 'quoteResponse.quoteRequest.amount', 'quoteResponse.quoteRequest.destinationAsset',
      'quoteResponse.quoteRequest.originAsset', 'quoteResponse.quoteRequest.recipient', 'quoteResponse.quoteRequest.swapType', 'status',
    ]);
  }, 180_000);

  it('a hostile KEY added to every object of the record: nothing of it is shown, and the honest verdict stands', async () => {
    const bad: string[] = [];
    const changed: string[] = [];
    for (const p of objectPathsOf(base)) {
      for (const key of [BOTH, CTRL, LONG]) {
        const w = honestWorld();
        w.route.body = withKey(base, p, key, key);
        const r = await verifyWorld(w);
        for (const d of dirty(shownOf(r))) bad.push(`route.${showPath(p)} + hostile key: ${d}`);
        // A key the SPEC does not list is not compared (the three routing keys of section 6 are, in a quote).
        if (r.verdict.code !== HONEST) changed.push(`route.${showPath(p)}: ${r.verdict.code} ${r.verdict.reason}`);
      }
    }
    expect(bad, report(bad)).toEqual([]);
    expect(changed, report(changed)).toEqual([]);
  }, 180_000);

  it('the answer of the route as a whole: an error status with a hostile body, a body that is no record, a transport error', async () => {
    const bad: string[] = [];
    const answers: Array<[string, (w: World) => void]> = [];
    for (const [kind, v] of hostileValues()) {
      for (const http of [200, 400, 404, 429, 500, 503]) answers.push([`HTTP ${http} with ${kind} as body`, (w) => { w.route = { http, body: v }; }]);
      for (const http of [400, 500]) answers.push([`HTTP ${http} with message = ${kind}`, (w) => { w.route = { http, body: { message: v, error: v, statusCode: v } }; }]);
    }
    for (const [what, set] of answers) {
      const w = honestWorld();
      set(w);
      const r = await verifyWorld(w);
      expect(r.verdict.code, what).toBe('NOT_VERIFIABLE');
      for (const d of dirty(shownOf(r))) bad.push(`${what}: ${d}`);
    }
    // a body that is not JSON at all, and a transport that throws things that are no Error
    const raw = async (body: string, status: number, thrown?: unknown): Promise<VerifyResult> => {
      const w = honestWorld();
      const inner = sourcesOf(w);
      const f = (async (input: unknown) => {
        if (String(input).includes('/v0/status')) {
          if (thrown !== undefined) throw thrown;
          return new Response(body, { status });
        }
        throw new Error('SIMULATED: not asked');
      }) as unknown as typeof fetch;
      return verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...inner, route: new RouteClient({ fetch: f }) });
    };
    for (const body of [BOTH, `<html>${BOTH}</html>`, `{"message": ${JSON.stringify(BOTH)}`, JSON.stringify(BOTH)]) {
      for (const status of [200, 500]) for (const d of dirty(shownOf(await raw(body, status)))) bad.push(`raw body, HTTP ${status}: ${d}`);
    }
    const thrown: unknown[] = [new Error(BOTH), new TypeError(`fetch failed\n${BOTH}`), BOTH, { message: BOTH }, { message: { text: BOTH } }, [BOTH], Object.assign(new Error('x'), { message: BOTH, cause: new Error(BOTH) }), new RouteError('HTTP', BOTH, 500), new RouteError('NETWORK', BOTH)];
    for (const t of thrown) for (const d of dirty(shownOf(await raw('', 200, t)))) bad.push(`transport throws: ${d}`);
    expect(bad, report(bad)).toEqual([]);
  }, 180_000);

  it('a route source of another make (not RouteClient) that hands over or throws hostile things', async () => {
    const bad: string[] = [];
    const run = async (status: () => Promise<unknown>): Promise<VerifyResult> => {
      const w = honestWorld();
      return verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(w), route: { status } as any });
    };
    const hostileError = new RouteError('BAD_RESPONSE', BOTH);
    const withStatus = Object.assign(new RouteError('HTTP', BOTH, 404), {});
    for (const s of [
      async () => { throw hostileError; },
      async () => { throw new Error(BOTH); },
      async () => { throw BOTH; },
      async () => { throw { message: BOTH, httpStatus: 404 }; },
      async () => BOTH,
      async () => ({ status: BOTH }),
      async () => ({ status: 'SUCCESS', swapDetails: BOTH }),
      async () => ({ status: 'SUCCESS', swapDetails: [BOTH] }),
      async () => ({ ...routeBody(), quoteResponse: BOTH }),
      async () => ({ ...routeBody(), quoteResponse: { quote: [BOTH], quoteRequest: BOTH } }),
    ]) {
      const r = await run(s);
      expect(r.verdict.code).toBe('NOT_VERIFIABLE');
      for (const d of dirty(shownOf(r))) bad.push(d);
    }
    // a 404 of the route is "no record": the text of the error is not shown at all
    const r404 = await run(async () => { throw withStatus; });
    expect(r404.checks[1]!.actual).toBe('the route has no record of this deposit address (records may expire)');
    expect(bad, report(bad)).toEqual([]);
  }, 180_000);
});

describe(`review 6, A3: a hostile value at the places of the answers of the Zcash sources (SIMULATED) [${MODE}]`, () => {
  it('ZecBlock and Blockchair transaction answers, one place at a time, each as the only source and as one of two', async () => {
    const bad: string[] = [];
    const shielded: string[] = [];
    let runs = 0;
    for (const which of ['zecblock', 'blockchair'] as const) {
      const base = honestWorld()[which].body;
      for (const p of part(pathsOf(base), 5)) {
        for (const [kind, v] of hostileValues()) {
          const w = honestWorld();
          w[which].body = withAt(base, p, v);
          const r = await verifyWorld(w);
          runs++;
          for (const d of dirty(shownOf(r))) bad.push(`${which}.${showPath(p)} = ${kind}: ${d}`);
          // The same answer as the ONLY source: its own error text is then the reason of the verdict.
          const f = sourcesOf(w);
          const only = await verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...f, zcash: [f.zcash[which === 'zecblock' ? 0 : 1] as ZcashSource] });
          for (const d of dirty(shownOf(only))) bad.push(`${which} alone, ${showPath(p)} = ${kind}: ${d}`);
          if (only.verdict.code === 'PAID_ON_TIME_SHIELDED') shielded.push(`${which} alone, ${showPath(p)} = ${kind}`);
        }
      }
    }
    expect(runs).toBeGreaterThan(FULL ? 800 : 40);
    expect(bad, report(bad)).toEqual([]);
    // one source alone never gives the two-source verdict, whatever it says
    expect(shielded).toEqual([]);
  }, 180_000);

  it('the answer of a Zcash service as a whole: error statuses, bodies that are no JSON, transports that throw', async () => {
    const bad: string[] = [];
    const sourcesWith = (f: typeof fetch): ZcashSource[] => [zecblockSource(f), blockchairSource(f), chainsafeLightwalletdSource(f)];
    const cases: Array<() => Promise<Response>> = [];
    for (const status of [200, 201, 400, 404, 429, 430, 500]) {
      cases.push(async () => new Response(BOTH, { status }));
      cases.push(async () => new Response(JSON.stringify(BOTH), { status }));
      cases.push(async () => new Response(JSON.stringify({ error: BOTH, message: BOTH, context: { code: BOTH, error: BOTH } }), { status }));
      cases.push(async () => new Response(JSON.stringify({ data: null, context: { code: status, error: BOTH } }), { status }));
    }
    for (const t of [new Error(BOTH), new TypeError(`x\n${BOTH}`), BOTH, { message: BOTH }, null, undefined, 0, [BOTH]]) cases.push(async () => { throw t; });
    for (const c of cases) {
      const w = honestWorld();
      const r = await verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(w), zcash: sourcesWith((() => c()) as unknown as typeof fetch) });
      expect((PAID as readonly string[]).includes(r.verdict.code)).toBe(false);
      for (const d of dirty(shownOf(r))) bad.push(d);
    }
    expect(bad, report(bad)).toEqual([]);
  }, 180_000);

  it('the ChainSafe proxy: hostile response headers and trailers (content type, grpc-status, grpc-message)', async () => {
    const bad: string[] = [];
    const frame = (flag: number, payload: Uint8Array): Uint8Array => {
      const out = new Uint8Array(5 + payload.length);
      out[0] = flag;
      new DataView(out.buffer).setUint32(1, payload.length, false);
      out.set(payload, 5);
      return out;
    };
    const enc = new TextEncoder();
    // Header values are Latin-1 in fetch: the hostile header keeps to that range (C1 controls and DEL included).
    const headerEvil = `e\u0085\u009f\u007f${'H'.repeat(300)}`;
    const answers: Array<[string, () => Response]> = [
      ['content type', () => new Response(new Uint8Array(0), { status: 200, headers: { 'content-type': headerEvil } })],
      ['grpc-status header', () => new Response(new Uint8Array(0), { status: 200, headers: { 'content-type': 'application/grpc-web+proto', 'grpc-status': headerEvil, 'grpc-message': headerEvil } })],
      ['grpc-status 13 with a hostile grpc-message header', () => new Response(new Uint8Array(0), { status: 200, headers: { 'content-type': 'application/grpc-web+proto', 'grpc-status': '13', 'grpc-message': headerEvil } })],
      ['trailer with a status of 400 digits', () => new Response(frame(0x80, enc.encode(`grpc-status: ${'7'.repeat(400)}\r\ngrpc-message: ${BOTH}\r\n`)), { status: 200, headers: { 'content-type': 'application/grpc-web+proto' } })],
      ['trailer with a hostile message', () => new Response(frame(0x80, enc.encode(`grpc-status: 2\r\ngrpc-message: ${BOTH}\r\n`)), { status: 200, headers: { 'content-type': 'application/grpc-web+proto' } })],
      ['a trailer that is only the hostile text', () => new Response(frame(0x80, enc.encode(BOTH)), { status: 200, headers: { 'content-type': 'application/grpc-web+proto' } })],
      ['a body that is the hostile text', () => new Response(enc.encode(BOTH), { status: 200, headers: { 'content-type': 'application/grpc-web+proto' } })],
    ];
    for (const [what, make] of answers) {
      const src = chainsafeLightwalletdSource((async () => make()) as unknown as typeof fetch);
      const direct = await src.getTx(TXID).then((x) => `answered ${String(x)}`, (e: unknown) => (e as Error).message);
      for (const d of dirty({ direct })) bad.push(`${what}: ${d}`);
      expect(longestRun(direct, headerEvil), what).toBeLessThanOrEqual(80);
      expect(longestRun(direct, '7'.repeat(400)), what).toBeLessThanOrEqual(80);
      const w = honestWorld();
      const r = await verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(w), zcash: [src] });
      for (const d of dirty(shownOf(r))) bad.push(`${what}, through verifyReceipt: ${d}`);
    }
    expect(bad, report(bad)).toEqual([]);
  }, 180_000);

  it('the Node lightwalletd source and a source of another make: hostile errors and hostile answers', async () => {
    const bad: string[] = [];
    const grpcError = (message: unknown, code = 13): unknown => Object.assign(new Error('x'), { message, code, details: BOTH, metadata: { m: BOTH } });
    const srcs: ZcashSource[] = [];
    for (const m of [BOTH, `13 INTERNAL: ${BOTH}`, { nested: BOTH }, undefined, null]) {
      srcs.push(lightwalletdSource({ client: { GetTransaction: (_r: unknown, _o: unknown, cb: (e: any, r: any) => void) => cb(grpcError(m), undefined), GetBlock: (_r: unknown, _o: unknown, cb: (e: any, r: any) => void) => cb(grpcError(m), undefined), close: () => undefined } as any }));
    }
    srcs.push(lightwalletdSource({ client: { GetTransaction: (_r: unknown, _o: unknown, cb: (e: any, r: any) => void) => cb(null, { data: BOTH, height: BOTH }), GetBlock: (_r: unknown, _o: unknown, cb: (e: any, r: any) => void) => cb(null, { time: BOTH }), close: () => undefined } as any }));
    const foreign = (getTx: () => Promise<unknown>): ZcashSource => ({ name: 'another-make', getTx: getTx as ZcashSource['getTx'] });
    for (const [, v] of hostileValues(true)) {
      srcs.push(foreign(async () => v));
      srcs.push(foreign(async () => { throw v; }));
      for (const field of ['txid', 'version', 'height', 'blockTime', 'transparentInputs', 'outputs', 'idCheckedFromBytes'] as const) {
        srcs.push(foreign(async () => ({ txid: TXID, version: 5, height: 3_702_800, blockTime: 1_799_995_800, transparentInputs: 0, outputs: [{ address: DEPOSIT, valueZat: 1_650_000n }], [field]: v })));
      }
      srcs.push(foreign(async () => ({ txid: TXID, version: 5, height: 3_702_800, blockTime: 1_799_995_800, transparentInputs: 0, outputs: [{ address: v, valueZat: 1_650_000n }] })));
      srcs.push(foreign(async () => ({ txid: TXID, version: 5, height: 3_702_800, blockTime: 1_799_995_800, transparentInputs: 0, outputs: [{ address: DEPOSIT, valueZat: v }] })));
      srcs.push(foreign(async () => ({ txid: TXID, version: 5, height: 3_702_800, blockTime: 1_799_995_800, transparentInputs: 0, outputs: [v] })));
    }
    for (const src of srcs) {
      const w = honestWorld();
      // alone, and behind the honest ZecBlock source
      for (const zcash of [[src], [sourcesOf(w).zcash[0] as ZcashSource, src]]) {
        const r = await verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(w), zcash });
        for (const d of dirty(shownOf(r))) bad.push(d);
      }
    }
    expect(bad, report(bad)).toEqual([]);
  }, 180_000);
});

describe(`review 6, A3: a BNB Chain node that answers or fails with hostile things (SIMULATED reader) [${MODE}]`, () => {
  const methods = ['getChainId', 'getTransactionReceipt', 'getTransaction', 'getBlock', 'readContract', 'getBlockReceipts', 'getLogs', 'getCode'] as const;
  const wrap = (inner: BnbReader, method: string, act: (real: (...a: any[]) => Promise<unknown>, args: any[]) => Promise<unknown>): BnbReader =>
    new Proxy(inner as any, {
      get(target, prop) {
        if (prop !== method) return target[prop];
        const real = typeof target[prop] === 'function' ? target[prop].bind(target) : async () => undefined;
        return (...args: any[]) => act(real, args);
      },
      has(target, prop) {
        return prop === method || prop in target;
      },
    }) as BnbReader;
  const verifyWith = (bnb: BnbReader, w: World): Promise<VerifyResult> => verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(w), bnb });

  it('every method of the reader throws a hostile error, or answers with a hostile value of every kind', async () => {
    const bad: string[] = [];
    const paid: string[] = [];
    // viem errors carry many lines; a node chooses most of them
    const viemLike = Object.assign(new Error(`${BOTH}\n\nURL: https://rpc.example\nRequest body: ${BOTH}\n\nDetails: ${BOTH}\nVersion: viem@2`), { shortMessage: BOTH, details: BOTH, name: 'HttpRequestError', metaMessages: [BOTH] });
    const thrown: unknown[] = [new Error(BOTH), viemLike, BOTH, { message: BOTH }, { code: -32000, message: BOTH, data: BOTH }, null];
    for (const m of methods) {
      for (const t of thrown) {
        const w = honestWorld();
        const r = await verifyWith(wrap(simReader(w.chain), m, async () => { throw t; }), w);
        for (const d of dirty(shownOf(r))) bad.push(`${m} throws: ${d}`);
      }
      for (const [kind, v] of hostileValues(true)) {
        const w = honestWorld();
        const r = await verifyWith(wrap(simReader(w.chain), m, async () => v), w);
        for (const d of dirty(shownOf(r))) bad.push(`${m} answers ${kind}: ${d}`);
        // getCode is not read by verifyReceipt; getTransaction is not read for a token; getLogs is the fallback only
        if (!['getCode', 'getTransaction', 'getLogs'].includes(m) && (PAID as readonly string[]).includes(r.verdict.code) && !(m === 'getBlockReceipts')) paid.push(`${m} answers ${kind}: ${r.verdict.code}`);
      }
    }
    expect(bad, report(bad)).toEqual([]);
    expect(paid, report(paid)).toEqual([]);
  }, 180_000);

  it('a hostile value at every place of a receipt, a block, the record and the status of the contract', async () => {
    const bad: string[] = [];
    for (const m of ['getTransactionReceipt', 'getBlock', 'readContract', 'getBlockReceipts'] as const) {
      // learn the shape of the honest answer, then replace one place at a time
      const w0 = honestWorld();
      const seenAnswers: unknown[] = [];
      await verifyWith(wrap(simReader(w0.chain), m, async (real, args) => { const a = await real(...args); seenAnswers.push(a); return a; }), w0);
      expect(seenAnswers.length, m).toBeGreaterThan(0);
      for (let n = 0; n < seenAnswers.length; n++) {
        const shape = seenAnswers[n];
        const walk = (v: unknown, at: Array<string | number> = [], out: Array<Array<string | number>> = []): Array<Array<string | number>> => {
          if (at.length > 0) out.push(at);
          if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...at, i], out));
          else if (typeof v === 'object' && v !== null) for (const [k, x] of Object.entries(v)) walk(x, [...at, k], out);
          return out;
        };
        const copy = (v: unknown): unknown => (Array.isArray(v) ? v.map(copy) : typeof v === 'object' && v !== null ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copy(x)])) : v);
        for (const p of part(walk(shape), 4)) {
          for (const [kind, v] of hostileValues(true)) {
            const w = honestWorld();
            let call = 0;
            const r = await verifyWith(
              wrap(simReader(w.chain), m, async (real, args) => {
                const a = await real(...args);
                if (call++ !== n) return a;
                const c = copy(a) as any;
                let o = c;
                for (let i = 0; i < p.length - 1; i++) o = o[p[i] as string];
                o[p[p.length - 1] as string] = v;
                return c;
              }),
              w,
            );
            for (const d of dirty(shownOf(r))) bad.push(`${m} #${n} .${p.join('.')} = ${kind}: ${d}`);
          }
        }
      }
    }
    expect(bad, report(bad)).toEqual([]);
  }, 180_000);
});

describe(`review 6, A3: the texts of the other public functions (SIMULATED answers) [${MODE}]`, () => {
  it('validateQuoteResponse: a hostile value at every place of the SYNTHETIC quote; expected, actual and the message of the error are clean', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const { SYN_NOW, SYN_TERMS, SYN_AMOUNT_IN } = await import('../helpers.js');
    const fixture = JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/route-quote-synthetic.json', import.meta.url)), 'utf8'));
    const response = fixture.response;
    const request = buildQuoteRequest({ terms: SYN_TERMS, ...PIN, refundTo: fixture.request.refundTo, dry: false, now: SYN_NOW });
    expect(request).toEqual(fixture.request);
    const ctx = { terms: SYN_TERMS, ...PIN, now: SYN_NOW, indicativeAmountIn: SYN_AMOUNT_IN };
    expect(validateQuoteResponse(request, response, ctx).depositAddress).toBe(fixture.response.quote.depositAddress);
    const bad: string[] = [];
    const accepted: string[] = [];
    // The fields the validation compares. A hostile value in one of them must refuse the quote.
    const compared = ['quote.amountIn', 'quote.amountInFormatted', 'quote.amountOut', 'quote.minAmountOut', 'quote.depositAddress', 'quote.deadline', 'quote', 'quoteRequest',
      ...['dry', 'swapType', 'slippageTolerance', 'originAsset', 'depositType', 'destinationAsset', 'amount', 'refundTo', 'refundType', 'recipient', 'recipientType', 'deadline', 'depositMode'].map((k) => `quoteRequest.${k}`)];
    for (const p of pathsOf(response)) {
      for (const [kind, v] of hostileValues()) {
        let outcome: unknown;
        try {
          outcome = validateQuoteResponse(request, withAt(response, p, v), ctx);
          // Not hostile after all: `false` is the honest value of quoteRequest.dry, and a text of digits is an amount
          // out that covers the terms (the SPEC bounds amountOut from below only).
          const honestValue = showPath(p) === 'quoteRequest.dry' && v === false;
          const coversTerms = ['quote.amountOut', 'quote.minAmountOut'].includes(showPath(p)) && kind === 'a long text of digits';
          if (compared.includes(showPath(p)) && !honestValue && !coversTerms) accepted.push(`${showPath(p)} = ${kind}`);
        } catch (e) {
          outcome = e;
          expect(e, `${showPath(p)} = ${kind}`).toBeInstanceOf(QuoteValidationError);
        }
        for (const d of dirty(outcome)) bad.push(`${showPath(p)} = ${kind}: ${d}`);
      }
    }
    // the request the caller holds is compared as well, and its values land in `expected`
    for (const k of Object.keys(request)) {
      for (const [kind, v] of hostileValues()) {
        try {
          validateQuoteResponse({ ...request, [k]: v } as any, response, ctx);
          if (!(k === 'dry' && v === false)) accepted.push(`request.${k} = ${kind}`);
        } catch (e) {
          for (const d of dirty(e)) bad.push(`request.${k} = ${kind}: ${d}`);
        }
      }
    }
    expect(accepted, report(accepted)).toEqual([]);
    expect(bad, report(bad)).toEqual([]);
  }, 180_000);

  it('RouteClient: quote(), tokens(), status() and submitDeposit() on hostile answers: the message of the error is clean', async () => {
    const bad: string[] = [];
    const bodies: Array<[number, string]> = [];
    for (const [, v] of hostileValues()) for (const http of [200, 400, 500]) bodies.push([http, JSON.stringify(v)], [http, JSON.stringify({ message: v })], [http, JSON.stringify({ status: v, swapDetails: v })]);
    bodies.push([200, BOTH], [500, BOTH], [200, ''], [500, '']);
    for (const [http, body] of bodies) {
      const c = new RouteClient({ fetch: (async () => new Response(body, { status: http })) as unknown as typeof fetch });
      for (const call of [() => c.quote({} as any), () => c.tokens(), () => c.status(DEPOSIT), () => c.submitDeposit({ txHash: TXID, depositAddress: DEPOSIT })]) {
        const got = await call().then(() => null, (e: unknown) => e);
        if (got !== null) for (const d of dirty({ message: (got as Error).message })) bad.push(`HTTP ${http}: ${d}`);
      }
    }
    expect(bad, report(bad)).toEqual([]);
  }, 180_000);

  it('parseStatusResponse and readRouteHashes on every hostile value: the texts they write are clean', () => {
    const bad: string[] = [];
    for (const [kind, v] of hostileValues(true)) {
      for (const record of [v, { status: v }, { status: 'SUCCESS', swapDetails: v }, { status: 'PROCESSING', swapDetails: { originChainTxHashes: v, destinationChainTxHashes: v } }]) {
        try {
          const parsed = parseStatusResponse(record);
          for (const list of ['origin', 'destination'] as const) {
            const read = readRouteHashes(list === 'origin' ? parsed.swapDetails.originChainTxHashes : parsed.swapDetails.destinationChainTxHashes, list);
            for (const d of dirty({ problems: read.problems, hashes: read.hashes })) bad.push(`${kind}: ${d}`);
          }
        } catch (e) {
          expect(e).toBeInstanceOf(RouteError);
          for (const d of dirty({ message: (e as Error).message })) bad.push(`${kind}: ${d}`);
        }
      }
      for (const list of ['origin', 'destination'] as const) {
        for (const entries of [v, [v], [{ hash: v }], [{ hash: v, explorerUrl: BOTH }], [{ [BOTH]: v }]]) {
          const read = readRouteHashes(entries, list);
          for (const d of dirty({ problems: read.problems, hashes: read.hashes })) bad.push(`${list} list, ${kind}: ${d}`);
          // only 64 hexadecimal digits are ever handed out
          for (const h of read.hashes) expect(h).toMatch(/^(0x)?[0-9a-fA-F]{64}$/);
        }
      }
    }
    expect(bad, report(bad)).toEqual([]);
  }, 180_000);

  it('the linkability check: a hostile value at every place of the recorded answers; every detail text is clean', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const read = (p: string): any => JSON.parse(readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8'));
    const unused = read('../fixtures/spike05-cipherscan-address-unused.json');
    const used = read('../fixtures/spike05-cipherscan-address-used.json');
    const bc = read('../review/fixtures/blockchair-address-real.json');
    const bad: string[] = [];
    const noHistory: string[] = [];
    const addrOf = (url: string): string => url.split('/').pop() as string;
    const cases: Array<[string, any, string, (f: typeof fetch) => { lookup(a: string): Promise<unknown> }]> = [
      ['zecblock unused', unused.body, addrOf(unused.url), (f) => zecblockAddressSource(f, { minIndexedHeight: 1 })],
      ['zecblock used', used.body, addrOf(used.url), (f) => zecblockAddressSource(f, { minIndexedHeight: 1 })],
      ['blockchair', bc.response, Object.keys(bc.response.data)[0] as string, (f) => blockchairAddressSource(f, { minIndexedHeight: 1 })],
    ];
    for (const [name, body, address, make] of cases) {
      for (const p of part(pathsOf(body), 3)) {
        for (const [kind, v] of hostileValues()) {
          const answer: any = await make(jsonFetch(withAt(body, p, v))).lookup(address);
          for (const d of dirty(answer)) bad.push(`${name}.${showPath(p)} = ${kind}: ${d}`);
          // a used address never turns into "no history" by one hostile value
          if (name !== 'zecblock unused' && answer.outcome === 'NO_HISTORY_SEEN') noHistory.push(`${name}.${showPath(p)} = ${kind}`);
        }
      }
      for (const p of objectPathsOf(body)) {
        for (const key of [BOTH, LONG, CTRL]) {
          const answer: any = await make(jsonFetch(withKey(body, p, key, key))).lookup(address);
          for (const d of dirty(answer)) bad.push(`${name}.${showPath(p)} + hostile key: ${d}`);
        }
      }
    }
    // transports and sources of another make
    for (const t of [new Error(BOTH), BOTH, { message: BOTH }, null]) {
      const a = await assessRefundAddress(cases[0]![2], (async () => { throw t; }) as unknown as typeof fetch);
      for (const d of dirty(a)) bad.push(`transport throws: ${d}`);
      const b = await assessRefundAddress(cases[0]![2], { sources: [{ name: 'another-make', lookup: async () => { throw t; } }] });
      for (const d of dirty(b)) bad.push(`a source of another make throws: ${d}`);
    }
    expect(noHistory, report(noHistory)).toEqual([]);
    expect(bad, report(bad)).toEqual([]);
  }, 180_000);
});

describe('review 6, A3: remoteText itself, with values the engineer\'s tests do not use', () => {
  it('never more than 80 characters of the value, whatever the value; never a character of the SPEC list; never throws', () => {
    const odd: unknown[] = [
      LONG, CTRL, BOTH, '\ud83d'.repeat(200), `${'a'.repeat(79)}\ud83d\ude00${'b'.repeat(50)}`, `${'a'.repeat(79)}\ud83d`, `${'a'.repeat(80)}\ude00`,
      new Error(BOTH), Symbol(BOTH), () => BOTH, new Map([[BOTH, BOTH]]), new Set([BOTH]), new Date(NaN), /x/, Object.create(null), new (class Evil { toJSON(): string { return BOTH; } })(),
      { toString: () => BOTH }, { toJSON: () => { throw new Error(BOTH); } }, [BOTH, [BOTH]], -0, 1n << 4000n, new Uint8Array(500), new String(BOTH), new Proxy({}, { ownKeys: () => { throw new Error(BOTH); } }),
    ];
    for (const v of odd) {
      const t = remoteText(v);
      expect(typeof t).toBe('string');
      expect(FORBIDDEN.test(t), JSON.stringify(t).slice(0, 120)).toBe(false);
      expect(longestRun(t)).toBeLessThanOrEqual(80);
      // the part in front of the ellipsis is never longer than 80 characters of the value (an escape counts as one)
      const shown = t.replace(/… \(\d+ characters\)$/, '').replace(/\\u(?:[0-9A-F]{4}|\{[0-9A-F]+\})/g, '?'); // Draft 6: above U+FFFF with braces
      expect(shown.length, JSON.stringify(t).slice(0, 120)).toBeLessThanOrEqual(80);
    }
  }, 180_000);
  it('is the identity on what the library validates and prints: hashes, addresses, amounts, states', () => {
    for (const v of [TXID, `0x${'d7'.repeat(32)}`, DEPOSIT, FACTORY, VAULT_IMPL, '25000000000000000000', 'PENDING_DEPOSIT', 'nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near']) expect(remoteText(v)).toBe(v);
  }, 180_000);
  it('applied twice it changes nothing more for a value without a backslash (a page that passes a library text through it again)', () => {
    for (const v of ['status SUCCESS', TXID, 'evil <b>', 'x'.repeat(80)]) expect(remoteText(remoteText(v))).toBe(remoteText(v));
  }, 180_000);
});

// One list for the report: every text of the engineer's inventory that carries a remote value was reached above.
describe('review 6, SPEC draft 6: the number of remote items in one text and the number of reads they cause are bounded', () => {
  it('300 destination hashes: none is read from the node, no text grows with their number, NOT_VERIFIABLE', async () => {
    const w = honestWorld();
    const many = Array.from({ length: 300 }, (_x, i) => ({ hash: `0x${(i + 1).toString(16).padStart(64, '0')}` }));
    w.route.body = routeBody({ dest: many });
    const r = await verifyWorld(w);
    const bnb = r.checks.find((c) => c.id === 'bnb-transfer')!;
    expect(w.chain.calls.filter((c) => c.startsWith('receipt ')).length).toBe(0);
    expect(bnb.status).toBe('unavailable');
    expect(bnb.url).toBeNull();
    expect(bnb.actual).toBe('the route record lists 300 different destination transactions; more than 16 are not read, and nothing is stated from a part of them');
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect((r.verdict.reason as string).length).toBeLessThan(300);
    expect(dirty(shownOf(r))).toEqual([]);
    expect(textsOf(shownOf(r)).length).toBeGreaterThan(0);
  }, 180_000);
});

// SPEC draft 6: the rule is by Unicode property, the one of a reference (section 4). Draft 5 listed ranges.
describe('review 6, SPEC draft 6: every character a reader cannot see or that changes the reading order is written out', () => {
  it('U+061C, U+2060 to U+2064, U+206A to U+206F, U+00AD, U+180E, the tag characters and the Hangul fillers, which draft 5 left as they are', () => {
    const outside = [0x61c, 0x2060, 0x2061, 0x2064, 0x206a, 0x206f, 0xad, 0x180e, 0x34f, 0x115f, 0x1160, 0x3164, 0xfff9, 0xfffb, 0xe0001, 0xe0041, 0xe007f];
    const out = (cp: number): string => (cp > 0xffff ? `\\u{${cp.toString(16).toUpperCase()}}` : `\\u${cp.toString(16).toUpperCase().padStart(4, '0')}`);
    for (const cp of outside) expect(remoteText(`a${String.fromCodePoint(cp)}b`), `U+${cp.toString(16)}`).toBe(`a${out(cp)}b`);
    // every character of the ranges the SPEC lists is written out, each one, and U+007F as well
    const listed = [...Array.from({ length: 0x20 }, (_x, i) => i), 0x7f, ...Array.from({ length: 0x20 }, (_x, i) => 0x80 + i), 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069, 0xfeff, 0x2028, 0x2029];
    for (const cp of listed) expect(remoteText(`a${String.fromCharCode(cp)}b`), `U+${cp.toString(16)}`).toBe(`a\\u${cp.toString(16).toUpperCase().padStart(4, '0')}b`);
    // a cut never leaves half of a character pair behind
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(remoteText(`${'a'.repeat(79)}\u{1F600}${'b'.repeat(50)}`))).toBe(false);
  });
});
