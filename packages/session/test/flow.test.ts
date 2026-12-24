// The whole product over the simulated ports: request, payment, settle, receipt (docs/SESSION.md section 12). The sessions
// are the ones the web app uses; nothing here reaches past their snapshots and actions, but to look at the simulated world.
import { implementationAddress } from '@zecpay/core';
import { getAddress } from 'viem';
import { describe, expect, it } from 'vitest';
import {
  LIMITS, SIMULATION_PREFIX, createBook, createPaySession, createReceiptSession, createRequest, createSettleSession, whatIf,
  type Deployment, type PaySession, type PaySnapshot, type PayView, type ReceiptSnapshot, type RequestFacts, type Store, type TabLocks,
} from '../src/index.js';
import { createSimulation, type SimulatedFault } from '../src/sim/index.js';
import { settled, testClock } from './clock.js';

const FACTORY = getAddress(`0x${'fa'.repeat(20)}`);
const DEPLOYMENT: Deployment = { factory: FACTORY, vaultImplementation: implementationAddress(FACTORY) };
const PAYEE = getAddress(`0x${'aa'.repeat(20)}`);
const MINUTE = 60_000;
const WORLD_KEY = 'payeeonly.simulated-world.v1';
/** As the web app serves the simulation (docs/WEB.md section 2). */
const ORIGIN = 'https://pay.example/demo';
const ALL_THREE = { walletSynced: true, noActivity: true, balanceUnchanged: true };

type Tab = ReturnType<ReturnType<typeof browser>['tab']>;

/** One browser: its tabs share the stored data, the locks and the simulated world, and nothing else. */
function browser() {
  const clock = testClock();
  const data = new Map<string, string>();
  const listeners = new Map<object, (key: string | null) => void>();
  const locks = new Map<string, object>();

  function tab() {
    const me = {};
    let closed = false;
    const write = (key: string, change: () => void): void => {
      // The page is gone, the wallet and the chains are not.
      if (closed && key !== WORLD_KEY) return;
      change();
      for (const [who, tell] of [...listeners]) if (who !== me) tell(key);
    };
    const store: Store = {
      get: (key) => data.get(key) ?? null,
      set: (key, value) => write(key, () => data.set(key, value)),
      remove: (key) => write(key, () => data.delete(key)),
      keys: () => [...data.keys()],
      onChange(listener) {
        listeners.set(me, listener);
        return () => void listeners.delete(me);
      },
    };
    const tabs: TabLocks = {
      available: true,
      async run(name, work) {
        if (locks.has(name)) return { held: false };
        locks.set(name, me);
        try {
          return { held: true, value: await work() };
        } finally {
          if (locks.get(name) === me) locks.delete(name);
        }
      },
      isHeld: async (name) => locks.has(name),
    };
    const page = { visible: () => true, onVisible: () => () => {}, origin: ORIGIN };
    const { ports, control } = createSimulation({ deployment: DEPLOYMENT, clock, store, page, tabs });
    const sessions: PaySession[] = [];
    const seen: PaySnapshot[] = [];
    return {
      ports,
      control,
      seen,
      open(link: string): PaySession {
        const session = createPaySession({ link, deployment: DEPLOYMENT, ports });
        session.subscribe(() => seen.push(session.getSnapshot()));
        sessions.push(session);
        session.start();
        return session;
      },
      /** What a reload or a closed tab does to a page: its work ends in the middle, and the browser frees its locks. */
      close(): void {
        closed = true;
        for (const s of sessions) s.stop();
        for (const [name, who] of [...locks]) if (who === me) locks.delete(name);
      },
    };
  }
  const world = () => JSON.parse(data.get(WORLD_KEY) ?? '{}') as { payments: Array<{ to: string; txid: string }> };
  const record = (facts: RequestFacts) => JSON.parse(data.get(`payeeonly.sim.v1.pay.${facts.invoiceId}`) ?? 'null') as { attempts: Array<{ ended: { why: string } | null }>; final: string | null } | null;
  return { clock, data, tab, payments: () => world().payments, record };
}

