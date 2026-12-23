// What public data has shown for the deposit addresses of this request, for as long as the page is open (M2). A deposit
// that was seen once stays seen: neither a service that fails for a moment nor an index that has nothing takes it back.
import type { DepositSeen } from './track.js';

export type Shown = Extract<DepositSeen, { at: 'hash' | 'something' }>;

export interface Deposits {
  of(depositAddress: string): Shown | null;
  /** Takes what a question found, and gives what is known about the address after it. */
  take(depositAddress: string, seen: DepositSeen): DepositSeen;
  /** The route has nothing for the address. Ends only what it had said itself and nobody could read. */
  routeHasNone(depositAddress: string): void;
}

/** A transaction id says more than a record of the route, that more than Zcash, and a record that cannot be read the least. */
const weight = (s: Shown): number => (s.at === 'hash' ? 3 : !s.readable ? 0 : s.by === 'route' ? 2 : 1);

export function createDeposits(): Deposits {
  const known = new Map<string, Shown>();
  return {
    of: (depositAddress) => known.get(depositAddress) ?? null,
    take(depositAddress, seen) {
      const old = known.get(depositAddress);
      if ((seen.at === 'hash' || seen.at === 'something') && (!old || weight(seen) >= weight(old))) known.set(depositAddress, seen);
      return known.get(depositAddress) ?? seen;
    },
    routeHasNone(depositAddress) {
      const old = known.get(depositAddress);
      if (old && weight(old) === 0) known.delete(depositAddress);
    },
  };
}
