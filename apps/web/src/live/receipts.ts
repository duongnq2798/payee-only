// Our receipts, each checked by the session of the receipt page: the browser of whoever looks asks the route and both
// chains, and only their answers fill the table.
import { createReceiptSession, type Deployment, type Ports, type ReceiptSnapshot, type Session } from '@payeeonly/session';
import { rowOf } from './view.ts';

export const isOver = (r: ReceiptSnapshot | null): boolean => r?.check.at === 'done' || r?.check.at === 'failed';
/** Nobody said whether it was paid. A check that refuses is an answer. */
export const isUnread = (r: ReceiptSnapshot | null): boolean => isOver(r) && rowOf(r).mark === 'unknown';

/** A question can hang for twenty seconds (seen at one Zcash source on 2026-12-28). The next receipt waits no longer than this. */
const TURN_MS = 2000;

/** One after the other, so that no source gets the questions of all at the same moment. Null: its turn has not come. A session whose sources gave no answer asks them again by itself. */
export function createReceipts({ links, deployment, ports }: { links: readonly string[]; deployment: Deployment; ports: Ports }): Session<ReadonlyArray<ReceiptSnapshot | null>> {
  const { clock, page } = ports;
  let current: ReadonlyArray<ReceiptSnapshot | null> = links.map(() => null);
  const listeners = new Set<() => void>();
  const stops: Array<() => void> = [];

  /** A page that nobody looks at waits with the next one. */
  function whenSeen(go: () => void): void {
    if (page.visible()) return go();
    const seen = page.onVisible(() => {
      if (!page.visible()) return;
      seen();
      go();
    });
    stops.push(seen);
  }

  function next(i: number): void {
    const link = links[i];
    if (link === undefined) return;
    const session = createReceiptSession({ link, deployment, ports });
    let hadItsTurn = false;
    const passOn = (): void => {
      if (hadItsTurn) return;
      hadItsTurn = true;
      if (i + 1 < links.length) whenSeen(() => next(i + 1));
    };
    const show = (): void => {
      const snapshot = session.getSnapshot();
      current = current.with(i, snapshot);
      for (const l of [...listeners]) l();
      if (isOver(snapshot)) passOn();
    };
    const quiet = session.subscribe(show);
    // The one that stops: what is checked now, and what was checked before and may look again by itself.
    stops.push(() => {
      quiet();
      session.stop();
    });
    stops.push(clock.after(TURN_MS, passOn));
    session.start();
    show();
  }

  return {
    start: () => void (stops.length === 0 && whenSeen(() => next(0))),
    stop() {
      for (const s of stops.splice(0)) s();
    },
    getSnapshot: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
