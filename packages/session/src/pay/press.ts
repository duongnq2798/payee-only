// The one press (docs/SESSION.md section 5.4): quote, price, maximum, last checks, wallet. The wallet is asked from
// `askWallet` only, at most once per press, and never before the attempt is stored and read back (M1).
import { QUOTE_MAX_PERCENT_OF_INDICATIVE, formatZatoshi } from '@zecpay/core';
import { LIMITS, keyPrefix } from '../config.js';
import { isCoveredAt, readInvoice } from '../invoices.js';
import { inZec } from '../format.js';
import type { Stop } from '../ports.js';
import { isRecent, readMaximum, realQuoteProblem, sendTimeLeft } from '../rules.js';
import { UNCLEAR, aboveMarket, note, notSent } from '../texts.js';
import type { Note, PayView } from '../types.js';
import { bridgeBlocker, openPoints, refundInUse } from './blockers.js';
import type { Bridge } from './bridge.js';
import { orElse, sameRun, setWalletAsked, within, type PayContext } from './context.js';
import type { Follow } from './follow.js';
import { marketZat, percentAbove } from './market.js';
import type { Other } from './other.js';
import type { Prepare } from './prepare.js';
import { QuoteUnsigned, clockIsOff, mostFor, priceMoved, realQuote, refusalOf, type RealQuote } from './quote.js';
import { addAttempt, current, gaveUp, isUsed, type Attempt } from './record.js';
import { askToSend, minedFor, readAccount } from './wallet-answers.js';

export interface PayOptions {
  acceptZat?: bigint;
  acceptUnreadMaximum?: boolean;
}

