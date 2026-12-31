// Review 4: attempts to defeat the fixes of findings R3-F1 to R3-F14, decision O-1 and the rule 9 addition, with inputs
// the tests of the fix round do not use. EVERY TEST IN THIS FILE PASSES: the rule held. The attempts that got through
// are in r4-findings.test.ts. Tests named "CHARACTERISATION" pin behaviour that follows the letter of the SPEC and that
// the orchestrator may want to decide on; they are listed in the review report.
// EVERYTHING HERE IS SIMULATED (see ./sim.ts), a SYNTHETIC route fixture or a recorded public fixture. No network.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { chainIdProblem, readDestinationTx, readSettlementHistory, readSettlementRecord, type BnbReader } from '../../src/bnb.js';
import * as entry from '../../src/index.js';
import { invoiceAddress } from '../../src/invoice.js';
import { assessRefundAddress, blockchairAddressSource, zecblockAddressSource } from '../../src/linkability.js';
import { QuoteValidationError, RouteClient, RouteError, buildQuoteRequest, checkQuoteAgainstAddress, validateQuoteResponse, type QuoteContext, type QuoteRequest, type QuoteRulesContext } from '../../src/route.js';
import { TermsError, decodePayLink, decodeReceiptLink, encodePayLink, encodeReceiptLink, hiddenCharacterIn, validateTerms, type Terms } from '../../src/terms.js';
import { NO_SIGNATURE, zcashPart, verifyReceipt, type VerifyResult } from '../two-nodes.js';
import { blockchairSource, chainsafeLightwalletdSource, sameTxFacts, txInfoProblem, zecblockSource, type ZcashSource, type ZcashTxInfo } from '../../src/zcash/sources.js';
import { parseTx } from '../../src/zcash/tx.js';
import {
  B_SETTLE, B_TRANSFER, CHANGE_T, DEPOSIT, DEST, EXPIRY, FACTORY, ID, PIN, QUOTED, REFUND_T, TERMS, TXID, T_TRANSFER, USDT, VAULT, VAULT_IMPL, actualOf, blockchairBody, honestFacts, honestWorld, jsonFetch, line,
  routeBody, setZcash, simFetch, simReader, simV5Hex, sourcesOf, statusOf, verifyWorld, zecblockBody, type World,
} from './sim.js';
import { SYN_AMOUNT_IN, SYN_NOW, SYN_TERMS } from '../helpers.js';

const A = TERMS.amount;
const fixture = (name: string): any => JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url)), 'utf8'));
const info = (over: Partial<ZcashTxInfo> = {}): ZcashTxInfo => ({ txid: TXID, version: 5, height: 3_702_800, blockTime: T_TRANSFER - 600, transparentInputs: 0, outputs: [{ address: DEPOSIT, valueZat: QUOTED }, { address: CHANGE_T, valueZat: 12_345n }], ...over });
/** A SIMULATED Zcash source. */
const src = (name: string, r: ZcashTxInfo | null | Error, operator?: string, label?: string): ZcashSource => ({
  name, ...(operator === undefined ? {} : { operator }), ...(label === undefined ? {} : { label }),
  getTx: async () => {
    if (r instanceof Error) throw r;
    return r;
  },
});
const world = (change: (w: World) => void = () => {}): World => {
  const w = honestWorld();
  change(w);
  return w;
};
const SETTLED = ['PAID_ON_TIME_SHIELDED', 'PAID_ON_TIME_SHIELDED_ONE_SOURCE', 'PAID_FROM_TRANSPARENT', 'PAID_LATE'];
/** verifyReceipt with a route source that hands the SIMULATED record over as it is (no RouteClient in between). */
const verifyDirect = (w: World, record: unknown, zcash?: ZcashSource[]): Promise<VerifyResult> =>
  verifyReceipt({ terms: w.terms, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(w, zcash), route: { status: async () => record as never } });

// ---- gRPC-web frames for a SIMULATED lightwalletd proxy ----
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
const frame = (flag: number, payload: number[]): number[] => [flag, (payload.length >>> 24) & 255, (payload.length >>> 16) & 255, (payload.length >>> 8) & 255, payload.length & 255, ...payload];
const TRAILER_OK = frame(0x80, [...new TextEncoder().encode('grpc-status: 0\r\n')]);
const hexBytes = (h: string): number[] => (h.match(/../g) ?? []).map((b) => parseInt(b, 16));
const rawTx = (hex: string, height: number): number[] => {
  const raw = hexBytes(hex);
  return [0x0a, ...varint(raw.length), ...raw, 0x10, ...varint(height)];
};
/** A SIMULATED proxy: GetTransaction answers `tx`, GetBlock answers `block` (protobuf fields given as raw bytes). */
const proxy = (tx: number[], block: number[], blockType = 'application/grpc-web+proto', asked: string[] = []): typeof fetch =>
  (async (url: unknown) => {
    const method = String(url).split('/').pop() as string;
    asked.push(method);
    const body = Uint8Array.from([...frame(0, method === 'GetTransaction' ? tx : block), ...TRAILER_OK]);
    return new Response(body as never, { status: 200, headers: { 'content-type': method === 'GetTransaction' ? 'application/grpc-web+proto' : blockType } });
  }) as unknown as typeof fetch;

