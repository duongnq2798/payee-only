// A small hostile world for the random test: one browser with several tabs over the same storage and the same tab locks,
// a wallet, a route and BNB Chain whose answers can be held back, fail or change. What really happened is written down
// apart from what the pages believe, so that a rule can be checked at the very moment the wallet is asked.
import { ASSET_ID_USDT_BNB, ASSET_ID_ZEC, RouteError, USDT_BNB, formatZatoshi, invoiceFactoryAbi, scriptToAddress, type QuoteRequest, type Terms, type ZcashTxInfo } from '@zecpay/core';
import { encodeFunctionResult, parseUnits, type Hex } from 'viem';
import { LIMITS, TERMS_VERSION } from '../../src/config.js';
import { factsOf } from '../../src/links.js';
import { createPaySession } from '../../src/pay/session.js';
import type { PayRecord } from '../../src/pay/record.js';
import type { Bnb, Clock, Ports } from '../../src/ports.js';
import type { PaySession, RequestFacts } from '../../src/types.js';
import { DECLINE, DEPLOYMENT, MINE, ORIGIN, OTHER, SHIELDED, walletError } from './world.js';

const MINUTE = 60_000;

/** mulberry32: the same seed gives the same run. */
export function random(seed: number) {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (p: number): boolean => next() < p,
    int: (n: number): number => Math.floor(next() * n),
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T,
  };
}
export type Random = ReturnType<typeof random>;

/** Every promise that can settle now settles: all fakes answer in microtasks, and those are done before the next task. */
export const flush = (): Promise<void> => new Promise((r) => setImmediate(r));

/** A mainnet t1 address for a number. */
export function addressOf(n: number): string {
  const hash = new Uint8Array(20).fill(9);
  new DataView(hash.buffer).setUint32(0, n + 1);
  return scriptToAddress(Uint8Array.from([0x76, 0xa9, 20, ...hash, 0x88, 0xac])) as string;
}
export const txidOf = (n: number): string => (n + 1).toString(16).padStart(8, '0').repeat(8);

/** Time of all tabs. `skip` is a computer that slept: timers that are due run once, late. */
export function fastClock(start = Date.UTC(2027, 0, 5, 9, 0, 0)) {
  let real = start;
  /** What the clock of this computer shows minus the real time. */
  let offset = 0;
  let ids = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const clock: Clock = {
    now: () => real + offset,
    after(ms, fn) {
      const id = ++ids;
      timers.set(id, { at: real + Math.max(0, ms), fn });
      return () => void timers.delete(id);
    },
  };
  return {
    ...clock,
    real: () => real,
    offset: () => offset,
    async skip(ms: number): Promise<void> {
      real += ms;
      const due = [...timers].filter(([, t]) => t.at <= real).sort((x, y) => x[1].at - y[1].at || x[0] - y[0]);
      for (const [id, t] of due) if (timers.delete(id)) t.fn();
      await flush();
    },
    /** The clock of the computer is set; no time passes. */
    set: (o: number): void => void (offset = o),
  };
}

export interface Ask {
  n: number;
  to: string;
  zat: bigint;
  tab: Tab;
  /** The wallet sent it. */
  txid: string | null;
  /** What a living page got to hear. */
  told: null | 'declined' | 'id' | 'other';
  /** How the app was allowed to end it. */
  over: null | 'gave-up' | 'forgotten';
  /** The payer is giving it up just now: the page may ask the wallet other things as soon as that is stored. */
  leaving: boolean;
  answer: (kind: 'txid' | 'decline' | 'open') => void;
}
export interface Offer {
  to: string;
  zat: bigint;
  good: boolean;
  refundTo: string;
  deadline: number;
  askedAt: number;
}
export interface Tab {
  id: number;
  alive: boolean;
  session: PaySession;
  offers: Offer[];
  /** The last answer about the invoice that this tab got: whether it was covered. Null: the last read failed. */
  covered: boolean | null;
  /** The most the payer of this tab agreed to pay in the press that goes on. */
  most: bigint;
  /** The amount on the screen at that press. */
  shown: bigint;
  /** Counts what happens in this tab: when the press that goes on began, and when the route spoke about an address. */
  events: number;
  pressAt: number;
  routeSaid: Map<string, { nothing: boolean; at: number }>;
  /** The last account the wallet named to this tab. */
  accountSaid: string | null;
  storeListener: ((k: string | null) => void) | null;
  walletListeners: Array<() => void>;
  visibleListeners: Array<() => void>;
}

