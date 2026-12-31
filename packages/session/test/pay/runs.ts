// One random run: 26 steps of everything that can happen to a payment, and what must be true at its end. A run is named
// by its kind and its seed; `tell` hears the story of it while it happens.
import type { PayRecord } from '../../src/pay/record.js';
import type { PaySnapshot } from '../../src/types.js';
import { MINE, MINUTE, OTHER, addressOf, arena, flush, onChain, random, strangers, txidOf, type Arena, type Ask, type Random, type Tab } from './arena.js';

/** What has happened before the random steps begin. */
const OPENINGS = {
  /** The wallet was silent for too long, and the payer gave the first payment up. Its answer can still come. */
  async silent(w: Arena, t: Tab, r: Random) {
    press(w, t, r);
    await flush();
    await w.clock.skip(6 * MINUTE + 1000);
    giveUp(w, t, r, true);
  },
  /** The wallet named a transaction, and nobody knew it by the time it could no longer be mined. */
  async expired(w: Arena, t: Tab, r: Random) {
    press(w, t, r);
    await flush();
    w.asks[0]?.answer('txid');
    await flush();
    for (const ms of [31 * MINUTE, 16_000, 16_000]) await w.clock.skip(ms);
  },
  /** The payer gave the first payment up, and it went out all the same. The wallet leaves the outcome of the second one open. */
  async 'second-open'(w: Arena, t: Tab, r: Random) {
    press(w, t, r);
    await flush();
    const first = w.asks[0];
    first?.answer('open');
    await flush();
    await w.clock.skip(91 * MINUTE);
    giveUp(w, t, r, false);
    await flush();
    press(w, t, r);
    await flush();
    if (first) first.txid ??= txidOf(first.n);
    w.asks[1]?.answer('open');
  },
  /** The wallet is silent. The payer sends by hand and types the id, and the wallet declines while Zcash is being asked. */
  async 'by-hand'(w: Arena, t: Tab, r: Random) {
    press(w, t, r);
    await flush();
    await w.clock.skip(6 * MINUTE + 1000);
    const first = w.asks[0];
    if (!first) return;
    first.txid = txidOf(first.n);
    byHand.add(first);
    const { hold } = w;
    Object.assign(w, { hold: 1, onZcash: r.pick(['known', 'unknown', 'unreadable']) });
    typeThis(w, t, first, first.txid);
    await flush();
    first.answer('decline');
    await flush();
    w.hold = hold;
  },
} satisfies Record<string, (w: Arena, t: Tab, r: Random) => Promise<void>>;
type Opening = keyof typeof OPENINGS;

/** The kinds with an opening of their own go on like a plain run. The others have any of them, or none: a payment that is there leaves no room for another wallet. */
export type Kind = 'plain' | 'store-fails' | 'clock-jumps' | 'data-cleared' | 'other-wallet' | Opening;
const STEPS = 26;
/** Minutes by which the clock of the computer is off after a jump. */
const JUMPS = [0, 2, -2, 40, -40, 100, -100];

/** The payer says whether they want to pay although the bridge stands still. It counts only for a stand-still on the screen. */
function accept(t: Tab, yes: boolean): void {
  if (t.session.getSnapshot().bridge.at === 'still') t.stillOk = yes;
  t.session.acceptStill(yes);
}

function press(w: Arena, t: Tab, r: Random): void {
  pressOnce(w, t, r);
  if (r.chance(0.2)) pressOnce(w, t, r);
}
function pressOnce(w: Arena, t: Tab, r: Random): void {
  const s: PaySnapshot = t.session.getSnapshot();
  const o: { acceptZat?: bigint; acceptUnreadMaximum?: boolean } = {};
  const before = { shown: t.shown, most: t.most, pressAt: t.pressAt, pressTime: t.pressTime, pressReal: t.pressReal };
  if (r.chance(0.6)) accept(t, r.chance(0.9));
  Object.assign(t, { pressAt: ++t.events, pressTime: w.clock.now(), pressReal: w.clock.real() });
  if (s.pay.at === 'idle' && s.quote.at === 'shown') {
    t.shown = s.quote.zat;
    t.most = (s.quote.zat * 102n) / 100n;
  }
  if (s.pay.at === 'ask-price' && r.chance(0.7)) {
    o.acceptZat = s.pay.nowZat;
    if (s.pay.nowZat > t.most) t.most = s.pay.nowZat;
  }
  if (s.pay.at === 'ask-maximum' && r.chance(0.8)) o.acceptUnreadMaximum = true;
  void t.session.pay(o);
  // A press that did not begin changes nothing of the one that goes on.
  if (t.session.getSnapshot().pay.at !== 'preparing' || s.pay.at === 'preparing') Object.assign(t, before);
}

