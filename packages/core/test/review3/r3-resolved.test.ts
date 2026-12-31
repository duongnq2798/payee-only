// Review 3, resolved: one group of tests per finding (R3-F1 ... R3-F14) and per decision of SPEC draft 3 (O-1).
// Written by the engineer who fixed the findings, next to the reviewer's own r3-findings.test.ts.
// Everything here is SIMULATED (fake sources, synthetic frames, a fake chain), a SYNTHETIC route fixture or a recorded public
// fixture. No network.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getAddress, type Address, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { chainIdProblem, readDestinationTx, readSettlementHistory, readSettlementRecord, type BnbReader } from '../../src/bnb.js';
import { FACTORY_DEPLOY_SALT, FACTORY_DEPLOY_SALT_TEXT, MIN_ROUTE_ZATOSHI, QUOTE_SLIPPAGE_BPS } from '../../src/constants.js';
import * as entry from '../../src/index.js';
import { invoiceAddress, invoiceId } from '../../src/invoice.js';
import { blockchairAddressSource, zecblockAddressSource } from '../../src/linkability.js';
import { zcashPart } from '../two-nodes.js';
import {
  QuoteValidationError, RouteError, buildQuoteRequest, checkQuoteAgainstAddress, parseIsoTime, validateQuoteResponse, type QuoteContext, type QuoteProblem, type QuoteRequest,
} from '../../src/route.js';
import { TermsError, decodePayLink, decodeReceiptLink, encodePayLink, encodeReceiptLink, hiddenCharacterIn, validateTerms, type Terms } from '../../src/terms.js';
import { SourceError, blockchairSource, chainsafeLightwalletdSource, sameTxFacts, txInfoProblem, zecblockSource } from '../../src/zcash/sources.js';
import { parseTx } from '../../src/zcash/tx.js';
import { fakeChain, newCalls, type FakeChainOptions } from '../fake-chain.js';
import { DEPOSIT, FACTORY, PAYEE, PIN, PREDICTED, REFUND, REPO_ROOT, SYN_AMOUNT_IN, SYN_INVOICE, SYN_NOW, SYN_TERMS, TXID, VAULT_IMPL, sampleTerms } from '../helpers.js';
import { DEST, EXPIRY, ID, OTHER, QUOTED, RH, VAULT, line, routeRec, run, sources, st, terms, zinfo, zsrc, type Over } from '../review/harness.js';

