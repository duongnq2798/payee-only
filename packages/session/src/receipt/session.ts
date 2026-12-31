// The receipt page: runs the library's check of a receipt and shows what was asked, of whom, and for how long.
// The checks and the verdict are the library's. words.ts puts them into words, and this file adds the label of a simulation.
import {
  RouteError, checkPayerProof, decodeProofLink, encodeProofLink, encodeReceiptLink, txInfoProblem, verifyReceipt,
  type BnbNode, type BnbReader, type Check, type CheckId, type PayerProof, type ReceiptLinkData, type Terms, type VerifyResult, type ZcashSource, type ZcashTxInfo,
} from '@zecpay/core';
import type { Address, Hex } from 'viem';
import { LIMITS, SIMULATED_ROUTE_KEY, type Deployment } from '../config.js';
import { readInvoice } from '../invoices.js';
import { factsOf, linkRefusal } from '../links.js';
import { createLive } from '../live.js';
import { RECEIPT } from '../payee/texts.js';
import type { Clock, Ports, Stop } from '../ports.js';
import { publicFactsOfReceipt, refundAddressOf } from '../public.js';
import { errorText } from '../rules.js';
import type { Asked, CheckWords, PayerSays, ReceiptSession, ReceiptSnapshot } from '../types.js';
import { receiptWords, recordOf, type Answers } from './words.js';

type ReceiptPorts = Pick<Ports, 'simulated' | 'route' | 'bnb' | 'bnbNodes' | 'zcash' | 'clock' | 'page'>;

/** How long until the check is worth repeating; null when the verdict does not change by itself. `waited`: how many checks before this one found a block that was not final either. */
function repeatAfter({ verdict, checks, notFinal }: VerifyResult, waited: number): number | null {
  if (notFinal) return waited < 3 ? LIMITS.receiptRepeatFinalMs : waited === 3 ? LIMITS.receiptRepeatFinalLaterMs : LIMITS.receiptRepeatMs;
  if (verdict.code === 'IN_PROGRESS' || verdict.code === 'AWAITING_SETTLEMENT') return LIMITS.receiptRepeatMs;
  if (verdict.code !== 'NOT_VERIFIABLE') return null;
  const routeFailed = checks.some((c) => c.id === 'route' && c.status === 'fail');
  // A Zcash source can still learn of the transaction. That helps nothing when the record of the route does not fit.
  const waits = !routeFailed && checks.some((c) => (c.id === 'zcash-a' || c.id === 'zcash-b') && c.status === 'pending');
  return waits || checks.some((c) => c.status === 'unavailable') ? LIMITS.receiptRepeatUnavailableMs : null;
}

// ---- The questions of one check ----

const isNoRecord = (e: unknown): boolean => e instanceof RouteError && e.httpStatus === 404;
/** A service that says "I have no such record" has answered. */
const isAnswer = (e: unknown): boolean => isNoRecord(e) || (e instanceof Error && e.name === 'TransactionReceiptNotFoundError');

/**
 * One row per service, in the order of the first question. A service that is asked several times (BNB Chain) keeps one
 * row: its time is the time with a question open, and it has failed when one question had no answer.
 */
function createQuestions(clock: Clock, changed: () => void) {
  const rows: Asked[] = [];
  function service(source: string, checks: CheckId[]) {
    let row: Asked | null = null;
    let open = 0;
    let since = 0;
    let spent = 0;
    let failed = false;
    return async function ask<T>(question: () => Promise<T>, o: { mayFail?: boolean } = {}): Promise<T> {
      if (row === null) rows.push((row = { source, at: 'asked', ms: null, checks }));
      const mine = row;
      if (open++ === 0) since = clock.now();
      Object.assign(mine, { at: 'asked', ms: null });
      changed();
      try {
        return await question();
      } catch (e) {
        if (!o.mayFail && !isAnswer(e)) failed = true;
        throw e;
      } finally {
        if (--open === 0) {
          spent += clock.now() - since;
          Object.assign(mine, { at: failed ? 'failed' : 'answered', ms: spent });
          changed();
        }
      }
    };
  }
  return { service, asked: (): Asked[] => rows.map((r) => ({ ...r })) };
}
type Questions = ReturnType<typeof createQuestions>;

const BNB_QUESTIONS = ['getChainId', 'getTransactionReceipt', 'getTransaction', 'getBlock', 'readContract', 'getCode', 'getBlockReceipts', 'getLogs'] as const satisfies ReadonlyArray<keyof BnbReader>;

