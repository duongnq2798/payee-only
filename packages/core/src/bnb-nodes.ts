// BNB Chain facts from two nodes of different operators (SPEC section 7, "Two BNB Chain nodes"). One public node alone
// could say when the money came and whether it was settled. Here every question goes to two operators, their answers are
// compared fact by fact, and nothing above the last final block counts. Browser-safe.
import { fallback, http, type Transport } from 'viem';
import { INVOICE_SETTLED_TOPIC, chainIdProblem, type BnbReader } from './bnb.js';
import { BNB_RPC_ALTERNATES, BNB_RPC_URL } from './constants.js';
import { errorText, own } from './errors.js';

export interface BnbNode {
  /** Who runs it, as a reader should see it. Two nodes of one operator count as one: only the first is used. */
  operator: string;
  read: BnbReader;
}

const [DEFIBIT, NINICOIN, PUBLICNODE] = BNB_RPC_ALTERNATES as readonly [string, string, string];
/**
 * Public nodes that a browser can ask, by operator, in the order they are asked (measured on 2026-12-31).
 * bnbchain.org, defibit.io and ninicoin.io are on one list of BNB Chain that does not say who runs them: one operator until
 * shown otherwise. publicnode.com serves receipts of recent blocks only, but every block and the state of the contract;
 * blockmachine.io serves recent blocks only, but every receipt.
 */
export const BNB_NODES: ReadonlyArray<{ operator: string; urls: readonly string[] }> = [
  { operator: 'bnbchain.org', urls: [BNB_RPC_URL, DEFIBIT, NINICOIN] },
  { operator: 'pocket.network', urls: ['https://bsc.api.pocket.network'] },
  { operator: 'publicnode.com', urls: [PUBLICNODE] },
  { operator: 'blockmachine.io', urls: ['https://rpc-bnb.blockmachine.io'] },
];

/** viem waits as long as a node with too many questions asks for (`Retry-After`), which was up to a minute. Without that header it waits its own short time. */
const askShortly: typeof fetch = async (input, init) => {
  const r = await fetch(input, init);
  return r.status === 429 ? new Response(r.body, { status: 429, statusText: r.statusText }) : r;
};
/** How one operator is asked: its addresses in turn, all of them once more after a second. No long wait for a node that is down or busy: the next operator takes its place. */
export const bnbTransport = (urls: readonly string[]): Transport =>
  fallback(urls.map((url) => http(url, { timeout: 6_000, fetchFn: askShortly })), { rank: false, retryCount: 1, retryDelay: 1_000 });

/** Two nodes whose final blocks lie further apart than this are not compared: one of them stands still. About 3 minutes. */
const FINAL_GAP = 400n;
/** The servers behind one address do not all know the newest blocks. So a node that does not know one is asked again after these pauses. */
const AGAIN_MS = [400, 800, 1600] as const;

/** In the text of a check when two nodes contradict each other. An app that puts a check into its own words looks for it. */
export const BNB_NODES_DIFFER = 'answer differently about';

type Kind = 'transfer' | 'record' | 'history';

/** What the nodes say, as one reader. */
export interface BnbFacts {
  /**
   * Every answer of it was given by two operators alike, or by one when no second one could answer (`aloneFor`). It throws
   * when two answers differ. The state of a contract is read at `finalBlock`, unless `blockTag: 'latest'` is asked for:
   * that is the word of one node and good for a hint only. A receipt above `finalBlock` is not compared.
   */
  read: BnbReader;
  /** The lower one of the last final blocks of the two nodes. */
  finalBlock: bigint;
  /** The operators whose answers were used. */
  operators(): string[];
  /** The operator whose word alone stands behind an answer of this kind; null when two gave each of them. */
  aloneFor(kind: Kind): string | null;
  /** What the first two answers that differ were about; null when none did. */
  difference(): string | null;
}

const lower = (x: unknown): string => String(x).trim().toLowerCase();
const isUnknownReceipt = (e: unknown): boolean => e instanceof Error && e.name === 'TransactionReceiptNotFoundError';
/** A node that has not come to this block says so in one of these ways. */
const isUnknownBlock = (e: unknown): boolean =>
  e instanceof Error && (e.name === 'BlockNotFoundError' || /header not found|unknown block|block not found|missing trie node|block is out of range|cannot query unfinalized/i.test(e.message));
