// Live network checks. Skipped unless LIVE=1. Read-only: a dry quote (no deposit address is created), eth_call and
// eth_getBlockReceipts on the public BNB Chain RPC, and public Zcash lookups. Nothing is sent to any chain.
// The Blockchair checks need LIVE_BLOCKCHAIR=1 as well: that service rate-limits quickly, so they are kept apart.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createPublicClient, http } from 'viem';
import { bsc } from 'viem/chains';
import { describe, expect, it } from 'vitest';
import { hasCode, isSanctioned, readSettlementHistory, readSettlementRecord, type BnbReader } from '../src/bnb.js';
import { BNB_RPC_URL } from '../src/constants.js';
import { assessRefundAddress, blockchairAddressSource, zecblockAddressSource } from '../src/linkability.js';
import { invoiceAddress, invoiceId } from '../src/invoice.js';
import { buildQuoteRequest, formatZatoshi, RouteClient, validateQuoteResponse } from '../src/route.js';
import { scriptToAddress } from '../src/zcash/address.js';
import { blockchairSource, chainsafeLightwalletdSource, zecblockSource } from '../src/zcash/sources.js';
import { parseTransparentPrefix } from '../src/zcash/tx.js';
import { FACTORY, PAYEE, sampleTerms, VAULT_IMPL } from './helpers.js';

/** The keys of a JSON value at every level, as paths such as "quote.amountIn" or "quoteRequest.appFees[].fee". */
const keyPaths = (v: unknown, at = '', out = new Set<string>()): Set<string> => {
  if (Array.isArray(v)) for (const x of v) keyPaths(x, `${at}[]`, out);
  else if (typeof v === 'object' && v !== null) {
    for (const [k, x] of Object.entries(v)) {
      out.add(at === '' ? k : `${at}.${k}`);
      keyPaths(x, at === '' ? k : `${at}.${k}`, out);
    }
  }
  return out;
};
/** Keys of the synthetic quote (the form of a real quote) that the answer to a dry request does not carry. */
const REAL_QUOTE_ONLY_KEYS = ['quote.deadline', 'quote.depositAddress', 'quote.timeWhenInactive'];

const LIVE = process.env.LIVE === '1';
const LIVE_BLOCKCHAIR = LIVE && process.env.LIVE_BLOCKCHAIR === '1';
interface TxFixture { label: string; txid: string; height: number; version: number; rawHex: string; compact: { transparentInputs: number; outputCount: number; outputs: Array<{ valueZat: string }> | null } }
const fixtures = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/zcash-tx.json', import.meta.url)), 'utf8')) as TxFixture[];
const LABELS = ['v4 shielded to transparent', 'v5 shielded to transparent', 'v6 shielded to transparent'];
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** Block times ZecBlock reported in this run, by fixture label: the ChainSafe test compares its GetBlock times with them. */
const zecblockTimes = new Map<string, number>();
/** The block time ZecBlock reported for the v5 fixture transaction when spike 05 recorded it (public data). */
const RECORDED_V5_BLOCKTIME = (JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/spike05-cipherscan-tx-v5.json', import.meta.url)), 'utf8')) as { body: { data: { decoded: { blocktime: number } } } }).body.data.decoded.blocktime;
const show = (v: unknown): string => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));

