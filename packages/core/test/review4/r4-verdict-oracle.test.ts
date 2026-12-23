// Review 4: the verdict table of SPEC section 7 against a second implementation written from the SPEC text.
// EVERYTHING HERE IS SIMULATED (fake Zcash sources, a SIMULATED route answer served to the library's RouteClient,
// a fake chain). No network.
//
// A "world" is a list of plain facts. `build` turns the facts into sources; `predict` is the reviewer's own reading of
// the verdict table and of the flag rules; `necessaryForPaid` and the other invariants are independent of the order in
// which the table is walked. Three thousand worlds are drawn from a seeded generator: the honest payment with one to
// three facts changed.
import { describe, expect, it } from 'vitest';
import type { VerifyResult } from '../../src/verify.js';
import type { ZcashSource, ZcashTxInfo } from '../../src/zcash/sources.js';
import {
  B_SETTLE, B_TRANSFER, CHANGE_T, DEPOSIT, EXPIRY, QUOTED, TERMS, TXID, T_TRANSFER, VAULT, honestWorld, routeBody, timeOfBlock, verifyWorld, line, type SimTx, type World,
} from './sim.js';

// ---- facts ----

type RouteState = 'PENDING_DEPOSIT' | 'KNOWN_DEPOSIT_TX' | 'INCOMPLETE_DEPOSIT' | 'PROCESSING' | 'SUCCESS' | 'REFUNDED' | 'FAILED';
interface ZFact { name: string; operator: string; kind: 'ok' | 'error' | 'none'; height: number | null; time: number | null; tInputs: number; paid: bigint; other: bigint }
type DestEntry = { tx: 'd1' | 'd2'; spelling: 'plain' | 'upper' | 'spaces' | 'no0x' } | { bad: string };
interface TxFact { status: 'success' | 'reverted' | 'unknown'; block: bigint; toVault: bigint }
interface Facts {
  notes: string[];
  route: {
    http: number; quotePresent: boolean; status: RouteState; deposit: boolean; swapType: boolean; originAsset: boolean; recipient: boolean; asset: boolean; amount: boolean;
    amountIn: boolean; originHas: boolean; dest: DestEntry[];
  };
  z: ZFact[];
  chainId: number;
  tx: Record<'d1' | 'd2', TxFact>;
  settles: Array<{ block: bigint; swept: bigint }>;
  recordReadable: boolean;
  serveHistory: boolean;
}

const HASH: Record<'d1' | 'd2', string> = { d1: `0x${'d7'.repeat(32)}`, d2: `0x${'e8'.repeat(32)}` };
const A = TERMS.amount;
const honestZ = (name: string, operator = name): ZFact => ({ name, operator, kind: 'ok', height: 3_702_800, time: T_TRANSFER - 600, tInputs: 0, paid: QUOTED, other: 12_345n });
const honest = (): Facts => ({
  notes: [],
  route: { http: 200, quotePresent: true, status: 'SUCCESS', deposit: true, swapType: true, originAsset: true, recipient: true, asset: true, amount: true, amountIn: true, originHas: true, dest: [{ tx: 'd1', spelling: 'plain' }] },
  z: [honestZ('sim-a'), honestZ('sim-b')],
  chainId: 56,
  tx: { d1: { status: 'success', block: B_TRANSFER, toVault: A }, d2: { status: 'success', block: B_TRANSFER + 2n, toVault: 0n } },
  settles: [{ block: B_SETTLE, swept: A }],
  recordReadable: true,
  serveHistory: true,
});

// ---- facts -> SIMULATED sources ----

