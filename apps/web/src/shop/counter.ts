// What stands behind the counter of the invented shop: its server, over the simulation. It does what docs/CHECKOUT.md asks of
// a server, in that order: it stores a request before it shows its link, reads the contract, settles what has arrived, and
// ships on a settled record alone. It has the shape of a session.
import { createLive, readInvoice, type Stop } from '@payeeonly/session';
import type { PaymentStatus } from '@payeeonly/checkout/button';
import type { SimulatedWorld } from '../ground/simulated.ts';
import type { WorldValue } from '../ground/world.tsx';
import { KEPT, orderIn, requestOf, type Order } from './kept.ts';

/** One thing to order, with the price of the snippet in docs/CHECKOUT.md. */
export const ORDER = { amount: '48.50', first: 1007, seconds: 24 * 3600 } as const;

export interface ShopSnapshot {
  order: Order | null;
  /** What the server read last. Null: it has not read this order yet. */
  answer: PaymentStatus | null;
  making: boolean;
  /** The order could not be made: this browser keeps nothing for the site, for example. */
  failed: boolean;
}

export interface Counter {
  getSnapshot: () => ShopSnapshot;
  subscribe: (listener: () => void) => Stop;
  /** Listens for what the other tabs do. Returns the end of it. */
  start: () => Stop;
  /** A new order, in the place of the one before. */
  order: () => Promise<void>;
  /** What the button asks: the state of the order, from the contract. Rejects without an order. */
  check: () => Promise<PaymentStatus>;
}

interface Parts {
  /** The world of the page, with what a judge has made go wrong. */
  at: WorldValue;
  /** The shop has ways of its own to the simulated chain: the wallet on this page is not asked. */
  own: () => SimulatedWorld;
  after: (ms: number, fn: () => void) => Stop;
  /** What changes the simulated world in this tab: storage tells a tab only of the others. */
  onStage?: (listener: () => void) => Stop;
}

/** One tab settles, and ships. */
const LOCK = 'payeeonly.simulated-shop';
/** Time to read that the money has arrived, for who looks at the shop then. */
const SETTLES_AFTER_MS = 1_500;
/** The world changes five times a second while time runs faster. */
const LOOKS_AFTER_MS = 500;
/** What makes and settles a request in the simulation. Nobody needs it before the first press. */
const example = () => import('../example/example.ts');

export function counterFor({ at, own, after, onStage = () => () => {} }: Parts): Counter {
  const { store, clock, tabs } = at.ports;
  const live = createLive<ShopSnapshot>({ order: orderIn(at), answer: null, making: false, failed: false });
  const keep = (order: Order): void => {
    store.set(KEPT, JSON.stringify(order));
    live.set({ order });
  };

  let waiting: Stop | null = null;
  const later = (ms: number, work: () => Promise<unknown>): void => {
    waiting ??= after(ms, () => {
      waiting = null;
      void work().catch(() => {});
    });
  };

  async function check(): Promise<PaymentStatus> {
    const { order } = live.get();
    const request = requestOf(at, order?.link ?? '');
    if (!order || request.at !== 'ok') throw new Error('There is no order.');
    const { state } = await readInvoice(at.ports, at.deployment, request.terms);
    const answer: PaymentStatus = { state: state?.status ?? 'unread', expired: state !== null && clock.now() > Number(request.terms.expiry) * 1000 };
    // Another order has taken its place meanwhile.
    if (live.get().order?.link !== order.link) return answer;
    live.set({ answer });
    const settled = answer.state === 'paid' || answer.state === 'overpaid';
    if (settled && order.shippedAt === null) keep({ ...order, shippedAt: clock.now() });
    if (answer.state === 'arrived') later(SETTLES_AFTER_MS, settle);
    return answer;
  }

  /** What `settleCall` of the server file is for. Whoever sends it, the contract pays the payee alone. */
  async function settle(): Promise<void> {
    const request = requestOf(at, live.get().order?.link ?? '');
    if (request.at !== 'ok') return;
    await tabs.run(LOCK, async () => {
      const { settleRequests } = await example();
      await settleRequests(own(), [request]);
    });
    await check();
  }

  return {
    getSnapshot: live.get,
    subscribe: live.subscribe,
    start() {
      const look = (): void => {
        const { order } = live.get();
        if (order && order.shippedAt === null) later(LOOKS_AFTER_MS, check);
      };
      look();
      const stops = [
        onStage(look),
        store.onChange((key) => {
          // Another tab has ordered, or has started over.
          if (key === null || key === KEPT) live.set({ order: orderIn(at) });
          look();
        }),
      ];
      return () => {
        for (const stop of stops) stop();
        waiting?.();
        waiting = null;
      };
    },
    async order() {
      const { making, order } = live.get();
      if (making) return;
      live.set({ making: true, failed: false });
      try {
        const { makeRequest } = await example();
        const number = order ? order.number + 1 : ORDER.first;
        const { payLink } = await makeRequest(own(), { amount: ORDER.amount, reference: `Order ${number}`, expiry: Math.floor(clock.now() / 1000) + ORDER.seconds });
        keep({ number, link: payLink, shippedAt: null });
        live.set({ answer: null, making: false });
      } catch {
        live.set({ making: false, failed: true });
      }
    },
    check,
  };
}