function giveUp(w: Arena, t: Tab, r: Random, myself = r.chance(0.6)): void {
  const p = t.session.getSnapshot().pay;
  if (p.at !== 'unclear') return;
  const these = w.asks.filter((a) => a.to === p.depositAddress);
  for (const a of these) a.leaving++;
  const at = ++t.events;
  t.giveUpAt = at;
  t.givingUp.push(at);
  void t.session.giveUp({ walletSynced: true, noActivity: true, balanceUnchanged: true, declinedMyself: myself }).then(() => {
    t.givingUp = t.givingUp.filter((x) => x !== at);
    for (const a of these) a.leaving--;
  });
}

/**
 * The payer types an id: mostly the right one, or one that nobody knows, one of a payment that was given up before, or one
 * that pays somebody else. It can be of a transaction that the payer has sent by hand while the wallet has the question.
 */
function typeId(w: Arena, t: Tab, r: Random, likesEarlier = 0.3): void {
  const p = t.session.getSnapshot().pay;
  const mine = p.at === 'unclear' ? w.asks.findLast((a) => a.to === p.depositAddress && wasSent(a)) : undefined;
  if (mine && mine.told === null && !mine.txid && r.chance(0.5)) {
    mine.txid = txidOf(mine.n);
    byHand.add(mine);
  }
  const right = mine && r.pick([mine.txid, onChain(mine)]);
  const before = mine ? w.asks.filter((a) => a.to !== mine.to && a.over === 'gave-up' && a.txid) : [];
  const earlier = before.length > 0 && r.chance(likesEarlier) ? r.pick(before) : null;
  const id = earlier ? ((onChain(earlier) ?? earlier.txid) as string) : right && r.chance(0.7) ? right : r.chance(0.3) ? r.pick(strangers) : txidOf(900_000 + r.int(1000));
  typeThis(w, t, mine, id, earlier);
}
function typeThis(w: Arena, t: Tab, mine: Ask | undefined, id: string, earlier: Ask | null = null): void {
  void t.session.useTxid(id).then((refused) => {
    if (earlier && refused?.code === 'TXID_EARLIER' && earlier.over !== 'forgotten') {
      earlier.typed.push(id);
      done.typedEarlier++;
    }
    if (refused !== null || !mine || mine.over === 'forgotten') return;
    mine.typed.push(id);
    // One that pays somebody else, or another payment, ends nothing and starts nothing.
    if (earlier || strangers.includes(id)) return;
    mine.openUntil = Math.max(mine.openUntil, w.clock.now() + 30 * MINUTE);
    mine.waited = false;
  });
}
/** What the payer sent by hand to the address on the screen, whatever the wallet says. */
const byHand = new Set<Ask>();
const wasSent = (a: Ask): boolean => a.told !== 'declined' || byHand.has(a);

function forget(w: Arena, t: Tab): void {
  const p = t.session.getSnapshot().pay;
  if (p.at !== 'sent') return;
  const these = w.asks.filter((a) => a.to === p.depositAddress && wasSent(a));
  for (const a of these) a.forgetting++;
  void t.session.forget().then((yes) => {
    for (const a of these) {
      a.forgetting--;
      if (!yes) continue;
      a.over = 'forgotten';
      if (!a.txid) w.breaks('forget only what came to its end', `ask ${a.n} was never sent`);
    }
  });
}