/** The names of the services on the screen. */
function names(ports: ReceiptPorts) {
  const label = (service: string): string => (ports.simulated ? RECEIPT.simulated(service) : service);
  return { route: label(RECEIPT.route), bnb: (operator?: string): string => label(operator ? `${RECEIPT.bnb}, ${operator}` : RECEIPT.bnb), zcash: (z: ZcashSource): string => z.label ?? z.name };
}

/** The simulation has one chain in memory: two simulated nodes answer from it, so that its receipts end like real ones. */
export const nodesOf = ({ bnbNodes, bnb, simulated }: Pick<ReceiptPorts, 'bnbNodes' | 'bnb' | 'simulated'>): readonly BnbNode[] =>
  bnbNodes ?? (simulated ? ['node A', 'node B'].map((operator) => ({ operator, read: { ...bnb } })) : [{ operator: '', read: bnb }]);

/** The ports as the library's check takes them, with every question and the answers of the route and of Zcash on record. */
function watched(ports: ReceiptPorts, zcashTxid: string, q: Questions): { sources: { route: Pick<Ports['route'], 'status'>; zcash: ZcashSource[]; bnb: BnbNode[] }; answers: Answers } {
  const name = names(ports);
  const askRoute = q.service(name.route, ['route']);
  const zcash = new Map<string, ZcashTxInfo | null>();
  const first: string[] = [];
  const answers = { route: null as unknown, none: false, zcash, first };
  const node = ({ operator, read }: BnbNode): BnbNode => {
    const askNode = q.service(name.bnb(operator), ['bnb-transfer', 'settlement']);
    const asked: Record<string, unknown> = {};
    for (const m of BNB_QUESTIONS) {
      const question = read[m] as ((a?: unknown) => Promise<unknown>) | undefined;
      // The library asks getLogs when a node does not serve getBlockReceipts: that alone is no failure.
      if (typeof question === 'function') asked[m] = (a?: unknown) => askNode(() => question.call(read, a), { mayFail: m === 'getBlockReceipts' });
    }
    return { operator, read: asked as unknown as BnbReader };
  };
  const sources = {
    route: {
      async status(depositAddress: string) {
        try {
          const record = await askRoute(() => ports.route.status(depositAddress));
          answers.route = record;
          return record;
        } catch (e) {
          answers.none = isNoRecord(e);
          throw e;
        }
      },
    },
    bnb: nodesOf(ports).map(node),
    zcash: ports.zcash.map((z, i): ZcashSource => {
      const ask = q.service(name.zcash(z), [i === 0 ? 'zcash-a' : 'zcash-b']);
      return {
        name: z.name,
        operator: z.operator,
        label: z.label,
        async getTx(txid) {
          const tx = await ask(() => z.getTx(txid));
          // What the library does not use is no answer here either. It may also ask about the refund of a surplus: that is no answer about this payment.
          if (txid === zcashTxid && (tx === null || txInfoProblem(tx, txid) === null)) zcash.set(z.name, tx);
          return tx;
        },
        ...(z.coveringPaymentTo
          ? {
              async coveringPaymentTo(address: string, amountZat: bigint) {
                const txid = await ask(() => (z.coveringPaymentTo as NonNullable<ZcashSource['coveringPaymentTo']>)(address, amountZat));
                if (txid === zcashTxid) first.push(name.zcash(z));
                first.sort();
                return txid;
              },
            }
          : {}),
        ...(z.url ? { url: (txid) => z.url?.(txid) ?? '' } : {}),
      };
    }),
  };
  return { sources, answers };
}

