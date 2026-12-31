// The labelled simulation: the same ports, with nothing real behind them. No value here comes from a real service.
import { checkQuoteSignature } from '@zecpay/core';
import { bytesToHex, type Address } from 'viem';
import { SIMULATED_ROUTE_KEY, type Deployment } from '../config.js';
import type { Clock, Page, Ports, Store, TabLocks } from '../ports.js';
import { simulatedBridge, turnBridge } from './bridge.js';
import { simulatedChain } from './chain.js';
import { noCalls, walletWindows, type SimulatedCalls, type SimulatedFault } from './control.js';
import { fundingOf, simulatedRoute, usdPerZec, type RouteSettings } from './route.js';
import { otherWallet } from './other.js';
import { simulatedHints, simulatedHistory, simulatedZcash } from './sources.js';
import { simulatedEvm, simulatedNoir } from './wallets.js';
import { WORLD_KEY, bnbHash, emptyWorld, readWorld, type Sim, type World } from './world.js';

export type { SimulatedCalls, SimulatedFault } from './control.js';

export interface SimulationOptions {
  deployment: Deployment;
  clock: Clock;
  /** Holds the simulated world. Every simulation over the same store sees the same payments. */
  store: Store;
  page: Page;
  /** The locks between the tabs of a real browser. Without them, one lock per name for every simulation over this store object. */
  tabs?: TabLocks;
  /** 1: a payment takes 8 minutes. 60: 8 seconds. */
  speed?: number;
}

export interface SimulationControl {
  set(fault: SimulatedFault): void;
  /** Without a fault: all of them, the price move, the smallest amount and the clock difference included. */
  clear(fault?: SimulatedFault): void;
  faults(): SimulatedFault[];
  /** From now on a payment costs this many percent more ZEC than at the start. A whole number above -100. */
  movePrice(percent: number): void;
  /** The smallest amount the route quotes, in base units of USDT, which its refusal names. Null: any amount. */
  setSmallestAmount(amount: bigint | null): void;
  /** How far the clock of this computer runs ahead of the clock of the route. */
  setClockSkew(ms: number): void;
  /** Moves the time of the whole simulated world on, for every page. Timers that are already set do not run earlier. */
  advance(ms: number): void;
  /** From now on every wallet window stays open without an answer. */
  holdWallet(): void;
  /** Gives the open windows their answers and holds no further one. */
  releaseWallet(): void;
  /** How many wallet windows wait for an answer on this page. */
  openWindows(): number;
  /** The payer changes to the other of two accounts, and the wallet tells the page. */
  switchAccount(): void;
  /** Tokens sent to an address on the simulated BNB Chain, past the route. */
  transfer(to: Address, amount: bigint): void;
  /**
   * A wallet outside the page pays the request that this page has read last, with a quote of its own: the full amount, or
   * `usdt` in base units. It takes as long as every other payment. False: there is no request, or the route gave no quote.
   */
  payElsewhere(request?: { usdt?: bigint }): Promise<boolean>;
  /** How often this page has asked each service. */
  calls(): SimulatedCalls;
  /** An empty world, no fault, no window. The app's own records in the store stay. */
  reset(): void;
}

export interface Simulation {
  ports: Ports;
  control: SimulationControl;
}

const locksOf = new WeakMap<Store, Set<string>>();
function sharedTabs(store: Store): TabLocks {
  const held = locksOf.get(store) ?? new Set<string>();
  locksOf.set(store, held);
  return {
    available: true,
    async run(name, work) {
      if (held.has(name)) return { held: false };
      held.add(name);
      try {
        return { held: true, value: await work() };
      } finally {
        held.delete(name);
      }
    },
    isHeld: async (name) => held.has(name),
  };
}

