// What public data says about a payment: the route's record of a deposit address, a Zcash source, and the stage that
// follows from them together with the invoice on BNB Chain (docs/SESSION.md sections 5.5 and 5.6). Nothing here throws.
import { RouteError, parseStatusResponse, readRouteHashes, txInfoProblem, type HistoryOutcome, type RouteState, type ZcashSource, type ZcashTxInfo } from '@zecpay/core';
import type { Route } from '../ports.js';
import { refundAddressOf } from '../public.js';
import { errorText } from '../rules.js';
import { ROUTE_SAYS } from '../texts.js';
import type { InvoiceState, Note, TrackView } from '../types.js';
import type { Looked } from './bridge.js';
import type { Final } from './record.js';

export type RouteRead =
  | { at: 'record'; state: RouteState; /** Lowercase, without 0x, in list order. */ hashes: string[]; problems: string[]; refundTo: string | null }
  /** The route answered for this address with something that cannot be read. */
  | { at: 'bad-record'; text: string }
  | { at: 'unread'; text: string };

export async function readRoute(route: Route, depositAddress: string): Promise<RouteRead> {
  try {
    const record = parseStatusResponse(await route.status(depositAddress));
    const origin = readRouteHashes(record.swapDetails.originChainTxHashes, 'origin');
    return { at: 'record', state: record.status, hashes: origin.hashes.map((h) => h.toLowerCase().replace(/^0x/, '')), problems: origin.problems, refundTo: refundAddressOf(record) };
  } catch (e) {
    return { at: e instanceof RouteError && e.code === 'BAD_RESPONSE' ? 'bad-record' : 'unread', text: errorText(e) };
  }
}

/**
 * What public data knows about a payment to a deposit address (docs/SESSION.md section 5.5). The text names who said it. A
 * record of the route that cannot be read counts as seen, and is told as such.
 */
export type DepositSeen =
  /** A transaction that pays the address: the route lists it, or Zcash has it in a block, or waiting for one. */
  | { at: 'hash'; txid: string; by: 'route' | 'mined' | 'waiting'; text: string }
  | { at: 'something'; readable: boolean; by: 'route' | 'zcash'; text: string }
  | { at: 'nothing-yet' | 'unread'; text: string };

const something = (readable: boolean): DepositSeen => ({ at: 'something', readable, by: 'route', text: ROUTE_SAYS.something(readable) });

/** What the route alone says. */
export function depositSeen(r: RouteRead): DepositSeen {
  if (r.at === 'unread') return { at: 'unread', text: ROUTE_SAYS.unread(r.text) };
  if (r.at === 'bad-record') return something(false);
  if (r.hashes[0] !== undefined && r.problems.length === 0) return { at: 'hash', txid: r.hashes[0], by: 'route', text: ROUTE_SAYS.something(true) };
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

/** From the one that says the most to the one that says nothing. */
const TX_SEEN = ['mined', 'waiting', 'other', 'unseen', 'unread'] as const;

/** What Zcash sources say about one transaction id and one deposit address. */
export interface TxSeen {
  /**
   * mined, waiting: the transaction pays the address, and is in a block or waits for one. other: it pays somebody else.
   * unseen: who answers does not know it. unread: nobody answers.
   */
  at: (typeof TX_SEEN)[number];
  /** The same for the screen; null when nothing was read. */
  zcash: TrackView['zcash'];
  /** Why nothing was read. */
  error: string | null;
}

async function askSource(source: ZcashSource, txid: string, depositAddress: string): Promise<TxSeen> {
  const name = source.label ?? source.name;
  try {
    const answer: unknown = await source.getTx(txid);
    if (answer === null) return { at: 'unseen', zcash: { at: 'unseen', height: null, transparentInputs: null, source: name, zat: null, time: null }, error: null };
    const problem = txInfoProblem(answer, txid);
    if (problem) throw new Error(problem);
    const { height, blockTime, transparentInputs, outputs } = answer as ZcashTxInfo;
    const at = height === null ? 'waiting' : 'mined';
    const paying = outputs.filter((o) => o.address === depositAddress);
    const zat = paying.reduce((sum, o) => sum + o.valueZat, 0n);
    return { at: paying.length > 0 ? at : 'other', zcash: { at, height, transparentInputs, source: name, zat, time: blockTime === null ? null : blockTime * 1000 }, error: null };
  } catch (e) {
    return { at: 'unread', zcash: null, error: `${name} could not be read (${errorText(e)})` };
  }
}

function best(answers: readonly TxSeen[]): TxSeen {
  for (const at of TX_SEEN) {
    const found = answers.find((x) => x.at === at);
    if (found) return found;
  }
  return { at: 'unread', zcash: null, error: null };
}

/** For what is decided by it: `unseen` means that nobody who answers knows the transaction. */
export const askAllSources = async (sources: readonly ZcashSource[], txid: string, depositAddress: string): Promise<TxSeen> =>
  best(await Promise.all(sources.map((s) => askSource(s, txid, depositAddress))));

/** For the regular reading: the first source that answers. `other` is not believed to one alone, so the rest are asked too. */
export async function askFirstSource(sources: readonly ZcashSource[], txid: string, depositAddress: string): Promise<TxSeen> {
  const answers: TxSeen[] = [];
  for (const source of sources) {
    const tx = await askSource(source, txid, depositAddress);
    answers.push(tx);
    if (tx.at !== 'unread' && !answers.some((x) => x.at === 'other')) break;
  }
  return best(answers);
}

/** What is known about the deposit address when a source has shown a transaction that pays it. Null when none has. */
export const seenById = (txid: string, tx: TxSeen): Extract<DepositSeen, { at: 'hash' }> | null =>
  tx.at === 'mined' || tx.at === 'waiting' ? { at: 'hash', txid, by: tx.at, text: ROUTE_SAYS['something-on-zcash']() } : null;

/** The last good answer of every source, and what failed since. */
export interface TrackFacts {
  route: TrackView['route'];
  /** Readable hashes in the route's origin list. */
  hashes: number;
  zcash: TrackView['zcash'];
  invoice: InvoiceState | null;
  since: TrackView['since'];
  errors: { route: string | null; invoice: string | null; zcash: string | null };
  /** Stored as the end of this payment. */
  final: Final | null;
  /** The route lists another transaction than the one on the screen, and it is not known yet which of them is the payment. */
  undecided: boolean;
}

export const noFacts = (final: Final | null): TrackFacts => ({
  route: { state: null, readAt: null, problem: null, refundTo: null },
  hashes: 0,
  zcash: null,
  invoice: null,
  since: {},
  errors: { route: null, invoice: null, zcash: null },
  final,
  undecided: false,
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
    since: f.since,
    otherDeposits: Math.max(0, f.hashes - 1),
    polling,
    stopped,
    error: f.errors.route ?? f.errors.invoice ?? f.errors.zcash,
  };
}
