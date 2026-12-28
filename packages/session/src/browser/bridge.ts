// The pulse of the bridge that credits ZEC, read from a public NEAR node (docs/SESSION.md section 5.7, measured in
// spikes/08-bridge-pulse). Every deposit and every withdrawal changes the supply of its token, so an unchanged supply
// means that nothing was recorded. The answers are read strictly: one of another shape throws.
import { BRIDGE, LIMITS } from '../config.js';
import type { BridgeLook } from '../ports.js';
import { nodeWith, type Moment } from './near.js';

const MINUTE = 60_000;
/** A change that is older than LIMITS.bridgeQuietMs by less than this may still count as one within that time. */
const LOOSE_MS = MINUTE;
/** So many further moments are read at most, one after the other, to find out whether the bridge stands still. */
const MORE_READS = 4;
/** When it does: how far back the supply is read once more, in one round. */
const EARLIER_MS = [30 * MINUTE, 60 * MINUTE, 120 * MINUTE, 240 * MINUTE, 480 * MINUTE];
/** What is left of the time for an answer when that round is cut off, so that what is known before it still gets through. */
const ROUND_ENDS_BEFORE_MS = 1000;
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
