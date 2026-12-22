// Review 4, LIVE checks. Skipped unless R4_LIVE=1. Read-only and within the limits of the review:
//   1Click: ONE dry quote ("dry": true; no deposit address is created). ZecBlock: one request. ChainSafe proxy: two
//   requests (GetTransaction, GetBlock). Public BNB Chain RPC: eth_chainId. Blockchair: one request, only with
//   R4_LIVE_BLOCKCHAIR=1 (it has been refusing this machine with HTTP 430).
// Nothing is sent to any chain. The refund address of the dry request is a SIMULATED address (a fixed hash160, no key).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createPublicClient, http } from 'viem';
import { bsc } from 'viem/chains';
import { describe, expect, it } from 'vitest';
import { chainIdProblem, type BnbReader } from '../../src/bnb.js';
import { BNB_RPC_URL } from '../../src/constants.js';
import { invoiceAddress } from '../../src/invoice.js';
import { QuoteValidationError, RouteClient, buildQuoteRequest, formatZatoshi, validateQuoteResponse } from '../../src/route.js';
import type { Terms } from '../../src/terms.js';
import { blockchairSource, chainsafeLightwalletdSource, sameTxFacts, zecblockSource, type ZcashTxInfo } from '../../src/zcash/sources.js';
import { PAYEE, PIN, REFUND_T, USDT } from './sim.js';

