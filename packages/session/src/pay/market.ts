// What ZEC costs outside the route (docs/SESSION.md section 5.4, M15). The 2 and the 10 percent of a press compare the route with
// itself: a price that is wrong in both of its answers is found only by asking somebody else.
import { USDT_DECIMALS, ZEC_DECIMALS } from '@zecpay/core';
import { parseAbi, type Address } from 'viem';
import { LIMITS, MARKET } from '../config.js';
import type { BnbCalls, Clock } from '../ports.js';
import { orElse, within } from './context.js';

const poolAbi = parseAbi(['function observe(uint32[] secondsAgos) view returns (int56[] tickCumulatives, uint160[] secondsPerLiquidity)']);

/** No pool of Uniswap v3 or PancakeSwap v3 can stand further out. */
const MAX_TICK = 887_272;

/** USDT for one ZEC in this pool, over the last MARKET.seconds; null when it does not say. Both tokens have 18 decimals. */
async function priceIn(bnb: BnbCalls, address: Address): Promise<number | null> {
  const [[then, now] = []] = await bnb.readContract({ address, abi: poolAbi, functionName: 'observe', args: [[MARKET.seconds, 0]] });
  if (typeof then !== 'bigint' || typeof now !== 'bigint') return null;
  const tick = Number(now - then) / MARKET.seconds;
  return Math.abs(tick) <= MAX_TICK ? 1.0001 ** tick : null;
}

/** What this amount of USDT costs in zatoshi by the median of the pools; null when too few of them answer in time. */
export async function marketZat(ports: { bnb: BnbCalls; clock: Clock }, amount: bigint): Promise<number | null> {
  const answers = await Promise.all(MARKET.pools.map((pool) => within(ports.clock, LIMITS.sideAnswerMs, () => orElse(() => priceIn(ports.bnb, pool), null), null)));
  const prices = answers.filter((p) => p !== null).sort((a, b) => a - b);
  if (prices.length < MARKET.least) return null;
  const price = ((prices[(prices.length - 1) >> 1] as number) + (prices[prices.length >> 1] as number)) / 2;
  return ((Number(amount) / 10 ** USDT_DECIMALS) * 10 ** ZEC_DECIMALS) / price;
}

/** By how many percent this many zatoshi are above the market, rounded; null when that is no reason for a question. */
export function percentAbove(zat: bigint, market: number | null): number | null {
  if (market === null) return null;
  const percent = (Number(zat) / market) * 100;
  return percent > MARKET.askPercent ? Math.round(percent - 100) : null;
}