/** One thing that happens. The name is only for the story of a broken run. */
async function step(w: Arena, r: Random, kind: Kind): Promise<string> {
  const living = w.tabs.filter((t) => t.alive);
  const t = r.pick(living);
  const waiting = w.asks.filter((a) => a.told === null);
  const n = r.int(100);
  if (n < 24) return press(w, t, r), `press ${t.id}`;
  if (n < 30) return living.forEach((x) => press(w, x, r)), 'press in every tab';
  if (n < 48) {
    if (waiting.length === 0) return press(w, t, r), `press ${t.id}`;
    const a = r.pick(waiting);
    const how = r.pick(['txid', 'txid', 'decline', 'decline', 'open'] as const);
    a.answer(how);
    return `ask ${a.n}: ${how}`;
  }
  if (n < 58) return await w.letGo(r.chance(0.5)), 'let go';
  if (n < 63) return giveUp(w, t, r), `give up ${t.id}`;
  if (n < 66) return typeId(w, t, r), `type an id ${t.id}`;
  if (n < 69) return forget(w, t), `forget ${t.id}`;
  if (n < 72) return void t.session.checkNow(), void t.session.signReceipt(''), 'check now, sign';
  if (n < 74) return t.session.retry(), 'retry';
  if (n < 76) return void t.session.refreshQuote(), void t.session.shield(), 'refresh, shield';
  if (n < 79) {
    w.kill(t);
    if (living.length === 1 || r.chance(0.7)) w.openTab();
    return `reload ${t.id}`;
  }
  if (n < 82) return living.length < 3 ? (w.openTab(), 'another tab') : (w.restart(t), 'stop and start');
  if (n < 88) {
    w.quote = { dry: r.pick([5_000_000n, 5_000_000n, 4_700_000n, 5_200_000n]), real: r.pick([5_000_000n, 5_060_000n, 5_150_000n, 5_400_000n]), lie: r.pick([null, null, null, 'recipient', 'amount', 'memo', 'refund', 'high', 'old-address', 'short', 'fails', 'swapped']) };
    return `quotes ${w.quote.lie ?? ''}`;
  }
  if (n < 93) return (w.route = r.pick(['pending', 'pending', 'seen', 'unread', 'garbage', 'partly', 'refunded', 'success'])), `route ${w.route}`;
  if (n < 95) {
    if (r.chance(0.5)) w.chain.fails = !w.chain.fails;
    else w.chain.paid = r.pick([0n, w.facts.terms.amount / 2n, w.facts.terms.amount]);
    return 'chain';
  }
  if (n < 97) {
    w.account = r.pick([MINE, MINE, OTHER, null]);
    if (r.chance(0.6)) w.tellWallet();
    return 'account';
  }
  if (n < 98) return (w.maximum = r.pick(['enough', 'enough', 'little', 'unread'])), 'maximum';
  if (n < 99) return t.session.useRefundAddress(r.pick([null, OTHER, addressOf(777)]), r.chance(0.8)), 'refund address';
  if (kind === 'data-cleared') {
    w.clear();
    return 'data cleared';
  }
  return t.session.acceptTerms(r.chance(0.8)), 'terms';
}

/** The payer says that another wallet has paid, in any tab, and thinks again. */
function elsewhere(w: Arena, t: Tab, r: Random): string {
  const { session: s } = t;
  const n = r.int(10);
  if (n < 4) {
    s.openOther();
    if (r.chance(0.7)) void s.saidOther();
    return `another wallet ${t.id}`;
  }
  if (n < 5) return s.closeOther(r.chance(0.5)), `no other wallet ${t.id}`;
  if (n < 6) return void s.watchOther(), `watch ${t.id}`;
  t.takesBack++;
  void s.takeBackOther().then(() => t.takesBack--);
  return `take back ${t.id}`;
}

/** The bridge and the public history on Zcash change by themselves. */
function outside(w: Arena, r: Random): string {
  if (r.chance(0.12)) return (w.bridge = r.pick(['moving', 'moving', 'still', 'still', 'unread', 'never'])), `bridge ${w.bridge}`;
  if (r.chance(0.12)) return (w.onZcash = r.pick(['known', 'unknown', 'unknown', 'unreadable'])), `Zcash ${w.onZcash}`;
  if (r.chance(0.05)) return w.mine();
  if (r.chance(0.05)) return w.speedUp();
  if (r.chance(0.05)) return w.expire();
  return '';
}

