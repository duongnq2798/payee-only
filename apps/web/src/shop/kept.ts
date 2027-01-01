// The order of the invented shop, as this browser keeps it. Apart from counter.ts, because the stage of every simulated page
// reads it as well, and needs nothing else of the shop.
import { keyPrefix, readPayLink, type LinkView } from '@payeeonly/session';
import type { WorldValue } from '../ground/world.tsx';

export interface Order {
  number: number;
  link: string;
  /** Milliseconds since the epoch. Null: not yet. */
  shippedAt: number | null;
}

/** With the prefix of the simulation, so that "Start over" takes it away. */
export const KEPT = `${keyPrefix(true)}shop`;

export const requestOf = ({ ports, deployment }: WorldValue, link: string): LinkView => readPayLink(link, deployment, ports.page.origin);

/** Null: there is none, or what is kept there is none. */
export function orderIn(at: WorldValue): Order | null {
  try {
    const { number, link, shippedAt } = JSON.parse(at.ports.store.get(KEPT) ?? 'null') as Order;
    if (!Number.isSafeInteger(number) || (shippedAt !== null && !Number.isSafeInteger(shippedAt))) return null;
    return link.startsWith(at.ports.page.origin) && requestOf(at, link).at === 'ok' ? { number, link, shippedAt } : null;
  } catch {
    return null;
  }
}
