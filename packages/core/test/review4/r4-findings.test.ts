// Review 4 findings. EVERY TEST IN THIS FILE IS WRITTEN TO FAIL WHILE ITS DEFECT EXISTS and to pass once it is fixed.
// On the day of the review all of them fail. Each describe names the finding of the review report (R4-F1 ...).
// EVERYTHING HERE IS SIMULATED (see ./sim.ts): SIMULATED HTTP answers read by the library's own clients, a fake chain.
// No network.
import { describe, expect, it } from 'vitest';
import { readDestinationTx, readSettlementHistory, type BnbReader } from '../../src/bnb.js';
import { blockchairAddressSource, zecblockAddressSource } from '../../src/linkability.js';
import { QuoteValidationError, buildQuoteRequest, parseStatusResponse, validateQuoteResponse } from '../../src/route.js';
import { blockchairSource, browserZcashSources, type ZcashSource, type ZcashTxInfo } from '../../src/zcash/sources.js';
import {
  B_SETTLE, CHANGE_T, DEPOSIT, DEST, EXPIRY, FACTORY, ID, PIN, QUOTED, REFUND_T, TERMS, TXID, T_TRANSFER, VAULT, blockchairBody, honestFacts, honestWorld, jsonFetch, line, routeBody, simReader, simV5Hex,
  statusOf, verifyWorld, zecblockBody, type World,
} from './sim.js';

const A = TERMS.amount;
const info = (over: Partial<ZcashTxInfo> = {}): ZcashTxInfo => ({ txid: TXID, version: 5, height: 3_702_800, blockTime: T_TRANSFER - 600, transparentInputs: 0, outputs: [{ address: DEPOSIT, valueZat: QUOTED }, { address: CHANGE_T, valueZat: 12_345n }], ...over });
/** A SIMULATED Zcash source. */
const src = (name: string, r: ZcashTxInfo | null, label: string): ZcashSource => ({ name, operator: name, label, getTx: async () => r });
const world = (change: (w: World) => void = () => {}): World => {
  const w = honestWorld();
  change(w);
  return w;
};

// ---- a SIMULATED gRPC-web lightwalletd proxy, for the third built-in browser source ----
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
/**
 * SIMULATED fetch for the three built-in browser sources: ZecBlock and the ChainSafe proxy report the honest
 * transaction; Blockchair answers what `blockchair` says.
 */
const threeServices = (blockchair: { http: number; body: unknown }): typeof fetch =>
  (async (input: unknown) => {
    const url = String(input);
    const f = honestFacts();
    if (url.startsWith('https://api.zecblock.com/')) return new Response(JSON.stringify(zecblockBody(TXID, f)), { status: 200 });
    if (url.startsWith('https://api.blockchair.com/')) return new Response(JSON.stringify(blockchair.body), { status: blockchair.http });
    if (url.startsWith('https://zcash-mainnet.chainsafe.dev/')) {
      const raw = hexBytes(simV5Hex(f));
      const payload = url.endsWith('/GetTransaction') ? [0x0a, ...varint(raw.length), ...raw, 0x10, ...varint(f.height as number)] : [0x10, ...varint(f.height as number), 0x28, ...varint(f.blockTime)];
      return new Response(Uint8Array.from([...frame(0, payload), ...TRAILER_OK]) as never, { status: 200, headers: { 'content-type': 'application/grpc-web+proto' } });
    }
    throw new Error(`SIMULATED fetch: no answer for ${url}`);
  }) as unknown as typeof fetch;

describe('R4-F1 (P1): two independent sources agree, a third answered "unknown": the sentence says the payment is not confirmed by a second source', () => {
  // SPEC section 7: "The sentence that names the sources distinguishes three cases: one source answered; two agree;
  // two answered and differ." Here two agree, the verdict is the two-source verdict, and the sentence denies it.
  it('the three built-in browser sources (SIMULATED answers); Blockchair does not know the transaction yet', async () => {
    const zcash = browserZcashSources(threeServices({ http: 200, body: { data: [], context: { code: 200 } } }));
    const r = await verifyWorld(world(), zcash);
    // these hold today: the verdict is the two-source verdict, without the single-source flag
    expect(r.verdict, line(r)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: [] });
    expect(r.trust.zcashTxMapping).toEqual(['zecblock', 'chainsafe-lightwalletd']);
    // this fails today: "ZecBlock and a ChainSafe-hosted lightwalletd proxy reports the transaction as mined; Blockchair
    // answered and does not, so the Zcash payment is not confirmed by a second source."
    expect(r.trust.statement).not.toMatch(/not confirmed/);
  });
  it('the first source is the one that does not know it (SIMULATED sources)', async () => {
    const r = await verifyWorld(world(), [src('alpha', null, 'Alpha'), src('beta', info(), 'Beta'), src('gamma', info(), 'Gamma')]);
    expect(r.verdict, line(r)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: [] });
    expect(r.trust.statement).not.toMatch(/not confirmed/);
    expect(r.trust.statement).toMatch(/Beta and Gamma/);
  });
});