/** A view of the payment that is at this point; fails with the view it is at. */
function at<A extends PayView['at']>(session: PaySession, where: A): Extract<PayView, { at: A }> {
  const { pay } = session.getSnapshot();
  expect(pay.at).toBe(where);
  return pay as Extract<PayView, { at: A }>;
}
const notice = (session: PaySession): string | undefined => at(session, 'idle').notice?.code;
const codes = (session: PaySession): string[] => session.getSnapshot().blockers.map((b) => b.code);
const checked = (s: ReceiptSnapshot) => {
  if (s.check.at !== 'done') throw new Error(`the check is ${s.check.at}`);
  return s.check.result;
};

/** A payee with a list and a wallet for BNB Chain, in a tab of their own. */
function payeeIn(b: ReturnType<typeof browser>) {
  const page = b.tab();
  const book = createBook({ deployment: DEPLOYMENT, ports: page.ports });
  const settle = createSettleSession({ deployment: DEPLOYMENT, ports: page.ports });
  book.start();
  settle.start();
  return {
    ...page,
    book,
    settle,
    async request(reference = 'Invoice 7', amount = '25'): Promise<RequestFacts> {
      const expiry = Math.floor(b.clock.now() / 1000) + LIMITS.defaultExpirySeconds;
      const made = await createRequest({ payee: PAYEE, amount, expiry, reference }, { deployment: DEPLOYMENT, ports: page.ports, book });
      if (!('facts' in made)) throw new Error(JSON.stringify(made));
      expect(made.kept).toBe(true);
      return made.facts;
    },
    async status(facts: RequestFacts): Promise<string | undefined> {
      await book.refresh();
      return book.getSnapshot().entries.find((e) => e.invoiceId === facts.invoiceId)?.state?.status;
    },
  };
}

/** From the link to the moment before the press. */
async function ready(page: Tab, link: string): Promise<PaySession> {
  const session = page.open(link);
  await settled();
  if (!session.getSnapshot().terms.accepted) session.acceptTerms(true);
  await session.connect();
  await settled();
  expect(codes(session)).toEqual([]);
  return session;
}

/** From a payment that was sent to the verdict of its receipt. Every flow that ends well ends here. */
async function toTheReceipt(b: ReturnType<typeof browser>, payee: ReturnType<typeof payeeIn>, facts: RequestFacts, session: PaySession): Promise<string> {
  const { receiptLink, txid } = at(session, 'sent');
  await b.clock.advance(9 * MINUTE);
  expect(at(session, 'sent').track).toMatchObject({ stage: 'delivered', invoice: { status: 'arrived' } });
  expect(await payee.status(facts)).toBe('arrived');
  await payee.settle.settle([facts]);
  expect(payee.settle.getSnapshot().settle).toMatchObject({ at: 'done', results: [{ invoiceId: facts.invoiceId, swept: facts.terms.amount, totalPaid: facts.terms.amount }] });
  // Exactly the amount: nobody paid this request twice.
  expect(await payee.status(facts)).toBe('paid');
  await b.clock.advance(4 * LIMITS.pollMs);
  expect(at(session, 'sent')).toMatchObject({ txid, track: { stage: 'settled', polling: false, stopped: { code: 'TRACK_DONE' } } });
  expect(b.record(facts)?.final).toBe('settled');

  const receipt = createReceiptSession({ link: receiptLink, deployment: DEPLOYMENT, ports: b.tab().ports });
  receipt.start();
  await settled();
  const result = checked(receipt.getSnapshot());
  expect(result.verdict).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', label: 'Paid on time from shielded funds', flags: [] });
  expect(result.checks.map((c) => c.status)).toEqual(Array(6).fill('pass'));
  expect(receipt.getSnapshot().invoice).toMatchObject({ status: 'paid' });
  receipt.stop();
  return receiptLink;
}

