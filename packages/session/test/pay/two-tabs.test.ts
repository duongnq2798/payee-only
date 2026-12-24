// Two tabs, random acts and random delays of every service. Every snapshot is frozen, so a mutation throws.
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../../src/config.js';
import { TEXTS } from '../../src/texts.js';
import type { PaySnapshot } from '../../src/types.js';
import { settled } from '../clock.js';
import { DECLINE, MINE, MINUTE, OTHER, TXID, TXID_2, browser, deposit, later, world, type World } from './world.js';

function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}
function freeze(v: unknown): void {
  if (typeof v !== 'object' || v === null || Object.isFrozen(v)) return;
  Object.freeze(v);
  Object.values(v).forEach(freeze);
}

/** Which views were seen, so that a quiet run does not pass for a good one. */
const views = new Set<string>();
const ends = new Set<string>();
const bridges = new Set<string>();

async function play(seed: number): Promise<string[]> {
  const wrong: string[] = [];
  const r = random(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
  const shared = browser();
  const a = world({ browser: shared });
  const tabs: World[] = [a, world({ browser: shared, clock: a.clock })];
  const { clock } = a;
  const slow = <A extends unknown[], T>(f: (...x: A) => Promise<T>, most: number) => async (...x: A): Promise<T> => {
    const answer = f(...x);
    answer.catch(() => {});
    const ms = r() < 0.5 ? 0 : Math.floor(r() * most);
    if (ms > 0) await new Promise<void>((go) => void clock.after(ms, go));
    return answer;
  };
  const sends = new Map<string, number>();
  const declined = new Set<string>();
  let atWallet = 0;
  tabs.forEach((w, i) => {
    w.realQuotes = i * 50;
    w.account = MINE;
    const { wallet, route } = w.ports;
    let mine = 0;
    w.send = async ({ to }) => {
      if (sends.has(to) && !declined.has(to)) wrong.push(`the wallet was asked twice for ${to}`);
      sends.set(to, (sends.get(to) ?? 0) + 1);
      declined.delete(to);
      atWallet++;
      mine++;
      await new Promise<void>((go) => void clock.after(Math.floor(r() ** 2 * 9 * MINUTE), go));
      atWallet--;
      mine--;
      const how = r();
      if (how < 0.35) { declined.add(to); throw DECLINE(); }
      if (how < 0.6) throw new Error('synthetic: something else');
      return how < 0.95 ? (r() < 0.5 ? TXID : TXID_2) : 'no id';
    };
    const guard = <A extends unknown[], T>(what: string, f: (...x: A) => Promise<T>) => (...x: A): Promise<T> => {
      if (mine > 0 && w.snap().walletBusy) wrong.push(`${what} while the wallet of this page has a request`);
      return f(...x);
    };
    wallet.account = guard('account', slow(wallet.account, 3000));
    wallet.connect = guard('connect', slow(wallet.connect, 20_000));
    wallet.balance = guard('balance', slow(wallet.balance, 3000));
    wallet.maximum = guard('maximum', slow(wallet.maximum, 3000));
    route.quote = slow(route.quote, 20_000);
    route.status = slow(route.status, 20_000);
    (w.ports as { history: unknown }).history = slow(w.ports.history, 20_000);
    w.ports.bridge = slow(w.ports.bridge, 15_000);
    const bnb = w.ports.bnb as unknown as Record<string, (x: unknown) => Promise<unknown>>;
    bnb.readContract = slow(bnb.readContract as (x: unknown) => Promise<unknown>, 20_000);
    let last: PaySnapshot = w.snap();
    freeze(last);
    w.session.subscribe(() => {
      if (w.snap() === last) wrong.push('told without a change');
      last = w.snap();
      freeze(last);
      views.add(last.pay.at);
      bridges.add(last.bridge.at);
    });
    w.session.start();
    w.session.acceptTerms(true);
  });
  const all = (change: (w: World) => void): void => tabs.forEach(change);
  const acts: Array<(w: World) => unknown> = [
    (w) => w.session.pay(), (w) => w.session.pay(), (w) => w.session.pay(), (w) => w.session.pay({ acceptZat: 6_000_000n }),
    (w) => w.session.pay({ acceptUnreadMaximum: true }), (w) => w.session.connect(), (w) => w.session.retry(),
    (w) => { w.session.stop(); if (r() < 0.8) w.session.start(); }, (w) => w.session.start(), (w) => w.session.refreshQuote(), (w) => w.session.checkNow(),
    (w) => w.session.giveUp({ walletSynced: true, noActivity: true, balanceUnchanged: true, declinedMyself: true }),
    (w) => w.session.useTxid(TXID), (w) => w.session.forget(), (w) => w.session.acceptTerms(r() < 0.9),
    (w) => w.session.useRefundAddress(pick([null, OTHER, 'nonsense']), r() < 0.8),
    (w) => { w.account = pick([MINE, MINE, OTHER, null]); w.walletListeners.forEach((l) => l()); },
    (w) => { w.visible = !w.visible; if (w.visible) w.visibleListeners.forEach((l) => l()); },
    () => { const s = pick(['PENDING_DEPOSIT', 'PENDING_DEPOSIT', 'PROCESSING', 'REFUNDED', 'FAILED']); all((w) => { w.status = async () => ({ status: s, swapDetails: s === 'PENDING_DEPOSIT' ? {} : { originChainTxHashes: [{ hash: TXID }] } }); }); },
    () => { const real = pick([5_000_000n, 5_050_000n, 5_300_000n, 6_000_000n]); all((w) => { w.price.real = real; }); },
    (w) => { const look = pick([{ moving: true }, { moving: true }, { moving: false, quietMs: 20 * MINUTE }, 'nonsense']); w.bridge = async () => look; },
    (w) => w.session.acceptStill(r() < 0.9),
    (w) => { const outcome = pick(['NO_HISTORY_SEEN', 'NO_HISTORY_SEEN', 'HAS_HISTORY', 'COULD_NOT_CHECK']); w.history = async (a) => ({ outcome: a === MINE || a === OTHER ? 'NO_HISTORY_SEEN' : outcome }); },
    (w) => { w.maximum = pick([async () => ({ maxAmount: '1.4' }), async () => null]); },
  ];
  for (let i = 0; i < 40; i++) {
    const w = pick(tabs);
    void Promise.resolve(pick(acts)(w)).catch((e: unknown) => wrong.push(`an action threw: ${String(e)}`));
    await clock.advance(Math.floor(r() ** 3 * 4 * MINUTE));
  }
  // Everything comes to rest: both tabs run, every open answer arrives.
  all((w) => { w.visible = true; w.status = async () => ({ status: 'PENDING_DEPOSIT', swapDetails: {} }); w.bridge = async () => ({ moving: true }); w.session.start(); });
  await clock.advance(12 * MINUTE);
  if (atWallet !== 0) wrong.push('a wallet request is still open');
  const record = a.record();
  const going = record?.attempts.find((x) => x.ended === null) ?? null;
  ends.add(going === null ? 'none' : going.txid ? 'sent' : 'open');
  tabs.forEach((w, i) => {
    const { pay, walletBusy, wallet } = w.snap();
    const at = pay.at === 'sent' ? `sent ${pay.txid}` : pay.at;
    const fits = going === null ? ['idle', 'ask-price', 'ask-maximum'].includes(at) : going.txid ? at === `sent ${going.txid}` : at === 'unclear';
    if (!fits) wrong.push(`tab ${i} is at ${at}, the record says ${going ? (going.txid ?? 'open') : 'nothing'}`);
    if (walletBusy) wrong.push(`tab ${i} still waits for the wallet`);
    if (going === null && (wallet.at === 'looking' || wallet.at === 'connecting')) wrong.push(`tab ${i}: the wallet stays at ${wallet.at}`);
    if (going === null && (w.snap().chain.at === 'checking' || w.snap().quote.at === 'asking')) wrong.push(`tab ${i}: chain ${w.snap().chain.at}, quote ${w.snap().quote.at}`);
    if (w.snap().bridge.at === 'asking') wrong.push(`tab ${i}: the bridge is still being asked about`);
    if (w.snap().storage) wrong.push(`tab ${i}: storage ${w.snap().storage?.code}`);
    if (w.unlockedWrites > 0) wrong.push(`tab ${i} wrote without the lock`);
    w.session.stop();
  });
  // The delays of the services in this file are timers too: they run out first.
  await clock.advance(MINUTE);
  if (clock.timers() !== 0) wrong.push(`${clock.timers()} timers are left`);
  return [...new Set(wrong)].map((x) => `seed ${seed}: ${x}`);
}

describe('M7 M10 a transaction id that comes late, while another tab has the lock', () => {
  const NOTHING = { outcome: 'NO_HISTORY_SEEN', txCount: 0 };
  const lateKeys = (w: World): string[] => [...w.browser.data.keys()].filter((k) => k.includes('.late.'));

  /** Tab a gave up a payment that is still at its wallet. Tab b is in the last check of the next one, and Zcash is slow. */
  async function secondPress() {
    const shared = browser();
    const a = world({ browser: shared });
    const b = world({ browser: shared, clock: a.clock });
    /** A page load after them. It is made here, so that it is about the same request. */
    const next = world({ browser: shared, clock: a.clock });
    const [first, history] = [later<unknown>(), later<unknown>()];
    a.send = () => first.promise;
    await a.ready();
    const press = a.session.pay();
    await a.clock.advance(LIMITS.walletOverdueMs);
    await press;
    expect(await a.session.giveUp({ walletSynced: true, noActivity: true, balanceUnchanged: true, declinedMyself: true })).toBeNull();
    b.realQuotes = 1;
    await b.ready();
    b.history = (x) => (x === MINE ? Promise.resolve(NOTHING) : history.promise);
    b.send = async () => TXID_2;
    const second = b.session.pay();
    await a.clock.advance(5000);
    expect(b.pay('preparing').doing).toBe('last-check');
    return { a, b, next, first, history, second };
  }

  test('M7 nothing is sent while a tab of this browser knows the id, and the record has it in the end', async () => {
    const { a, b, first, history, second } = await secondPress();
    first.resolve(TXID);
    await settled();
    expect(lateKeys(a)).toEqual([`payeeonly.v1.late.${a.facts.invoiceId}.${deposit(1)}`]);
    history.resolve(NOTHING);
    await second;
    expect([a.count('wallet.send'), b.count('wallet.send')]).toEqual([1, 0]);
    await a.clock.advance(LIMITS.otherTabMs);
    for (const w of [a, b]) expect(w.pay('sent')).toMatchObject({ txid: TXID, depositAddress: deposit(1) });
    expect(a.record()?.attempts).toMatchObject([{ depositAddress: deposit(1), txid: TXID, ended: null }]);
    expect(lateKeys(a)).toEqual([]);
    expect(a.unlockedWrites + b.unlockedWrites).toBe(0);
  });

  test('M7 the tab that had the wallet is closed right after the answer: the next page load knows the payment', async () => {
    const { a, b, next, first, history, second } = await secondPress();
    first.resolve(TXID);
    await settled();
    a.session.stop();
    b.session.stop();
    history.resolve(NOTHING);
    await second;
    next.session.start();
    await settled();
    expect(next.pay('sent')).toMatchObject({ txid: TXID, depositAddress: deposit(1) });
  });

  test('M7 both tabs name the payment that went out while the wallet still has the next one', async () => {
    const { a, b, first, history, second } = await secondPress();
    b.send = () => later<unknown>().promise;
    history.resolve(NOTHING);
    await settled();
    expect(b.pay('wallet').depositAddress).toBe(deposit(2));
    await a.clock.advance(LIMITS.otherTabMs);
    a.pay('other-tab');
    first.resolve(TXID);
    await a.clock.advance(LIMITS.otherTabMs);
    b.pay('wallet');
    for (const w of [a, b]) expect(w.snap().earlier).toMatchObject({ text: expect.stringContaining('decline it'), payments: [{ txid: TXID, depositAddress: deposit(1) }] });
    expect(a.snap().blockers.map((x) => x.text)).toEqual([TEXTS.OTHER_TAB(true)]);
    b.session.stop();
    void second;
  });

  test('M11 a late id that cannot be read locks the payment, and is never overwritten', async () => {
    const w = world();
    const key = `payeeonly.v1.late.${w.facts.invoiceId}.${deposit(1)}`;
    for (const raw of ['', '{}', 'nonsense', JSON.stringify({ depositAddress: deposit(1), txid: TXID })]) {
      const x = world({ browser: { ...browser(), data: new Map([[key, raw]]) } });
      await x.ready();
      expect(x.codes()).toContain('STORAGE');
      await x.session.pay();
      expect(x.count('wallet.send')).toBe(0);
      expect(x.browser.data.get(key)).toBe(raw);
      x.session.stop();
    }
  });

  test('M10 a page that the browser had put to sleep reads the record again when the payer looks at it', async () => {
    const a = world();
    const b = world({ browser: a.browser, clock: a.clock });
    await a.ready();
    await b.ready();
    // No event of the store reaches the second page.
    a.browser.tabs.length = 0;
    await a.session.pay();
    await settled();
    b.pay('idle');
    for (const l of b.visibleListeners) l();
    await settled();
    expect(b.pay('sent').txid).toBe(TXID);
  });

  test('M12 an id of another request says nothing about this one', async () => {
    const w = world();
    const other = { depositAddress: deposit(9), zat: '5000000', askedAt: 1, openUntil: 2, ended: null, ids: [{ txid: TXID, source: 'wallet', sentAt: 1, zcash: null }], txid: TXID };
    const key = `payeeonly.v1.late.0x${'11'.repeat(32)}.${deposit(9)}`;
    w.browser.data.set(key, JSON.stringify(other));
    await w.ready();
    await w.session.pay();
    expect(w.pay('sent').depositAddress).toBe(deposit(1));
    expect(w.browser.data.has(key)).toBe(true);
  });
});

describe('random acts in two tabs', () => {
  for (const block of [0, 1]) {
    test(`agree with the record at the end, block ${block}`, async () => {
      const wrong: string[] = [];
      for (let seed = block * 40; seed < block * 40 + 40; seed++) wrong.push(...(await play(seed)));
      expect(wrong).toEqual([]);
    }, 100_000);
  }
  test('have reached every view, every state of the bridge and every end', () => {
    expect([...views].sort()).toEqual(['ask-maximum', 'ask-price', 'idle', 'other-tab', 'preparing', 'sent', 'unclear', 'wallet']);
    expect([...bridges].sort()).toEqual(['asking', 'moving', 'none', 'still', 'unread']);
    expect([...ends].sort()).toEqual(['none', 'open', 'sent']);
  });
});