describe('R4-F2 (P1): through the RouteClient, a destination entry that cannot be read is dropped without a word (the rule of R3-F11 is not applied)', () => {
  // SPEC section 7, bnb-transfer: "an entry that is still not 0x + 64 hex makes this check unavailable and is named in
  // it, because a verdict is never stated from a record that was only partly read." parseStatusResponse removes every
  // entry that is not an object with a text hash, and turns a list that is no list into an empty one, before
  // verifyReceipt sees the record. The gate page hands `new RouteClient()` to verifyReceipt.
  const cases: Array<[string, unknown]> = [
    ['an entry whose hash is a number', [{ hash: DEST }, { hash: 12345 }]],
    ['an entry that is null', [{ hash: DEST }, null]],
    ['an entry that is a bare text', [{ hash: DEST }, DEST.replace('d7', 'e8')]],
    ['an entry without a hash', [{ hash: DEST }, { txHash: `0x${'e8'.repeat(32)}` }]],
  ];
  it.each(cases)('%s next to a good one: a paid verdict is stated from the rest', async (_name, dest) => {
    const r = await verifyWorld(world((w) => void (w.route.body = routeBody({ dest }))));
    expect(statusOf(r, 'bnb-transfer'), line(r)).toBe('unavailable');
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
  });
  it('half the amount was read and the other entry cannot be read: PARTIALLY_PAID is stated (the case of R3-F11)', async () => {
    const r = await verifyWorld(world((w) => { w.chain.txs[DEST]!.transfers = [{ value: A / 2n }]; w.chain.settles = [{ block: B_SETTLE, swept: A / 2n }]; w.route.body = routeBody({ dest: [{ hash: DEST }, { hash: 7 }] }); }));
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
  });
  it.each([['an object', { 0: { hash: DEST } }], ['a text', DEST], ['a number', 1]])('status SUCCESS and a destination list that is %s: IN_PROGRESS "no destination transaction hash yet" is stated', async (_name, dest) => {
    const r = await verifyWorld(world((w) => void (w.route.body = routeBody({ dest }))));
    expect(statusOf(r, 'bnb-transfer'), line(r)).toBe('unavailable');
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
  });
  it('parseStatusResponse itself: the unreadable entry is either kept for the verifier or refused, not removed', () => {
    let kept: number | string;
    try {
      kept = (parseStatusResponse(routeBody({ dest: [{ hash: DEST }, { hash: 12345 }] })).swapDetails!.destinationChainTxHashes as unknown[]).length; // round 3: the type of the list is now `unknown` (a cast, nothing else)
    } catch (e) {
      kept = `refused: ${(e as Error).message}`;
    }
    expect(kept).not.toBe(1);
  });
});

describe('R4-F3 (P2): an answer to a DRY request that carries a deposit address is returned as validated, with no bound on its amount', () => {
  it('the deposit address of a dry answer is not handed out (or the answer is refused)', () => {
    const now = Date.parse('2027-01-14T09:40:00.000Z');
    const request = buildQuoteRequest({ terms: TERMS, ...PIN, refundTo: REFUND_T, dry: true, now });
    // amountIn is 606 times the SIMULATED honest amount; no indicative amount is required for a dry request
    const answer = { quote: { amountIn: '999999999', amountInFormatted: '9.99999999', amountOut: A.toString(), minAmountOut: A.toString(), depositAddress: DEPOSIT, deadline: '2027-01-17T09:40:00.000Z' }, quoteRequest: { ...request } };
    let outcome: string;
    try {
      const v = validateQuoteResponse(request, answer, { terms: TERMS, ...PIN, now });
      outcome = v.depositAddress === null ? 'validated without a deposit address' : `validated and returned the deposit address ${v.depositAddress} for ${v.amountInZat} zatoshi`;
    } catch (e) {
      outcome = `refused: ${(e as QuoteValidationError).message}`;
    }
    // ValidatedQuote.depositAddress is documented as "Null for an indicative (dry) quote"
    expect(outcome).not.toMatch(/returned the deposit address/);
  });
});

