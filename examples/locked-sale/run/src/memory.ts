// What this browser remembers of a run: the hashes of the transactions, and whether a wallet was asked and has not been
// heard. Where the run stands is never taken from here, only from the chain.
import type { Store } from '@payeeonly/session';
import type { Address, Hex } from 'viem';
import { ACTIONS, type ActionId } from './actions.ts';

export interface Memory {
  v: 1;
  /** Transactions that were mined and did their work. */
  done: Partial<Record<ActionId, Hex>>;
  /** Written before the wallet is asked. `hash` is null until the wallet names one. */
  waiting: { action: ActionId; at: number; hash: Hex | null } | null;
}
const HASH = /^0x[0-9a-f]{64}$/;
const EMPTY: Memory = { v: 1, done: {}, waiting: null };
export const memoryKey = (simulated: boolean, item: Address): string => `lockedsale.${simulated ? 'rehearsal' : 'real'}.v1.${item}`;
const sellerKey = (simulated: boolean): string => `lockedsale.${simulated ? 'rehearsal' : 'real'}.v1.seller`;

function isMemory(v: unknown): v is Memory {
  const m = v as Memory | null;
  if (typeof m !== 'object' || m === null || m.v !== 1 || typeof m.done !== 'object' || m.done === null) return false;
  const action = (a: unknown): boolean => (ACTIONS as readonly unknown[]).includes(a);
  if (!Object.entries(m.done).every(([k, h]) => action(k) && HASH.test(h))) return false;
  const w = m.waiting;
  return w === null || (typeof w === 'object' && action(w.action) && Number.isFinite(w.at) && (w.hash === null || HASH.test(w.hash)));
}

/** Null when something is stored that cannot be read: it is then not overwritten, and no wallet is asked. */
export function readMemory(store: Store, key: string): Memory | null {
  try {
    const text = store.get(key);
    if (text === null) return EMPTY;
    const v: unknown = JSON.parse(text);
    return isMemory(v) ? v : null;
  } catch {
    return null;
  }
}
/** Throws when the browser did not keep it. */
export function writeMemory(store: Store, key: string, m: Memory): void {
  const text = JSON.stringify(m);
  store.set(key, text);
  if (store.get(key) !== text) throw new Error('this browser did not store the step');
}

/** The account with which a wallet was first asked in this browser. The addresses of the run follow from it. */
export const sellerOf = (store: Store, simulated: boolean): string | null => store.get(sellerKey(simulated));
export const keepSeller = (store: Store, simulated: boolean, seller: Address): void => store.set(sellerKey(simulated), seller);
