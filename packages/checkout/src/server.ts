// The file for the shop's server. It makes a request for a payment and reads from the contract what became of it. It holds
// no key and sends no transaction, and the only hosts it asks are nodes of BNB Chain.
import {
  BNB_CHAIN_ID, BNB_NODES, MAX_LINK_EXPIRY, USDT_BNB, USDT_DECIMALS, bnbTransport, encodePayLink, invoiceFactoryAbi, openBnb, readSettlementRecord, toContractTerms, validateTerms,
  type BnbNode, type BnbReader, type Terms,
} from '@zecpay/core';
import { bytesToHex, createClient, custom, encodeFunctionData, formatUnits, parseUnits, type Address, type Hex } from 'viem';
import { getBlock, getChainId, readContract } from 'viem/actions';

/** The contract on BNB Chain that every payment goes through. Pinned here: it never comes from a link, a browser or a database. */
const DEPLOYMENT = { factory: '0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97', vaultImplementation: '0x9A2aBf43351Ef70c130A7a73EDa0a242dA5E69E4' } as const;

const PAY_ORIGIN = 'https://payeeonly.vercel.app';
/** What the pay page takes at most, in USDT, and the times it offers, in seconds. A link outside of them could not be paid. */
const MOST_USDT = 500n;
const HOUR = 3600;
const DAY = 24 * HOUR;
const LONGEST = 90 * DAY;

/** How long an answer is used again, in ms. A settled payment stays settled, so an old answer can only be late, never wrong. */
const FRESH_FOR = 4_000;
/** The same for an answer that came when everybody who had asked was gone: the next one who asks gets it. */
const LATE_FOR = 60_000;
const TIME_LIMIT = 15_000;
/** How long one question to one operator may take, in ms: then another one takes its place, or there is no other. */
const ONE_QUESTION = 3_000;
const ONLY_QUESTION = 10_000;
/** An operator that failed, or took this long for one question, is asked last for some minutes. */
const SLOW = 1_500;
const LAST_FOR = 5 * 60_000;
/** So many payments are read at the same time. So many others wait for their turn, and more are not taken. */
const AT_ONCE = 8;
const IN_LINE = 100;
/** So many answers are remembered. */
const REMEMBERED = 1_000;

/** A request for a payment as plain JSON. Store all of it before you show the link: without it nobody can settle. */
export interface Payment {
  chainId: number;
  /** The contract that the payment goes through. */
  factory: string;
  /** USDT on BNB Chain. */
  token: string;
  /** Who gets the money, as a checksummed address. */
  payee: string;
  /** In USDT, as decimal text: "48.50". */
  amount: string;
  /** Unix seconds. */
  expiry: number;
  /** What the payer reads, for example the number of the order. */
  reference: string;
  /** 32 random bytes. */
  salt: string;
}

export interface PaymentRequest {
  /** The shop's checksummed address on BNB Chain. From your own settings, never from a visitor. */
  payee: string;
  /** In USDT, as decimal text such as "48.50". From your own price list, never from a visitor. A number is refused. */
  amount: string;
  /** At most 140 bytes. The payer and the service that carries out the payment do not need more than an order number. */
  reference?: string;
  /** Seconds until the request expires: 3600 to 7776000. Without it, 24 hours. */
  expiresIn?: number;
  /** The site that opens the link. */
  payOrigin?: string;
  /** The clock, in milliseconds. */
  now?: () => number;
}

/**
 * open: nothing has come. part: less than the amount has come, settled or not. arrived: the amount is at the address of
 * the request, and somebody has to call `settle`. paid, overpaid: settled to the payee. unread: the nodes gave no answer
 * to rely on, which never means "not paid".
 */
export type PaymentState = 'open' | 'part' | 'arrived' | 'paid' | 'overpaid' | 'unread';

export interface PaymentReading {
  /** Ship when it is 'paid' or 'overpaid', and on nothing else. */
  state: PaymentState;
  /** The time of the request is over. Money can still come: the contract takes it at any time. */
  expired: boolean;
  /** USDT that has moved to the payee, as decimal text. Null when unread, like the next three. */
  settled: string | null;
  /** USDT that waits at the address of the request. */
  waiting: string | null;
  /** USDT that has not come yet. */
  missing: string | null;
  /** The final block of BNB Chain at which all of this was read. */
  block: number | null;
  /** Who runs the nodes that gave the answer. */
  nodes: string[];
  /** Why it is unread, for your log. */
  reason: string | null;
}