describe('R4-F4 (P2): linkability: a stale mark that does not use the word "stale" still gives NO_HISTORY_SEEN', () => {
  const base = (): any => ({
    data: { address: REFUND_T, type: 'transparent', balance: '0', totalReceived: '0', totalSent: '0', txCount: 0, firstSeen: null, lastSeen: null, transactions: [], pagination: { page: 1, limit: 25, total: 0, totalPages: 0, hasNext: false, hasPrev: false }, note: 'This address has no transaction history yet.' },
    // the shape of the recorded real answer (test/fixtures/spike05-cipherscan-address-unused.json)
    meta: { requestId: 'SIMULATED', network: 'mainnet', generatedAt: '2026-12-22T06:26:44.461Z', indexedHeight: 3_702_722, source: { indexedHeight: null, observedAt: null }, cache: { status: 'unknown', ageSeconds: null }, freshness: { status: 'unknown', ageSeconds: null } },
  });
  const outcome = async (edit: (b: any) => void): Promise<string> => {
    const b = base();
    edit(b);
    return (await zecblockAddressSource(jsonFetch(b)).lookup(REFUND_T)).outcome;
  };
  it('the SIMULATED baseline is a current, empty answer', async () => {
    expect(await outcome(() => {})).toBe('NO_HISTORY_SEEN');
  });
  it.each([
    ['meta.freshness.ageSeconds is ten days', (b: any) => void (b.meta.freshness = { status: 'unknown', ageSeconds: 864_000 })],
    ['meta.cache.ageSeconds is ten days', (b: any) => void (b.meta.cache = { status: 'hit', ageSeconds: 864_000 })],
    ['meta.freshness.status is "outdated"', (b: any) => void (b.meta.freshness = { status: 'outdated', ageSeconds: null })],
    ['meta.freshness.status is "lagging"', (b: any) => void (b.meta.freshness = { status: 'lagging', ageSeconds: null })],
    ['meta.stale is true', (b: any) => void (b.meta.stale = true)],
    ['meta.source.indexedHeight is 100 (far below the floor)', (b: any) => void (b.meta.source = { indexedHeight: 100, observedAt: '2020-01-01T00:00:00.000Z' })],
  ])('ZecBlock (SIMULATED answer): %s', async (_name, edit) => {
    expect(await outcome(edit)).not.toBe('NO_HISTORY_SEEN');
  });
  it('Blockchair (SIMULATED answer): context.cache says the answer is not live', async () => {
    const body = {
      data: { [REFUND_T]: { address: { type: null, script_hex: '', balance: 0, received: 0, spent: 0, output_count: 0, unspent_output_count: 0, first_seen_receiving: null, last_seen_receiving: null, first_seen_spending: null, last_seen_spending: null, scripthash_type: null, transaction_count: 0 }, transactions: [], utxo: [] } },
      context: { code: 200, state: 3_702_527, cache: { live: false, duration: 'Ignore', since: '2020-01-01 00:00:00', until: '2030-01-01 00:00:00', time: 0.1 } },
    };
    expect((await blockchairAddressSource(jsonFetch(body)).lookup(REFUND_T)).outcome).not.toBe('NO_HISTORY_SEEN');
  });
});

describe('R4-F5 (P2): Blockchair transaction answers: is_coinbase is ignored (named in R3-F8), and an answer without its status code is read', () => {
  it('a coinbase transaction (SIMULATED answer: is_coinbase true, no inputs listed) is not reported as "0 transparent inputs"', async () => {
    const b = blockchairBody(TXID, honestFacts());
    b.data[TXID].transaction.is_coinbase = true;
    const got = await blockchairSource(jsonFetch(b)).getTx(TXID).then((i) => `read: ${i?.transparentInputs} transparent input(s)`, (e) => `refused: ${(e as Error).message}`);
    // the byte parser counts the coinbase input as one transparent input; "zero transparent inputs" reads as shielded funding
    expect(got).not.toBe('read: 0 transparent input(s)');
  });
  it.each([['no context object', (b: any) => void delete b.context], ['a context without a code', (b: any) => void delete b.context.code], ['a context that is a text', (b: any) => void (b.context = 'blocked')]])('an HTTP 200 answer with %s is a failed read, as for the address lookup', async (_name, edit) => {
    const b = blockchairBody(TXID, honestFacts());
    edit(b);
    await expect(blockchairSource(jsonFetch(b)).getTx(TXID)).rejects.toThrow();
  });
});

describe('R4-F6 (P2): readDestinationTx takes the time of whatever block the RPC returns (the class of R3-F14 (1), for getBlock)', () => {
  it('a block answer that names another block number is a failed read', async () => {
    const reader = simReader(world().chain) as any;
    const orig = reader.getBlock;
    reader.getBlock = async (a: { blockNumber: bigint }) => ({ ...(await orig(a)), number: a.blockNumber + 999n, timestamp: BigInt(EXPIRY - 100_000) });
    await expect(readDestinationTx(reader as BnbReader, { txHash: DEST, token: TERMS.token, invoiceAddress: VAULT })).rejects.toThrow();
  });
});

describe('R4-F7 (P2): rule 9 at the bound: "the block of the first settlement was read as well" is said although no first settlement was found in it', () => {
  it('the block the record names as first holds only a later settle (an inconsistent RPC): the reason does not claim the first settlement', async () => {
    const w = world((x) => void (x.chain.settles = Array.from({ length: 30 }, (_v, i) => ({ block: B_SETTLE + BigInt(i * 2), swept: 1n }))));
    const h = await readSettlementHistory(simReader(w.chain), { factory: FACTORY, invoiceId: ID, record: { totalPaid: 30n, lastSettledBlock: B_SETTLE + 58n, settlements: 30n, firstSettledBlock: B_SETTLE + 2n } });
    expect(h.status).toBe('partial');
    const firstShown = h.events.some((e) => e.previousSettledBlock === 0n);
    expect(firstShown).toBe(false); // the first settlement is in block B_SETTLE, which was not read
    expect(h.reason).not.toMatch(/the block of the first settlement \(\d+\) was read as well/);
  });
});