const spell = (h: string, s: 'plain' | 'upper' | 'spaces' | 'no0x'): string => (s === 'plain' ? h : s === 'upper' ? `0X${h.slice(2).toUpperCase()}` : s === 'spaces' ? `  ${h}\n` : h.slice(2));
function build(f: Facts): { world: World; zcash: ZcashSource[] } {
  const w = honestWorld();
  const r = f.route;
  const body = routeBody({
    status: r.status,
    origin: r.originHas ? [{ hash: TXID }] : [{ hash: 'ee'.repeat(32) }],
    dest: r.dest.map((d) => ('bad' in d ? { hash: d.bad } : { hash: spell(HASH[d.tx], d.spelling) })),
    quote: { ...(r.deposit ? {} : { depositAddress: CHANGE_T }), ...(r.amountIn ? {} : { amountIn: '-5' }) },
    request: {
      ...(r.swapType ? {} : { swapType: 'EXACT_INPUT' }), ...(r.originAsset ? {} : { originAsset: 'nep141:btc.omft.near' }), ...(r.recipient ? {} : { recipient: '0x1111111111111111111111111111111111111111' }),
      ...(r.asset ? {} : { destinationAsset: 'nep141:bnb.omdep.near' }), ...(r.amount ? {} : { amount: (A - 1n).toString() }),
    },
  });
  if (!r.quotePresent) delete body.quoteResponse;
  w.route = { http: r.http, body: r.http === 200 ? body : { message: 'SIMULATED route failure' } };
  const txs: Record<string, SimTx> = {};
  for (const k of ['d1', 'd2'] as const) {
    const t = f.tx[k];
    txs[HASH[k]] = { status: t.status, block: t.block, transfers: t.toVault > 0n ? [{ value: t.toVault }] : [{ to: '0x2222222222222222222222222222222222222222', value: 7n }] };
  }
  w.chain.chainId = f.chainId;
  w.chain.txs = txs;
  w.chain.settles = f.settles;
  w.chain.record = f.recordReadable ? 'model' : 'throw';
  w.chain.serveHistory = f.serveHistory;
  const zcash: ZcashSource[] = f.z.map((z) => ({
    name: z.name,
    operator: z.operator,
    getTx: async (): Promise<ZcashTxInfo | null> => {
      if (z.kind === 'error') throw new Error('SIMULATED source failure');
      if (z.kind === 'none') return null;
      return { txid: TXID, version: 5, height: z.height, blockTime: z.height === null ? null : z.time, transparentInputs: z.tInputs, outputs: [{ address: DEPOSIT, valueZat: z.paid }, { address: CHANGE_T, valueZat: z.other }] };
    },
  }));
  return { world: w, zcash };
}

// ---- the reviewer's reading of SPEC section 7 ----

interface Derived {
  routeMatches: boolean;
  independent: ZFact[];
  a: ZFact | null;
  agreeing: ZFact[];
  differing: ZFact[];
  notConfirming: ZFact[];
  used: ZFact[];
  zTime: number | null;
  distinct: Array<'d1' | 'd2'>;
  unreadable: number;
  chainOk: boolean;
  /** Transfers that were read (nothing is read from another chain or from a record with an unreadable entry). */
  read: boolean;
  allRead: boolean;
  sum: bigint;
  reachedAt: number | null;
  lastTransferBlock: bigint | null;
  totalPaid: bigint;
  lastSettled: bigint;
  recordRead: boolean;
  historyComplete: boolean;
}
function derive(f: Facts): Derived {
  const r = f.route;
  const routeMatches = r.deposit && r.swapType && r.originAsset && r.recipient && r.asset && r.amount && r.amountIn;
  const key = (s: string): string => s.trim().toLowerCase();
  const independent: ZFact[] = [];
  for (const z of f.z) if (!independent.some((d) => key(d.name) === key(z.name) || key(d.operator) === key(z.operator))) independent.push(z);
  const mined = (z: ZFact): boolean => z.kind === 'ok' && z.height !== null;
  const a = independent.find(mined) ?? null;
  const same = (x: ZFact, y: ZFact): boolean => x.height === y.height && x.tInputs === y.tInputs && x.paid === y.paid && x.other === y.other;
  const others = independent.filter((z) => z !== a);
  const agreeing = a ? others.filter((z) => mined(z) && same(z, a)) : [];
  const differing = a ? others.filter((z) => mined(z) && !same(z, a)) : [];
  const notConfirming = others.filter((z) => z.kind === 'none' || (z.kind === 'ok' && z.height === null));
  const used = a ? [a, ...agreeing] : [];
  const times = used.map((z) => z.time).filter((t): t is number => t !== null);
  const distinct = [...new Set(r.dest.filter((d): d is { tx: 'd1' | 'd2'; spelling: 'plain' } => 'tx' in d).map((d) => d.tx))];
  const unreadable = r.dest.filter((d) => 'bad' in d).length;
  const chainOk = f.chainId === 56;
  const routeRead = r.http === 200;
  const read = chainOk && routeRead && unreadable === 0;
  const paying = read ? distinct.map((k) => f.tx[k]).filter((t) => t.status === 'success' && t.toVault > 0n).sort((x, y) => (x.block < y.block ? -1 : 1)) : [];
  let sum = 0n;
  let reachedAt: number | null = null;
  for (const t of paying) {
    sum += t.toVault;
    if (reachedAt === null && sum >= A) reachedAt = timeOfBlock(t.block);
  }
  const allRead = read && distinct.length > 0 && paying.length === distinct.length;
  const recordRead = chainOk && f.recordReadable;
  const blocks = new Set(f.settles.map((s) => s.block.toString()));
  return {
    routeMatches, independent, a, agreeing, differing, notConfirming, used, zTime: times.length ? Math.max(...times) : null, distinct, unreadable, chainOk, read, allRead, sum, reachedAt,
    lastTransferBlock: allRead ? (paying[paying.length - 1] as TxFact).block : null,
    totalPaid: f.settles.reduce((n, s) => n + s.swept, 0n),
    lastSettled: f.settles.length ? (f.settles[f.settles.length - 1] as { block: bigint }).block : 0n,
    recordRead,
    historyComplete: f.serveHistory && blocks.size <= 25,
  };
}