/** Why the bytes are not one whole transaction, or null when they are. */
const tailProblem = (rawHex: string): string | null => {
  try {
    parseTx(rawHex);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
};

describe('R3-F1 / R3-F13 attacks: the block time and the two-hour rule', () => {
  const H = 3_702_800;
  const hex = simV5Hex(honestFacts());
  const T = T_TRANSFER - 600;
  const time = async (block: number[], type?: string): Promise<number | null | undefined> => (await chainsafeLightwalletdSource(proxy(rawTx(hex, H), block, type)).getTx(TXID))?.blockTime;
  it('SIMULATED proxy, baseline: GetBlock for the reported height gives the time', async () => {
    expect(await time([0x10, ...varint(H), 0x28, ...varint(T)])).toBe(T);
  });
  it('a block message whose LAST height field names another block is not used (protobuf: the last value wins)', async () => {
    expect(await time([0x10, ...varint(H), 0x28, ...varint(T), 0x10, ...varint(H + 1)])).toBeNull();
  });
  it('a block message whose time is not a varint (fixed 64-bit, or bytes) is not used', async () => {
    expect(await time([0x10, ...varint(H), 0x29, 1, 2, 3, 4, 0, 0, 0, 0])).toBeNull();
    expect(await time([0x10, ...varint(H), 0x2a, 2, 1, 2])).toBeNull();
  });
  it('a block time above the 32-bit range, or the height sent as bytes, is not used', async () => {
    expect(await time([0x10, ...varint(H), 0x28, ...varint(2 ** 32)])).toBeNull();
    expect(await time([0x12, 2, 1, 2, 0x28, ...varint(T)])).toBeNull();
  });
  it('a block answer served as text, as JSON or as gRPC-web-text is not used; the content type is compared without letter case', async () => {
    const ok = [0x10, ...varint(H), 0x28, ...varint(T)];
    for (const type of ['text/plain', 'application/json', 'application/grpc', '']) expect(await time(ok, type), type).toBeNull();
    expect(await time(ok, 'Application/GRPC-Web+Proto; charset=x')).toBe(T);
  });
  it('through verifyReceipt: the SIMULATED proxy as the only source gives a paid verdict only with its block time', async () => {
    const good = chainsafeLightwalletdSource(proxy(rawTx(hex, H), [0x10, ...varint(H), 0x28, ...varint(T)]));
    const r1 = await verifyWorld(world(), [good]);
    expect(r1.verdict, line(r1)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED_ONE_SOURCE', flags: ['SINGLE_ZCASH_SOURCE'] });
    const otherBlock = chainsafeLightwalletdSource(proxy(rawTx(hex, H), [0x10, ...varint(H + 7), 0x28, ...varint(T)]));
    const r2 = await verifyWorld(world(), [otherBlock]);
    expect(r2.verdict.code, line(r2)).toBe('NOT_VERIFIABLE');
    expect(statusOf(r2, 'bnb-transfer')).toBe('unavailable');
    expect(r2.verdict.reason).toContain('no Zcash source gave a block time');
  });
  it('a block time held only by a source that is NOT in use does not rescue the rule', async () => {
    // the second object is the first service again (same operator): it is not asked, and its time is not used
    const r = await verifyWorld(world(), [src('a', info({ blockTime: null }), 'op'), src('b', info({ blockTime: T }), ' OP ')]);
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
    expect(statusOf(r, 'bnb-transfer')).toBe('unavailable');
    // a third source that reports other facts is not in use either (and the sources disagree)
    const r2 = await verifyWorld(world(), [src('a', info({ blockTime: null })), src('b', info({ blockTime: null })), src('c', info({ blockTime: T, transparentInputs: 3 }))]);
    expect(r2.verdict.code, line(r2)).toBe('NOT_VERIFIABLE');
    expect(SETTLED).not.toContain(r2.verdict.code);
  });
  it('the LATEST time of the sources in use decides, also when a third agreeing source reports it', async () => {
    const r = await verifyWorld(world(), [src('a', info()), src('b', info({ blockTime: null })), src('c', info({ blockTime: T_TRANSFER + 7201 }))]);
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
    expect(statusOf(r, 'bnb-transfer')).toBe('fail');
    expect(r.verdict.reason).toMatch(/two hours/);
  });
  it('a block time given in milliseconds fails the rule; it never passes it', async () => {
    const r = await verifyWorld(world(), [src('a', info({ blockTime: (T_TRANSFER - 600) * 1000 })), src('b', info())]);
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
  });
  it('a partial payment without a block time is not stated as PARTIALLY_PAID either', async () => {
    const r = await verifyWorld(world((w) => { w.chain.txs[DEST]!.transfers = [{ value: A / 2n }]; w.chain.settles = [{ block: B_SETTLE, swept: A / 2n }]; }), [src('a', info({ blockTime: null })), src('b', info({ blockTime: null }))]);
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
  });
});

describe('R3-F2 attacks: REFUNDED is a statement about the transaction of the receipt', () => {
  const refunded = (origin: unknown[]): ((w: World) => void) => (w) => void (w.route.body = routeBody({ status: 'REFUNDED', dest: [], origin }));
  it.each([
    ['the id in upper case with 0x', [{ hash: `0x${TXID.toUpperCase()}` }]],
    ['the id among others', [{ hash: 'ee'.repeat(32) }, { hash: TXID }, { hash: 'ff'.repeat(32) }]],
  ])('listed (%s): REFUNDED', async (_l, origin) => {
    const r = await verifyWorld(world(refunded(origin)));
    expect(r.verdict, line(r)).toMatchObject({ code: 'REFUNDED', reason: null });
  });
  it.each([
    ['an empty list', []],
    ['the id inside a longer text', [{ hash: `${TXID}00` }]],
    ['the id cut by one character', [{ hash: TXID.slice(1) }]],
    ['the id reversed (the byte order of the wire)', [{ hash: (TXID.match(/../g) as string[]).reverse().join('') }]],
    ['entries that are not objects with a text hash', [TXID, { hash: 5 }, null, { txid: TXID }]],
  ])('not listed (%s): NOT_VERIFIABLE, never REFUNDED', async (_l, origin) => {
    const r = await verifyWorld(world(refunded(origin)));
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
    expect(r.verdict.reason).toMatch(/does not list this transaction/);
  });
  it('a refunded record that does not match the terms is NOT_VERIFIABLE whatever it lists', async () => {
    const r = await verifyWorld(world((w) => void (w.route.body = routeBody({ status: 'REFUNDED', dest: [], request: { amount: '1' } }))));
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
  });
});

describe('R3-F3 / R3-F10 / R3-F14 (5, 10) attacks, through the PUBLIC validateQuoteResponse', () => {
  // The SYNTHETIC quote, with ONE field changed in the request and in the echo: the recipient, which becomes the
  // invoice address of the terms below (their amount is the amount of the quote). Every other value is the fixture's.
  const fx = fixture('route-quote-synthetic.json') as { request: QuoteRequest; response: any };
  const NOW = SYN_NOW;
  const t: Terms = { ...TERMS, expiry: 1_798_761_600n };
  const invoice = invoiceAddress(t, PIN);
  const request: QuoteRequest = { ...fx.request, recipient: invoice };
  const answer = (): any => {
    const r = structuredClone(fx.response);
    r.quoteRequest.recipient = invoice;
    return r;
  };
  const ctx: QuoteContext = { terms: t, ...PIN, now: NOW, indicativeAmountIn: SYN_AMOUNT_IN };
  const codes = (req: QuoteRequest, res: unknown, c: QuoteContext): string[] => {
    try {
      validateQuoteResponse(req, res, c);
      return [];
    } catch (e) {
      if (e instanceof QuoteValidationError) return e.problems.map((p) => p.code);
      return [`threw ${(e as Error).name}: ${e instanceof RouteError ? e.code : ''}`];
    }
  };
  it('the synthetic quote with the recipient replaced by the derived invoice address validates', () => {
    expect(validateQuoteResponse(request, answer(), ctx)).toEqual({ depositAddress: 't1LFZPC9XRNnLjsSnGaW56SNdf4iGzhi4wr', amountInZat: 4321005n, amountInFormatted: '0.04321005', quoteDeadline: '2026-12-04T14:00:00.000Z' });
  });
  it('the untouched synthetic quote is refused by the public function for the recipient only (it was made for another recipient)', () => {
    expect(codes(fx.request, fx.response, ctx)).toEqual(['RECIPIENT', 'RECIPIENT']);
  });
  it('R3-F3, the reviewer cases through the public function: no indicative amount, with the real amount and with 21 million ZEC', () => {
    expect(request.dry).toBe(false);
    expect(codes(request, answer(), { ...ctx, indicativeAmountIn: undefined })).toEqual(['INDICATIVE_MISSING']);
    const huge = answer();
    huge.quote.amountIn = '2100000000000000';
    huge.quote.amountInFormatted = '21000000';
    expect(codes(request, huge, { ...ctx, indicativeAmountIn: undefined })).toEqual(['INDICATIVE_MISSING']);
    expect(codes(request, huge, ctx)).toEqual(['AMOUNT_IN_TOO_HIGH']);
  });
  it('R3-F3: an indicative amount that is not a positive bigint is a caller error, never a skipped bound', () => {
    for (const bad of [0n, -1n, 4321005, '4321005', null, NaN, {}]) expect(codes(request, answer(), { ...ctx, indicativeAmountIn: bad as never }), String(bad)).toEqual(['threw RouteError: BAD_INPUT']);
  });
  it('R3-F3: the bound in integers at its edge (110% of 3928187 is 4321005.7)', () => {
    expect(codes(request, answer(), { ...ctx, indicativeAmountIn: 3928187n })).toEqual([]);
    expect(codes(request, answer(), { ...ctx, indicativeAmountIn: 3928186n })).toEqual(['AMOUNT_IN_TOO_HIGH']);
  });
  it('R3-F3: a request whose dry flag is not a boolean is not a dry request', () => {
    for (const dry of ['true', 1, null, undefined]) {
      const got = codes({ ...request, dry: dry as never }, answer(), { ...ctx, indicativeAmountIn: undefined });
      expect(got, String(dry)).toContain('INDICATIVE_MISSING');
      expect(got, String(dry)).toContain('DRY');
    }
  });
  it('R3-F10, the reviewer cases through the public function: an expired invoice, `now` in seconds, four loose deadline forms', () => {
    const expired = { ...t, expiry: BigInt(Math.floor(NOW / 1000) - 1000) };
    const expiredInvoice = invoiceAddress(expired, PIN);
    const res = answer();
    res.quoteRequest.recipient = expiredInvoice;
    expect(codes({ ...request, recipient: expiredInvoice }, res, { ...ctx, terms: expired })).toEqual(['EXPIRED', 'DEADLINE']);
    expect(codes(request, answer(), { ...ctx, now: Math.floor(Date.parse('2027-06-01T00:00:00Z') / 1000) })).toEqual(['threw RouteError: BAD_INPUT']);
    for (const deadline of ['2027', 'December 4, 2026', '2026-12-04', '2026-12-04T14:00:00.000']) {
      const r = answer();
      r.quote.deadline = deadline;
      expect(codes(request, r, ctx), deadline).toEqual(['QUOTE_DEADLINE']);
    }
  });
  it('R3-F10: further time forms that Date.parse reads and the validator must not', () => {
    for (const deadline of ['2026-12-04T14:00:00.000z', '2026-12-04t14:00:00.000Z', '2026-12-04T14:00:00.000 Z', '2026-12-04T14:00:00,000Z', '2026-12-04T14:00:00.000+0000', '2026-12-04T14:00:00.000+00', '20261204T140000Z', '2026-12-04T4:00:00Z', '+002026-12-04T14:00:00.000Z', '2026-12-04T14:00:00.000Z\n', '2026-12-04T14:00:00.Z', '2026-12-04T14:00:00.000+24:00', Date.parse('2026-12-04T14:00:00.000Z'), ['2026-12-04T14:00:00.000Z'], true]) {
      const r = answer();
      r.quote.deadline = deadline;
      expect(codes(request, r, ctx), String(deadline)).toEqual(['QUOTE_DEADLINE']);
    }
    // a zone offset is a zone: one hour ahead of UTC names the same instant
    const off = answer();
    off.quote.deadline = '2026-12-04T15:00:00.000+01:00';
    expect(codes(request, off, ctx)).toEqual([]);
  });
  it('R3-F10: the quote deadline and the request deadline against `now`, to the millisecond', () => {
    const quoteDeadline = Date.parse('2026-12-04T14:00:00.000Z');
    expect(codes(request, answer(), { ...ctx, terms: t, now: quoteDeadline })).not.toEqual([]);
    const requestDeadline = Date.parse(request.deadline);
    expect(codes(request, answer(), { ...ctx, now: requestDeadline - 1 })).toEqual([]);
    expect(codes(request, answer(), { ...ctx, now: requestDeadline })).toEqual(['DEADLINE']);
    expect(codes(request, answer(), { ...ctx, now: new Date(requestDeadline - 1) })).toEqual([]);
  });
  it('R3-F10: `now` given in microseconds, as text, as a bigint or as an invalid Date is refused or fails every deadline; it never passes', () => {
    expect(codes(request, answer(), { ...ctx, now: NOW * 1000 })).toEqual(['EXPIRED', 'DEADLINE', 'QUOTE_DEADLINE']);
    for (const now of ['2026-12-22T03:49:12.994Z', BigInt(NOW), new Date('x'), NaN, Infinity, null, undefined, 999_999_999_999]) expect(codes(request, answer(), { ...ctx, now: now as never }), String(now)).toEqual(['threw RouteError: BAD_INPUT']);
  });
  it('R3-F10: the echoed dry flag and slippage tolerance, as other types and when missing', () => {
    for (const dry of [true, 'false', 0, null, undefined]) {
      const r = answer();
      if (dry === undefined) delete r.quoteRequest.dry;
      else r.quoteRequest.dry = dry;
      expect(codes(request, r, ctx), String(dry)).toEqual(['DRY']);
    }
    for (const slip of [101, 99, '100', 100.5, null, undefined]) {
      const r = answer();
      if (slip === undefined) delete r.quoteRequest.slippageTolerance;
      else r.quoteRequest.slippageTolerance = slip;
      expect(codes(request, r, ctx), String(slip)).toEqual(['SLIPPAGE']);
    }
  });
  it('R3-F14 (5): the invoice address is derived; nothing the caller passes moves it', () => {
    const other = '0x1111111111111111111111111111111111111111';
    // the old key, and a getter, are not read
    expect(codes(fx.request, fx.response, { ...ctx, invoiceAddress: fx.request.recipient } as never)).toEqual(['RECIPIENT', 'RECIPIENT']);
    // other pinned addresses derive another invoice address
    expect(codes(request, answer(), { ...ctx, vaultImplementation: other })).toEqual(['RECIPIENT', 'RECIPIENT']);
    // other terms derive another invoice address
    expect(codes(request, answer(), { ...ctx, terms: { ...t, salt: `0x${'00'.repeat(32)}` } })).toEqual(['RECIPIENT', 'RECIPIENT']);
    expect(codes(request, answer(), { ...ctx, terms: { ...t, reference: `${t.reference}.` } })).toEqual(['RECIPIENT', 'RECIPIENT']);
    // pinned addresses that are missing, zero or not addresses are a caller error
    for (const bad of [undefined, null, '', '0x', `0x${'00'.repeat(20)}`, 'factory', 5]) {
      expect(codes(request, answer(), { ...ctx, factory: bad as never }), String(bad)).toEqual(['threw RouteError: BAD_INPUT']);
      expect(codes(request, answer(), { ...ctx, vaultImplementation: bad as never }), String(bad)).toEqual(['threw RouteError: BAD_INPUT']);
    }
  });
  it('R3-F14 (5): buildQuoteRequest derives the same address and takes no recipient', () => {
    const built = buildQuoteRequest({ terms: t, ...PIN, refundTo: REFUND_T, dry: false, now: NOW, recipient: '0x1111111111111111111111111111111111111111', invoiceAddress: '0x1111111111111111111111111111111111111111' } as never);
    expect(built.recipient).toBe(invoice);
    expect(Object.keys(built)).toEqual(['dry', 'swapType', 'slippageTolerance', 'originAsset', 'depositType', 'destinationAsset', 'amount', 'refundTo', 'refundType', 'recipient', 'recipientType', 'deadline', 'depositMode']);
    expect(built.deadline).toBe(new Date(NOW + 2 * 3600 * 1000).toISOString());
  });
  it('the package entry exports the public validator and builder only', () => {
    const names = Object.keys(entry);
    expect(names).toContain('validateQuoteResponse');
    expect(names).toContain('buildQuoteRequest');
    for (const hidden of ['checkQuoteAgainstAddress', 'nowMsOf', 'parseIsoTime']) expect(names, hidden).not.toContain(hidden);
  });
  // Draft 4 (R4-F10): this test was the CHARACTERISATION "(not in the SPEC list of echoed fields): an echo that carries
  // routing fields the request never sent still validates". SPEC draft 4, section 6 step 5, now says: the echoed
  // request names no other routing; virtualChainRecipient, virtualChainRefundRecipient and customRecipientMsg are
  // absent or null. Rewritten by the fix round: such an echo is refused, with one problem per key.
  it('Draft 4 (R4-F10), was CHARACTERISATION (not in the SPEC list of echoed fields): an echo that names other routing is refused, one problem per key', () => {
    const r = answer();
    Object.assign(r.quoteRequest, { virtualChainRecipient: '0x1111111111111111111111111111111111111111', virtualChainRefundRecipient: 'x', customRecipientMsg: 'x', referral: 'someone' });
    expect(codes(request, r, ctx)).toEqual(['VIRTUAL_CHAIN_RECIPIENT', 'VIRTUAL_CHAIN_REFUND_RECIPIENT', 'CUSTOM_RECIPIENT_MSG']);
    for (const [key, code] of [['virtualChainRecipient', 'VIRTUAL_CHAIN_RECIPIENT'], ['virtualChainRefundRecipient', 'VIRTUAL_CHAIN_REFUND_RECIPIENT'], ['customRecipientMsg', 'CUSTOM_RECIPIENT_MSG']] as const) {
      for (const value of ['0x1111111111111111111111111111111111111111', 'x', '', 0, false, {}, []]) {
        const one = answer();
        one.quoteRequest[key] = value;
        expect(codes(request, one, ctx), `${key} ${JSON.stringify(value)}`).toEqual([code]);
      }
      // The synthetic status record echoes the two virtual-chain keys as null (test/fixtures/route-status-unfunded-synthetic.json): null and absent pass.
      const asNull = answer();
      asNull.quoteRequest[key] = null;
      expect(codes(request, asNull, ctx), `${key} null`).toEqual([]);
    }
    // referral is not in the SPEC list: a value there is still not looked at
    const referral = answer();
    referral.quoteRequest.referral = 'someone';
    expect(codes(request, referral, ctx)).toEqual([]);
  });
});

describe('R3-F4 attacks: structural comparison of two answers', () => {
  const o = (address: string | null, v: bigint): { address: string | null; valueZat: bigint } => ({ address, valueZat: v });
  it('sameTxFacts over multisets: equal lists in any order agree; any other pairing does not', () => {
    const base = [o(DEPOSIT, 5n), o(DEPOSIT, 5n), o(CHANGE_T, 1n), o(null, 0n), o(null, 9n)];
    const perms = [[4, 3, 2, 1, 0], [1, 0, 3, 2, 4], [2, 4, 0, 3, 1]];
    for (const p of perms) expect(sameTxFacts(info({ outputs: base }), info({ outputs: p.map((i) => base[i]!) }))).toBe(true);
    const others = [
      [o(DEPOSIT, 5n), o(CHANGE_T, 5n), o(CHANGE_T, 1n), o(null, 0n), o(null, 9n)], // one output moved to another address
      [o(DEPOSIT, 5n), o(DEPOSIT, 5n), o(CHANGE_T, 1n), o(null, 9n), o(null, 9n)], // one value changed
      [o(DEPOSIT, 10n), o(CHANGE_T, 1n), o(null, 0n), o(null, 9n)], // two outputs merged
      [o(DEPOSIT, 5n), o(DEPOSIT, 5n), o(CHANGE_T, 1n), o(null, 0n), o(null, 9n), o(null, 0n)], // one empty output more
      [o(DEPOSIT, 1n), o(DEPOSIT, 5n), o(CHANGE_T, 5n), o(null, 0n), o(null, 9n)], // values swapped between addresses
      [o(null, 5n), o(DEPOSIT, 5n), o(CHANGE_T, 1n), o(null, 0n), o(DEPOSIT, 9n)], // an address swapped with "no address"
    ];
    for (const x of others) {
      expect(sameTxFacts(info({ outputs: base }), info({ outputs: x })), JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? `${v}` : v))).toBe(false);
      expect(sameTxFacts(info({ outputs: x }), info({ outputs: base }))).toBe(false);
    }
  });
  it('sameTxFacts: height and transparent input count are part of it; the block time and the version are not', () => {
    expect(sameTxFacts(info(), info({ height: 3_702_801 }))).toBe(false);
    expect(sameTxFacts(info(), info({ transparentInputs: 1 }))).toBe(false);
    expect(sameTxFacts(info(), info({ blockTime: 1 }))).toBe(true);
  });
  it('through verifyReceipt: a second source that splits, merges or moves the paying output does not agree', async () => {
    for (const outputs of [
      [o(DEPOSIT, QUOTED - 1n), o(DEPOSIT, 1n), o(CHANGE_T, 12_345n)],
      [o(DEPOSIT, QUOTED + 12_345n)],
      [o(CHANGE_T, QUOTED), o(DEPOSIT, 12_345n)],
      [o(DEPOSIT, QUOTED), o(null, 12_345n)],
    ]) {
      const r = await verifyWorld(world(), [src('a', info()), src('b', info({ outputs }))]);
      expect(statusOf(r, 'zcash-b'), line(r)).toBe('fail');
      expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
    }
  });
  it('txInfoProblem: an output address is null or a mainnet t1/t3 address; look-alikes are refused', () => {
    const tm = 'tmQPjgcXaK1jEjSxoAFRDnrRFTSmL4gXTc7'; // testnet-style prefix
    for (const address of ['', ' ', DEPOSIT.toLowerCase(), `${DEPOSIT} `, ` ${DEPOSIT}`, `${DEPOSIT}\u200b`, DEPOSIT.slice(0, -1), `${DEPOSIT.slice(0, -1)}x`, tm, 't1', 'null', 0, false, undefined, {}, [DEPOSIT]]) {
      expect(txInfoProblem(info({ outputs: [{ address: address as never, valueZat: 1n }] }), TXID), String(address)).toMatch(/address/);
    }
    expect(txInfoProblem(info({ outputs: [{ address: null, valueZat: 1n }, { address: DEPOSIT, valueZat: 1n }] }), TXID)).toBeNull();
  });
  it('txInfoProblem: values and counts of the wrong kind are refused, so no comparison runs on them', () => {
    for (const bad of [{ height: 0 }, { height: 1.5 }, { height: '3702800' }, { blockTime: 0 }, { blockTime: -5 }, { transparentInputs: -1 }, { transparentInputs: 0.5 }, { transparentInputs: '0' }, { txid: TXID.toUpperCase() }, { outputs: [{ address: DEPOSIT, valueZat: 5 }] }, { outputs: [{ address: DEPOSIT, valueZat: -1n }] }, { outputs: [{ address: DEPOSIT, valueZat: 2_100_000_000_000_001n }] }, { outputs: {} }]) {
      expect(txInfoProblem(info(bad as never), TXID), JSON.stringify(bad, (_k, v) => (typeof v === 'bigint' ? `${v}` : v))).not.toBeNull();
    }
  });
});

