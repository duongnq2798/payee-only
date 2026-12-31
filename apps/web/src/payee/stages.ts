// What the two pages of the payee are shown and tested with: snapshots of the sessions over a simulated world in memory. For
// /_states, the drive and the tests; no page loads this file.
import { LIMITS, createBook, createReceiptFinder, createRequest, type BookSnapshot, type Draft, type FindView, type Note, type Ports, type RequestFacts, type SettleSnapshot } from '@payeeonly/session';
import type { SimulatedFault } from '@payeeonly/session/sim';
import type { Hex } from 'viem';
import { EXAMPLE, makeRequest, settleRequests } from '../example/example.ts';
import { paid, stagedWorld, settled, twoWallets, waiting } from '../shared/stages.ts';
import type { SimulatedWorld } from '../ground/simulated.ts';
import type { SettleRequest, Settling } from '../shared/index.ts';
import type { Finding } from '../shared/useFinding.ts';
import { FIELDS, draftOf, inDays, look, type FieldName, type NewSnapshot, type NewStep, type Typed } from './new.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** The hour of the example, everywhere the same. */
const EXPIRY = '2027-01-05T12:00';
const expiry = draftOf({ amount: '', reference: '', payee: '', expiry: EXPIRY }).expiry;

// ---- /new ----

const RIGHT: Typed = { ...EXAMPLE, expiry: EXPIRY };
/** 140 bytes with the mark of the simulation in front, without a space. */
const WALL = 'W'.repeat(127);
/** Eighty characters, as a bookkeeper writes them. */
const EIGHTY = 'Request 2026-12-0471, hosting and support for three servers, January to March 27';

interface Stage {
  typed?: Partial<Typed>;
  said?: readonly FieldName[];
  lastPayee?: string;
  /** Not simulated: whether the contracts are there. */
  real?: { deployed: boolean };
  refused?: Note;
}
const world = (real?: Stage['real']): SimulatedWorld => {
  const at = stagedWorld();
  return real ? { ...at, ports: { ...at.ports, simulated: false } } : at;
};

/** The page before its script has run. */
export const still = (simulated: boolean, deployed: boolean): NewSnapshot => ({
  simulated,
  deployed,
  typed: { amount: '', reference: '', payee: '', expiry: '' },
  said: [],
  lastPayee: null,
  check: null,
  address: null,
  ahead: null,
  step: { at: 'form', refused: null },
});

export function form({ typed, said = [], lastPayee, real }: Stage = {}, at = world(real), salt = at.ports.salt()): NewSnapshot {
  const { ports, deployment } = at;
  const now = ports.clock.now();
  const all = { amount: '', reference: '', payee: lastPayee ?? '', expiry: inDays(1, now), ...typed };
  return {
    ...still(ports.simulated, real?.deployed ?? false),
    typed: all,
    said,
    lastPayee: lastPayee ?? null,
    ...look(all, { now, salt, deployment, simulated: ports.simulated, origin: ports.page.origin }),
    ahead: 7 * HOUR,
  };
}

/** One press on "Create the request", with what the simulated BNB Chain answers. */
export async function pressed(stage: Stage = {}, { fault, keeps = true, salt }: { fault?: SimulatedFault; keeps?: boolean; salt?: () => Hex } = {}): Promise<NewSnapshot> {
  const at = world(stage.real);
  if (fault) at.control.set(fault);
  const first = at.ports.salt();
  const before = form({ ...stage, typed: { ...RIGHT, ...stage.typed } }, at, first);
  const made = await createRequest(draftOf(before.typed), { deployment: at.deployment, ports: { ...at.ports, salt: salt ?? (() => first) }, book: { add: () => keeps } });
  if ('problems' in made) return { ...before, said: FIELDS };
  const step: NewStep = 'refused' in made ? { at: 'form', refused: made.refused } : { at: 'created', ...made };
  return { ...before, step };
}