export function createPress(c: PayContext, bridge: Bridge, prepare: Prepare, follow: Follow, other: Other): (o?: PayOptions) => Promise<void> {
  const { ports, live, box, facts } = c;
  const now = (): number => ports.clock.now();
  const show = (pay: PayView): void => live.set({ pay });
  /** A question that leads to Noir Wallet. Not when another tab has said meanwhile that another wallet has paid (M16). */
  const ask = (question: PayView): void => (live.get().other.at === 'closed' ? show(question) : idle(note('OTHER_WALLET', true)));
  /** A payment that became known during the press (a late answer of the wallet) stays on the screen. */
  const idle = (notice: Note | null): void => {
    const { at } = live.get().pay;
    if (at !== 'sent' && at !== 'unclear') show({ at: 'idle', notice });
  };

  /** What the payer accepted since the last press from `idle`: a second question must not undo the answer to the first. */
  let accepted: { zat: bigint | null; unreadMaximum: boolean } = { zat: null, unreadMaximum: false };

  /** This press reached the wallet. */
  let asked = false;
  /** The price moved too far: the amount on the screen is asked for again when the press is over. */
  let renewAfter = false;

  /** Whether this deposit address may be paid (M1): this request never asked for it, or the wallet declined, and no other request of this browser names it. */
  function isFree(depositAddress: string): boolean {
    const read = box.read();
    return !c.used.has(depositAddress) && !(read.at === 'ok' && isUsed(read.record, depositAddress)) && !otherRequestNames(depositAddress);
  }
  /** The raw text is searched, so that a record nobody can read counts too. A store that does not answer counts as a yes. */
  function otherRequestNames(depositAddress: string): boolean {
    const records = `${keyPrefix(ports.simulated)}pay.`;
    try {
      return ports.store.keys().some((k) => k.startsWith(records) && k !== c.lock && (ports.store.get(k) ?? '').includes(depositAddress));
    } catch {
      return true;
    }
  }

  /** Why this quote cannot be sent now; null when it can. */
  function quoteProblem(q: RealQuote): Note | null {
    if (refundInUse(live.get().refund) !== q.req.refundTo || realQuoteProblem(q, { invoiceAddress: facts.invoiceAddress, terms: facts.terms })) return note('QUOTE_UNUSABLE');
    // An offer from the future: the clock was set back since, so its deadline cannot be trusted.
    if (q.askedAt > now()) return note('QUOTE_UNUSABLE');
    if (sendTimeLeft(q.req.deadline, q.quoteDeadline, now()) < LIMITS.minSendMarginMs) return note('QUOTE_TIME');
    if (clockIsOff(q)) return note('CLOCK');
    return isFree(q.depositAddress) ? null : note('DEPOSIT_USED');
  }

  /** Step 1. The quote of an earlier press when it still holds, else a new one. Null: the press has ended. */
  async function takeQuote(shownZat: bigint): Promise<RealQuote | null> {
    const kept = c.real;
    const inBounds = kept !== null && kept.zat * 100n <= shownZat * QUOTE_MAX_PERCENT_OF_INDICATIVE && isRecent(kept.askedAt, now(), LIMITS.realQuoteMaxAgeMs);
    if (kept && inBounds && !quoteProblem(kept)) return kept;
    c.real = null;
    const refundTo = refundInUse(live.get().refund);
    if (!refundTo) return end(note('QUOTE_NONE'));
    let q: RealQuote;
    try {
      q = await realQuote({ ports, deployment: c.deployment, terms: facts.terms, refundTo }, shownZat);
    } catch (e) {
      if (e instanceof QuoteUnsigned) return end(note('QUOTE_SIGNATURE', e.signature === 'unsupported'));
      if (!priceMoved(e)) return end(note('QUOTE_REFUSED', notSent(refusalOf(e).text)));
      renewAfter = true;
      return end(note('PRICE_MOVED'));
    }
    const problem = quoteProblem(q);
    if (problem) return end(problem);
    c.real = q;
    return q;
  }
  function end(notice: Note): null {
    idle(notice);
    return null;
  }

  async function press(o: PayOptions, goesOn: () => boolean): Promise<void> {
    const from = live.get();
    if (from.pay.at === 'idle') accepted = { zat: null, unreadMaximum: false };
    if (o.acceptZat !== undefined) accepted.zat = o.acceptZat;
    if (o.acceptUnreadMaximum) accepted.unreadMaximum = true;
    const { quote, wallet } = from;
    if (quote.at !== 'shown' || wallet.at !== 'connected') return;
    prepare.holdQuote();

    show({ at: 'preparing', doing: 'quote' });
    // M13, M15 and P6. Next to the rest, so that the payer does not wait twice.
    const looked = Promise.all([bridge.forPress(), prepare.freshHistory()]);
    const priced = marketZat(ports, facts.terms.amount);
    const q = await takeQuote(quote.zat);
    if (!q) return;
    if (!goesOn()) return idle(null);
    // 2. M5 and M15: the amount on the screen plus LIMITS.priceMovePercent and about what ZEC costs elsewhere, or what the payer accepted.
    if (accepted.zat === null || q.zat > accepted.zat) {
      const market = await priced;
      if (!goesOn()) return idle(null);
      const percent = percentAbove(q.zat, market);
      // An amount that was accepted is the most that this press may cost, however little more it is now.
      if (accepted.zat !== null || percent !== null || q.zat > mostFor(quote.zat)) {
        const there = BigInt(Math.round(market ?? 0));
        const above = percent === null ? null : { zec: formatZatoshi(there), percent, text: aboveMarket(inZec(q.zat), inZec(there), percent) };
        return ask({ at: 'ask-price', shownZec: formatZatoshi(accepted.zat ?? quote.zat), nowZec: formatZatoshi(q.zat), nowZat: q.zat, market: above });
      }
    }
    show({ at: 'preparing', doing: 'maximum' });
    const most = await orElse(async () => readMaximum(await ports.wallet.maximum(q.depositAddress), q.zat), 'unread');
    if (!goesOn()) return idle(null);
    if (most === 'too-little') return idle(note('NOT_ENOUGH'));
    if (most === 'unread' && !accepted.unreadMaximum) return ask({ at: 'ask-maximum' });
    await looked;
    if (!goesOn()) return idle(null);
    const still = bridgeBlocker(live.get());
    if (still) return idle({ code: still.code, text: notSent(still.text) });

    show({ at: 'preparing', doing: 'last-check' });
    const lock = await ports.tabs.run(c.lock, async () => {
      c.holdsLock = true;
      try {
        if (await lastCheck(q, wallet.transparent, goesOn)) await askWallet(q);
      } finally {
        c.holdsLock = false;
      }
    });
    if (!lock.held) follow.otherTab();
  }

  /** Step 4, holding the tab lock. True: everything still holds, and nothing was awaited since. */
  async function lastCheck(q: RealQuote, transparent: string, goesOn: () => boolean): Promise<boolean> {
    const stop = (notice: Note | null): false => {
      idle(notice);
      return false;
    };
    if (!goesOn()) return stop(null);
    // a. Another tab may have paid since this page looked.
    const read = box.read();
    if (read.at === 'unreadable') {
      live.set({ storage: note('STORAGE_UNREADABLE') });
      return stop({ code: 'STORAGE', text: note('STORAGE_UNREADABLE').text });
    }
    const record = read.at === 'ok' ? read.record : null;
    if (current(record)) {
      follow.showRecord();
      return false;
    }
    // b. M7
    for (const a of gaveUp(record)) {
      const seen = await follow.whereItIs(a.depositAddress);
      if (seen.at === 'hash' || seen.at === 'something') {
        follow.revive(a);
        return false;
      }
      if (seen.at === 'unread') return stop(goesOn() ? note('ROUTE_UNREAD') : null);
    }
    if (!goesOn()) return stop(null);
    // c. M6. One node can lag behind: a second operator is asked as well, and "paid" by either of them stops the press.
    const { secondNode: node } = ports;
    const [{ state: invoice }, isPaidThere] = await Promise.all([
      readInvoice(ports, c.deployment, facts.terms),
      node ? within(ports.clock, LIMITS.sideAnswerMs, () => isCoveredAt(node, c.deployment, facts), false) : false,
    ]);
    if (!goesOn()) return stop(null);
    if (!invoice) return stop({ code: 'CHAIN_UNREAD', text: notSent(note('CHAIN_UNREAD').text) });
    prepare.takeInvoice(invoice);
    if (invoice.covered) return stop(note('ALREADY_PAID'));
    if (isPaidThere) return stop(note('NODES_DIFFER'));
    // d. M8. The wallet is asked last, so that its answer is the freshest one.
    const account = await readAccount(() => ports.wallet.account());
    if (account.at === 'wrong-network') {
      prepare.takeAccount(account);
      return stop({ code: 'WALLET_NETWORK', text: notSent(note('WALLET_NETWORK').text) });
    }
    if (account.at !== 'ok') {
      live.set({ wallet: { at: 'found', notice: note('WALLET_LOCKED') } });
      return stop(note('WALLET_LOCKED'));
    }
    if (account.transparent !== transparent) {
      prepare.takeAccount(account);
      return stop(note('ACCOUNT_CHANGED'));
    }
    // e. The payer may have changed something, or left, time has passed, and a lookup may have found an earlier payment.
    if (!goesOn() || c.lateIds > 0) return stop(null);
    if (follow.revive()) return false;
    prepare.look();
    // M16: another tab may have stored it since this page looked. It needs the lock for that, which is here now.
    const why = other.whyNotNoir() ?? openPoints(live.get())[0] ?? quoteProblem(q);
    return why ? stop(why) : true;
  }

  /** Steps 4f and 5, still holding the tab lock. Between the write and the wallet nothing is awaited. */
  async function askWallet(q: RealQuote): Promise<void> {
    const askedAt = now();
    const a: Attempt = {
      depositAddress: q.depositAddress,
      zat: q.zat.toString(),
      askedAt,
      openUntil: askedAt + minedFor(ports.wallet),
      ended: null,
      ids: [],
      txid: null,
    };
    const stored = box.update(addAttempt(c.fresh, a));
    if (stored === 'left') return idle(note('DEPOSIT_USED'));
    if (stored === 'failed') {
      // The store may hold the attempt all the same, and would say later that the wallet was asked.
      follow.takeBack(a);
      live.set({ storage: note('STORAGE_WRITE') });
      return idle(note('STORAGE_WRITE'));
    }
    asked = true;
    c.used.add(a.depositAddress);
    setWalletAsked(c, a);
    const amount = formatZatoshi(q.zat);
    show({ at: 'wallet', askedAt: a.askedAt, zec: amount, depositAddress: a.depositAddress, overdue: false });
    const sending = askToSend(() => ports.wallet.send({ to: a.depositAddress, amount }));
    // This timer belongs to the wallet request and not to the session: `stop()` leaves both.
    let cancel: Stop = () => {};
    const overdue = new Promise<null>((r) => {
      cancel = ports.clock.after(LIMITS.walletOverdueMs, () => r(null));
    });
    const answer = await Promise.race([sending, overdue]);
    cancel();
    if (answer) return follow.takeAnswer(a, answer);
    follow.unclear(a, UNCLEAR.overdue());
    void follow.takeLate(a, sending);
  }

  return async (o = {}) => {
    // M16. The blockers say why.
    if (c.pressing || !c.started || live.get().other.at !== 'closed') return;
    c.pressing = true;
    asked = false;
    const here = sameRun(c);
    let over = false;
    // Another view means that an earlier payment turned out to have been sent.
    const goesOn = (): boolean => here() && !over && live.get().pay.at === 'preparing';
    try {
      c.lastAct = now();
      prepare.look();
      const { blockers, pay } = live.get();
      // A stand-still that was found a while ago refuses nothing by itself: the press looks again (M13).
      const why = blockers.find((b) => b.code !== 'BRIDGE_STILL' || bridge.isRecent());
      if (!why) await press(o, goesOn);
      // Under way or over: the view says so itself.
      else if (pay.at === 'idle' || pay.at === 'ask-price' || pay.at === 'ask-maximum') idle(why);
    } catch {
      // The tab lock or this app failed. Once the wallet was asked, only its answer ends the attempt.
      if (asked) follow.showRecord();
      else idle(note('UNEXPECTED'));
    } finally {
      over = true;
      c.pressing = false;
    }
    if (renewAfter) {
      renewAfter = false;
      void prepare.refreshQuote();
    }
    prepare.advance();
    // Changes of the record that came in during this press were left aside: they are shown now.
    await follow.sync();
  };
}
