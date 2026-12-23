// The real port for the bridge over a synthetic NEAR node: the shapes were seen on 2026-12-23 (spikes/08-bridge-pulse).
import { afterEach, describe, expect, it, test, vi } from 'vitest';
import { bridgePulse } from '../../src/browser/bridge.js';
import { browserPorts } from '../../src/browser/index.js';
import { BRIDGE, LIMITS } from '../../src/config.js';
import { settled } from '../clock.js';
import { fakeLocalStorage, fakeWindow } from './fakes.js';

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 23, 13, 0, 0);
const HEAD = 230_330_000;

interface Rpc {
  method: string;
  params: { finality?: string; block_id?: number; request_type?: string; account_id?: string; method_name?: string; args_base64?: string };
}
const bytes = (text: string): number[] => [...Buffer.from(text)];

/** A node whose bridge recorded something last at `quietMs` before the newest block, and all the time before that. */
function node(o: { quietMs: number; pace?: number; headAge?: number }) {
  const pace = o.pace ?? 574;
  const headTime = NOW - (o.headAge ?? 2000);
  const n = {
    headTime,
    /** The time of a block. A test bends it. */
    timeOf: (height: number): number => headTime - (HEAD - height) * pace,
    missing: new Set<number>(),
    /** Answers in place of the right one; undefined: the right one. */
    instead: (_q: Rpc): unknown => undefined,
    asked: [] as Array<{ url: string; init: RequestInit; q: Rpc }>,
    heights: (): number[] => [...new Set(n.asked.flatMap(({ q }) => (q.method === 'query' ? [q.params.block_id as number] : [])))].sort((a, b) => b - a),
    supplyAt: (height: number): string => {
      const quietSince = headTime - o.quietMs;
      return n.timeOf(height) >= quietSince ? '14711304672797' : `${14_711_304_000_000 + height}`;
    },
    async fetch(url: string, init: RequestInit): Promise<Response> {
      const q = JSON.parse(String(init.body)) as Rpc;
      n.asked.push({ url, init, q });
      const other = await n.instead(q);
      if (other !== undefined) return other instanceof Response ? other : new Response(JSON.stringify(other));
      const height = q.params.block_id ?? HEAD;
      if (n.missing.has(height)) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { name: 'HANDLER_ERROR', cause: { name: 'UNKNOWN_BLOCK', info: {} }, code: -32000 } }), { status: 422 });
      const nanoseconds = BigInt(Math.round(n.timeOf(height))) * 1_000_000n;
      const result = q.method === 'block' ? { header: { height, timestamp: Number(nanoseconds), timestamp_nanosec: `${nanoseconds}` } } : { result: bytes(`"${n.supplyAt(height)}"`), logs: [], block_height: height };
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
    },
    look: () => bridgePulse(n.fetch as unknown as typeof fetch, () => NOW)(),
  };
  return n;
}