/** A node of BNB Chain: its addresses (the first one that answers is used), or a function of your own that asks it. */
export type PaymentNode =
  | { operator: string; urls: readonly string[] }
  | { operator: string; request: (question: { method: string; params?: unknown }) => Promise<unknown> };

export interface ReadOptions {
  /**
   * Nodes of several operators: two of them have to agree. Exactly one node: its word alone counts, so name only one that you run.
   * Without it, public nodes of four operators.
   */
  nodes?: readonly PaymentNode[];
  /** After so many milliseconds without an answer the state is `unread`. Without it, 15000. */
  timeLimit?: number;
  /** An answer is used again for so many milliseconds. Without it, 4000. */
  freshFor?: number;
  /** The clock, in milliseconds. */
  now?: () => number;
}

/** "48.50": at least two decimals, never rounded. */
function usdt(v: bigint): string {
  const [whole, part = ''] = formatUnits(v, USDT_DECIMALS).split('.');
  return `${whole}.${part.padEnd(2, '0')}`;
}

/** Only decimal text: a number of JavaScript is no exact amount, and an empty text is not zero. */
function unitsOf(amount: unknown): bigint {
  if (typeof amount !== 'string' || !/^(0|[1-9]\d{0,58})(\.\d{1,18})?$/.test(amount)) throw new Error('the amount must be a text such as "48.50", with at most 18 decimals');
  return parseUnits(amount, USDT_DECIMALS);
}

const isSeconds = (v: unknown, from: number, to: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= from && v <= to;

/** The terms in a stored payment. It throws for anything that `createPayment` cannot have made. */
function termsOf(payment: Payment): Terms {
  if (typeof payment !== 'object' || payment === null) throw new Error('this is not a stored payment');
  const { chainId, factory, token, payee, amount, expiry, reference, salt } = payment;
  if (chainId !== BNB_CHAIN_ID) throw new Error(`the stored payment is not for chain ${BNB_CHAIN_ID}`);
  if (factory !== DEPLOYMENT.factory) throw new Error('the stored payment names another factory');
  if (token !== USDT_BNB) throw new Error('the stored payment names another token');
  if (!isSeconds(expiry, 1, Number(MAX_LINK_EXPIRY))) throw new Error('the expiry of the stored payment is not a number of seconds');
  const terms: Terms = { chainId, token: USDT_BNB, payee: payee as Address, amount: unitsOf(amount), expiry: BigInt(expiry), reference, salt: salt as Hex };
  validateTerms(terms, DEPLOYMENT);
  return terms;
}

/** Makes a request for a payment. Store `payment` first, then show `link`. */
export function createPayment(request: PaymentRequest): { link: string; payment: Payment } {
  const { payee, amount, reference = '', expiresIn = DAY, payOrigin, now = Date.now } = request;
  const units = unitsOf(amount);
  if (units > MOST_USDT * 10n ** BigInt(USDT_DECIMALS)) throw new Error(`the amount is more than ${MOST_USDT} USDT, which is the most that the pay page takes`);
  if (!isSeconds(expiresIn, HOUR, LONGEST)) throw new Error(`expiresIn must be whole seconds from ${HOUR} to ${LONGEST}`);
  const payment: Payment = {
    chainId: BNB_CHAIN_ID,
    factory: DEPLOYMENT.factory,
    token: USDT_BNB,
    payee,
    amount: usdt(units),
    expiry: Math.floor(now() / 1000) + expiresIn,
    reference,
    salt: bytesToHex(crypto.getRandomValues(new Uint8Array(32))),
  };
  return { link: payLink(payment, { payOrigin }), payment };
}

/** The link of a stored payment, the same one every time. */
export const payLink = (payment: Payment, options: { payOrigin?: string } = {}): string => encodePayLink(options.payOrigin ?? PAY_ORIGIN, termsOf(payment), DEPLOYMENT);

/**
 * The transaction that settles a payment: send `data` to `to` on chain 56, without value. Anybody may send it and pays its
 * gas in BNB; the money can only go to the payee. Before money has arrived it fails.
 */
export const settleCall = (payment: Payment): { chainId: number; to: `0x${string}`; data: `0x${string}` } => ({
  chainId: BNB_CHAIN_ID,
  to: DEPLOYMENT.factory,
  data: encodeFunctionData({ abi: invoiceFactoryAbi, functionName: 'settle', args: [toContractTerms(termsOf(payment))] }),
});

/** Rejects when `work` has not ended in time. The work goes on. */
function within<T>(ms: number, text: string, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const over = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error(text)), ms)));
  return Promise.race([work, over]).finally(() => clearTimeout(timer));
}

