// What the page asks of three public services. The answers are read strictly: one of another shape throws, and the page then
// says that the service gave no answer.
import type { BnbReader } from '@zecpay/core';
import { ZECBLOCK_API_URL } from '@zecpay/core';
import { LIMITS } from '@payeeonly/session';
import { nodeWith, type Moment } from '@payeeonly/session/browser/near';

export interface Head {
  height: number;
  /** The time in the block, in milliseconds. */
  time: number;
}
/** The ZEC that the bridge has credited and not paid out, at the time of a block. */
export interface Level {
  time: number;
  zat: bigint;
}

export const DAY = 24 * 3_600_000;
/** The node answers 60 questions of one address in a minute, and a moment takes two. With one for every second hour the page
 *  can be loaded twice in a minute, and a payment on another tab still finds out whether the bridge moves. */
const MOMENTS = 12;
const APART = DAY / MOMENTS;
/** NEAR makes a block in about 0.6 seconds. The first look back is a guess with this; its block says how fast they came. */
const BLOCKS_PER_DAY = 151_000;
/** A block older than this is not the newest one: the service hangs behind. Zcash can be without a block for many minutes. */
const ZCASH_BEHIND_MS = 30 * 60_000;
/** So many moments are read at the same time, with two questions each. */
const AT_ONCE = 6;

const whole = (v: unknown): number => {
  const n = typeof v === 'string' && /^\d{1,15}$/.test(v) ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0) throw new Error('no whole number');
  return n;
};

/** An old number is never taken for one of now. */
function ofNow<T extends { time: number }>(block: T, now: number, within: number): T {
  if (Math.abs(now - block.time) > within) throw new Error('the newest block of this service is not of now');
  return block;
}

export async function zcashHead(ask: typeof fetch, now: number): Promise<Head> {
  const answer = await ask(`${ZECBLOCK_API_URL}/blocks?limit=1`, { credentials: 'omit', signal: AbortSignal.timeout(LIMITS.answerWithinMs) });
  if (!answer.ok) throw new Error(`ZecBlock answered with HTTP ${answer.status}`);
  const { data } = (await answer.json()) as { data?: Array<{ height?: unknown; timestamp?: unknown }> };
  return ofNow({ height: whole(data?.[0]?.height), time: whole(data?.[0]?.timestamp) * 1000 }, now, ZCASH_BEHIND_MS);
}

export async function bnbHead(bnb: Pick<BnbReader, 'getBlock'>, now: number): Promise<Head> {
  const { number, timestamp } = await bnb.getBlock({ blockTag: 'latest' });
  return ofNow({ height: whole(Number(number)), time: whole(Number(timestamp)) * 1000 }, now, LIMITS.clockBlockMs);
}

const levelOf = ({ time, supply }: { time: number; supply: string }): Level => ({ time, zat: BigInt(supply) });
const node = (ask: typeof fetch): ReturnType<typeof nodeWith> => nodeWith(ask, AbortSignal.timeout(LIMITS.answerWithinMs));

async function newest(near: ReturnType<typeof nodeWith>, now: number): Promise<Moment> {
  const block = ofNow(await near.block({ finality: 'final' }), now, LIMITS.clockBlockMs);
  return { ...block, supply: await near.supply(block.height) };
}

export const bridgeNow = async (ask: typeof fetch, now: number): Promise<Level> => levelOf(await newest(node(ask), now));

/** The last day in steps of two hours, from the oldest to the one of now. */
export async function bridgeDay(ask: typeof fetch, now: number): Promise<Level[]> {
  const near = node(ask);
  const head = await newest(near, now);
  const guess = await near.moment(head.height - BLOCKS_PER_DAY);
  const pace = (head.height - guess.height) / (head.time - guess.time);
  if (!(pace > 0)) throw new Error('the times of the NEAR blocks make no sense');
  const heights = Array.from({ length: MOMENTS }, (_, i) => head.height - Math.round((MOMENTS - i) * APART * pace));
  const levels: Level[] = [];
  for (let i = 0; i < heights.length; i += AT_ONCE) levels.push(...(await Promise.all(heights.slice(i, i + AT_ONCE).map(near.moment))).map(levelOf));
  levels.push(levelOf(head));
  if (levels.some((l, i) => i > 0 && l.time <= (levels[i - 1] as Level).time)) throw new Error('the times of the NEAR blocks make no sense');
  return levels;
}

/** The day goes on: what is older than a day falls off, and between two steps only the last moment moves. */
export function goOn(day: readonly Level[], now: Level): Level[] {
  const steps = day.slice(0, -1).filter((l) => l.time > now.time - DAY - APART / 2);
  const last = day.at(-1);
  const isStep = last !== undefined && last.time - (steps.at(-1)?.time ?? 0) >= APART;
  return [...steps, ...(isStep ? [last] : []), now].filter((l, i, all) => i === 0 || l.time > (all[i - 1] as Level).time);
}