const LIVE = process.env.R4_LIVE === '1';
const LIVE_BLOCKCHAIR = LIVE && process.env.R4_LIVE_BLOCKCHAIR === '1';
const show = (v: unknown): string => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));
interface TxFixture { label: string; txid: string; height: number; version: number }
const v5 = (JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/zcash-tx.json', import.meta.url)), 'utf8')) as TxFixture[]).find((t) => t.label === 'v5 shielded to transparent') as TxFixture;
const RECORDED_V5_BLOCKTIME = (JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/spike05-cipherscan-tx-v5.json', import.meta.url)), 'utf8')) as { body: { data: { decoded: { blocktime: number } } } }).body.data.decoded.blocktime;
let fromZecblock: ZcashTxInfo | null = null;

describe.skipIf(!LIVE)('review 4 LIVE (R4_LIVE=1)', () => {
  it('1Click: one DRY quote, built and validated by the public functions under the stricter rules', async () => {
    const now = Date.now();
    const terms: Terms = { chainId: 56, token: USDT, payee: PAYEE, amount: 10n ** 18n, expiry: BigInt(Math.floor(now / 1000) + 24 * 3600), reference: 'R4 LIVE dry quote', salt: `0x${'5a'.repeat(32)}` };
    const request = buildQuoteRequest({ terms, ...PIN, refundTo: REFUND_T, dry: true, now });
    expect(request.dry).toBe(true);
    expect(request.recipient).toBe(invoiceAddress(terms, PIN));
    const answer = (await new RouteClient().quote(request)) as any;
    const v = validateQuoteResponse(request, answer, { terms, ...PIN, now: Date.now() });
    console.log('R4 LIVE 1Click dry quote:', show({
      amountInZat: v.amountInZat, amountInFormatted: v.amountInFormatted, depositAddress: v.depositAddress, quoteDeadline: v.quoteDeadline,
      echo: { dry: answer.quoteRequest?.dry, slippageTolerance: answer.quoteRequest?.slippageTolerance, deadline: answer.quoteRequest?.deadline, recipientIsInvoiceAddress: answer.quoteRequest?.recipient === request.recipient },
      quoteKeys: Object.keys(answer.quote ?? {}).sort(), echoKeys: Object.keys(answer.quoteRequest ?? {}).sort(),
    }));
    expect(v.depositAddress).toBeNull();
    expect(v.amountInZat).toBeGreaterThan(0n);
    expect(v.amountInFormatted).toBe(formatZatoshi(v.amountInZat));
    expect(answer.quoteRequest.dry).toBe(true);
    expect(answer.quoteRequest.slippageTolerance).toBe(100);
    // the same answer inside the 110% bound of itself, and refused against an indicative amount it exceeds
    expect(validateQuoteResponse(request, answer, { terms, ...PIN, now: Date.now(), indicativeAmountIn: v.amountInZat }).amountInZat).toBe(v.amountInZat);
    let codes: string[] = [];
    try {
      validateQuoteResponse(request, answer, { terms, ...PIN, now: Date.now(), indicativeAmountIn: (v.amountInZat * 100n) / 111n });
    } catch (e) {
      codes = (e as QuoteValidationError).problems.map((p) => p.code);
    }
    expect(codes).toEqual(['AMOUNT_IN_TOO_HIGH']);
    // the live answer is refused for terms of another salt (another invoice address)
    try {
      validateQuoteResponse(request, answer, { terms: { ...terms, salt: `0x${'5b'.repeat(32)}` }, ...PIN, now: Date.now() });
      codes = [];
    } catch (e) {
      codes = (e as QuoteValidationError).problems.map((p) => p.code);
    }
    expect(codes).toEqual(['RECIPIENT', 'RECIPIENT']);
  }, 30_000);

  it('ZecBlock: the recorded v5 transaction, read live (one request)', async () => {
    fromZecblock = await zecblockSource().getTx(v5.txid);
    console.log('R4 LIVE ZecBlock v5:', show({ height: fromZecblock?.height, blockTime: fromZecblock?.blockTime, transparentInputs: fromZecblock?.transparentInputs, outputs: fromZecblock?.outputs.length }));
    expect(fromZecblock).toMatchObject({ txid: v5.txid, version: 5, height: v5.height, blockTime: RECORDED_V5_BLOCKTIME });
  }, 30_000);

  it('ChainSafe proxy: the same transaction with its block time from GetBlock (two requests); it agrees with ZecBlock', async () => {
    const asked: string[] = [];
    const counting = (async (url: unknown, init: unknown) => {
      asked.push(String(url).split('/').pop() as string);
      return fetch(url as never, init as never);
    }) as unknown as typeof fetch;
    const c = await chainsafeLightwalletdSource(counting).getTx(v5.txid);
    console.log('R4 LIVE ChainSafe v5:', show({ height: c?.height, blockTime: c?.blockTime, transparentInputs: c?.transparentInputs, outputs: c?.outputs.length, asked }));
    expect(asked).toEqual(['GetTransaction', 'GetBlock']);
    expect(c).toMatchObject({ txid: v5.txid, height: v5.height, blockTime: RECORDED_V5_BLOCKTIME });
    if (fromZecblock) expect(sameTxFacts(fromZecblock, c as ZcashTxInfo)).toBe(true);
  }, 30_000);

  it(`BNB Chain: ${BNB_RPC_URL} reports chain id 56 (eth_chainId, read-only)`, async () => {
    const client = createPublicClient({ chain: bsc, transport: http(BNB_RPC_URL) }) as unknown as BnbReader;
    expect(await chainIdProblem(client)).toBeNull();
  }, 30_000);
});

describe.skipIf(!LIVE_BLOCKCHAIR)('review 4 LIVE Blockchair (R4_LIVE_BLOCKCHAIR=1): one request', () => {
  it('the recorded v5 transaction: what the service answers', async () => {
    let seen: Record<string, unknown> = {};
    const recording = (async (url: unknown, init: unknown) => {
      const res = await fetch(url as never, init as never);
      let json: any = null;
      try {
        json = await res.clone().json();
      } catch {
        // not JSON
      }
      const entry = json?.data?.[v5.txid];
      seen = { http: res.status, contextCode: json?.context?.code, contextKeys: json?.context ? Object.keys(json.context).sort() : null, transactionKeys: entry?.transaction ? Object.keys(entry.transaction).sort() : null, isCoinbase: entry?.transaction?.is_coinbase, time: entry?.transaction?.time };
      return res;
    }) as unknown as typeof fetch;
    const got = await blockchairSource(recording).getTx(v5.txid).then((i) => i, (e) => `refused: ${(e as Error).message}`);
    console.log('R4 LIVE Blockchair v5:', show({ seen, result: typeof got === 'string' ? got : { height: got?.height, blockTime: got?.blockTime, transparentInputs: got?.transparentInputs, outputs: got?.outputs.length } }));
    // A refusal (HTTP 430) is an honest outcome here: it is reported, not hidden.
    if (typeof got !== 'string' && got !== null) expect(got).toMatchObject({ txid: v5.txid, height: v5.height });
  }, 30_000);
});
