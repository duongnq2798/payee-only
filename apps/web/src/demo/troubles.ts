// What a judge can make go wrong, and the rule of the product that it shows. The names of the faults are those of the
// simulation (packages/session/src/sim/control.ts).
import { LIMITS } from '@payeeonly/session';
import type { SimulatedFault } from '@payeeonly/session/sim';
import type { PageName } from '../pages.ts';

export type TroubleId = 'transparent' | 'price' | 'declines' | 'lost' | 'bridge' | 'refund' | 'unmined' | 'part' | 'sanctions' | 'source' | 'overtaken' | 'nodes';

export interface Trouble {
  id: TroubleId;
  title: string;
  /** Which rule of the product it shows. */
  rule: string;
  /** Where it can be seen. */
  on: readonly PageName[];
  /**
   * `switch`: a fault of the simulation, for as long as it is on. `once`: the stage does it to the next payment, and the
   * switch goes off by itself. `press`: it happens at once and cannot be taken back.
   */
  how: { switch: SimulatedFault } | 'once' | 'press';
  /** Where the page has looked already and looks again only when it is loaded anew. */
  reloads: readonly PageName[];
  /** It would stand in the way of everything else, so it is at work on its own pages only. */
  here?: true;
}

const PAY = ['demo/pay'] as const;

export const TROUBLES: readonly Trouble[] = [
  { id: 'transparent', title: 'The ZEC is not shielded yet', rule: 'The page asks the wallet to shield it first, and goes on by itself when it can be spent.', on: PAY, how: { switch: 'wallet-transparent-only' }, reloads: [] },
  { id: 'price', title: 'The price moves', rule: `Above ${LIMITS.priceMovePercent - 100n} percent more than the amount on the page, the payer is asked again.`, on: PAY, how: 'once', reloads: [] },
  { id: 'declines', title: 'The payer declines', rule: 'Nothing is sent, the page says so, and the payer can press again.', on: PAY, how: 'once', reloads: [] },
  { id: 'lost', title: 'The answer of the wallet gets lost', rule: 'The page asks for no second payment until it is known what became of the first.', on: PAY, how: { switch: 'wallet-answer-lost' }, reloads: [] },
  { id: 'bridge', title: 'The bridge stands still', rule: 'The page says so before the wallet is asked, and wants a separate yes.', on: PAY, how: { switch: 'bridge-still' }, reloads: [] },
  { id: 'refund', title: 'The route sends the money back', rule: 'The page says where the ZEC went, and never calls the request paid.', on: PAY, how: { switch: 'route-refund' }, reloads: [] },
  { id: 'unmined', title: 'No block takes the payment', rule: 'A transaction id alone is no payment. After a wait the payer can give it up.', on: PAY, how: { switch: 'wallet-expires' }, reloads: [] },
  { id: 'part', title: 'Somebody pays a part directly', rule: 'The page says what has arrived before anybody pays more.', on: ['demo/pay', 'demo/requests', 'demo/shop'], how: 'press', reloads: ['demo/pay', 'demo/requests', 'demo/shop'] },
  { id: 'sanctions', title: 'The payee is on a sanctions list', rule: 'No request is made for this address, and none is paid.', on: ['demo/new', 'demo/pay'], how: { switch: 'payee-flagged' }, reloads: PAY },
  { id: 'source', title: 'One Zcash source is down', rule: 'The receipt says what could not be checked. It does not count as a pass.', on: ['demo/pay', 'demo/r'], how: { switch: 'zcash-second-down' }, reloads: ['demo/r'] },
  { id: 'overtaken', title: 'Somebody else settles first', rule: 'Whoever presses, the money can only go to the payee.', on: ['demo/requests', 'demo/r'], how: { switch: 'settled-by-other' }, reloads: [] },
  { id: 'nodes', title: 'The shop cannot read BNB Chain', rule: 'The button says so and takes the press away. It never says "not paid".', on: ['demo/shop'], how: { switch: 'chain-unreadable' }, reloads: ['demo/shop'], here: true },
];

/** Whether a switch that is on is at work on this page. */
export const worksOn = (t: Trouble, page: PageName): boolean => !t.here || t.on.includes(page);

export function troubleOf(id: TroubleId): Trouble {
  const found = TROUBLES.find((t) => t.id === id);
  if (!found) throw new Error(`no trouble ${id}`);
  return found;
}
