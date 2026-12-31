// The receipt of a paid request finds itself (docs/SESSION.md section 9.1). A public index names candidates, and the check of
// the library decides: a wrong hint fails it, and a missing one costs only the link that the payer has anyway.
import { encodeReceiptLink, verifyReceipt, type BnbNode, type VerdictCode } from '@zecpay/core';
import { LIMITS, SIMULATED_ROUTE_KEY, type Deployment } from '../config.js';
import { readInvoice } from '../invoices.js';
import { createLive } from '../live.js';
import { orElse } from '../pay/context.js';
import { FIND } from '../payee/texts.js';
import type { BnbCalls, Ports, ReceiptHint, Stop } from '../ports.js';
import type { FindSnapshot, FindView, Note, ReceiptFinder, RequestFacts } from '../types.js';
import { nodesOf } from './session.js';

/** The ports of a page, together with `finderPorts()` or those of the simulation. The page of the payer has a smaller `bnb`, which is enough next to the nodes. */
type FindPorts = Pick<Ports, 'simulated' | 'route' | 'zcash' | 'clock' | 'page' | 'hints'> & (Pick<Ports, 'bnb' | 'bnbNodes'> | { bnb: BnbCalls; bnbNodes: readonly BnbNode[] });

/** With these the receipt is not one of a payment that has reached this request. */
const NO_RECEIPT: readonly VerdictCode[] = ['NOT_VERIFIABLE', 'REFUNDED', 'IN_PROGRESS'];

/** `arrived`: the page has seen money at the address of this request. A node that shows none is behind then, and does not end the search. */
export function createReceiptFinder({ request, deployment, ports, arrived = false }: { request: RequestFacts; deployment: Deployment; ports: FindPorts; arrived?: boolean }): ReceiptFinder {
  const { clock } = ports;
  // By its type a smaller `bnb` comes with nodes, and is not asked then.
  const bnb = nodesOf(ports as Pick<Ports, 'simulated' | 'bnb' | 'bnbNodes'>);
  const live = createLive<FindSnapshot>({ simulated: ports.simulated, find: { at: 'idle' } });
  const show = (find: FindView): void => live.set({ find });
  /** Changes with every search and every stop: what was asked for before it is dropped. */
  let epoch = 0;
  let cancel: Stop = () => {};
  /** How often the record of the route did not fit a candidate in this search. One answer can be a faulty one; after two the candidate is not checked again. */
  const refused = new Map<string, number>();

  /** The link of this candidate when it passes; null when it does not. */
  async function check({ depositAddress, zcashTxid }: ReceiptHint): Promise<FindView | null> {
    const receipt = { terms: request.terms, depositAddress, zcashTxid };
    const key = `${depositAddress} ${zcashTxid}`;
    if ((refused.get(key) ?? 0) >= 2) return null;
    const { verdict, checks } = await verifyReceipt(receipt, {
      route: ports.route, zcash: ports.zcash, bnb, ...deployment,
      routeKeys: ports.simulated ? [SIMULATED_ROUTE_KEY] : undefined,
      wait: (ms) => new Promise((done) => void clock.after(ms, done)),
    });
    if (!NO_RECEIPT.includes(verdict.code)) return { at: 'found', receiptLink: encodeReceiptLink(ports.page.origin, receipt, deployment), code: verdict.code, label: verdict.label };
    if (checks.some((c) => (c.id === 'terms' || c.id === 'route') && c.status === 'fail')) refused.set(key, (refused.get(key) ?? 0) + 1);
    return null;
  }

  /** One round: the end of the search, or why there is none yet. The index hears of a request only when it is paid. */
  async function round(goesOn: () => boolean): Promise<{ end: FindView } | { yet: Note }> {
    const { state } = await readInvoice(ports, deployment, request.terms);
    if (state === null) return { yet: FIND.unread };
    if (state.totalPaid + state.pending === 0n) return arrived ? { yet: FIND.unread } : { end: { at: 'none', note: FIND.unpaid } };
    const hints = goesOn() ? await orElse(async () => ports.hints?.(request.invoiceAddress) ?? null, null) : null;
    if (hints === null) return { yet: FIND.unread };
    for (const hint of hints.slice(0, LIMITS.findCandidates)) {
      const found = goesOn() ? await orElse(() => check(hint), null) : null;
      if (found) return { end: found };
    }
    return { yet: FIND.nothing };
  }

  async function look(): Promise<void> {
    cancel();
    refused.clear();
    const me = ++epoch;
    const goesOn = (): boolean => me === epoch;
    const since = clock.now();
    show({ at: 'looking', since });
    const next = async (): Promise<void> => {
      const r = await round(goesOn);
      if (!goesOn()) return;
      if ('end' in r) return show(r.end);
      if (clock.now() + LIMITS.findAgainMs > since + LIMITS.findForMs) return show({ at: 'none', note: r.yet });
      cancel = clock.after(LIMITS.findAgainMs, () => void next());
    };
    await next();
  }

  return {
    getSnapshot: live.get,
    subscribe: live.subscribe,
    look,
    start() {
      if (live.get().find.at === 'idle') void look();
    },
    stop() {
      epoch++;
      cancel();
      if (live.get().find.at === 'looking') show({ at: 'idle' });
    },
  };
}