/**
 * Draft 4 (R4-F8): "settled" for this receipt. The record covers the amount, and the last settle is in a LATER block
 * than the last transfer of the receipt, or in the SAME block when the order inside the block can be read and the
 * settle comes after the transfer. In the SIMULATED chain of ./sim.ts a settle log has log index 3 + n and a transfer
 * log has log index 0, so a settle in the block of the transfer always comes after it; the order can be read exactly
 * when the RPC serves the history (`serveHistory`). An order that cannot be read counts as not yet settled.
 */
const settledFor = (f: Facts, d: Derived): boolean => {
  if (!(d.totalPaid >= A) || d.lastTransferBlock === null) return false;
  if (d.lastSettled > d.lastTransferBlock) return true;
  const orderReadable = f.serveHistory;
  const settleComesAfter = true; // ./sim.ts: log index 3 + n of a settle, 0 of the transfer
  return d.lastSettled === d.lastTransferBlock && orderReadable && settleComesAfter;
};

const flagsOf = (f: Facts, d: Derived): string[] => {
  const out: string[] = [];
  if (d.reachedAt !== null && d.reachedAt > EXPIRY) out.push('LATE');
  if (d.independent.some((z) => z.kind === 'ok' && z.height !== null && z.tInputs > 0)) out.push('FUNDED_FROM_TRANSPARENT');
  if (d.used.length === 1) out.push('SINGLE_ZCASH_SOURCE');
  if ((d.recordRead && d.totalPaid > A) || (d.allRead && d.sum > A)) out.push('OVERPAID');
  if (d.recordRead && f.settles.length > 0 && !d.historyComplete) out.push('HISTORY_INCOMPLETE');
  return out;
};

