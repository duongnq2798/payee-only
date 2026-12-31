// The simulated route: an HTTP service in memory. The library's own RouteClient talks to it, so every answer and every
// refusal goes through the readers a real one goes through. All prices and times are made up and round.
import { ASSET_ID_USDT_BNB, ASSET_ID_ZEC, RouteClient, USDT_BNB, USDT_DECIMALS, ZEC_DECIMALS, formatZatoshi, type QuoteRequest, type QuoteResponse } from '@zecpay/core';
import { formatUnits } from 'viem';
import { paymentsNow } from './bridge.js';
import { signQuote } from './signature.js';
import { bnbHash, namedAddress, patternedAccount, zcashTxid, type Deposit, type Payment, type Sim, type World } from './world.js';

/** Round, and near what the route asked on 2026-12-24. */
const USD_PER_ZEC = 750n;
/** Amounts of ZEC are rounded up to 0.00001. */
const STEP_ZAT = 1000n;
/** What the simulated route keeps: an answer costs 101 percent of the amount. */
const COST_PERCENT = 101n;
/** After the payment, at speed 1. */
const PHASES_MS = { knownAt: 15_000, minedAt: 75_000, processingAt: 90_000, deliveredAt: 470_000, doneAt: 480_000 } as const;

export interface RouteSettings {
  speed: number;
  /** Percent by which a payment costs more ZEC than at the start. */
  priceMove: number;
  /** The smallest amount quoted, in base units of the token. */
  minimum: bigint | null;
  /** How far the clock of this computer runs ahead of the clock of the route. */
  clockSkewMs: number;
}

function phaseTimes(at: number, speed: number): Pick<Payment, keyof typeof PHASES_MS> {
  const then = (ms: number): number => at + Math.round(ms / speed);
  return {
    knownAt: then(PHASES_MS.knownAt),
    minedAt: then(PHASES_MS.minedAt),
    processingAt: then(PHASES_MS.processingAt),
    deliveredAt: then(PHASES_MS.deliveredAt),
    doneAt: then(PHASES_MS.doneAt),
  };
}

/** Shielded ZEC goes out. The transaction id. */
export const sendZec = (sim: Sim, to: string, zat: bigint, speed: number): string =>
  sim.change((w) => {
    const n = ++w.seq;
    const at = sim.now();
    w.payments.push({ txid: zcashTxid(n), to, zat: zat.toString(), at, ...phaseTimes(at, speed), deliveryHash: bnbHash('delivery', n) });
    return zcashTxid(n);
  });

export const paymentsTo = (w: World, address: string): Payment[] => paymentsNow(w).filter((p) => p.to === address);

/** The payment with which the deposit address had received the quoted amount; null while it has not. */
export function fundingOf(w: World, d: Deposit): Payment | null {
  let sum = 0n;
  for (const p of paymentsTo(w, d.address)) {
    sum += BigInt(p.zat);
    if (sum >= BigInt(d.quote.quote.amountIn)) return p;
  }
  return null;
}

const amountInFor = (amount: bigint, priceMove: number): bigint => {
  const over = amount * COST_PERCENT * BigInt(100 + priceMove) * 10n ** BigInt(ZEC_DECIMALS);
  const under = 100n * 100n * USD_PER_ZEC * 10n ** BigInt(USDT_DECIMALS) * STEP_ZAT;
  return ((over + under - 1n) / under) * STEP_ZAT;
};
const usd = (amount: bigint): string => Number(formatUnits(amount, USDT_DECIMALS)).toFixed(2);

type Answer = { status: number; body: unknown };
const refusal = (status: number, message: string): Answer => ({ status, body: { message } });

function tokens(sim: Sim, s: RouteSettings): Answer {
  const priceUpdatedAt = new Date(sim.now()).toISOString();
  const zec = { assetId: ASSET_ID_ZEC, decimals: ZEC_DECIMALS, blockchain: 'zec', symbol: 'ZEC', price: sim.usdPerZec(), priceUpdatedAt };
  const usdt = { assetId: ASSET_ID_USDT_BNB, decimals: USDT_DECIMALS, blockchain: 'bsc', symbol: 'USDT', price: 1, priceUpdatedAt, contractAddress: USDT_BNB.toLowerCase() };
  return { status: 200, body: sim.has('route-pair-missing') ? [zec] : [zec, usdt] };
}

/** The price moves for the pools as well. */
export const usdPerZec = (s: RouteSettings): number => (Number(USD_PER_ZEC) * 100) / (100 + s.priceMove);