export const NEW: Record<string, () => NewSnapshot | Promise<NewSnapshot>> = {
  'new-static': () => still(true, false),
  'new-empty': () => form(),
  'new-last-wallet': () => form({ lastPayee: EXAMPLE.payee }),
  'new-half': () => form({ typed: { amount: '48.50', reference: EXAMPLE.reference }, said: ['amount', 'reference'] }),
  'new-filled': () => form({ typed: RIGHT }),
  /** More than anybody may ask for, and a reference of eighty characters. */
  'new-widest': () => form({ typed: { ...RIGHT, amount: '123456789012', reference: EIGHTY }, said: FIELDS }),
  'new-too-early': () => form({ said: FIELDS }),
  'new-wrong': () => form({ typed: { amount: '1,200', reference: `${WALL}${WALL}`, payee: EXAMPLE.payee.replace('b0Ea', 'B0Ea'), expiry: '2027-01-03T10:45' }, said: FIELDS }),
  'new-one-case': () => form({ typed: { ...RIGHT, payee: EXAMPLE.payee.toLowerCase() } }),
  'new-checking': () => ({ ...form({ typed: RIGHT }), step: { at: 'checking' } }),
  'new-flagged': () => pressed({}, { fault: 'payee-flagged' }),
  'new-no-contract': () => pressed({}, { fault: 'no-factory' }),
  'new-unread': () => pressed({}, { fault: 'chain-unreadable' }),
  'new-no-link': () => pressed({}, { salt: () => '0x' }),
  'new-created': () => pressed(),
  'new-created-not-kept': () => pressed({}, { keeps: false }),
  'new-created-no-reference': () => pressed({ typed: { reference: '' } }),
  'new-created-longest': () => pressed({ typed: { reference: WALL, amount: '499.123456' } }),
  'new-not-deployed': () => form({ real: { deployed: false } }),
  'new-not-deployed-filled': () => form({ typed: RIGHT, real: { deployed: false } }),
  'new-deployed': () => form({ typed: RIGHT, real: { deployed: true } }),
  'new-deployed-created': () => pressed({ real: { deployed: true } }),
};

// ---- /requests ----

export interface RequestsStage {
  simulated: boolean;
  book: BookSnapshot | null;
  now: number;
  chosen: Hex | null;
  settling: Settling | null;
  finding: Finding | null;
}

const settlingOf = (snapshot: SettleSnapshot, pressed: readonly SettleRequest[] = []): Settling => ({ snapshot, pressed, settle: () => {}, pick: () => {}, reset: () => {} });

/** What the list says after a reading. */
async function read(at: SimulatedWorld, ports: Partial<Ports> = {}): Promise<BookSnapshot> {
  const book = createBook({ deployment: at.deployment, ports: { ...at.ports, ...ports } });
  await book.refresh();
  return book.getSnapshot();
}

const part = (facts: RequestFacts, share: bigint): bigint => (facts.terms.amount * share) / 100n;

/** A payee with a request in every state: made one after the other, in the order in which they are named. */
async function everyKind(): Promise<{ at: SimulatedWorld; facts: Record<string, RequestFacts> }> {
  const at = stagedWorld();
  const facts: Record<string, RequestFacts> = {};
  const make = async (name: string, draft: Partial<Draft>, came: readonly bigint[] = [], settle = false): Promise<void> => {
    const f = await makeRequest(at, { expiry, ...draft });
    for (const share of came) at.control.transfer(f.invoiceAddress, part(f, share));
    if (settle) await settleRequests(at, [f]);
    at.control.advance(9 * MINUTE);
    facts[name] = f;
  };
  await make('expired', { amount: '15.00', reference: 'Domain name', expiry: Math.floor(at.ports.clock.now() / 1000) + LIMITS.minExpirySeconds });
  await make('overpaid', { amount: '30.00', reference: 'Workshop, two seats' }, [100n, 50n], true);
  await make('paid', { amount: '120.00', reference: 'Logo, second half' }, [100n], true);
  await make('part', { amount: '80.00', reference: 'Translation of one page' }, [25n]);
  await make('arrived', {}, [100n]);
  await make('unnamed', { amount: '9.90', reference: '' });
  await make('open', { amount: '200.00', reference: 'Tiền thuê máy chủ, tháng Một' });
  at.control.advance(HOUR);
  return { at, facts };
}