describe('a look at the bridge', () => {
  it('moves when the supply changed within the span, with four questions and nothing about anybody', async () => {
    const n = node({ quietMs: 4 * MINUTE });
    expect(await n.look()).toEqual({ moving: true });
    expect(n.asked.map(({ q }) => [q.method, q.params])).toEqual([
      ['block', { finality: 'final' }],
      ['query', { request_type: 'call_function', block_id: HEAD, account_id: 'zec.omft.near', method_name: 'ft_total_supply', args_base64: 'e30=' }],
      ['block', { block_id: HEAD - 1600 }],
      ['query', { request_type: 'call_function', block_id: HEAD - 1600, account_id: 'zec.omft.near', method_name: 'ft_total_supply', args_base64: 'e30=' }],
    ]);
    for (const { url, init } of n.asked) {
      expect(url).toBe(BRIDGE.rpc);
      expect(init).toMatchObject({ method: 'POST', credentials: 'omit', headers: { 'content-type': 'application/json' } });
      expect(init.signal).toBeInstanceOf(AbortSignal);
    }
  });

  test.each([16, 25, 40, 90, 200, 300, 1000])('T2 stands still for %i minutes: the length is a lower bound, whatever the pace of the blocks', async (minutes) => {
    for (const pace of [574, 900, 1300]) {
      const n = node({ quietMs: minutes * MINUTE, pace });
      // Blocks do not come evenly: some stretches are twice as fast as others.
      const even = n.timeOf;
      n.timeOf = (height) => even(height) + Math.round(3 * MINUTE * Math.sin((HEAD - height) / 700));
      if (n.supplyAt(HEAD - BRIDGE.blocks) !== n.supplyAt(HEAD)) continue;
      const found = await n.look();
      // A pause close to LIMITS.bridgeQuietMs may be taken for one that is shorter.
      expect(found.moving && minutes > 16).toBe(false);
      if (found.moving) continue;
      const { quietMs } = found;
      expect(quietMs).toBeLessThanOrEqual(minutes * MINUTE + 1);
      expect(quietMs).toBeGreaterThanOrEqual(12 * MINUTE);
      // At least half of the truth, up to the eight hours that are looked at.
      if (minutes >= 40) expect(quietMs).toBeGreaterThan(Math.min(minutes * MINUTE, 480 * MINUTE) / 2.6);
    }
  });

  it('looks back about half an hour, 1, 2, 4 and 8 hours, in one round', async () => {
    const n = node({ quietMs: 5000 * MINUTE });
    const found = await n.look();
    const back = n.heights().map((h) => Math.round((n.headTime - n.timeOf(h)) / MINUTE));
    expect(back).toEqual([0, 15, 30, 60, 120, 240, 480]);
    expect(found).toMatchObject({ moving: false });
    expect(!found.moving && Math.round(found.quietMs / MINUTE)).toBe(480);
  });

  it('T2 a read that failed ends the run: behind it nothing is known', async () => {
    const n = node({ quietMs: 5000 * MINUTE });
    n.instead = (q) => {
      const height = q.params.block_id ?? HEAD;
      const back = (n.headTime - n.timeOf(height)) / MINUTE;
      return q.method === 'query' && back > 110 && back < 130 ? { error: { cause: { name: 'TIMEOUT_ERROR' } } } : undefined;
    };
    const found = await n.look();
    expect(!found.moving && Math.round(found.quietMs / MINUTE)).toBe(60);
  });

  it('T2 a change ends the run too, although the supply is the same again before it', async () => {
    const n = node({ quietMs: 5000 * MINUTE });
    const right = n.supplyAt;
    n.supplyAt = (height) => (Math.round((n.headTime - n.timeOf(height)) / MINUTE) === 60 ? '1' : right(height));
    const found = await n.look();
    expect(!found.moving && Math.round(found.quietMs / MINUTE)).toBe(30);
  });

  it('T2 the length comes from the header of the block that was read, not from where it was looked for', async () => {
    const n = node({ quietMs: 5000 * MINUTE });
    const asked = HEAD - 1600;
    n.missing = new Set([asked, asked + 1]);
    n.instead = (q) => ((q.params.block_id ?? HEAD) < asked ? { error: {} } : undefined);
    expect(await n.look()).toEqual({ moving: false, quietMs: n.headTime - n.timeOf(asked + 2) });
  });

  it('goes to the next height when one has no block, a few times at most', async () => {
    const n = node({ quietMs: 4 * MINUTE });
    const first = HEAD - BRIDGE.blocks;
    n.missing = new Set([0, 1, 2, 3].map((i) => first + i));
    expect(await n.look()).toEqual({ moving: true });
    n.missing.add(first + 4);
    n.asked.length = 0;
    await expect(n.look()).rejects.toThrow('no block');
    expect(n.heights()).toEqual([HEAD, first + 4, first + 3, first + 2, first + 1, first]);
  });

  describe('when blocks come faster than they were measured, the span is shorter than a stand-still', () => {
    const pace = 300;
    it('T2 a pause of eleven minutes is none', async () => {
      expect(await node({ quietMs: 11 * MINUTE, pace }).look()).toEqual({ moving: true });
    });
    it('a longer one is', async () => {
      const found = await node({ quietMs: 20 * MINUTE, pace }).look();
      expect(!found.moving && found.quietMs).toBeGreaterThanOrEqual(LIMITS.bridgeQuietMs);
    });
    it('T2 and nothing is known when nothing more can be read', async () => {
      const n = node({ quietMs: 20 * MINUTE, pace });
      n.instead = (q) => ((q.params.block_id ?? HEAD) < HEAD - BRIDGE.blocks ? { error: {} } : undefined);
      await expect(n.look()).rejects.toThrow('no block');
    });
  });

  describe('when blocks come slower, the span is longer than a stand-still, and a change in it may be older', () => {
    test.each([630, 700, 900, 1150, 1300, 5000])('one block in %i ms: from 16 minutes on it stands still, up to 14 it moves', async (pace) => {
      for (const quiet of [16, 17, 22, 29, 60]) {
        const found = await node({ quietMs: quiet * MINUTE, pace }).look();
        expect([quiet, found.moving]).toEqual([quiet, false]);
        expect(!found.moving && found.quietMs >= LIMITS.bridgeQuietMs && found.quietMs <= quiet * MINUTE).toBe(true);
      }
      for (const quiet of [1, 8, 14]) expect(await node({ quietMs: quiet * MINUTE, pace }).look()).toEqual({ moving: true });
    });

    it('NEAR itself stood still for half an hour, and the bridge has recorded nothing since before that', async () => {
      const n = node({ quietMs: 42 * MINUTE });
      n.timeOf = (height) => n.headTime - (HEAD - height) * 574 - (HEAD - height > 1000 ? 31 * MINUTE : 0);
      const found = await n.look();
      expect(!found.moving && found.quietMs).toBeGreaterThanOrEqual(LIMITS.bridgeQuietMs);
    });

    it('T2 nothing is known when that cannot be read, and the look ends after a few questions', async () => {
      const n = node({ quietMs: 16 * MINUTE, pace: 1150 });
      n.instead = (q) => (q.params.block_id && q.params.block_id !== HEAD && q.params.block_id > HEAD - BRIDGE.blocks ? { error: {} } : undefined);
      await expect(n.look()).rejects.toThrow('no block');
      for (const pace of [900, 1300, 5000, 9000]) {
        const slow = node({ quietMs: 15.5 * MINUTE, pace });
        await slow.look().catch(() => null);
        // The newest one, the first span, four more, and the five earlier moments of a stand-still.
        expect(slow.heights().length).toBeLessThanOrEqual(11);
      }
    });
  });
});