/** Who was asked for a check: their names on the screen, a link to the same record, and the time that the answer took. */
function sourcesOf(ports: ReceiptPorts, asked: readonly Asked[], first: readonly string[], nodes: readonly string[]): (c: Check) => CheckWords['sources'] {
  const name = names(ports);
  return (c) => {
    const url = ports.simulated ? null : c.url;
    const by = (source: string): CheckWords['sources'][number] => ({ name: source, url, ms: asked.find((a) => a.source === source)?.ms ?? null });
    if (c.id === 'terms') return [{ name: RECEIPT.here, url: null, ms: null }];
    // The Zcash sources that named this transaction stand beside a route that lists none, or several. The link is the route's.
    if (c.id === 'route') return [by(name.route), ...(c.status === 'pass' ? first : []).map((source) => ({ ...by(source), url: null }))];
    if (c.id === 'bnb-transfer' || c.id === 'settlement') {
      // The nodes whose answers were used; without one, all that were asked. The link is a block explorer and stands once.
      const all = nodesOf(ports).map((n) => n.operator);
      const used = all.filter((o) => nodes.includes(o));
      const shown = (used.length > 0 ? used : all).map((o) => name.bnb(o)).filter((source) => used.length > 0 || asked.some((a) => a.source === source));
      return (shown.length > 0 ? shown : [name.bnb(all[0])]).map((source, i) => ({ ...by(source), ...(i > 0 ? { url: null } : {}) }));
    }
    // The library joins the names of several sources that gave no answer.
    const asks = c.source.split(', ');
    return ports.zcash.filter((z) => asks.includes(z.name)).map((z) => by(name.zcash(z)));
  };
}

/**
 * T3: the library does not know that nothing real is behind its ports. Its links would lead to real services, with
 * hashes that do not exist there, its names of the sources would not say that they are simulated, and its sentence
 * about them would call them public services.
 */
function withLabel(result: VerifyResult): VerifyResult {
  const label = (source: string): string => (source === '-' || source === 'local' || source.includes('simulated') ? source : RECEIPT.simulated(source));
  const trust = { ...result.trust, bnbNodes: result.trust.bnbNodes.map(label), statement: RECEIPT.simulatedTrust(result.trust.zcashTxMapping), note: RECEIPT.simulatedNote };
  return { ...result, trust, checks: result.checks.map((c) => ({ ...c, source: label(c.source), url: null })) };
}

// ---- The session ----

function readLink(link: string, deployment: Deployment, origin: string): { data: ReceiptLinkData | null; proof: PayerProof | null; view: ReceiptSnapshot['link'] } {
  try {
    const { receipt: data, proof } = decodeProofLink(link, deployment);
    const { depositAddress, zcashTxid } = data;
    const proofLink = proof && encodeProofLink(origin, data, proof, deployment);
    return { data, proof, view: { at: 'ok', depositAddress, zcashTxid, receiptLink: encodeReceiptLink(origin, data, deployment), proofLink, ...factsOf(data.terms, deployment, origin) } };
  } catch (e) {
    return { data: null, proof: null, view: linkRefusal(e) };
  }
}