export type StoreFault = null | 'get-throws' | 'get-garbage' | 'set-throws' | 'set-drops' | 'set-garbles';

export function arena(r: Random, o: { hold: number }) {
  const clock = fastClock();
  const terms: Terms = {
    chainId: 56,
    token: USDT_BNB,
    payee: '0x1111111111111111111111111111111111111111',
    amount: parseUnits('25', 18),
    expiry: BigInt(Math.floor((clock.now() + 24 * 60 * MINUTE) / 1000)),
    reference: 'Invoice 2027-001',
    salt: `0x${'07'.repeat(32)}`,
  };
  const facts: RequestFacts = factsOf(terms, DEPLOYMENT, ORIGIN);
  const key = `payeeonly.v1.pay.${facts.invoiceId}`;
  const data = new Map<string, string>([['payeeonly.v1.terms', JSON.stringify({ version: TERMS_VERSION, at: 1 })]]);
  const locks = new Map<string, Tab>();
  const tabs: Tab[] = [];
  const asks: Ask[] = [];
  /** Broken rules, each with a word on what happened. */
  const broken: Array<{ rule: string; what: string }> = [];
  const breaks = (rule: string, what: string): void => void broken.push({ rule, what });
  let deposits = 0;
  /** Answers that wait to be let go. */
  let held: Array<{ tab: Tab; go: () => void }> = [];

  const w = {
    clock,
    facts,
    key,
    data,
    locks,
    tabs,
    asks,
    broken,
    breaks,
    // ---- What the outside does now ----
    account: MINE as string | null,
    chain: { paid: 0n, fails: false },
    /** pending: the route has seen nothing yet, also when it should. */
    route: 'pending' as 'pending' | 'seen' | 'unread' | 'garbage' | 'refunded' | 'success',
    quote: { dry: 5_000_000n, real: 5_000_000n, lie: null as null | 'recipient' | 'amount' | 'memo' | 'refund' | 'high' | 'old-address' | 'short' | 'fails' },
    maximum: 'enough' as 'enough' | 'little' | 'unread',
    storeFault: null as StoreFault,
    /** Something was removed or lost behind the app's back in this run: a page cannot know more than it remembers. */
    cleared: false,
    /** The store failed at some time of this run. */
    faulted: false,
    held: () => held.length,
    letGo(all = false): void {
      const go = all ? held : held.splice(r.int(held.length), 1);
      if (all) held = [];
      for (const h of go) h.go();
    },
    openTab,
    kill(t: Tab): void {
      t.alive = false;
      held = held.filter((h) => h.tab !== t);
      for (const [name, by] of locks) if (by === t) locks.delete(name);
    },
    tellStore(k: string | null, from: Tab | null): void {
      for (const t of tabs) if (t !== from && t.alive) t.storeListener?.(k);
    },
    tellWallet(): void {
      for (const t of tabs) if (t.alive) for (const l of [...t.walletListeners]) l();
    },
  };

  /** The answer of a port: now or later, and never to a page that is gone. */
  function answer<T>(tab: Tab, make: () => T, mayHold = true): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const go = (): void => {
        if (!tab.alive) return;
        try {
          resolve(make());
        } catch (e) {
          reject(e as Error);
        }
      };
      if (!tab.alive) return;
      if (mayHold && r.chance(o.hold)) held.push({ tab, go });
      else go();
    });
  }

  function quote(tab: Tab, req: QuoteRequest): unknown {
    const { lie } = w.quote;
    if (lie === 'fails') throw new RouteError('NETWORK', 'synthetic');
    const zat = req.dry ? w.quote.dry : lie === 'high' ? (w.quote.dry * 125n) / 100n : w.quote.real;
    const old = asks.length > 0 ? r.pick(asks).to : null;
    const to = lie === 'old-address' && old ? old : addressOf(++deposits);
    const deadline = lie === 'short' ? new Date(clock.real() + 10 * MINUTE).toISOString() : req.deadline;
    if (!req.dry) tab.offers.push({ to, zat, good: lie === null || lie === 'old-address' || lie === 'short', refundTo: req.refundTo, deadline: Math.min(Date.parse(deadline), Date.parse(req.deadline)), askedAt: clock.now() });
    const echo = {
      ...req,
      ...(lie === 'recipient' ? { recipient: '0x2222222222222222222222222222222222222222' } : {}),
      ...(lie === 'amount' ? { amount: '1' } : {}),
      ...(lie === 'refund' ? { refundTo: addressOf(9_999_999) } : {}),
    };
    return {
      quote: {
        amountIn: `${zat}`, amountInFormatted: formatZatoshi(zat), amountInUsd: '25.3', amountOutUsd: '25', amountOut: req.amount, minAmountOut: req.amount, deadline, timeEstimate: 480,
        ...(req.dry ? {} : { depositAddress: to }), ...(lie === 'memo' ? { depositMemo: 'x' } : {}),
      },
      quoteRequest: echo,
      timestamp: new Date(clock.real()).toISOString(),
    };
  }

  function status(tab: Tab, to: string): unknown {
    const said = (nothing: boolean): void => void tab.routeSaid.set(to, { nothing, at: ++tab.events });
    said(false);
    const sent = asks.find((a) => a.to === to && a.txid);
    const list = sent ? [{ hash: sent.txid }] : [];
    if (w.route === 'unread') throw new RouteError('HTTP', 'not found', 404);
    if (w.route === 'garbage') return { status: 'PENDING_DEPOSIT', swapDetails: { originChainTxHashes: 'x' } };
    if (w.route === 'pending' || !sent) return said(true), { status: 'PENDING_DEPOSIT', swapDetails: {} };
    if (w.route === 'seen') return { status: 'KNOWN_DEPOSIT_TX', swapDetails: { originChainTxHashes: list } };
    if (w.route === 'refunded') return { status: 'REFUNDED', swapDetails: { originChainTxHashes: list } };
    return { status: 'SUCCESS', swapDetails: { originChainTxHashes: list } };
  }

  /** The heart of the test: everything that must hold at the moment the wallet is asked. */
  function send(tab: Tab, a: { to: string; amount: string }): Promise<unknown> {
    const where = `ask ${asks.length} in tab ${tab.id} for ${a.to.slice(0, 8)}`;
    const offer = tab.offers.findLast((q) => q.to === a.to);
    const zat = offer?.zat ?? 0n;
    if (!offer) breaks('M3 address of a quote of this page load', `${where}: no such quote`);
    else if (!offer.good) breaks('M3 address of a validated quote', `${where}: the quote was a lie`);
    if (offer && a.amount !== formatZatoshi(offer.zat)) breaks('M4 amount of the quote', `${where}: ${a.amount}`);
    if (zat > tab.most) breaks('M5 not above what the payer accepted', `${where}: ${zat} above ${tab.most}`);
    if (zat * 100n > tab.shown * 110n) breaks('M5 not above 110 percent', `${where}: ${zat} for ${tab.shown} on the screen`);
    // Another page cannot know what the store lost or could not keep. The page that asked the wallet itself does know.
    const known = w.cleared || w.faulted ? asks.filter((e) => e.tab === tab) : asks;
    for (const e of known) {
      if (e.to === a.to && e.told !== 'declined') breaks('M1 once per deposit address', `${where}: asked before (${e.told}, ${e.over})`);
      if (e.told === 'id' && e.over !== 'forgotten') breaks('no payment after the wallet named the id of an earlier one', `${where}: id of ask ${e.n} was told, it was ${e.over ?? 'open'}`);
      else if (e.told !== 'declined' && e.over === null) breaks('M2 no payment while another attempt is open', `${where}: ask ${e.n} is open (${e.told})`);
    }
    if (tab.covered !== false) breaks('M6 not when the last read of BNB Chain said covered', `${where}: ${tab.covered}`);
    const left = Math.min(offer?.deadline ?? 0, Number(terms.expiry) * 1000) - clock.now();
    if (left < LIMITS.minSendMarginMs) breaks('M9 enough time by the clock of this computer', `${where}: ${left} ms`);
    if (offer && clock.now() < offer.askedAt) breaks('M9 no quote that was asked for in the future', `${where}: the clock was set back by ${offer.askedAt - clock.now()} ms`);
    if (locks.get(key) !== tab) breaks('M10 the lock is held at the wallet', where);
    const { wallet, refund } = tab.session.getSnapshot();
    if (tab.accountSaid === null || wallet.at !== 'connected' || wallet.transparent !== tab.accountSaid) breaks('M8 the account that was named last is the connected one', `${where}: ${tab.accountSaid}`);
    if (offer && (refund.address !== offer.refundTo || !refund.own)) breaks('M3 the quote names the refund address in use', `${where}: ${offer.refundTo}`);
    const stored = JSON.parse(data.get(key) ?? 'null') as PayRecord | null;
    const open = stored?.attempts.filter((x) => x.ended === null) ?? [];
    if (open.length !== 1 || open[0]?.depositAddress !== a.to || open[0].txid !== null) breaks('M1 stored before the wallet is asked, as the only open attempt', where);
    for (const x of stored?.attempts ?? []) {
      const said = tab.routeSaid.get(x.depositAddress);
      if (x.ended?.why === 'gave-up' && !(said?.nothing && said.at > tab.pressAt)) breaks('M7 the route was asked in this press about what was given up', `${where}: ${x.depositAddress.slice(0, 8)}`);
    }

    const ask: Ask = { n: asks.length, to: a.to, zat, tab, txid: null, told: null, over: null, leaving: false, answer: () => {} };
    asks.push(ask);
    return new Promise((resolve, reject) => {
      ask.answer = (kind) => {
        ask.answer = () => {};
        if (kind === 'txid') ask.txid ??= txidOf(ask.n);
        if (!tab.alive) return;
        if (kind === 'txid') {
          ask.told = 'id';
          resolve(r.chance(0.5) ? ask.txid : { txid: ask.txid?.toUpperCase() });
        } else if (kind === 'decline') {
          ask.told = 'declined';
          reject(DECLINE());
        } else {
          ask.told = 'other';
          const e = r.pick([walletError('Noir Wallet request timed out.', 4900), walletError('User cancelled the transaction', -32603), walletError('Worker crashed', -32603), walletError('no', 5000, 'UserRejectedError'), null]);
          if (e) reject(e);
          else resolve({ ok: true });
        }
      };
    });
  }

  function openTab(): Tab {
    const tab: Tab = { id: tabs.length, alive: true, session: null as unknown as PaySession, offers: [], covered: null, most: 0n, shown: 0n, events: 0, pressAt: 0, routeSaid: new Map(), accountSaid: null, storeListener: null, walletListeners: [], visibleListeners: [] };
    /** M12: a question to the wallet while it has the payment of this very page. */
    const question = (what: string): void => {
      if (tab.alive && asks.some((a) => a.tab === tab && a.told === null && a.over === null && !a.leaving)) breaks('M12 no other request while the wallet has the payment', `${what} in tab ${tab.id}`);
    };
    const acc = (): unknown => {
      tab.accountSaid = w.account;
      return w.account === null ? null : { chainId: 'zcash:mainnet', transparent: w.account, shielded: SHIELDED };
    };
    const wrote = (k: string): void => {
      if (k !== key) return;
      if (locks.get(key) !== tab) breaks('M10 every write under the lock', `tab ${tab.id}`);
      if (data.get(key) === 'garbage') breaks('M11 unreadable data is not overwritten', `tab ${tab.id}`);
    };
    const ports: Ports = {
      simulated: false,
      wallet: {
        detect: () => (question('detect'), answer(tab, () => true)),
        connect: () => (question('connect'), answer(tab, acc)) as never,
        account: () => (question('account'), answer(tab, acc)) as never,
        balance: () => (question('balance'), answer(tab, () => ({ available: '1.5' }))),
        maximum: () => (question('maximum'), answer(tab, () => {
          if (w.maximum === 'unread') throw walletError('Wallet is temporarily busy.', -32603);
          return { maxAmount: w.maximum === 'enough' ? '1.4' : '0.0001' };
        })),
        send: (a) => (tab.alive ? send(tab, a) : new Promise(() => {})),
        onChange(l) {
          tab.walletListeners.push(l);
          return () => void (tab.walletListeners = tab.walletListeners.filter((x) => x !== l));
        },
      },
      route: {
        tokens: () => answer(tab, () => [{ assetId: ASSET_ID_ZEC, price: 500 }, { assetId: ASSET_ID_USDT_BNB, price: 1 }]) as never,
        quote: (req) => answer(tab, () => quote(tab, req)) as never,
        status: (to) => answer(tab, () => status(tab, to)) as never,
        submitDeposit: () => answer(tab, () => { throw new RouteError('NETWORK', 'synthetic'); }) as never,
      },
      bnb: {
        getChainId: () => answer(tab, () => 56, false),
        getCode: () => answer(tab, () => '0x60', false),
        readContract: (a: { functionName: string; args: unknown[] }) =>
          answer(tab, () => {
            if (a.functionName === 'isSanctioned') return false;
            if (w.chain.fails) {
              tab.covered = null;
              throw new Error('synthetic: no node answered');
            }
            const { paid } = w.chain;
            tab.covered = paid >= terms.amount;
            return [{ success: true, returnData: encodeFunctionResult({ abi: invoiceFactoryAbi, functionName: 'statusOf', result: [0, 0n, paid] }) }];
          }),
      } as unknown as Bnb,
      evm: null as unknown as Ports['evm'],
      zcash: [{ name: 'fake', getTx: () => answer(tab, () => null) as Promise<ZcashTxInfo | null> }],
      history: () => answer(tab, () => ({ outcome: 'NO_HISTORY_SEEN', hasHistory: false, txCount: 0, source: 'fake', answers: [] })) as never,
      store: {
        get(k) {
          const v = data.get(k) ?? null;
          if (k !== key || w.storeFault === null || !r.chance(0.6)) return v;
          if (w.storeFault === 'get-throws') throw new Error('synthetic: storage is refused');
          return w.storeFault === 'get-garbage' ? '{"v":1,"attempts":[' : v;
        },
        set(k, v) {
          if (!tab.alive) return;
          wrote(k);
          if (k === key && r.chance(0.6)) {
            if (w.storeFault === 'set-throws') throw new Error('synthetic: quota');
            if (w.storeFault === 'set-drops') return;
            if (w.storeFault === 'set-garbles') return void data.set(k, 'garbage');
          }
          data.set(k, v);
          w.tellStore(k, tab);
        },
        remove(k) {
          if (!tab.alive) return;
          wrote(k);
          data.delete(k);
          w.tellStore(k, tab);
        },
        keys: () => [...data.keys()],
        onChange(l) {
          tab.storeListener = l;
          return () => void (tab.storeListener = null);
        },
      },
      tabs: {
        async run(name, work) {
          await null;
          if (!tab.alive) return new Promise(() => {});
          if (locks.has(name)) return { held: false };
          locks.set(name, tab);
          try {
            return { held: true, value: await work() };
          } finally {
            if (locks.get(name) === tab) locks.delete(name);
          }
        },
        isHeld: (name) => answer(tab, () => locks.has(name)),
      },
      clock: { now: clock.now, after: (ms, fn) => clock.after(ms, () => (tab.alive ? fn() : undefined)) },
      page: {
        origin: ORIGIN,
        visible: () => true,
        onVisible(l) {
          tab.visibleListeners.push(l);
          return () => void (tab.visibleListeners = tab.visibleListeners.filter((x) => x !== l));
        },
      },
      salt: (): Hex => `0x${'00'.repeat(32)}`,
    };
    tab.session = createPaySession({ link: facts.payLink, deployment: DEPLOYMENT, ports });
    tabs.push(tab);
    tab.session.start();
    return tab;
  }

  return w;
}
export type Arena = ReturnType<typeof arena>;
export { OTHER, MINE, MINUTE };