async function extra(w: Arena, r: Random, kind: Kind, opening: Opening | null): Promise<string> {
  if (kind === 'store-fails' && r.chance(0.25)) {
    w.faulted = true;
    w.storeFault = r.pick([null, null, 'get-throws', 'get-garbage', 'set-throws', 'set-drops', 'set-garbles']);
    return `store ${w.storeFault ?? 'works'}`;
  }
  if (kind === 'clock-jumps' && r.chance(0.12)) {
    w.setClock(r.pick(JUMPS) * MINUTE);
    return `clock is off by ${w.clock.offset() / MINUTE} min`;
  }
  if (kind === 'data-cleared' && r.chance(0.06)) {
    w.clear();
    return 'data cleared';
  }
  if (kind === 'other-wallet') {
    if (r.chance(0.04)) {
      w.clear();
      return 'data cleared';
    }
    if (r.chance(0.08)) {
      w.faulted = true;
      return `store ${(w.storeFault = r.pick([null, 'get-throws', 'get-garbage', 'set-throws', 'set-drops', 'set-garbles'])) ?? 'works'}`;
    }
    if (r.chance(0.4)) {
      const said = elsewhere(w, r.pick(w.tabs.filter((x) => x.alive)), r);
      // Sometimes right behind a press, and sometimes before one.
      if (r.chance(0.4)) press(w, r.pick(w.tabs.filter((x) => x.alive)), r);
      return said;
    }
  }
  if (opening === 'silent' && r.chance(0.12)) {
    const late = w.asks.filter((a) => a.told === null && a.over === 'gave-up' && a.tab.alive);
    if (late.length > 0) {
      const a = r.pick(late);
      a.answer(r.pick(['txid', 'txid', 'decline', 'open'] as const));
      return `late answer to ask ${a.n}: ${a.told}`;
    }
  }
  if (opening === 'second-open' && r.chance(0.12)) {
    const t = r.pick(w.tabs.filter((x) => x.alive));
    typeId(w, t, r, 0.8);
    return `type an id ${t.id}`;
  }
  // The transaction of a Speed Up arrives, and the route knows it.
  if (opening === 'expired' && r.chance(0.12)) {
    const said = w.speedUp();
    w.route = r.pick(['seen', 'partly', 'partly', 'refunded', 'success']);
    return `${said || 'nothing is sent again'}, route ${w.route}`;
  }
  if (r.chance(0.45)) {
    const ms = r.pick([1000, 2500, 5000, 16_000, 16_000, 61_000, 2 * MINUTE + 1000, 6 * MINUTE + 1000, 6 * MINUTE + 1000, 11 * MINUTE, 31 * MINUTE]);
    await w.clock.skip(ms);
    return `${ms / 1000} s pass`;
  }
  return '';
}

/** Every id that was named must be in the record when everything had its time, whichever of them counts. */
function idsAreKept(w: Arena): void {
  if (w.cleared || w.faulted) return;
  for (const a of w.asks) {
    if (a.over === 'forgotten' || (a.told === 'declined' && a.typed.length === 0)) continue;
    for (const id of [...(a.told === 'id' ? [a.txid as string] : []), ...a.typed]) {
      if (!w.stored().includes(id)) w.breaks('an id that was named is not lost', `ask ${a.n} (${a.told}, ${a.over ?? 'not ended'}): ${id.slice(0, 8)}`);
    }
  }
}

/**
 * Now everybody tells the truth, and more time passes than a transaction has to be mined. Then a payment that went out is
 * on the screen with the transaction that Zcash has, and the payer can give up one that did not: nobody is locked out.
 * Except by a record that a failing store has spoiled: what it said is not known, so it locks for good (M11).
 */
async function truthAtLast(w: Arena, kind: Kind): Promise<void> {
  if (w.isSpoiled()) return;
  Object.assign(w, { onZcash: 'known', route: 'seen', bridge: 'moving' });
  Object.assign(w.chain, { fails: false, paid: 0n });
  // A clock that was set back makes every wait longer by as much.
  await w.clock.skip((31 + (kind === 'clock-jumps' ? Math.max(...JUMPS) - Math.min(...JUMPS) : 0)) * MINUTE);
  const pages = w.tabs.filter((t) => t.alive);
  for (const t of pages) void t.session.checkNow();
  // The regular reading asks Zcash in every second round, and in every fourth one while the outcome is unclear.
  for (let i = 0; i < 9; i++) {
    await flush();
    await w.letGo(true);
    await w.clock.skip(16_000);
  }
  const attempts = (JSON.parse(w.data.get(w.key) ?? 'null') as PayRecord | null)?.attempts ?? [];
  for (const t of pages) {
    const { pay: p, earlier } = t.session.getSnapshot();
    if (p.at !== 'sent' && p.at !== 'unclear') continue;
    const real = w.asks.filter((a) => a.to === p.depositAddress).flatMap((a) => onChain(a) ?? []);
    const says = p.at === 'sent' ? `sent ${p.txid.slice(0, 8)} (${p.source}, ${p.track.stage}, ${p.track.route.problem})` : `unclear, ${p.seen.at}, ${p.giveUp.possible ? 'can be given up' : (p.giveUp.why?.code ?? '')}`;
    if (real.length > 0 && !(p.at === 'sent' && real.includes(p.txid) && !p.track.route.problem)) w.breaks('in the end the screen names the transaction that went out', `tab ${t.id}: ${says}, but ${real.map((x) => x.slice(0, 8)).join()} went out`);
    const before = attempts.filter((a) => a.txid !== null && a.depositAddress !== p.depositAddress).map((a) => a.txid);
    if (before.some((id) => !earlier?.payments.some((x) => x.txid === id))) w.breaks('in the end the screen names every earlier payment that has an id', `tab ${t.id}: ${says}`);
    if (real.length === 0 && !(p.at === 'unclear' && p.giveUp.possible)) w.breaks('in the end the payer can give up what never went out', `tab ${t.id}: ${says}`);
  }
}