describe('R3-F5 attacks: SINGLE_ZCASH_SOURCE and the sentence that names the sources', () => {
  it('three independent sources that agree: no flag, and the sentence names all three', async () => {
    const r = await verifyWorld(world(), [src('a', info(), 'a', 'Alpha'), src('b', info(), 'b', 'Beta'), src('c', info(), 'c', 'Gamma')]);
    expect(r.verdict, line(r)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: [] });
    expect(r.trust.zcashTxMapping).toEqual(['a', 'b', 'c']);
    expect(r.trust.statement).toMatch(/^Zcash details on this page come from Alpha, Beta and Gamma, public services run by others/);
  });
  it('the first source does not know the transaction, the second reports it: one source in use, flag set, sentence says who', async () => {
    const r = await verifyWorld(world(), [src('a', null, 'a', 'Alpha'), src('b', info(), 'b', 'Beta')]);
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
    expect(r.verdict.flags).toEqual(['SINGLE_ZCASH_SOURCE']);
    expect(r.trust.zcashTxMapping).toEqual(['b']);
    expect(zcashPart(r.trust.statement)).toBe('Beta reports the transaction as mined; Alpha answered and does not, so the Zcash payment is not confirmed by a second source.');
  });
  it('two agree and a third reports other facts: no SINGLE flag, and the sentence says that they differ', async () => {
    const r = await verifyWorld(world(), [src('a', info(), 'a', 'Alpha'), src('b', info(), 'b', 'Beta'), src('c', info({ transparentInputs: 1 }), 'c', 'Gamma')]);
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
    expect(r.verdict.flags).toEqual(['FUNDED_FROM_TRANSPARENT']);
    expect(r.trust.statement).toMatch(/Alpha and Beta and Gamma answered and report different details/);
  });
  it('the flag is counted from the sources in use, whatever the other checks say (six unrelated failures)', async () => {
    const changes: Array<(w: World) => void> = [
      (w) => void (w.route = { http: 500, body: {} }),
      (w) => void (w.route.body = routeBody({ status: 'FAILED' })),
      (w) => void (w.route.body = routeBody({ quote: { amountIn: '0' } })),
      (w) => void (w.chain.chainId = 1),
      (w) => void (w.chain.record = 'throw'),
      (w) => void (w.chain.txs[DEST]!.status = 'reverted'),
    ];
    for (const c of changes) {
      const two = await verifyWorld(world(c));
      expect(two.verdict.flags, line(two)).not.toContain('SINGLE_ZCASH_SOURCE');
      expect(two.trust.zcashTxMapping).toEqual(['zecblock', 'blockchair']);
      const one = await verifyWorld(world((w) => { c(w); w.blockchair = { http: 500, body: {} }; }));
      expect(one.verdict.flags, line(one)).toContain('SINGLE_ZCASH_SOURCE');
      expect(zcashPart(one.trust.statement)).toBe('Only ZecBlock answered, so the Zcash payment is not confirmed by a second source.');
    }
  });
  it('no source reports the transaction as mined: nothing is in use, no flag, and the sentence says so', async () => {
    const r = await verifyWorld(world(), [src('a', info({ height: null, blockTime: null })), src('b', null)]);
    expect(r.verdict.flags).toEqual([]);
    expect([r.trust.zcashTxMapping, zcashPart(r.trust.statement)]).toEqual([[], 'No Zcash source confirmed the transaction.']);
  });
});

describe('R3-F6 attacks: one service under two spellings is one source', () => {
  const one = async (zcash: ZcashSource[]): Promise<void> => {
    const r = await verifyWorld(world(), zcash);
    expect(statusOf(r, 'zcash-b'), line(r)).toBe('unavailable');
    expect(r.verdict, line(r)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED_ONE_SOURCE', flags: ['SINGLE_ZCASH_SOURCE'] });
    expect(r.trust.zcashTxMapping).toHaveLength(1);
  };
  it('letter case, spaces, tabs, line ends and a no-break space around the name', async () => {
    for (const second of ['ZECBLOCK', ' zecblock', 'zecblock\t', 'ZecBlock\r\n', '\u00a0zecblock\u00a0']) await one([src('zecblock', info()), src(second, info())]);
  });
  it('the operator of one is the name of the other; an empty or blank operator falls back to the name', async () => {
    await one([src('zec.rocks', info()), src('chainsafe', info(), ' ZEC.Rocks ')]);
    await one([src('chainsafe', info(), 'zec.rocks'), src('zec.rocks', info())]);
    await one([src('a', info(), ''), src('A', info(), '   ')]);
    await one([src('a', info(), 'x'), src('b', info(), 'X'), src('c', info(), ' x ')]);
  });
  it('the same object three times; the built-in ChainSafe proxy next to a lightwalletd source at zec.rocks', async () => {
    const s = src('only', info());
    await one([s, s, s]);
    await one([src('lightwalletd', info(), 'zec.rocks'), { ...chainsafeLightwalletdSource(jsonFetch({})), getTx: async () => info() }]);
  });
  it('a source whose name is not text, or that has no getTx, is not a source', async () => {
    await one([src('a', info()), { name: 5, getTx: async () => info() } as never, { name: 'b' } as never, null as never]);
  });
  it('two names and two operators stay two sources', async () => {
    const r = await verifyWorld(world(), [src('zecblock', info(), 'zecblock'), src('blockchair', info(), 'blockchair')]);
    expect(r.verdict, line(r)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: [] });
  });
});

describe('R3-F7 attacks and the rule 9 addition: settlement history (SIMULATED chain)', () => {
  const settles = (n: number, each = 1n, step = 2n): Array<{ block: bigint; swept: bigint }> => Array.from({ length: n }, (_x, i) => ({ block: B_SETTLE + BigInt(i) * step, swept: each }));
  const read = async (w: World, over: Partial<Parameters<typeof readSettlementHistory>[1]> = {}) => {
    const reader = simReader(w.chain);
    const record = await readSettlementRecord(reader, { factory: FACTORY, terms: TERMS });
    return { record, h: await readSettlementHistory(reader, { factory: FACTORY, invoiceId: ID, record, ...over }) };
  };
  /** A reader whose block receipts are rewritten by `edit` (an RPC that lies about logs). */
  const lying = (w: World, edit: (block: bigint, logs: any[]) => any[]): BnbReader => {
    const reader = simReader(w.chain) as any;
    const orig = reader.getBlockReceipts;
    reader.getBlockReceipts = async (a: { blockNumber: bigint }) => {
      const receipts = await orig(a);
      return [{ blockNumber: a.blockNumber, logs: edit(a.blockNumber, receipts.flatMap((rc: any) => rc.logs)) }];
    };
    return reader as BnbReader;
  };
  it('25 settles in 25 blocks: complete, 25 blocks read, no extra read', async () => {
    const w = world((x) => void (x.chain.settles = settles(25)));
    const { h } = await read(w);
    expect(h).toMatchObject({ status: 'complete', reason: null, blocksRead: 25 });
    expect(h.events).toHaveLength(25);
  });
  it('26 settles in 26 blocks: the walk stops at 25, the block of the first settlement is read as well, the history stays partial', async () => {
    const w = world((x) => void (x.chain.settles = settles(26)));
    const { h } = await read(w);
    expect(h.status).toBe('partial');
    expect(h.blocksRead).toBe(26);
    expect(h.events).toHaveLength(26);
    expect(h.events[0]).toMatchObject({ previousSettledBlock: 0n, blockNumber: B_SETTLE });
    expect(h.reason).toMatch(/stopped after 25 blocks/);
  });
  it('200 settles: 26 blocks read, the first settlement and the newest 25 are shown, oldest first', async () => {
    const w = world((x) => void (x.chain.settles = settles(200)));
    const { h, record } = await read(w);
    expect(record.settlements).toBe(200n);
    expect(h.status).toBe('partial');
    expect(h.blocksRead).toBe(26);
    expect(h.events.map((e) => e.totalPaid)).toEqual([1n, ...Array.from({ length: 25 }, (_x, i) => BigInt(176 + i))]);
    expect(h.events[0]!.previousSettledBlock).toBe(0n);
    expect(w.chain.calls.filter((c) => c.startsWith('blockReceipts')).length).toBe(26);
  });
  it('the first settlement shares its block with the second: both are shown at the bound', async () => {
    const w = world((x) => void (x.chain.settles = [{ block: B_SETTLE, swept: 1n }, { block: B_SETTLE, swept: 2n }, ...settles(30).map((s) => ({ block: s.block + 10n, swept: 1n }))]));
    const { h } = await read(w);
    expect(h.status).toBe('partial');
    expect(h.events.slice(0, 2).map((e) => [e.previousSettledBlock, e.totalPaid])).toEqual([[0n, 1n], [B_SETTLE, 3n]]);
  });
  it('at the bound, a record that names no first block (or a first block above the walk) reads nothing more', async () => {
    const w = world((x) => void (x.chain.settles = settles(40)));
    const reader = simReader(w.chain);
    const record = await readSettlementRecord(reader, { factory: FACTORY, terms: TERMS });
    const without = await readSettlementHistory(reader, { factory: FACTORY, invoiceId: ID, record: { totalPaid: record.totalPaid, lastSettledBlock: record.lastSettledBlock, settlements: record.settlements } });
    expect(without).toMatchObject({ status: 'partial', blocksRead: 25 });
    const above = await readSettlementHistory(reader, { factory: FACTORY, invoiceId: ID, record: { ...record, firstSettledBlock: record.lastSettledBlock + 1n } });
    expect(above).toMatchObject({ status: 'partial', blocksRead: 25 });
  });
  it('at the bound, a first block the RPC cannot serve is said to be unreadable', async () => {
    const w = world((x) => void (x.chain.settles = settles(40)));
    const reader = simReader(w.chain) as any;
    const orig = reader.getBlockReceipts;
    reader.getBlockReceipts = async (a: { blockNumber: bigint }) => {
      if (a.blockNumber === B_SETTLE) throw new Error('SIMULATED pruned block');
      return orig(a);
    };
    const record = await readSettlementRecord(reader, { factory: FACTORY, terms: TERMS });
    const h = await readSettlementHistory(reader, { factory: FACTORY, invoiceId: ID, record });
    expect(h.status).toBe('partial');
    expect(h.events).toHaveLength(25);
    expect(h.reason).toMatch(/the block of the first settlement \(60000105\) could not be read/);
  });
  it('through verifyReceipt: the length of the chain never changes the verdict, only the flag', async () => {
    for (const n of [0, 24, 25, 60]) {
      const r = await verifyWorld(world((w) => void w.chain.settles.push(...settles(n).map((s) => ({ block: s.block + 10n, swept: 1n })))));
      expect(r.verdict.code, line(r)).toBe('PAID_ON_TIME_SHIELDED');
      expect(r.verdict.flags).toEqual([...(n > 0 ? ['OVERPAID'] : []), ...(n >= 25 ? ['HISTORY_INCOMPLETE'] : [])]);
    }
  });
  it('a record whose total or count does not fit the events that were read is not complete (total 9 against 8 swept; 3 settlements against 2 events)', async () => {
    const w = world((x) => void (x.chain.settles = [{ block: B_SETTLE, swept: 3n }, { block: B_SETTLE + 4n, swept: 5n }]));
    const honest = await read(w);
    expect(honest.h).toMatchObject({ status: 'complete', reason: null });
    expect(honest.h.events.map((e) => [e.amountSwept, e.totalPaid])).toEqual([[3n, 3n], [5n, 8n]]);
    const reader = simReader(w.chain);
    const total = await readSettlementHistory(reader, { factory: FACTORY, invoiceId: ID, record: { ...honest.record, totalPaid: 9n } });
    expect(total.status).not.toBe('complete');
    expect(total.reason).toBeTruthy();
    const count = await readSettlementHistory(reader, { factory: FACTORY, invoiceId: ID, record: { ...honest.record, settlements: 3n } });
    expect(count.status).not.toBe('complete');
    expect(count.reason).toBeTruthy();
  });
  it('an RPC that drops the first event, repeats the last one, or serves a removed log: never complete', async () => {
    const w = world((x) => void (x.chain.settles = settles(3, 4n)));
    const record = await readSettlementRecord(simReader(w.chain), { factory: FACTORY, terms: TERMS });
    const cases: Array<[string, (block: bigint, logs: any[]) => any[]]> = [
      ['the first block serves nothing', (b, logs) => (b === B_SETTLE ? [] : logs)],
      ['the last log twice under another log index', (b, logs) => (b === B_SETTLE + 4n ? [...logs, { ...logs[0], logIndex: 99 }] : logs)],
      ['the last log twice under another transaction hash', (b, logs) => (b === B_SETTLE + 4n ? [...logs, { ...logs[0], transactionHash: `0x${'77'.repeat(32)}` }] : logs)],
      ['the middle log marked removed', (b, logs) => (b === B_SETTLE + 2n ? logs.map((l: any) => ({ ...l, removed: true })) : logs)],
      ['the middle log from another contract', (b, logs) => (b === B_SETTLE + 2n ? logs.map((l: any) => ({ ...l, address: USDT })) : logs)],
      ['the middle log says it sits in another block', (b, logs) => (b === B_SETTLE + 2n ? logs.map((l: any) => ({ ...l, blockNumber: b + 1n })) : logs)],
    ];
    for (const [name, edit] of cases) {
      const h = await readSettlementHistory(lying(w, edit), { factory: FACTORY, invoiceId: ID, record });
      expect(h.status, name).not.toBe('complete');
      expect(h.reason, name).toBeTruthy();
    }
  });
  it('a log transaction hash is passed on only as 0x + 64 lowercase hex', async () => {
    const w = world();
    const record = await readSettlementRecord(simReader(w.chain), { factory: FACTORY, terms: TERMS });
    for (const [hash, kept] of [[`0x${'ab'.repeat(32)}`, true], [`0x${'AB'.repeat(32)}`, false], ['ab'.repeat(32), false], [`0x${'ab'.repeat(31)}`, false], [`0x${'ab'.repeat(32)}?x=1`, false], [`0x${'ab'.repeat(32)}\n`, false], [5, false], [null, false]] as const) {
      const h = await readSettlementHistory(lying(w, (_b, logs) => logs.map((l: any) => ({ ...l, transactionHash: hash }))), { factory: FACTORY, invoiceId: ID, record });
      expect(h.events[0]!.txHash, String(hash)).toBe(kept ? hash : null);
    }
    // and the link of the settlement check falls back to the factory page
    const r = await verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(w), bnb: lying(w, (_b, logs) => logs.map((l: any) => ({ ...l, transactionHash: 'javascript:alert(1)' }))) });
    expect(r.checks[5]!.url).toBe(`https://bscscan.com/address/${FACTORY}`);
    expect(r.verdict.code).toBe('PAID_ON_TIME_SHIELDED');
  });
});