/** One text for one set of facts. Letter case of hexadecimal digits is no fact. */
const textOf = (facts: unknown): string => (JSON.stringify(facts, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}n` : v)) ?? 'undefined').toLowerCase();

type Fields = Record<string, unknown>;
const logFacts = (l: Fields): unknown[] => [l.address, l.topics, l.data, l.logIndex, l.transactionHash, l.transactionIndex];
const listed = (v: unknown): Fields[] => (Array.isArray(v) ? v.filter((x) => typeof x === 'object' && x !== null) : []);
const receiptFacts = (r: Fields): unknown[] => [r.status, r.blockNumber, r.blockHash, r.transactionHash, r.transactionIndex, listed(r.logs).map(logFacts)];
const settles = (logs: Fields[]): unknown[] => logs.filter((l) => Array.isArray(l.topics) && lower(l.topics[0]) === INVOICE_SETTLED_TOPIC).map(logFacts);

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/**
 * Opens one reader over the nodes. A plain reader is one node. `problem`: why nothing of BNB Chain can be used, in words
 * for a check. Never throws.
 */
export async function openBnb(given: BnbReader | readonly BnbNode[], wait: (ms: number) => Promise<void> = pause): Promise<BnbFacts | { problem: string }> {
  const nodes: BnbNode[] = [];
  for (const n of Array.isArray(given) ? (given as readonly BnbNode[]) : [{ operator: '', read: given as BnbReader }]) {
    if (!nodes.some((d) => d.read === n.read || lower(d.operator) === lower(n.operator))) nodes.push(n);
  }
  const isOne = nodes.length === 1;
  /** What went wrong at each node; once, without names, when it is the same at all of them. */
  const joined = (said: Array<{ n: BnbNode; text: string }>): string =>
    new Set(said.map((x) => x.text)).size === 1 ? (said[0] as { text: string }).text : said.map((x) => `${x.n.operator}: ${x.text}`).join('; ');

  /** The last final block of a node; a text when the node cannot be used. Asked once. A node of another chain is asked nothing else. */
  const finals = new Map<BnbNode, Promise<bigint | string>>();
  const finalOf = (n: BnbNode): Promise<bigint | string> => {
    const ask = async (): Promise<bigint | string> => {
      const chain = await chainIdProblem(n.read);
      if (chain !== null) return chain;
      try {
        const number: unknown = (await n.read.getBlock({ blockTag: 'finalized' }))?.number;
        return typeof number === 'bigint' && number > 0n ? number : 'the BNB Chain node names no final block';
      } catch (e) {
        return `the last final block of BNB Chain could not be read: ${errorText(e)}`;
      }
    };
    const known = finals.get(n) ?? ask();
    finals.set(n, known);
    return known;
  };

  // The first two of the list that answer and do not lie far apart. Further ones are asked only when they are needed.
  const open: Array<{ n: BnbNode; final: bigint }> = [];
  const problems: Array<{ n: BnbNode; text: string }> = [];
  let pair: typeof open | null = null;
  for (let next = 0; pair === null && next < nodes.length; ) {
    const turn = nodes.slice(next, Math.max(2, next + 1));
    next += turn.length;
    const got = await Promise.all(turn.map(finalOf));
    got.forEach((final, i) => (typeof final === 'bigint' ? open.push({ n: turn[i] as BnbNode, final }) : problems.push({ n: turn[i] as BnbNode, text: final })));
    for (const b of open) {
      const a = open.find((x) => x !== b && (x.final > b.final ? x.final - b.final : b.final - x.final) <= FINAL_GAP);
      if (a !== undefined && pair === null) pair = open.filter((x) => x === a || x === b);
    }
  }
  if (open.length === 0) return { problem: problems.length > 0 ? joined(problems) : 'no BNB Chain node was given' };
  if (pair === null && open.length > 1) return { problem: `the last final blocks that the BNB Chain nodes name are too far apart (${open.map((x) => `${x.n.operator} ${x.final}`).join(', ')})` };
  const first = pair ?? open;
  const finalBlock = first.reduce((m, x) => (x.final < m ? x.final : m), (first[0] as { final: bigint }).final);
  const order = [...first.map((x) => x.n), ...nodes.filter((n) => !first.some((x) => x.n === n))];

  const used = new Set<string>();
  const alone = new Map<Kind, string>();
  let difference: string | null = null;
  const differ = (a: BnbNode, b: BnbNode, what: string): Error => {
    const text = `${a.operator} and ${b.operator} ${BNB_NODES_DIFFER} ${what}`;
    difference ??= text;
    return own(new Error(text));
  };

  type Got<T> = { n: BnbNode; value: T };
  /** Two answers when two can be had: the next node in line takes the place of one that gives none. `tells`: one of the answers has to be such a one, or the rest are asked too. */
  async function gather<T>(ask: (n: BnbNode) => Promise<T>, tells: (v: T) => boolean = () => true): Promise<{ got: Got<T>[]; errors: Array<{ n: BnbNode; e: unknown }> }> {
    const got: Got<T>[] = [];
    const errors: Array<{ n: BnbNode; e: unknown }> = [];
    for (let next = 0; (got.length < 2 || !got.some((g) => tells(g.value))) && next < order.length; ) {
      const turn = order.slice(next, next + Math.max(1, 2 - got.length));
      next += turn.length;
      await Promise.all(
        turn.map(async (n) => {
          const final = await finalOf(n);
          if (typeof final === 'string') return void errors.push({ n, e: own(new Error(final)) });
          try {
            got.push({ n, value: await ask(n) });
          } catch (e) {
            errors.push({ n, e });
          }
        }),
      );
    }
    got.sort((a, b) => order.indexOf(a.n) - order.indexOf(b.n));
    return { got, errors };
  }
  /** The error of one node as it is, or what each of them said. */
  const failure = (errors: Array<{ n: BnbNode; e: unknown }>): unknown => (errors.length === 1 && isOne ? errors[0]?.e : own(new Error(joined(errors.map(({ n, e }) => ({ n, text: errorText(e) }))))));

  /** Asks again while `unknown` holds: the server that answered may not have the block that others behind the same address have. */
  async function patiently<T>(ask: () => Promise<T>, unknown: (r: { value: T } | { e: unknown }) => boolean): Promise<T> {
    for (const ms of [...AGAIN_MS, null]) {
      let r: { value: T } | { e: unknown };
      try {
        r = { value: await ask() };
      } catch (e) {
        r = { e };
      }
      if (ms !== null && unknown(r)) await wait(ms);
      else if ('e' in r) throw r.e;
      else return r.value;
    }
    throw new Error('unreachable');
  }

  /** The common question: two answers, compared by their facts. */
  async function agreed<T>(kind: Kind, what: string, ask: (r: BnbReader) => Promise<T>, facts: (v: T) => unknown): Promise<T> {
    // A block that holds a settlement cannot be without a receipt: an empty list is no answer either.
    const isNothing = (v: unknown): boolean => !isOne && (v === null || v === undefined || (kind === 'history' && Array.isArray(v) && v.length === 0));
    const { got, errors } = await gather(async (n) => {
      const value = await patiently(() => ask(n.read), (r) => ('e' in r ? isUnknownBlock(r.e) : kind !== 'history' && isNothing(r.value)));
      if (isNothing(value)) throw own(new Error(`the node does not know ${what}`));
      return value;
    });
    const [a, b] = got;
    if (a === undefined) throw failure(errors);
    if (b === undefined) alone.set(kind, a.n.operator);
    else if (textOf(facts(a.value)) !== textOf(facts(b.value))) throw differ(a.n, b.n, what);
    for (const g of got) used.add(g.n.operator);
    return a.value;
  }

  type Receipt = Awaited<ReturnType<BnbReader['getTransactionReceipt']>>;
  type Hash = Parameters<BnbReader['getTransactionReceipt']>[0];
  /** Null: this node does not know the transaction. */
  const receiptFrom = async (n: BnbNode, q: Hash): Promise<Receipt | null> => {
    try {
      return (await n.read.getTransactionReceipt(q)) ?? null;
    } catch (e) {
      if (isUnknownReceipt(e)) return null;
      throw e;
    }
  };
  /**
   * What a second node says about a receipt that another one shows in a final block. "I do not know it" says little: nodes
   * keep their index of transactions for a limited time, and the servers behind one address differ. The receipts of the
   * whole block say it: false when the transaction is not among them. Null: no answer.
   */
  const confirm = async (n: BnbNode, q: Hash, block: bigint): Promise<Receipt | false | null> => {
    if (typeof (await finalOf(n)) === 'string') return null;
    try {
      const again = await patiently(() => receiptFrom(n, q), (r) => 'value' in r && r.value === null);
      if (again !== null) return again;
    } catch {
      // It may still serve the block.
    }
    try {
      const all = listed(await n.read.getBlockReceipts?.({ blockNumber: block }));
      if (all.length === 0) return null;
      return (all.find((r) => lower(r.transactionHash) === lower(q.hash)) as unknown as Receipt | undefined) ?? false;
    } catch {
      return null;
    }
  };

  async function getTransactionReceipt(q: Hash): Promise<Receipt> {
    // Two that do not know it can both have an index that ends too early. Only when nobody knows it, it is unknown.
    const { got, errors } = await gather((n) => receiptFrom(n, q), (r) => r !== null);
    const known = got.find((g): g is Got<Receipt> => g.value !== null);
    if (known === undefined) {
      if (got.length === 0) throw failure(errors);
      throw Object.assign(own(new Error('no BNB Chain node knows this transaction')), { name: 'TransactionReceiptNotFoundError' });
    }
    const block: unknown = known.value.blockNumber;
    // Nothing is stated from a receipt above the last final block, so there is nothing to compare.
    if (typeof block !== 'bigint' || block > finalBlock) return known.value;
    const what = `the receipt of ${q.hash}`;
    for (const n of order) {
      if (n === known.n || errors.some((x) => x.n === n)) continue;
      const second = got.find((g) => g.n === n)?.value ?? (await confirm(n, q, block));
      if (second === null) continue;
      if (second === false || textOf(receiptFacts(second as unknown as Fields)) !== textOf(receiptFacts(known.value as unknown as Fields))) throw differ(known.n, n, what);
      used.add(known.n.operator).add(n.operator);
      return known.value;
    }
    alone.set('transfer', known.n.operator);
    used.add(known.n.operator);
    return known.value;
  }

  const at = (a: object): object => ('blockTag' in a || 'blockNumber' in a ? a : { ...a, blockNumber: finalBlock });
  const numberOf = (a: unknown): string => String((a as { blockNumber?: unknown } | undefined)?.blockNumber ?? '');
  const read = {
    getChainId: () => agreed('record', 'the chain id', (r) => r.getChainId(), (v) => v),
    getTransactionReceipt,
    getTransaction: (a: Parameters<BnbReader['getTransaction']>[0]) => agreed('transfer', `transaction ${(a as { hash?: string }).hash}`, (r) => r.getTransaction(a), (t) => [t?.hash, t?.to, t?.value]),
    getBlock: (a: Parameters<BnbReader['getBlock']>[0]) => agreed('transfer', `block ${numberOf(a)}`, (r) => r.getBlock(a), (b) => [b?.number, b?.hash, b?.timestamp]),
    getCode: (a: object) => agreed('record', 'the code of a contract', async (r) => (await r.getCode(at(a) as never)) ?? '0x', (v) => v),
    readContract: async (a: { functionName: string; blockTag?: unknown }) => {
      if (a.blockTag === 'latest') return (order[0] as BnbNode).read.readContract(a as never);
      return agreed<unknown>('record', `${a.functionName} of the contract`, (r) => r.readContract(at(a) as never), (v) => v);
    },
  };
  // Optional calls of the reader: a node without one is a node that gives no answer to it.
  const optional = <K extends 'getBlockReceipts' | 'getLogs'>(name: K, logsOf: (v: unknown) => Fields[]): object =>
    nodes.some((n) => typeof n.read[name] === 'function')
      ? {
          [name]: (a: unknown) =>
            agreed<unknown>('history', `the settlements of block ${(a as { blockNumber?: unknown; fromBlock?: unknown }).blockNumber ?? (a as { fromBlock?: unknown }).fromBlock}`, async (r) => {
              const ask = r[name] as ((a: unknown) => Promise<unknown>) | undefined;
              if (typeof ask !== 'function') throw own(new Error(`the node does not serve ${name}`));
              return ask.call(r, a);
            }, (v) => settles(logsOf(v))),
        }
      : {};
  return {
    read: { ...read, ...optional('getBlockReceipts', (v) => listed(v).flatMap((r) => listed(r.logs))), ...optional('getLogs', listed) } as unknown as BnbReader,
    finalBlock,
    operators: () => order.map((n) => n.operator).filter((o) => used.has(o)),
    aloneFor: (kind) => alone.get(kind) ?? null,
    difference: () => difference,
  };
}
