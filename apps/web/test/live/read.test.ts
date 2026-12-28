import { BRIDGE } from '@payeeonly/session';
import { describe, expect, test } from 'vitest';
import { DAY, bnbHead, bridgeDay, bridgeNow, goOn, zcashHead, type Level } from '../../src/live/read.ts';

const NOW = Date.UTC(2026, 11, 28, 5, 0, 0);
const HEAD = 230_900_000;
const HOUR = 3_600_000;

/** A synthetic NEAR node with a block every `pace` milliseconds, whose supply is its height. */
function node({ pace = 572, late = 0, limit = Infinity } = {}) {
  const asked: string[] = [];
  const answer = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });
  const ask = (async (url: string, init: RequestInit) => {
    expect(url).toBe(BRIDGE.rpc);
    const { method, params } = JSON.parse(String(init.body)) as { method: string; params: { block_id?: number } };
    asked.push(method);
    if (asked.length > limit) return answer({ error: 'too many requests from this address' }, 429);
    const height = params.block_id ?? HEAD;
    if (method === 'block') return answer({ result: { header: { height, timestamp_nanosec: `${BigInt(NOW - late - (HEAD - height) * pace) * 1_000_000n}` } } });
    return answer({ result: { result: [...Buffer.from(`"${height}"`)], block_height: height } });
  }) as unknown as typeof fetch;
  return { ask, asked };
}

describe('the ZEC on the bridge over a day', () => {
  test.each([420, 572, 900])('thirteen moments, two hours apart by the clock of the blocks, at %i ms for a block', async (pace) => {
    const { ask, asked } = node({ pace });
    const day = await bridgeDay(ask, NOW);
    expect(day).toHaveLength(13);
    expect(day.at(-1)).toEqual({ time: NOW, zat: BigInt(HEAD) });
    day.forEach((l, i) => expect(Math.abs(l.time - (NOW - DAY + i * 2 * HOUR))).toBeLessThan(2000));
    // The node answers 60 questions a minute: a reload has to be possible.
    expect(asked.length).toBeLessThanOrEqual(28);
  });
  test('a node that hangs behind is not taken for now', async () => {
    await expect(bridgeDay(node({ late: 6 * 60_000 }).ask, NOW)).rejects.toThrow('not of now');
    await expect(bridgeNow(node({ late: 6 * 60_000 }).ask, NOW)).rejects.toThrow('not of now');
  });
  test('a day with a hole in it is no day', async () => void (await expect(bridgeDay(node({ limit: 20 }).ask, NOW)).rejects.toThrow('HTTP 429')));
});

describe('the day goes on', () => {
  const day: Level[] = Array.from({ length: 13 }, (_, i) => ({ time: NOW - DAY + i * 2 * HOUR, zat: BigInt(i) }));
  const later = (ms: number): Level => ({ time: NOW + ms, zat: 99n });
  test('the last moment moves, and the first one stays until it is a day old', () => {
    const next = goOn(day, later(60_000));
    expect(next).toHaveLength(14);
    expect(goOn(next, later(120_000)).map((l) => l.time)).toEqual([...day.map((l) => l.time), NOW + 120_000]);
  });
  test('for a whole day, minute by minute: never longer than a day and a step, always in order', () => {
    let now = day;
    for (let m = 1; m <= 24 * 60; m++) {
      now = goOn(now, later(m * 60_000));
      const [first, last] = [now[0] as Level, now.at(-1) as Level];
      expect(last.time - first.time).toBeLessThanOrEqual(DAY + HOUR);
      expect(last.time - first.time).toBeGreaterThanOrEqual(DAY - HOUR - 60_000);
      expect(now.length).toBeLessThanOrEqual(15);
      expect(now.every((l, i) => i === 0 || l.time > (now[i - 1] as Level).time)).toBe(true);
    }
    // Of the old day only its end is left, a day ago now.
    expect(now.filter((l) => l.zat !== 99n)).toEqual(day.slice(-1));
  });
  test('the same block again changes nothing', () => expect(goOn(day, day.at(-1) as Level)).toEqual(day));
});

describe('the newest blocks', () => {
  const saying = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  test('of Zcash', async () => expect(await zcashHead(saying({ data: [{ height: '3723266', timestamp: '1798434579' }] }), 1798434579000 + 20 * 60_000)).toEqual({ height: 3723266, time: 1798434579000 }));
  test.each([[{}], [{ data: [] }], [{ data: [{ height: '-1', timestamp: '1' }] }], [{ data: [{ height: 'x', timestamp: '1' }] }], [{ data: [{ height: '5' }] }]])('an answer of another shape is none: %j', async (body) => {
    await expect(zcashHead(saying(body), 5000)).rejects.toThrow();
  });
  test('an error is none', async () => void (await expect(zcashHead(saying({ data: [{ height: '5', timestamp: '5' }] }, 500), 5000)).rejects.toThrow('HTTP 500')));
  test('a service that hangs behind has no newest block', async () => {
    const old = 1798434579000 + 31 * 60_000;
    await expect(zcashHead(saying({ data: [{ height: '3723266', timestamp: '1798434579' }] }), old)).rejects.toThrow('not of now');
    await expect(bnbHead({ getBlock: (async () => ({ number: 5n, timestamp: 1798434579n })) as never }, 1798434579000 + 6 * 60_000)).rejects.toThrow('not of now');
  });
  test('of BNB Chain', async () => expect(await bnbHead({ getBlock: (async () => ({ number: 141_923_380n, timestamp: 1798434579n })) as never }, 1798434579000)).toEqual({ height: 141923380, time: 1798434579000 }));
});
