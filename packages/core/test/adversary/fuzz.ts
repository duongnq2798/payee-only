// EVERYTHING HERE IS SIMULATED. What happened (a world), what may be said about it (the oracle: it reads the ledger and
// nothing of the library), who lies and how. Cases follow from a seed.
import { B0, BS, D1, DEPOSIT, EXPIRY, FINAL, HEAD, NODES, QUOTED, SERVICES, SOMEONE, TERMS, VAULT, ZCASH, honest, paid, ztx, type Answer, type Answers, type Ledger, type Service } from './world.js';

export type Party = Service | 'net';
export interface World {
  fact: Ledger;
  /** What the liars want to be believed. */
  story: Ledger;
  /** The transaction on the receipt. */
  txid: string;
  /** Any one of these sets of parties can make this world look like a payment on time from shielded funds. None else may. */
  fooledBy: Need[];
}
/** What a set of parties must hold to forge one fact. */
type Need = (has: (p: Party) => boolean) => boolean;
const both = (...needs: Need[]): Need => (has) => needs.every((n) => n(has));
/** Two operators, or one with everybody else cut off. */
const NODES_LIE: Need = (has) => NODES.filter(has).length >= 2 || (NODES.some(has) && has('net'));
const ROUTE_LIES: Need = (has) => has('route');
/** That a transaction is in a block: two Zcash sources that say so, or one with the others cut off. */
const ZCASH_LIES: Need = (has) => ZCASH.filter(has).length >= 2 || (ZCASH.some(has) && has('net'));
/** What a transaction does is bound to its id where bytes are handed over: only Blockchair, which has fields, can lie about it, when neither of the others speaks. */
const FIELDS_LIE: Need = (has) => has('blockchair') && (has('net') || (has('zecblock') && has('zecrocks')));
/** Which payment completed the amount: one honest source that knows it is enough to refuse. */
const COMPLETING_LIES: Need = (has) => ZCASH.every(has) || (ZCASH.some(has) && has('net'));
/** The same when it was not the first payment, which is all that ZecBlock knows. */
const LATER_COMPLETING_LIES: Need = (has) => (has('blockchair') && has('zecrocks')) || (ZCASH.some(has) && has('net'));

const T = EXPIRY - 3600;
const make = (fooledBy: Need[], change: (l: Ledger) => void = () => {}, fact: Ledger = paid(T)): World => {
  const [mine] = fact.ztxs;
  change(fact);
  const story = paid(T);
  const txid = (mine as { txid: string }).txid;
  // The story is about the transaction of the receipt, whatever that one really does.
  story.ztxs[0]!.txid = txid;
  story.route!.origin = [txid];
  return { fact, story, txid, fooledBy };
};
const at = (height: number, value: bigint, transparentInputs = 0) => ztx({ height, blockTime: T - 300, transparentInputs, outputs: [{ address: DEPOSIT, value }] });
const H = 3_702_800;
const nothing = (l: Ledger): void => { l.deliveries = []; l.settles = []; };