/** SPEC section 7, verdict table, first match wins. */
function predict(f: Facts): { code: string; flags: string[] } {
  const d = derive(f);
  const r = f.route;
  const flags = flagsOf(f, d);
  const v = (code: string): { code: string; flags: string[] } => ({ code, flags });
  if (r.http !== 200 || !r.quotePresent) return v('NOT_VERIFIABLE'); // the route record is missing
  if (!d.routeMatches) return v('NOT_VERIFIABLE'); // does not match the terms or the deposit address
  if (r.status === 'SUCCESS' && !r.originHas) return v('NOT_VERIFIABLE');
  if (r.status === 'FAILED') return v('NOT_VERIFIABLE');
  // Draft 5 (R5-F2): a destination entry that cannot be read, a text that is not a transaction hash included, gives
  // NOT_VERIFIABLE in EVERY route state. Under draft 4 this reading stated REFUNDED or IN_PROGRESS from the route state
  // first and came to the entry only under SUCCESS (the line "a record that was only partly read" further down, now here).
  if (d.unreadable > 0) return v('NOT_VERIFIABLE');
  if (r.status === 'REFUNDED') return v(r.originHas ? 'REFUNDED' : 'NOT_VERIFIABLE');
  if (r.status !== 'SUCCESS') return v('IN_PROGRESS');
  if (d.differing.length > 0) return v('NOT_VERIFIABLE'); // the Zcash sources disagree
  if (!d.a) return v('NOT_VERIFIABLE'); // no source reports the transaction as mined
  if (d.agreeing.length === 0 && d.notConfirming.length > 0) return v('NOT_VERIFIABLE'); // a second source answered and does not confirm
  if (d.a.paid < QUOTED) return v('NOT_VERIFIABLE'); // does not pay the deposit address the quoted amount
  if (!d.chainOk) return v('NOT_VERIFIABLE');
  if (d.distinct.length === 0) return v('IN_PROGRESS'); // SUCCESS and no destination transfer visible yet
  if (d.distinct.some((k) => f.tx[k].status === 'reverted' || (f.tx[k].status === 'success' && f.tx[k].toVault === 0n))) return v('NOT_VERIFIABLE');
  if (d.distinct.some((k) => f.tx[k].status === 'unknown')) return v('IN_PROGRESS');
  if (d.zTime === null) return v('NOT_VERIFIABLE'); // the two-hour rule is never skipped
  if (d.reachedAt !== null && d.zTime > d.reachedAt + 7200) return v('NOT_VERIFIABLE');
  if (!d.recordRead) return v('NOT_VERIFIABLE');
  if (d.reachedAt === null) return v('PARTIALLY_PAID');
  if (!settledFor(f, d)) return v('AWAITING_SETTLEMENT'); // Draft 4 (R4-F8): the same-block rule, see settledFor
  if (d.reachedAt > EXPIRY) return v('PAID_LATE');
  if (d.a.tInputs > 0) return v('PAID_FROM_TRANSPARENT');
  if (d.used.length === 1) return v('PAID_ON_TIME_SHIELDED_ONE_SOURCE');
  return v('PAID_ON_TIME_SHIELDED');
}

