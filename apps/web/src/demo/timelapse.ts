// The time that runs faster once the wallet has sent: a minute in about a second, until the money is there. It runs in
// one tab at a time, rests while the page is hidden, and the person can stop it.
import type { Stop } from '@payeeonly/session';
import type { WorldValue } from '../ground/world.tsx';
import { paymentsIn, saidIn, type Payment } from './payments.ts';

/** One step of simulated time. The sessions read public data every 15 seconds and see no gap in it. */
const STEP_MS = 12_000;
const MINUTE = 60_000;
/** For how long time runs without a sign of the payment, and with one. After that only a press lets it go on. */
const UNSEEN_MS = 6 * MINUTE;
const LONGEST_MS = 20 * MINUTE;
/** Of a payment from another wallet the page knows nothing before it arrives, and here that takes about eight minutes. */
const ELSEWHERE_MS = 10 * MINUTE;
/** Steps after the end, or after a leap, so that the page hears of it. */
const TAIL = 4;
/** One tab moves the time, or two of them would double it. */
const LOCK = 'payeeonly.simulated-time';
const ENDS = ['SUCCESS', 'REFUNDED', 'FAILED', 'INCOMPLETE_DEPOSIT'];

/** `off`: nothing is under way that time has to run for. */
export type TimeState = 'off' | 'running' | 'stopped';
/** What a person can do where time does not run by itself. `until`: the moment from which the payer may give up. */
export type Wait = { run: true } | { until: number } | null;

export interface Timelapse {
  state(): TimeState;
  wait(): Wait;
  /** The payment has come to its end: time has nothing left to do for it. */
  ended(p: Payment): boolean;
  /** Its USDT is at the address of the request, and nobody has settled it as far as this browser knows. */
  arrived(p: Payment): boolean;
  /** Looks again whether time has to run: after a change of the records, of a switch, or of the wallet. */
  look(): void;
  /** Counts the limits from now, also for a payment whose answer got lost. */
  run(): void;
  /** Straight to the moment that `wait` names. */
  move(): void;
  stop(): void;
}

interface Parts {
  at: WorldValue;
  advance: (ms: number) => void;
  /** The time of this computer, which does not run faster. */
  after: (ms: number, fn: () => void) => Stop;
  /** Milliseconds between two steps. */
  every: number;
  /** The wallet has the payment before it: nothing is known of it yet. */
  asked: () => boolean;
  /** The person has stopped the time. */
  held: () => boolean;
  changed: () => void;
}

export function timelapse({ at, advance, after, every, asked, held, changed }: Parts): Timelapse {
  const { clock, page, route, tabs } = at.ports;
  let state: TimeState = 'off';
  let wait: Wait = null;
  /** Since when the limits count, at the earliest. */
  let since = 0;
  /** The payment without a transaction id for which a person let the time run. */
  let ranFor: string | null = null;
  let tail = TAIL;
  let leapt = 0;
  /** By deposit address, what the route said at the end. */
  const over = new Map<string, string>();
  let cancel: Stop = () => {};
  let release: (() => void) | null = null;
  let stopped = false;

  const show = (next: TimeState, waits: Wait = null): void => {
    if (next !== 'running') {
      release?.();
      release = null;
    }
    const same = next === state && JSON.stringify(waits) === JSON.stringify(wait);
    [state, wait] = [next, waits];
    if (!same) changed();
  };
  const hold = (): Promise<boolean> =>
    new Promise((mine) => {
      if (release || !tabs.available) return mine(true);
      const work = (): Promise<void> => new Promise((free) => mine(((release = free), true)));
      tabs.run(LOCK, work).then((r) => mine(r.held), () => mine(true));
    });

  /** What stands still for this payment, and what a person can do about it. */
  function waitFor(p: Payment, unseen: boolean): Wait {
    if (!unseen) return { run: true };
    if (clock.now() >= p.openUntil) return null;
    return p.receipt === null && ranFor !== p.depositAddress ? { run: true } : { until: p.openUntil };
  }

  async function step(): Promise<void> {
    const p = paymentsIn(at).find((x) => x.open && !over.has(x.depositAddress));
    if (asked()) return show('off');
    if (!p) {
      const said = saidIn(at);
      return said !== null && clock.now() - Math.max(said, since) < ELSEWHERE_MS ? go() : show('off');
    }
    const status = await route.status(p.depositAddress).then((r) => r.status, () => 'UNREAD');
    if (stopped) return;
    if (ENDS.includes(status) && (state !== 'running' || --tail < 0)) {
      over.set(p.depositAddress, status);
      tail = TAIL;
      changed();
      return look();
    }
    const unseen = status === 'PENDING_DEPOSIT' && !p.mined;
    const spent = clock.now() - Math.max(p.askedAt, since);
    const runs = p.receipt !== null || ranFor === p.depositAddress || !unseen;
    if (!runs || spent > (unseen ? UNSEEN_MS : LONGEST_MS)) {
      show('off', waitFor(p, unseen));
      if (leapt-- <= 0) return;
      advance(STEP_MS);
      return next(every);
    }
    return go();
  }
  /** One step, unless the person has stopped the time. */
  async function go(): Promise<void> {
    if (held()) return show('stopped');
    show('running');
    // A hidden page rests. The stage looks again when it is seen.
    if (!page.visible()) return void (release?.(), (release = null));
    if (await hold()) advance(STEP_MS);
    if (!stopped) next(every);
  }

  function next(ms: number): void {
    cancel();
    cancel = after(ms, () => void step());
  }
  function look(): void {
    // While time runs, the next step comes at its own time: many changes at once must not make it faster.
    if (!stopped) next(state === 'running' ? every : Math.min(every, 100));
  }
  return {
    state: () => state,
    wait: () => wait,
    ended: (p) => !p.open || over.has(p.depositAddress),
    arrived: (p) => p.open && over.get(p.depositAddress) === 'SUCCESS',
    look,
    run() {
      since = clock.now();
      ranFor = paymentsIn(at).find((x) => x.open)?.depositAddress ?? null;
      look();
    },
    move() {
      if (wait === null || !('until' in wait)) return;
      advance(wait.until - clock.now() + 1000);
      leapt = TAIL;
      look();
    },
    stop() {
      stopped = true;
      cancel();
      release?.();
    },
  };
}