export function createReceiptSession({ link, deployment, ports }: { link: string; deployment: Deployment; ports: ReceiptPorts }): ReceiptSession {
  const { clock, page } = ports;
  const { data, proof, view } = readLink(link, deployment, page.origin);
  const address = view.at === 'ok' ? view.invoiceAddress : null;
  const live = createLive<ReceiptSnapshot>({ simulated: ports.simulated, link: view, check: { at: 'idle' }, payer: null, invoice: null, nextCheckAt: null });
  /** Changes with every stop: what was asked for before it is dropped. */
  let epoch = 0;
  /** The check under way. `quiet`: a repeat that nobody pressed leaves the last verdict on the screen until it has its own. */
  let running: { quiet: boolean; done: Promise<void>; show(): void } | null = null;
  /** Two checks overlap when an answer takes long: an older state of the invoice never replaces a newer one. */
  let statesAsked = 0;
  let stateShown = 0;
  /** Null while stopped. */
  let stops: Stop[] | null = null;
  let cancelTimer: Stop = () => {};
  /** The repeats end LIMITS.trackLimitMs after the start or the last press. */
  let repeatUntil = 0;

  /** The checks in a row that ended with a block that was not final yet. */
  let waited = 0;

  function run(quiet: boolean): Promise<void> {
    if (data === null) return Promise.resolve();
    if (running !== null) {
      if (!quiet && running.quiet) {
        running.quiet = false;
        running.show();
      }
      return running.done;
    }
    cancelTimer();
    if (!quiet) live.set({ nextCheckAt: null });
    const me = { quiet, done: Promise.resolve(), show: () => {} };
    const questions = createQuestions(clock, () => me.show());
    me.show = () => {
      if (running === me && !me.quiet) live.set({ check: { at: 'running', asked: questions.asked() }, payer: null });
    };
    running = me;
    me.show();
    me.done = Promise.all([verify(data, questions, () => running === me), readState(data.terms)]).then(() => {});
    return me.done;
  }

  async function verify(receipt: ReceiptLinkData, questions: Questions, current: () => boolean): Promise<void> {
    try {
      const { sources, answers } = watched(ports, receipt.zcashTxid, questions);
      const result = await verifyReceipt(receipt, { ...sources, ...deployment, routeKeys: ports.simulated ? [SIMULATED_ROUTE_KEY] : undefined, wait: (ms) => new Promise((done) => void clock.after(ms, done)) });
      if (!current() || address === null) return;
      const payer = await payerSays(receipt, result, answers);
      if (!current()) return;
      const asked = questions.asked();
      const checked = { ...receipt, address, result, answers };
      const words = receiptWords(checked, sourcesOf(ports, asked, answers.first, result.trust.bnbNodes));
      running = null;
      const finishedAt = clock.now();
      live.set({ check: { at: 'done', result: ports.simulated ? withLabel(result) : result, words, publicFacts: publicFactsOfReceipt(checked), asked, finishedAt }, payer });
      repeatLater(repeatAfter(result, waited), finishedAt);
      waited = result.notFinal ? waited + 1 : 0;
    } catch (e) {
      if (!current()) return;
      running = null;
      live.set({ check: { at: 'failed', text: RECEIPT.stopped(errorText(e)) }, payer: proof && { at: 'unknown', note: proof.note }, nextCheckAt: null });
    }
  }

  /**
   * Whose signature the link carries. It changes no check and no verdict. The refund address counts only when the record of
   * the route fits this receipt: another record would name the refund address of another payment.
   */
  async function payerSays(receipt: ReceiptLinkData, result: VerifyResult, answers: Answers): Promise<PayerSays | null> {
    if (proof === null) return null;
    const fits = result.checks.some((c) => c.id === 'route' && c.status === 'pass');
    const refundTo = fits ? refundAddressOf(recordOf(answers.route)) : null;
    return { ...(await checkPayerProof({ receipt, proof, factory: deployment.factory, refundTo })), note: proof.note };
  }

  /** Next to the check and not part of it: the state stays readable when the route no longer keeps its record. */
  async function readState(terms: Terms): Promise<void> {
    const run = epoch;
    const mine = ++statesAsked;
    const { state } = await readInvoice(ports, deployment, terms);
    if (state === null || run !== epoch || mine < stateShown) return;
    stateShown = mine;
    live.set({ invoice: state });
  }

  function repeatLater(ms: number | null, from: number): void {
    const repeats = ms !== null && stops !== null && from + ms <= repeatUntil;
    live.set({ nextCheckAt: repeats ? from + ms : null });
    if (repeats) cancelTimer = clock.after(ms, repeatIfDue);
  }

  /** Runs when the time has come and when the page becomes visible again, whichever is later. */
  function repeatIfDue(): void {
    const at = live.get().nextCheckAt;
    if (at === null || clock.now() < at || !page.visible()) return;
    if (clock.now() > repeatUntil) live.set({ nextCheckAt: null });
    else void run(true);
  }

  function check(): Promise<void> {
    repeatUntil = clock.now() + LIMITS.trackLimitMs;
    waited = 0;
    return run(false);
  }

  return {
    getSnapshot: live.get,
    subscribe: live.subscribe,
    start() {
      if (stops !== null) return;
      stops = [page.onVisible(repeatIfDue)];
      void check();
    },
    stop() {
      stops?.forEach((s) => s());
      stops = null;
      cancelTimer();
      running = null;
      epoch++;
      live.set({ nextCheckAt: null, ...(live.get().check.at === 'running' ? { check: { at: 'idle' } } : {}) });
    },
    check,
  };
}

/**
 * The same receipt with other terms: the invoice address a forged receipt would have to match, and the forged link
 * itself, for a new receipt session to check. Throws TermsError when the changed terms may not stand in a link.
 */
export function whatIf(
  receipt: ReceiptLinkData,
  change: Partial<Terms>,
  { deployment, origin }: { deployment: Deployment; origin: string },
): { invoiceId: Hex; invoiceAddress: Address; receiptLink: string } {
  const terms = { ...receipt.terms, ...change };
  const { invoiceId, invoiceAddress } = factsOf(terms, deployment, origin);
  return { invoiceId, invoiceAddress, receiptLink: encodeReceiptLink(origin, { ...receipt, terms }, deployment) };
}