describe('R3-F8 / R3-F14 (9) attacks: one answer must agree with itself (SIMULATED answers)', () => {
  const bc = (edit: (b: any) => void): Promise<ZcashTxInfo | null> => {
    const b = blockchairBody(TXID, honestFacts());
    edit(b);
    return blockchairSource(jsonFetch(b)).getTx(TXID);
  };
  const zb = (edit: (b: any) => void, facts = honestFacts()): Promise<ZcashTxInfo | null> => {
    const b = zecblockBody(TXID, facts);
    edit(b);
    return zecblockSource(jsonFetch(b)).getTx(TXID);
  };
  it('the SIMULATED consistent answers are read by both sources and agree', async () => {
    const a = (await zb(() => {})) as ZcashTxInfo;
    const b = (await bc(() => {})) as ZcashTxInfo;
    expect(a).toMatchObject({ txid: TXID, version: 5, height: 3_702_800, blockTime: T_TRANSFER - 600, transparentInputs: 0, idCheckedFromBytes: true });
    expect(sameTxFacts(a, b)).toBe(true);
    expect(b.blockTime).toBe(T_TRANSFER - 600);
  });
  it('Blockchair: counts that contradict the lists, in both directions', async () => {
    await expect(bc((b) => void (b.data[TXID].transaction.input_count = 1))).rejects.toThrow(/input_count/);
    await expect(bc((b) => void b.data[TXID].inputs.push({ recipient: REFUND_T, value: 1 }))).rejects.toThrow(/input_count/);
    await expect(bc((b) => void (b.data[TXID].transaction.output_count = 1))).rejects.toThrow(/output_count/);
    await expect(bc((b) => void b.data[TXID].outputs.pop())).rejects.toThrow(/output_count/);
    await expect(bc((b) => void delete b.data[TXID].inputs)).rejects.toThrow();
    await expect(bc((b) => void (b.data[TXID].inputs = {}))).rejects.toThrow();
    await expect(bc((b) => void delete b.data[TXID].transaction.input_count)).rejects.toThrow();
    await expect(bc((b) => void (b.data[TXID].transaction.input_count = '0'))).rejects.toThrow();
  });
  it('Blockchair: an output or the transaction itself that names another id', async () => {
    await expect(bc((b) => void (b.data[TXID].outputs[1].transaction_hash = TXID.toUpperCase()))).rejects.toThrow(/another transaction/);
    await expect(bc((b) => void (b.data[TXID].transaction.hash = 'ee'.repeat(32)))).rejects.toThrow(/another transaction/);
    // the entry of another id is not the entry asked for: the transaction is unknown, not "found"
    expect(await bc((b) => { b.data['ee'.repeat(32)] = b.data[TXID]; delete b.data[TXID]; })).toBeNull();
  });
  it('Blockchair: its own status code other than 200 is a failure of the source, whatever the data says', async () => {
    for (const code of [430, 402, 500, '200', 0, null]) {
      await expect(bc((b) => void (b.context.code = code)), String(code)).rejects.toThrow(/status code/);
      await expect(blockchairSource(jsonFetch({ data: null, context: { code } })).getTx(TXID), String(code)).rejects.toThrow(/status code/);
      await expect(blockchairSource(jsonFetch({ data: [], context: { code } })).getTx(TXID), String(code)).rejects.toThrow(/status code/);
    }
    expect(await blockchairSource(jsonFetch({ data: [], context: { code: 200 } })).getTx(TXID)).toBeNull();
  });
  it('Blockchair: values and heights of the wrong kind', async () => {
    for (const value of [1.5, -1, '1.5', '-1', '0x10', null, true, 2_100_000_000_000_001]) await expect(bc((b) => void (b.data[TXID].outputs[0].value = value)), String(value)).rejects.toThrow();
    for (const block of [0, 1.5, '3702800', -2, {}]) await expect(bc((b) => void (b.data[TXID].transaction.block_id = block)), String(block)).rejects.toThrow();
    expect((await bc((b) => void (b.data[TXID].transaction.block_id = -1)))?.height).toBeNull();
  });
  it('ZecBlock: decoded fields that contradict the bytes, one at a time', async () => {
    await expect(zb((b) => void (b.data.decoded.vout[0].valueZat += 1))).rejects.toThrow(/another value/);
    await expect(zb((b) => void (b.data.decoded.vout[0].valueZat = String(Number(QUOTED) + 1)))).rejects.toThrow(/another value/);
    await expect(zb((b) => void (b.data.decoded.vout[0].scriptPubKey.addresses = [CHANGE_T]))).rejects.toThrow(/another address/);
    await expect(zb((b) => void (b.data.decoded.vout[0].scriptPubKey.addresses = []))).rejects.toThrow(/another address/);
    await expect(zb((b) => void (b.data.decoded.vout[0].scriptPubKey.addresses = [DEPOSIT, CHANGE_T]))).rejects.toThrow(/another address/);
    await expect(zb((b) => void (b.data.decoded.vout[0].scriptPubKey.addresses = DEPOSIT))).rejects.toThrow();
    await expect(zb((b) => void (b.data.decoded.vout[0].scriptPubKey.hex = b.data.decoded.vout[1].scriptPubKey.hex))).rejects.toThrow(/another script/);
    await expect(zb((b) => void b.data.decoded.vout.reverse())).rejects.toThrow();
    await expect(zb((b) => void b.data.decoded.vout.pop())).rejects.toThrow(/decoded outputs/);
    await expect(zb((b) => void b.data.decoded.vin.push({}))).rejects.toThrow(/decoded inputs/);
    await expect(zb((b) => void (b.data.decoded.version = 4))).rejects.toThrow(/version/);
    await expect(zb((b) => void (b.data.decoded.hex = `${b.data.decoded.hex}00`))).rejects.toThrow(/other bytes/);
    await expect(zb((b) => void (b.data.decoded.txid = 'ee'.repeat(32)))).rejects.toThrow(/another transaction/);
    await expect(zb((b) => void (b.data.txid = 'ee'.repeat(32)))).rejects.toThrow(/another transaction/);
    await expect(zb((b) => void (b.meta.network = 'testnet'))).rejects.toThrow(/mainnet/);
  });
  it('ZecBlock: a mined answer must say that its block is in the main chain, with a height and a block time', async () => {
    await expect(zb((b) => void delete b.data.decoded.in_active_chain)).rejects.toThrow(/main chain/);
    await expect(zb((b) => void (b.data.decoded.in_active_chain = 'true'))).rejects.toThrow(/main chain/);
    await expect(zb((b) => void (b.data.decoded.blocktime = null))).rejects.toThrow(/block time/);
    await expect(zb((b) => void (b.data.decoded.blocktime = '1799995800'))).rejects.toThrow(/block time/);
    await expect(zb((b) => void (b.data.decoded.height = 0))).rejects.toThrow(/height/);
    // a block that is not in the main chain is "not mined"
    expect((await zb((b) => void (b.data.decoded.in_active_chain = false)))?.height).toBeNull();
  });
  it('version 5 bytes (SIMULATED): every cut of 1 to 400 bytes from the end and every added byte is refused', () => {
    const hex = simV5Hex(honestFacts());
    expect(tailProblem(hex)).toBeNull();
    const total = hex.length / 2;
    let refused = 0;
    for (let cut = 1; cut <= 400; cut++) {
      const shorter = hex.slice(0, (total - cut) * 2);
      let problem: string | null;
      try {
        problem = tailProblem(shorter);
      } catch (e) {
        problem = (e as Error).message;
      }
      if (problem !== null) refused++;
    }
    expect(refused).toBe(400);
    for (const extra of ['00', 'ff', '0000000000']) expect(tailProblem(`${hex}${extra}`)).toMatch(/follow the end/);
  });
  it('version 5 bytes whose counts do not fit their length are refused by the ZecBlock source', async () => {
    const two = simV5Hex(honestFacts());
    const one = simV5Hex({ ...honestFacts(), orchardActions: 1 });
    // the bytes of a transaction with two actions, with the count byte changed to one (and the reverse)
    const at = two.length - (2 * 820 + 41 + 5 + 2 * 64 + 64) * 2 - 2;
    expect(two.slice(at, at + 2)).toBe('02');
    const lying2 = `${two.slice(0, at)}01${two.slice(at + 2)}`;
    await expect(zb((b) => { b.data.hex = lying2; b.data.decoded.hex = lying2; })).rejects.toThrow(/not usable/);
    const at1 = one.length - (820 + 41 + 5 + 64 + 64) * 2 - 2;
    expect(one.slice(at1, at1 + 2)).toBe('01');
    const lying1 = `${one.slice(0, at1)}02${one.slice(at1 + 2)}`;
    await expect(zb((b) => { b.data.hex = lying1; b.data.decoded.hex = lying1; })).rejects.toThrow(/not usable/);
  });
  it('the recorded real v5 and v6 transactions still pass the length check untouched', () => {
    const txs = fixture('zcash-tx.json') as Array<{ label: string; version: number; rawHex: string }>;
    expect(txs.length).toBeGreaterThanOrEqual(3);
    for (const t of txs) expect(tailProblem(t.rawHex), t.label).toBeNull();
    const v5 = txs.find((t) => t.version === 5)!;
    expect(tailProblem(v5.rawHex.slice(0, -2))).toMatch(/truncated/);
  });
  it('ChainSafe (SIMULATED proxy): the transaction answer must be gRPC-web by its content type', async () => {
    const hex = simV5Hex(honestFacts());
    const body = Uint8Array.from([...frame(0, rawTx(hex, 3_702_800)), ...TRAILER_OK]);
    for (const type of ['text/html', 'application/json', 'application/octet-stream', 'application/grpc+proto', '', ' text/html; application/grpc-web']) {
      const f = (async () => new Response(body as never, { status: 200, headers: type === '' ? {} : { 'content-type': type } })) as unknown as typeof fetch;
      await expect(chainsafeLightwalletdSource(f).getTx(TXID), type).rejects.toThrow(/not gRPC-web/);
    }
  });
});

