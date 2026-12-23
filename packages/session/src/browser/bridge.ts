// The pulse of the bridge that credits ZEC, read from a public NEAR node (docs/SESSION.md section 5.7, measured in
// spikes/08-bridge-pulse). Every deposit and every withdrawal changes the supply of its token, so an unchanged supply
// means that nothing was recorded. The answers are read strictly: one of another shape throws.
import { BRIDGE, LIMITS } from '../config.js';
import type { BridgeLook } from '../ports.js';

const MINUTE = 60_000;
/** A change that is older than LIMITS.bridgeQuietMs by less than this may still count as one within that time. */
const LOOSE_MS = MINUTE;
/** So many further moments are read at most, one after the other, to find out whether the bridge stands still. */
const MORE_READS = 4;
/** When it does: how far back the supply is read once more, in one round. */
const EARLIER_MS = [30 * MINUTE, 60 * MINUTE, 120 * MINUTE, 240 * MINUTE, 480 * MINUTE];
/** What is left of the time for an answer when that round is cut off, so that what is known before it still gets through. */
const ROUND_ENDS_BEFORE_MS = 1000;
/** A height can be without a block. So many of them are tried, one after the other. */
const HEIGHTS_TRIED = 5;

/** The supply of the token at a block, and the time in the header of that block. */
interface Moment {
  height: number;
  time: number;
  supply: string;
}
class NoBlock extends Error {}

/** A field of an answer, or undefined when there is no such thing. */
const field = (v: unknown, name: string): unknown => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[name] : undefined);

/** The bytes of a JSON text that holds a whole number in quotation marks. */
function supplyIn(bytes: unknown): string {
  const text = Array.isArray(bytes) && bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255) ? String.fromCharCode(...(bytes as number[])) : '';
  if (!/^"(0|[1-9]\d{0,38})"$/.test(text)) throw new Error('the NEAR node gave no supply');
  return text.slice(1, -1);
}

function nodeWith(ask: typeof fetch, signal: AbortSignal) {
  async function rpc(method: string, params: object): Promise<unknown> {
    const answer = await ask(BRIDGE.rpc, {
      method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'omit', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal,
    });
    const body: unknown = await answer.json();
    if (field(field(field(body, 'error'), 'cause'), 'name') === 'UNKNOWN_BLOCK') throw new NoBlock('the NEAR node has no block at this height');
    if (!answer.ok) throw new Error(`the NEAR node answered with HTTP ${answer.status}`);
    return field(body, 'result');
  }
  async function block(which: { finality: 'final' } | { block_id: number }): Promise<{ height: number; time: number }> {
    const header = field(await rpc('block', which), 'header');
    const height = field(header, 'height');
    const nanoseconds = field(header, 'timestamp_nanosec');
    if (typeof height !== 'number' || !Number.isSafeInteger(height) || typeof nanoseconds !== 'string' || !/^\d{1,20}$/.test(nanoseconds)) throw new Error('the NEAR node gave no block');
    if ('block_id' in which && height !== which.block_id) throw new Error('the NEAR node gave another block');
    return { height, time: Number(BigInt(nanoseconds) / 1_000_000n) };
  }
  async function supply(height: number): Promise<string> {
    const answer = await rpc('query', { request_type: 'call_function', block_id: height, account_id: BRIDGE.token, method_name: 'ft_total_supply', args_base64: 'e30=' });
    const amount = supplyIn(field(answer, 'result'));
    // An answer out of a cache can be of another block, and would look like a stand-still.
    if (field(answer, 'block_height') !== height) throw new Error('the NEAR node gave the supply of another block');
    return amount;
  }
  /** At this height, or at the next one that has a block. */
  async function moment(from: number): Promise<Moment> {
    for (let height = from; ; height++) {
      try {
        const [at, amount] = await Promise.all([block({ block_id: height }), supply(height)]);
        return { ...at, supply: amount };
      } catch (e) {
        if (!(e instanceof NoBlock) || height - from + 1 >= HEIGHTS_TRIED) throw e;
      }
    }
  }
  return { block, supply, moment };
}

/** Whether the time of an earlier block can be true. NEAR makes a block in about 0.6 seconds, and it can stand still for a while. */
function fits(head: Moment, m: Moment): boolean {
  const perBlock = (head.time - m.time) / (head.height - m.height);
  return perBlock >= 100 && perBlock <= 10_000;
}

/**
 * The oldest moment read with the supply of now, LIMITS.bridgeQuietMs back at least; null when the supply changed since.
 * The number of blocks says little about the time, so further moments are read until one of the two is known.
 */
async function quietSince(head: Moment, first: Moment, read: (height: number) => Promise<Moment>): Promise<Moment | null> {
  const back = (m: Moment): number => head.time - m.time;
  let same = head;
  let other: Moment | null = null;
  let m = first;
  for (let reads = 0; ; reads++) {
    if (!fits(head, m)) throw new Error('the times of the NEAR blocks make no sense');
    if (m.supply === head.supply) same = m;
    else other = m;
    if (back(same) >= LIMITS.bridgeQuietMs) return same;
    if (other && (back(other) <= LIMITS.bridgeQuietMs + LOOSE_MS || same.height - other.height <= 1)) return null;
    if (reads === MORE_READS) throw new Error('it was not found out when the bridge recorded something');
    const byPace = head.height - Math.ceil((LIMITS.bridgeQuietMs + LOOSE_MS / 2) / (back(m) / (head.height - m.height)));
    m = await read(other && reads > 0 ? Math.floor((same.height + other.height) / 2) : byPace);
  }
}

export function bridgePulse(ask: typeof fetch, now: () => number): () => Promise<BridgeLook> {
  return async () => {
    const node = nodeWith(ask, AbortSignal.timeout(LIMITS.bridgeAnswerMs));
    const round = nodeWith(ask, AbortSignal.timeout(LIMITS.bridgeAnswerMs - ROUND_ENDS_BEFORE_MS));
    const newest = await node.block({ finality: 'final' });
    // A node that hangs behind does not know the last minutes, and against a wrong clock no length of time means anything.
    if (Math.abs(now() - newest.time) > LIMITS.clockWarnMs) throw new Error('the last block of the NEAR node is not of now');
    const [supply, first] = await Promise.all([node.supply(newest.height), node.moment(newest.height - BRIDGE.blocks)]);
    const head: Moment = { ...newest, supply };
    const still = await quietSince(head, first, node.moment);
    if (!still) return { moving: true };

    // Lengths of time are taken from the headers, never from the number of blocks: so none is longer than the truth.
    const quiet = head.time - still.time;
    const heights = EARLIER_MS.filter((ms) => ms > quiet).map((ms) => head.height - Math.ceil((ms / quiet) * (head.height - still.height)));
    const earlier = await Promise.all(heights.map((height) => round.moment(height).catch(() => null)));
    // The unbroken run: a read that failed ends it as a change does, for behind it nothing is known.
    const end = earlier.findIndex((m) => !m || m.supply !== supply || !fits(head, m));
    const oldest = (end === -1 ? earlier : earlier.slice(0, end)).at(-1) ?? still;
    return { moving: false, quietMs: head.time - oldest.time };
  };
}