describe('one request, from the form to the receipt', () => {
  it('is created, paid with one press, delivered, settled, and its receipt passes every check', async () => {
    const b = browser();
    const payee = payeeIn(b);
    const facts = await payee.request();
    expect(facts.terms.reference).toBe(`${SIMULATION_PREFIX}Invoice 7`);
    expect(facts.payLink).toMatch(/^https:\/\/pay\.example\/demo\/pay#v1\./);
    await settled();
    expect(await payee.status(facts)).toBe('open');

    const payer = b.tab();
    // The page gives the session the part of its address after "#".
    const session = payer.open(facts.payLink.slice(facts.payLink.indexOf('#')));
    await settled();
    expect(codes(session)).toEqual(['TERMS', 'WALLET_CONNECT', 'QUOTE_NONE']);
    expect(session.getSnapshot()).toMatchObject({ link: { at: 'ok', invoiceId: facts.invoiceId }, route: { state: 'answers', estimate: { zec: '0.03333334' } } });
    session.acceptTerms(true);
    await session.connect();
    await settled();
    expect(session.getSnapshot()).toMatchObject({ wallet: { at: 'connected', enough: 'yes' }, refund: { history: { outcome: 'NO_HISTORY_SEEN' } }, quote: { at: 'shown', zec: '0.03367' }, blockers: [] });

    await session.pay();
    const sent = at(session, 'sent');
    expect(sent).toMatchObject({ source: 'wallet', zec: '0.03367' });
    expect(b.payments()).toMatchObject([{ to: sent.depositAddress, txid: sent.txid }]);
    // The route finds the deposit by itself before Zcash has it in a block, so it is told of nothing.
    expect(payer.control.calls()).toMatchObject({ walletSend: 1, walletConnect: 1, routeQuoteReal: 1, routeSubmit: 0 });

    const stages = new Set<string>();
    session.subscribe(() => stages.add(at(session, 'sent').track.stage));
    const link = await toTheReceipt(b, payee, facts, session);
    expect([...stages]).toEqual(['seen', 'converting', 'delivered', 'settled']);
    expect(payee.book.csv()).toContain(`${SIMULATION_PREFIX}Invoice 7,25,USDT,${PAYEE}`);

    // P1 and T3, over everything the payer's screen was given and everything the browser keeps.
    const given = JSON.stringify([payer.seen, [...b.data]], (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v));
    expect(given).not.toMatch(/u1simulated|24\.9/);
    expect(payer.seen.every((s) => s.simulated)).toBe(true);
    expect([...b.data.keys()].filter((k) => !k.startsWith('payeeonly.sim.v1.'))).toEqual([WORLD_KEY]);
    expect(link).toContain(sent.txid);
  });

  it('T5 its link is refused where real money is used, and nobody is asked', async () => {
    const b = browser();
    const facts = await payeeIn(b).request();
    const { ports, control } = b.tab();
    const session = createPaySession({ link: facts.payLink, deployment: DEPLOYMENT, ports: { ...ports, simulated: false } });
    session.start();
    await settled();
    expect(codes(session)).toEqual(['SIMULATED_REQUEST']);
    expect(Object.values(control.calls()).every((n) => n === 0)).toBe(true);
  });
});

describe('a payment that does not go straight', () => {
  async function begin(...faults: SimulatedFault[]) {
    const b = browser();
    const payee = payeeIn(b);
    const facts = await payee.request();
    const page = b.tab();
    const session = await ready(page, facts.payLink);
    for (const f of faults) page.control.set(f);
    return { b, payee, facts, page, session };
  }

  it('declined, then paid with the same quote at the second try', async () => {
    const { b, payee, facts, page, session } = await begin('wallet-declined');
    await session.pay();
    expect(notice(session)).toBe('DECLINED');
    expect(b.payments()).toEqual([]);
    page.control.clear();
    await session.pay();
    at(session, 'sent');
    expect(page.control.calls()).toMatchObject({ walletSend: 2, routeQuoteReal: 1 });
    await toTheReceipt(b, payee, facts, session);
    expect(b.record(facts)?.attempts.map((a) => a.ended?.why ?? null)).toEqual(['declined', null]);
  });

  it('the answer of the wallet is lost: the route names the transaction, and nobody presses anything', async () => {
    const { b, payee, facts, page, session } = await begin('wallet-answer-lost');
    await session.pay();
    expect(at(session, 'unclear')).toMatchObject({ seen: { at: 'nothing-yet' }, giveUp: { possible: false } });
    expect(codes(session)).toEqual(['NOT_NOW']);
    await session.pay();
    await b.clock.advance(LIMITS.pollMs);
    expect(at(session, 'sent')).toMatchObject({ source: 'route', sentAt: null, txid: b.payments()[0]?.txid });
    expect(page.control.calls().walletSend).toBe(1);
    await toTheReceipt(b, payee, facts, session);
  });

  it('M13 the bridge stands still: the payer is warned, waits, and pays when it moves again', async () => {
    const { b, payee, facts, page, session } = await begin('bridge-still');
    // It stopped after the last look: the press looks again.
    await b.clock.advance(LIMITS.bridgeMaxAgeMs);
    expect(codes(session)).toEqual(['BRIDGE_STILL']);
    await session.pay();
    expect(notice(session)).toBe('BRIDGE_STILL');
    expect(b.payments()).toEqual([]);
    expect(session.getSnapshot().bridge).toMatchObject({ at: 'still', accepted: false, text: expect.stringMatching(/for at least 17 minutes/) });
    page.control.clear();
    await b.clock.advance(LIMITS.bridgeAgainMs);
    expect(session.getSnapshot().bridge.at).toBe('moving');
    await session.pay();
    await toTheReceipt(b, payee, facts, session);
  });

  it('M13 M7 paid past a bridge that stands still, and the answer of the wallet is lost: nothing is paid twice, and it goes on in the end', async () => {
    const { b, payee, facts, page, session } = await begin('bridge-still', 'wallet-answer-lost');
    await b.clock.advance(LIMITS.bridgeMaxAgeMs);
    session.acceptStill(true);
    await session.pay();
    expect(at(session, 'unclear').seen.at).toBe('nothing-yet');
    // Only Zcash knows of the deposit: the route hears of it from the bridge.
    await b.clock.advance(LIMITS.unclearWaitOtherMs);
    expect(at(session, 'unclear')).toMatchObject({ seen: { at: 'something', text: expect.stringMatching(/^Public Zcash data shows/) }, giveUp: { possible: false } });
    expect(session.getSnapshot().bridge).toMatchObject({ at: 'still', text: expect.stringMatching(/If this payment was sent, it is not known when, or whether, the bridge will record it/) });
    expect(await session.giveUp(ALL_THREE)).toMatchObject({ code: 'GIVE_UP_ROUTE_SEEN' });
    // A page that cannot ask Zcash has only the word of the route, and a bridge that stands still behind it.
    const other = b.tab();
    other.control.set('history-unreadable');
    const second = other.open(facts.payLink);
    await settled();
    expect(at(second, 'unclear').seen.at).toBe('unread');
    expect(await second.giveUp(ALL_THREE)).toMatchObject({ code: 'GIVE_UP_ROUTE_UNREAD' });
    other.close();
    page.control.clear();
    await b.clock.advance(MINUTE);
    expect(at(session, 'sent')).toMatchObject({ source: 'route', txid: b.payments()[0]?.txid });
    expect(b.payments()).toHaveLength(1);
    await toTheReceipt(b, payee, facts, session);
  });

  it('nothing went out: given up after the wait, then paid with a new deposit address', async () => {
    const { b, payee, facts, page, session } = await begin('wallet-error');
    await session.pay();
    const first = at(session, 'unclear').depositAddress;
    expect(await session.giveUp(ALL_THREE)).toMatchObject({ code: 'GIVE_UP_WAIT' });
    // Longer than LIMITS.trackLimitMs: the regular reading goes on until nothing can be mined any more.
    await b.clock.advance(LIMITS.unclearWaitOtherMs);
    page.control.clear();
    expect(at(session, 'unclear').giveUp).toMatchObject({ possible: true });
    expect(await session.giveUp(ALL_THREE)).toBeNull();
    expect(notice(session)).toBe('GAVE_UP');
    await settled();
    expect(codes(session)).toEqual([]);
    await session.pay();
    expect(at(session, 'sent').depositAddress).not.toBe(first);
    expect(b.payments()).toHaveLength(1);
    await toTheReceipt(b, payee, facts, session);
    expect(b.record(facts)?.attempts.map((a) => a.ended?.why ?? null)).toEqual(['gave-up', null]);
  });

  it('M2 a wallet that has not finished syncing: given up after the shorter wait, then paid', async () => {
    const { b, payee, facts, page, session } = await begin('wallet-not-synced');
    await session.pay();
    expect(at(session, 'unclear')).toMatchObject({ text: expect.stringContaining('did not go through'), giveUp: { possible: false } });
    page.control.clear();
    await b.clock.advance(LIMITS.notSentWaitMs);
    expect(at(session, 'unclear').giveUp).toMatchObject({ possible: true });
    expect(await session.giveUp(ALL_THREE)).toBeNull();
    await settled();
    await session.pay();
    expect(b.payments()).toHaveLength(1);
    await toTheReceipt(b, payee, facts, session);
  });

  it('M2 the transaction that the wallet named is in no block and expires: given up in the end, then paid', async () => {
    const { b, payee, facts, page, session } = await begin('wallet-expires');
    await session.pay();
    const first = at(session, 'sent');
    page.control.clear();
    await b.clock.advance(LIMITS.trackLimitMs);
    expect(at(session, 'sent')).toMatchObject({ txid: first.txid, track: { stage: 'sent', polling: true } });
    await b.clock.advance(LIMITS.unclearWaitOtherMs - LIMITS.trackLimitMs + MINUTE);
    expect(at(session, 'unclear')).toMatchObject({ text: expect.stringContaining(first.txid), depositAddress: first.depositAddress, giveUp: { possible: true } });
    expect(await session.giveUp(ALL_THREE)).toBeNull();
    await settled();
    await session.pay();
    expect(at(session, 'sent').depositAddress).not.toBe(first.depositAddress);
    expect(b.payments()).toHaveLength(1);
    await toTheReceipt(b, payee, facts, session);
  });

  it('M7 given up in error: the first payment is found before the wallet is asked again', async () => {
    const { b, payee, facts, page, session } = await begin();
    page.control.holdWallet();
    void session.pay();
    await b.clock.advance(LIMITS.walletOverdueMs);
    expect(await session.giveUp({ ...ALL_THREE, declinedMyself: true })).toBeNull();
    // The page is loaded again; then the forgotten wallet window is approved after all.
    page.close();
    page.control.releaseWallet();
    await b.clock.advance(LIMITS.pollMs);
    const again = b.tab();
    const next = await ready(again, facts.payLink);
    await next.pay();
    expect(at(next, 'sent')).toMatchObject({ source: 'route', txid: b.payments()[0]?.txid });
    expect(again.control.calls().walletSend).toBe(0);
    await toTheReceipt(b, payee, facts, next);
  });

  it('refunded, removed, and paid again', async () => {
    const { b, payee, facts, page, session } = await begin('route-refund');
    await session.pay();
    const first = at(session, 'sent');
    expect(await session.forget()).toBe(false);
    await b.clock.advance(9 * MINUTE);
    expect(at(session, 'sent').track.stage).toBe('refunded');
    expect(b.record(facts)?.final).toBe('refunded');
    page.control.clear();
    expect(await session.forget()).toBe(true);
    await settled();
    expect([b.record(facts), codes(session)]).toEqual([null, []]);
    await session.pay();
    expect(at(session, 'sent').depositAddress).not.toBe(first.depositAddress);
    await toTheReceipt(b, payee, facts, session);
    // The receipt of the refunded payment does not borrow the settlement of the second one.
    const receipt = createReceiptSession({ link: first.receiptLink, deployment: DEPLOYMENT, ports: b.tab().ports });
    await receipt.check();
    expect(checked(receipt.getSnapshot()).verdict.code).toBe('REFUNDED');
  });
});

describe('a page that is loaded again', () => {
  /** Brings a page to a state; `again` is what the next page is prepared with. */
  const states: Record<PayView['at'], { reach: (page: Tab, session: PaySession, other: Tab, link: string) => Promise<void>; then: PayView['at'] }> = {
    idle: { reach: async () => {}, then: 'idle' },
    preparing: { reach: async (_page, session) => void session.pay(), then: 'idle' },
    'ask-price': {
      async reach(page, session) {
        page.control.movePrice(5);
        await session.pay();
      },
      then: 'idle',
    },
    'ask-maximum': {
      async reach(page, session) {
        page.control.set('maximum-unreadable');
        await session.pay();
      },
      then: 'idle',
    },
    'other-tab': {
      async reach(_page, _session, other, link) {
        const there = await ready(other, link);
        other.control.holdWallet();
        void there.pay();
        await settled();
      },
      then: 'other-tab',
    },
    wallet: {
      async reach(page, session) {
        page.control.holdWallet();
        void session.pay();
        await settled();
      },
      then: 'unclear',
    },
    unclear: {
      async reach(page, session) {
        page.control.set('wallet-answer-lost');
        await session.pay();
      },
      then: 'unclear',
    },
    sent: { reach: async (_page, session) => session.pay(), then: 'sent' },
  };

  it.each(Object.keys(states) as Array<PayView['at']>)('in the state "%s": the request is paid once, and the payment is followed to its end', async (state) => {
    const { reach, then } = states[state];
    const b = browser();
    const payee = payeeIn(b);
    const facts = await payee.request();
    const [page, other, next] = [b.tab(), b.tab(), b.tab()];
    const before = await ready(page, facts.payLink);
    await reach(page, before, other, facts.payLink);
    const old = at(before, state);
    page.close();

    const session = next.open(facts.payLink);
    await settled();
    const now = at(session, then);
    // What was known about the payment is known again, and M12: a payment under way asks the wallet nothing.
    if ('depositAddress' in old && 'depositAddress' in now) expect([now.depositAddress, now.zec]).toEqual([old.depositAddress, old.zec]);
    if ('askedAt' in old && 'askedAt' in now) expect(now.askedAt).toBe(old.askedAt);
    if (old.at === 'sent' && now.at === 'sent') expect(now).toMatchObject({ txid: old.txid, sentAt: old.sentAt, source: old.source, receiptLink: old.receiptLink });
    if (then === 'idle') {
      // Terms and wallet are remembered, the quote is not (M3).
      expect(codes(session)).toEqual([]);
      await session.pay();
      expect([page, next].map((t) => t.control.calls().walletSend)).toEqual([0, 1]);
    } else expect(next.control.calls()).toMatchObject({ walletAccount: 0, walletBalance: 0, walletMaximum: 0, walletSend: 0 });

    // The window that was open is approved now.
    page.control.releaseWallet();
    other.control.releaseWallet();
    await settled();
    await b.clock.advance(LIMITS.pollMs);
    at(session, 'sent');
    expect(b.payments()).toHaveLength(1);
    await toTheReceipt(b, payee, facts, session);

    const last = b.tab();
    const after = last.open(facts.payLink);
    await b.clock.advance(MINUTE);
    expect(at(after, 'sent').track).toMatchObject({ stage: 'settled', polling: false });
    expect(last.control.calls()).toMatchObject({ routeStatus: 0, walletAccount: 0 });
  });
});

describe('two tabs with the same request', () => {
  it('both are pressed at the same moment: one wallet window, one payment, and both follow it to the end', async () => {
    const b = browser();
    const payee = payeeIn(b);
    const facts = await payee.request();
    const tabs = [b.tab(), b.tab()] as const;
    const sessions = [await ready(tabs[0], facts.payLink), await ready(tabs[1], facts.payLink)] as const;
    for (const t of tabs) t.control.holdWallet();
    for (const s of sessions) void s.pay();
    await settled();
    expect(sessions.map((s) => s.getSnapshot().pay.at).sort()).toEqual(['other-tab', 'wallet']);
    expect(tabs[0].control.openWindows() + tabs[1].control.openWindows()).toBe(1);
    for (const s of sessions) await Promise.race([s.pay(), settled()]);
    for (const t of tabs) t.control.releaseWallet();
    await settled();
    const [a, c] = sessions.map((s) => at(s, 'sent'));
    expect(a?.txid).toBe(c?.txid);
    expect(b.payments()).toHaveLength(1);
    await toTheReceipt(b, payee, facts, sessions[0]);
    expect(at(sessions[1], 'sent').track.stage).toBe('settled');
  });

  it('M12 the other tab gives up while the wallet window is open: this tab says so, and its late answer still counts', async () => {
    const b = browser();
    const payee = payeeIn(b);
    const facts = await payee.request();
    const [mine, theirs] = [b.tab(), b.tab()];
    const session = await ready(mine, facts.payLink);
    mine.control.holdWallet();
    void session.pay();
    await b.clock.advance(LIMITS.walletOverdueMs);
    const other = theirs.open(facts.payLink);
    await settled();
    expect(await other.giveUp({ ...ALL_THREE, declinedMyself: true })).toBeNull();
    await settled();
    expect([session.getSnapshot().pay.at, codes(session)]).toEqual(['idle', ['WALLET_BUSY']]);
    mine.control.releaseWallet();
    await settled();
    expect(at(session, 'sent').txid).toBe(at(other, 'sent').txid);
    await toTheReceipt(b, payee, facts, session);
  });
});

it('three requests settled with one transaction, one of them settled by somebody else just before', async () => {
  const b = browser();
  const payee = payeeIn(b);
  const requests = [await payee.request('Invoice 1', '10'), await payee.request('Invoice 2', '20'), await payee.request('Invoice 3', '30')];
  const page = b.tab();
  for (const facts of requests) await (await ready(page, facts.payLink)).pay();
  await b.clock.advance(9 * MINUTE);
  const states = async () => Promise.all(requests.map((r) => payee.status(r)));
  expect(await states()).toEqual(['arrived', 'arrived', 'arrived']);
  payee.control.set('settled-by-other');
  await payee.settle.settle(requests);
  const amounts = requests.map((r) => r.terms.amount);
  expect(payee.settle.getSnapshot().settle).toMatchObject({
    at: 'done',
    results: requests.map((r, i) => ({ invoiceId: r.invoiceId, swept: i === 0 ? null : amounts[i], totalPaid: amounts[i] })),
  });
  expect(payee.control.calls().evmSend).toBe(1);
  expect(await states()).toEqual(['paid', 'paid', 'paid']);
});

it('a forged receipt does not pass: another amount, payee, reference or expiry gives another invoice address', async () => {
  const b = browser();
  const payee = payeeIn(b);
  const facts = await payee.request();
  const session = await ready(b.tab(), facts.payLink);
  await session.pay();
  const { depositAddress, txid } = at(session, 'sent');
  await toTheReceipt(b, payee, facts, session);
  const { terms } = facts;
  for (const change of [{ amount: terms.amount * 10n }, { payee: getAddress(`0x${'bb'.repeat(20)}`) }, { reference: `${terms.reference}0` }, { expiry: terms.expiry + 1n }]) {
    const forged = whatIf({ terms, depositAddress, zcashTxid: txid }, change, { deployment: DEPLOYMENT, origin: ORIGIN });
    expect(forged.invoiceAddress).not.toBe(facts.invoiceAddress);
    const receipt = createReceiptSession({ link: forged.receiptLink, deployment: DEPLOYMENT, ports: b.tab().ports });
    await receipt.check();
    expect(receipt.getSnapshot()).toMatchObject({ link: { at: 'ok', terms: change, invoiceAddress: forged.invoiceAddress }, invoice: { status: 'open' } });
    const { verdict, checks } = checked(receipt.getSnapshot());
    expect(verdict.code).toBe('NOT_VERIFIABLE');
    expect(checks.find((c) => c.id === 'route')?.status).toBe('fail');
  }
});