describe('T2 an answer that cannot be used throws', () => {
  const header = (over: object) => ({ result: { header: { height: HEAD, timestamp: 1, timestamp_nanosec: `${NOW}000000`, ...over } } });
  const block = (answer: unknown) => (q: Rpc) => (q.method === 'block' && q.params.finality ? answer : undefined);
  const supply = (answer: unknown) => (q: Rpc) => (q.method === 'query' ? { result: { result: answer } } : undefined);
  test.each<[string, string, (q: Rpc) => unknown]>([
    ['no result', 'gave no block', block({})],
    ['null', 'gave no block', block(null)],
    ['an error of the node', 'gave no block', block({ error: { cause: { name: 'INTERNAL_ERROR' } } })],
    ['no header', 'gave no block', block({ result: {} })],
    ['a height as a text', 'gave no block', block(header({ height: `${HEAD}` }))],
    ['a height that is no whole number', 'gave no block', block(header({ height: 1.5 }))],
    ['a time as a number', 'gave no block', block(header({ timestamp_nanosec: NOW * 1e6 }))],
    ['a time with other characters', 'gave no block', block(header({ timestamp_nanosec: `${NOW}000000n` }))],
    ['HTTP 500 with a right body', 'HTTP 500', block(new Response(JSON.stringify(header({})), { status: 500 }))],
    ['no JSON', 'JSON', block(new Response('<html>', { status: 200 }))],
    ['another block than the one asked for', 'gave another block', (q) => (q.method === 'block' && q.params.block_id ? header({ height: q.params.block_id + 1 }) : undefined)],
    ['a supply that is no list', 'gave no supply', supply('"1"')],
    ['a supply with a byte that is none', 'gave no supply', supply([34, 49, 300, 34])],
    ['a supply with a part of a byte', 'gave no supply', supply([34, 49.5, 34])],
    ['an empty supply', 'gave no supply', supply([])],
    ['a supply without quotation marks', 'gave no supply', supply(bytes('147'))],
    ['a supply that is no number', 'gave no supply', supply(bytes('"x"'))],
    ['a supply with a sign', 'gave no supply', supply(bytes('"-1"'))],
    ['a supply behind a zero', 'gave no supply', supply(bytes('"01"'))],
  ])('%s', async (_name, why, instead) => {
    const n = node({ quietMs: 4 * MINUTE });
    n.instead = instead;
    await expect(n.look()).rejects.toThrow(why);
  });

  test('a node that cannot be reached', async () => {
    await expect(bridgePulse((async () => { throw new TypeError('synthetic: offline'); }) as unknown as typeof fetch, () => NOW)()).rejects.toThrow('offline');
  });
  test.each([[MINUTE + 1, false], [MINUTE, true], [-MINUTE, true], [-MINUTE - 1, false]])('a newest block of %i ms ago: the bridge may have recorded something since', async (headAge, used) => {
    const look = node({ quietMs: 4 * MINUTE, headAge }).look();
    if (used) expect(await look).toEqual({ moving: true });
    else await expect(look).rejects.toThrow('not of now');
  });
  test('blocks whose times go backwards', async () => {
    const n = node({ quietMs: 5000 * MINUTE });
    const right = n.timeOf;
    n.timeOf = (height) => (height === HEAD ? right(height) : right(HEAD) + 1);
    await expect(n.look()).rejects.toThrow('make no sense');
  });
  test.each([['of the newest block', 0], ['of a much older block', 90_000]])('the supply %s, given for the older one: neither a stand-still nor a change', async (_name, back) => {
    const n = node({ quietMs: 4 * MINUTE });
    const height = HEAD - back;
    n.instead = (q) => (q.method === 'query' && q.params.block_id !== HEAD ? { result: { result: bytes(`"${n.supplyAt(height)}"`), logs: [], block_height: height } } : undefined);
    await expect(n.look()).rejects.toThrow('of another block');
  });
  test('a block without its time: as the first one nothing is known, as an earlier one the run ends before it', async () => {
    const n = node({ quietMs: 5000 * MINUTE });
    const noTimeFrom = (minutes: number) => (q: Rpc): unknown => {
      const height = q.params.block_id ?? HEAD;
      return q.method === 'block' && n.headTime - n.timeOf(height) >= minutes * MINUTE ? { result: { header: { height, timestamp_nanosec: '0' } } } : undefined;
    };
    n.instead = noTimeFrom(300);
    const found = await n.look();
    expect(!found.moving && Math.round(found.quietMs / MINUTE)).toBe(240);
    n.instead = noTimeFrom(10);
    await expect(n.look()).rejects.toThrow('make no sense');
  });
});

