// The payee's own list of requests, kept in this browser. It stores links; everything else is recomputed or read.
import type { Hex } from 'viem';
import { LIMITS, keyPrefix, type Deployment } from '../config.js';
import { readInvoices } from '../invoices.js';
import { isSimulatedRequest, readPayLink } from '../links.js';
import { createLive } from '../live.js';
import type { Ports, Stop } from '../ports.js';
import { isRecent } from '../rules.js';
import type { Book, BookEntry, BookSnapshot, InvoiceState, RequestFacts } from '../types.js';
import { bookCsv } from './csv.js';
import { BOOK } from './texts.js';

/** The latest time a Date can show. */
const MAX_TIME = 8.64e15;

/**
 * One stored entry. A pay link does not name the deployment it was made for, so the factory is stored next to it: read
 * with another one, the same link would give another invoice address.
 */
interface Stored {
  payLink: string;
  createdAt: number;
  factory?: unknown;
}

function isStored(v: unknown): v is Stored {
  const s = v as Partial<Stored> | null;
  return typeof s === 'object' && s !== null && typeof s.payLink === 'string' && Number.isSafeInteger(s.createdAt) && Math.abs(s.createdAt as number) <= MAX_TIME;
}

/** The stored list, or null when the text is anything else. */
function parseList(raw: string): Stored[] | null {
  try {
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) && list.every(isStored) ? list : null;
  } catch {
    return null;
  }
}

