// What public data has shown for the deposit addresses of this request, for as long as the page is open (M2). A deposit
// that was seen once stays seen: neither a service that fails for a moment nor an index that has nothing takes it back.
// Only a transaction that nobody has shown in a block can come to nothing. One that Zcash showed waiting for a block, and
// one that the route had only listed and does not list any more, count for as long as they can be mined.
import type { DepositSeen } from './track.js';

export type Shown = Extract<DepositSeen, { at: 'hash' | 'something' }>;

export interface Deposits {
  of(depositAddress: string): Shown | null;
  /** Until when this transaction can still be mined, for one that counts only that long. */
  waitsUntil(seen: Shown): number | null;
  /** Takes what a question found, and gives what is known about the address after it. */
  take(depositAddress: string, seen: DepositSeen): DepositSeen;
  /** The route has nothing for the address. Ends only what it had said itself: at once what nobody could read, and a transaction that it had only listed when that can no longer be mined. */
  routeHasNone(depositAddress: string): void;
}

/** A transaction id says more than a record of the route, that more than Zcash, and a record that cannot be read the least. */
const weight = (s: Shown): number => (s.at === 'hash' ? 3 : !s.readable ? 0 : s.by === 'route' ? 2 : 1);

/** `canBeMinedUntil`: how long a transaction that waits for a block now can still be mined. */
export function createDeposits(a: { now: () => number; canBeMinedUntil: () => number }): Deposits {
  const known = new Map<string, Shown>();
  const waiting = new Map<string, { seen: Shown; until: number }>();
  /** The addresses for which something was shown that nothing takes back. */
  const sure = new Set<string>();
  const of = (depositAddress: string): Shown | null => {
    const shown = known.get(depositAddress);
    const waits = waiting.get(depositAddress);
    return shown?.at !== 'hash' && waits && a.now() < waits.until ? waits.seen : (shown ?? null);
  };
  return {
    of,
    waitsUntil: (seen) => [...waiting.values()].find((x) => x.seen === seen)?.until ?? null,
    take(depositAddress, seen) {
      const old = known.get(depositAddress);
      if ((seen.at === 'hash' && seen.holds) || (seen.at === 'something' && seen.readable)) sure.add(depositAddress);
      if (seen.at === 'hash' && seen.by === 'waiting') waiting.set(depositAddress, { seen, until: a.canBeMinedUntil() });
      else if ((seen.at === 'hash' || seen.at === 'something') && (!old || weight(seen) >= weight(old))) known.set(depositAddress, seen);
      return of(depositAddress) ?? seen;
    },
    routeHasNone(depositAddress) {
      const old = known.get(depositAddress);
      if (!old || sure.has(depositAddress)) return;
      known.delete(depositAddress);
      if (old.at === 'hash') waiting.set(depositAddress, { seen: old, until: a.canBeMinedUntil() });
    },
  };
}