const once = <T>(make: () => Promise<T>): (() => Promise<T>) => {
  let made: Promise<T> | null = null;
  return () => (made ??= make());
};
const kinds = once(everyKind);
const list = once(async () => read((await kinds()).at));
const wallet = once(async () => {
  const [first] = await settled((await kinds()).at, []);
  if (!first) throw new Error('no snapshot');
  return first;
});

async function stage(more: Partial<Omit<RequestsStage, 'chosen'>> & { name?: string } = {}): Promise<RequestsStage> {
  const { at, facts } = await kinds();
  const { name, ...rest } = more;
  return { simulated: true, book: await list(), now: at.ports.clock.now(), chosen: (name !== undefined && facts[name]?.invoiceId) || null, settling: settlingOf(await wallet()), finding: null, ...rest };
}

/** The list and one settle of all that wait, or of one: the snapshot of the session that `at` names. */
async function settling(view: SettleSnapshot['settle']['at'], how: { count: number; press: 'one' | 'all' }): Promise<RequestsStage> {
  const w = await waiting(how.count);
  const before = await read(w.at);
  const those = before.entries.filter((e) => (e.state?.pending ?? 0n) > 0n);
  const press = how.press === 'all' ? those : those.slice(-1);
  const seen = await settled(w.at, press);
  const snapshot = seen.findLast((s) => s.settle.at === view);
  if (!snapshot) throw new Error(`the settle was never ${view}`);
  return { simulated: true, book: view === 'done' ? await read(w.at) : before, now: w.at.ports.clock.now(), chosen: press[0]?.invoiceId ?? null, settling: settlingOf(snapshot, press), finding: null };
}

/** A request that was paid through the route, and what the search for its receipt comes to. */
async function finding(at: FindView['at'], how: { settle?: boolean; fault?: SimulatedFault; ports?: Partial<Ports> } = {}): Promise<RequestsStage> {
  const p = await paid({ settle: how.settle ?? true });
  if (how.fault) p.at.control.set(how.fault);
  const session = createReceiptFinder({ request: p.facts, deployment: p.at.deployment, ports: { ...p.at.ports, ...how.ports } });
  const now = (): FindView => session.getSnapshot().find;
  session.start();
  // The index is asked again every minute, for ten of them.
  for (let i = 0; i < 400 && now().at !== at; i++) {
    await new Promise((done) => setTimeout(done, 5));
    if (i % 10 === 9) p.at.control.advance(MINUTE);
  }
  const find = now();
  session.stop();
  if (find.at !== at) throw new Error(`the search was never ${at}`);
  return { ...(await stage()), book: await read(p.at), now: p.at.ports.clock.now(), chosen: p.facts.invoiceId, finding: { id: p.facts.invoiceId, find } };
}

const silent = { readContract: () => Promise.reject(new Error('no answer within 10 seconds')) } as unknown as Partial<Ports['bnb']>;
/** The list that a storage with this text gives. */
async function stored(text: string | null): Promise<RequestsStage> {
  const { ports, deployment } = stagedWorld();
  const store = {
    ...ports.store,
    get(): string {
      if (text === null) throw new Error('refused');
      return text;
    },
  };
  return stage({ book: createBook({ deployment, ports: { ...ports, store } }).getSnapshot() });
}

