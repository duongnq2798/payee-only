// The simulated bridge that credits ZEC. It moves until the fault 'bridge-still' stops it, for every page over the store:
// what it has not credited by then waits, and goes on when the fault is cleared. Its times are those of the payments.
import { LIMITS } from '../config.js';
import type { BridgeLook } from '../ports.js';
import type { Payment, Sim, World } from './world.js';

/** What the route learns from the bridge, and what follows from that. The Zcash block of a payment does not wait for it. */
const AFTER_THE_BRIDGE = ['knownAt', 'processingAt', 'deliveredAt', 'doneAt'] as const;

/** A refund leaves over the bridge too. */
const isRefunded = (w: World, p: Payment): boolean => w.deposits.some((d) => d.address === p.to && d.end === 'refunded');

/** Moves the times of a payment that lie after the stop. One that is credited already is out of the bridge's hands, but for its refund. */
function moved(w: World, p: Payment, stoppedAt: number, to: (at: number) => number): Payment {
  const waits = p.processingAt > stoppedAt ? AFTER_THE_BRIDGE : isRefunded(w, p) ? (['doneAt'] as const) : [];
  return { ...p, ...Object.fromEntries(waits.filter((k) => p[k] > stoppedAt).map((k) => [k, to(p[k])])) };
}

/** The payments as they go now: while the bridge stands still, what waits for it has no time yet. */
export function paymentsNow(w: World): Payment[] {
  const { bridgeStoppedAt } = w;
  return bridgeStoppedAt === null ? w.payments : w.payments.map((p) => moved(w, p, bridgeStoppedAt, () => Infinity));
}

export function turnBridge(w: World, still: boolean, now: number): void {
  const { bridgeStoppedAt } = w;
  // What was left of a payment at the stop, or all of one that was sent later, is still before it.
  if (bridgeStoppedAt !== null) w.payments = w.payments.map((p) => moved(w, p, bridgeStoppedAt, (at) => at + now - Math.max(bridgeStoppedAt, p.at)));
  w.bridgeStoppedAt = still ? now : null;
}

/**
 * While it moves, others use the bridge too. When it stops, their last use was LIMITS.bridgeQuietMs ago, so that a look
 * finds the stand-still at once. A simulated payment that was credited, or paid back, after that is the last use then, and
 * like the real port this one calls the bridge moving until that is LIMITS.bridgeQuietMs ago.
 */
function lookAt(w: World, now: number): BridgeLook {
  if (w.bridgeStoppedAt === null) return { moving: true };
  const uses = paymentsNow(w).flatMap((p) => [p.processingAt, ...(isRefunded(w, p) ? [p.doneAt] : [])]);
  const quietMs = now - Math.max(w.bridgeStoppedAt - LIMITS.bridgeQuietMs, ...uses.filter((at) => at <= now));
  return quietMs < LIMITS.bridgeQuietMs ? { moving: true } : { moving: false, quietMs };
}

export const simulatedBridge = (sim: Sim) => async (): Promise<BridgeLook> => {
  sim.count('bridge');
  if (sim.has('bridge-unreadable')) throw new Error('simulated: the bridge cannot be read');
  return lookAt(sim.world(), sim.now());
};
