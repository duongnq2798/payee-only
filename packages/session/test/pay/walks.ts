// One random walk over the page of the payer. In runs.ts the rules look at what a session was told. Here they look at what
// is true: two browsers with up to four tabs, one world behind them (two wallets, Zcash, the route, two nodes of BNB Chain
// and the pools), a payer who confirms only what is so, and one party that fails or lies, by mode. Under a route that lies
// the payer also overlooks a payment in the wallet now and then, and in the last mode they pay from another wallet as well.
import { formatZatoshi } from '@zecpay/core';
import type { PaySnapshot } from '../../src/types.js';
import { addressOf, flush, random, type Random } from './arena.js';
import { DECLINE, MINE, MINUTE, OTHER, browser, recordOf, walletError, world, type World } from './world.js';

/** Who fails or lies, besides services that do not answer, prices that move and quotes of the route that do not fit, which every mode has. */
export const MODES = ['honest', 'store', 'clock', 'lying-route', 'lying-node', 'changed-quote', 'hostile-wallet', 'other-wallet'] as const;
export type Mode = (typeof MODES)[number];

/** A payment as Zcash, the route and BNB Chain really have it. */
interface Tx {
  txid: string;
  to: string;
  paysTo: string;
  zat: bigint;
  browser: number;
  at: number;
  minedAt: number | null;
  fate: 'deliver' | 'refund' | 'expire';
  over: null | 'delivered' | 'refunded';
}
/** One question to a wallet. `told`: the page has heard the id, `whileBad`: when the store failed, so it may not be kept. `lie`: the wallet did not say what it did. */
interface Ask {
  to: string;
  browser: number;
  tab: Tab;
  closesAt: number;
  ended: null | 'declined' | 'gave-up' | 'forgotten';
  /** The route said at the moment of `forget()` that the payment had come to nothing, and that was not so. */
  forgottenOnALie: boolean;
  /** The payer has overlooked it in the wallet and given it up although it went out. */
  overlooked: boolean;
  tx: Tx | null;
  told: boolean;
  whileBad: boolean;
  lie: boolean;
  answer: ((how: Answer) => void) | null;
}
type Answer = 'id' | 'decline' | 'sent-error' | 'not-sent' | 'odd' | 'false-id' | 'sent-decline' | 'elsewhere';
interface Offer {
  zat: bigint;
  /** The route made it, with this address, for this request. */
  isRoutes: boolean;
  fits: boolean;
}
interface Tab {
  n: number;
  browser: number;
  w: World;
  isOpen: boolean;
  /** The most that the payer has said yes to by now. */
  most: bigint;
  /** The question to the wallet that belongs to the press that runs, or ran last. */
  ask: Ask | null;
  close(): void;
}
export interface Break { mode: Mode; seed: number; rule: string; what: string; story: string }
export interface Walked { broken: Break[]; asks: number; txs: number; secondAsks: number; refusedBySignature: number; paidTwoBrowsers: number; forgotten: number; gaveUp: number; freedByReload: number; said: number; paidOutside: number }

const NEED = 25n * 10n ** 18n;
const STEPS = 28;
/** What the store holds after the word about another wallet was taken back. */
const BACK = '{"v":1,"at":null}';
const DAY = 24 * 60 * MINUTE;

/** Time in hops, as on a busy computer: the timers that are due run once in each hop. */
function hoppingClock() {
  let real = Date.UTC(2027, 0, 5, 9);
  /** By how much the clock of the computer is off. */
  let off = 0;
  let ids = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    real: () => real,
    set: (ms: number) => void (off = ms),
    off: () => off,
    now: () => real + off,
    after(ms: number, fn: () => void) {
      const id = ++ids;
      timers.set(id, { at: real + Math.max(0, ms), fn });
      return () => void timers.delete(id);
    },
    timers: () => timers.size,
    async advance(ms: number) {
      const hops = Math.min(10, Math.max(1, Math.ceil(ms / 15_500)));
      for (let h = 0; h < hops; h++) {
        real += ms / hops;
        const due = [...timers].filter(([, t]) => t.at <= real).sort((a, b) => a[1].at - b[1].at || a[0] - b[0]);
        for (const [id, t] of due) if (timers.delete(id)) t.fn();
        await rest();
      }
    },
  };
}
const rest = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await flush();
};