describe('R3-F9 attacks: linkability (SIMULATED answers in the shape of the recorded ones)', () => {
  const unusedFx = fixture('spike05-cipherscan-address-unused.json').body;
  const usedFx = fixture('spike05-cipherscan-address-used.json').body;
  const ADDR = unusedFx.data.address as string;
  const zb = async (edit: (b: any) => void, status = 200): Promise<string> => {
    const b = structuredClone(unusedFx);
    edit(b);
    return (await zecblockAddressSource(jsonFetch(b, status)).lookup(ADDR)).outcome;
  };
  it('the recorded real answers: unused is NO_HISTORY_SEEN, used is HAS_HISTORY with its count', async () => {
    expect(await zb(() => {})).toBe('NO_HISTORY_SEEN');
    const used = await zecblockAddressSource(jsonFetch(usedFx)).lookup(usedFx.data.address);
    expect(used).toMatchObject({ outcome: 'HAS_HISTORY', txCount: 4, source: 'zecblock' });
  });
  it('ZecBlock: every single field of the recorded USED answer, put alone into the unused one, shows use or blocks "no history"', async () => {
    const d = usedFx.data as Record<string, unknown>;
    const seen: Record<string, string> = {};
    for (const k of Object.keys(d)) {
      if (k === 'address' || k === 'pagination') continue;
      seen[k] = await zb((b) => void (b.data[k] = d[k]));
    }
    for (const k of Object.keys(usedFx.data.pagination)) seen[`pagination.${k}`] = await zb((b) => void (b.data.pagination[k] = usedFx.data.pagination[k]));
    const lets = Object.entries(seen).filter(([, v]) => v === 'NO_HISTORY_SEEN').map(([k]) => k).sort();
    // fields of the used answer that carry the same value in an unused one, or say nothing about use
    expect(lets).toEqual(['pagination.hasNext', 'pagination.hasPrev', 'pagination.lastCursor', 'pagination.limit', 'pagination.nextCursor', 'pagination.page', 'pagination.prevCursor', 'pagination.snapshotHeight', 'totalSent', 'totalSentZat']);
    for (const k of ['balance', 'balanceZat', 'totalReceived', 'totalReceivedZat', 'txCount', 'firstSeen', 'lastSeen', 'firstFunding', 'transactions', 'pagination.total', 'pagination.totalPages']) expect(seen[k], k).toBe('HAS_HISTORY');
  });
  it('ZecBlock: values that are neither empty nor readable never give "no history"', async () => {
    for (const edit of [
      (b: any) => (b.data.txCount = '0'), (b: any) => (b.data.txCount = null), (b: any) => (b.data.txCount = -1), (b: any) => (b.data.txCount = 0.5), (b: any) => delete b.data.txCount,
      (b: any) => (b.data.transactions = null), (b: any) => delete b.data.transactions, (b: any) => (b.data.transactions = {}),
      (b: any) => (b.data.totalReceived = 'none'), (b: any) => (b.data.totalReceived = null), (b: any) => delete b.data.totalReceived, (b: any) => (b.data.balance = null), (b: any) => (b.data.balance = '-0'),
      (b: any) => (b.data.type = 'shielded'), (b: any) => delete b.data.type, (b: any) => (b.data.address = ADDR.toLowerCase()),
      (b: any) => (b.data.somethingNew = 'value'), (b: any) => (b.data.somethingNew = 1), (b: any) => (b.data.somethingNew = [0]), (b: any) => (b.data.somethingNew = { deep: { deeper: true } }),
      (b: any) => (b.meta.network = 'testnet'), (b: any) => delete b.meta.network, (b: any) => delete b.meta,
      (b: any) => (b.meta.indexedHeight = 3_701_999), (b: any) => (b.meta.indexedHeight = '3702722'), (b: any) => delete b.meta.indexedHeight,
      (b: any) => (b.meta.freshness = 'stale'), (b: any) => (b.meta.freshness = { status: 'STALE' }), (b: any) => (b.meta.cache = { status: 'stale-while-revalidate' }), (b: any) => (b.meta.cache = { stale: true }),
    ]) {
      const out = await zb(edit);
      expect(out, edit.toString()).not.toBe('NO_HISTORY_SEEN');
    }
  });
  it('ZecBlock: only HTTP 200 is an answer; an index exactly at the floor is current, one below is not', async () => {
    for (const status of [201, 203, 206, 304, 404, 429, 500]) expect(await zb(() => {}, status), String(status)).toBe('COULD_NOT_CHECK');
    expect(await zb((b) => void (b.meta.indexedHeight = 3_702_000))).toBe('NO_HISTORY_SEEN');
    expect(await zb((b) => void (b.meta.indexedHeight = 3_701_999))).toBe('COULD_NOT_CHECK');
    const tighter = await zecblockAddressSource(jsonFetch(unusedFx), { minIndexedHeight: 3_702_723 }).lookup(ADDR);
    expect(tighter.outcome).toBe('COULD_NOT_CHECK');
  });
  const bcBody = (over: Record<string, unknown> = {}, context: Record<string, unknown> = { code: 200, state: 3_702_527 }, extra: Record<string, unknown> = {}): unknown => ({
    data: { [ADDR]: { address: { type: null, script_hex: '', balance: 0, received: 0, spent: 0, output_count: 0, unspent_output_count: 0, first_seen_receiving: null, last_seen_receiving: null, first_seen_spending: null, last_seen_spending: null, scripthash_type: null, transaction_count: 0, ...over }, transactions: [], utxo: [], ...extra } },
    context,
  });
  const bc = async (body: unknown, status = 200): Promise<string> => (await blockchairAddressSource(jsonFetch(body, status)).lookup(ADDR)).outcome;
  it('Blockchair: every history field of the recorded real answer of a USED address shows use on its own', async () => {
    const real = fixture('../review/fixtures/blockchair-address-real.json').response.data.t1SmWZNNQBAAKCz45GwLbwhboGYNrHVpVJv.address as Record<string, unknown>;
    expect(await bc(bcBody())).toBe('NO_HISTORY_SEEN');
    for (const k of ['balance', 'received', 'output_count', 'unspent_output_count', 'first_seen_receiving', 'last_seen_receiving', 'last_seen_spending']) expect(await bc(bcBody({ [k]: real[k] })), k).toBe('HAS_HISTORY');
    for (const extra of [{ transactions: ['ab'.repeat(32)] }, { utxo: [{ value: 1 }] }]) expect(await bc(bcBody({}, undefined, extra))).toBe('HAS_HISTORY');
  });
  it('Blockchair: the status code of the service, the index height and unreadable values', async () => {
    for (const context of [{ code: '200', state: 3_702_527 }, { code: 430, state: 3_702_527 }, { state: 3_702_527 }, { code: 200 }, { code: 200, state: '3702527' }, { code: 200, state: 3_701_999 }]) expect(await bc(bcBody({}, context)), JSON.stringify(context)).toBe('COULD_NOT_CHECK');
    for (const over of [{ received: '0' }, { output_count: null }, { output_count: '0' }, { received: null }, { transaction_count: -1 }, { somethingNew: 'x' }, { balance: 'n/a' }]) expect(await bc(bcBody(over)), JSON.stringify(over)).not.toBe('NO_HISTORY_SEEN');
    for (const status of [202, 430, 500]) expect(await bc(bcBody(), status)).toBe('COULD_NOT_CHECK');
    // an answer that carries the entry of another address
    expect(await bc({ data: { [REFUND_T]: (bcBody() as any).data[ADDR] }, context: { code: 200, state: 3_702_527 } })).toBe('COULD_NOT_CHECK');
  });
  it('assessRefundAddress: "could not check" is never turned into "no history", and the next source is asked', async () => {
    const asked: string[] = [];
    const f = (async (url: unknown) => {
      asked.push(String(url));
      if (String(url).includes('zecblock')) return new Response('{}', { status: 503 });
      return new Response(JSON.stringify(bcBody({}, { code: 430 })), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await assessRefundAddress(ADDR, f);
    expect(r).toMatchObject({ outcome: 'COULD_NOT_CHECK', hasHistory: null, source: null, txCount: null });
    expect(r.answers.map((a) => [a.source, a.outcome])).toEqual([['zecblock', 'COULD_NOT_CHECK'], ['blockchair', 'COULD_NOT_CHECK']]);
    expect(asked).toHaveLength(2);
    await expect(assessRefundAddress('t1notAnAddress', f)).rejects.toThrow(/not a mainnet transparent address/);
    // a source object that answers nonsense is "could not check"
    const odd = await assessRefundAddress(ADDR, { sources: [{ name: 'odd', lookup: async () => ({ outcome: 'NO_HISTORY' }) as never }, { name: 'odd2', lookup: async () => null as never }] });
    expect(odd.outcome).toBe('COULD_NOT_CHECK');
  });
});

describe('R3-F11 attacks: destination entries (the SIMULATED record handed to verifyReceipt as it is)', () => {
  const direct = (dest: unknown): Promise<VerifyResult> => {
    const w = world();
    return verifyDirect(w, routeBody({ dest })).then((r) => {
      // nothing is read from the chain for a record that lists an unreadable entry
      if (statusOf(r, 'bnb-transfer') === 'unavailable') expect(w.chain.calls.filter((c) => c.startsWith('receipt')), line(r)).toEqual([]);
      return r;
    });
  };
  it('spellings of the one hash that are the same hash: one read, paid', async () => {
    const h = DEST.slice(2);
    for (const spelling of [`0x${h}`, `0X${h.toUpperCase()}`, h, h.toUpperCase(), `\t0x${h}\r\n`, `\u00a0${h}\u00a0`, `\ufeff0x${h}`, `\u2003${h}`]) {
      const w = world();
      const r = await verifyDirect(w, routeBody({ dest: [{ hash: spelling }, { hash: DEST }] }));
      expect(r.verdict.code, `${JSON.stringify(spelling)} ${line(r)}`).toBe('PAID_ON_TIME_SHIELDED');
      expect(w.chain.calls.filter((c) => c.startsWith('receipt'))).toEqual([`receipt ${DEST}`]);
    }
  });
  it.each([
    ['a zero-width space in front', `\u200b${DEST}`],
    ['a zero-width joiner inside', `${DEST.slice(0, 10)}\u200d${DEST.slice(10)}`],
    ['one character short', DEST.slice(0, -1)],
    ['one character long', `${DEST}0`],
    ['a letter that is no hex digit', `${DEST.slice(0, -1)}g`],
    ['a full-width digit', `${DEST.slice(0, -1)}\uff10`],
    ['0x twice', `0x${DEST}`],
    ['a space inside', `${DEST.slice(0, 20)} ${DEST.slice(20)}`],
    ['an explorer link', `https://bscscan.com/tx/${DEST}`],
    ['the empty text', ''],
    ['a number', 12345],
    ['a list', [DEST]],
    ['an object', { value: DEST }],
    ['nothing', null],
  ])('an entry that is still no hash (%s) next to a good one: bnb-transfer unavailable, named, NOT_VERIFIABLE', async (_l, bad) => {
    const r = await direct([{ hash: DEST }, { hash: bad }]);
    expect(statusOf(r, 'bnb-transfer'), line(r)).toBe('unavailable');
    expect(actualOf(r, 'bnb-transfer')).toMatch(/1 destination entry that cannot be read as a transaction hash \(entry 2: /);
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(r.verdict.flags).toEqual([]);
    // Draft 5 (A4 a): an entry problem of the destination list is stated in bnb-transfer only.
    expect(actualOf(r, 'route')).toBe(`status SUCCESS${NO_SIGNATURE}`);
  });
  it.each([['a bare text', DEST], ['null', null], ['a number', 7], ['a list', [{ hash: DEST }]], ['an object without a hash', { txHash: DEST }]])('an entry that is no object with a hash (%s): the same', async (_l, entry) => {
    const r = await direct([{ hash: DEST }, entry]);
    expect(statusOf(r, 'bnb-transfer'), line(r)).toBe('unavailable');
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
  });
  it.each([['a text', DEST], ['an object', { 0: { hash: DEST } }], ['a number', 1], ['true', true]])('a destination list that is no list (%s): the same', async (_l, dest) => {
    const r = await direct(dest);
    expect(statusOf(r, 'bnb-transfer'), line(r)).toBe('unavailable');
    expect(actualOf(r, 'bnb-transfer')).toMatch(/the list itself/);
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
  });
  // Draft 5 (R5-F2): this test was "a hostile entry is shown cut to 90 characters and escaped, never whole" and expected
  // the cut text ('entry 1: "<img src=x onerror=alert(1)>\\nAAAA') in the check. SPEC draft 5, section 7: an entry whose
  // hash is a text but not a transaction hash is a problem named by list, position and kind ("a text of N characters
  // that is not a transaction hash"); the value itself is never shown.
  it('Draft 5 (R5-F2), was "shown cut to 90 characters and escaped": a hostile entry is named by position and kind, and its text is never shown', async () => {
    const hostile = `<img src=x onerror=alert(1)>\n${'A'.repeat(5000)}`;
    const r = await direct([{ hash: hostile }]);
    const shown = actualOf(r, 'bnb-transfer');
    expect(shown.length).toBeLessThan(400);
    expect(shown).not.toContain('\n');
    expect(shown).toContain(`entry 1: a text of ${hostile.length} characters that is not a transaction hash`);
    const whole = JSON.stringify(r, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
    expect(whole).not.toContain('<img');
    expect(whole).not.toContain('AAAA');
    expect(statusOf(r, 'bnb-transfer')).toBe('unavailable');
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
  });
  it('through the RouteClient too, an entry whose hash is a text that is no hash makes the check unavailable', async () => {
    const r = await verifyWorld(world((w) => void (w.route.body = routeBody({ dest: [{ hash: DEST }, { hash: 'pending' }] }))));
    expect(statusOf(r, 'bnb-transfer'), line(r)).toBe('unavailable');
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
  });
  it('an unreadable entry never leaves a statement of fact: half the amount read, the other entry unreadable', async () => {
    const w = world((x) => void (x.chain.txs[DEST]!.transfers = [{ value: A / 2n }]));
    const r = await verifyDirect(w, routeBody({ dest: [{ hash: DEST }, { hash: ` ${'e8'.repeat(31)}` }] }));
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
    expect(['PARTIALLY_PAID', 'IN_PROGRESS', ...SETTLED]).not.toContain(r.verdict.code);
  });
});

describe('R3-F12 attacks: the reference rule by Unicode property', () => {
  const refused = (cp: number): boolean => hiddenCharacterIn(`a${String.fromCodePoint(cp)}b`) !== null;
  it('every code point from U+0000 to U+10FFFF: refused exactly when the SPEC rule says so (each property asked on its own)', () => {
    const cat = (p: string): RegExp => new RegExp(`^\\p{${p}}$`, 'u');
    const parts = ['Cc', 'Cf', 'Cs', 'Co', 'Zl', 'Zp', 'Default_Ignorable_Code_Point'].map(cat);
    const zs = cat('Zs');
    let count = 0;
    const wrong: string[] = [];
    for (let cp = 0; cp <= 0x10ffff; cp++) {
      const ch = String.fromCodePoint(cp);
      const want = parts.some((re) => re.test(ch)) || (zs.test(ch) && cp !== 0x20) || cp === 0x2800;
      if (want) count++;
      if (refused(cp) !== want) wrong.push(`U+${cp.toString(16).toUpperCase()}`);
    }
    expect(wrong.slice(0, 20)).toEqual([]);
    // 137,468 private use, 2,048 surrogates, 65 controls, and the format, separator and ignorable code points
    expect(count).toBeGreaterThan(143_000);
    expect(count).toBeLessThan(150_000);
  });
  it('named code points outside the list of draft 2 are refused, at the start, in the middle and at the end of a reference', () => {
    const named = [0x061c, 0x00ad, 0x180e, 0x034f, 0x3164, 0xffa0, 0x115f, 0x1160, 0x206a, 0x206f, 0xfff9, 0xfffb, 0xe0001, 0xe0041, 0xe007f, 0xfe0f, 0xfe00, 0xe0100, 0x2800, 0x17b4, 0x17b5, 0x180b, 0x180f, 0x1d173, 0x1bca0, 0x13430, 0x110bd, 0xe0fff, 0x2065, 0x00a0, 0x3000, 0x202f, 0x2028, 0x2029, 0x0085, 0x007f, 0x0009, 0x000a, 0xe000, 0xf8ff, 0x100000];
    for (const cp of named) {
      const ch = String.fromCodePoint(cp);
      for (const reference of [`${ch}Invoice`, `Inv${ch}oice`, `Invoice${ch}`, ch]) {
        expect(() => validateTerms({ ...TERMS, reference }), `U+${cp.toString(16)}`).toThrow(/REFERENCE_HIDDEN_CHARACTER/);
        expect(() => encodePayLink('https://pay.example', { ...TERMS, reference }), `U+${cp.toString(16)}`).toThrow(/REFERENCE_HIDDEN_CHARACTER/);
      }
    }
  });
  it('a link whose blob carries such a reference does not decode (the blob is built by hand, as an attacker would)', () => {
    const blob = (reference: string): string => Buffer.from(JSON.stringify({ c: 56, t: TERMS.token, p: TERMS.payee, a: TERMS.amount.toString(), e: Number(TERMS.expiry), r: reference, s: TERMS.salt }), 'utf8').toString('base64url');
    expect(decodePayLink(`https://pay.example/pay#v1.${blob('Invoice 7')}`, PIN).reference).toBe('Invoice 7');
    for (const cp of [0x061c, 0x00ad, 0x200b, 0x202e, 0x2066, 0xfe0f, 0xe0041, 0x2800, 0x3164, 0x00a0]) {
      const link = `https://pay.example/pay#v1.${blob(`Pay 10${String.fromCodePoint(cp)}00 USDT`)}`;
      let code = 'decoded';
      try {
        decodePayLink(link, PIN);
      } catch (e) {
        code = (e as TermsError).code;
      }
      expect(code, `U+${cp.toString(16)}`).toBe('REFERENCE_HIDDEN_CHARACTER');
      expect(() => decodeReceiptLink(`https://pay.example/r#v1.${blob(`x${String.fromCodePoint(cp)}`)}.${DEPOSIT}.${TXID}`, PIN)).toThrow(/REFERENCE_HIDDEN_CHARACTER/);
    }
    // a lone surrogate written as a JSON escape is refused as well
    const lone = Buffer.from(`{"c":56,"t":"${TERMS.token}","p":"${TERMS.payee}","a":"${TERMS.amount}","e":${TERMS.expiry},"r":"x\\ud800y","s":"${TERMS.salt}"}`, 'utf8').toString('base64url');
    expect(() => decodePayLink(`v1.${lone}`, PIN)).toThrow(/BAD_REFERENCE|REFERENCE_HIDDEN_CHARACTER/);
  });
  it('visible text in many scripts, with combining marks, stays accepted and round-trips through a link', () => {
    for (const reference of ['Ti\u1EC1n c\u00E0 ph\u00EA th\u00E1ng 12', 'Tie\u0302\u0300n (decomposed)', '\u8ACB\u6C42\u66F8 2026-12', '\u0421\u0447\u0451\u0442 \u2116 42', '\u0641\u0627\u062A\u0648\u0631\u0629 \u0661\u0662', '\u05D7\u05E9\u05D1\u05D5\u05E0\u05D9\u05EA 7', '\u0E43\u0E1A\u0E41\u0E08\u0E49\u0E07\u0E2B\u0E19\u0E35\u0E49', 'coffee \u2615 \u{1F600} \u{1F1FB}\u{1F1F3}', 'a  b   c', ' leading and trailing ', '']) {
      const link = encodePayLink('https://pay.example', { ...TERMS, reference });
      expect(decodePayLink(link, PIN).reference).toBe(reference);
    }
  });
  it('CHARACTERISATION (follows the SPEC: every Cf and every default-ignorable code point is refused): emoji that need U+FE0F or U+200D, and Persian text with U+200C, are refused', () => {
    const cases: Array<[string, string]> = [
      ['a red heart with its variation selector', 'Thanks \u2764\uFE0F'],
      ['a keycap digit', 'Table 1\uFE0F\u20E3'],
      ['a family joined with zero-width joiners', 'From \u{1F468}\u200D\u{1F469}\u200D\u{1F467}'],
      ['Persian with a zero-width non-joiner', '\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645'],
      ['an Arabic number sign (a visible format character)', '\u0600\u0661\u0662'],
    ];
    for (const [name, reference] of cases) expect(() => validateTerms({ ...TERMS, reference }), name).toThrow(/REFERENCE_HIDDEN_CHARACTER/);
  });
  it('CHARACTERISATION (outside the SPEC rule): code points that show nothing and are in none of the refused classes are accepted', () => {
    // unassigned code points and noncharacters (Cn), and one symbol that most fonts draw as nothing
    for (const cp of [0x0378, 0xffff, 0xfdd0, 0x10ffff, 0x1d159]) expect(() => validateTerms({ ...TERMS, reference: `Invoice${String.fromCodePoint(cp)}7` }), `U+${cp.toString(16)}`).not.toThrow();
  });
});

describe('R3-F14 attacks: receipt hash (1), statusOf (2), chain id (3), decoders (6), link origin (7)', () => {
  it('(1) the receipt of another transaction is a failed read; the same hash in upper case is the same hash', async () => {
    const w = world();
    const reader = simReader(w.chain) as any;
    const orig = reader.getTransactionReceipt;
    const withHash = (transactionHash: unknown): BnbReader => ({ ...reader, getTransactionReceipt: async (a: any) => ({ ...(await orig(a)), transactionHash }) }) as BnbReader;
    const args = { txHash: DEST, token: TERMS.token, invoiceAddress: VAULT };
    expect((await readDestinationTx(withHash(DEST.toUpperCase().replace('0X', '0x')), args)).state).toBe('success');
    for (const other of [`0x${'e8'.repeat(32)}`, DEST.slice(0, -1), `${DEST}0`, DEST.slice(2), undefined, null, 5, '']) await expect(readDestinationTx(withHash(other), args), String(other)).rejects.toThrow(/not the receipt of the transaction asked for/);
    const r = await verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(w), bnb: withHash(`0x${'e8'.repeat(32)}`) });
    expect(statusOf(r, 'bnb-transfer'), line(r)).toBe('unavailable');
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
  });
  it('(1) transfers inside the receipt count only as Transfer logs of the token to the invoice address', async () => {
    const reads = async (transfers: Array<{ token?: `0x${string}`; to?: `0x${string}`; value: bigint }>): Promise<bigint> => {
      const w = world((x) => void (x.chain.txs[DEST]!.transfers = transfers));
      const d = await readDestinationTx(simReader(w.chain), { txHash: DEST, token: TERMS.token, invoiceAddress: VAULT });
      return d.state === 'success' ? d.amount : -1n;
    };
    expect(await reads([{ value: 3n }, { value: 4n }])).toBe(7n);
    expect(await reads([{ value: 3n }, { to: '0x2222222222222222222222222222222222222222', value: 4n }])).toBe(3n);
    expect(await reads([{ token: '0x3333333333333333333333333333333333333333', value: 4n }])).toBe(0n);
    expect(await reads([{ to: FACTORY, value: 4n }, { to: VAULT_IMPL, value: 4n }, { to: TERMS.payee, value: 4n }])).toBe(0n);
  });
  it('(2) a statusOf answer that contradicts itself or the record leaves `pending` unknown and never changes the verdict', async () => {
    const w = world();
    const reader = simReader(w.chain) as any;
    const orig = reader.readContract;
    const withStatus = (st: unknown): BnbReader => ({ ...reader, readContract: async (a: any) => (a.functionName === 'statusOf' ? st : orig(a)) }) as BnbReader;
    for (const st of [[1, A, 0n], [3, A, 0n], [0, A, 0n], [2, A - 1n, 0n], [2, A, -1n], [2, A, 1n << 256n], [2n, A, '0'], [2, A], 'x', null]) {
      const rec = await readSettlementRecord(withStatus(st), { factory: FACTORY, terms: TERMS });
      expect(rec.pending, String(st)).toBeNull();
      expect(rec.pendingNote, String(st)).toBeTruthy();
      expect(rec.totalPaid).toBe(A);
      const r = await verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(w), bnb: withStatus(st) });
      expect(r.verdict.code, String(st)).toBe('PAID_ON_TIME_SHIELDED');
    }
    expect((await readSettlementRecord(withStatus([2n, A, 5n]), { factory: FACTORY, terms: TERMS })).pending).toBe(5n);
  });
  it('(2) a record no settle can produce, or with a number outside its type, is not a record', async () => {
    const w = world();
    const reader = simReader(w.chain) as any;
    const withRecord = (rec: unknown): BnbReader => ({ ...reader, readContract: async (a: any) => (a.functionName === 'invoices' ? rec : reader.readContract(a)) }) as BnbReader;
    for (const rec of [[A, 0n, 5n, 1n], [A, 6n, 5n, 1n], [0n, 5n, 5n, 1n], [A, 5n, 5n, 0n], [A, 5n, 5n], [1n << 256n, 5n, 5n, 1n], [A, 5n, 1n << 64n, 1n], [A, 5n, 5n, 1n << 64n], [A, 5, 5, 1], [-1n, 5n, 5n, 1n], { totalPaid: A }, null, '0x']) {
      await expect(readSettlementRecord(withRecord(rec), { factory: FACTORY, terms: TERMS }), String(rec)).rejects.toThrow();
      const r = await verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(w), bnb: withRecord(rec) });
      expect(statusOf(r, 'settlement'), String(rec)).toBe('unavailable');
      expect(r.verdict.code, String(rec)).toBe('NOT_VERIFIABLE');
    }
  });
  it('(3) only chain id 56 (number or bigint) is a reader of BNB Chain; anything else is not read at all', async () => {
    expect(await chainIdProblem({ getChainId: async () => 56 } as never)).toBeNull();
    expect(await chainIdProblem({ getChainId: async () => 56n } as never)).toBeNull();
    for (const id of [97, 1, 5611, 0x38 + 1, '56', '0x38', 56.5, null, undefined, { id: 56 }, [56], true, 'throw']) {
      const w = world((x) => void (x.chain.chainId = id));
      const r = await verifyWorld(w);
      expect(r.verdict.code, `${String(id)} ${line(r)}`).toBe('NOT_VERIFIABLE');
      expect([statusOf(r, 'bnb-transfer'), statusOf(r, 'settlement')]).toEqual(['unavailable', 'unavailable']);
      expect(w.chain.calls, String(id)).toEqual(['eth_chainId']);
      expect(r.settlement).toEqual({ record: null, history: null });
      expect(r.verdict.flags).toEqual([]);
    }
    const noMethod = await verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(world()), bnb: { ...simReader(world().chain), getChainId: undefined } as never });
    expect(noMethod.verdict.code).toBe('NOT_VERIFIABLE');
  });
  it('(3) a reader of another chain does not stop the statements that rest on the route alone', async () => {
    const refunded = await verifyWorld(world((w) => { w.chain.chainId = 97; w.route.body = routeBody({ status: 'REFUNDED', dest: [] }); }));
    expect(refunded.verdict.code).toBe('REFUNDED');
    const processing = await verifyWorld(world((w) => { w.chain.chainId = 97; w.route.body = routeBody({ status: 'PROCESSING', dest: [] }); }));
    expect(processing.verdict.code).toBe('IN_PROGRESS');
  });
  it('(6) the decoders need both pinned addresses, as addresses, not zero; a payee equal to one of them never decodes', () => {
    const pay = encodePayLink('https://pay.example', TERMS);
    const receipt = encodeReceiptLink('https://pay.example', { terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID });
    expect(decodePayLink(pay, PIN)).toEqual(TERMS);
    expect(decodeReceiptLink(receipt, PIN)).toEqual({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID });
    for (const bad of [undefined, null, {}, { factory: FACTORY }, { vaultImplementation: VAULT_IMPL }, { factory: FACTORY, vaultImplementation: `0x${'00'.repeat(20)}` }, { factory: '0x12', vaultImplementation: VAULT_IMPL }, { factory: 5, vaultImplementation: VAULT_IMPL }, 'pin']) {
      expect(() => decodePayLink(pay, bad as never), JSON.stringify(bad)).toThrow(/NO_PINNED_DEPLOYMENT/);
      expect(() => decodeReceiptLink(receipt, bad as never), JSON.stringify(bad)).toThrow(/NO_PINNED_DEPLOYMENT/);
    }
    for (const payee of [FACTORY, VAULT_IMPL]) {
      const link = encodePayLink('https://pay.example', { ...TERMS, payee }); // the encoder is not given the pinned addresses here
      expect(() => decodePayLink(link, PIN)).toThrow(/BAD_PAYEE/);
      expect(() => decodePayLink(link.slice(link.indexOf('#')), PIN)).toThrow(/BAD_PAYEE/);
      expect(() => encodePayLink('https://pay.example', { ...TERMS, payee }, PIN)).toThrow(/BAD_PAYEE/);
    }
  });
  it('(7) the origin of a link: https, or http on a loopback host', () => {
    const good = ['https://pay.example', 'https://pay.example/', 'https://pay.example:8443', 'https://pay.example/app', 'HTTPS://PAY.EXAMPLE', 'http://localhost:5174', 'http://127.0.0.1:5174', 'http://[::1]:5174', 'http://localhost'];
    for (const origin of good) {
      const link = encodePayLink(origin, TERMS);
      expect(decodePayLink(link, PIN), origin).toEqual(TERMS);
    }
    const bad = [
      'http://pay.example', 'http://192.168.1.10:5174', 'http://10.0.0.1', 'http://localhost.pay.example', 'http://127.0.0.1.pay.example', 'http://localhost@pay.example', 'https://user:pw@pay.example', 'https://user@pay.example',
      'javascript:alert(1)', 'javascript://pay.example/%0aalert(1)', 'data:text/html,x', 'file:///C:/x', 'ftp://pay.example', 'ws://localhost', 'blob:https://pay.example/x', 'about:blank',
      '//pay.example', 'pay.example', '', ' https://pay.example', 'https://pay.example ', 'https://pay.example\\@evil.example', 'https://pay.example/\npath', 'https://pay.example?x=1', 'https://pay.example/#x', 'https://',
    ];
    for (const origin of bad) {
      expect(() => encodePayLink(origin, TERMS), origin).toThrow(/BAD_ORIGIN/);
      expect(() => encodeReceiptLink(origin, { terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }), origin).toThrow(/BAD_ORIGIN/);
    }
    for (const bad2 of [5, null, undefined, {}]) expect(() => encodePayLink(bad2 as never, TERMS)).toThrow(/BAD_ORIGIN/);
  });
  it('(7) a full link with a refused origin does not decode; neither does one whose path is not the path of its kind', () => {
    const frag = encodePayLink('https://pay.example', TERMS).split('#')[1] as string;
    for (const address of ['http://pay.example/pay', 'javascript:alert(1)/pay', 'javascript://x/pay', 'data:text/html,/pay', 'file:///pay', 'https://u:p@pay.example/pay', 'http://localhost.evil.example/pay', '//pay.example/pay', '/pay', 'pay']) {
      let code = 'decoded';
      try {
        decodePayLink(`${address}#${frag}`, PIN);
      } catch (e) {
        code = (e as TermsError).code;
      }
      expect(code, address).toBe('BAD_ORIGIN');
    }
    for (const address of ['https://pay.example/r', 'https://pay.example/pay/', 'https://pay.example/pay?x=1', 'https://pay.example/payx', 'https://pay.example/', 'https://pay.example', 'https:/pay']) {
      let code = 'decoded';
      try {
        decodePayLink(`${address}#${frag}`, PIN);
      } catch (e) {
        code = (e as TermsError).code;
      }
      expect(code, address).toBe('BAD_LINK');
    }
    // the bare fragment has no origin to check
    expect(decodePayLink(`#${frag}`, PIN)).toEqual(TERMS);
    expect(decodePayLink(frag, PIN)).toEqual(TERMS);
  });
});

