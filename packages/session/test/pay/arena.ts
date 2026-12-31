// A small hostile world for the random test: one browser with several tabs over the same storage and the same tab locks,
// a wallet, a route, a bridge, Zcash and BNB Chain whose answers can be held back, fail or change. What really happened is written down
// apart from what the pages believe, so that a rule can be checked at the very moment the wallet is asked.
import { ASSET_ID_USDT_BNB, ASSET_ID_ZEC, RouteError, USDT_BNB, formatZatoshi, invoiceFactoryAbi, scriptToAddress, type QuoteRequest, type QuoteSignature, type Terms, type ZcashTxInfo } from '@zecpay/core';
import { encodeFunctionResult, parseUnits, type Hex } from 'viem';
import { LIMITS, TERMS_VERSION } from '../../src/config.js';
import { factsOf } from '../../src/links.js';
import { createPaySession } from '../../src/pay/session.js';
import type { PayRecord } from '../../src/pay/record.js';
import type { Bnb, Clock, Ports } from '../../src/ports.js';
import type { PaySession, PaySnapshot, RequestFacts } from '../../src/types.js';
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
  /** By the clock of the computer: the attempt in the record has the same time. */
  at: number;
  zat: bigint;
  tab: Tab;
  /** It was sent: by the wallet, or by the payer from another one, to the address on the screen. */
  txid: string | null;
  /** No block took that one in time. From then on nobody knows it. */
  expired: boolean;
  /** The wallet let that one expire and sent another one (Speed Up). It tells the page nothing of it. */
  again: string | null;
  /** What it sent last is in a block. */
  mined: boolean;
  /** Ids that the payer typed for it and a page took. */
  typed: string[];
  /** From then on a transaction that nobody knows cannot be mined any more, by the clock of the computer. */
  openUntil: number;
  /** That clock has said so once, before it was set back. */
  waited: boolean;
  /** What a living page got to hear. */
  told: null | 'declined' | 'id' | 'other';
  /** How the app was allowed to end it. */
  over: null | 'gave-up' | 'forgotten';
  /** The payer gave it up before its time was over. */
  early: boolean;
  /** The payer is giving it up just now: the page may ask the wallet other things as soon as that is stored. */
  leaving: number;
  /** The payer removes it just now. It is forgotten as soon as the record does not have it any more, whether the page lives to say so or not. */
  forgetting: number;
  /** The tab whose write removed it, and how much had happened in each tab by then. */
  removedBy: Tab | null;
  removedAt: Map<Tab, number>;
  answer: (kind: 'txid' | 'decline' | 'open') => void;
}
/** The transaction that pays it. */
export const onChain = (a: Ask): string | null => a.again ?? (a.expired ? null : a.txid);
/** Transactions that pay somebody else. */
export const strangers: readonly string[] = Array.from({ length: 50 }, (_, k) => txidOf(800_000 + k));
export interface Offer {
  to: string;
  zat: bigint;
  good: boolean;
  refundTo: string;
  deadline: number;
  askedAt: number;
}
/** One question about the bridge. */
export interface Look {
  /** By the clock of the computer, and by the real one. */
  at: number;
  real: number;
  event: number;
  /** What the page got to hear in time; `null` while it waits, or when that never came. */
  found: 'moving' | 'still' | 'unread' | null;
  endedAt: number | null;
  endedReal: number | null;
  /** The page stopped before it had the answer. */
  dropped: boolean;
}
export interface Tab {
  id: number;
  alive: boolean;
  session: PaySession;
  offers: Offer[];
  /** Deposit addresses of payments that this page has shown as sent. */
  showed: Set<string>;
  /** The deposit address on the screen, while the payment there has come to its end. */
  ended: string | null;
  /** The last answer about the invoice that this tab got: whether it was covered. Null: the last read failed. */
  covered: boolean | null;
  /** The most the payer of this tab agreed to pay in the press that goes on. */
  most: bigint;
  /** The amount on the screen at that press. */
  shown: bigint;
  /** Counts what happens in this tab: when the press that goes on began, and when the route spoke about an address. */
  events: number;
  pressAt: number;
  /** The wallet has a question of this page to sign or to shield. */
  inWindow: string | null;
  /**
   * Every answer of the route about an address, and when, by the clock of the computer. `listed`: it names the transaction and has
   * not begun to work with it. `garbage`: it has something that cannot be read. `echo`: it repeats what it was told.
   */
  routeSaid: Array<{ address: string; said: 'nothing' | 'unread' | 'garbage' | 'listed' | 'deposit' | 'echo'; isOver: boolean; at: number; time: number }>;
  /** Every answer about the public history of an address on Zcash. */
  zcashSaid: Array<{ address: string; outcome: string; at: number; real: number }>;
  /** Every transaction that Zcash showed this page by its id, and when, by the clock of the computer. */
  shownTx: Array<{ to: string; mined: boolean; at: number }>;
  /** The start of the press that goes on, by the clock of the computer and by the real one. */
  pressTime: number;
  pressReal: number;
  /** When the payer of this tab last asked to give a payment up. */
  giveUpAt: number;
  /** The same for every one that has not come to its end: the payer can press twice, and each is judged by its own beginning. */
  givingUp: number[];
  looks: Look[];
  /** The payer accepted the stand-still of the bridge that this tab showed. */
  stillOk: boolean;
  /** How many calls of `takeBackOther()` are under way. */
  takesBack: number;
  /** The last account the wallet named to this tab. */
  accountSaid: string | null;
  storeListener: ((k: string | null) => void) | null;
  walletListeners: Array<() => void>;
  visibleListeners: Array<() => void>;
}