/** The payer looks at the pages again and again, and nothing new happens. A transaction that waits for a block is a write now and then, not each time. */
async function quietAtLast(w: Arena): Promise<void> {
  if (w.isSpoiled()) return;
  const before = w.writes;
  for (let i = 0; i < 10; i++) {
    for (const t of w.tabs) if (t.alive) for (const l of [...t.visibleListeners]) l();
    await flush();
    await w.letGo(true);
    await w.clock.skip(1000);
  }
  const writes = w.writes - before;
  if (writes > new Set(w.asks.map((a) => a.to)).size + 1) w.breaks('nothing is written again and again', `${writes} writes in 10 seconds`);
}

export const found: Array<{ kind: Kind; seed: number; rule: string; what: string; story: string }> = [];
export const done = { runs: 0, asks: 0, twice: 0, ids: 0, gaveUp: 0, forgotten: 0, tabs: 0, paidWhileStill: 0, gaveUpByBridge: 0, paidAfterExpired: 0, typed: 0, typedEarlier: 0, again: 0, mined: 0, expired: 0, declinedByHand: 0, showedEarlier: 0, said: 0, tookBack: 0 };

export async function run(kind: Kind, seed: number, tell: (line: string, w: Arena) => void = () => {}): Promise<void> {
  const r = random(seed);
  const w = arena(r, r.pick([0, 0, 0.15, 0.4]));
  const opening = kind in OPENINGS ? (kind as Opening) : kind === 'plain' || kind === 'other-wallet' || r.chance(0.4) ? null : r.pick(Object.keys(OPENINGS) as Opening[]);
  w.openTab();
  await flush();
  if (r.chance(0.4)) w.openTab();
  await w.letGo(true);
  await flush();
  const story: string[] = [`opening: ${opening}`];
  if (opening) await OPENINGS[opening](w, w.tabs[0] as Tab, r);
  await flush();
  for (let i = 0; i < STEPS; i++) {
    const before = w.broken.length;
    const change = outside(w, r);
    story.push(`${change ? `${change}, ` : ''}${await step(w, r, kind)}`);
    await flush();
    const more = await extra(w, r, kind, opening);
    if (more) story.push(more);
    await flush();
    for (const t of w.tabs) {
      if (t.alive && !w.faulted && t.session.getSnapshot().storage?.code === 'STORAGE_UNREADABLE') w.breaks('M11 the app can read what it wrote', `tab ${t.id}: ${w.stored().slice(0, 300)}`);
    }
    tell(story.slice(more ? -2 : -1).join(' | '), w);
    for (const b of w.broken.slice(before)) found.push({ kind, seed, ...b, story: story.slice(-14).join(' | ') });
  }
  // Everything that waits gets its answer, and the store works again.
  const before = w.broken.length;
  w.storeFault = null;
  const rest = async (): Promise<void> => {
    for (let i = 0; i < 4; i++) {
      await w.letGo(true);
      await w.clock.skip(2500);
      await flush();
    }
  };
  await rest();
  // A late answer waits for the tab lock, and another tab may have it for as long as its wallet is open.
  if (w.locks.has(w.key)) {
    await w.clock.skip(6 * MINUTE + 1000);
    await rest();
  }
  idsAreKept(w);
  await truthAtLast(w, kind);
  await quietAtLast(w);
  idsAreKept(w);
  tell('the end', w);
  for (const b of w.broken.slice(before)) found.push({ kind, seed, ...b, story: story.slice(-14).join(' | ') });
  done.runs++;
  done.asks += w.asks.length;
  done.twice += w.asks.length > 1 ? 1 : 0;
  done.ids += w.asks.filter((a) => a.told === 'id').length;
  done.gaveUp += w.asks.filter((a) => a.over === 'gave-up').length;
  done.forgotten += w.asks.filter((a) => a.over === 'forgotten').length;
  done.tabs += w.tabs.length;
  done.paidWhileStill += w.paidWhileStill;
  done.gaveUpByBridge += w.gaveUpByBridge;
  done.paidAfterExpired += w.paidAfterExpired;
  done.typed += w.asks.reduce((n, a) => n + a.typed.length, 0);
  done.again += w.asks.filter((a) => a.again).length;
  done.mined += w.asks.filter((a) => a.mined).length;
  done.expired += w.asks.filter((a) => a.expired && !a.again).length;
  done.declinedByHand += w.asks.filter((a) => a.told === 'declined' && byHand.has(a)).length;
  done.showedEarlier += w.showedEarlier;
  done.said += w.said;
  done.tookBack += w.tookBack;
  for (const t of w.tabs) w.kill(t);
}