type Ask = (question: { method: string; params?: unknown }) => Promise<unknown>;

/** An operator, and what has been learned of it: one address that takes a connection and never answers would hold up every payment. */
function operatorOf(node: PaymentNode, alone: boolean, now: () => number): { isLast: () => boolean; forOnePayment: () => BnbNode } {
  const urls = 'urls' in node ? [...node.urls] : [];
  const ask = 'urls' in node ? (q: Parameters<Ask>[0]) => (bnbTransport(urls)({}).request as Ask)(q) : node.request;
  let troubleAt = -Infinity;

  function forOnePayment(): BnbNode {
    /** Once it has not answered in time it is asked nothing more for this payment: each question would take as long again. */
    let silent = false;
    const request: Ask = async (q) => {
      if (silent) throw new Error('the node does not answer');
      const [first] = urls;
      const start = Date.now();
      try {
        return await within(alone ? ONLY_QUESTION : ONE_QUESTION, 'the node does not answer', ask(q));
      } catch (e) {
        troubleAt = now();
        silent = !alone && Date.now() - start >= ONE_QUESTION;
        throw e;
      } finally {
        if (Date.now() - start >= SLOW) {
          troubleAt = now();
          // The next question begins with another address of this operator, unless a payment read beside this one has seen to it.
          if (first !== undefined && urls[0] === first) urls.push(urls.shift()!);
        }
      }
    };
    // Without ccipRead a contract call could make this server fetch an address that the node names.
    const client = createClient({ transport: custom({ request }, { retryCount: 0 }), ccipRead: false });
    const read = {
      getChainId: () => getChainId(client),
      getBlock: (q: object) => getBlock(client, q),
      readContract: (q: Parameters<typeof readContract>[1]) => readContract(client, q),
    };
    // Reading a record needs these three only.
    return { operator: node.operator, read: read as unknown as BnbReader };
  }
  return { isLast: () => Math.abs(now() - troubleAt) < LAST_FOR, forOnePayment };
}