export type StoreFault = null | 'get-throws' | 'get-garbage' | 'set-throws' | 'set-drops' | 'set-garbles';

const ENDS: readonly string[] = ['delivered', 'settled', 'refunded', 'failed'];

/** Words that lead to a second payment, next to something that speaks against one. */
function contradiction(s: PaySnapshot): string | null {
  const p = s.pay;
  if (p.at !== 'unclear' && p.at !== 'sent' && p.at !== 'other-tab') return null;
  const leads = [p.at === 'unclear' ? p.text : '', ...s.blockers.map((b) => b.text)].filter((t) => /pay again|finish the payment/i.test(t.replace(/do not pay again/gi, '')));
  const against = s.earlier ? s.earlier.text : p.at === 'unclear' && p.seen.at !== 'nothing-yet' ? p.seen.text : null;
  return leads.length > 0 && against !== null ? `"${leads.join(' ')}" and "${against}"` : null;
}

export function arena(r: Random, hold: number) {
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
  /** The record, or a late transaction id next to it. */
  const ofPayment = (k: string): boolean => k === key || k.startsWith(`payeeonly.v1.late.${facts.invoiceId}.`);
  /** The word of the payer that another wallet has paid. */
  const mark = `payeeonly.v1.other.${facts.invoiceId}`;
  /** What stands there after it was taken back. */
  const BACK = '{"v":1,"at":null}';
  const data = new Map<string, string>([['payeeonly.v1.terms', JSON.stringify({ version: TERMS_VERSION, at: 1 })]]);
  const locks = new Map<string, Tab>();
  const tabs: Tab[] = [];
  const asks: Ask[] = [];
  /** Broken rules, each with a word on what happened. */
  const broken: Array<{ rule: string; what: string }> = [];
  const breaks = (rule: string, what: string): void => void broken.push({ rule, what });
  let deposits = 0;
  /** Deposit addresses for which the route was told of a transaction. */
  const submitted = new Set<string>();
  /** Answers that wait to be let go. */
  let held: Array<{ tab: Tab; go: () => void }> = [];

  const w = {
    clock,
    facts,
    key,
    mark,
    data,
    locks,
    tabs,
    asks,
    broken,
    breaks,
    /** How likely an answer waits until it is let go. */
    hold,
    // ---- What the outside does now ----
    account: MINE as string | null,
    chain: { paid: 0n, fails: false },
    /** pending: the route has seen nothing yet, also when it should. partly: a part of its list cannot be read. */
    route: 'pending' as 'pending' | 'seen' | 'unread' | 'garbage' | 'partly' | 'refunded' | 'success',
    /** The route calls a deposit known when it was only told of one. Whether the real one does that is not known. */
    echoes: r.chance(0.5),
    quote: { dry: 5_000_000n, real: 5_000_000n, lie: null as null | 'recipient' | 'amount' | 'memo' | 'refund' | 'high' | 'old-address' | 'short' | 'fails' | 'swapped' },
    /** How often the wallet was asked to sign and to shield. */
    windows: { sign: 0, shield: 0 },
    maximum: 'enough' as 'enough' | 'little' | 'unread',
    bridge: 'moving' as 'moving' | 'still' | 'unread' | 'never',
    /** known: Zcash shows what was sent to a deposit address. unknown: it shows nothing, also when it should. */
    onZcash: 'unknown' as 'known' | 'unknown' | 'unreadable',
    storeFault: null as StoreFault,
    /** Something was removed or lost behind the app's back in this run: a page cannot know more than it remembers. */
    cleared: false,
    /** The store failed at some time of this run. */
    faulted: false,
    /** How often the wallet was asked after an id of an earlier payment had expired. */
    paidAfterExpired: 0,
    /** How often the record was written. */
    writes: 0,
    /** How often the payer said that another wallet has paid, and how often that was taken back. */
    said: 0,
    tookBack: 0,
    /** How often the wallet was asked although the bridge stood still, and how often something was given up on the word of the bridge. */
    paidWhileStill: 0,
    gaveUpByBridge: 0,
    /** How often a page showed a payment that was given up before next to another one. */
    showedEarlier: 0,
    held: () => held.length,
    /** Each answer is a task of its own, as in a browser: a page has taken one in before the next one comes. */
    async letGo(all = false): Promise<void> {
      const go = all ? held : held.splice(r.int(held.length), 1);
      if (all) held = [];
      for (const h of go) {
        h.go();
        await flush();
      }
    },
    openTab,
    /** What the store holds about the payment, as one text. */
    stored: (): string => [...data].flatMap(([k, v]) => (ofPayment(k) ? [v] : [])).join(' '),
    /** Sets the clock of the computer wrong by this much. What it has said before has been read by then: a wait that was over stays over. */
    setClock(offset: number): void {
      for (const e of asks) e.waited ||= clock.now() >= e.openUntil;
      clock.set(offset);
    },
    /** Whether a failing store has left something in the place of the record that nobody can read. */
    isSpoiled: (): boolean => data.get(key) === 'garbage',
    /** A transaction that no block took expires, and the payer presses Speed Up in the wallet. */
    speedUp(): string {
      const e = asks.find((a) => a.txid && !a.again && !a.mined && !isListed(a));
      if (e) e.again = txidOf(500_000 + e.n);
      return e ? `ask ${e.n} is sent again` : '';
    },
    /** The same without a Speed Up. Not when an index has shown it: for a page that is open this counts for good. */
    expire(): string {
      const e = asks.find((a) => onChain(a) && !a.again && !a.mined && !isListed(a) && !tabs.some((t) => t.zcashSaid.some((z) => z.address === a.to && z.outcome === 'HAS_HISTORY')));
      if (e) e.expired = true;
      return e ? `ask ${e.n} expires` : '';
    },
    mine(): string {
      const waiting = asks.filter((a) => onChain(a) && !a.mined);
      if (waiting.length === 0) return '';
      const e = r.pick(waiting);
      e.mined = true;
      return `ask ${e.n} is mined`;
    },
    /** The payer clears the data of the browser under the pages. */
    clear(): void {
      w.cleared = true;
      for (const k of [...data.keys()]) if (ofPayment(k) || k === mark) data.delete(k);
      w.tellStore(null, null);
    },
    restart(t: Tab): void {
      for (const l of t.looks) if (waiting(l)) l.dropped = true;
      t.session.stop();
      t.session.start();
    },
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

  /** The route has listed it for a page. */
  const isListed = (a: Ask): boolean => tabs.some((t) => t.routeSaid.some((x) => x.address === a.to && (x.said === 'deposit' || x.said === 'listed')));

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
      if (mayHold && r.chance(w.hold)) held.push({ tab, go });
      else go();
    });
  }

  function quote(tab: Tab, req: QuoteRequest, askedAt: number): unknown {
    const { lie } = w.quote;
    if (lie === 'fails') throw new RouteError('NETWORK', 'synthetic');
    const zat = req.dry ? w.quote.dry : lie === 'high' ? (w.quote.dry * 125n) / 100n : w.quote.real;
    const old = asks.length > 0 ? r.pick(asks).to : null;
    const to = lie === 'old-address' && old ? old : addressOf(++deposits);
    const deadline = lie === 'short' ? new Date(clock.real() + 10 * MINUTE).toISOString() : req.deadline;
    if (!req.dry) tab.offers.push({ to, zat, good: lie === null || lie === 'old-address' || lie === 'short', refundTo: req.refundTo, deadline: Math.min(Date.parse(deadline), Date.parse(req.deadline)), askedAt });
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
      signature: lie === 'swapped' ? 'invalid' : 'valid',
    };
  }

  function status(tab: Tab, to: string): unknown {
    const say = (said: Tab['routeSaid'][number]['said'], answer: { status: string; swapDetails: unknown } | null): unknown => {
      tab.routeSaid.push({ address: to, said, isOver: answer?.status === 'SUCCESS' || answer?.status === 'REFUNDED', at: ++tab.events, time: clock.now() });
      return answer;
    };
    // All that went there: after a decline the same address is asked for again, and the payer can have sent the first one by hand.
    const list = asks.flatMap((a) => (a.to === to && onChain(a) ? [{ hash: onChain(a) }] : []));
    if (w.route === 'unread') {
      say('unread', null);
      throw new RouteError('HTTP', 'not found', 404);
    }
    if (w.route === 'garbage') return say('garbage', { status: 'PENDING_DEPOSIT', swapDetails: { originChainTxHashes: 'x' } });
    if (w.route === 'pending' || list.length === 0) return w.echoes && submitted.has(to) ? say('echo', { status: 'KNOWN_DEPOSIT_TX', swapDetails: {} }) : say('nothing', { status: 'PENDING_DEPOSIT', swapDetails: {} });
    if (w.route === 'seen') return say('listed', { status: 'KNOWN_DEPOSIT_TX', swapDetails: { originChainTxHashes: list } });
    if (w.route === 'partly') return say('deposit', { status: r.pick(['KNOWN_DEPOSIT_TX', 'REFUNDED', 'SUCCESS']), swapDetails: { originChainTxHashes: r.pick([[7], [7, ...list], [...list, 7]]) } });
    if (w.route === 'refunded') return say('deposit', { status: 'REFUNDED', swapDetails: { originChainTxHashes: list } });
    return say('deposit', { status: 'SUCCESS', swapDetails: { originChainTxHashes: list } });
  }

  const waiting = (l: Look): boolean => l.found === null && clock.real() - l.real < LIMITS.bridgeAnswerMs;
  function look(tab: Tab): Promise<unknown> {
    const mine: Look = { at: clock.now(), real: clock.real(), event: ++tab.events, found: null, endedAt: null, endedReal: null, dropped: false };
    if (tab.looks.some((l) => waiting(l) && !l.dropped)) breaks('one look at the bridge at a time', `tab ${tab.id}`);
    tab.looks.push(mine);
    if (w.bridge === 'never') return new Promise(() => {});
    return answer(tab, () => {
      const found = w.bridge === 'never' ? 'unread' : w.bridge;
      if (waiting(mine) && !mine.dropped) {
        Object.assign(mine, { found, endedAt: ++tab.events, endedReal: clock.real() });
        if (found === 'moving') tab.stillOk = false;
      }
      if (found === 'unread') throw new Error('synthetic: no NEAR node answered');
      return found === 'moving' ? { moving: true } : { moving: false, quietMs: 20 * MINUTE };
    });
  }
  function history(tab: Tab, address: string): unknown {
    const sent = asks.some((a) => a.to === address && onChain(a));
    const isDeposit = asks.some((a) => a.to === address);
    const outcome = !isDeposit ? 'NO_HISTORY_SEEN' : w.onZcash === 'unreadable' ? 'COULD_NOT_CHECK' : w.onZcash === 'known' && sent ? 'HAS_HISTORY' : 'NO_HISTORY_SEEN';
    tab.zcashSaid.push({ address, outcome, at: ++tab.events, real: clock.real() });
    return { outcome, hasHistory: null, txCount: 0, source: 'fake', answers: [] };
  }
  /** M2: somebody has shown a deposit at this address to this page. Null when nobody has. */
  function whyShown(tab: Tab, address: string): string | null {
    const route = tab.routeSaid.filter((x) => x.address === address);
    // What it could not read counts until it can be read again. A question that failed later says nothing.
    if (route.some((x) => x.said === 'deposit' || x.said === 'echo') || route.findLast((x) => x.said !== 'unread')?.said === 'garbage') return 'the route has something';
    // A transaction that it had only listed and does not list any more counts for as long as that can be mined.
    const forgotten = route.slice(route.findLastIndex((x) => x.said === 'listed') + 1).find((x) => x.said === 'nothing');
    if (route.some((x) => x.said === 'listed') && !(forgotten && clock.now() >= forgotten.time + 30 * MINUTE)) return 'the route has listed one';
    // One in a block counts for good, one that waited for a block for as long as it can be mined.
    if (tab.shownTx.some((x) => x.to === address && (x.mined || clock.now() < x.at + 30 * MINUTE))) return 'Zcash showed its transaction';
    return tab.zcashSaid.some((z) => z.address === address && z.outcome === 'HAS_HISTORY') ? 'Zcash has something' : null;
  }
  /** M2, M7: nobody has shown one, and since then the route and Zcash were asked for it. Null when that holds. */
  function whyKnown(tab: Tab, address: string, since: number): string | null {
    const shown = whyShown(tab, address);
    if (shown) return shown;
    if (!tab.routeSaid.some((x) => x.address === address && x.said === 'nothing' && x.at > since)) return 'the route was not asked';
    const zcash = tab.zcashSaid.filter((z) => z.address === address && z.at > since);
    if (zcash.length === 0) return 'Zcash was not asked';
    if (zcash.some((z) => z.outcome === 'NO_HISTORY_SEEN')) return null;
    // The look may have been under way already: there is one at a time. Its answer must not be older than the one of Zcash.
    return tab.looks.some((l) => !l.dropped && l.found === 'moving' && (l.endedReal ?? 0) >= (zcash[0]?.real ?? 0)) ? null : 'the bridge';
  }

  /** What Zcash says about a transaction id. */
  function transaction(tab: Tab, txid: string): ZcashTxInfo | null {
    if (w.onZcash === 'unreadable') throw new Error('synthetic: no source answered');
    if (w.onZcash === 'unknown') return null;
    const sent = asks.find((e) => onChain(e) === txid);
    if (!sent && !strangers.includes(txid)) return null;
    if (sent) tab.shownTx.push({ to: sent.to, mined: sent.mined, at: clock.now() });
    return { txid, version: 6, height: sent?.mined === false ? null : 3_800_000, blockTime: null, transparentInputs: 0, outputs: [{ address: sent?.to ?? addressOf(888), valueZat: sent?.zat ?? 1n }] } as unknown as ZcashTxInfo;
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
    const stored = JSON.parse(data.get(key) ?? 'null') as PayRecord | null;
    /** The ids that were named for it. One that Zcash has shown to pay somebody else is no sign of a payment. */
    const named = (e: Ask): string[] => {
      const ids = stored?.attempts.findLast((x) => x.depositAddress === e.to)?.ids ?? [];
      return [...(e.told === 'id' ? [e.txid as string] : []), ...e.typed].filter((id) => ids.find((x) => x.txid === id)?.zcash !== 'other');
    };
    /** What nobody knew by the time it could no longer be mined may be given up. Null: this one was, and its ids are still known. */
    const whyNotExpired = (e: Ask): string | null => {
      const mine = stored?.attempts.findLast((x) => x.depositAddress === e.to);
      if (mine?.txid !== null || mine.ended?.why !== 'gave-up') return `it was ${e.over ?? 'open'}`;
      if (e.early) return 'it was given up before its time was over';
      return named(e).every((id) => mine.ids.some((x) => x.txid === id)) ? null : 'its id was forgotten';
    };
    for (const e of known) {
      // The one limit of M1 (docs/SESSION.md): a page that never showed a payment does not know its address once it was removed.
      const isGone = e.over === 'forgotten' && e.tab !== tab && !tab.showed.has(e.to);
      if (e.to === a.to && e.told !== 'declined' && !isGone) breaks('M1 once per deposit address', `${where}: asked before (${e.told}, ${e.over})`);
      if (e.over === 'forgotten') continue;
      if (named(e).length > 0) {
        const why = whyNotExpired(e);
        if (why) breaks('no payment after an id of an earlier one was named', `${where}: ask ${e.n} (${e.told}), ${why}`);
        else w.paidAfterExpired++;
      } else if (e.told === 'declined') {
        // The payer can have sent it from another wallet. The record of a decline is no longer there when the data was
        // cleared, and what public data has for the address can be of a later payment to it.
        const why = w.cleared || w.faulted || asks.some((x) => x.n > e.n && x.to === e.to) ? null : whyShown(tab, e.to);
        if (why) breaks('M2 no payment after a declined one that public data has shown', `${where}: ask ${e.n}, ${why}`);
      } else if (e.over === null) breaks('M2 no payment while another attempt is open', `${where}: ask ${e.n} is open (${e.told})`);
    }
    if (stored?.attempts.some((x) => x.txid !== null || x.ids.some((i) => i.zcash === 'paid'))) breaks('M2 no payment while the record holds a transaction', where);
    if (tab.covered !== false) breaks('M6 not when the last read of BNB Chain said covered', `${where}: ${tab.covered}`);
    const left = Math.min(offer?.deadline ?? 0, Number(terms.expiry) * 1000) - clock.now();
    if (left < LIMITS.minSendMarginMs) breaks('M9 enough time by the clock of this computer', `${where}: ${left} ms`);
    if (offer && clock.now() < offer.askedAt) breaks('M9 no quote that was asked for in the future', `${where}: the clock was set back by ${offer.askedAt - clock.now()} ms`);
    if (locks.get(key) !== tab) breaks('M10 the lock is held at the wallet', where);
    if ((data.get(mark) ?? BACK) !== BACK) breaks('M16 no payment while another wallet is said to have paid', where);
    const { wallet, refund } = tab.session.getSnapshot();
    if (tab.accountSaid === null || wallet.at !== 'connected' || wallet.transparent !== tab.accountSaid) breaks('M8 the account that was named last is the connected one', `${where}: ${tab.accountSaid}`);
    if (offer && (refund.address !== offer.refundTo || !refund.own)) breaks('M3 the quote names the refund address in use', `${where}: ${offer.refundTo}`);
    const open = stored?.attempts.filter((x) => x.ended === null) ?? [];
    if (open.length !== 1 || open[0]?.depositAddress !== a.to || open[0].txid !== null) breaks('M1 stored before the wallet is asked, as the only open attempt', where);
    // Also what a page gave up and the store has lost since: the page itself still knows it.
    const givenUp = [...(stored?.attempts ?? []).flatMap((x) => (x.ended?.why === 'gave-up' ? [x.depositAddress] : [])), ...known.flatMap((e) => (e.over === 'gave-up' && e.told !== 'declined' ? [e.to] : []))];
    for (const address of new Set(givenUp)) {
      const why = whyKnown(tab, address, tab.pressAt);
      if (why) breaks('M7 what was given up was looked for in this press, and nobody knew of a deposit', `${where}: ${address.slice(0, 8)}, ${why}`);
    }
    const looks = tab.looks.filter((l) => !l.dropped);
    /** It began in this press, or this press waited for its end. */
    const inPress = (l: Look): boolean => l.event > tab.pressAt || (l.endedAt ?? 0) > tab.pressAt || (l.found === null && l.real + LIMITS.bridgeAnswerMs >= tab.pressReal);
    const answered = (l: Look): boolean => l.found === 'moving' || l.found === 'still';
    const age = (l: Look): number => tab.pressTime - l.at;
    if (!looks.some((l) => inPress(l) || (answered(l) && age(l) >= 0 && age(l) <= LIMITS.bridgeMaxAgeMs))) {
      breaks('M13 the bridge was looked at in this press or shortly before it', `${where}: ${looks.slice(-3).map((l) => `${l.found} ${age(l)} ms before`).join()}`);
    }
    if (looks.some(waiting)) breaks('M13 the press waited for the look', where);
    // A look without an answer does not make a bridge move that stood still.
    if (looks.findLast(answered)?.found === 'still') {
      if (!tab.stillOk) breaks('M13 the payer accepted that the bridge stands still', where);
      w.paidWhileStill++;
    }

    // Written out: 30 minutes for the version that this wallet names.
    const ask: Ask = { n: asks.length, to: a.to, at: clock.now(), zat, tab, txid: null, expired: false, again: null, mined: false, typed: [], openUntil: clock.now() + 30 * MINUTE, waited: false, told: null, over: null, early: false, leaving: 0, forgetting: 0, removedBy: null, removedAt: new Map(), answer: () => {} };
    asks.push(ask);
    return new Promise((resolve, reject) => {
      ask.answer = (kind) => {
        ask.answer = () => {};
        // What the wallet reports as an error can have gone out all the same.
        if (kind === 'txid' || (kind === 'open' && r.chance(0.3))) ask.txid ??= txidOf(ask.n);
        if (!tab.alive) return;
        if (kind === 'txid') {
          ask.told = 'id';
          ask.openUntil = clock.now() + 30 * MINUTE;
          ask.waited = false;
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
    const tab: Tab = { id: tabs.length, alive: true, session: null as unknown as PaySession, offers: [], showed: new Set(), ended: null, covered: null, most: 0n, shown: 0n, events: 0, pressAt: 0, inWindow: null, routeSaid: [], zcashSaid: [], shownTx: [], pressTime: 0, pressReal: 0, giveUpAt: 0, givingUp: [], looks: [], stillOk: false, takesBack: 0, accountSaid: null, storeListener: null, walletListeners: [], visibleListeners: [] };
    /** M12: a question to the wallet while it has the payment of this very page. */
    const question = (what: string): void => {
      if (tab.alive && tab.inWindow) breaks('M12 no other request while the wallet has a question', `${what} during ${tab.inWindow} in tab ${tab.id}`);
      if (tab.alive && asks.some((a) => a.tab === tab && a.told === null && a.over === null && a.leaving === 0)) breaks('M12 no other request while the wallet has the payment', `${what} in tab ${tab.id}`);
    };
    const acc = (): unknown => {
      tab.accountSaid = w.account;
      return w.account === null ? null : { chainId: 'zcash:mainnet', transparent: w.account, shielded: SHIELDED };
    };
    const wrote = (k: string): void => {
      if (k !== key && k !== mark) return;
      if (locks.get(key) !== tab) breaks('M10 every write under the lock', `tab ${tab.id}`);
      if (data.get(k) === 'garbage' && !(k === mark && tab.takesBack > 0)) breaks('M11 unreadable data is not overwritten', `tab ${tab.id}`);
    };
    /** The addresses that were given up. One that has a transaction id is not: the wallet named it late, after the record was lost. */
    const givenUp = (text: string | undefined): string[] => {
      try {
        return (JSON.parse(text ?? 'null') as PayRecord | null)?.attempts.filter((a) => a.ended?.why === 'gave-up' && a.txid === null).map((a) => a.depositAddress) ?? [];
      } catch {
        return [];
      }
    };
    /** What the payer ends is over once the record says so, whether the page could read that back or not. */
    const written = (): void => {
      const text = data.get(key);
      for (const e of asks) {
        if (e.forgetting > 0 && !(text ?? '').includes(e.to)) Object.assign(e, { over: 'forgotten', removedBy: tab, removedAt: new Map(tabs.map((t) => [t, t.events])) });
        else if (e.leaving > 0 && givenUp(text).includes(e.to)) {
          e.over ??= 'gave-up';
          e.early = !e.waited && clock.now() < e.openUntil;
        }
      }
    };
    /** An attempt that this write gives up: public data must have been asked about it since the payer said so. */
    const givenUpNow = (v: string): void => {
      const before = givenUp(data.get(key));
      for (const to of givenUp(v).filter((x) => !before.includes(x))) {
        // A page that lost the record writes back what it knows (`data-cleared`): that gives nothing up.
        if (tab.giveUpAt === 0 || (w.cleared && asks.some((e) => e.to === to && e.over === 'gave-up'))) continue;
        const known = whyKnown(tab, to, Math.min(tab.giveUpAt, ...tab.givingUp));
        if (known) breaks('given up only when nobody knew of a deposit at that moment', `${to.slice(0, 8)} in tab ${tab.id}: ${known}`);
        if (tab.zcashSaid.findLast((z) => z.address === to)?.outcome === 'COULD_NOT_CHECK') w.gaveUpByBridge++;
      }
    };
    /**
     * A payment that was removed after its end must not come back: not by the tab that removed it, and by no other that has
     * not asked the route since, or has heard of the end from it. Only a tab that knows no transaction of it writes it back at once.
     */
    const comesBack = (v: string): void => {
      const before = w.stored();
      for (const e of asks) {
        // The same address can be asked for once more by a page that never showed the first payment: the one limit of M1.
        if (!e.removedBy || before.includes(e.to) || !v.includes(`"depositAddress":"${e.to}","zat":"${e.zat}","askedAt":${e.at},`)) continue;
        const p = tab.session.getSnapshot().pay;
        if (p.at === 'unclear' && p.depositAddress === e.to) continue;
        const said = tab.routeSaid.filter((x) => x.address === e.to && x.at > (e.removedAt.get(tab) ?? 0));
        const readable = said.filter((x) => x.said !== 'unread');
        const why = e.removedBy === tab ? 'which removed it' : said.length === 0 ? 'which did not ask' : readable.length > 0 && readable.every((x) => x.isOver) ? 'which heard of its end' : null;
        if (why) breaks('a payment that was removed does not come back', `ask ${e.n} in tab ${tab.id}, ${why}`);
      }
    };
    const inWindow = (what: 'sign' | 'shield', said: unknown): Promise<unknown> => {
      question(what);
      tab.inWindow = what;
      w.windows[what]++;
      return answer(tab, () => ((tab.inWindow = null), said));
    };
    const ports: Ports = {
      simulated: false,
      wallet: {
        detect: () => (question('detect'), answer(tab, () => true)),
        version: () => '2.3.0',
        connect: () => (question('connect'), answer(tab, acc)) as never,
        account: () => (question('account'), answer(tab, acc)) as never,
        balance: () => (question('balance'), answer(tab, () => (w.maximum === 'little' ? { available: '0.0001', transparent: '1.5' } : { available: '1.5' }))),
        maximum: () => (question('maximum'), answer(tab, () => {
          if (w.maximum === 'unread') throw walletError('Wallet is temporarily busy.', -32603);
          return { maxAmount: w.maximum === 'enough' ? '1.4' : '0.0001' };
        })),
        send: (a) => (question('send'), tab.alive ? send(tab, a) : new Promise(() => {})),
        sign: () => inWindow('sign', { signature: '1f'.repeat(65) }),
        shield: () => inWindow('shield', '5e'.repeat(32)),
        onChange(l) {
          tab.walletListeners.push(l);
          return () => void (tab.walletListeners = tab.walletListeners.filter((x) => x !== l));
        },
      },
      route: {
        tokens: () => answer(tab, () => [{ assetId: ASSET_ID_ZEC, price: 500 }, { assetId: ASSET_ID_USDT_BNB, price: 1 }]) as never,
        quote: (req) => {
          const askedAt = clock.now();
          return answer(tab, () => quote(tab, req, askedAt)) as never;
        },
        status: (to) => answer(tab, () => status(tab, to)) as never,
        submitDeposit: ({ depositAddress }) => (submitted.add(depositAddress), answer(tab, () => { throw new RouteError('NETWORK', 'synthetic'); }) as never),
      },
      bnb: {
        getChainId: () => answer(tab, () => 56, false),
        getCode: () => answer(tab, () => '0x60', false),
        readContract: (a: { functionName: string; args: unknown[] }) =>
          answer(tab, () => {
            if (a.functionName === 'isSanctioned') return false;
            // The pools do not answer here: they are for test/pay/guards.test.ts.
            if (a.functionName === 'observe') throw new Error('synthetic: no pool');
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
      quoteSignature: (q) => answer(tab, () => (q as { signature: QuoteSignature }).signature, false),
      zcash: [{ name: 'fake', getTx: (txid) => answer(tab, () => transaction(tab, txid)) as Promise<ZcashTxInfo | null> }],
      history: (address) => answer(tab, () => history(tab, address)) as never,
      bridge: () => look(tab) as never,
      store: {
        get(k) {
          const v = data.get(k) ?? null;
          if ((!ofPayment(k) && k !== mark) || w.storeFault === null || !r.chance(0.6)) return v;
          if (w.storeFault === 'get-throws') throw new Error('synthetic: storage is refused');
          return w.storeFault === 'get-garbage' ? '{"v":1,"attempts":[' : v;
        },
        set(k, v) {
          if (!tab.alive) return;
          wrote(k);
          if (k === key) {
            w.writes++;
            givenUpNow(v);
          }
          if (ofPayment(k)) comesBack(v);
          if (k === mark && v !== BACK) w.said++;
          if (k === mark && v === BACK) {
            w.tookBack++;
            if (tab.takesBack === 0 || tab.covered !== false) breaks('M16 only the payer takes it back, and not once the amount is there', `tab ${tab.id}: ${tab.covered}`);
          }
          if ((ofPayment(k) || k === mark) && r.chance(0.6)) {
            if (w.storeFault === 'set-throws') throw new Error('synthetic: quota');
            if (w.storeFault === 'set-drops') return;
            if (w.storeFault === 'set-garbles') return void data.set(k, 'garbage');
          }
          data.set(k, v);
          written();
          w.tellStore(k, tab);
        },
        remove(k) {
          if (!tab.alive) return;
          wrote(k);
          if (k === mark) breaks('M16 only the payer takes it back, and not once the amount is there', `tab ${tab.id} removes it`);
          data.delete(k);
          written();
          w.tellStore(k, tab);
        },
        keys: () => [...data.keys()],
        onChange(l) {
          tab.storeListener = l;
          return () => void (tab.storeListener = null);
        },
      },
      tabs: {
        available: true,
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
    tab.session.subscribe(() => {
      const s = tab.session.getSnapshot();
      const to = s.pay.at === 'sent' ? s.pay.depositAddress : null;
      if (to) tab.showed.add(to);
      // A payment that is over and stands in no record any more was removed, as far as a page can tell.
      if (w.cleared && tab.ended !== to) for (const e of asks) if (e.to === tab.ended) e.over = 'forgotten';
      tab.ended = s.pay.at === 'sent' && ENDS.includes(s.pay.track.stage) ? to : null;
      if (s.earlier) w.showedEarlier++;
      const why = contradiction(s);
      if (why) breaks('one screen tells one story', `tab ${tab.id}: ${why}`);
    });
    tabs.push(tab);
    tab.session.start();
    return tab;
  }

  return w;
}
export type Arena = ReturnType<typeof arena>;
export { OTHER, MINE, MINUTE };
