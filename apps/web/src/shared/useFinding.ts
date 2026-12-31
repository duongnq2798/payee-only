// The search for the receipt of a paid request (docs/SESSION.md section 9.1). It starts with a press and asks for one request
// at a time, and it ends when that one is no longer open. The search and the check of a receipt come
// with that press. The readers of the Zcash sources do not: the bundler puts them into the first script.
import type { FindSnapshot, FindView, Ports, ReceiptFinder, RequestFacts, createReceiptFinder } from '@payeeonly/session';
import { useEffect, useState } from 'react';
import type { Hex } from 'viem';
import { useSession } from '../ground/session.ts';
import type { WorldValue } from '../ground/world.tsx';

/** The code of the search, and what it asks besides BNB Chain. The simulation has that already. The entry of a page hands it in. */
export type LoadFinder = () => Promise<{ createReceiptFinder: typeof createReceiptFinder; finderPorts?: () => Partial<Ports> }>;

/** Of which request, and how far it has come. */
export interface Finding {
  id: Hex;
  find: FindView;
}

/** Nobody was asked, so it has a code of its own. */
export const NOT_LOADED: FindView = { at: 'none', note: { code: 'FIND_NOT_LOADED', text: 'The search could not be loaded. Look at your connection, then try again.' } };

/** `open`: the request whose sheet is on the screen. `arrived`: the page has seen money at its address. */
export function useFinding(world: WorldValue | null, load: LoadFinder, open: Hex | null, arrived = false): { finding: Finding | null; look: (request: RequestFacts) => void } {
  /** `made` counts the presses: each search is a new one. */
  const [wanted, setWanted] = useState<{ id: Hex; made: number; create: (() => ReceiptFinder) | null; failed: boolean } | null>(null);
  const held = useSession<FindSnapshot, ReceiptFinder>(wanted?.create ?? null, `${wanted?.made}`);

  function look(request: RequestFacts): void {
    if (!world) return;
    const made = (wanted?.made ?? 0) + 1;
    const mine = { id: request.invoiceId, made, create: null, failed: false };
    setWanted(mine);
    const { deployment, ports } = world;
    /** Whoever has pressed for another request meanwhile wants that one. */
    const next = (then: Partial<NonNullable<typeof wanted>>): void => setWanted((now) => (now?.made === made ? { ...mine, ...then } : now));
    load().then(
      ({ createReceiptFinder, finderPorts }) => next({ create: () => createReceiptFinder({ request, deployment, arrived, ports: { ...ports, ...finderPorts?.() } }) }),
      () => next({ failed: true }),
    );
  }

  const view = held?.snapshot.find ?? { at: 'idle' };
  // Until the code is there and has begun, the search is under way for whoever pressed.
  const find: FindView = wanted?.failed ? NOT_LOADED : view.at === 'idle' ? { at: 'looking', since: 0 } : view;
  // Nobody waits for it behind another sheet, or after the request was removed. What was found stays.
  const isLeft = wanted !== null && wanted.id !== open && find.at === 'looking';
  useEffect(() => {
    if (isLeft) setWanted(null);
  }, [isLeft]);
  return { finding: wanted && { id: wanted.id, find }, look };
}