const isNode = (n: PaymentNode): boolean =>
  typeof n?.operator === 'string' && n.operator.trim() !== '' &&
  ('urls' in n ? Array.isArray(n.urls) && n.urls.length > 0 && n.urls.every((u) => /^https?:\/\//.test(u)) : typeof n.request === 'function');

type Facts = Omit<PaymentReading, 'expired'>;
const unread = (e: unknown): Facts => ({
  state: 'unread', settled: null, waiting: null, missing: null, block: null, nodes: [],
  // The first paragraph only: the others of a failed request hold its address, which can have a key in it.
  // A node can have a say in this text, so it holds no character that a log would hide or obey.
  reason: ((e instanceof Error ? e.message : String(e)).split('\n\n')[0] ?? '').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').slice(0, 400),
});

/**
 * What has come and what is settled only grows. So a node that lags behind cannot turn a payment back, and an answer at a
 * later block that says less is none.
 */
function notLess(best: Facts | null, answer: Facts): Facts {
  if (best === null || answer.state === 'unread') return answer;
  if (answer.block! < best.block!) return best;
  const [settled, before] = [unitsOf(answer.settled), unitsOf(best.settled)];
  const isLess = settled < before || settled + unitsOf(answer.waiting) < before + unitsOf(best.waiting);
  return isLess ? unread('the nodes say that less has come than before') : answer;
}

type Reader = (payment: Payment) => Promise<PaymentReading>;

/** One reader with a memory of its own, so that many visitors who look at one order are one question to the nodes. */
function openReader({ nodes = BNB_NODES, timeLimit = TIME_LIMIT, freshFor = FRESH_FOR, now = Date.now }: ReadOptions): Reader {
  if (!Array.isArray(nodes) || nodes.length === 0 || !nodes.every(isNode)) throw new Error('nodes: each needs the name of its operator and its urls (http or https), or a request function');
  if (nodes.length > 1 && new Set(nodes.map((n) => n.operator.trim().toLowerCase())).size < 2) throw new Error('nodes: name nodes of two operators, or exactly one that you run');
  const operators = (nodes as readonly PaymentNode[]).map((n) => operatorOf(n, nodes.length === 1, now));

  async function ask(terms: Terms): Promise<Facts> {
    const last = operators.filter((o) => o.isLast());
    const facts = await openBnb([...operators.filter((o) => !last.includes(o)), ...last].map((o) => o.forOnePayment()));
    if ('problem' in facts) throw new Error(facts.problem);
    const { totalPaid, pending, pendingNote } = await readSettlementRecord(facts.read, { factory: DEPLOYMENT.factory, terms });
    // Null when the two answers of the contract do not fit each other or the second one failed. Any state would be a guess.
    if (pending === null) throw new Error(pendingNote ?? 'the waiting balance is unknown');
    const alone = facts.aloneFor('record');
    if (operators.length > 1 && alone !== null) throw new Error(`only ${alone} answered, and two operators have to agree`);
    const { amount } = terms;
    const come = totalPaid + pending;
    return {
      state: totalPaid > amount ? 'overpaid' : totalPaid === amount ? 'paid' : come >= amount ? 'arrived' : come > 0n ? 'part' : 'open',
      settled: usdt(totalPaid), waiting: usdt(pending), missing: usdt(come < amount ? amount - come : 0n),
      block: Number(facts.finalBlock), nodes: facts.operators(), reason: null,
    };
  }

  interface Question {
    answer: Promise<Facts>;
    /** How many still wait for the answer. */
    waiting: number;
    /** Set while it stands in line: begins it. */
    begin: (() => void) | null;
  }
  const asking = new Map<string, Question>();
  const line = new Map<string, Question>();
  let running = 0;
  async function inTurn(key: string, terms: Terms, question: Question): Promise<Facts> {
    if (running < AT_ONCE) running++;
    else {
      line.set(key, question);
      await new Promise<void>((begin) => (question.begin = begin));
    }
    try {
      return await ask(terms);
    } catch (e) {
      return unread(e);
    } finally {
      const [next] = line;
      if (next) {
        line.delete(next[0]);
        next[1].begin!();
      } else running--;
    }
  }

  const known = new Map<string, { at: number; facts: Facts; /** The newest one that was no `unread`. */ best: Facts | null; late: boolean }>();
  function questionFor(key: string, terms: Terms): Question | null {
    const asked = asking.get(key);
    if (asked) return asked;
    if (line.size >= IN_LINE) return null;
    const question: Question = { answer: null!, waiting: 0, begin: null };
    question.answer = inTurn(key, terms, question).then((answer) => {
      const best = known.get(key)?.best ?? null;
      const facts = notLess(best, answer);
      const isRead = facts.state !== 'unread';
      asking.delete(key);
      known.delete(key);
      known.set(key, { at: now(), facts, best: isRead ? facts : best, late: isRead && question.waiting === 0 });
      for (const oldest of known.keys()) if (known.size > REMEMBERED) known.delete(oldest);
      return facts;
    });
    asking.set(key, question);
    return question;
  }

  async function factsOf(key: string, terms: Terms): Promise<Facts> {
    const last = known.get(key);
    if (last && Math.abs(now() - last.at) < (last.late ? Math.max(LATE_FOR, freshFor) : freshFor)) {
      last.late = false;
      return last.facts;
    }
    const question = questionFor(key, terms);
    if (question === null) return unread('too many payments are being read');
    question.waiting++;
    try {
      return await within(timeLimit, `no answer from BNB Chain within ${timeLimit / 1000} s`, question.answer);
    } catch (e) {
      return unread(e);
    } finally {
      // Nobody waits for it any more, and it has not begun: its place is for somebody else.
      if (--question.waiting === 0 && line.get(key) === question) {
        line.delete(key);
        asking.delete(key);
      }
    }
  }

  return async (payment) => {
    const facts = await factsOf(settleCall(payment).data, termsOf(payment));
    return { ...facts, nodes: [...facts.nodes], expired: now() > payment.expiry * 1000 };
  };
}

const PUBLIC: ReadOptions = {};
const readers = new WeakMap<ReadOptions, Reader>();

/**
 * What the contract says about a payment, read at a final block. It throws for a stored payment that is not one; when the
 * nodes cannot be read the state is `unread`. Its memory belongs to the `options` object: make that once and pass the same one each time.
 */
export async function readPayment(payment: Payment, options: ReadOptions = PUBLIC): Promise<PaymentReading> {
  const reader = readers.get(options) ?? openReader(options);
  readers.set(options, reader);
  return reader(payment);
}
