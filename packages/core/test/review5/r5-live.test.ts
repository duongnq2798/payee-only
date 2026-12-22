// Review 5, LIVE checks. Skipped unless R5_LIVE=1. Read-only and within the limits of the review:
//   1Click: ONE dry quote ("dry": true; no deposit address is created).
//   ZecBlock: three requests (the recorded unused address, the recorded used address, one coinbase transaction).
//   Blockchair: ONE request, only with R5_LIVE_BLOCKCHAIR=1 (it has been refusing this machine with HTTP 430).
//   Public BNB Chain RPC: read-only calls (chain id, one recent block, its receipts, one receipt).
// Nothing is sent to any chain. The refund address of the dry request is a SIMULATED address (a fixed hash160, no key).
// The transaction and the block read from BNB Chain are found at run time: no hash is written here.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createPublicClient, decodeEventLog, http, parseAbiItem, type Address, type Hex } from 'viem';
import { bsc } from 'viem/chains';
import { describe, expect, it } from 'vitest';
import { chainIdProblem, readDestinationTx, type BnbReader } from '../../src/bnb.js';
import { BNB_RPC_URL } from '../../src/constants.js';
import { blockchairAddressSource, zecblockAddressSource } from '../../src/linkability.js';
import { RouteClient, buildQuoteRequest, validateQuoteResponse } from '../../src/route.js';
import type { Terms } from '../../src/terms.js';
import { blockchairSource, zecblockSource } from '../../src/zcash/sources.js';
import { PAYEE, PIN, REFUND_T, USDT } from '../review4/sim.js';

const LIVE = process.env.R5_LIVE === '1';
const LIVE_BLOCKCHAIR = LIVE && process.env.R5_LIVE_BLOCKCHAIR === '1';
/** A coinbase transaction id of mainnet, passed in by the reviewer (found at review time through the ZecBlock block page). */
const COINBASE_TXID = process.env.R5_LIVE_COINBASE_TXID ?? '';
const show = (v: unknown): string => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));
const fixture = (name: string): any => JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url)), 'utf8'));
/** A fetch that keeps the JSON of the last answer, so the test can show what the service really sent. */
const recording = (): { fetch: typeof fetch; last: () => any; http: () => number } => {
  let json: any = null;
  let status = 0;
  const f = (async (url: unknown, init: unknown) => {
    const res = await fetch(url as never, init as never);
    status = res.status;
    try {
      json = await res.clone().json();
    } catch {
      json = null;
    }
    return res;
  }) as unknown as typeof fetch;
  return { fetch: f, last: () => json, http: () => status };
};