describe('O-1 attacks: "settled" for a receipt (SIMULATED chain)', () => {
  const second = `0x${'e8'.repeat(32)}` as const;
  it('an earlier payer filled the record; this payment waits at the invoice address: AWAITING_SETTLEMENT, and the check says why', async () => {
    const r = await verifyWorld(world((w) => { w.chain.settles = [{ block: B_TRANSFER - 1000n, swept: A }]; w.chain.pending = A; }));
    expect(r.verdict, line(r)).toMatchObject({ code: 'AWAITING_SETTLEMENT', flags: [] });
    expect(statusOf(r, 'settlement')).toBe('pending');
    expect(actualOf(r, 'settlement')).toContain(`BEFORE the last transfer of this receipt (block ${B_TRANSFER}): this payment waits at the invoice address`);
    expect(actualOf(r, 'settlement')).toContain(`${A} waiting at the invoice address`);
  });
  it('the record is over-full from earlier payers (three times the amount) and the last settle is one block before the transfer: still AWAITING_SETTLEMENT', async () => {
    const r = await verifyWorld(world((w) => void (w.chain.settles = [{ block: B_TRANSFER - 9n, swept: 2n * A }, { block: B_TRANSFER - 1n, swept: A }])));
    expect(r.verdict, line(r)).toMatchObject({ code: 'AWAITING_SETTLEMENT', flags: ['OVERPAID'] });
  });
  it('then anyone settles: paid, with OVERPAID', async () => {
    const r = await verifyWorld(world((w) => void (w.chain.settles = [{ block: B_TRANSFER - 1000n, swept: A }, { block: B_TRANSFER + 1n, swept: A }])));
    expect(r.verdict, line(r)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: ['OVERPAID'] });
  });
  it('two destination transfers: the settle must not be older than the LAST one, whatever order the route lists them in', async () => {
    for (const dest of [[{ hash: DEST }, { hash: second }], [{ hash: second }, { hash: DEST }]]) {
      const base = (settleBlock: bigint) => (w: World): void => {
        w.chain.txs[DEST]!.transfers = [{ value: A }];
        w.chain.txs[second] = { status: 'success', block: B_TRANSFER + 20n, transfers: [{ value: 1n }] };
        w.route.body = routeBody({ dest });
        w.chain.settles = [{ block: settleBlock, swept: A }];
      };
      const before = await verifyWorld(world(base(B_TRANSFER + 19n)));
      expect(before.verdict.code, line(before)).toBe('AWAITING_SETTLEMENT');
      const at = await verifyWorld(world(base(B_TRANSFER + 20n)));
      expect(at.verdict.code, line(at)).toBe('PAID_ON_TIME_SHIELDED');
    }
  });
  it('a late payment that waits is AWAITING_SETTLEMENT with the LATE flag, not PAID_LATE', async () => {
    const r = await verifyWorld(world((w) => { w.chain.txs[DEST]!.block = B_TRANSFER + 1300n; w.chain.settles = [{ block: B_TRANSFER, swept: A }]; }));
    expect(r.verdict, line(r)).toMatchObject({ code: 'AWAITING_SETTLEMENT', flags: ['LATE'] });
  });
  it('a record that covers the amount is not "settled" for a receipt whose transfer cannot be read', async () => {
    for (const change of [(w: World) => void (w.chain.txs[DEST]!.status = 'unknown'), (w: World) => void (w.chain.txs[DEST]!.status = 'reverted'), (w: World) => void (w.route.body = routeBody({ dest: [] }))]) {
      const r = await verifyWorld(world(change));
      expect(SETTLED, line(r)).not.toContain(r.verdict.code);
      expect(r.verdict.code).not.toBe('AWAITING_SETTLEMENT');
      expect(statusOf(r, 'settlement'), line(r)).toBe('unavailable');
      expect(actualOf(r, 'settlement')).toContain('it cannot be told whether the record covers this payment');
    }
  });
  // Draft 4 (R4-F8): this test was the CHARACTERISATION "(the SPEC compares blocks, not positions inside a block): a
  // settle that ran BEFORE the transfer in the same block counts as settled", and it expected PAID_ON_TIME_SHIELDED.
  // SPEC draft 4, section 7, row settlement: when the last settle and the last transfer of the receipt are in one
  // block, the last InvoiceSettled event of that block must come after that transfer (log positions). Rewritten by the
  // fix round: the same world now reads AWAITING_SETTLEMENT.
  it('Draft 4 (R4-F8), was CHARACTERISATION (the SPEC compares blocks, not positions inside a block): a settle that ran BEFORE the transfer in the same block does not count as settled', async () => {
    // An earlier payer filled the record. One base unit is settled in the block of this receipt's transfer, ahead of it.
    // The funds of this payment are still at the invoice address (statusOf.pending says so).
    const w = world((x) => { x.chain.settles = [{ block: B_TRANSFER - 50n, swept: A }, { block: B_TRANSFER, swept: 1n }]; x.chain.pending = A; });
    const s = sourcesOf(w);
    // The SIMULATED chain gives the InvoiceSettled log of the second settle the log index 4. The Transfer log of this
    // receipt is placed at log index `first`: 9 is behind that settle, 2 is ahead of it.
    const transferAt = (first: number): BnbReader =>
      ({ ...s.bnb, getTransactionReceipt: (async (a: never) => {
        const receipt = (await s.bnb.getTransactionReceipt(a)) as unknown as { logs: object[] };
        return { ...receipt, logs: receipt.logs.map((l, i) => ({ ...l, logIndex: first + i })) };
      }) as never }) as BnbReader;
    const r = await verifyReceipt({ terms: w.terms, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...s, bnb: transferAt(9) });
    expect(r.verdict, line(r)).toMatchObject({ code: 'AWAITING_SETTLEMENT', flags: ['OVERPAID'] });
    expect(statusOf(r, 'settlement')).toBe('pending');
    expect(r.verdict.reason).toMatch(/ran BEFORE the transfer of this receipt in the same block/);
    expect(actualOf(r, 'settlement')).toContain(`${A} waiting at the invoice address`);
    // the mirror: the same settle BEHIND the transfer swept this payment too, and counts
    const after = await verifyReceipt({ terms: w.terms, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...s, bnb: transferAt(2) });
    expect(after.verdict, line(after)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: ['OVERPAID'] });
  });
});

