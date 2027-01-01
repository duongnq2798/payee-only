// Everything that the stage around a simulated page knows and does: what the wallet asks, which links there are, what goes
// wrong on purpose, and the time. It has the shape of a session. What stands on the screen follows from view.ts.
import { LIMITS, createLive, keyPrefix, readPayLink, type LinkView, type Ports, type Stop } from '@payeeonly/session';
import type { SimulatedWorld } from '../ground/simulated.ts';
import type { WorldValue } from '../ground/world.tsx';
import { pathOf, type PageName } from '../pages.ts';
import { orderIn } from '../shop/kept.ts';
import { deskFor, type Desk, type Question } from './desk.ts';
import { paymentsIn } from './payments.ts';
import { timelapse, type TimeState, type Wait } from './timelapse.ts';
import { TROUBLES, troubleOf, worksOn, type TroubleId } from './troubles.ts';

export interface StageSnapshot {
  page: PageName;
  /** The site as a wallet names it. */
  site: string;
  /** What the wallet is asked now. */
  question: Question | null;
  /** How many requests this browser has made in the simulation. */
  requests: number;
  /** The newest of them, and the newest receipt. Null: there is none yet. */
  request: string | null;
  receipt: string | null;
  /** On the page of the payer: its payment has come to its end, and this receipt is the one to look at. */
  ended: boolean;
  /** There as well: it has arrived and waits for somebody who settles it. */
  arrived: boolean;
  /** The order of the example shop, on its own page, and on the page of the payer when that is the request there. Null: none. */
  shop: 'waits' | 'shipped' | null;
  /** What goes wrong on purpose. */
  on: readonly TroubleId[];
  time: TimeState;
  wait: Wait;
  /** The list was filled with examples, and this is the page that was loaded for it. */
  filled: boolean;
  /** An example is being made. */
  making: boolean;
  /** The example could not be made: this browser keeps nothing for the site, for example. */
  failed: boolean;
}

/** The browser around the page, for what no port offers. */
export interface Around {
  site: string;
  hash: () => string;
  onHash: (listener: () => void) => Stop;
  /** Another part behind the #, as a step that the back button takes back. */
  open: (hash: string) => void;
  go: (path: string) => void;
  reload: () => void;
  after: (ms: number, fn: () => void) => Stop;
  /** Another simulation over the same storage: what makes an example meets none of the switches of this page. */
  fresh: () => SimulatedWorld;
  /** Milliseconds between two steps of the time that runs faster. */
  every: number;
}

export interface Stage {
  getSnapshot: () => StageSnapshot;
  subscribe: (listener: () => void) => Stop;
  desk: Desk;
  /** On: from now on, or for the next payment. A press happens at once (troubles.ts). */
  trouble: (id: TroubleId, on: boolean) => void;
  holdTime: (held: boolean) => void;
  /** What `wait` offers. */
  goOn: () => void;
  /** What this page offers where it is empty: a list, or a receipt. */
  example: () => Promise<void>;
  startOver: () => void;
  /** Ends its timers. A page keeps its stage for as long as it stands. */
  stop: () => void;
}

/** Apart from the records of the app and from the simulated world: neither of them knows the stage. */
const KEPT = 'payeeonly.simulated-stage.v1';
const BOOK = `${keyPrefix(true)}book`;
interface Kept {
  on: TroubleId[];
  held: boolean;
  /** Said to the next page: the list was filled for it. */
  filled: boolean;
}

/** The payer has time to see the question that is declined. */
const DECLINES_AFTER_MS = 1_500;
/** Above LIMITS.priceMovePercent, and with the cost of the route still below MARKET.askPercent, which asks another question. */
const PRICE_MOVES = 3;
/** Shielded funds can be spent after three blocks, by the clock of the simulation; here the payer waits this long for them. */
const SHIELDED_AFTER_MS = 2_000;
const THREE_BLOCKS_MS = 75_000;