describe.skipIf(!LIVE)('live (LIVE=1)', () => {
  it('route: dry quote for 1 USDT to an invoice address validates and carries no deposit address', async () => {
    const now = Date.now();
    const terms = sampleTerms({ expiry: BigInt(Math.floor(now / 1000) + 24 * 3600), amount: 10n ** 18n });
    // An address with no key behind it (a fixed hash160): a dry quote creates no deposit and no refund can be sent to it.
    const refundTo = scriptToAddress(`76a914${'42'.repeat(20)}88ac`)!;
    const req = buildQuoteRequest({ terms, factory: FACTORY, vaultImplementation: VAULT_IMPL, refundTo, dry: true, now });
    const res = await new RouteClient().quote(req);
    const v = validateQuoteResponse(req, res, { terms, factory: FACTORY, vaultImplementation: VAULT_IMPL, now: Date.now() });
    console.log('LIVE route dry quote:', show({ amountInZat: v.amountInZat, amountInFormatted: v.amountInFormatted, serverFormatted: res.quote.amountInFormatted, depositAddress: v.depositAddress, quoteDeadline: v.quoteDeadline, minAmountOut: res.quote.minAmountOut, timeEstimate: res.quote.timeEstimate }));
    expect(v.depositAddress).toBeNull();
    expect(v.amountInZat).toBeGreaterThan(0n);
    expect(v.amountInFormatted).toBe(formatZatoshi(v.amountInZat));
    // the same response validated against itself as the indicative quote is within the 110% bound
    expect(validateQuoteResponse(req, res, { terms, factory: FACTORY, vaultImplementation: VAULT_IMPL, now: Date.now(), indicativeAmountIn: v.amountInZat }).amountInZat).toBe(v.amountInZat);
  }, 30_000);

  it('route: the key set of a live dry answer is the key set of the SYNTHETIC quote (keys only; nothing is stored)', async () => {
    const synthetic = (JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/route-quote-synthetic.json', import.meta.url)), 'utf8')) as { response: unknown }).response;
    const expected = [...keyPaths(synthetic)].filter((k) => !REAL_QUOTE_ONLY_KEYS.includes(k)).sort();
    const now = Date.now();
    const terms = sampleTerms({ expiry: BigInt(Math.floor(now / 1000) + 24 * 3600) });
    const refundTo = scriptToAddress(`76a914${'42'.repeat(20)}88ac`)!;
    const req = buildQuoteRequest({ terms, factory: FACTORY, vaultImplementation: VAULT_IMPL, refundTo, dry: true, now });
    // The answer stays in memory: only key names are printed, and nothing is written to a file.
    const live = [...keyPaths(await new RouteClient().quote(req))].sort();
    const difference = { onlyInLive: live.filter((k) => !expected.includes(k)), onlyInSynthetic: expected.filter((k) => !live.includes(k)) };
    console.log('LIVE route dry quote key set:', show({ liveKeys: live.length, comparedKeys: expected.length, difference }));
    expect(difference).toEqual({ onlyInLive: [], onlyInSynthetic: [] });
  }, 30_000);

  it(`BNB Chain: eth_call and eth_getBlockReceipts on ${BNB_RPC_URL}`, async () => {
    const client = createPublicClient({ chain: bsc, transport: http(BNB_RPC_URL) }) as unknown as BnbReader & { getBlockNumber(): Promise<bigint> };
    // eth_call: the sanctions oracle, and the code of the pinned factory
    const sanctioned = await isSanctioned(client, PAYEE);
    const factoryHasCode = await hasCode(client, FACTORY);
    console.log('LIVE bnb eth_call:', show({ sanctionsOracleSaysPayeeSanctioned: sanctioned, pinnedFactory: FACTORY, pinnedFactoryHasCode: factoryHasCode }));
    expect(sanctioned).toBe(false);
    // The settlement record: readable only when the factory is deployed. Either way the reader must not invent a record.
    const terms = sampleTerms();
    let record: unknown;
    try {
      record = await readSettlementRecord(client, { factory: FACTORY, terms });
    } catch (e) {
      record = `not readable: ${(e as Error).message.split('\n')[0]}`;
    }
    console.log('LIVE bnb settlement record of a sample invoice:', show(record));
    if (!factoryHasCode) expect(typeof record).toBe('string');
    // eth_getBlockReceipts on a recent block, through the history reader: it reads the block and finds no event of this invoice
    const head = await client.getBlockNumber();
    const block = head - 20n;
    const receipts = await client.getBlockReceipts!({ blockNumber: block });
    const logs = receipts.reduce((n, r) => n + r.logs.length, 0);
    console.log('LIVE bnb eth_getBlockReceipts:', show({ block, receipts: receipts.length, logs }));
    expect(receipts.length).toBeGreaterThan(0);
    let logCalls = 0;
    const counting = { ...client, getBlockReceipts: client.getBlockReceipts!.bind(client), getLogs: async (a: never) => { logCalls++; return client.getLogs!(a); } } as unknown as BnbReader;
    const h = await readSettlementHistory(counting, { factory: FACTORY, invoiceId: invoiceId(terms, FACTORY), record: { totalPaid: 1n, lastSettledBlock: block, settlements: 1n } });
    console.log('LIVE bnb history reader on that block:', show({ status: h.status, reason: h.reason, blocksRead: h.blocksRead, ignoredLogs: h.ignoredLogs, getLogsCalls: logCalls }));
    expect(h.status).toBe('unavailable');
    expect(h.reason).toMatch(/holds no InvoiceSettled event of this invoice/);
    expect(h.blocksRead).toBe(1);
    expect(logCalls).toBe(0); // the receipts answered; no log query was needed
  }, 60_000);

  it('zecblock: reads the v4, v5 and v6 fixture transactions and agrees with the recorded bytes', async () => {
    const src = zecblockSource();
    for (const label of LABELS) {
      const f = fixtures.find((x) => x.label === label)!;
      const info = await src.getTx(f.txid);
      console.log('LIVE zecblock tx:', label, show(info && { version: info.version, height: info.height, blockTime: info.blockTime, transparentInputs: info.transparentInputs, outputs: info.outputs.length, idCheckedFromBytes: info.idCheckedFromBytes }));
      expect(info).not.toBeNull();
      const local = parseTransparentPrefix(f.rawHex);
      expect(info!.version).toBe(f.version);
      expect(info!.height).toBe(f.height);
      expect(info!.blockTime).toBeGreaterThan(1_500_000_000);
      zecblockTimes.set(label, info!.blockTime as number);
      expect(info!.transparentInputs).toBe(f.compact.transparentInputs);
      expect(info!.outputs).toEqual(local.outputs.map((o) => ({ address: o.address, valueZat: o.valueZat })));
      expect(info!.idCheckedFromBytes).toBe(f.version === 4);
      await sleep(300);
    }
    const unknown = await src.getTx('00'.repeat(31) + '01').then((r) => ({ result: r }), (e: Error) => ({ error: e.message }));
    console.log('LIVE zecblock unknown id:', show(unknown));
    expect(unknown).toEqual({ result: null });
  }, 60_000);

  it('zecblock: address history of a used address and of one never used', async () => {
    const only = { sources: [zecblockAddressSource()] }; // ZecBlock only, so that no other service is asked
    const used = await assessRefundAddress('t1SmWZNNQBAAKCz45GwLbwhboGYNrHVpVJv', only);
    await sleep(300);
    const fresh = await assessRefundAddress('t1RAknE9sqzzt4LbEexipLw6icrY6nfWTPP', only);
    console.log('LIVE linkability (zecblock):', show({ used, fresh }));
    expect(used.outcome).toBe('HAS_HISTORY');
    expect(fresh.outcome).toBe('NO_HISTORY_SEEN');
  }, 30_000);

  it('chainsafe lightwalletd proxy (gRPC-web): reads the v4, v5 and v6 fixture transactions, and GetBlock gives the block time ZecBlock reports', async () => {
    // Two requests per transaction: GetTransaction, then GetBlock for the time of the block (six requests in all).
    const src = chainsafeLightwalletdSource();
    for (const label of LABELS) {
      const f = fixtures.find((x) => x.label === label)!;
      const info = await src.getTx(f.txid);
      console.log('LIVE chainsafe tx:', label, show(info && { version: info.version, height: info.height, blockTime: info.blockTime, zecblockBlockTime: zecblockTimes.get(label) ?? null, transparentInputs: info.transparentInputs, outputs: info.outputs.length, idCheckedFromBytes: info.idCheckedFromBytes }));
      expect(info).not.toBeNull();
      expect(info!.height).toBe(f.height);
      expect(info!.transparentInputs).toBe(f.compact.transparentInputs);
      expect(info!.outputs.length).toBe(f.compact.outputCount);
      // the block time comes from GetBlock (the time field of CompactBlock) and is the one the other source reports
      expect(info!.blockTime).toBeGreaterThan(1_500_000_000);
      if (zecblockTimes.has(label)) expect(info!.blockTime).toBe(zecblockTimes.get(label));
      if (label === 'v5 shielded to transparent') {
        console.log('LIVE chainsafe v5 block time:', show({ chainsafeGetBlock: info!.blockTime, zecblockThisRun: zecblockTimes.get(label) ?? null, zecblockRecordedBySpike05: RECORDED_V5_BLOCKTIME }));
        expect(info!.blockTime).toBe(RECORDED_V5_BLOCKTIME);
      }
      await sleep(300);
    }
  }, 60_000);
});

describe.skipIf(!LIVE_BLOCKCHAIR)('live Blockchair (LIVE=1 and LIVE_BLOCKCHAIR=1): two requests', () => {
  it('blockchair: reads a public v4 shielded-to-transparent transaction from the fixtures', async () => {
    const f = fixtures.find((x) => x.label === 'v4 shielded to transparent')!;
    const info = await blockchairSource().getTx(f.txid);
    console.log('LIVE blockchair tx:', f.txid, show(info && { version: info.version, height: info.height, blockTime: info.blockTime, transparentInputs: info.transparentInputs, outputs: info.outputs.map((o) => `${o.address}:${o.valueZat}`) }));
    expect(info).not.toBeNull();
    expect(info!.transparentInputs).toBe(0);
    expect(info!.height).toBe(f.height);
    expect(info!.outputs.map((o) => o.valueZat)).toEqual(f.compact.outputs!.map((o) => BigInt(o.valueZat)));
  }, 30_000);
  it('blockchair address: the real answer for an address never used has every history field empty', async () => {
    const only = { sources: [blockchairAddressSource()] }; // Blockchair only, so that no other service is asked
    const fresh = await assessRefundAddress('t1RAknE9sqzzt4LbEexipLw6icrY6nfWTPP', only);
    console.log('LIVE linkability (blockchair):', show(fresh));
    // The service often refuses this machine (HTTP 430): that is "could not check", and says nothing about the rule.
    // Any other reason for "could not check" (a field with a value this library does not know) fails here, to be seen.
    const refused = fresh.outcome === 'COULD_NOT_CHECK' && /^HTTP [0-9]+/.test(fresh.answers[0]?.detail ?? '');
    if (!refused) expect(fresh.outcome).toBe('NO_HISTORY_SEEN');
  }, 30_000);
});