describe.skipIf(!LIVE)('review 5 LIVE (R5_LIVE=1)', () => {
  it('1Click: one DRY quote under the rules of draft 4: the real answer carries no deposit address and no other routing', async () => {
    const now = Date.now();
    const terms: Terms = { chainId: 56, token: USDT, payee: PAYEE, amount: 10n ** 18n, expiry: BigInt(Math.floor(now / 1000) + 24 * 3600), reference: 'R5 LIVE dry quote', salt: `0x${'5c'.repeat(32)}` };
    const request = buildQuoteRequest({ terms, ...PIN, refundTo: REFUND_T, dry: true, now });
    expect(request.dry).toBe(true);
    const answer = (await new RouteClient().quote(request)) as any;
    const routing = Object.fromEntries(['virtualChainRecipient', 'virtualChainRefundRecipient', 'customRecipientMsg', 'referral'].map((k) => [k, k in (answer.quoteRequest ?? {}) ? answer.quoteRequest[k] : '(absent)']));
    console.log('R5 LIVE 1Click dry quote:', show({ quoteKeys: Object.keys(answer.quote ?? {}).sort(), depositAddressInAnswer: 'depositAddress' in (answer.quote ?? {}) ? answer.quote.depositAddress : '(absent)', routing, echoKeys: Object.keys(answer.quoteRequest ?? {}).sort() }));
    const v = validateQuoteResponse(request, answer, { terms, ...PIN, now: Date.now() });
    expect(v.depositAddress).toBeNull();
    expect(v.amountInZat).toBeGreaterThan(0n);
    // the honest dry answer is not refused by the two new rules
    expect(answer.quote.depositAddress ?? null).toBeNull();
    for (const k of ['virtualChainRecipient', 'virtualChainRefundRecipient', 'customRecipientMsg']) expect(answer.quoteRequest[k] ?? null, k).toBeNull();
  }, 30_000);

  it('ZecBlock address lookups: the stale-mark fields of the live answers, and the outcome for the recorded unused and used addresses', async () => {
    const unused = fixture('spike05-cipherscan-address-unused.json').body.data.address as string;
    const used = fixture('spike05-cipherscan-address-used.json').body.data.address as string;
    for (const [what, address] of [['unused', unused], ['used', used]] as const) {
      const rec = recording();
      const got = await zecblockAddressSource(rec.fetch).lookup(address);
      const meta = rec.last()?.meta ?? {};
      console.log(`R5 LIVE ZecBlock address (${what}):`, show({ http: rec.http(), outcome: got.outcome, detail: got.detail, txCount: rec.last()?.data?.txCount, meta: { stale: meta.stale, indexedHeight: meta.indexedHeight, source: meta.source, cache: meta.cache, freshness: meta.freshness } }));
      // an honest current answer is not turned into "could not check" by the stale marks of draft 4
      expect(got.outcome, got.detail).not.toBe('COULD_NOT_CHECK');
      if (what === 'used') expect(got.outcome).toBe('HAS_HISTORY');
    }
  }, 60_000);

  it.skipIf(COINBASE_TXID === '')('ZecBlock: a real coinbase transaction never reads as "no transparent input"', async () => {
    const rec = recording();
    const got = await zecblockSource(rec.fetch).getTx(COINBASE_TXID).then((i) => i, (e) => `refused: ${(e as Error).message}`);
    const d = rec.last()?.data?.decoded ?? {};
    console.log('R5 LIVE ZecBlock coinbase:', show({ http: rec.http(), version: d.version, versiongroupid: d.versiongroupid, vin: Array.isArray(d.vin) ? d.vin.map((x: any) => Object.keys(x).sort()) : d.vin, result: typeof got === 'string' ? got : { version: got?.version, height: got?.height, transparentInputs: got?.transparentInputs, outputs: got?.outputs.length } }));
    if (typeof got !== 'string' && got !== null) expect(got.transparentInputs).toBeGreaterThan(0);
  }, 30_000);

  it(`BNB Chain (${BNB_RPC_URL}, read-only): the block and the positions the order rule reads, on a real token transfer found at run time`, async () => {
    const pub = createPublicClient({ chain: bsc, transport: http(BNB_RPC_URL) });
    const reader = pub as unknown as BnbReader;
    expect(await chainIdProblem(reader)).toBeNull();
    const head = await pub.getBlockNumber();
    const transferEvent = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
    let found: { hash: Hex; to: Address; blockNumber: bigint; lastIndex: number; sum: bigint; txIndex: number; position: number } | null = null;
    let blockLogs = 0;
    for (let back = 20n; back <= 22n && found === null; back++) {
      const receipts = await reader.getBlockReceipts!({ blockNumber: head - back });
      const flat = receipts.flatMap((r) => r.logs);
      blockLogs = flat.length;
      // log indexes are counted over the block: 0, 1, 2, ... in the order of the receipts
      expect(flat.map((l) => l.logIndex)).toEqual(flat.map((_l, i) => i));
      for (const r of receipts) {
        if (r.status !== 'success') continue;
        r.logs.forEach((l, position) => {
          if (found !== null || l.address.toLowerCase() !== USDT.toLowerCase() || l.logIndex === position) return;
          try {
            const ev = decodeEventLog({ abi: [transferEvent], topics: l.topics, data: l.data, strict: true });
            if (ev.args.value === 0n) return;
            // every transfer of the token to that address inside the transaction
            const same = r.logs.filter((x) => {
              if (x.address.toLowerCase() !== USDT.toLowerCase()) return false;
              try {
                const e = decodeEventLog({ abi: [transferEvent], topics: x.topics, data: x.data, strict: true });
                return e.args.to === ev.args.to && e.args.value > 0n;
              } catch {
                return false;
              }
            });
            const sum = same.reduce((n, x) => n + decodeEventLog({ abi: [transferEvent], topics: x.topics, data: x.data, strict: true }).args.value, 0n);
            found = { hash: r.transactionHash, to: ev.args.to, blockNumber: r.blockNumber, lastIndex: Math.max(...same.map((x) => x.logIndex)), sum, txIndex: r.transactionIndex, position };
          } catch {
            // not a standard Transfer log
          }
        });
      }
    }
    expect(found, 'a USDT transfer whose block-wide log index differs from its place in the transaction').not.toBeNull();
    const f = found!;
    const block = await pub.getBlock({ blockNumber: f.blockNumber });
    const got = await readDestinationTx(reader, { txHash: f.hash, token: USDT, invoiceAddress: f.to });
    console.log('R5 LIVE BNB Chain:', show({ head, block: f.blockNumber, logsInBlock: blockLogs, typeOfBlockNumber: typeof block.number, tx: f.hash, placeInsideTransaction: f.position, blockWideLogIndex: f.lastIndex, transactionIndex: f.txIndex, read: got }));
    // the block returned is the block asked for (R4-F6), and the positions are the block-wide ones (R4-F8)
    expect(typeof block.number).toBe('bigint');
    expect(got).toEqual({ state: 'success', kind: 'erc20', amount: f.sum, blockNumber: f.blockNumber, blockTime: Number(block.timestamp), logIndex: f.lastIndex, transactionIndex: f.txIndex });
    expect(f.lastIndex).not.toBe(f.position);
  }, 90_000);
});