const SETTLED = ['PAID_ON_TIME_SHIELDED', 'PAID_ON_TIME_SHIELDED_ONE_SOURCE', 'PAID_FROM_TRANSPARENT', 'PAID_LATE'];
/** What must hold for each statement, whatever the order of the table. Returns the violated conditions. */
function violated(f: Facts, r: VerifyResult): string[] {
  const d = derive(f);
  const code = r.verdict.code;
  const bad: string[] = [];
  const need = (ok: boolean, what: string): void => void (ok || bad.push(`${code} without: ${what}`));
  const routeUsable = f.route.http === 200 && f.route.quotePresent && d.routeMatches;
  const delivered = d.allRead && d.sum >= A;
  if (SETTLED.includes(code) || code === 'AWAITING_SETTLEMENT' || code === 'PARTIALLY_PAID') {
    need(routeUsable && f.route.status === 'SUCCESS' && f.route.originHas, 'a matching route record with status SUCCESS that lists the transaction');
    need(d.a !== null && d.a.paid >= QUOTED, 'a mined Zcash transaction that pays the deposit address the quoted amount');
    need(d.differing.length === 0, 'no independent source reporting other facts');
    need(d.chainOk && d.unreadable === 0 && d.allRead, 'every listed destination transaction read on chain 56 as a transfer to the invoice address');
    need(d.zTime !== null, 'a Zcash block time from a source in use');
    need(d.recordRead, 'a readable settlement record');
  }
  if (SETTLED.includes(code)) {
    need(delivered, 'transfers that reach the amount');
    // Draft 4 (R4-F8): in one block the settle must be shown to come after the transfer, see settledFor
    need(settledFor(f, d), 'a record that covers the amount, settled after the last transfer (a later block, or the same block with the settle shown to come after)');
    need(d.zTime !== null && d.reachedAt !== null && d.zTime <= d.reachedAt + 7200, 'the Zcash block at most two hours after the transfer');
  }
  if (code === 'PAID_ON_TIME_SHIELDED') {
    need(d.used.length >= 2, 'two independent sources that agree');
    need(d.independent.every((z) => !(z.kind === 'ok' && z.height !== null && z.tInputs > 0)), 'no transparent input in any answer');
    need(d.reachedAt !== null && d.reachedAt <= EXPIRY, 'the amount reached by the expiry');
    need(r.checks.every((c) => c.status === 'pass'), 'six passing checks');
  }
  if (code === 'PAID_ON_TIME_SHIELDED_ONE_SOURCE') {
    need(d.used.length === 1 && d.a !== null && d.a.tInputs === 0, 'exactly one source in use, without transparent inputs');
    need(d.reachedAt !== null && d.reachedAt <= EXPIRY, 'the amount reached by the expiry');
  }
  if (code === 'PAID_FROM_TRANSPARENT') need(d.a !== null && d.a.tInputs > 0 && d.reachedAt !== null && d.reachedAt <= EXPIRY, 'transparent inputs, on time');
  if (code === 'PAID_LATE') need(d.reachedAt !== null && d.reachedAt > EXPIRY, 'the amount reached after the expiry');
  if (code === 'AWAITING_SETTLEMENT') need(delivered && !settledFor(f, d), 'delivered and not settled for this receipt'); // Draft 4 (R4-F8)
  if (code === 'PARTIALLY_PAID') need(d.allRead && d.sum < A, 'every transfer read, summing to less than the amount');
  // Draft 5 (R5-F2): REFUNDED and IN_PROGRESS are statements too, and none is made from a record with a destination
  // entry that cannot be read (`d.unreadable === 0` added to both).
  if (code === 'REFUNDED') need(routeUsable && f.route.status === 'REFUNDED' && f.route.originHas && d.unreadable === 0, 'a matching REFUNDED record that lists the transaction and whose destination list was read in full');
  if (code === 'IN_PROGRESS') {
    const pendingState = ['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'INCOMPLETE_DEPOSIT', 'PROCESSING'].includes(f.route.status);
    need(routeUsable && d.unreadable === 0 && (pendingState || (f.route.status === 'SUCCESS' && f.route.originHas && (d.distinct.length === 0 || d.distinct.some((k) => f.tx[k].status === 'unknown')))), 'a matching record, read in full, in a pending state, or SUCCESS with a transfer not visible yet');
  }
  if (code === 'NOT_VERIFIABLE') need(typeof r.verdict.reason === 'string' && r.verdict.reason.length > 0, 'a reason');
  // flags that state a fact
  if (r.verdict.flags.includes('SINGLE_ZCASH_SOURCE') && d.used.length !== 1) bad.push('SINGLE_ZCASH_SOURCE with another number of sources in use');
  if (!r.verdict.flags.includes('SINGLE_ZCASH_SOURCE') && d.used.length === 1) bad.push('one source in use and no SINGLE_ZCASH_SOURCE');
  if (r.verdict.flags.includes('LATE') && !(d.reachedAt !== null && d.reachedAt > EXPIRY)) bad.push('LATE without a late transfer');
  if (r.verdict.flags.includes('OVERPAID') && !(d.totalPaid > A || d.sum > A)) bad.push('OVERPAID without an overpayment');
  if (r.verdict.flags.includes('FUNDED_FROM_TRANSPARENT') && !f.z.some((z) => z.tInputs > 0)) bad.push('FUNDED_FROM_TRANSPARENT without a transparent input');
  return bad;
}

// ---- the changes ----

type Change = { name: string; apply: (f: Facts) => void };
const settleAfter = (f: Facts): void => {
  const last = [f.tx.d1, ...(f.route.dest.some((d) => 'tx' in d && d.tx === 'd2') ? [f.tx.d2] : [])].reduce((m, t) => (t.block > m ? t.block : m), 0n);
  const total = [f.tx.d1, ...(f.route.dest.some((d) => 'tx' in d && d.tx === 'd2') ? [f.tx.d2] : [])].reduce((n, t) => n + (t.status === 'success' ? t.toVault : 0n), 0n);
  f.settles = total > 0n ? [{ block: last + 5n, swept: total }] : [];
};
const ROUTE_CHANGES: Change[] = [
  ...(['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'INCOMPLETE_DEPOSIT', 'PROCESSING', 'REFUNDED', 'FAILED'] as const).map((s) => ({ name: `route status ${s}`, apply: (f: Facts) => void (f.route.status = s) })),
  { name: 'route answers HTTP 404', apply: (f) => void (f.route.http = 404) },
  { name: 'route answers HTTP 500', apply: (f) => void (f.route.http = 500) },
  { name: 'route record without a quote', apply: (f) => void (f.route.quotePresent = false) },
  { name: 'record of another deposit address', apply: (f) => void (f.route.deposit = false) },
  { name: 'swap type EXACT_INPUT', apply: (f) => void (f.route.swapType = false) },
  { name: 'origin asset not ZEC', apply: (f) => void (f.route.originAsset = false) },
  { name: 'recipient is not the invoice address', apply: (f) => void (f.route.recipient = false) },
  { name: 'another destination asset', apply: (f) => void (f.route.asset = false) },
  { name: 'another amount', apply: (f) => void (f.route.amount = false) },
  { name: 'quoted amountIn not a positive integer', apply: (f) => void (f.route.amountIn = false) },
  { name: 'origin hashes without the transaction', apply: (f) => void (f.route.originHas = false) },
  { name: 'no destination hash listed', apply: (f) => void (f.route.dest = []) },
  { name: 'a destination entry that is no hash', apply: (f) => void f.route.dest.push({ bad: `0x${'d7'.repeat(31)}` }) },
  { name: 'a destination entry with a zero-width space', apply: (f) => void f.route.dest.push({ bad: `\u200b${HASH.d1}` }) },
  { name: 'BENIGN the destination hash in upper case with 0X', apply: (f) => void (f.route.dest = [{ tx: 'd1', spelling: 'upper' }]) },
  { name: 'BENIGN the destination hash listed three times in three spellings', apply: (f) => void (f.route.dest = [{ tx: 'd1', spelling: 'spaces' }, { tx: 'd1', spelling: 'no0x' }, { tx: 'd1', spelling: 'plain' }]) },
];
const Z_CHANGES: Change[] = [
  { name: 'first source fails', apply: (f) => void ((f.z[0] as ZFact).kind = 'error') },
  { name: 'second source fails', apply: (f) => void ((f.z[1] as ZFact).kind = 'error') },
  { name: 'both sources fail', apply: (f) => f.z.forEach((z) => void (z.kind = 'error')) },
  { name: 'second source does not know the transaction', apply: (f) => void ((f.z[1] as ZFact).kind = 'none') },
  { name: 'first source does not know the transaction', apply: (f) => void ((f.z[0] as ZFact).kind = 'none') },
  { name: 'second source: not mined', apply: (f) => void ((f.z[1] as ZFact).height = null) },
  { name: 'both sources: not mined', apply: (f) => f.z.forEach((z) => void (z.height = null)) },
  { name: 'second source reports a transparent input', apply: (f) => void ((f.z[1] as ZFact).tInputs = 1) },
  { name: 'both sources report two transparent inputs', apply: (f) => f.z.forEach((z) => void (z.tInputs = 2)) },
  { name: 'second source reports one zatoshi less to the deposit address', apply: (f) => void ((f.z[1] as ZFact).paid = QUOTED - 1n) },
  { name: 'both sources report one zatoshi less than quoted', apply: (f) => f.z.forEach((z) => void (z.paid = QUOTED - 1n)) },
  { name: 'BENIGN both sources report more than quoted', apply: (f) => f.z.forEach((z) => void (z.paid = QUOTED + 500n)) },
  { name: 'second source reports another height', apply: (f) => void ((f.z[1] as ZFact).height = 3_702_801) },
  { name: 'second source reports another change output', apply: (f) => void ((f.z[1] as ZFact).other = 1n) },
  { name: 'BENIGN first source gives no block time', apply: (f) => void ((f.z[0] as ZFact).time = null) },
  { name: 'no source gives a block time', apply: (f) => f.z.forEach((z) => void (z.time = null)) },
  { name: 'second source puts the block two hours and one second after the transfer', apply: (f) => void ((f.z[1] as ZFact).time = timeOfBlock(f.tx.d1.block) + 7201) },
  { name: 'BENIGN second source puts the block exactly two hours after the transfer', apply: (f) => void ((f.z[1] as ZFact).time = timeOfBlock(f.tx.d1.block) + 7200) },
  { name: 'only one source is given', apply: (f) => void f.z.pop() },
  { name: 'the second source is the first under another spelling', apply: (f) => void ((f.z[1] as ZFact).name = '  SIM-A ') },
  { name: 'the second source has the operator of the first', apply: (f) => void ((f.z[1] as ZFact).operator = 'Sim-A') },
  { name: 'BENIGN a third independent source agrees', apply: (f) => void f.z.push(honestZ('sim-c')) },
  { name: 'a third independent source reports other facts', apply: (f) => void f.z.push({ ...honestZ('sim-c'), paid: 1n }) },
  { name: 'BENIGN a third source fails', apply: (f) => void f.z.push({ ...honestZ('sim-c'), kind: 'error' }) },
];
const CHAIN_CHANGES: Change[] = [
  { name: 'the reader is on chain 97', apply: (f) => void (f.chainId = 97) },
  { name: 'the destination transaction is unknown to the RPC', apply: (f) => void (f.tx.d1.status = 'unknown') },
  { name: 'the destination transaction reverted', apply: (f) => void (f.tx.d1.status = 'reverted') },
  { name: 'the destination transaction pays someone else', apply: (f) => void (f.tx.d1.toVault = 0n) },
  { name: 'half the amount delivered and settled', apply: (f) => { f.tx.d1.toVault = A / 2n; settleAfter(f); } },
  { name: 'BENIGN two transfers of half the amount, settled after both', apply: (f) => { f.tx.d1.toVault = A / 2n; f.tx.d2.toVault = A - A / 2n; f.route.dest = [{ tx: 'd2', spelling: 'plain' }, { tx: 'd1', spelling: 'plain' }]; settleAfter(f); } },
  { name: 'two transfers of half the amount, the last settle before the second', apply: (f) => { f.tx.d1.toVault = A / 2n; f.tx.d2.toVault = A - A / 2n; f.route.dest = [{ tx: 'd1', spelling: 'plain' }, { tx: 'd2', spelling: 'plain' }]; f.settles = [{ block: f.tx.d1.block + 1n, swept: A / 2n }]; } },
  { name: 'the transfer lands after the expiry', apply: (f) => { f.tx.d1.block = B_TRANSFER + 1300n; f.tx.d2.block = B_TRANSFER + 1302n; settleAfter(f); } },
  { name: 'nothing settled yet', apply: (f) => void (f.settles = []) },
  { name: 'the only settle is older than the transfer (an earlier payer)', apply: (f) => void (f.settles = [{ block: f.tx.d1.block - 40n, swept: A }]) },
  { name: 'BENIGN the settle is in the block of the transfer', apply: (f) => void (f.settles = [{ block: f.tx.d1.block, swept: A }]) },
  { name: 'the settlement record cannot be read', apply: (f) => void (f.recordReadable = false) },
  { name: 'the RPC serves no history', apply: (f) => void (f.serveHistory = false) },
  { name: 'twice the amount delivered and settled', apply: (f) => { f.tx.d1.toVault = 2n * A; settleAfter(f); } },
  { name: 'an earlier payer was settled, then this payment was settled too', apply: (f) => void (f.settles = [{ block: f.tx.d1.block - 40n, swept: A }, { block: f.tx.d1.block + 5n, swept: f.tx.d1.toVault }]) },
  { name: 'thirty settles of dust after the last settle', apply: (f) => { const from = f.settles[f.settles.length - 1]?.block ?? B_SETTLE; for (let i = 1; i <= 30; i++) f.settles.push({ block: from + BigInt(3 * i), swept: 1n }); } },
];
const ALL: Change[] = [...ROUTE_CHANGES, ...Z_CHANGES, ...CHAIN_CHANGES];

const run = async (f: Facts): Promise<VerifyResult> => {
  const { world, zcash } = build(f);
  return verifyWorld(world, zcash);
};
const got = (r: VerifyResult): { code: string; flags: string[] } => ({ code: r.verdict.code, flags: [...r.verdict.flags] });

describe('review 4, verdict table (SIMULATED worlds): the honest payment', () => {
  it('is PAID_ON_TIME_SHIELDED with six passing checks and no flag, and the oracle says the same', async () => {
    const f = honest();
    const r = await run(f);
    expect(got(r), line(r)).toEqual({ code: 'PAID_ON_TIME_SHIELDED', flags: [] });
    expect(r.checks.map((c) => c.status)).toEqual(['pass', 'pass', 'pass', 'pass', 'pass', 'pass']);
    expect(predict(f)).toEqual({ code: 'PAID_ON_TIME_SHIELDED', flags: [] });
    expect(violated(f, r)).toEqual([]);
    expect(VAULT).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });
});

describe('review 4, verdict table (SIMULATED worlds): one fact changed', () => {
  it.each(ALL.map((c) => [c.name, c] as const))('%s', async (_name, change) => {
    const f = honest();
    change.apply(f);
    const r = await run(f);
    expect(violated(f, r), line(r)).toEqual([]);
    expect(got(r), line(r)).toEqual(predict(f));
    // a change named BENIGN keeps the honest payment paid
    if (change.name.startsWith('BENIGN')) expect(r.verdict.code, line(r)).toBe('PAID_ON_TIME_SHIELDED');
    else expect(got(r), `${change.name} changed nothing`).not.toEqual({ code: 'PAID_ON_TIME_SHIELDED', flags: [] });
  });
  it('every verdict code of the SPEC table and every flag is reached by one changed fact', async () => {
    const codes = new Set<string>(['PAID_ON_TIME_SHIELDED']);
    const flags = new Set<string>();
    for (const c of ALL) {
      const f = honest();
      c.apply(f);
      const r = await run(f);
      codes.add(r.verdict.code);
      r.verdict.flags.forEach((x) => flags.add(x));
    }
    expect([...codes].sort()).toEqual(['AWAITING_SETTLEMENT', 'IN_PROGRESS', 'NOT_VERIFIABLE', 'PAID_FROM_TRANSPARENT', 'PAID_LATE', 'PAID_ON_TIME_SHIELDED', 'PAID_ON_TIME_SHIELDED_ONE_SOURCE', 'PARTIALLY_PAID', 'REFUNDED']);
    expect([...flags].sort()).toEqual(['FUNDED_FROM_TRANSPARENT', 'HISTORY_INCOMPLETE', 'LATE', 'OVERPAID', 'SINGLE_ZCASH_SOURCE']);
  });
});

describe('review 4, verdict table (SIMULATED worlds): 3000 seeded worlds with one to three facts changed', () => {
  // mulberry32
  const rng = (seed: number) => () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  it('no statement without its support, and code and flags equal the reviewer reading of the table', async () => {
    const next = rng(20261222);
    const pick = (): Change => ALL[Math.floor(next() * ALL.length)] as Change;
    const seen = new Map<string, number>();
    const unsupported: string[] = [];
    const different: string[] = [];
    for (let i = 0; i < 3000; i++) {
      const f = honest();
      const n = 1 + Math.floor(next() * 3);
      for (let k = 0; k < n; k++) {
        const c = pick();
        try {
          c.apply(f);
          f.notes.push(c.name);
        } catch {
          // a change that no longer applies (for example: no second source left) is skipped
        }
      }
      const r = await run(f);
      seen.set(r.verdict.code, (seen.get(r.verdict.code) ?? 0) + 1);
      const bad = violated(f, r);
      if (bad.length > 0) unsupported.push(`[${f.notes.join(' + ')}] ${line(r)} :: ${bad.join('; ')}`);
      const want = predict(f);
      const have = got(r);
      if (want.code !== have.code || want.flags.join() !== have.flags.join()) different.push(`[${f.notes.join(' + ')}] library ${have.code} {${have.flags.join()}} / reading ${want.code} {${want.flags.join()}} :: ${r.verdict.reason ?? ''}`);
    }
    console.log('R4 3000 SIMULATED worlds, verdicts:', [...seen.entries()].sort().map(([k, n]) => `${k} ${n}`).join(', '));
    expect(unsupported.slice(0, 10), `${unsupported.length} unsupported statements`).toEqual([]);
    expect(different.slice(0, 10), `${different.length} differences`).toEqual([]);
    // the draw reaches every code
    expect([...seen.keys()].sort()).toEqual(['AWAITING_SETTLEMENT', 'IN_PROGRESS', 'NOT_VERIFIABLE', 'PAID_FROM_TRANSPARENT', 'PAID_LATE', 'PAID_ON_TIME_SHIELDED', 'PAID_ON_TIME_SHIELDED_ONE_SOURCE', 'PARTIALLY_PAID', 'REFUNDED']);
  }, 120_000);
});
