// Everything that comes before the press: BNB Chain, the route, the wallet, the refund address and its history, the
// indicative quote and the look at the bridge next to it (docs/SESSION.md sections 5.1 to 5.3 and 5.7). `advance` asks for
// what follows from the state and is not asked for yet; it runs after every change and does nothing when there is nothing to do.
import { isMainnetTransparentAddress } from '@zecpay/core';
import { LIMITS, TERMS_VERSION, keyPrefix } from '../config.js';
import { checkPayee, readInvoice } from '../invoices.js';
import { hasTransparentFunds, isRecent, paysInOwnWindowOnly, readBalance, requestTime, walletWords } from '../rules.js';
import { chainUnread, note } from '../texts.js';
import type { ChainView, HistoryAnswer, InvoiceState, PaySnapshot, RefundView } from '../types.js';
import { refundInUse } from './blockers.js';
import type { Bridge } from './bridge.js';
import { orElse, sameRun, within, type PayContext } from './context.js';
import { indicativeQuote, readRouteHealth, refusalOf } from './quote.js';
import { isRefusal, readAccount, type AccountRead } from './wallet-answers.js';

type HistoryKnown = Extract<RefundView['history'], { at: 'known' }>;

export interface Prepare {
  /** Asks BNB Chain and the route, at a start and on `retry()`. The wallet waits for what the stored record says. */
  readAll(): void;
  readTerms(): void;
  /** `quietly`: the screen changes only when the answers are there. */
  readChain(quietly?: boolean): Promise<void>;
  advance(): void;
  /** The time that passes: the deadline, and the age of the quote and of the look at the bridge. */
  look(): void;
  /** The wallet is asked for its account, now or as soon as it may be asked. */
  walletChanged(): void;
  /** The page became visible: the wallet is asked again, and an older quote or look at the bridge is renewed, also when the payer did nothing for a while. */
  pageVisible(): void;
  /** What was being asked when the session stopped is asked again. */
  resume(): void;
  /** Asks for the history of the refund address again when the answer that none was seen is old (P6). */
  freshHistory(): Promise<void>;
  /** The wallet may hold another balance now. */
  balanceChanged(): void;
  acceptTerms(accepted: boolean): void;
  connect(): Promise<void>;
  useRefundAddress(address: string | null, own: boolean): void;
  acceptHistory(accepted: boolean): void;
  refreshQuote(): Promise<void>;
  /** From here on no answer to an earlier question changes the amount on the screen. */
  holdQuote(): void;
  /** An answer with less than was seen before changes nothing. */
  takeInvoice(invoice: InvoiceState): void;
  /** The most that BNB Chain has shown for this request since the page was loaded, also while `chain` shows nothing. */
  seen(): InvoiceState | null;
  takeAccount(account: AccountRead): void;
}

export const noRefund = (address: string | null): RefundView => ({ address, source: 'wallet', problem: null, own: true, history: { at: 'none' }, accepted: false });

function chainView(payee: Awaited<ReturnType<typeof checkPayee>>, read: Awaited<ReturnType<typeof readInvoice>>, amount: bigint): ChainView {
  const blocked = (code: 'NO_FACTORY' | 'PAYEE_FLAGGED' | 'ALREADY_PAID' | 'ABOVE_LIMIT'): ChainView => ({ at: 'blocked', why: note(code), invoice: read.state });
  if (payee.at === 'unread') return { at: 'unread', text: chainUnread(payee.text) };
  if (payee.at === 'no-factory') return blocked('NO_FACTORY');
  if (payee.at === 'flagged') return blocked('PAYEE_FLAGGED');
  if (!read.state) return { at: 'unread', text: chainUnread(read.error) };
  if (read.state.covered) return blocked('ALREADY_PAID');
  return amount > LIMITS.maxRequest ? blocked('ABOVE_LIMIT') : { at: 'ok', invoice: read.state };
}

const countOf = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);
const outcomeOf = (v: unknown): HistoryKnown['outcome'] => (v === 'HAS_HISTORY' || v === 'NO_HISTORY_SEEN' ? v : 'COULD_NOT_CHECK');

/** The answers of the single sources, without the words of a source: those can hold the balance of the address (P1). */
function historyAnswers(answers: unknown): HistoryAnswer[] {
  return (Array.isArray(answers) ? (answers as unknown[]) : []).flatMap((x) => {
    const a = (typeof x === 'object' && x !== null ? x : {}) as { source?: unknown; outcome?: unknown; txCount?: unknown };
    return typeof a.source === 'string' ? [{ source: a.source, outcome: outcomeOf(a.outcome), txCount: countOf(a.txCount) }] : [];
  });
}