describe('the time for an answer', () => {
  afterEach(() => vi.restoreAllMocks());
  /** Time limits that end when the test says so. */
  function limits() {
    const all = new Map<number, AbortController>();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const c = all.get(ms) ?? new AbortController();
      all.set(ms, c);
      return c.signal;
    });
    return all;
  }
  /** A question that goes on until its time is over. */
  const hang = (signal: AbortSignal) => new Promise<never>((_, no) => signal.addEventListener('abort', () => no(signal.reason)));

  it('is one limit for the whole look', async () => {
    const all = limits();
    const n = node({ quietMs: 4 * MINUTE });
    n.instead = (q) => (q.method === 'query' ? hang(n.asked.at(-1)?.init.signal as AbortSignal) : undefined);
    const look = n.look();
    let over = false;
    look.catch(() => (over = true));
    await settled();
    expect([...all.keys()].sort((a, b) => a - b)).toEqual([LIMITS.bridgeAnswerMs - 1000, LIMITS.bridgeAnswerMs]);
    expect(over).toBe(false);
    all.get(LIMITS.bridgeAnswerMs)?.abort(new Error('time is over'));
    await expect(look).rejects.toThrow('time is over');
  });

  it('is up for the earlier moments a little before: then the first span is the answer', async () => {
    const all = limits();
    const n = node({ quietMs: 5000 * MINUTE });
    n.instead = (q) => ((q.params.block_id ?? HEAD) < HEAD - BRIDGE.blocks ? hang(n.asked.at(-1)?.init.signal as AbortSignal) : undefined);
    const look = n.look();
    await settled();
    all.get(LIMITS.bridgeAnswerMs - 1000)?.abort(new Error('time is over'));
    expect(await look).toEqual({ moving: false, quietMs: BRIDGE.blocks * 574 });
  });

  it('belongs to the look also in the ports of the browser, whose other questions have a longer one', async () => {
    const all = limits();
    const signals: Array<[string, AbortSignal]> = [];
    const fetch = async (url: string, init: RequestInit): Promise<Response> => {
      signals.push([new URL(url).host, init.signal as AbortSignal]);
      throw new Error('synthetic: offline');
    };
    const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const ports = browserPorts({ window: fakeWindow({ fetch, crypto: globalThis.crypto, localStorage: fakeLocalStorage(), navigator: {}, location: { origin: 'https://pay.example' }, document }) });
    await expect(ports.bridge()).rejects.toThrow('offline');
    await expect(ports.route.tokens()).rejects.toThrow();
    expect(signals[0]).toEqual(['near.api.pocket.network', all.get(LIMITS.bridgeAnswerMs)?.signal]);
    expect(signals[1]?.[1]).toBe(all.get(LIMITS.answerWithinMs)?.signal);
  });
});
