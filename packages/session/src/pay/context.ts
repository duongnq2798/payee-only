// What the parts of the payer's session share: the snapshot, the stored record and a few facts that no screen needs.
import type { Deployment } from '../config.js';
import type { Live } from '../live.js';
import type { Clock, PayPorts, Stop } from '../ports.js';
import type { PaySnapshot, RequestFacts } from '../types.js';
import type { MarkBox } from './other.js';
import type { RealQuote } from './quote.js';
import type { Attempt, PayRecord, RecordBox } from './record.js';

export interface PayContext {
  readonly ports: PayPorts;
  readonly deployment: Deployment;
  readonly facts: RequestFacts;
  readonly live: Live<PaySnapshot>;
  readonly box: RecordBox;
  /** The word of the payer that another wallet has paid (M16). */
  readonly mark: MarkBox;
  /** A record without attempts, for the first one. */
  readonly fresh: PayRecord;
  /** The name of the tab lock of this request (M10). */
  readonly lock: string;
  started: boolean;
  /** Counts `start()` and `stop()`: what was asked in an earlier run changes nothing in this one. */
  run: number;
  /** A press of `pay()` is under way. Set before its first await. */
  pressing: boolean;
  /** The payment this page's wallet was asked for and did not answer, unless the payer gave it up here (M12). Set by `setWalletAsked`. */
  walletAsked: Attempt | null;
  /** The wallet has another question of this page before the payer: to sign a receipt, or to shield. It is asked nothing else until then (M12). Set by `setWalletWindow`. */
  walletWindow: boolean;
  /** The stored record was looked at in this run: it is known whether the payment needs the wallet. */
  recordShown: boolean;
  /** Late transaction ids that are known and wait for the tab lock: nothing may be sent until all of them are stored. */
  lateIds: number;
  /** The press of this page holds the tab lock now, so this page may write the record (M10). */
  holdsLock: boolean;
  /** The real quote of this page load. In memory only (M3). */
  real: RealQuote | null;
  /** Deposit addresses the wallet was asked about in this page load, without a decline, and those of payments that were shown here and removed after their end (M1). */
  readonly used: Set<string>;
  /** The last act of the payer. */
  lastAct: number;
}

/** Whether the run in which this was called still goes on. */
export function sameRun(c: PayContext): () => boolean {
  const run = c.run;
  return () => c.started && c.run === run;
}

/** The screen sees it as `walletBusy`. */
export function setWalletAsked(c: PayContext, a: Attempt | null): void {
  c.walletAsked = a;
  c.live.set({ walletBusy: isBusy(c) });
}
export function setWalletWindow(c: PayContext, open: boolean): void {
  c.walletWindow = open;
  c.live.set({ walletBusy: isBusy(c) });
}
const isBusy = (c: PayContext): boolean => c.walletAsked !== null || c.walletWindow;

/** The answer of a port, or this when it fails in any way. */
export async function orElse<T>(ask: () => Promise<T>, otherwise: T): Promise<T> {
  try {
    return await ask();
  } catch {
    return otherwise;
  }
}

/** The same for an answer that does not come within `ms`. */
export async function within<T>(clock: Clock, ms: number, ask: () => Promise<T>, otherwise: T): Promise<T> {
  let cancel: Stop = () => {};
  const late = new Promise<T>((r) => {
    cancel = clock.after(ms, () => r(otherwise));
  });
  const answer = await Promise.race([orElse(ask, otherwise), late]);
  cancel();
  return answer;
}