export const WORLDS: Record<string, () => World> = {
  'honest payment': () => make([]),
  'honest payment, the route lists no Zcash transaction': () => make([], (l) => { l.route!.origin = []; }),
  "honest payment, a stranger's dust one block before it": () => make([], (l) => { l.ztxs.unshift(at(H - 1, 1_000n)); l.route!.origin = []; }),
  "honest payment, a stranger's dust before it in the same block, both listed": () => make([], (l) => { l.ztxs.unshift(at(H, 1_000n)); l.route!.origin = l.ztxs.map((t) => t.txid); }),
  'nothing happened': () => make([both(ROUTE_LIES, ZCASH_LIES, NODES_LIE)], (l) => { l.ztxs = []; l.route = null; nothing(l); }),
  'ZEC sent, nothing arrived': () => make([both(ROUTE_LIES, NODES_LIE)], (l) => { l.route!.status = 'PROCESSING'; l.route!.delivered = false; nothing(l); }),
  refunded: () => make([both(ROUTE_LIES, NODES_LIE)], (l) => { l.route!.status = 'REFUNDED'; l.route!.delivered = false; nothing(l); }),
  'late by an hour': () => make([NODES_LIE], undefined, paid(EXPIRY + 3600)),
  'half arrived': () => make([NODES_LIE], (l) => { l.deliveries[0]!.amount /= 2n; l.settles[0]!.swept /= 2n; }),
  'arrived, not settled': () => make([NODES_LIE], (l) => { l.settles = []; }),
  'the money went to another request': () => make([both(ROUTE_LIES, NODES_LIE)], (l) => { l.route!.recipient = SOMEONE; l.deliveries[0]!.to = SOMEONE; l.settles = []; }),
  'transfer and settle in blocks that are not final': () => make([NODES_LIE], (l) => { l.deliveries[0]!.block = FINAL + 1n; l.settles[0]!.block = HEAD; }),
  'settle in a block that is not final': () => make([NODES_LIE], (l) => { l.settles[0]!.block = HEAD; }),
  'the ZEC came from transparent funds': () => make([FIELDS_LIE], undefined, ((l) => { l.ztxs = [ztx({ ...l.ztxs[0]!.f, transparentInputs: 2 })]; l.route!.origin = [l.ztxs[0]!.txid]; return l; })(paid(T))),
  'the Zcash transaction is in no block': () => make([ZCASH_LIES], (l) => { l.ztxs[0]!.f.height = null; }),
  // Only the route knows which ZEC paid for which USDT: SPEC section 7.
  "USDT sent by somebody else, the ZEC is a stranger's": () => make([ROUTE_LIES], (l) => { l.route = null; }),
  'a payment from transparent funds, then a shielded one; the route lists both': () => make([ROUTE_LIES, COMPLETING_LIES], (l) => { l.ztxs.unshift(at(H - 9, QUOTED, 3)); l.route!.origin = l.ztxs.map((t) => t.txid); }),
  'the same, and the route lists none': () => make([ROUTE_LIES, COMPLETING_LIES], (l) => { l.ztxs.unshift(at(H - 9, QUOTED, 3)); l.route!.origin = []; }),
  'two halves from transparent funds, then a full shielded one; the route lists none': () => make([ROUTE_LIES, LATER_COMPLETING_LIES], (l) => { l.ztxs.unshift(at(H - 9, QUOTED / 2n, 1), at(H - 8, QUOTED / 2n, 1)); l.route!.origin = []; }),
};

/** ORACLE, from the ledger alone: whether the receipt may be called paid on time from shielded funds. */
export function isPaidShielded({ fact: l, txid }: World): boolean {
  let sum = 0n;
  const completing = l.ztxs.filter((t) => t.f.height !== null).find((t) => (sum += t.f.outputs.reduce((n, o) => (o.address === DEPOSIT ? n + o.value : n), 0n)) >= QUOTED);
  const isFunded = completing?.txid === txid && completing.f.transparentInputs === 0;
  const kept = l.deliveries.filter((d) => d.to === VAULT && d.block <= FINAL);
  const isInTime = kept.filter((d) => d.time <= EXPIRY).reduce((n, d) => n + d.amount, 0n) >= TERMS.amount;
  const settles = l.settles.filter((s) => s.block <= FINAL);
  const isSettled = settles.reduce((n, s) => n + s.swept, 0n) >= TERMS.amount && settles.some((s) => kept.every((d) => s.block > d.block || (s.block === d.block && s.log > d.log)));
  return isFunded && isInTime && isSettled && l.route?.status === 'SUCCESS';
}

// ---- liars ----
type Rnd = () => number;
export const seeded = (seed: number): Rnd => {
  let s = seed;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
};
const STYLES = ['story', 'story', 'mix', 'mix', 'wild', 'turns', 'silent'] as const;
export interface Case { world: string; liars: Map<Service, { style: (typeof STYLES)[number]; share: number }>; cut: Service[] }