export function createBook({ deployment, ports }: { deployment: Deployment; ports: Pick<Ports, 'simulated' | 'bnb' | 'clock' | 'page' | 'store'> }): Book {
  const key = `${keyPrefix(ports.simulated)}book`;
  const live = createLive<BookSnapshot>({ simulated: ports.simulated, entries: [], unreadable: null, reading: false, readAt: null, error: null });
  /** What BNB Chain said last. A failed read keeps the older state and adds its error. */
  const known = new Map<Hex, { state: InvoiceState | null; error: string | null }>();
  let list: BookEntry[] = [];
  let running: Promise<void> | null = null;
  /** Null while stopped. */
  let stops: Stop[] | null = null;
  let cancelTimer: Stop = () => {};

  function readStore(): { list: Stored[] } | { unreadable: { text: string; raw: string } } {
    let raw: string | null;
    try {
      raw = ports.store.get(key);
    } catch {
      return { unreadable: { text: BOOK.blocked, raw: '' } };
    }
    const stored = raw === null ? [] : parseList(raw);
    return stored === null ? { unreadable: { text: BOOK.damaged, raw: raw as string } } : { list: stored };
  }

  /** The request of a stored entry; null when it belongs to another deployment or its link does not decode. */
  function factsIn(s: Stored): RequestFacts | null {
    if (String(s.factory).toLowerCase() !== deployment.factory.toLowerCase()) return null;
    const link = readPayLink(s.payLink, deployment, ports.page.origin);
    if (link.at === 'refused') return null;
    const { at: _at, ...facts } = link;
    return facts;
  }

  function showEntries(more: Partial<BookSnapshot> = {}): void {
    live.set({ entries: list.map((e) => ({ ...e, ...(known.get(e.invoiceId) ?? { state: null, error: null }) })), ...more });
  }

  /** Takes over what is stored now: another tab may have changed it. */
  function load(): void {
    const now = readStore();
    if ('unreadable' in now) {
      list = [];
      return showEntries({ unreadable: now.unreadable, error: null });
    }
    const byId = new Map<Hex, BookEntry>();
    let leftOut = 0;
    for (const s of now.list) {
      const facts = factsIn(s);
      if (facts === null) leftOut++;
      else if (!byId.has(facts.invoiceId)) byId.set(facts.invoiceId, { ...facts, createdAt: s.createdAt });
    }
    list = [...byId.values()];
    showEntries({ unreadable: null, error: leftOut === 0 ? null : BOOK.leftOut(leftOut) });
    if (stops !== null && list.some((e) => !known.has(e.invoiceId))) void readOnce();
  }

  /** Reads the list, changes it, writes it and reads it back. An unreadable list is never written over. */
  function change(edit: (stored: Stored[]) => Stored[]): boolean {
    let done = false;
    const now = readStore();
    if ('list' in now) {
      const next = edit(now.list);
      done = next === now.list || write(JSON.stringify(next));
    }
    load();
    return done;
  }

  const add = (facts: RequestFacts): boolean =>
    change((stored) =>
      stored.some((s) => factsIn(s)?.invoiceId === facts.invoiceId) ? stored : [...stored, { payLink: facts.payLink, createdAt: ports.clock.now(), factory: deployment.factory }],
    );

  function write(text: string): boolean {
    try {
      ports.store.set(key, text);
      return ports.store.get(key) === text;
    } catch {
      return false;
    }
  }

  /** Somebody asked for the state of now while a reading was under way: its answers may be older than the question. */
  let again = false;
  function refresh(): Promise<void> {
    again = running !== null;
    return readOnce();
  }

  /** Joins a reading that is under way. */
  function readOnce(): Promise<void> {
    if (running !== null) return running;
    const me: Promise<void> = readAll(() => running === me).finally(() => {
      if (running === me) running = null;
    });
    running = me;
    return me;
  }

  async function readAll(current: () => boolean): Promise<void> {
    live.set({ reading: true });
    // Again when a request was added in the meantime: every entry of a finished read has a state or an error.
    do {
      again = false;
      const asked = list;
      const reads = await readInvoices(ports, deployment, asked.map((e) => e.terms));
      if (!current()) return;
      asked.forEach((e, i) => {
        const r = reads[i];
        if (r) known.set(e.invoiceId, { state: r.state ?? known.get(e.invoiceId)?.state ?? null, error: r.error });
      });
    } while (again || list.some((e) => !known.has(e.invoiceId)));
    showEntries({ reading: false, readAt: ports.clock.now() });
  }

  /** Whether the state of an entry can still change in a way the payee waits for. */
  function isOpen(e: BookEntry): boolean {
    const state = known.get(e.invoiceId)?.state;
    const settled = state ? state.totalPaid >= state.amount : false;
    return !settled && ports.clock.now() <= Number(e.terms.expiry) * 1000 + LIMITS.bookAfterExpiryMs;
  }

  function refreshIfOpen(): void {
    if (ports.page.visible() && list.some(isOpen)) void readOnce();
  }

  function arm(): void {
    cancelTimer = ports.clock.after(LIMITS.bookRefreshMs, () => {
      arm();
      refreshIfOpen();
    });
  }

  load();
  return {
    getSnapshot: live.get,
    subscribe: live.subscribe,
    start() {
      if (stops !== null) return;
      stops = [
        ports.store.onChange((k) => {
          if (k === null || k === key) load();
        }),
        ports.page.onVisible(() => {
          if (!isRecent(live.get().readAt ?? 0, ports.clock.now(), LIMITS.bookRefreshMs - 1)) refreshIfOpen();
        }),
      ];
      load();
      void readOnce();
      arm();
    },
    stop() {
      stops?.forEach((s) => s());
      stops = null;
      cancelTimer();
      running = null;
      live.set({ reading: false });
    },
    add,
    addLink(text) {
      const link = readPayLink(text.trim(), deployment, ports.page.origin);
      if (link.at === 'refused') return { code: link.code, text: link.text };
      if (!ports.simulated && isSimulatedRequest(link.terms.reference)) return BOOK.simulated;
      const { at: _at, ...facts } = link;
      return add(facts) ? null : BOOK.notAdded;
    },
    remove: (invoiceId) =>
      change((stored) => {
        const rest = stored.filter((s) => factsIn(s)?.invoiceId !== invoiceId);
        return rest.length === stored.length ? stored : rest;
      }),
    refresh,
    csv: () => bookCsv(live.get().entries),
  };
}
