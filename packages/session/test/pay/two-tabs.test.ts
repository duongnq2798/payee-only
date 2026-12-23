// Two tabs, random acts and random delays of every service. Every snapshot is frozen, so a mutation throws.
import { describe, expect, test } from 'vitest';
import type { PaySnapshot } from '../../src/types.js';
import { DECLINE, MINE, MINUTE, OTHER, TXID, TXID_2, browser, world, type World } from './world.js';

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
    const bnb = w.ports.bnb as unknown as Record<string, (x: unknown) => Promise<unknown>>;
    bnb.readContract = slow(bnb.readContract as (x: unknown) => Promise<unknown>, 20_000);
    let last: PaySnapshot = w.snap();
    freeze(last);
    w.session.subscribe(() => {
      if (w.snap() === last) wrong.push('told without a change');
      last = w.snap();
      freeze(last);
      views.add(last.pay.at);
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
    (w) => { w.maximum = pick([async () => ({ maxAmount: '1.4' }), async () => null]); },
  ];
  for (let i = 0; i < 40; i++) {
    const w = pick(tabs);
    void Promise.resolve(pick(acts)(w)).catch((e: unknown) => wrong.push(`an action threw: ${String(e)}`));
    await clock.advance(Math.floor(r() ** 3 * 4 * MINUTE));
  }
  // Everything comes to rest: both tabs run, every open answer arrives.
  all((w) => { w.visible = true; w.status = async () => ({ status: 'PENDING_DEPOSIT', swapDetails: {} }); w.session.start(); });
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
    if (w.snap().storage) wrong.push(`tab ${i}: storage ${w.snap().storage?.code}`);
    if (w.unlockedWrites > 0) wrong.push(`tab ${i} wrote without the lock`);
    w.session.stop();
  });
  // The delays of the services in this file are timers too: they run out first.
  await clock.advance(MINUTE);
  if (clock.timers() !== 0) wrong.push(`${clock.timers()} timers are left`);
  return [...new Set(wrong)].map((x) => `seed ${seed}: ${x}`);
}

describe('random acts in two tabs', () => {
  for (const block of [0, 1]) {
    test(`agree with the record at the end, block ${block}`, async () => {
      const wrong: string[] = [];
      for (let seed = block * 40; seed < block * 40 + 40; seed++) wrong.push(...(await play(seed)));
      expect(wrong).toEqual([]);
      expect([...views].sort()).toEqual(['ask-maximum', 'ask-price', 'idle', 'other-tab', 'preparing', 'sent', 'unclear', 'wallet']);
      expect([...ends].sort()).toEqual(['none', 'open', 'sent']);
    }, 100_000);
  }
});