export function createSimulation(o: SimulationOptions): Simulation {
  const { store, clock, speed = 1 } = o;
  const faults = new Set<SimulatedFault>();
  const settings: RouteSettings = { speed, priceMove: 0, minimum: null, clockSkewMs: 0 };
  let calls = noCalls();
  let holding = false;
  const windows = walletWindows(() => holding || faults.has('wallet-no-answer'));
  const world = (): World => readWorld(store);
  const change = <T>(f: (w: World) => T): T => {
    const w = world();
    const out = f(w);
    store.set(WORLD_KEY, JSON.stringify(w));
    return out;
  };
  /** The stand-still of the bridge is in the world, every other fault in this page. */
  const has = (fault: SimulatedFault): boolean => (fault === 'bridge-still' ? world().bridgeStoppedAt !== null : faults.has(fault));
  const sim: Sim = {
    deployment: o.deployment,
    now: () => clock.now() + world().offsetMs,
    world,
    change,
    has,
    count: (call) => void calls[call]++,
    usdPerZec: () => usdPerZec(settings),
    open: null,
  };
  const noir = simulatedNoir(sim, windows, speed);
  const { evm, listChanged } = simulatedEvm(sim, windows);
  const bnb = simulatedChain(sim);

  /** What a change of a switch means beyond the switch itself. */
  const switched = (fault: SimulatedFault): void => {
    const on = faults.has(fault);
    // Noir Wallet 2.3.0 sends an empty list when it locks and the addresses when it is unlocked.
    if (fault === 'wallet-locked') noir.tell('accountsChanged', on ? [] : noir.addresses());
    if (fault === 'wallet-wrong-network') noir.tell('chainChanged', { network: on ? 'testnet' : 'mainnet' });
    if (fault === 'wallet-transparent-only') {
      // Kept in the world, so that a page that is loaded again finds the funds as they were. The next time they are transparent again.
      if (!on) change((w) => void (w.shieldedFrom = null));
      // The page asks for the balance again.
      if (world().connected && !faults.has('wallet-locked')) noir.tell('accountsChanged', noir.addresses());
    }
    if (fault === 'evm-absent') listChanged();
    if (fault === 'wallet-no-answer' && !on && !holding) windows.letGo(true);
    if ((fault === 'route-refund' || fault === 'route-failure') && on) endUndelivered(fault === 'route-refund' ? 'refunded' : 'failed');
  };
  const endUndelivered = (end: 'refunded' | 'failed'): void =>
    change((w) => {
      for (const d of w.deposits) if (sim.now() < (fundingOf(w, d)?.deliveredAt ?? Infinity)) d.end = end;
    });
  const turn = (fault: SimulatedFault, on: boolean): void => {
    if (has(fault) === on) return;
    if (fault === 'bridge-still') return change((w) => turnBridge(w, on, sim.now()));
    if (on) faults.add(fault);
    else faults.delete(fault);
    switched(fault);
  };
  const faultsNow = (): SimulatedFault[] => [...faults, ...(has('bridge-still') ? (['bridge-still'] as const) : [])];
  const clearAll = (): void => {
    for (const f of faultsNow()) turn(f, false);
    Object.assign(settings, { priceMove: 0, minimum: null, clockSkewMs: 0 });
  };

  return {
    ports: {
      simulated: true,
      wallet: noir.wallet,
      route: simulatedRoute(sim, settings),
      quoteSignature: (answer) => checkQuoteSignature(answer, [SIMULATED_ROUTE_KEY]),
      bnb,
      secondNode: bnb,
      evm,
      zcash: simulatedZcash(sim),
      history: simulatedHistory(sim),
      hints: simulatedHints(sim),
      bridge: simulatedBridge(sim),
      store,
      tabs: o.tabs ?? sharedTabs(store),
      clock: { now: sim.now, after: (ms, fn) => clock.after(ms, fn) },
      page: o.page,
      // The pattern shows that it is artificial; the random end keeps two requests with equal terms apart.
      salt: () => `0x${'51'.repeat(24)}${bytesToHex(crypto.getRandomValues(new Uint8Array(8))).slice(2)}`,
    },
    control: {
      set: (fault) => turn(fault, true),
      clear: (fault) => (fault ? turn(fault, false) : clearAll()),
      faults: faultsNow,
      movePrice: (percent) => void (settings.priceMove = percent),
      setSmallestAmount: (amount) => void (settings.minimum = amount),
      setClockSkew: (ms) => void (settings.clockSkewMs = ms),
      advance: (ms) => change((w) => void (w.offsetMs += ms)),
      holdWallet: () => void (holding = true),
      releaseWallet() {
        holding = false;
        faults.delete('wallet-no-answer');
        windows.letGo(true);
      },
      openWindows: () => windows.open(),
      switchAccount() {
        change((w) => (w.account = w.account === 0 ? 1 : 0));
        if (world().connected && !faults.has('wallet-locked')) noir.tell('accountsChanged', noir.addresses());
      },
      transfer: (to, amount) => change((w) => void w.transfers.push({ hash: bnbHash('transfer', ++w.seq), to, amount: amount.toString(), at: sim.now() })),
      payElsewhere: otherWallet(sim, settings),
      calls: () => ({ ...calls }),
      reset() {
        holding = false;
        windows.letGo(false);
        clearAll();
        store.set(WORLD_KEY, JSON.stringify(emptyWorld(world().seq)));
        calls = noCalls();
        sim.open = null;
        noir.tell('accountsChanged', null);
      },
    },
  };
}