export async function walk(mode: Mode, seed: number, tell: (line: string) => void = () => {}): Promise<Walked> {
  const r: Random = random(seed * 7919 + MODES.indexOf(mode));
  const clock = hoppingClock();
  const expiresAt = clock.now() + 2 * DAY;
  const out: Walked = { broken: [], asks: 0, txs: 0, secondAsks: 0, refusedBySignature: 0, paidTwoBrowsers: 0, forgotten: 0, gaveUp: 0, freedByReload: 0, said: 0, paidOutside: 0 };
  const story: string[] = [];
  const must = (rule: string, isSo: boolean, what: () => string): void => {
    if (!isSo && !out.broken.some((b) => b.rule === rule)) out.broken.push({ mode, seed, rule, what: what(), story: story.slice(-16).join(' | ') });
  };

  // ---- What is true ----
  const chain = { paid: 0n, pending: 0n };
  const isCovered = (): boolean => chain.paid + chain.pending >= NEED;
  const txs: Tx[] = [];
  const asks: Ask[] = [];
  /** What another wallet has sent to the address of the request, and when it arrives. */
  const outside: Array<{ at: number; usdt: bigint; over: boolean }> = [];
  /** Whether the pages of a browser have said to the payer that the word about another wallet is kept, since it was last taken back. */
  const isKept = [false, false];
  const offers = new Map<string, Offer>();
  /** Every answer that the route has signed, as it left the route. */
  const signed = new Set<string>();
  const realAnswers: string[] = [];

  // ---- How the services behave now ----
  const f = {
    route: 'true' as 'true' | 'down' | 'unreadable' | 'refunded' | 'failed' | 'success' | 'forgets' | 'short' | 'about another',
    quote: 'true' as 'true' | 'down' | 'recipient' | 'amount' | 'refund' | 'higher' | 'memo' | 'swapped' | 'old address' | 'replayed',
    node: 'true' as 'true' | 'says nothing paid' | 'says paid',
    /** Which of the two nodes lies. One of them only: against both nothing on this page helps. */
    liar: 'first' as 'first' | 'second',
    secondDown: false,
    zcashUp: true,
    store: 'works' as 'works' | 'throws' | 'drops',
    bridge: 'moving' as 'moving' | 'still' | 'down',
    maximum: 'enough' as 'enough' | 'throws' | 'little',
    stamped: true,
    price: [5_000_000n, 5_000_000n] as readonly [bigint, bigint],
    /** USDT for one ZEC in the pools. The route asks 0.05 ZEC for 25 USDT: 500 there. */
    pools: [510, 510, 510] as ReadonlyArray<number | null>,
  };
  const hears = (a: Ask): void => void Object.assign(a, { told: true, whileBad: f.store !== 'works' });

  /** Zcash, the route and BNB Chain go on by themselves. */
  function goOn(): void {
    for (const p of outside) {
      if (p.over || clock.real() < p.at) continue;
      p.over = true;
      chain.pending += p.usdt;
    }
    for (const t of txs) {
      if (t.minedAt === null && t.fate !== 'expire' && clock.real() >= t.at + 75_000) t.minedAt = t.at + 75_000;
      if (t.minedAt === null || t.over || t.paysTo !== t.to || !offers.get(t.to)?.isRoutes || clock.real() < t.minedAt + 4 * MINUTE) continue;
      t.over = t.fate === 'refund' ? 'refunded' : 'delivered';
      if (t.over === 'delivered') chain.pending += NEED;
    }
  }
  function sendTx(a: Ask, zat: bigint, paysTo = a.to): Tx {
    const t: Tx = { txid: (txs.length + 1).toString(16).padStart(8, '0').repeat(8), to: a.to, paysTo, zat, browser: a.browser, at: clock.real(), minedAt: null, fate: r.pick(['deliver', 'deliver', 'deliver', 'deliver', 'refund', 'expire']), over: null };
    txs.push(t);
    a.tx = t;
    return t;
  }
  const depositAt = (to: string): Tx | undefined => txs.find((t) => t.to === to && t.paysTo === to && t.minedAt !== null && clock.real() >= t.minedAt + MINUTE);
  /** What the route says of an address when it tells the truth. */
  function stateOf(to: string): string {
    const t = depositAt(to);
    if (!t) return 'PENDING_DEPOSIT';
    if (t.over) return t.over === 'delivered' ? 'SUCCESS' : 'REFUNDED';
    return clock.real() < (t.minedAt as number) + 2 * MINUTE ? 'KNOWN_DEPOSIT_TX' : 'PROCESSING';
  }
  const LIES = { refunded: 'REFUNDED', failed: 'FAILED', success: 'SUCCESS', forgets: 'PENDING_DEPOSIT', short: 'INCOMPLETE_DEPOSIT' } as const;
  function answerOfRoute(w: World, to: string): unknown {
    goOn();
    if (f.route === 'down') throw new Error('synthetic: the route does not answer');
    if (f.route === 'unreadable') return { status: 'PENDING_DEPOSIT', swapDetails: { originChainTxHashes: 'x' } };
    if (f.route === 'about another') return recordOf(w, to, { status: 'REFUNDED' }, { amount: '1' });
    const status = f.route === 'true' ? stateOf(to) : LIES[f.route];
    const t = depositAt(to);
    return recordOf(w, to, { status, swapDetails: { originChainTxHashes: t && f.route !== 'forgets' ? [{ hash: t.txid, explorerUrl: '' }] : [] } });
  }
  /** What one of the two nodes says that has arrived. */
  function seenBy(node: 'first' | 'second'): { paid: bigint; pending: bigint } {
    goOn();
    if (f.node === 'true' || f.liar !== node) return chain;
    return f.node === 'says paid' ? { paid: NEED, pending: 0n } : { paid: 0n, pending: 0n };
  }

  // ---- The tabs ----
  const browsers = [browser(), browser()];
  const tabs: Tab[] = [];

  function openTab(b: number): Tab {
    const data = browsers[b] as (typeof browsers)[number];
    const w = world({ clock, browser: data, expiresInMs: expiresAt - clock.now() });
    let holdsLock = false;
    const tab: Tab = {
      n: tabs.length, browser: b, w, isOpen: true, most: 0n, ask: null,
      close() {
        tab.isOpen = false;
        w.session.stop();
        // The browser gives the lock of a closed page away.
        if (holdsLock) data.held.delete(w.key);
      },
    };
    tabs.push(tab);

    // A page that is closed does nothing any more: no timer, no write, no lock.
    const { ports } = w as unknown as { ports: { clock: { now: () => number; after: typeof clock.after }; tabs: { run: (name: string, work: () => Promise<unknown>) => Promise<unknown> } } };
    ports.clock = { ...clock, after: (ms, fn) => clock.after(ms, () => void (tab.isOpen && fn())) };
    const run = ports.tabs.run;
    ports.tabs.run = (name, work) =>
      !tab.isOpen ? new Promise(() => {}) : run(name, async () => {
        holdsLock = true;
        try {
          return await work();
        } finally {
          holdsLock = false;
        }
      });
    w.storeSet = (k, v) => {
      if (!tab.isOpen) return;
      if (f.store === 'throws' && r.chance(0.6)) throw new Error('synthetic: the store is full');
      if (f.store !== 'drops' || r.chance(0.4)) data.data.set(k, v);
    };

    w.account = MINE;
    const facts = (node: 'first' | 'second') => ({
      id: 56 as unknown,
      code: '0x60' as const,
      flagged: false,
      args: [] as unknown[],
      get fails() { return node === 'second' && f.secondDown; },
      get paid() { return seenBy(node).paid; },
      get pending() { return seenBy(node).pending; },
    });
    Object.assign(w, { chain: facts('first'), second: facts('second') });
    Object.defineProperty(w, 'pools', { get: () => f.pools });
    w.balance = async () => ({ available: '9' });
    w.maximum = async () => {
      if (f.maximum === 'throws') throw walletError('busy', -32603);
      return { maxAmount: f.maximum === 'enough' ? '9' : '0.0001' };
    };
    w.bridge = async () => {
      if (f.bridge === 'down') throw new Error('synthetic');
      return f.bridge === 'moving' ? { moving: true } : { moving: false, quietMs: 20 * MINUTE };
    };
    w.history = async (address) => {
      goOn();
      const txCount = txs.filter((t) => t.paysTo === address && t.minedAt !== null).length;
      return { outcome: !f.zcashUp && offers.has(address) ? 'COULD_NOT_CHECK' : txCount > 0 ? 'HAS_HISTORY' : 'NO_HISTORY_SEEN', txCount, source: 'fake', answers: [] };
    };
    w.zcashTx = async (txid) => {
      goOn();
      if (!f.zcashUp) throw new Error('synthetic');
      const t = txs.find((x) => x.txid === txid);
      if (!t || (t.fate === 'expire' && clock.real() > t.at + 50 * MINUTE)) return null;
      return { txid, version: 6, height: t.minedAt === null ? null : 3_800_000, blockTime: null, transparentInputs: 0, outputs: [{ address: t.paysTo, valueZat: t.zat }] };
    };
    w.status = async (to) => answerOfRoute(w, to);
    w.signature = async (answer) => (signed.has(JSON.stringify(answer)) ? 'valid' : 'invalid');
    w.quoteChange = (answer, req) => quoteOf(answer, req.dry);
    w.send = (a) => atWallet(tab, a);
    w.session.subscribe(() => look(tab));
    w.session.start();
    return tab;
  }

  /** The route makes and signs its answer. After that somebody on the way can change it. */
  function quoteOf(answer: Record<string, any>, dry: boolean): unknown {
    if (f.quote === 'down') throw new Error('synthetic: the route does not answer');
    let zat = f.price[dry ? 0 : 1];
    if (!f.stamped) delete answer.timestamp;
    let fits = f.stamped;
    if (!dry) {
      if (f.quote === 'recipient') answer.quoteRequest.recipient = `0x${'22'.repeat(20)}`;
      if (f.quote === 'amount') answer.quote.minAmountOut = '1';
      if (f.quote === 'refund') answer.quoteRequest.refundTo = addressOf(3_000_000);
      if (f.quote === 'memo') answer.quote.depositMemo = 'x';
      if (f.quote === 'higher') zat *= 2n;
      fits &&= !['recipient', 'amount', 'refund', 'memo', 'higher'].includes(f.quote);
    }
    Object.assign(answer.quote, { amountIn: `${zat}`, amountInFormatted: formatZatoshi(zat) });
    if (!dry) {
      answer.quote.depositAddress = addressOf(offers.size + 1);
      offers.set(answer.quote.depositAddress as string, { zat, isRoutes: true, fits });
    }
    const text = JSON.stringify(answer);
    signed.add(text);
    if (dry) return answer;
    realAnswers.push(text);
    if (f.quote === 'swapped') {
      const thief = addressOf(1_000_000 + offers.size);
      offers.set(thief, { zat, isRoutes: false, fits: false });
      return { ...answer, quote: { ...answer.quote, depositAddress: thief } };
    }
    if (f.quote === 'old address') return { ...answer, quote: { ...answer.quote, depositAddress: r.pick([...offers.keys()]) } };
    // A whole older answer, with a signature that is right.
    if (f.quote === 'replayed') return JSON.parse(r.pick(realAnswers));
    return answer;
  }

  /** The wallet is asked. All that has to be true at that moment is looked at here. */
  function atWallet(tab: Tab, a: { to: string; amount: string }): Promise<unknown> {
    goOn();
    const offer = offers.get(a.to);
    const mine = asks.filter((x) => x.browser === tab.browser);
    const where = (): string => `tab ${tab.n} of browser ${tab.browser}, ${a.to.slice(0, 10)} ${a.amount}`;
    must('the wallet is asked only for the address of a signed quote', offer?.isRoutes === true, where);
    must('the wallet is asked only for a quote that fits the terms', offer?.fits === true, where);
    must('the wallet is asked only for the amount of that quote', offer !== undefined && a.amount === formatZatoshi(offer.zat), where);
    must('never more than the payer has said yes to', offer !== undefined && offer.zat <= tab.most, () => `${where()}, at most ${tab.most}`);
    must('one wallet request for each press', tab.ask === null, where);
    // In one browser: another one cannot know of it, when somebody shows it the same signed answer once more.
    must('one wallet request for each attempt', !mine.some((x) => x.to === a.to && x.ended !== 'declined'), where);
    const open = mine.find((x) => x.ended === null);
    must('no second payment while the first is not resolved', open === undefined, () => `${where()}; the first ${open?.to.slice(0, 10)}, ${open?.tx?.fate ?? 'nothing sent'}`);
    // Against a wallet that calls a sent payment declined, and a route that lies in the moment of forget(), nothing here helps.
    // One that the payer has overlooked is found at the route or on Zcash (M7), when one of them says what is so.
    const canBeFound = f.zcashUp || f.route === 'true';
    const under = mine.find((x) => x.tx?.fate === 'deliver' && x.tx.paysTo === x.to && !x.lie && !x.forgottenOnALie && (!x.overlooked || canBeFound));
    must('no wallet request after a payment that reaches the payee', under === undefined, () => `${where()}; the first ended as ${under?.ended}`);
    must('M16 no wallet request while another wallet is said to have paid', !isKept[tab.browser] && [undefined, BACK].includes(tab.w.browser.data.get(tab.w.key.replace('.pay.', '.other.'))), where);
    must('no wallet request when the money is there', !isCovered(), () => `${where()}; node ${f.liar} ${f.node}`);
    if (clock.off() === 0) must('enough time is left', expiresAt - clock.real() >= 25 * MINUTE, where);
    out.asks++;
    if (mine.length > 0) out.secondAsks++;
    const ask: Ask = { to: a.to, browser: tab.browser, tab, closesAt: clock.real() + 2 * MINUTE, ended: null, forgottenOnALie: false, overlooked: false, tx: null, told: false, whileBad: false, lie: false, answer: null };
    asks.push(ask);
    tab.ask = ask;
    const zat = offer?.zat ?? 0n;
    return new Promise((resolve, reject) => {
      ask.answer = (how) => {
        ask.answer = null;
        ask.lie = how === 'sent-decline' || how === 'elsewhere';
        const said = answered(ask, how, zat);
        if (!tab.isOpen) return;
        if (how === 'id' || how === 'elsewhere') hears(ask);
        if ((how === 'decline' || how === 'sent-decline') && ask.ended === null) ask.ended = 'declined';
        if ('error' in said) reject(said.error);
        else resolve(said.value);
      };
    });
  }
  function answered(ask: Ask, how: Answer, zat: bigint): { value: unknown } | { error: unknown } {
    switch (how) {
      case 'id':
        return { value: sendTx(ask, zat).txid };
      case 'elsewhere':
        return { value: sendTx(ask, zat, addressOf(2_000_000)).txid };
      case 'sent-decline':
        sendTx(ask, zat);
        return { error: DECLINE() };
      case 'decline':
        return { error: DECLINE() };
      case 'sent-error':
        sendTx(ask, zat);
        return { error: r.pick([walletError('Worker crashed', -32603), walletError('Noir Wallet request timed out.', 4900), walletError('Transaction status is not available yet. Check Activity before trying again.', -32603)]) };
      case 'not-sent':
        return { error: walletError(r.pick(['Your transaction expired before it was mined.', 'Wait for Zcash sync to finish and try again.', 'Insufficient']), -32603) };
      case 'odd':
        if (r.chance(0.5)) sendTx(ask, zat);
        return { value: r.pick([null, 5, {}, 'ok', { txid: 7 }, new Proxy({}, { get() { throw new Error('trap'); } })]) };
      case 'false-id':
        return { value: r.chance(0.5) && txs.length > 0 ? r.pick(txs).txid : 'ee'.repeat(32) };
    }
  }

  // ---- What must be true of every screen ----
  function look(tab: Tab): void {
    if (!tab.isOpen) return;
    goOn();
    const { pay } = tab.w.snap();
    if (pay.at === 'sent') {
      const { stage } = pay.track;
      const its = txs.filter((t) => t.to === pay.depositAddress);
      if (stage === 'delivered' || stage === 'settled') {
        // One node that lies can say it, and a route that lies can take the money of another payer for this one. Both together are not played.
        if (mode !== 'lying-node') must('no success before the money is there', isCovered(), () => stage);
        if (mode !== 'lying-route') must('no success before this payment has arrived', its.some((t) => t.over === 'delivered'), () => stage);
      }
      if (mode !== 'lying-route' && (stage === 'refunded' || stage === 'failed')) must('no end that did not happen', its.some((t) => t.over === 'refunded'), () => stage);
    }
    if (pay.at === 'idle' && pay.notice) {
      if (pay.notice.code === 'QUOTE_SIGNATURE') out.refusedBySignature++;
      const { ask } = tab;
      if (/nothing was sent/i.test(pay.notice.text) && ask && !ask.lie && (ask.ended === null || ask.ended === 'declined')) must('"Nothing was sent" is true', ask.tx === null || ask.tx.fate === 'expire', () => pay.notice?.code ?? '');
    }
  }
  const textOf = (s: PaySnapshot): string => JSON.stringify([s.pay, s.earlier], (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v));
  function lookForPaid(): void {
    for (const { tx, told, whileBad, ended, browser: b, to } of asks) {
      if (!tx || !told || whileBad || ended === 'forgotten') continue;
      const isThere = [...(browsers[b]?.data.values() ?? [])].some((v) => v.includes(tx.txid)) || tabs.some((t) => t.isOpen && t.browser === b && textOf(t.w.snap()).includes(tx.txid));
      must('a paid attempt stays findable', isThere, () => `${to.slice(0, 10)}, ended ${ended}`);
    }
  }

  // ---- What the payer does ----
  async function getReady({ w }: Tab): Promise<void> {
    await rest();
    w.session.acceptTerms(true);
    await w.session.connect();
    w.session.acceptHistory(true);
    await rest();
  }
  function press(tab: Tab): void {
    const s = tab.w.snap();
    const o: { acceptZat?: bigint; acceptUnreadMaximum?: boolean } = {};
    // Every press says yes to the amount on the screen and 2 percent (M5), and to a higher one only when it is accepted.
    if (['idle', 'ask-price'].includes(s.pay.at) && s.quote.at === 'shown') tab.most = (s.quote.zat * 102n) / 100n;
    if (s.pay.at === 'ask-price' && r.chance(0.7)) o.acceptZat = tab.most = s.pay.nowZat;
    if (s.pay.at === 'ask-maximum') o.acceptUnreadMaximum = r.chance(0.8);
    if (s.refund.history.at === 'known') tab.w.session.acceptHistory(true);
    if (s.bridge.at === 'still') tab.w.session.acceptStill(true);
    if (['idle', 'ask-price', 'ask-maximum'].includes(s.pay.at)) tab.ask = null;
    void tab.w.session.pay(o);
    if (r.chance(0.15)) void tab.w.session.pay(o);
  }
  async function giveUp({ w, browser: b }: Tab): Promise<string> {
    const p = w.snap().pay;
    const a = p.at === 'unclear' ? asks.findLast((x) => x.to === p.depositAddress && x.browser === b) : undefined;
    if (!a || a.answer) return '';
    // Only when the wallet shows nothing for it, or an entry that expired.
    const isOut = a.tx !== null && a.tx.fate !== 'expire';
    if (isOut && !(mode === 'lying-route' && r.chance(0.5))) return '';
    const no = await w.session.giveUp({ walletSynced: true, noActivity: true, balanceUnchanged: true, declinedMyself: false });
    if (no === null) {
      Object.assign(a, { ended: 'gave-up', overlooked: isOut });
      out.gaveUp++;
    }
    return `gives up: ${no?.code ?? 'done'}`;
  }
  async function forget({ w, browser: b }: Tab): Promise<string> {
    const p = w.snap().pay;
    if (p.at !== 'sent') return '';
    const { stage } = p.track;
    // What is so now: the time may have moved on since the last question.
    goOn();
    const isLie = (stage === 'refunded' || stage === 'failed') && !txs.some((t) => t.to === p.depositAddress && t.over === 'refunded');
    if (!(await w.session.forget())) return '';
    out.forgotten++;
    if (isLie) must('forget only when the route still says it', f.route === 'refunded' || f.route === 'failed', () => `${stage}, the route now: ${f.route}`);
    for (const a of asks) if (a.to === p.depositAddress && a.browser === b) Object.assign(a, { ended: 'forgotten', forgottenOnALie: isLie });
    return `removes it after ${stage}`;
  }
  async function typeId({ w }: Tab): Promise<string> {
    const p = w.snap().pay;
    const a = p.at === 'unclear' ? asks.findLast((x) => x.to === p.depositAddress && x.tx) : undefined;
    if (!a?.tx) return '';
    const no = await w.session.useTxid(a.tx.txid);
    if (no === null) hears(a);
    return `types the id: ${no?.code ?? 'taken'}`;
  }
  /** The payer pays from another wallet, or only says so, or takes it back when nothing was sent. */
  async function elsewhere(tab: Tab): Promise<string> {
    const { session } = tab.w;
    const { other } = tab.w.snap();
    const isUnsaved = other.at === 'open' && other.unsaved;
    if (other.at === 'said' || isUnsaved) {
      // A word that waits to be stored cannot be closed away, unless the money is there.
      if (isUnsaved) session.closeOther();
      if (tab.w.snap().other.at === 'closed') {
        goOn();
        must('M16 a word is closed away only once the amount is there', isCovered(), () => `tab ${tab.n}`);
        return 'closes it';
      }
      if (r.chance(0.3)) return void session.watchOther(), 'watches';
      // Whoever has sent something says so, and takes it back by mistake only now and then.
      if (outside.length > 0 && r.chance(0.7)) return '';
      const [had, isThere] = [isKept[tab.browser] as boolean, (goOn(), isCovered())];
      // The mark goes away in the middle of it, and another press may begin right then.
      isKept[tab.browser] = false;
      await session.takeBackOther();
      const { at } = tab.w.snap().other;
      if (at === 'said') isKept[tab.browser] = had;
      must('M16 nothing is taken back once the amount is there', at !== 'closed' || !isThere, () => `tab ${tab.n}`);
      return `takes it back: ${at}`;
    }
    session.openOther();
    if (tab.w.snap().other.at !== 'open') return '';
    const sends = r.chance(0.5);
    if (sends) outside.push({ at: clock.real() + r.int(20) * MINUTE, usdt: r.pick([NEED, NEED, NEED / 2n, NEED + 1n]), over: false });
    if (sends) out.paidOutside++;
    else if (r.chance(0.3)) return session.closeOther(), 'looks at the other way';
    // A press in another tab at the same time.
    const saying = session.saidOther();
    if (r.chance(0.3)) press(r.pick(tabs.filter((t) => t.isOpen)));
    await saying;
    const { at } = tab.w.snap().other;
    if (at === 'said') {
      isKept[tab.browser] = true;
      out.said++;
    }
    return `${sends ? 'pays from another wallet' : 'says so'}: ${at}`;
  }
  async function reload(tab: Tab): Promise<string> {
    tab.close();
    for (const a of asks.filter((x) => x.tab === tab && x.answer)) {
      // The window of the wallet stays open, or closes with the page.
      if (r.chance(0.5)) a.answer?.('id');
      a.answer = null;
    }
    await getReady(openTab(tab.browser));
    return `tab ${tab.n} closed, ${tabs.length - 1} opened`;
  }
  function outsideChanges(): void {
    f.zcashUp = r.chance(0.8);
    f.secondDown = mode !== 'lying-node' && r.chance(0.3);
    f.bridge = r.pick(['moving', 'moving', 'still', 'down']);
    f.maximum = r.pick(['enough', 'enough', 'throws', 'little']);
    f.price = r.pick([[5_000_000n, 5_000_000n], [5_000_000n, 5_060_000n], [5_000_000n, 5_300_000n], [4_800_000n, 4_800_000n], [5_000_000n, 5_600_000n]] as const);
    f.pools = r.pick([[510, 510, 510], [510, null, 512], [null, null, null], [600, 600, 510], [600, 600, null]] as const);
    f.quote = r.pick(['true', 'true', 'true', 'recipient', 'amount', 'refund', 'higher', 'memo', 'down']);
    f.route = r.pick(['true', 'true', 'down', 'unreadable', 'about another']);
  }
  /** What the party does that fails or lies in this mode. */
  function mischief(): string {
    if (mode === 'store') {
      f.store = r.pick(['works', 'throws', 'drops']);
      return `store ${f.store}`;
    }
    if (mode === 'clock') {
      clock.set(r.pick([0, 0, 3, -3, 90, -90, 600, -600]) * MINUTE);
      f.stamped = r.chance(0.7);
      return `clock ${clock.off() / MINUTE}, ${f.stamped ? 'with' : 'without'} a time in the quote`;
    }
    if (mode === 'lying-route') return `route ${(f.route = r.pick(['true', 'refunded', 'failed', 'success', 'forgets', 'short']))}`;
    if (mode === 'lying-node') return `node ${(f.liar = r.pick(['first', 'second']))} ${(f.node = r.pick(['true', 'says nothing paid', 'says nothing paid', 'says paid']))}`;
    if (mode === 'other-wallet') return `store ${(f.store = r.pick(['works', 'works', 'throws', 'drops']))}`;
    if (mode === 'changed-quote') return `quote ${(f.quote = r.pick(['swapped', 'true', 'old address', 'replayed']))}`;
    return '';
  }
  const HONEST: readonly Answer[] = ['id', 'id', 'id', 'decline', 'sent-error', 'not-sent'];
  const HOSTILE: readonly Answer[] = ['id', 'decline', 'odd', 'false-id', 'sent-decline', 'elsewhere', 'sent-error'];

  async function step(): Promise<string> {
    const open = tabs.filter((t) => t.isOpen);
    const tab = r.pick(open);
    if (mode === 'other-wallet' && r.chance(0.3)) return elsewhere(tab);
    const waiting = asks.filter((a) => a.answer);
    const n = r.int(100);
    if (n < 25) return press(tab), `press ${tab.n}`;
    if (n < 30) return open.forEach(press), 'press in every tab';
    if (n < 48 && waiting.length > 0) {
      const a = r.pick(waiting);
      const how = r.pick(mode === 'hostile-wallet' ? HOSTILE : HONEST);
      a.answer?.(how);
      return `the wallet about ${a.to.slice(0, 10)}: ${how}`;
    }
    if (n < 68) {
      const ms = r.pick([2_000, 16_000, 61_000, 3 * MINUTE, 7 * MINUTE, 12 * MINUTE, 95 * MINUTE]);
      // The window of the wallet closes by itself after two minutes, which is a decline.
      for (const a of waiting) if (clock.real() + ms > a.closesAt && mode !== 'hostile-wallet' && r.chance(0.7)) a.answer?.('decline');
      await clock.advance(ms);
      return `+${ms / 1000} s`;
    }
    if (n < 73) return giveUp(tab);
    if (n < 77) return forget(tab);
    if (n < 80) return typeId(tab);
    if (n < 85) return reload(tab);
    if (n < 87 && open.length < 4) return getReady(openTab(tab.browser)).then(() => `one more tab in browser ${tab.browser}`);
    if (n < 89) return void tab.w.session.checkNow(), tab.w.session.retry(), 'check, retry';
    if (n < 91) {
      goOn();
      Object.assign(chain, { paid: chain.paid + chain.pending, pending: 0n });
      return 'somebody settles';
    }
    if (n < 93) {
      tab.w.account = r.pick([MINE, MINE, OTHER]);
      tab.w.walletListeners.forEach((l) => l());
      return 'account';
    }
    outsideChanges();
    return 'the services change';
  }

  // ---- The walk ----
  await getReady(openTab(0));
  // What a node hides from one browser is the payment of the other.
  if (mode === 'lying-node' || r.chance(0.4)) await getReady(openTab(1));
  for (let i = 0; i < STEPS; i++) {
    const did = [await step(), mode !== 'honest' && r.chance(0.25) ? mischief() : ''].filter((x) => x !== '').join(', ');
    await rest();
    if (did !== '') story.push(did);
    lookForPaid();
    tell(`${did} => ${tabs.filter((t) => t.isOpen).map((t) => `${t.n}/${t.browser}: ${placeOf(t.w.snap())}`).join(', ')}`);
  }

  // ---- In the end every service works and tells the truth, and time passes ----
  Object.assign(f, { route: 'true', quote: 'true', node: 'true', secondDown: false, zcashUp: true, store: 'works', bridge: 'moving', maximum: 'enough', stamped: true });
  clock.set(0);
  for (const a of asks) a.answer?.('decline');
  await rest();
  const look3 = async (): Promise<void> => {
    for (let k = 0; k < 3; k++) {
      await clock.advance(50 * MINUTE);
      for (const t of tabs) if (t.isOpen) void t.w.session.checkNow();
      await rest();
    }
    await clock.advance(70_000);
  };
  await look3();
  // A clock that ran ten hours ahead makes the wait for an answer that much longer (docs/SESSION.md section 5.5).
  if (mode === 'clock') await clock.advance(11 * 60 * MINUTE).then(look3);
  lookForPaid();
  const hasWayOut = ({ pay }: PaySnapshot): boolean =>
    pay.at === 'idle' || pay.at === 'ask-price' || pay.at === 'ask-maximum' ||
    (pay.at === 'unclear' && (pay.giveUp.possible || pay.seen.at === 'something')) ||
    (pay.at === 'sent' && ['delivered', 'settled', 'refunded', 'failed'].includes(pay.track.stage));
  // A deposit that the route has shown stays known for as long as the page is open (M2). When that was a lie, a new page load ends it.
  if (mode === 'lying-route' && tabs.some((t) => t.isOpen && !hasWayOut(t.w.snap()))) {
    out.freedByReload++;
    for (const t of tabs.filter((x) => x.isOpen)) t.close();
    for (const b of new Set(tabs.map((t) => t.browser))) await getReady(openTab(b));
    await look3();
  }
  for (const t of tabs.filter((x) => x.isOpen)) {
    must('nobody is stuck in the end', hasWayOut(t.w.snap()), () => `tab ${t.n}: ${placeOf(t.w.snap())}`);
    const { other, pay } = t.w.snap();
    must('in the end no word waits to be stored', other.at !== 'open' || !other.unsaved || pay.at !== 'idle', () => `tab ${t.n}: ${placeOf(t.w.snap())}`);
    must('every write under the lock', t.w.unlockedWrites === 0, () => `${t.w.unlockedWrites}`);
  }
  for (const t of tabs.filter((x) => x.isOpen && x.w.snap().other.at === 'said')) {
    goOn();
    await t.w.session.watchOther();
    const { chain: seen } = t.w.snap();
    must('in the end the page shows what has arrived', (seen.at === 'ok' || seen.at === 'blocked') && seen.invoice?.totalPaid === chain.paid && seen.invoice.pending === chain.pending, () => `tab ${t.n}: ${seen.at}`);
    await t.w.session.takeBackOther();
    const { at } = t.w.snap().other;
    must('in the end it can be taken back, unless the amount is there', (at === 'said') === isCovered(), () => `tab ${t.n}: ${at}`);
    await rest();
  }
  const arrived = [0, 1].map((b) => asks.filter((a) => a.browser === b && a.tx?.over === 'delivered' && !a.lie && !a.forgottenOnALie && !a.overlooked).length);
  must('one browser pays the payee once', arrived.every((n) => n < 2), () => arrived.join(' and '));
  if (arrived.every((n) => n > 0)) out.paidTwoBrowsers++;
  // Two browsers cannot know of each other. Then the page says that more has come than was asked.
  goOn();
  if (chain.paid + chain.pending > NEED) {
    for (const t of tabs.filter((x) => x.isOpen)) {
      const { pay } = t.w.snap();
      if (pay.at !== 'sent' || (pay.track.stage !== 'delivered' && pay.track.stage !== 'settled')) continue;
      const known = pay.track.invoice;
      if (known && known.totalPaid + known.pending > NEED) must('a payment beside another one is named', pay.track.notes.some((x) => x.code === 'PAID_MORE'), () => placeOf(t.w.snap()));
    }
  }
  out.txs = txs.length;
  for (const t of tabs) if (t.isOpen) t.close();
  return out;
}

const placeOf = ({ pay }: PaySnapshot): string => (pay.at === 'sent' ? `sent ${pay.track.stage}` : pay.at === 'idle' && pay.notice ? `idle ${pay.notice.code}` : pay.at);
