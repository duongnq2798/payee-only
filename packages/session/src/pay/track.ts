// What public data says about a payment: the route's record of a deposit address, a Zcash source, and the stage that
// follows from them together with the invoice on BNB Chain (docs/SESSION.md sections 5.5 and 5.6). Nothing here throws.
import { RouteError, parseStatusResponse, readRouteHashes, txInfoProblem, type HistoryOutcome, type RouteState, type ZcashSource, type ZcashTxInfo } from '@zecpay/core';
import type { Route } from '../ports.js';
import { errorText } from '../rules.js';
import { ROUTE_SAYS } from '../texts.js';
import type { InvoiceState, Note, TrackView } from '../types.js';
import type { Looked } from './bridge.js';
import type { Final } from './record.js';

export type RouteRead =
  | { at: 'record'; state: RouteState; /** Lowercase, without 0x, in list order. */ hashes: string[]; problems: string[] }
  /** The route answered for this address with something that cannot be read. */
  | { at: 'bad-record'; text: string }
  | { at: 'unread'; text: string };

export async function readRoute(route: Route, depositAddress: string): Promise<RouteRead> {
  try {
    const record = parseStatusResponse(await route.status(depositAddress));
    const origin = readRouteHashes(record.swapDetails.originChainTxHashes, 'origin');
    return { at: 'record', state: record.status, hashes: origin.hashes.map((h) => h.toLowerCase().replace(/^0x/, '')), problems: origin.problems };
  } catch (e) {
    return { at: e instanceof RouteError && e.code === 'BAD_RESPONSE' ? 'bad-record' : 'unread', text: errorText(e) };
  }
}

/**
 * What public data knows about a payment to a deposit address (docs/SESSION.md section 5.5). The text names who said it. A
 * record of the route that cannot be read counts as seen, and is told as such.
 */
export type DepositSeen =
  | { at: 'hash'; txid: string; text: string }
  | { at: 'something'; readable: boolean; by: 'route' | 'zcash'; text: string }
  | { at: 'nothing-yet' | 'unread'; text: string };

const something = (readable: boolean): DepositSeen => ({ at: 'something', readable, by: 'route', text: ROUTE_SAYS.something(readable) });

/** What the route alone says. */
export function depositSeen(r: RouteRead): DepositSeen {
  if (r.at === 'unread') return { at: 'unread', text: ROUTE_SAYS.unread(r.text) };
  if (r.at === 'bad-record') return something(false);
  if (r.hashes[0] !== undefined && r.problems.length === 0) return { at: 'hash', txid: r.hashes[0], text: ROUTE_SAYS.something(true) };
  if (r.state !== 'PENDING_DEPOSIT' || r.hashes.length > 0) return something(true);
  return r.problems.length > 0 ? something(false) : { at: 'nothing-yet', text: ROUTE_SAYS['nothing-yet']() };
}

/**
 * What is known when the route has seen nothing. It learns of a deposit from the bridge, so its silence counts only as
 * far as the public history of the address bears it out. Null: that could not be checked, and the bridge decides.
 */
export function seenOnZcash(history: HistoryOutcome): DepositSeen | null {
  if (history === 'HAS_HISTORY') return { at: 'something', readable: true, by: 'zcash', text: ROUTE_SAYS['something-on-zcash']() };
  return history === 'NO_HISTORY_SEEN' ? { at: 'nothing-yet', text: ROUTE_SAYS['nothing-on-zcash']() } : null;
}
/** What the silence of the route is worth by the bridge alone. */
export const seenByBridge = (bridge: Looked): DepositSeen => ({ at: bridge === 'moving' ? 'nothing-yet' : 'unread', text: ROUTE_SAYS[`bridge-${bridge}`]() });

/** Null: the source does not know the transaction. Throws when it cannot answer, or answers something unusable. */
async function readTx(source: ZcashSource, txid: string): Promise<ZcashTxInfo | null> {
  const info: unknown = await source.getTx(txid);
  if (info === null) return null;
  const problem = txInfoProblem(info, txid);
  if (problem) throw new Error(problem);
  return info as ZcashTxInfo;
}

const nameOf = (s: ZcashSource): string => s.label ?? s.name;

export async function readZcash(source: ZcashSource, txid: string): Promise<{ zcash: NonNullable<TrackView['zcash']>; error: null } | { zcash: null; error: string }> {
  try {
    const tx = await readTx(source, txid);
    if (!tx) return { zcash: { at: 'unseen', height: null, transparentInputs: null, source: nameOf(source) }, error: null };
    return { zcash: { at: tx.height === null ? 'waiting' : 'mined', height: tx.height, transparentInputs: tx.transparentInputs, source: nameOf(source) }, error: null };
  } catch (e) {
    return { zcash: null, error: `${nameOf(source)} could not be read (${errorText(e)})` };
  }
}

/** Whether a transaction pays the deposit address, by the first source that knows it. `unknown` when none does yet. */
export async function paysDeposit(sources: readonly ZcashSource[], txid: string, depositAddress: string): Promise<'yes' | 'no' | 'unknown'> {
  for (const source of sources) {
    try {
      const tx = await readTx(source, txid);
      if (tx) return tx.outputs.some((o) => o.address === depositAddress) ? 'yes' : 'no';
    } catch {
      // This source cannot say. The next one is asked.
    }
  }
  return 'unknown';
}

/** The last good answer of every source, and what failed since. */
export interface TrackFacts {
  route: TrackView['route'];
  /** Readable hashes in the route's origin list. */
  hashes: number;
  zcash: TrackView['zcash'];
  invoice: InvoiceState | null;
  errors: { route: string | null; invoice: string | null; zcash: string | null };
  /** Stored as the end of this payment. */
  final: Final | null;
}

export const noFacts = (final: Final | null): TrackFacts => ({
  route: { state: null, readAt: null, problem: null },
  hashes: 0,
  zcash: null,
  invoice: null,
  errors: { route: null, invoice: null, zcash: null },
  final,
});

/** T2: "delivered" and "settled" need the route AND BNB Chain. First match wins. */
export function stageOf(f: TrackFacts): TrackView['stage'] {
  if (f.final) return f.final;
  const state = f.route.state;
  if (state === 'REFUNDED') return 'refunded';
  if (state === 'FAILED') return 'failed';
  if (state === 'INCOMPLETE_DEPOSIT') return 'short';
  if (state === 'SUCCESS' && f.invoice && f.invoice.totalPaid >= f.invoice.amount && f.invoice.pending === 0n) return 'settled';
  if (state === 'SUCCESS' && f.invoice?.covered) return 'delivered';
  if (state === 'PROCESSING' || state === 'SUCCESS') return 'converting';
  if (state === 'KNOWN_DEPOSIT_TX' || f.hashes > 0 || (f.zcash && f.zcash.at !== 'unseen')) return 'seen';
  return 'sent';
}

export const finalOf = (stage: TrackView['stage']): Final | null => (stage === 'settled' || stage === 'refunded' || stage === 'failed' ? stage : null);

export function trackView(f: TrackFacts, polling: boolean, stopped: Note | null): TrackView {
  return {
    stage: stageOf(f),
    route: f.route,
    zcash: f.zcash,
    invoice: f.invoice,
    otherDeposits: Math.max(0, f.hashes - 1),
    polling,
    stopped,
    error: f.errors.route ?? f.errors.invoice ?? f.errors.zcash,
  };
}