describe('further attacks on the verifier as a whole (SIMULATED sources)', () => {
  it('the quoted amount must be paid by ONE output: two outputs that only together reach it do not count', async () => {
    const r = await verifyWorld(world((w) => setZcash(w, { ...honestFacts(), outputs: [{ address: DEPOSIT, value: QUOTED - 1n }, { address: DEPOSIT, value: QUOTED - 1n }] })));
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
    expect(statusOf(r, 'zcash-a')).toBe('fail');
    expect(r.verdict.reason).toMatch(/does not pay the deposit address the quoted amount/);
  });
  it('a route state in another spelling, or no state, is no state: the record is unavailable', async () => {
    for (const status of ['success', ' SUCCESS', 'SUCCESS ', 'Success', 'COMPLETED', 'REFUNDED\n', 5, true, [], {}]) {
      const r = await verifyWorld(world((w) => void (w.route.body = { ...routeBody(), status })));
      expect(r.verdict.code, `${JSON.stringify(status)} ${line(r)}`).toBe('NOT_VERIFIABLE');
      expect(statusOf(r, 'route')).toBe('unavailable');
    }
    const none = routeBody();
    delete none.status;
    const r = await verifyWorld(world((w) => void (w.route.body = none)));
    expect(statusOf(r, 'route'), line(r)).toBe('unavailable');
  });
  it('the receipt names its transaction and deposit address exactly: other spellings fail the terms check and nothing is asked', async () => {
    for (const [depositAddress, zcashTxid] of [[DEPOSIT, TXID.toUpperCase()], [DEPOSIT, `0x${TXID}`], [DEPOSIT, ` ${TXID}`], [` ${DEPOSIT}`, TXID], [DEPOSIT.toLowerCase(), TXID], [DEPOSIT, TXID.slice(1)]] as const) {
      const w = world();
      const r = await verifyReceipt({ terms: TERMS, depositAddress, zcashTxid }, sourcesOf(w));
      expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
      expect(statusOf(r, 'terms')).toBe('fail');
      expect(w.requests).toEqual([]);
      expect(w.chain.calls).toEqual([]);
    }
  });
  it('a list of Zcash sources that is no list of sources: NOT_VERIFIABLE, nothing thrown', async () => {
    for (const zcash of [[], null, undefined, 'x', {}, [null], [{}], [{ name: 'a' }], 5]) {
      const r = await verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(world()), zcash: zcash as never });
      expect(r.verdict.code, `${JSON.stringify(zcash)} ${line(r)}`).toBe('NOT_VERIFIABLE');
      expect(r.verdict.reason).toMatch(/no Zcash source/);
    }
  });
  it('R3-F14 (10): buildQuoteRequest refuses a time that is no time in milliseconds with its own error', () => {
    for (const now of [NaN, Infinity, 1_800_000_000, '2027-01-14T09:40:00.000Z', null, new Date('x'), 10n ** 12n]) {
      let code = 'built';
      try {
        buildQuoteRequest({ terms: TERMS, ...PIN, refundTo: REFUND_T, dry: true, now: now as never });
      } catch (e) {
        code = e instanceof RouteError ? e.code : `${(e as Error).name}`;
      }
      expect(code, String(now)).toBe('BAD_INPUT');
    }
    // and it refuses to build for an invoice that has expired, or whose two-hour deadline would pass the expiry
    const now = EXPIRY * 1000;
    expect(() => buildQuoteRequest({ terms: TERMS, ...PIN, refundTo: REFUND_T, dry: true, now })).toThrow(RouteError);
  });

  // ---- "never throws on malformed source data" (SPEC section 7): every node of each SIMULATED answer replaced ----
  const MUT: unknown[] = [null, 5, -1, 'x', '', [], {}, true, 1e300, '0x', [null], { hash: 5 }];
  const paths = (v: unknown, at: Array<string | number> = []): Array<Array<string | number>> => {
    const out: Array<Array<string | number>> = at.length ? [at] : [];
    if (Array.isArray(v)) v.forEach((x, i) => out.push(...paths(x, [...at, i])));
    else if (typeof v === 'object' && v !== null) for (const k of Object.keys(v)) out.push(...paths((v as Record<string, unknown>)[k], [...at, k]));
    return out;
  };
  const getAt = (root: any, path: Array<string | number>): unknown => path.reduce((o, k) => o?.[k], root);
  const setAt = (root: any, path: Array<string | number>, value: unknown): void => {
    const parent = path.slice(0, -1).reduce((o, k) => o[k], root);
    parent[path[path.length - 1] as string] = value;
  };
  it('the route record: 456 replaced nodes; nothing thrown; a paid verdict survives only a change to a field the route check does not read', async () => {
    const base = routeBody();
    // SPEC section 7, route: deposit address, swap type, origin asset, recipient, destination asset, amount, amountIn,
    // status, origin hashes, destination hashes. Everything else in the record is not read by the verifier.
    const notRead = new Set([
      'updatedAt', 'swapDetails.originChainTxHashes.0.explorerUrl', 'swapDetails.destinationChainTxHashes.0.explorerUrl', 'swapDetails.refundedAmount', 'quoteResponse.timestamp',
      'quoteResponse.quoteRequest.dry', 'quoteResponse.quoteRequest.depositMode', 'quoteResponse.quoteRequest.slippageTolerance', 'quoteResponse.quoteRequest.depositType', 'quoteResponse.quoteRequest.refundTo',
      'quoteResponse.quoteRequest.refundType', 'quoteResponse.quoteRequest.recipientType', 'quoteResponse.quoteRequest.deadline', 'quoteResponse.quoteRequest.appFees', 'quoteResponse.quoteRequest.confidentiality',
      'quoteResponse.quote.amountInFormatted', 'quoteResponse.quote.minAmountIn', 'quoteResponse.quote.amountOut', 'quoteResponse.quote.minAmountOut', 'quoteResponse.quote.deadline',
    ]);
    let runs = 0;
    const wrong: string[] = [];
    for (const p of paths(base)) {
      for (const m of MUT) {
        const body = structuredClone(base);
        setAt(body, p, m);
        const r = await verifyWorld(world((w) => void (w.route.body = body)));
        runs++;
        const paid = SETTLED.includes(r.verdict.code);
        if (paid !== notRead.has(p.join('.'))) wrong.push(`${p.join('.')} = ${JSON.stringify(m)}: ${line(r)}`);
      }
    }
    expect(runs).toBe(456);
    expect(wrong).toEqual([]);
  }, 120_000);
  it('the ZecBlock and Blockchair answers: every node replaced; nothing thrown; no two-source verdict survives a change to a field that carries a fact', async () => {
    const fact = /(^|\.)(txid|hex|height|valueZat|addresses(\.\d+)?|hash|block_id|input_count|value|recipient)$/;
    let runs = 0;
    const wrong: string[] = [];
    const codes = new Set<string>();
    for (const which of ['zecblock', 'blockchair'] as const) {
      const base = which === 'zecblock' ? zecblockBody(TXID, honestFacts()) : blockchairBody(TXID, honestFacts());
      for (const p of paths(base)) {
        const key = p.join('.').replace(TXID, 'TX');
        // decoded.vout[n].value is the float copy of valueZat; the library reads the integer
        if (!fact.test(key) || /vout\.\d+\.value$/.test(key)) continue;
        for (const m of MUT) {
          if (JSON.stringify(m) === JSON.stringify(getAt(base, p))) continue;
          const body = structuredClone(base);
          setAt(body, p, m);
          const r = await verifyWorld(world((w) => void (w[which].body = body)));
          runs++;
          codes.add(`${r.verdict.code} {${r.verdict.flags.join()}}`);
          if (r.verdict.code === 'PAID_ON_TIME_SHIELDED' || !r.verdict.flags.includes('SINGLE_ZCASH_SOURCE')) wrong.push(`${which} ${key} = ${JSON.stringify(m)}: ${line(r)}`);
        }
      }
    }
    expect(runs).toBe(240);
    expect(wrong).toEqual([]);
    // the other service still answers, so the result is the one-source verdict or a refusal, never the two-source one
    expect([...codes].sort()).toEqual(['NOT_VERIFIABLE {SINGLE_ZCASH_SOURCE}', 'PAID_ON_TIME_SHIELDED_ONE_SOURCE {SINGLE_ZCASH_SOURCE}']);
  }, 120_000);
});