function quote(sim: Sim, s: RouteSettings, req: QuoteRequest): Answer {
  if (sim.has('route-paused')) return refusal(400, 'Quoting for this pair is not available (simulated)');
  const amount = BigInt(req.amount);
  if (s.minimum !== null && amount < s.minimum) return refusal(400, `Amount is too low for bridge, try at least ${s.minimum}`);
  const amountIn = amountInFor(amount, s.priceMove);
  const withDeposit = !req.dry || sim.has('quote-dry-deposit');
  return sim.change((w) => {
    const n = ++w.seq;
    const answer: QuoteResponse = {
      quote: {
        amountIn: amountIn.toString(),
        amountInFormatted: formatZatoshi(amountIn),
        amountInUsd: usd((amount * COST_PERCENT) / 100n),
        minAmountIn: amountIn.toString(),
        amountOut: req.amount,
        amountOutFormatted: formatUnits(amount, USDT_DECIMALS),
        amountOutUsd: usd(amount),
        minAmountOut: req.amount,
        timeEstimate: Math.ceil(PHASES_MS.doneAt / 1000 / s.speed),
        ...(req.dry ? {} : { deadline: req.deadline }),
        ...(withDeposit ? { depositAddress: namedAddress('t1SimuLatedDeposit', n) } : {}),
      },
      quoteRequest: { ...req, ...(sim.has('quote-other-recipient') ? { recipient: patternedAccount('bb') } : {}) },
      signature: '',
      timestamp: new Date(sim.now() - s.clockSkewMs).toISOString(),
      correlationId: `simulated-${n}`,
    };
    if (!req.dry) {
      const end = sim.has('route-refund') ? 'refunded' : sim.has('route-failure') ? 'failed' : 'delivered';
      w.deposits.push({ address: answer.quote.depositAddress as string, quote: answer, end });
    }
    return { status: 200, body: answer };
  });
}

function stateOf(w: World, d: Deposit, now: number): string {
  const first = paymentsTo(w, d.address)[0];
  if (!first || now < first.knownAt) return 'PENDING_DEPOSIT';
  const p = fundingOf(w, d);
  if (!p) return 'INCOMPLETE_DEPOSIT';
  if (now < p.processingAt) return 'KNOWN_DEPOSIT_TX';
  if (now < p.doneAt) return 'PROCESSING';
  return { delivered: 'SUCCESS', refunded: 'REFUNDED', failed: 'FAILED' }[d.end];
}

function status(sim: Sim, address: string): Answer {
  const w = sim.world();
  const d = w.deposits.find((x) => x.address === address);
  if (!d) return refusal(404, 'simulated: no record of this deposit address');
  const now = sim.now();
  const seen = paymentsTo(w, address).filter((p) => now >= p.knownAt);
  const state = stateOf(w, d, now);
  const received = seen.reduce((n, p) => n + BigInt(p.zat), 0n);
  const hashes = (list: string[]): unknown => (sim.has('status-bad-hashes') ? [{ hash: 'simulated: no hash' }, 7] : list.map((hash) => ({ hash, explorerUrl: '' })));
  const swapDetails = {
    originChainTxHashes: hashes(seen.map((p) => p.txid)),
    destinationChainTxHashes: hashes(state === 'SUCCESS' ? [(fundingOf(w, d) as Payment).deliveryHash] : []),
    depositedAmount: seen.length > 0 ? received.toString() : null,
    amountIn: state === 'SUCCESS' ? d.quote.quote.amountIn : null,
    amountOut: state === 'SUCCESS' ? d.quote.quote.amountOut : null,
    refundedAmount: state === 'REFUNDED' ? received.toString() : '0',
    refundReason: state === 'REFUNDED' ? 'simulated' : null,
  };
  // An unreadable record: `swapDetails` is no object, which the library refuses.
  const record = { quoteResponse: d.quote, status: state, updatedAt: new Date(now).toISOString(), correlationId: d.quote.correlationId };
  return { status: 200, body: { ...record, swapDetails: sim.has('status-unreadable') ? 'simulated: unreadable' : swapDetails } };
}

export function simulatedRoute(sim: Sim, settings: RouteSettings): RouteClient {
  const answer = (url: URL, body: string | undefined): Answer => {
    const sent = (body === undefined ? {} : JSON.parse(body)) as QuoteRequest & { depositAddress: string };
    const [service, ask] = {
      '/v0/tokens': ['routeTokens', () => tokens(sim, settings)] as const,
      '/v0/quote': [sent.dry ? 'routeQuoteDry' : 'routeQuoteReal', () => quote(sim, settings, sent)] as const,
      '/v0/status': ['routeStatus', () => status(sim, url.searchParams.get('depositAddress') ?? '')] as const,
      '/v0/deposit/submit': ['routeSubmit', () => status(sim, sent.depositAddress)] as const,
    }[url.pathname] ?? [null, () => refusal(404, 'simulated: no such service')];
    if (service) sim.count(service);
    if (sim.has('route-unreachable')) throw new Error('simulated: the route cannot be reached');
    return sim.has('route-busy') ? refusal(429, 'simulated: too many requests') : ask();
  };
  const fetchInMemory = async (input: string, init?: { body?: string }): Promise<{ ok: boolean; status: number; text(): Promise<string> }> => {
    const url = new URL(input);
    const a = answer(url, init?.body);
    if (url.pathname === '/v0/quote' && a.status === 200) {
      const signed = await signQuote(a.body as QuoteResponse);
      a.body = signed;
      // The record of a deposit address holds the quote as it was signed.
      const { depositAddress } = signed.quote;
      if (!signed.quoteRequest.dry) sim.change((w) => w.deposits.forEach((d) => d.address === depositAddress && (d.quote = signed)));
      if (!signed.quoteRequest.dry && sim.has('quote-swapped')) a.body = { ...signed, quote: { ...signed.quote, depositAddress: namedAddress('t1SimuLatedThief') } };
    }
    return { ok: a.status === 200, status: a.status, text: async () => JSON.stringify(a.body) };
  };
  // The client reads `ok`, `status` and `text()` of an answer, and nothing else.
  return new RouteClient({ baseUrl: 'https://simulated-route.invalid', fetch: fetchInMemory as unknown as typeof fetch });
}