const read = (p: string): any => JSON.parse(readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8'));
const jsonFetch = (body: unknown, status = 200): typeof fetch => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
/** A SIMULATED chain for the invoice of the harness; `over` changes it. */
const chain = (over: Partial<FakeChainOptions> = {}): BnbReader =>
  fakeChain({ factory: FACTORY, invoiceId: ID, vault: VAULT, token: terms.token, payee: PAYEE, amountDue: terms.amount, expiry: terms.expiry, refHash: RH, defaultTime: EXPIRY - 3600, settlements: [{}], ...over });
const withChain = (over: Partial<FakeChainOptions>, o: Over = {}) => ({ ...sources(o), bnb: chain(over) });
const codeOf = (f: () => unknown): string => {
  try {
    f();
    return 'no error';
  } catch (e) {
    return e instanceof TermsError ? e.code : `other: ${String(e)}`;
  }
};

// ---- gRPC-web helpers for the SIMULATED lightwalletd proxy ----
const varint = (n: number): number[] => {
  const out: number[] = [];
  let x = n;
  do {
    const b = x % 128;
    x = (x - b) / 128;
    out.push(x > 0 ? b + 128 : b);
  } while (x > 0);
  return out;
};
const frame = (flag: number, payload: Uint8Array): Uint8Array => {
  const f = new Uint8Array(5 + payload.length);
  f[0] = flag;
  new DataView(f.buffer).setUint32(1, payload.length, false);
  f.set(payload, 5);
  return f;
};
const cat = (...p: Uint8Array[]): Uint8Array => Uint8Array.from(p.flatMap((x) => [...x]));
const okTrailer = frame(0x80, new TextEncoder().encode('grpc-status: 0\r\n'));
const hexBytes = (h: string): Uint8Array => Uint8Array.from(h.match(/../g) ?? [], (b) => parseInt(b, 16));
/** RawTransaction { data = 1, height = 2 } */
const rawTxMessage = (rawHex: string, height: number): Uint8Array => {
  const raw = hexBytes(rawHex);
  return Uint8Array.from([0x0a, ...varint(raw.length), ...raw, 0x10, ...varint(height)]);
};
/** CompactBlock { protoVersion = 1, height = 2, hash = 3, time = 5 } */
const blockMessage = (height: number, time: number | null): Uint8Array =>
  Uint8Array.from([0x08, 1, 0x10, ...varint(height), 0x1a, 4, 1, 2, 3, 4, ...(time === null ? [] : [0x28, ...varint(time)])]);
interface Call { method: string; body: Uint8Array }
const GRPC = { 'content-type': 'application/grpc-web+proto' };
const proxy = (answers: { tx: Uint8Array; block?: Uint8Array | 'http-500' | 'not-found' | 'throw'; blockHeaders?: Record<string, string> }, calls: Call[] = []): typeof fetch =>
  (async (url: string, req: RequestInit) => {
    const method = String(url).split('/').pop() as string;
    calls.push({ method, body: req.body as Uint8Array });
    if (method === 'GetTransaction') return new Response(cat(frame(0, answers.tx), okTrailer) as never, { status: 200, headers: GRPC });
    if (answers.block === 'throw') throw new Error('network down');
    if (answers.block === 'http-500') return new Response('oops', { status: 500, headers: GRPC });
    if (answers.block === 'not-found' || answers.block === undefined) return new Response(frame(0x80, new TextEncoder().encode('grpc-status: 5\r\n')) as never, { status: 200, headers: GRPC });
    return new Response(cat(frame(0, answers.block), okTrailer) as never, { status: 200, headers: answers.blockHeaders ?? GRPC });
  }) as unknown as typeof fetch;

interface TxFixture { label: string; txid: string; height: number; version: number; rawHex: string }
const txFixtures = read('../fixtures/zcash-tx.json') as TxFixture[];
const v5 = txFixtures.find((t) => t.label === 'v5 shielded to transparent') as TxFixture;

/** Why the bytes are not one whole transaction, or null when they are. */
const tailProblem = (rawHex: string): string | null => {
  try {
    parseTx(rawHex);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
};

describe('R3-F1 (a): the ChainSafe source reads the block time with GetBlock (SIMULATED proxy)', () => {
  const T = 1_797_692_710;
  it('asks GetBlock for the reported height and takes the time field of CompactBlock', async () => {
    const calls: Call[] = [];
    const info = await chainsafeLightwalletdSource(proxy({ tx: rawTxMessage(v5.rawHex, v5.height), block: blockMessage(v5.height, T) }, calls)).getTx(v5.txid);
    expect(info?.height).toBe(v5.height);
    expect(info?.blockTime).toBe(T);
    expect(calls.map((c) => c.method)).toEqual(['GetTransaction', 'GetBlock']);
    // the request is one uncompressed frame holding BlockID { height = 1 }
    const want = Uint8Array.from([0x08, ...varint(v5.height)]);
    expect([...calls[1]!.body]).toEqual([...frame(0, want)]);
  });
  it.each([
    ['the proxy does not know the block', 'not-found' as const],
    ['HTTP 500', 'http-500' as const],
    ['the request fails', 'throw' as const],
    ['a block of another height', blockMessage(v5.height + 1, T)],
    ['a block without a time', blockMessage(v5.height, null)],
    ['a block with time 0', blockMessage(v5.height, 0)],
  ])('%s: the transaction is still read, blockTime stays null', async (_l, block) => {
    const info = await chainsafeLightwalletdSource(proxy({ tx: rawTxMessage(v5.rawHex, v5.height), block })).getTx(v5.txid);
    expect(info?.height).toBe(v5.height);
    expect(info?.blockTime).toBeNull();
  });
  it('a GetBlock answer under another content type is not used', async () => {
    const info = await chainsafeLightwalletdSource(proxy({ tx: rawTxMessage(v5.rawHex, v5.height), block: blockMessage(v5.height, T), blockHeaders: { 'content-type': 'text/html' } })).getTx(v5.txid);
    expect(info?.blockTime).toBeNull();
  });
  it('a transaction that is not mined is not asked for a block', async () => {
    const calls: Call[] = [];
    const info = await chainsafeLightwalletdSource(proxy({ tx: rawTxMessage(v5.rawHex, 0), block: blockMessage(1, T) }, calls)).getTx(v5.txid);
    expect(info?.height).toBeNull();
    expect(calls.map((c) => c.method)).toEqual(['GetTransaction']);
  });
});

describe('R3-F1 (b, c) and R3-F13: the two-hour rule uses the latest block time and is never skipped', () => {
  const bnbTime = EXPIRY - 3600; // the SIMULATED BNB Chain transfer
  it('no source in use gives a block time: bnb-transfer is unavailable with the reason of the SPEC, verdict NOT_VERIFIABLE', async () => {
    const r = await run(sources({ a: zinfo({ blockTime: null }), b: zinfo({ blockTime: null }) }));
    expect(st(r, 'bnb-transfer'), line(r)).toBe('unavailable');
    expect(r.checks[4]!.actual).toContain('no Zcash source gave a block time');
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(r.verdict.reason).toContain('no Zcash source gave a block time');
  });
  it('one of two agreeing sources gives a block time: that time is used', async () => {
    const ok = await run(sources({ a: zinfo({ blockTime: null }), b: zinfo({ blockTime: bnbTime + 7200 }) }));
    expect(ok.verdict.code, line(ok)).toBe('PAID_ON_TIME_SHIELDED');
    const late = await run(sources({ a: zinfo({ blockTime: null }), b: zinfo({ blockTime: bnbTime + 7201 }) }));
    expect(late.verdict.code, line(late)).toBe('NOT_VERIFIABLE');
    expect(st(late, 'bnb-transfer')).toBe('fail');
  });
  it('two sources give different block times: the LATEST decides, whichever source reports it', async () => {
    for (const [a, b] of [[bnbTime - 400, bnbTime + 7201], [bnbTime + 7201, bnbTime - 400]] as const) {
      const r = await run(sources({ a: zinfo({ blockTime: a }), b: zinfo({ blockTime: b }) }));
      expect(st(r, 'zcash-b'), line(r)).toBe('pass'); // the block time is not part of what the sources must agree on
      expect(st(r, 'bnb-transfer'), line(r)).toBe('fail');
      expect(r.checks[4]!.actual).toContain(String(bnbTime + 7201));
      expect(r.verdict.code).toBe('NOT_VERIFIABLE');
      expect(r.verdict.reason).toMatch(/two hours/);
    }
    const both = await run(sources({ a: zinfo({ blockTime: bnbTime - 400 }), b: zinfo({ blockTime: bnbTime + 7200 }) }));
    expect(both.verdict.code, line(both)).toBe('PAID_ON_TIME_SHIELDED');
  });
});

describe('R3-F2: REFUNDED is a statement about this transaction', () => {
  it('the record lists the receipt transaction among its origin hashes: REFUNDED', async () => {
    for (const origin of [[TXID], [`0x${TXID.toUpperCase()}`], ['ee'.repeat(32), TXID]]) {
      const r = await run(sources({ route: routeRec({ status: 'REFUNDED', origin, dest: [] }), a: null, b: null }));
      expect(r.verdict.code, line(r)).toBe('REFUNDED');
    }
  });
  it('the record does not list it: NOT_VERIFIABLE, and the reason says so', async () => {
    for (const origin of [[], ['ee'.repeat(32)], [` ${TXID}`]]) {
      const r = await run(sources({ route: routeRec({ status: 'REFUNDED', origin, dest: [] }) }));
      expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
      expect(r.verdict.reason).toMatch(/does not list this transaction/);
      expect(r.checks[1]!.actual).toMatch(/does not list this Zcash transaction/);
    }
  });
});

describe('R3-F3 and R3-F10 on the public validateQuoteResponse (the invoice address is derived)', () => {
  const NOW = SYN_NOW;
  const t: Terms = sampleTerms({ amount: 10n ** 18n, expiry: BigInt(Math.floor(NOW / 1000) + 3600) });
  const request = (dry: boolean): QuoteRequest => buildQuoteRequest({ terms: t, ...PIN, refundTo: REFUND, dry, now: NOW });
  const answer = (req: QuoteRequest): any => ({
    quote: { amountIn: '4321005', amountInFormatted: '0.04321005', amountOut: t.amount.toString(), minAmountOut: t.amount.toString(), ...(req.dry ? {} : { depositAddress: DEPOSIT, deadline: '2026-12-04T14:00:00.000Z' }) },
    quoteRequest: { ...req },
    timestamp: new Date(NOW).toISOString(), // a real quote says when it was made
  });
  const ctx: QuoteContext = { terms: t, ...PIN, now: NOW, indicativeAmountIn: SYN_AMOUNT_IN };
  const codes = (req: QuoteRequest, res: unknown, c: QuoteContext = ctx): QuoteProblem['code'][] => {
    try {
      validateQuoteResponse(req, res, c);
      return [];
    } catch (e) {
      if (e instanceof QuoteValidationError) return e.problems.map((p) => p.code);
      throw e;
    }
  };
  const real = request(false);

  it('a real quote with the indicative amount validates; the recipient is the derived invoice address', () => {
    expect(real.recipient).toBe(invoiceAddress(t, PIN));
    expect(real.slippageTolerance).toBe(QUOTE_SLIPPAGE_BPS);
    const v = validateQuoteResponse(real, answer(real), ctx);
    expect(v).toEqual({ depositAddress: DEPOSIT, amountInZat: 4321005n, amountInFormatted: '0.04321005', quoteDeadline: '2026-12-04T14:00:00.000Z' });
  });
  it('R3-F3: a real quote (dry false) without the indicative amount is refused; a dry request does not need it', () => {
    expect(codes(real, answer(real), { ...ctx, indicativeAmountIn: undefined })).toEqual(['INDICATIVE_MISSING']);
    const dry = request(true);
    expect(codes(dry, answer(dry), { ...ctx, indicativeAmountIn: undefined })).toEqual([]);
    // a request that does not say whether it is dry is not a dry request
    const unclear = { ...real, dry: undefined as never };
    expect(codes(unclear, answer(real), { ...ctx, indicativeAmountIn: undefined })).toContain('INDICATIVE_MISSING');
  });
  it('R3-F14 (5): the recipient cannot be chosen by the caller, in the answer, in the request, or through other pinned addresses', () => {
    const res = answer(real);
    res.quoteRequest.recipient = OTHER;
    expect(codes(real, res)).toEqual(['RECIPIENT']);
    expect(codes({ ...real, recipient: OTHER }, answer({ ...real, recipient: OTHER }))).toEqual(['RECIPIENT', 'RECIPIENT']);
    // another factory derives another invoice address
    expect(codes(real, answer(real), { ...ctx, factory: getAddress('0x2222222222222222222222222222222222222222') })).toEqual(['RECIPIENT', 'RECIPIENT']);
    expect(() => validateQuoteResponse(real, answer(real), { ...ctx, factory: undefined as never })).toThrow(RouteError);
    expect(() => validateQuoteResponse(real, answer(real), { ...ctx, invoiceAddress: OTHER } as never)).not.toThrow(); // an old `invoiceAddress` key is not read
    expect(() => buildQuoteRequest({ terms: t, factory: FACTORY, vaultImplementation: undefined as never, refundTo: REFUND, dry: true, now: NOW })).toThrow(RouteError);
    // a payee that is the pinned factory is refused as terms
    expect(codes(real, answer(real), { ...ctx, terms: { ...t, payee: FACTORY } })).toContain('TERMS');
  });
  it('R3-F10: `now` below 10^12 (a time in seconds) is refused, in the validator and in the builder', () => {
    expect(() => validateQuoteResponse(real, answer(real), { ...ctx, now: Math.floor(NOW / 1000) })).toThrow(RouteError);
    expect(() => validateQuoteResponse(real, answer(real), { ...ctx, now: 999_999_999_999 })).toThrow(/milliseconds/);
    expect(() => buildQuoteRequest({ terms: t, ...PIN, refundTo: REFUND, dry: true, now: Math.floor(NOW / 1000) })).toThrow(RouteError);
  });
  it('R3-F14 (10): buildQuoteRequest with a `now` that is not a finite time throws RouteError, not RangeError', () => {
    for (const now of [NaN, Infinity, -Infinity, new Date('x'), '2026' as never, undefined as never]) {
      let err: unknown;
      try {
        buildQuoteRequest({ terms: t, ...PIN, refundTo: REFUND, dry: true, now });
      } catch (e) {
        err = e;
      }
      expect(err, String(now)).toBeInstanceOf(RouteError);
      expect((err as RouteError).code).toBe('BAD_INPUT');
    }
  });
  it('R3-F10: `now` must be before the invoice expiry, and the request deadline not after it', () => {
    const expiryMs = Number(t.expiry) * 1000;
    expect(codes(real, answer(real), { ...ctx, now: expiryMs })).toContain('EXPIRED');
    expect(codes(real, answer(real), { ...ctx, now: expiryMs - 1 })).toEqual([]);
    const after = { ...real, deadline: new Date(expiryMs + 1000).toISOString() };
    expect(codes(after, answer(after))).toEqual(['DEADLINE']);
    const at = { ...real, deadline: new Date(expiryMs).toISOString() };
    expect(codes(at, answer(at))).toEqual([]);
  });
  it('R3-F10: deadlines are strict ISO 8601 date-times with a zone', () => {
    for (const bad of ['2027', 'December 25, 2026', '2026-12-25', '2026-11-20T13:14:15.678', '2026-11-20 13:14:15Z', '2026-02-30T00:00:00Z', '2026-12-25T24:00:00Z', ' 2026-11-20T13:14:15Z']) {
      const res = answer(real);
      res.quote.deadline = bad;
      expect(codes(real, res), bad).toEqual(['QUOTE_DEADLINE']);
      const req = { ...real, deadline: bad };
      expect(codes(req, answer(req)), bad).toEqual(['DEADLINE']);
    }
    expect(parseIsoTime('2026-11-20T13:14:15.678Z')).toBe(Date.parse('2026-11-20T13:14:15.678Z'));
    expect(parseIsoTime('2026-11-20T13:14:15Z')).toBe(Date.parse('2026-11-20T13:14:15Z'));
    expect(parseIsoTime('2026-11-20T15:14:15+02:00')).toBe(Date.parse('2026-11-20T13:14:15Z'));
    expect(parseIsoTime('2026-11-20T08:14:15-05:00')).toBe(Date.parse('2026-11-20T13:14:15Z'));
    expect(parseIsoTime('2028-02-29T00:00:00Z')).toBe(Date.parse('2028-02-29T00:00:00Z'));
    for (const bad of ['2027-02-29T00:00:00Z', '2026-13-01T00:00:00Z', '2026-11-20T13:14:15', '2026-11-20T13:14Z', 5, null, undefined]) expect(parseIsoTime(bad), String(bad)).toBeNull();
  });
  it('R3-F10: the echoed dry flag and slippage tolerance equal the request, and the request is the request of the SPEC', () => {
    const flip = answer(real);
    flip.quoteRequest.dry = true;
    expect(codes(real, flip)).toEqual(['DRY']);
    const slip = answer(real);
    slip.quoteRequest.slippageTolerance = 5000;
    expect(codes(real, slip)).toEqual(['SLIPPAGE']);
    const mine = { ...real, slippageTolerance: 5000 as never };
    expect(codes(mine, answer(mine))).toEqual(['SLIPPAGE']);
  });
});

describe('the synthetic quote (test/fixtures/route-quote-synthetic.json) against the stricter rules', () => {
  const fx = read('../fixtures/route-quote-synthetic.json') as { request: QuoteRequest; response: any };
  const NOW = SYN_NOW; // the time its request was built
  const t = SYN_TERMS;
  /** Other terms of the same amount: they derive another invoice address than the one the quote was made for. */
  const other = sampleTerms();
  it('with its own request, its own time and an indicative amount, every rule accepts it for the address it was made for', () => {
    const v = checkQuoteAgainstAddress(fx.request, fx.response, { terms: t, invoiceAddress: getAddress(fx.request.recipient), now: NOW, indicativeAmountIn: SYN_AMOUNT_IN });
    expect(v).toEqual({ depositAddress: DEPOSIT, amountInZat: 4321005n, amountInFormatted: '0.04321005', quoteDeadline: '2026-12-04T14:00:00.000Z' });
    expect(validateQuoteResponse(fx.request, fx.response, { terms: t, ...PIN, now: NOW, indicativeAmountIn: SYN_AMOUNT_IN })).toEqual(v);
  });
  it('through the public function, under other terms, it is refused for the recipient and for nothing else (twice: the echo and the request)', () => {
    let problems: QuoteProblem[] = [];
    try {
      validateQuoteResponse(fx.request, fx.response, { terms: other, ...PIN, now: NOW, indicativeAmountIn: SYN_AMOUNT_IN });
    } catch (e) {
      problems = (e as QuoteValidationError).problems;
    }
    expect(problems.map((p) => p.code)).toEqual(['RECIPIENT', 'RECIPIENT']);
    expect(problems[0]!.expected).toBe(invoiceAddress(other, PIN));
    expect(invoiceAddress(t, PIN)).toBe(SYN_INVOICE);
  });
  it('checkQuoteAgainstAddress is not part of the package entry', () => {
    expect(Object.keys(entry)).toContain('validateQuoteResponse');
    for (const hidden of ['checkQuoteAgainstAddress', 'parseIsoTime', 'nowMsOf']) expect(Object.keys(entry), hidden).not.toContain(hidden);
  });
});

describe('R3-F4: Zcash answers are compared structurally, and an output address is a t-address or null', () => {
  it('sameTxFacts: the order of outputs does not matter; every pair must match', () => {
    const a = zinfo({ outputs: [{ address: DEPOSIT, valueZat: 5n }, { address: null, valueZat: 0n }, { address: REFUND, valueZat: 7n }] });
    expect(sameTxFacts(a, zinfo({ outputs: [{ address: REFUND, valueZat: 7n }, { address: DEPOSIT, valueZat: 5n }, { address: null, valueZat: 0n }] }))).toBe(true);
    expect(sameTxFacts(a, zinfo({ outputs: [{ address: REFUND, valueZat: 5n }, { address: DEPOSIT, valueZat: 7n }, { address: null, valueZat: 0n }] }))).toBe(false);
    expect(sameTxFacts(a, zinfo({ outputs: a.outputs.slice(0, 2) }))).toBe(false);
    // the same values to other addresses, or to no address, are other outputs
    const one = (address: string | null) => zinfo({ outputs: [{ address, valueZat: 5n }] });
    expect(sameTxFacts(one(DEPOSIT), one(DEPOSIT))).toBe(true);
    expect(sameTxFacts(one(DEPOSIT), one(REFUND))).toBe(false);
    expect(sameTxFacts(one(DEPOSIT), one(null))).toBe(false);
    expect(sameTxFacts(one(null), one(null))).toBe(true);
    expect(sameTxFacts(a, zinfo({ outputs: a.outputs, height: 3_700_001 }))).toBe(false);
    expect(sameTxFacts(a, zinfo({ outputs: a.outputs, transparentInputs: 1 }))).toBe(false);
    expect(sameTxFacts(a, zinfo({ outputs: a.outputs, blockTime: 1 }))).toBe(true); // the block time is handled by the latest-time rule
  });
  it('no choice of address text makes two different output lists look alike', async () => {
    const a = zinfo({ outputs: [{ address: DEPOSIT, valueZat: QUOTED }, { address: null, valueZat: 5n }] });
    for (const forged of [`${DEPOSIT}:${QUOTED},-`, `-:5,${DEPOSIT}`, `${DEPOSIT}:${QUOTED}`]) {
      const b = zinfo({ outputs: [{ address: forged, valueZat: 5n }] });
      expect(sameTxFacts(a, b)).toBe(false);
      const r = await run(sources({ a, b }));
      expect(st(r, 'zcash-b'), line(r)).not.toBe('pass');
      expect(r.verdict.code).not.toBe('PAID_ON_TIME_SHIELDED');
    }
  });
  it('a second source that reports the quoted amount to another address does not agree', async () => {
    const r = await run(sources({ b: zinfo({ outputs: [{ address: REFUND, valueZat: QUOTED }, { address: null, valueZat: 0n }] }) }));
    expect(st(r, 'zcash-b'), line(r)).toBe('fail');
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
  });
  it('txInfoProblem: an output address is null or a valid mainnet t1/t3 address', () => {
    expect(txInfoProblem(zinfo(), TXID)).toBeNull();
    for (const address of ['t1zzz', '', '-', DEPOSIT.toLowerCase(), ` ${DEPOSIT}`, 'zs1abc', 'tmHxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 5 as never, {} as never]) {
      expect(txInfoProblem(zinfo({ outputs: [{ address, valueZat: 1n }] }), TXID), String(address)).toMatch(/output address/);
    }
  });
});

describe('R3-F5: SINGLE_ZCASH_SOURCE counts the independent sources in use; the trust sentence has three cases', () => {
  const flagged = (r: Awaited<ReturnType<typeof run>>): boolean => r.verdict.flags.includes('SINGLE_ZCASH_SOURCE');
  it('one source answered', async () => {
    const r = await run(sources({ zcash: [zsrc('source-a', zinfo())] }));
    expect(r.verdict.code, line(r)).toBe('PAID_ON_TIME_SHIELDED_ONE_SOURCE');
    expect(flagged(r)).toBe(true);
    expect(zcashPart(r.trust.statement)).toBe('Only source-a answered, so the Zcash payment is not confirmed by a second source.');
    // the second source failed: the facts still rest on one source
    const failed = await run(sources({ b: new Error('down') }));
    expect(flagged(failed), line(failed)).toBe(true);
    expect(zcashPart(failed.trust.statement)).toBe('Only source-a answered, so the Zcash payment is not confirmed by a second source.');
  });
  it('two sources agree', async () => {
    const r = await run(sources());
    expect(r.verdict.code, line(r)).toBe('PAID_ON_TIME_SHIELDED');
    expect(flagged(r)).toBe(false);
    expect(zcashPart(r.trust.statement)).toBe('Zcash details on this page come from source-a and source-b, public services run by others; the page compared their answers and did not check the Zcash chain itself.');
    // three sources of which two agree and one failed: two independent sources are in use
    const three = await run(sources({ zcash: [zsrc('source-a', zinfo()), zsrc('source-c', new Error('down')), zsrc('source-b', zinfo())] }));
    expect(flagged(three), line(three)).toBe(false);
  });
  it('two sources answered and differ', async () => {
    const r = await run(sources({ b: zinfo({ height: 3_700_001 }) }));
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
    expect(flagged(r)).toBe(true);
    expect(zcashPart(r.trust.statement)).toBe('source-a and source-b answered and report different details of this transaction, so the Zcash payment is not confirmed.');
  });
  it('the second source answered and does not know the transaction: zcash-b is pending, not unavailable, and the flag is set all the same', async () => {
    const r = await run(sources({ b: null }));
    expect(st(r, 'zcash-b'), line(r)).toBe('pending');
    expect(flagged(r)).toBe(true);
    expect(zcashPart(r.trust.statement)).toBe('source-a reports the transaction as mined; source-b answered and does not, so the Zcash payment is not confirmed by a second source.');
  });
  it('no source reports the transaction as mined: no source is in use, and the flag is not set', async () => {
    const r = await run(sources({ a: null, b: null }));
    expect(flagged(r), line(r)).toBe(false);
    expect(zcashPart(r.trust.statement)).toBe('No Zcash source confirmed the transaction.');
  });
});

describe('R3-F6: one service under two spellings is one source', () => {
  it.each([
    ['names that differ in case', [zsrc('ZecBlock', zinfo()), zsrc('zecblock', zinfo())]],
    ['names that differ in spaces', [zsrc('zecblock', zinfo()), zsrc(' zecblock ', zinfo())]],
    ['operators that differ in case and spaces', [zsrc('one', zinfo(), 'zec.rocks'), zsrc('two', zinfo(), ' Zec.Rocks ')]],
    ['an operator that equals the name of the other source', [zsrc('zec.rocks', zinfo()), zsrc('two', zinfo(), 'ZEC.ROCKS')]],
  ])('%s: the second one does not count', async (_l, zcash) => {
    const r = await run(sources({ zcash }));
    expect(st(r, 'zcash-b'), line(r)).toBe('unavailable');
    expect(r.checks[3]!.actual).toMatch(/same source/);
    expect(r.verdict.code).toBe('PAID_ON_TIME_SHIELDED_ONE_SOURCE');
    expect(r.verdict.flags).toContain('SINGLE_ZCASH_SOURCE');
    expect(r.trust.zcashTxMapping).toHaveLength(1);
  });
  it('two names and two operators stay two sources', async () => {
    const r = await run(sources({ zcash: [zsrc('one', zinfo(), 'operator a'), zsrc('two', zinfo(), 'operator b')] }));
    expect(r.verdict.code, line(r)).toBe('PAID_ON_TIME_SHIELDED');
  });
});

describe('R3-F7: a history is complete only when its running totals add up and exactly one event is a first settle', () => {
  const history = async (over: Partial<FakeChainOptions>, wrap: (r: BnbReader) => BnbReader = (r) => r, maxHops?: number) => {
    const calls = newCalls();
    const reader = wrap(chain({ ...over, calls }));
    const record = await readSettlementRecord(reader, { factory: FACTORY, terms });
    return { h: await readSettlementHistory(reader, { factory: FACTORY, invoiceId: ID, record, ...(maxHops === undefined ? {} : { maxHops }) }), record, calls };
  };
  it('an honest chain of three settles in two blocks is complete', async () => {
    const { h } = await history({ settlements: [{ block: 100n, swept: 5n }, { block: 200n, swept: 7n }, { block: 200n, swept: 11n }] });
    expect(h).toMatchObject({ status: 'complete', reason: null });
    expect(h.events.map((e) => e.totalPaid)).toEqual([5n, 12n, 23n]);
  });
  it('a log whose running total is not the one before plus its amount: partial, although count and sum fit the record', async () => {
    // SIMULATED RPC that lies in one log: the count (2) and the sum of amountSwept (12) still equal the record
    const { h, record } = await history({ settlements: [{ block: 100n, swept: 5n }, { block: 200n, swept: 7n, log: { totalPaid: 13n } }] });
    expect(record.totalPaid).toBe(12n);
    expect(h.events.reduce((n, e) => n + e.amountSwept, 0n)).toBe(12n);
    expect(h.status).toBe('partial');
    expect(h.reason).toMatch(/running totals/);
  });
  it('two events that both say they are the first settle: partial', async () => {
    const { h } = await history({ settlements: [{ block: 100n, swept: 5n }, { block: 100n, swept: 7n, log: { previousSettledBlock: 0n } }] });
    expect(h.events).toHaveLength(2);
    expect(h.status).toBe('partial');
    expect(h.reason).toMatch(/exactly one/);
  });
  it('an event whose status does not fit its own total is not taken', async () => {
    const { h } = await history({ settlements: [{ block: 100n, swept: 5n, log: { status: 2 } }] });
    expect(h.events).toHaveLength(0);
    expect(h.ignoredLogs).toBe(1);
    expect(h.status).not.toBe('complete');
  });
  it('a transaction hash that is not 0x + 64 lowercase hex becomes null', async () => {
    for (const bad of [`0x${'AB'.repeat(32)}`, 'javascript:alert(1)', `0x${'ab'.repeat(31)}`, `0x${'ab'.repeat(32)}"onmouseover="x`, 5]) {
      const lying = (r: BnbReader): BnbReader => ({
        ...r,
        getBlockReceipts: (async (a: { blockNumber: bigint }) =>
          ((await (r.getBlockReceipts as (x: unknown) => Promise<any[]>)(a)) ?? []).map((rc) => ({ ...rc, transactionHash: bad, logs: rc.logs.map((l: object) => ({ ...l, transactionHash: bad })) }))) as never,
      });
      const { h } = await history({ settlements: [{ block: 100n, swept: 5n }] }, lying);
      expect(h.events, String(bad)).toHaveLength(1);
      expect(h.events[0]!.txHash, String(bad)).toBeNull();
    }
    const { h } = await history({ settlements: [{ block: 100n, swept: 5n }] });
    expect(h.events[0]!.txHash).toMatch(/^0x[0-9a-f]{64}$/);
  });
  it('SPEC section 5 rule 9: a walk that stops at the bound also reads the block of the first settlement; the history stays partial', async () => {
    const settlements = Array.from({ length: 6 }, (_, i) => ({ block: 1000n + BigInt(i) * 10n, swept: 1n }));
    const { h, calls, record } = await history({ settlements }, (r) => r, 3);
    expect(record.firstSettledBlock).toBe(1000n);
    expect(calls.blockReceipts).toEqual([1050n, 1040n, 1030n, 1000n]);
    expect(h.status).toBe('partial');
    expect(h.events.map((e) => e.blockNumber)).toEqual([1000n, 1030n, 1040n, 1050n]);
    expect(h.events[0]!.previousSettledBlock).toBe(0n);
    expect(h.reason).toMatch(/stopped after 3 blocks/);
    // a record without firstSettledBlock: only the bounded walk
    const reader = chain({ settlements });
    const short = await readSettlementHistory(reader, { factory: FACTORY, invoiceId: ID, record: { totalPaid: record.totalPaid, lastSettledBlock: record.lastSettledBlock, settlements: record.settlements }, maxHops: 3 });
    expect(short.events.map((e) => e.blockNumber)).toEqual([1030n, 1040n, 1050n]);
    expect(short.blocksRead).toBe(3);
  });
});

describe('R3-F8: the fields of one answer must agree with each other (SIMULATED answers and recorded fixtures)', () => {
  const bc = (tx: Record<string, unknown> = {}, extra: Record<string, unknown> = {}, top: Record<string, unknown> = {}): unknown => ({
    data: { [TXID]: { transaction: { hash: TXID, version: 5, block_id: 3_700_000, time: '2026-12-01 00:00:00', input_count: 0, ...tx }, inputs: [], outputs: [{ recipient: DEPOSIT, value: 5 }], ...extra } },
    // Draft 4 (R4-F5): a Blockchair transaction answer is read only with the service's own status code 200 (context.code).
    context: { code: 200 },
    ...top,
  });
  const ask = (body: unknown) => blockchairSource(jsonFetch(body)).getTx(TXID);
  it('Blockchair: a consistent answer is read', async () => {
    expect((await ask(bc()))?.transparentInputs).toBe(0);
    expect((await ask(bc({ input_count: 2, output_count: 1 }, { inputs: [{}, {}] }, { context: { code: 200 } })))?.transparentInputs).toBe(2);
  });
  it('Blockchair: input_count must equal the number of inputs listed', async () => {
    await expect(ask(bc({ input_count: 0 }, { inputs: [{ recipient: REFUND, value: 9 }] }))).rejects.toThrow(/input_count 0 differs from the 1 input/);
    await expect(ask(bc({ input_count: 1 }))).rejects.toThrow(/input_count 1 differs from the 0 input/);
    await expect(ask(bc({}, { inputs: undefined }))).rejects.toBeInstanceOf(SourceError); // no list of inputs at all
  });
  it('Blockchair: output_count, when present, must equal the number of outputs listed', async () => {
    await expect(ask(bc({ output_count: 2 }))).rejects.toThrow(/output_count 2 differs/);
    await expect(ask(bc({ output_count: '1' }))).rejects.toBeInstanceOf(SourceError);
  });
  it('Blockchair: an output that names another transaction is refused', async () => {
    await expect(ask(bc({}, { outputs: [{ recipient: DEPOSIT, value: 5, transaction_hash: 'ee'.repeat(32) }] }))).rejects.toThrow(/another transaction/);
    expect((await ask(bc({}, { outputs: [{ recipient: DEPOSIT, value: 5, transaction_hash: TXID }] })))?.outputs).toHaveLength(1);
  });
  it('Blockchair: its own status code other than 200 is a source error, also with data null or empty; never "unknown"', async () => {
    for (const data of [null, [], {}]) {
      await expect(ask({ data, context: { code: 430, error: 'blacklisted' } }), JSON.stringify(data)).rejects.toThrow(/status code 430/);
      await expect(ask({ data, context: { code: '200' } }), JSON.stringify(data)).rejects.toBeInstanceOf(SourceError);
    }
    await expect(ask({ ...(bc() as object), context: { code: 402 } })).rejects.toThrow(/status code 402/);
    // code 200 and no entry: the transaction is unknown to the source
    expect(await ask({ data: [], context: { code: 200 } })).toBeNull();
  });

  const zb = read('../fixtures/spike05-cipherscan-tx-v5.json').body;
  const zbTxid = zb.data.txid as string;
  const askZb = (m: (b: any) => void) => {
    const b = structuredClone(zb);
    m(b);
    return zecblockSource(jsonFetch(b)).getTx(zbTxid);
  };
  it('ZecBlock: the recorded answer is read', async () => {
    const info = await askZb(() => undefined);
    expect(info?.outputs[0]).toEqual({ address: zb.data.decoded.vout[0].scriptPubKey.addresses[0], valueZat: BigInt(zb.data.decoded.vout[0].valueZat) });
  });
  it('ZecBlock: a decoded output with another value, another address or another script than the bytes is refused', async () => {
    await expect(askZb((b) => (b.data.decoded.vout[0].valueZat = Number(b.data.decoded.vout[0].valueZat) + 1))).rejects.toThrow(/another value/);
    await expect(askZb((b) => delete b.data.decoded.vout[0].valueZat)).rejects.toThrow(/another value/);
    expect(zb.data.decoded.vout[0].scriptPubKey.addresses).toEqual([REFUND]); // the recorded output pays this address
    await expect(askZb((b) => (b.data.decoded.vout[0].scriptPubKey.addresses = [DEPOSIT]))).rejects.toThrow(/another address/);
    await expect(askZb((b) => (b.data.decoded.vout[0].scriptPubKey.addresses = [REFUND, DEPOSIT]))).rejects.toThrow(/another address/);
    await expect(askZb((b) => (b.data.decoded.vout[0].scriptPubKey.addresses = []))).rejects.toThrow(/another address/);
    await expect(askZb((b) => (b.data.decoded.vout[0].scriptPubKey.hex = `76a914${'42'.repeat(20)}88ac`))).rejects.toThrow(/another script/);
    await expect(askZb((b) => (b.data.decoded.vout[0] = 'x'))).rejects.toBeInstanceOf(SourceError);
  });
  it('ZecBlock: decoded.hex must be the bytes of the answer', async () => {
    await expect(askZb((b) => (b.data.decoded.hex = b.data.decoded.hex.replace(/.$/, (c: string) => (c === '0' ? '1' : '0'))))).rejects.toThrow(/other bytes/);
    expect(await askZb((b) => (b.data.decoded.hex = b.data.decoded.hex.toUpperCase()))).not.toBeNull();
    expect(await askZb((b) => delete b.data.decoded.hex)).not.toBeNull();
  });
  it('ZecBlock: bytes cut behind the transparent part are refused', async () => {
    // hand-made version 5 transaction: header, no input, one output, then the three counts of the shielded parts
    const head = `050000800a27a726${'b4d0d6c2'}${'00000000'}${'00000000'}00` + `01${'0500000000000000'}1976a914${'42'.repeat(20)}88ac`;
    expect(tailProblem(`${head}000000`)).toBeNull();
    expect(tailProblem(head)).toMatch(/truncated/);
    expect(tailProblem(`${head}0000`)).toMatch(/truncated/);
    expect(tailProblem(`${head}00000000`)).toMatch(/1 byte\(s\) follow the end/);
    expect(tailProblem(`${head}010000`)).toMatch(/truncated/); // one Sapling spend announced, none there
    // the same for the recorded answer: the bytes and the decoded part cut alike
    for (const keep of [112, 120, 2000]) {
      await expect(askZb((b) => {
        b.data.hex = b.data.hex.slice(0, keep);
        b.data.decoded.hex = b.data.hex;
      }), `first ${keep} hex characters`).rejects.toThrow(/not usable/);
    }
  });
  it('every recorded real transaction (v4, v5, v6) passes the length check untouched; a v5 with one byte more or less does not', () => {
    expect(txFixtures.length).toBeGreaterThanOrEqual(8);
    for (const f of txFixtures) {
      expect(tailProblem(f.rawHex), f.label).toBeNull();
      if (f.version === 5) {
        expect(tailProblem(f.rawHex.slice(0, -2)), f.label).not.toBeNull();
        expect(tailProblem(`${f.rawHex}00`), f.label).not.toBeNull();
      }
    }
  });
  it('ChainSafe: the answer must say that it is gRPC-web', async () => {
    const body = cat(frame(0, rawTxMessage(v5.rawHex, v5.height)), okTrailer);
    const under = (contentType: string | null): Promise<unknown> =>
      chainsafeLightwalletdSource((async () => new Response(body as never, { status: 200, headers: contentType === null ? {} : { 'content-type': contentType } })) as unknown as typeof fetch).getTx(v5.txid);
    for (const bad of [null, 'text/html', 'application/json', 'application/grpc', 'text/plain; application/grpc-web']) await expect(under(bad), String(bad)).rejects.toThrow(/not gRPC-web/);
    for (const good of ['application/grpc-web+proto', 'application/grpc-web', 'Application/GRPC-Web+proto; charset=utf-8']) expect(await under(good), good).toMatchObject({ height: v5.height });
  });
});

describe('R3-F9: "no history seen" only from a current answer in which every history field is zero or empty', () => {
  const unused = read('../fixtures/spike05-cipherscan-address-unused.json').body;
  const used = read('../fixtures/spike05-cipherscan-address-used.json').body;
  const ADDR = unused.data.address as string;
  const zb = async (m: (b: any) => void, base: any = unused) => {
    const b = structuredClone(base);
    m(b);
    return zecblockAddressSource(jsonFetch(b)).lookup(b.data.address ?? ADDR);
  };
  it('ZecBlock: the recorded unused answer is NO_HISTORY_SEEN, the recorded used answer HAS_HISTORY', async () => {
    expect((await zb(() => undefined)).outcome).toBe('NO_HISTORY_SEEN');
    const r = await zb(() => undefined, used);
    expect(r.outcome).toBe('HAS_HISTORY');
    expect(r.detail).toMatch(/txCount/);
  });
  it('ZecBlock: one field that shows use gives HAS_HISTORY', async () => {
    for (const m of [(b: any) => (b.data.lastSeen = '1797692710'), (b: any) => (b.data.pagination.total = 3), (b: any) => (b.data.pagination.hasNext = true), (b: any) => (b.data.totalSent = '1.5'),
      (b: any) => (b.data.firstFunding = { txid: 'ab'.repeat(32) }), (b: any) => (b.data.balanceZat = 1)]) {
      expect((await zb(m)).outcome).toBe('HAS_HISTORY');
    }
  });
  it('ZecBlock: anything else is COULD_NOT_CHECK: a stale mark, another address type, an unknown field with a value, a count that is not a count', async () => {
    for (const m of [
      (b: any) => (b.meta.freshness = { status: 'stale' }), (b: any) => (b.meta.freshness = 'STALE'), (b: any) => (b.meta.cache = { status: 'stale-while-revalidate' }), (b: any) => (b.meta.cache = { stale: true }),
      (b: any) => (b.data.type = 'shielded'), (b: any) => delete b.data.type,
      (b: any) => (b.data.somethingNew = 1), (b: any) => (b.data.labels = ['exchange']), (b: any) => (b.data.pagination.cursor = 'abc'),
      (b: any) => (b.data.txCount = -1), (b: any) => (b.data.totalSent = 'x'), (b: any) => (b.data.pagination.total = 0.5),
    ]) {
      const r = await zb(m);
      expect(r.outcome, r.detail).toBe('COULD_NOT_CHECK');
    }
    // an unknown field that is empty does not stand in the way
    expect((await zb((b) => (b.data.somethingNew = null))).outcome).toBe('NO_HISTORY_SEEN');
    expect((await zb((b) => (b.data.labels = []))).outcome).toBe('NO_HISTORY_SEEN');
  });
  /** `context` 'none': the answer carries no context at all. */
  const bc = (over: Record<string, unknown> = {}, context: unknown = { code: 200, state: 3_702_527 }, entry: Record<string, unknown> = {}): unknown => ({
    data: { [ADDR]: { address: { type: null, balance: 0, received: 0, spent: 0, output_count: 0, unspent_output_count: 0, first_seen_receiving: null, last_seen_receiving: null, first_seen_spending: null, last_seen_spending: null, transaction_count: 0, ...over }, transactions: [], utxo: [], ...entry } },
    ...(context === 'none' ? {} : { context }),
  });
  const askBc = (body: unknown) => blockchairAddressSource(jsonFetch(body)).lookup(ADDR);
  it('Blockchair: an all-empty current answer is NO_HISTORY_SEEN', async () => {
    expect((await askBc(bc())).outcome).toBe('NO_HISTORY_SEEN');
  });
  it('Blockchair: one field that shows use gives HAS_HISTORY', async () => {
    for (const over of [{ unspent_output_count: 2 }, { last_seen_receiving: '2026-12-19 15:05:10' }, { last_seen_spending: '2026-12-19 15:05:10' }, { spent: '1.5' }, { balance_usd: 0.5 }]) {
      expect((await askBc(bc(over))).outcome, JSON.stringify(over)).toBe('HAS_HISTORY');
    }
    expect((await askBc(bc({}, { code: 200, state: 3_702_527 }, { utxo: [{ value: 5 }] }))).outcome).toBe('HAS_HISTORY');
  });
  it('Blockchair: its own status code must be 200 for any outcome; an unknown field with a value is COULD_NOT_CHECK', async () => {
    for (const context of [{ code: 430, state: 3_702_527 }, { state: 3_702_527 }, 'none', null, { code: '200', state: 3_702_527 }]) {
      expect((await askBc(bc({}, context))).outcome, JSON.stringify(context)).toBe('COULD_NOT_CHECK');
      expect((await askBc(bc({ output_count: 4, received: 5 }, context))).outcome, JSON.stringify(context)).toBe('COULD_NOT_CHECK');
    }
    expect((await askBc(bc({ something_new: 1 }))).outcome).toBe('COULD_NOT_CHECK');
    expect((await askBc(bc({ output_count: -1 }))).outcome).toBe('COULD_NOT_CHECK');
    expect((await askBc(bc({ type: 'pubkeyhash', script_hex: '76a9' }))).outcome).toBe('NO_HISTORY_SEEN'); // fields that describe the address, not its use
  });
});

describe('R3-F11: destination hashes are trimmed, lowercased and deduplicated; an entry that still is no hash is named and nothing is stated', () => {
  const counting = (over: Over) => {
    const s = sources(over);
    const seen: string[] = [];
    const inner = s.bnb.getTransactionReceipt.bind(s.bnb);
    s.bnb = { ...s.bnb, getTransactionReceipt: ((a: { hash: Hex }) => (seen.push(a.hash), inner(a as never))) as never };
    return { s, seen };
  };
  it('six spellings of one hash are one read', async () => {
    const bare = DEST.slice(2);
    const { s, seen } = counting({ route: routeRec({ dest: [DEST, ` ${DEST}`, `${DEST}\n`, `\t0x${bare.toUpperCase()} `, bare, DEST] }) });
    const r = await run(s);
    expect(seen).toEqual([DEST]);
    expect(r.verdict.code, line(r)).toBe('PAID_ON_TIME_SHIELDED');
  });
  it.each([
    ['one character short', [DEST, DEST.slice(0, -1)]],
    ['a space inside', [DEST, `${DEST.slice(0, 20)} ${DEST.slice(20)}`]],
    ['an empty entry', [DEST, '']],
    ['two hashes in one entry', [`${DEST},${DEST}`]],
  ])('%s: bnb-transfer is unavailable, the entry is named, nothing is read, verdict NOT_VERIFIABLE', async (_l, dest) => {
    const { s, seen } = counting({ route: routeRec({ dest }) });
    const r = await run(s);
    expect(seen).toEqual([]);
    expect(st(r, 'bnb-transfer'), line(r)).toBe('unavailable');
    expect(r.checks[4]!.actual).toMatch(/cannot be read as a transaction hash/);
    // Draft 5 (R5-F2): the entry is named by list, position and kind, never by its value.
    const bad = dest[dest.length - 1]!;
    expect(r.checks[4]!.actual).toContain(`entry ${dest.length}: a text of ${bad.length} characters that is not a transaction hash in the destination hash list`);
    if (bad !== '') expect(r.checks[4]!.actual).not.toContain(bad);
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
  });
  it('an entry that is not text at all (SIMULATED route answer) gives no paid verdict either', async () => {
    for (const odd of [{ hash: 5 }, null, 'x', { explorerUrl: 'https://x' }, [DEST]]) {
      const rec = routeRec() as any;
      rec.swapDetails.destinationChainTxHashes = [{ hash: DEST }, odd];
      const { s, seen } = counting({ route: rec });
      const r = await run(s);
      expect(seen, JSON.stringify(odd)).toEqual([]);
      expect(r.verdict.code, `${JSON.stringify(odd)} ${line(r)}`).toBe('NOT_VERIFIABLE');
    }
  });
});

describe('R3-F12: the reference rule by Unicode property', () => {
  const samples: Record<string, number[]> = {
    'Cc (controls)': [0x00, 0x09, 0x0a, 0x1f, 0x7f, 0x85, 0x9f],
    'Cf (format)': [0xad, 0x61c, 0x200b, 0x200e, 0x202e, 0x2066, 0x206a, 0xfeff, 0xfff9, 0xe0001, 0xe0041],
    'Co (private use)': [0xe000, 0xf8ff, 0xf0000, 0x10fffd],
    'Zl and Zp': [0x2028, 0x2029],
    'Zs other than U+0020': [0xa0, 0x1680, 0x2000, 0x200a, 0x202f, 0x205f, 0x3000],
    'Default_Ignorable_Code_Point': [0x34f, 0x115f, 0x1160, 0x17b4, 0x180b, 0x180e, 0x3164, 0xfe00, 0xfe0f, 0xffa0, 0xe0100],
    'U+2800': [0x2800],
  };
  it.each(Object.entries(samples))('%s: refused in validateTerms, on encode and on decode', (_name, cps) => {
    for (const cp of cps) {
      const reference = `Invoice${String.fromCodePoint(cp)}12`;
      const label = `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
      expect(hiddenCharacterIn(reference), label).toBe(label);
      expect(codeOf(() => validateTerms(sampleTerms({ reference }))), label).toBe('REFERENCE_HIDDEN_CHARACTER');
      expect(codeOf(() => encodePayLink('https://pay.example', sampleTerms({ reference }))), label).toBe('REFERENCE_HIDDEN_CHARACTER');
      const blob = Buffer.from(JSON.stringify({ c: 56, t: sampleTerms().token, p: PAYEE, a: '25000000000000000000', e: 1798761600, r: reference, s: sampleTerms().salt })).toString('base64url');
      expect(codeOf(() => decodePayLink(`#v1.${blob}`, PIN)), label).toBe('REFERENCE_HIDDEN_CHARACTER');
      expect(codeOf(() => decodeReceiptLink(`#v1.${blob}.${DEPOSIT}.${TXID}`, PIN)), label).toBe('REFERENCE_HIDDEN_CHARACTER');
    }
  });
  it('a lone surrogate (Cs) is refused as not well-formed, before the property rule', () => {
    expect(codeOf(() => validateTerms(sampleTerms({ reference: 'a\ud800b' })))).toBe('BAD_REFERENCE');
    expect(hiddenCharacterIn('a\ud800b')).toBe('U+D800');
  });
  it('visible text stays accepted: the plain space, letters of any script, marks, symbols, emoji', () => {
    for (const reference of ['', 'a b  c', 'Rechnung Nr. 42 — café ☕ 日本', 'فاتورة ١٢', 'हिन्दी', 'e\u0301 combining accent', '😀 🧾', '⠁⠃⠉', '§ ¶ † ‰ № ™']) {
      expect(hiddenCharacterIn(reference), reference).toBeNull();
      expect(codeOf(() => validateTerms(sampleTerms({ reference }))), reference).toBe('no error');
    }
  });
  it('the ten contract test vectors: no reference is refused by the new rule, and every one still derives the same id', () => {
    const vectors = JSON.parse(readFileSync(`${REPO_ROOT}contracts/test-vectors/invoices.json`, 'utf8').replace(/("expiry"\s*:\s*)(\d+)/g, '$1"$2"')) as Array<{
      chainId: number; factory: Address; vaultImplementation: Address; invoiceId: Hex; vault: Address;
      terms: { token: Address; payee: Address; amount: string; expiry: string; reference: string; salt: Hex };
    }>;
    expect(vectors).toHaveLength(10);
    const refused = vectors.map((v, i) => [i, hiddenCharacterIn(v.terms.reference)] as const).filter(([, h]) => h !== null);
    expect(refused).toEqual([]);
    for (const v of vectors) {
      const t: Terms = { chainId: v.chainId, ...v.terms, amount: BigInt(v.terms.amount), expiry: BigInt(v.terms.expiry) };
      expect(invoiceId(t, v.factory)).toBe(v.invoiceId);
      expect(invoiceAddress(t, { factory: v.factory, vaultImplementation: v.vaultImplementation })).toBe(v.vault);
    }
  });
});

describe('R3-F14 (1): the receipt must be the receipt of the hash asked for', () => {
  const other = `0x${'77'.repeat(32)}` as Hex;
  it('readDestinationTx throws when the RPC answers with the receipt of another transaction', async () => {
    await expect(readDestinationTx(chain({ receiptHash: other }), { txHash: DEST, token: terms.token, invoiceAddress: VAULT })).rejects.toThrow(/not the receipt of the transaction asked for/);
    expect((await readDestinationTx(chain(), { txHash: DEST, token: terms.token, invoiceAddress: VAULT })).state).toBe('success');
    // the same hash in another case is the same hash
    expect((await readDestinationTx(chain({ receiptHash: DEST.toUpperCase().replace('0X', '0x') as Hex }), { txHash: DEST, token: terms.token, invoiceAddress: VAULT })).state).toBe('success');
  });
  it('verifyReceipt: the transfer check is unavailable and no paid verdict is given', async () => {
    const r = await run(withChain({ receiptHash: other }));
    expect(st(r, 'bnb-transfer'), line(r)).toBe('unavailable');
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
  });
});

describe('R3-F14 (2): statusOf is checked against its totals, and numbers outside uint256 / uint64 are refused', () => {
  const A = terms.amount;
  it('a status that does not fit the total leaves `pending` null with the reason', async () => {
    for (const [status, total] of [[3, A], [2, A - 1n], [0, A], [1, 0n], [9, A], ['2', A]] as const) {
      const settlements = total === 0n ? [] : [{ totalPaid: total }];
      const rec = await readSettlementRecord(chain({ settlements, statusOf: [status, total, 7n] }), { factory: FACTORY, terms });
      expect(rec.pending, `${status} ${total}`).toBeNull();
      expect(rec.pendingNote, `${status} ${total}`).toMatch(/does not fit its total|unexpected shape/);
    }
    const ok = await readSettlementRecord(chain({ statusOf: [2, A, 7n] }), { factory: FACTORY, terms });
    expect(ok.pending).toBe(7n);
    expect(ok.pendingNote).toBeNull();
    expect((await readSettlementRecord(chain({ statusOf: [2n, A, 7n] }), { factory: FACTORY, terms })).pending).toBe(7n);
  });
  it('a record with a number outside the range of its type is refused', async () => {
    const tooBig = 1n << 256n;
    const tooBig64 = 1n << 64n;
    for (const record of [[tooBig, 1n, 1n, 1n], [A, tooBig64, tooBig64, 1n], [A, 1n, tooBig64, 1n], [A, 1n, 1n, tooBig64]]) {
      await expect(readSettlementRecord(chain({ record }), { factory: FACTORY, terms }), String(record)).rejects.toThrow(/outside the range/);
    }
    const rec = await readSettlementRecord(chain({ statusOf: [3, A, tooBig] }), { factory: FACTORY, terms });
    expect(rec.pending).toBeNull();
    expect(rec.pendingNote).toMatch(/outside uint256/);
  });
});

describe('R3-F14 (3): the BNB Chain reader must be a reader of chain 56', () => {
  it('the chain id is asked once per run, before anything else is read', async () => {
    const calls = newCalls();
    const r = await run(withChain({ calls }));
    expect(r.verdict.code, line(r)).toBe('PAID_ON_TIME_SHIELDED');
    expect(calls.chainId).toBe(1);
    expect((await run(withChain({ chainId: 56n }))).verdict.code).toBe('PAID_ON_TIME_SHIELDED'); // a reader that answers with a bigint
  });
  it.each([['another chain (97)', 97], ['chain 1', 1], ['a failing call', 'throw'], ['a text', '56'], ['nothing', null]])('%s: every BNB Chain check is unavailable and nothing is read from the reader', async (_l, chainId) => {
    const calls = newCalls();
    const s = withChain({ chainId, calls });
    const receipts: string[] = [];
    const inner = s.bnb.getTransactionReceipt.bind(s.bnb);
    s.bnb = { ...s.bnb, getTransactionReceipt: ((a: { hash: Hex }) => (receipts.push(a.hash), inner(a as never))) as never };
    const r = await run(s);
    expect(st(r, 'bnb-transfer'), line(r)).toBe('unavailable');
    expect(st(r, 'settlement'), line(r)).toBe('unavailable');
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(r.checks[4]!.actual).toMatch(/chain id/);
    expect(r.checks[5]!.actual).toMatch(/chain id/);
    expect(calls.contract).toEqual([]);
    expect(calls.blockReceipts).toEqual([]);
    expect(receipts).toEqual([]);
    expect(r.settlement.record).toBeNull();
  });
  it('a reader that cannot report its chain id is not read', async () => {
    const s = sources();
    const { getChainId: _dropped, ...rest } = s.bnb as BnbReader & Record<string, unknown>;
    const r = await run({ ...s, bnb: rest as unknown as BnbReader });
    expect(st(r, 'bnb-transfer'), line(r)).toBe('unavailable');
    expect(st(r, 'settlement')).toBe('unavailable');
    expect(await chainIdProblem(rest as unknown as BnbReader)).toMatch(/cannot report its chain id/);
    expect(await chainIdProblem(chain())).toBeNull();
    expect(await chainIdProblem(chain({ chainId: 97 }))).toBe('the BNB Chain reader reports chain id 97, not 56');
  });
});

describe('R3-F14 (4): constants', () => {
  it('the factory deployment salt is carried, and it is the salt of contracts/deployments/predicted.json', () => {
    const predicted = PREDICTED as unknown as { salt: Hex; saltText: string };
    expect(FACTORY_DEPLOY_SALT_TEXT).toBe('invoice-factory.v1');
    expect(FACTORY_DEPLOY_SALT_TEXT).toBe(predicted.saltText);
    expect(FACTORY_DEPLOY_SALT).toBe(predicted.salt);
  });
  it('MIN_ROUTE_ZATOSHI is the value of the SPEC table and no rule uses it: a quote below it is not refused here', () => {
    expect(MIN_ROUTE_ZATOSHI).toBe(132_000n);
    const fx = read('../fixtures/route-quote-synthetic.json') as { request: QuoteRequest; response: any };
    const res = structuredClone(fx.response);
    res.quote.amountIn = '110';
    res.quote.amountInFormatted = '0.0000011';
    const ctx = { terms: SYN_TERMS, invoiceAddress: getAddress(fx.request.recipient), now: SYN_NOW, indicativeAmountIn: 100n };
    expect(checkQuoteAgainstAddress(fx.request, res, ctx).amountInZat).toBe(110n);
  });
});

describe('R3-F14 (6): the link decoders require the pinned factory and vault implementation', () => {
  const pay = encodePayLink('https://pay.example', sampleTerms());
  const receipt = encodeReceiptLink('https://pay.example', { terms: sampleTerms(), depositAddress: DEPOSIT, zcashTxid: TXID });
  it('without them a link is not decoded', () => {
    const zero = '0x0000000000000000000000000000000000000000' as Address;
    for (const opts of [undefined, null, {}, { factory: FACTORY }, { vaultImplementation: VAULT_IMPL }, { factory: zero, vaultImplementation: VAULT_IMPL }, { factory: FACTORY, vaultImplementation: zero }, { factory: 'x', vaultImplementation: VAULT_IMPL }]) {
      expect(codeOf(() => decodePayLink(pay, opts as never)), JSON.stringify(opts)).toBe('NO_PINNED_DEPLOYMENT');
      expect(codeOf(() => decodeReceiptLink(receipt, opts as never)), JSON.stringify(opts)).toBe('NO_PINNED_DEPLOYMENT');
    }
    expect(decodePayLink(pay, PIN)).toEqual(sampleTerms());
    expect(decodeReceiptLink(receipt, PIN).zcashTxid).toBe(TXID);
  });
  it('a payee that is the pinned factory or vault implementation is refused on decode, always', () => {
    for (const payee of [FACTORY, VAULT_IMPL]) {
      const link = encodePayLink('https://pay.example', sampleTerms({ payee })); // the encoder is given no pinned addresses here
      expect(codeOf(() => decodePayLink(link, PIN))).toBe('BAD_PAYEE');
      const rl = encodeReceiptLink('https://pay.example', { terms: sampleTerms({ payee }), depositAddress: DEPOSIT, zcashTxid: TXID });
      expect(codeOf(() => decodeReceiptLink(rl, PIN))).toBe('BAD_PAYEE');
    }
  });
});

describe('R3-F14 (7): the origin of a link is https, or http on localhost, 127.0.0.1 or [::1]', () => {
  const blob = encodePayLink('https://pay.example', sampleTerms()).split('#')[1] as string;
  const good = ['https://pay.example', 'https://pay.example/', 'https://pay.example:8443/app', 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://[::1]:5173', 'https://localhost', 'HTTPS://PAY.EXAMPLE'];
  const bad = ['javascript:alert(1)', 'javascript://pay.example/%0aalert(1)', 'data:text/html,x', 'http://pay.example', 'http://localhost.evil.example', 'http://127.0.0.2', 'http://[::2]:5173', 'ftp://pay.example', 'file:///C:/x',
    '//pay.example', 'pay.example', '', 'https://user:secret@pay.example', 'https://user@pay.example', 'https://pay.example\\@evil.example', 'https://pay .example', 'https://pay.example?x=1', 'https://pay.example#x'];
  it('encodePayLink and encodeReceiptLink', () => {
    for (const origin of good) {
      expect(codeOf(() => encodePayLink(origin, sampleTerms())), origin).toBe('no error');
      expect(codeOf(() => encodeReceiptLink(origin, { terms: sampleTerms(), depositAddress: DEPOSIT, zcashTxid: TXID })), origin).toBe('no error');
    }
    for (const origin of bad) {
      expect(codeOf(() => encodePayLink(origin, sampleTerms())), origin).toBe('BAD_ORIGIN');
      expect(codeOf(() => encodeReceiptLink(origin, { terms: sampleTerms(), depositAddress: DEPOSIT, zcashTxid: TXID })), origin).toBe('BAD_ORIGIN');
    }
  });
  it('decodePayLink and decodeReceiptLink on a full link; a bare fragment has no origin to check', () => {
    for (const origin of ['https://pay.example', 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://[::1]:5173']) {
      expect(decodePayLink(`${origin}/pay#${blob}`, PIN)).toEqual(sampleTerms());
      expect(decodeReceiptLink(`${origin}/r#${blob}.${DEPOSIT}.${TXID}`, PIN).depositAddress).toBe(DEPOSIT);
    }
    for (const origin of ['javascript:alert(1)', 'http://pay.example', 'data:text/html,x', 'ftp://pay.example', 'https://user:secret@pay.example', 'http://localhost.evil.example']) {
      expect(codeOf(() => decodePayLink(`${origin}/pay#${blob}`, PIN)), origin).toBe('BAD_ORIGIN');
      expect(codeOf(() => decodeReceiptLink(`${origin}/r#${blob}.${DEPOSIT}.${TXID}`, PIN)), origin).toBe('BAD_ORIGIN');
    }
    expect(decodePayLink(`#${blob}`, PIN)).toEqual(sampleTerms());
    expect(decodePayLink(blob, PIN)).toEqual(sampleTerms());
  });
});

describe('O-1 (SPEC section 7): a receipt is settled only when the record covers it AND the last settle is not older than its last transfer', () => {
  const A = terms.amount;
  // The SIMULATED destination transfer of this receipt is in block 5000.
  it('an invoice already settled by an earlier payment; this second payment is delivered and not yet swept: AWAITING_SETTLEMENT', async () => {
    const r = await run(withChain({ settlements: [{ block: 4000n }], pending: A }));
    expect(r.settlement.record).toMatchObject({ totalPaid: A, lastSettledBlock: 4000n, settlements: 1n, pending: A });
    expect(st(r, 'bnb-transfer'), line(r)).toBe('pass');
    expect(st(r, 'settlement'), line(r)).toBe('pending');
    expect(r.checks[5]!.actual).toMatch(/last settle in block 4000, BEFORE the last transfer of this receipt \(block 5000\)/);
    expect(r.verdict.code).toBe('AWAITING_SETTLEMENT');
  });
  it('after another settle: a paid verdict with the OVERPAID flag', async () => {
    const r = await run(withChain({ settlements: [{ block: 4000n }, { block: 5001n }] }));
    expect(r.settlement.record).toMatchObject({ totalPaid: 2n * A, lastSettledBlock: 5001n, settlements: 2n });
    expect(st(r, 'settlement'), line(r)).toBe('pass');
    expect(r.verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    expect(r.verdict.flags).toContain('OVERPAID');
  });
  it('a settle in the block of the transfer itself counts; one block earlier does not', async () => {
    expect((await run(withChain({ settlements: [{ block: 5000n }] }))).verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    expect((await run(withChain({ settlements: [{ block: 4999n }] }))).verdict.code).toBe('AWAITING_SETTLEMENT');
  });
  it('with two destination transfers the LAST one decides', async () => {
    const h1 = `0x${'a1'.repeat(32)}`;
    const h2 = `0x${'b2'.repeat(32)}`;
    const txs = { [h1]: { block: 5000n, logs: [{ value: A / 2n }] }, [h2]: { block: 5010n, logs: [{ value: A / 2n }] } };
    const route = routeRec({ dest: [h2, h1] });
    expect((await run(withChain({ txs, settlements: [{ block: 5005n }] }, { route }))).verdict.code).toBe('AWAITING_SETTLEMENT');
    expect((await run(withChain({ txs, settlements: [{ block: 5010n }] }, { route }))).verdict.code).toBe('PAID_ON_TIME_SHIELDED');
  });
});