const NOT_CHECKED: HistoryKnown = { at: 'known', outcome: 'COULD_NOT_CHECK', txCount: null, source: null, answers: [] };
/** The answer of the history lookup, whatever its shape: what is no known outcome is "could not check" (T2). `upTo` as in the port. */
export async function askHistory(c: PayContext, address: string, upTo?: number): Promise<HistoryKnown> {
  try {
    const a = await c.ports.history(address, upTo);
    const outcome = outcomeOf(a.outcome);
    const known = outcome !== 'COULD_NOT_CHECK';
    return { at: 'known', outcome, txCount: known ? countOf(a.txCount) : null, source: known && typeof a.source === 'string' ? a.source : null, answers: historyAnswers(a.answers) };
  } catch {
    return NOT_CHECKED;
  }
}

export function createPrepare(c: PayContext, bridge: Bridge): Prepare {
  const { ports, facts, live } = c;
  const now = (): number => ports.clock.now();
  const act = (): void => void (c.lastAct = now());
  /** Changes the snapshot, then asks for what follows from it. */
  const change = (x: Partial<PaySnapshot>): void => {
    live.set(x);
    advance();
  };

  // ---- BNB Chain and the route's list ----

  let most: InvoiceState | null = null;
  /** What has arrived for a request, and what is settled of it, never gets less: a node that says so is behind. */
  function atLeast(state: InvoiceState): InvoiceState {
    const isBehind = most !== null && (state.totalPaid < most.totalPaid || state.totalPaid + state.pending < most.totalPaid + most.pending);
    return isBehind ? (most as InvoiceState) : (most = state);
  }

  let chainReads = 0;
  async function readChain(quietly = false): Promise<void> {
    const here = sameRun(c);
    const mine = ++chainReads;
    if (!quietly) live.set({ chain: { at: 'checking' } });
    const reading = readInvoice(ports, c.deployment, facts.terms);
    // An amount that has arrived counts at once (M6), also when a later question was answered before this one.
    void reading.then(({ state }) => {
      if (here() && state?.covered) takeInvoice(state);
    });
    const [payee, read] = await Promise.all([checkPayee(ports, c.deployment, facts.terms.payee), reading]);
    if (!here()) return;
    const view = chainView(payee, read.state ? { state: atLeast(read.state), error: null } : read, facts.terms.amount);
    // A slow answer counts as long as no later one is there, or a chain that is always slow would never be read.
    const { at } = live.get().chain;
    if (mine === chainReads || (view.at !== 'unread' && (at === 'unread' || at === 'checking'))) change({ chain: view });
  }

  let healthReads = 0;
  async function readHealth(): Promise<void> {
    const here = sameRun(c);
    const mine = ++healthReads;
    live.set({ route: { ...live.get().route, state: 'asking' } });
    const route = await readRouteHealth(ports, facts.terms);
    if (here() && mine === healthReads) live.set({ route });
  }

  function takeInvoice(state: InvoiceState): void {
    const invoice = atLeast(state);
    const chain = live.get().chain;
    if (chain.at === 'ok') change({ chain: chainView({ at: 'ok' }, { state: invoice, error: null }, facts.terms.amount) });
    else if (chain.at === 'blocked') change({ chain: { ...chain, invoice } });
  }

  // ---- Terms of use ----

  const termsKey = `${keyPrefix(ports.simulated)}terms`;
  function readTerms(): void {
    let accepted = false;
    try {
      const raw = ports.store.get(termsKey);
      const t = (raw === null ? null : JSON.parse(raw)) as { version?: unknown; at?: unknown } | null;
      accepted = t?.version === TERMS_VERSION && typeof t.at === 'number';
    } catch {
      // Not accepted: the payer is asked again.
    }
    takeTerms(accepted);
  }
  function takeTerms(accepted: boolean): void {
    if (!accepted) dropQuote();
    change({ terms: { version: TERMS_VERSION, accepted } });
  }
  function acceptTerms(accepted: boolean): void {
    act();
    try {
      if (accepted) {
        const text = JSON.stringify({ version: TERMS_VERSION, at: now() });
        ports.store.set(termsKey, text);
        if (ports.store.get(termsKey) !== text) live.set({ storage: note('STORAGE_OFF') });
      } else ports.store.remove(termsKey);
    } catch {
      live.set({ storage: note('STORAGE_OFF') });
    }
    takeTerms(accepted);
  }

  // ---- The wallet ----

  /** Something about the wallet is not known, or changed. It is asked as soon as it may be. */
  let walletDue = false;
  let walletReads = 0;
  /** M12, and nothing is asked while its connect window is open or while the payment needs no wallet. */
  const mayAsk = (): boolean => {
    const s = live.get();
    return !c.walletAsked && !c.walletWindow && s.wallet.at !== 'connecting' && (s.pay.at === 'idle' || s.pay.at === 'preparing' || s.pay.at === 'ask-price' || s.pay.at === 'ask-maximum');
  };
  /** Before the stored record was looked at, it is not known whether the payment needs the wallet. */
  const walletFree = (): boolean => c.recordShown && mayAsk();

  /** Its account may be another one, and its balance another amount. */
  function askWalletAgain(): void {
    walletDue = true;
    balanceFor = '';
  }

  async function lookForWallet(): Promise<void> {
    const here = sameRun(c);
    const mine = ++walletReads;
    const goesOn = (): boolean => {
      if (!here() || mine !== walletReads) return false;
      if (walletFree()) return true;
      walletDue = true;
      return false;
    };
    const at = live.get().wallet.at;
    if (at === 'looking' || at === 'absent') {
      const there: unknown = await orElse(() => ports.wallet.detect(), false);
      if (!goesOn()) return;
      if (there !== true) return change({ wallet: { at: 'absent' } });
      const ownWindowOnly = await orElse(async () => paysInOwnWindowOnly(ports.wallet.version()), false);
      if (!goesOn()) return;
      live.set({ ownWindowOnly });
    }
    const account = await readAccount(() => ports.wallet.account());
    if (here() && mine === walletReads) takeAccount(account);
  }

  function takeAccount(account: AccountRead): void {
    const s = live.get();
    if (account.at === 'ok') {
      const same = s.wallet.at === 'connected' && s.wallet.transparent === account.transparent;
      if (!same) balanceFor = '';
      // The refund address first: with another account the amount on the screen is no longer for it.
      if (s.refund.source === 'wallet') takeRefund({ ...noRefund(account.transparent), problem: s.refund.problem });
      change({ wallet: same ? s.wallet : { at: 'connected', transparent: account.transparent, enough: 'unknown' } });
    } else if (account.at === 'wrong-network') change({ wallet: { at: 'wrong-network' } });
    else if (account.at === 'none') change({ wallet: { at: 'found', notice: s.wallet.at === 'found' ? s.wallet.notice : null } });
    // An error does not say that the connection is lost: a wallet that is busy or syncing answers with one too.
    else if (s.wallet.at !== 'connected') change({ wallet: { at: 'found', notice: note('WALLET_SILENT', walletWords(account.error)) } });
  }

  async function connect(): Promise<void> {
    act();
    const at = live.get().wallet.at;
    if (!c.started || c.pressing || !walletFree() || (at !== 'found' && at !== 'wrong-network')) return;
    const here = sameRun(c);
    const mine = ++walletReads;
    live.set({ wallet: { at: 'connecting' } });
    const account = await readAccount(() => ports.wallet.connect());
    if (!here() || mine !== walletReads) return;
    if (account.at === 'ok' || account.at === 'wrong-network') return takeAccount(account);
    const refused = account.at === 'failed' && isRefusal(account.error);
    change({ wallet: { at: 'found', notice: refused ? note('CONNECT_DECLINED') : note('CONNECT_FAILED', account.at === 'failed' ? walletWords(account.error) : 'it named no account') } });
  }

  /** The amount and account the balance was last asked for. The balance itself is compared and dropped (P1). */
  let balanceFor = '';
  async function askBalance(transparent: string, zat: bigint): Promise<void> {
    const mine = `${transparent} ${zat}`;
    balanceFor = mine;
    const { enough, isFunded } = await orElse(
      async () => {
        const balance = await ports.wallet.balance();
        return { enough: readBalance(balance, zat), isFunded: hasTransparentFunds(balance) };
      },
      { enough: 'unknown' as const, isFunded: false },
    );
    const w = live.get().wallet;
    if (balanceFor !== mine || w.at !== 'connected' || w.transparent !== transparent) return;
    live.set({ wallet: { ...w, enough } });
    if (!isFunded || funded.has(transparent)) return;
    funded.add(transparent);
    const { address, history } = live.get().refund;
    if (address === transparent && history.at === 'known') takeHistory(address, history);
  }

  // ---- The refund address and its history ----

  /** The last lookup of each address in this page load. */
  const histories = new Map<string, { at: number; answer: Promise<HistoryKnown> }>();
  /** Addresses of the wallet that held transparent funds while this page was open. So they have a history, and an index can lag behind that. */
  const funded = new Set<string>();
  /** The last lookup, while it still counts. */
  const recentLookup = (address: string): Promise<HistoryKnown> | null => {
    const last = histories.get(address);
    return last && isRecent(last.at, now(), LIMITS.historyMaxAgeMs) ? last.answer : null;
  };
  function lookUp(address: string): Promise<HistoryKnown> {
    const last = recentLookup(address);
    if (last) return last;
    const answer = askHistory(c, address);
    histories.set(address, { at: now(), answer });
    return answer;
  }
  function takeHistory(address: string, found: HistoryKnown): void {
    const { refund } = live.get();
    if (refund.address !== address || refund.history.at === 'none') return;
    const history: HistoryKnown = found.outcome === 'NO_HISTORY_SEEN' && funded.has(address) ? { ...found, outcome: 'HAS_HISTORY', txCount: null, source: null } : found;
    // Nobody accepts what was not there yet.
    const accepted = refund.accepted && !(refund.history.at === 'known' && refund.history.outcome === 'NO_HISTORY_SEEN');
    change({ refund: { ...refund, history, accepted } });
  }
  function lookUpHistory(address: string): void {
    live.set({ refund: { ...live.get().refund, history: { at: 'asking' } } });
    const here = sameRun(c);
    void lookUp(address).then((history) => {
      if (here() && live.get().refund.history.at === 'asking') takeHistory(address, history);
    });
  }
  async function freshHistory(): Promise<void> {
    const { address, history } = live.get().refund;
    if (address === null || history.at !== 'known' || history.outcome !== 'NO_HISTORY_SEEN') return;
    const here = sameRun(c);
    const next = await within(ports.clock, LIMITS.answerWithinMs, () => lookUp(address), NOT_CHECKED);
    if (here()) takeHistory(address, next);
  }

  /** Another address is another question: its history, its acceptance and the quote do not carry over. */
  function takeRefund(next: RefundView): void {
    const old = live.get().refund;
    if (next.address === old.address) return live.set({ refund: { ...next, history: old.history, accepted: old.accepted } });
    dropQuote();
    live.set({ refund: next });
  }

  function useRefundAddress(address: string | null, own: boolean): void {
    act();
    const w = live.get().wallet;
    const old = live.get().refund;
    const wallets = w.at === 'connected' ? w.transparent : old.source === 'wallet' ? old.address : null;
    const typed = address === null ? null : address.trim();
    if (typed === null || typed === wallets) takeRefund(noRefund(wallets));
    else if (!isMainnetTransparentAddress(typed)) takeRefund({ ...noRefund(wallets), problem: note('REFUND_ADDRESS') });
    else takeRefund({ ...noRefund(typed), source: 'typed', own });
    advance();
  }

  function acceptHistory(accepted: boolean): void {
    act();
    const refund = live.get().refund;
    if (refund.history.at === 'known') change({ refund: { ...refund, accepted } });
  }

  // ---- The indicative quote ----

  let quoteAsks = 0;
  let quoteAskedAt = 0;
  let asking: Promise<void> = Promise.resolve();
  const holdQuote = (): void => void quoteAsks++;

  function dropQuote(): void {
    holdQuote();
    c.real = null;
    const s = live.get();
    // A question about the price or the maximum was about the quote that is gone.
    const pay = s.pay.at === 'ask-price' || s.pay.at === 'ask-maximum' ? { pay: { at: 'idle', notice: null } as const } : {};
    live.set({ quote: { at: 'none' }, ...pay, ...(s.wallet.at === 'connected' ? { wallet: { ...s.wallet, enough: 'unknown' as const } } : {}) });
    balanceFor = '';
  }

  /** The address a quote may name now; null when no quote is to be asked for (P2). */
  function quoteFor(s: PaySnapshot): string | null {
    // Another wallet brings a quote of its own.
    const allowed = c.started && !c.pressing && s.pay.at === 'idle' && s.other.at === 'closed' && s.chain.at === 'ok' && s.time?.state === 'ok' && s.terms.accepted && !s.storage;
    const reachable = s.refund.source === 'typed' || s.wallet.at === 'connected';
    return allowed && reachable ? refundInUse(s.refund) : null;
  }

  async function askQuote(refundTo: string, quietly: boolean): Promise<void> {
    const here = sameRun(c);
    const mine = ++quoteAsks;
    const before = live.get().quote;
    quoteAskedAt = now();
    if (!quietly) live.set({ quote: { at: 'asking', previousZec: before.at === 'shown' ? before.zec : null } });
    const next = await indicativeQuote({ ports, deployment: c.deployment, terms: facts.terms, refundTo }).catch(refusalOf);
    if (!here() || mine !== quoteAsks) return;
    const keep = next.at === 'refused' && before.at === 'shown' && isRecent(before.askedAt, now(), 3 * LIMITS.quoteRefreshMs - 1);
    change({ quote: keep ? before : next });
  }

  /** What gets old on the screen: the quote and the look at the bridge. `there`: the payer did something not long ago. */
  function renew(there: boolean): void {
    const s = live.get();
    const refundTo = quoteFor(s);
    if (!refundTo || !ports.page.visible()) return;
    const old = (s.quote.at === 'shown' || s.quote.at === 'refused') && !isRecent(quoteAskedAt, now(), LIMITS.quoteRefreshMs - 1);
    if (old && there) asking = askQuote(refundTo, true);
    if (there && !recentLookup(refundTo)) void freshHistory();
    if (there) bridge.renew(s.bridge.at === 'moving' ? LIMITS.bridgeMaxAgeMs : LIMITS.bridgeAgainMs);
    // The payer was told to wait until the bridge moves, and waits.
    else if (s.bridge.at === 'still') bridge.renew(LIMITS.bridgeWaitMs);
  }

  async function refreshQuote(): Promise<void> {
    act();
    const { pay, quote } = live.get();
    if (c.pressing) return;
    if (quote.at !== 'asking') {
      // Asking again answers an open question about the old amount.
      if (pay.at === 'ask-price' || pay.at === 'ask-maximum') live.set({ pay: { at: 'idle', notice: null } });
      const refundTo = quoteFor(live.get());
      if (!refundTo) return;
      asking = askQuote(refundTo, false);
    }
    await asking;
  }

  // ---- What follows from what ----

  function advance(): void {
    if (!c.started) return;
    if (walletDue && walletFree()) {
      walletDue = false;
      void lookForWallet();
    }
    const s = live.get();
    const refund = refundInUse(s.refund);
    if (s.terms.accepted && refund && s.refund.history.at === 'none') lookUpHistory(refund);
    const refundTo = quoteFor(s);
    if (refundTo && s.quote.at === 'none') asking = askQuote(refundTo, false);
    if (refundTo && s.bridge.at === 'none') void bridge.ask();
    if (s.wallet.at === 'connected' && s.quote.at === 'shown' && walletFree() && balanceFor !== `${s.wallet.transparent} ${s.quote.zat}`) void askBalance(s.wallet.transparent, s.quote.zat);
  }

  function look(): void {
    const { time } = live.get();
    if (time) live.set({ time: { ...time, state: requestTime(facts.terms.expiry, now()) } });
    renew(now() - c.lastAct <= LIMITS.quoteIdleMs);
    advance();
  }

  return {
    readAll() {
      if (live.get().wallet.at !== 'connected' && mayAsk()) live.set({ wallet: { at: 'looking' } });
      void readChain();
      void readHealth();
    },
    resume() {
      const s = live.get();
      live.set({
        ...(s.quote.at === 'asking' ? { quote: { at: 'none' } as const } : {}),
        ...(s.wallet.at === 'connecting' ? { wallet: { at: 'looking' } as const } : {}),
        ...(s.refund.history.at === 'asking' ? { refund: { ...s.refund, history: { at: 'none' } as const } } : {}),
      });
    },
    walletChanged() {
      askWalletAgain();
      advance();
    },
    balanceChanged() {
      balanceFor = '';
      advance();
    },
    pageVisible() {
      // Noir Wallet 2.3.0 does not tell the page that it was locked or unlocked. A person comes back from there.
      askWalletAgain();
      look();
      renew(true);
    },
    freshHistory, readTerms, readChain, advance, look, acceptTerms, connect, useRefundAddress, acceptHistory, refreshQuote, holdQuote, takeInvoice, takeAccount,
    seen: () => most,
  };
}