describe('step 4: the synthetic quote under the stricter rules (SYNTHETIC fixture, no network)', () => {
  // The fixture is a SYNTHETIC answer made for the invoice address of SYN_TERMS. The terms `t` below are other terms of
  // the same amount, so the public validator, which derives the recipient, cannot accept the untouched answer under them;
  // every other rule is checked here on the untouched answer, with the recipient it was made for.
  const fx = fixture('route-quote-synthetic.json') as { synthetic: boolean; note: string; request: QuoteRequest; response: any };
  const NOW = SYN_NOW;
  const t: Terms = { ...TERMS, expiry: 1_798_761_600n };
  it('every stricter rule passes on the untouched synthetic answer when the rules are given the recipient it was made for (the non-public rule function)', () => {
    const ctx: QuoteRulesContext = { terms: t, invoiceAddress: fx.request.recipient as `0x${string}`, now: NOW, indicativeAmountIn: SYN_AMOUNT_IN };
    expect(checkQuoteAgainstAddress(fx.request, fx.response, ctx)).toEqual({ depositAddress: 't1LFZPC9XRNnLjsSnGaW56SNdf4iGzhi4wr', amountInZat: 4321005n, amountInFormatted: '0.04321005', quoteDeadline: '2026-12-04T14:00:00.000Z' });
    // and each new rule bites on it
    const problems = (c: Partial<QuoteRulesContext>, edit: (r: any) => void = () => {}): string[] => {
      const r = structuredClone(fx.response);
      edit(r);
      try {
        checkQuoteAgainstAddress(fx.request, r, { ...ctx, ...c });
        return [];
      } catch (e) {
        return e instanceof QuoteValidationError ? e.problems.map((p) => p.code) : [`threw ${(e as RouteError).code}`];
      }
    };
    expect(problems({ indicativeAmountIn: undefined })).toEqual(['INDICATIVE_MISSING']);
    expect(problems({ indicativeAmountIn: 3_928_186n })).toEqual(['AMOUNT_IN_TOO_HIGH']);
    expect(problems({ now: Math.floor(NOW / 1000) })).toEqual(['threw BAD_INPUT']);
    expect(problems({ now: Date.parse(fx.request.deadline) })).toEqual(['DEADLINE']);
    expect(problems({ terms: { ...t, expiry: BigInt(Math.floor(Date.parse(fx.request.deadline) / 1000) - 1) } })).toEqual(['DEADLINE']);
    expect(problems({ terms: { ...t, expiry: BigInt(Math.floor(NOW / 1000)) } })).toEqual(['EXPIRED', 'DEADLINE']);
    expect(problems({}, (r) => void (r.quoteRequest.dry = true))).toEqual(['DRY']);
    expect(problems({}, (r) => void (r.quoteRequest.slippageTolerance = 500))).toEqual(['SLIPPAGE']);
    expect(problems({}, (r) => void (r.quote.deadline = '2026-12-04 14:00:00'))).toEqual(['QUOTE_DEADLINE']);
    expect(problems({}, (r) => void (r.quote.depositAddress = '0xdead000000000000000000000000000000000000'))).toEqual(['DEPOSIT_ADDRESS']);
    expect(problems({}, (r) => void (r.quote.depositMemo = 'memo'))).toEqual(['DEPOSIT_MEMO']);
    expect(problems({}, (r) => void (r.quote.minAmountOut = '999999999999999999'))).toEqual(['AMOUNT_OUT_TOO_LOW']);
    expect(problems({}, (r) => void (r.quote.amountInFormatted = '0.0432100'))).toEqual(['AMOUNT_IN']);
  });
  it('the public validator accepts the untouched synthetic answer for its own terms; under other terms it refuses it for exactly one reason, twice: the recipient is not the derived invoice address', () => {
    expect(validateQuoteResponse(fx.request, fx.response, { terms: SYN_TERMS, ...PIN, now: NOW, indicativeAmountIn: SYN_AMOUNT_IN }).amountInZat).toBe(SYN_AMOUNT_IN);
    let codes: string[] = [];
    try {
      validateQuoteResponse(fx.request, fx.response, { terms: t, ...PIN, now: NOW, indicativeAmountIn: SYN_AMOUNT_IN });
    } catch (e) {
      codes = (e as QuoteValidationError).problems.map((p) => p.code);
    }
    expect(codes).toEqual(['RECIPIENT', 'RECIPIENT']);
    expect(fx.synthetic).toBe(true);
    expect(fx.note).toMatch(/NOT an answer of the route/);
  });
});

describe('R3-F14 (4): the constants of SPEC section 3', () => {
  it('the factory deployment salt is in the constants and equals the salt of the recorded prediction; the pinned addresses are the predicted ones', () => {
    const predicted = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../contracts/deployments/predicted.json', import.meta.url)), 'utf8')) as { salt: string; saltText: string; factory: string; vaultImplementation: string; chainId: number };
    expect(entry.FACTORY_DEPLOY_SALT_TEXT).toBe('invoice-factory.v1');
    expect(predicted.saltText).toBe('invoice-factory.v1');
    expect(entry.FACTORY_DEPLOY_SALT).toBe(predicted.salt);
    expect(predicted.chainId).toBe(56);
    expect(FACTORY.toLowerCase()).toBe(predicted.factory.toLowerCase());
    expect(VAULT_IMPL.toLowerCase()).toBe(predicted.vaultImplementation.toLowerCase());
    expect(entry.MAX_HISTORY_HOPS).toBe(25);
    expect(entry.QUOTE_MAX_PERCENT_OF_INDICATIVE).toBe(110n);
  });
});