export const REQUESTS: Record<string, () => Promise<RequestsStage>> = {
  'requests-static': () => stage({ book: null, settling: null }),
  'requests-reading': async () => stage({ book: createBook((await kinds()).at).getSnapshot() }),
  'requests-list': () => stage(),
  'requests-open': () => stage({ name: 'open' }),
  'requests-no-reference': () => stage({ name: 'unnamed' }),
  'requests-part': () => stage({ name: 'part' }),
  'requests-paid': () => stage({ name: 'paid' }),
  'requests-finding': () => finding('looking'),
  'requests-found': () => finding('found'),
  'requests-found-waits': () => finding('found', { settle: false }),
  'requests-found-nothing': () => finding('none', { ports: { hints: async () => [] } }),
  'requests-found-unread': () => finding('none', { fault: 'index-down' }),
  'requests-overpaid': () => stage({ name: 'overpaid' }),
  'requests-expired': () => stage({ name: 'expired' }),
  'requests-over': async () => stage({ name: 'expired', now: (await kinds()).at.ports.clock.now() + 2 * DAY }),
  'requests-later-reading-failed': async () => {
    const { at } = await kinds();
    let answers = true;
    const bnb = { ...at.ports.bnb, readContract: ((a: never) => (answers ? at.ports.bnb.readContract(a) : Promise.reject(new Error('no answer within 10 seconds')))) as Ports['bnb']['readContract'] };
    const book = createBook({ deployment: at.deployment, ports: { ...at.ports, bnb } });
    await book.refresh();
    answers = false;
    await book.refresh();
    return stage({ book: book.getSnapshot() });
  },
  'requests-not-read': async () => {
    const { at } = await kinds();
    return stage({ book: await read(at, { bnb: { ...at.ports.bnb, ...silent } }) });
  },
  'requests-left-out': async () => stage({ book: { ...(await list()), error: (await stored(JSON.stringify([{ payLink: 'x', createdAt: 0 }]))).book?.error ?? null } }),
  'requests-nothing': () => stored(JSON.stringify([{ payLink: 'x', createdAt: 0 }])),
  'requests-empty': () => stored('[]'),
  'requests-unreadable': () => stored('[{"payLink":"https://'),
  'requests-storage-off': () => stored(null),
  'requests-no-wallet': async () => stage({ settling: settlingOf({ ...(await wallet()), wallets: [], picked: null }) }),
  'requests-two-wallets': async () => {
    const [first] = await settled((await kinds()).at, [], twoWallets((await kinds()).at.ports));
    return stage({ settling: first ? settlingOf(first) : null });
  },
  'requests-one-waits': () => settling('idle', { count: 1, press: 'one' }),
  'requests-settling-one': () => settling('wallet', { count: 1, press: 'one' }),
  'requests-settled-one': () => settling('done', { count: 1, press: 'one' }),
  'requests-settling-all': () => settling('confirming', { count: 3, press: 'all' }),
  'requests-settled-all': () => settling('done', { count: 3, press: 'all' }),
  /** Some of it settled, and some more of it here. */
  'requests-part-settled': async () => {
    const at = stagedWorld();
    const f = await makeRequest(at, { expiry, amount: '80.00', reference: 'Translation of one page' });
    at.control.transfer(f.invoiceAddress, part(f, 25n));
    await settleRequests(at, [f]);
    at.control.transfer(f.invoiceAddress, part(f, 40n));
    return stage({ book: await read(at), now: at.ports.clock.now() });
  },
  /** Amounts of twelve digits and references of eighty characters, with and without a space. No session lets them in: this is for the eye. */
  'requests-widest': async () => {
    const shown = await stage();
    const more = 10n ** 9n;
    const entries = (shown.book?.entries ?? []).map((e, i) => ({
      ...e,
      terms: { ...e.terms, amount: e.terms.amount * more, reference: i % 2 === 0 ? EIGHTY : 'W'.repeat(80) },
      state: e.state && { ...e.state, amount: e.state.amount * more, totalPaid: e.state.totalPaid * more, pending: e.state.pending * more },
    }));
    return { ...shown, book: shown.book && { ...shown.book, entries } };
  },
  'requests-sixty': async () => {
    const w = await waiting(2, 60);
    return stage({ book: await read(w.at), now: w.at.ports.clock.now() });
  },
};
