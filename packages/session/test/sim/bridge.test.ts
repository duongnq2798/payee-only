// The simulated bridge: while it stands still nothing is credited, on every page over the same store (section 9).
import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../src/config.js';
import { MINUTE, pay, setUp, type Setup } from './setup.js';

const stateOf = async (s: Setup, address: string): Promise<string> => (await s.ports.route.status(address)).status;
const outcome = async (s: Setup, address: string): Promise<string> => (await s.ports.history(address)).outcome;

describe('the simulated bridge', () => {
  it('moves, stands still, and cannot be read, and counts the questions', async () => {
    const s = setUp();
    expect(await s.ports.bridge()).toEqual({ moving: true });
    s.control.set('bridge-still');
    expect(s.control.faults()).toEqual(['bridge-still']);
    expect(await s.ports.bridge()).toEqual({ moving: false, quietMs: LIMITS.bridgeQuietMs });
    s.control.advance(7 * MINUTE);
    // Switched on once more it is still the same stand-still.
    s.control.set('bridge-still');
    expect(await s.ports.bridge()).toEqual({ moving: false, quietMs: LIMITS.bridgeQuietMs + 7 * MINUTE });
    s.control.set('bridge-unreadable');
    await expect(s.ports.bridge()).rejects.toThrow('simulated');
    s.control.clear();
    expect(s.control.faults()).toEqual([]);
    expect(await s.ports.bridge()).toEqual({ moving: true });
    expect(s.control.calls().bridge).toBe(5);
  });

  it('is the same bridge for every page over the store, and any of them can start it again', async () => {
    const one = setUp();
    const two = setUp({ clock: one.clock, store: one.store });
    one.control.set('bridge-still');
    two.control.set('bridge-still');
    await one.clock.advance(3 * MINUTE);
    expect(two.control.faults()).toEqual(['bridge-still']);
    expect(await two.ports.bridge()).toEqual({ moving: false, quietMs: LIMITS.bridgeQuietMs + 3 * MINUTE });
    two.control.clear('bridge-still');
    expect(one.control.faults()).toEqual([]);
    expect(await one.ports.bridge()).toEqual({ moving: true });
    one.control.set('bridge-still');
    one.control.reset();
    expect(await two.ports.bridge()).toEqual({ moving: true });
  });

  it('credits nothing while it stands still, although Zcash shows the deposit, and goes on when it moves again', async () => {
    const s = setUp();
    s.control.set('bridge-still');
    await s.clock.advance(10 * MINUTE);
    const p = await pay(s, s.terms());
    await s.clock.advance(70_000);
    expect(await outcome(s, p.depositAddress)).toBe('NO_HISTORY_SEEN');
    await s.clock.advance(10_000);
    // In a block, and nobody but Zcash knows of it.
    expect(await s.ports.history(p.depositAddress)).toMatchObject({ outcome: 'HAS_HISTORY', txCount: 1 });
    expect((await s.ports.zcash[0]?.getTx(p.zcashTxid))?.height).not.toBeNull();
    await s.clock.advance(5 * 60 * MINUTE);
    const waiting = await s.ports.route.status(p.depositAddress);
    expect(waiting).toMatchObject({ status: 'PENDING_DEPOSIT', swapDetails: { originChainTxHashes: [] } });
    s.control.clear('bridge-still');
    // As if it was sent now.
    await s.clock.advance(14_000);
    expect(await stateOf(s, p.depositAddress)).toBe('PENDING_DEPOSIT');
    await s.clock.advance(1000);
    expect(await stateOf(s, p.depositAddress)).toBe('KNOWN_DEPOSIT_TX');
    await s.clock.advance(75_000);
    expect(await stateOf(s, p.depositAddress)).toBe('PROCESSING');
    await s.clock.advance(389_000);
    expect(await stateOf(s, p.depositAddress)).toBe('PROCESSING');
    await s.clock.advance(1000);
    expect(await stateOf(s, p.depositAddress)).toBe('SUCCESS');
  });

  it('holds a payment that was known and not credited, and only for as long as it stood still', async () => {
    const s = setUp();
    const p = await pay(s, s.terms());
    await s.clock.advance(80_000);
    s.control.set('bridge-still');
    await s.clock.advance(60 * MINUTE);
    expect(await stateOf(s, p.depositAddress)).toBe('KNOWN_DEPOSIT_TX');
    s.control.clear();
    await s.clock.advance(9000);
    expect(await stateOf(s, p.depositAddress)).toBe('KNOWN_DEPOSIT_TX');
    await s.clock.advance(1000);
    expect(await stateOf(s, p.depositAddress)).toBe('PROCESSING');
  });

  it('does not touch a payment that was credited before, and like the real one it is called still when that is long enough ago', async () => {
    const s = setUp();
    const p = await pay(s, s.terms());
    await s.clock.advance(100_000);
    s.control.set('bridge-still');
    expect(await s.ports.bridge()).toEqual({ moving: true });
    await s.clock.advance(380_000);
    expect(await stateOf(s, p.depositAddress)).toBe('SUCCESS');
    // It was credited 10 seconds before the stop.
    await s.clock.advance(LIMITS.bridgeQuietMs - 390_000 - 1);
    expect(await s.ports.bridge()).toEqual({ moving: true });
    await s.clock.advance(1);
    expect(await s.ports.bridge()).toEqual({ moving: false, quietMs: LIMITS.bridgeQuietMs });
    s.control.clear();
    expect(await stateOf(s, p.depositAddress)).toBe('SUCCESS');
  });

  it('a refund goes over it too: it waits for as long as the bridge stands still, and is something that it recorded', async () => {
    const s = setUp();
    s.control.set('route-refund');
    const p = await pay(s, s.terms());
    await s.clock.advance(100_000);
    s.control.set('bridge-still');
    await s.clock.advance(60 * MINUTE);
    expect(await stateOf(s, p.depositAddress)).toBe('PROCESSING');
    s.control.clear('bridge-still');
    await s.clock.advance(379_000);
    expect(await stateOf(s, p.depositAddress)).toBe('PROCESSING');
    await s.clock.advance(1000);
    expect(await stateOf(s, p.depositAddress)).toBe('REFUNDED');
    s.control.set('bridge-still');
    await s.clock.advance(MINUTE);
    expect(await s.ports.bridge()).toEqual({ moving: true });
  });

  it('a world that an earlier version left in the store has a bridge that moves', async () => {
    const s = setUp();
    const p = await pay(s, s.terms());
    const [key] = s.store.keys();
    const { bridgeStoppedAt, ...old } = JSON.parse(s.store.get(key as string) as string) as Record<string, unknown>;
    expect(bridgeStoppedAt).toBeNull();
    s.store.set(key as string, JSON.stringify(old));
    expect(await s.ports.bridge()).toEqual({ moving: true });
    await s.clock.advance(20 * MINUTE);
    expect(await stateOf(s, p.depositAddress)).toBe('SUCCESS');
  });
});

describe('the simulated history of a deposit address', () => {
  it('is what was paid to it, whatever is switched on for the address of the payer', async () => {
    const s = setUp();
    s.control.set('history-found');
    const p = await pay(s, s.terms());
    expect(await outcome(s, p.depositAddress)).toBe('NO_HISTORY_SEEN');
    await s.clock.advance(75_000);
    expect(await outcome(s, p.depositAddress)).toBe('HAS_HISTORY');
    s.control.set('history-unreadable');
    expect(await outcome(s, p.depositAddress)).toBe('COULD_NOT_CHECK');
  });
});