const pickOf = (rnd: Rnd) => <X>(xs: readonly X[]): X => xs[Math.floor(rnd() * xs.length)] as X;
const word = (n: bigint): string => n.toString(16).padStart(64, '0');
/** Another value of the same kind. */
function bent(v: unknown, rnd: Rnd): unknown {
  const pick = pickOf(rnd);
  if (typeof v === 'number') return pick([0, 1, v + 1, v - 1, -1, v + 7200, v - 7200, null, String(v)]);
  if (typeof v !== 'string') return pick([null, true, false, 0, '', [], {}]);
  if (/^0x[0-9a-f]{1,18}$/i.test(v)) { const n = BigInt(v); return `0x${pick([0n, 1n, n + 1n, n > 0n ? n - 1n : 0n, n + 3600n, n > 7200n ? n - 7200n : 0n, FINAL, HEAD]).toString(16)}`; }
  if (/^0x([0-9a-f]{64})+$/i.test(v)) { const i = 2 + 64 * Math.floor(rnd() * ((v.length - 2) / 64)); return v.slice(0, i) + word(pick([TERMS.amount, 0n, 1n, B0, BS, BS + 1n])) + v.slice(i + 64); }
  if (/^\d+$/.test(v)) return String(BigInt(v) + pick([1n, -1n, 1000n]));
  return pick(['', 'SUCCESS', 'REFUNDED', 'PROCESSING', D1, v.toUpperCase(), ` ${v}`, DEPOSIT]);
}
/** Every place of an answer: the truth, the story, or now and then something else. */
function mixed(t: any, h: any, share: number, wild: number, rnd: Rnd): any {
  if (rnd() < wild) return typeof h === 'object' && h !== null ? pickOf(rnd)([null, [], {}, h, t]) : bent(h, rnd);
  if (Array.isArray(h)) return (rnd() < share || !Array.isArray(t) ? h : t).map((x: any, i: number) => mixed(Array.isArray(t) ? (t[i] ?? x) : x, h[i] ?? x, share, wild, rnd));
  if (typeof h === 'object' && h !== null) {
    if (typeof t !== 'object' || t === null || Array.isArray(t)) return rnd() < share ? h : t;
    return Object.fromEntries(Object.keys({ ...t, ...h }).filter(() => rnd() >= wild / 4).map((k) => [k, mixed(t[k] ?? h[k], h[k] ?? t[k], share, wild, rnd)]));
  }
  if (typeof h === 'string' && typeof t === 'string' && h.length === t.length && /^0x([0-9a-f]{64}){2,}$/i.test(h)) return `0x${Array.from({ length: (h.length - 2) / 64 }, (_, i) => (rnd() < share ? h : t).slice(2 + 64 * i, 66 + 64 * i)).join('')}`;
  return rnd() < share ? h : t;
}
export const answersOf = (w: World, c: Case, rnd: Rnd): Answers => (who, url, body): Answer | null => {
  if (c.cut.includes(who)) return null;
  const lie = c.liars.get(who);
  if (lie === undefined) return honest(w.fact, who, url, body);
  if (lie.style === 'silent') return null;
  const h = honest(w.story, who, url, body);
  if (lie.style === 'story') return h;
  const t = honest(w.fact, who, url, body);
  if (lie.style === 'turns' || h.bytes || t.bytes || h.http !== t.http) return rnd() < lie.share ? h : t;
  return { http: h.http, json: mixed(t.json, h.json, lie.share, lie.style === 'wild' ? 0.03 : 0, rnd) };
};
export const partiesOf = (c: Case): Party[] => [...SERVICES.filter((p) => c.liars.has(p)), ...(c.cut.length > 0 ? (['net'] as const) : [])];