export function stageFor(world: SimulatedWorld, page: PageName, around: Around): { world: WorldValue; stage: Stage } {
  const { control, deployment } = world;
  /** After "Start over" a payment that is still on the page must not write itself back. */
  let closed = false;
  const heard = new Set<() => void>();
  const write = (change: () => void): void => {
    if (closed) return;
    change();
    for (const l of heard) l();
  };
  const { store, route } = world.ports;
  let price = 0;
  const { ports, desk } = deskFor({
    control,
    ports: {
      ...world.ports,
      store: { ...store, set: (key, value) => write(() => store.set(key, value)), remove: (key) => write(() => store.remove(key)) },
      route: {
        tokens: () => route.tokens(),
        status: (address) => route.status(address),
        submitDeposit: (a) => route.submitDeposit(a),
        quote(request) {
          if (!request.dry && isOn('price')) {
            control.movePrice((price += PRICE_MOVES));
            turn('price', false);
          }
          return route.quote(request);
        },
      },
    } satisfies Ports,
  });
  const at: WorldValue = {
    ...world,
    ports,
    // A stop was meant for the payment before, here as well.
    control: { ...control, payElsewhere: (request) => (keep({ held: false }), control.payElsewhere(request)) },
  };

  // ---- What the stage itself keeps, for every page of the simulation ----

  const kept = (): Kept => {
    try {
      const k = JSON.parse(store.get(KEPT) ?? '') as Partial<Kept>;
      return { on: TROUBLES.map((t) => t.id).filter((id) => k.on?.includes(id)), held: k.held === true, filled: k.filled === true };
    } catch {
      return { on: [], held: false, filled: false };
    }
  };
  const keep = (change: Partial<Kept>): void => {
    try {
      ports.store.set(KEPT, JSON.stringify({ ...kept(), ...change }));
    } catch {
      // Without storage a switch works for this page only, and nothing but the switches is lost.
    }
  };
  let on = kept().on;
  const isOn = (id: TroubleId): boolean => on.includes(id);
  /** Brings the simulation to what is switched on, also when another tab has switched it. */
  function apply(): void {
    for (const t of TROUBLES) {
      const { id, how } = t;
      if (typeof how !== 'object' || !worksOn(t, page)) continue;
      if (isOn(id)) control.set(how.switch);
      else if (control.faults().includes(how.switch)) control.clear(how.switch);
    }
  }
  function turn(id: TroubleId, to: boolean): void {
    on = TROUBLES.map((t) => t.id).filter((x) => (x === id ? to : isOn(x)));
    keep({ on });
    apply();
    show();
  }

  // ---- What it shows ----

  const readable = <T>(read: () => T, otherwise: T): T => {
    try {
      return read();
    } catch {
      return otherwise;
    }
  };
  const links = (): string[] => readable(() => (JSON.parse(store.get(BOOK) ?? '[]') as Array<{ payLink: string }>).map((e) => e.payLink), []);
  const time = timelapse({
    at,
    advance: control.advance,
    after: around.after,
    every: around.every,
    asked: () => desk.question()?.ask === 'pay',
    held: () => kept().held,
    changed: () => show(),
  });
  const now = (): Omit<StageSnapshot, 'making' | 'failed' | 'filled'> => {
    const requests = links();
    const paid = paymentsIn(at).find((p) => p.receipt !== null);
    const mine = page === 'demo/pay' && paid !== undefined && paid.invoiceId === requestHere()?.invoiceId && time.state() === 'off' ? paid : null;
    return {
      page,
      site: around.site,
      question: desk.question(),
      requests: requests.length,
      request: requests.at(-1) ?? null,
      receipt: paid?.receipt ?? null,
      ended: mine !== null && time.ended(mine),
      arrived: mine !== null && time.arrived(mine),
      shop: shopNow(),
      on,
      time: time.state(),
      wait: time.wait(),
    };
  };
  function shopNow(): StageSnapshot['shop'] {
    const order = page === 'demo/shop' || page === 'demo/pay' ? orderIn(at) : null;
    if (order === null || (page === 'demo/pay' && new URL(order.link).hash !== around.hash())) return null;
    return order.shippedAt === null ? 'waits' : 'shipped';
  }
  const { filled } = kept();
  if (filled) keep({ filled: false });
  const live = createLive<StageSnapshot>({ ...now(), making: false, failed: false, filled });
  function show(): void {
    live.set(now());
  }
  const look = (): void => {
    show();
    time.look();
  };

  // ---- What a person can do ----

  /** Loads the page anew. While the wallet is asked the browser would hold the page back: the question is declined first. */
  function leave(go: () => void): void {
    const asked = desk.question() !== null;
    desk.answer(false);
    around.after(asked ? 100 : 0, go);
  }
  /** The request on the page, the order of the shop, or the newest one: what somebody else pays a part of. */
  function requestHere(): Extract<LinkView, { at: 'ok' }> | null {
    for (const link of [around.hash(), ...(page === 'demo/shop' ? [orderIn(at)?.link ?? ''] : links().reverse())]) {
      const read = readPayLink(link, deployment, ports.page.origin);
      if (read.at === 'ok') return read;
    }
    return null;
  }
  function payPart(): void {
    const request = requestHere();
    if (!request) return;
    const { amount } = request.terms;
    const whole = 10n ** 18n;
    const third = amount / 3n;
    control.transfer(request.invoiceAddress, third > whole ? (third / whole) * whole : third);
  }

  let declining: Stop = () => {};
  desk.subscribe(() => {
    const question = desk.question();
    declining();
    if (question?.ask === 'pay' && isOn('declines')) {
      declining = around.after(DECLINES_AFTER_MS, () => {
        turn('declines', false);
        desk.answer(false);
      });
    }
    look();
  });
  heard.add(look);
  const stops = [
    around.onHash(show),
    ports.page.onVisible(look),
    // Other tabs. The world itself changes with every step of the time: that is no news for the stage.
    store.onChange((key) => {
      if (key !== null && key !== KEPT && !key.startsWith(keyPrefix(true))) return;
      on = kept().on;
      apply();
      look();
    }),
  ];
  apply();
  time.look();

  return {
    world: at,
    stage: {
      getSnapshot: live.get,
      subscribe: live.subscribe,
      desk: {
        ...desk,
        answer(approved) {
          // A stop was meant for the payment before.
          if (approved && desk.question()?.ask === 'pay') keep({ held: false });
          if (approved && desk.question()?.ask === 'shield') around.after(SHIELDED_AFTER_MS, () => control.advance(THREE_BLOCKS_MS));
          desk.answer(approved);
        },
      },
      trouble(id, to) {
        const { how, reloads } = troubleOf(id);
        if (how === 'press') payPart();
        else turn(id, to);
        const asked = desk.question() !== null;
        // The page looks at the bridge again when its last look is old enough.
        if (id === 'bridge' && page === 'demo/pay' && !asked) control.advance(LIMITS.bridgeMaxAgeMs);
        if (reloads.includes(page)) leave(around.reload);
        else time.look();
      },
      holdTime(held) {
        keep({ held });
        if (!held) time.run();
      },
      goOn() {
        const wait = time.wait();
        if (wait === null) return;
        keep({ held: false });
        if ('until' in wait) time.move();
        else time.run();
      },
      async example() {
        if (live.get().making) return;
        live.set({ making: true, failed: false });
        try {
          // It makes real payments with the session of the payer, which no other press on these pages needs: loaded at this one.
          const { fillList, makeReceipt } = await import('../example/list.ts');
          if (page === 'demo/requests') {
            await fillList(around.fresh());
            keep({ filled: true });
            return around.reload();
          }
          around.open(new URL(await makeReceipt(around.fresh())).hash);
          live.set({ making: false });
        } catch {
          live.set({ making: false, failed: true });
        }
        look();
      },
      startOver() {
        leave(() => {
          closed = true;
          control.reset();
          for (const key of store.keys()) if (key === KEPT || key.startsWith(keyPrefix(true))) store.remove(key);
          around.go(pathOf(page === 'demo/shop' ? page : 'demo/new'));
        });
      },
      stop() {
        time.stop();
        declining();
        for (const s of stops) s();
      },
    },
  };
}