describe.skipIf(!LIVE_BLOCKCHAIR || COINBASE_TXID === '')('review 5 LIVE Blockchair (R5_LIVE_BLOCKCHAIR=1): one request, a real coinbase transaction', () => {
  it('what the service answers for a coinbase: the status code of the service, is_coinbase, the input count', async () => {
    const rec = recording();
    const got = await blockchairSource(rec.fetch).getTx(COINBASE_TXID).then((i) => i, (e) => `refused: ${(e as Error).message}`);
    const j = rec.last();
    const t = j?.data?.[COINBASE_TXID]?.transaction;
    console.log('R5 LIVE Blockchair coinbase:', show({ http: rec.http(), contextCode: j?.context?.code, contextCache: j?.context?.cache, isCoinbase: t?.is_coinbase, inputCount: t?.input_count, inputsListed: j?.data?.[COINBASE_TXID]?.inputs?.length, version: t?.version, result: typeof got === 'string' ? got : { height: got?.height, transparentInputs: got?.transparentInputs, outputs: got?.outputs.length } }));
    // A refusal (HTTP 430) is an honest outcome here: it is reported, not hidden.
    if (typeof got !== 'string' && got !== null) expect(got.transparentInputs).toBeGreaterThan(0);
  }, 30_000);
});

describe.skipIf(!LIVE_BLOCKCHAIR || COINBASE_TXID !== '')('review 5 LIVE Blockchair (R5_LIVE_BLOCKCHAIR=1, no coinbase id given): one address request', () => {
  it('the recorded unused address: what the live answer looks like, its stale-mark field, and the outcome', async () => {
    const unused = fixture('spike05-cipherscan-address-unused.json').body.data.address as string;
    const rec = recording();
    const got = await blockchairAddressSource(rec.fetch).lookup(unused);
    console.log('R5 LIVE Blockchair address (unused):', show({ http: rec.http(), outcome: got.outcome, detail: got.detail, context: rec.last()?.context, entry: rec.last()?.data?.[unused] }));
    // A refusal (HTTP 430) is an honest outcome here: it is reported, not hidden. An answer must not say "has history".
    expect(got.outcome).not.toBe('HAS_HISTORY');
  }, 30_000);
});