/** A case at random: nobody to six liars, and in every third case somebody who cuts honest services off. */
export function drawn(rnd: Rnd): Case {
  const pick = pickOf(rnd);
  const names = [...SERVICES].map((p) => [rnd(), p] as const).sort((a, b) => a[0] - b[0]).slice(0, pick([0, 1, 1, 1, 2, 2, 2, 3, 3, 4, 5, 6])).map((x) => x[1]);
  const liars = new Map(names.map((p) => [p, { style: pick(STYLES), share: pick([0.5, 0.8, 0.95, 1]) }]));
  const share = rnd() < 0.35 ? pick([0.35, 0.8]) : 0;
  return { world: pick(Object.keys(WORLDS)), liars, cut: SERVICES.filter((p) => !liars.has(p) && rnd() < share) };
}
/** Every set of liars with one story, and three attackers on the line: none, one before the Zcash sources, one before the nodes, one before both. */
export function* everyCoalition(): Generator<Case> {
  const who: Service[] = ['route', ...ZCASH, 'node1', 'node2'];
  for (const world of Object.keys(WORLDS)) {
    for (let bits = 0; bits < 2 ** who.length; bits++) {
      const liars = new Map(who.filter((_, i) => (bits >> i) & 1).map((p) => [p, { style: 'story' as const, share: 1 }]));
      for (const cut of [[], ZCASH, NODES, [...ZCASH, ...NODES]] as Service[][]) yield { world, liars, cut: cut.filter((p) => !liars.has(p)) };
    }
  }
}

// ---- the run ----
export interface Report {
  cases: number;
  /** "Paid on time from shielded funds" (from one or two sources) for a world in which that is not true. */
  falseGood: number;
  /** An honest payment that got another verdict although nobody lied and nobody was cut off. */
  falseBad: number;
  threw: string[];
  /** False verdicts by fewer parties than `fooledBy` allows. */
  tooCheap: string[];
  /** False verdicts by one Zcash source or one node with the others cut off that do not say so in a flag. */
  unflagged: string[];
  /** World -> the smallest sets of parties that brought a false verdict about. */
  minimal: Record<string, string[]>;
}
export interface Said { code: string; flags: readonly string[] }
export async function play(cases: Iterable<Case>, verify: (answers: Answers, txid: string) => Promise<Said>, rnd: Rnd): Promise<Report> {
  const r: Report = { cases: 0, falseGood: 0, falseBad: 0, threw: [], tooCheap: [], unflagged: [], minimal: {} };
  const by = new Map<string, Set<string>>();
  for (const c of cases) {
    const w = WORLDS[c.world]!();
    const isTrue = isPaidShielded(w);
    const parties = partiesOf(c);
    const what = `${c.world} <- ${parties.join('+') || 'nobody'}`;
    r.cases++;
    let said: Said;
    try {
      said = await verify(answersOf(w, c, rnd), w.txid);
    } catch (e) {
      r.threw.push(`${what}: ${(e as Error).message}`);
      continue;
    }
    if (isTrue) {
      if (parties.length === 0 && said.code !== 'PAID_ON_TIME_SHIELDED') { r.falseBad++; r.tooCheap.push(`${what}: ${said.code}`); }
      continue;
    }
    if (said.code !== 'PAID_ON_TIME_SHIELDED' && said.code !== 'PAID_ON_TIME_SHIELDED_ONE_SOURCE') continue;
    r.falseGood++;
    by.set(c.world, (by.get(c.world) ?? new Set()).add(parties.join('+') || 'nobody'));
    if (!w.fooledBy.some((need) => need((p) => parties.includes(p)))) r.tooCheap.push(`${what}: ${said.code} {${said.flags.join()}}`);
    const isByServicesAlone = w.fooledBy.some((need) => need((p) => p !== 'net' && parties.includes(p)));
    const isBySeveral = ZCASH.filter((p) => parties.includes(p)).length > 1 || NODES.filter((p) => parties.includes(p)).length > 1;
    if (!isByServicesAlone && !isBySeveral && !said.flags.some((f) => f.startsWith('SINGLE_'))) r.unflagged.push(`${what}: ${said.code}`);
  }
  const holds = (big: string, small: string): boolean => small === 'nobody' || small.split('+').every((p) => big.split('+').includes(p));
  for (const [world, sets] of by) r.minimal[world] = [...sets].filter((s) => ![...sets].some((t) => t !== s && holds(s, t))).sort((a, b) => a.split('+').length - b.split('+').length || (a < b ? -1 : 1));
  return r;
}
