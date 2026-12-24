// The reader of BNB Chain that every page gets, held to a public client of viem with all its actions: the same questions
// to the same endpoints at the same times, the same answers and the same errors. What is written down in the snapshots
// was recorded with such a client; the comparison also holds after an update of viem.
import { BNB_RPC_ALTERNATES, BNB_RPC_URL, MULTICALL3, invoiceFactoryAbi, invoiceSettledEvent, type BnbReader } from '@zecpay/core';
import { createPublicClient, encodeAbiParameters, encodeErrorResult, encodeEventTopics, encodeFunctionResult, fallback, http, multicall3Abi, numberToHex, type Address, type Hex } from 'viem';
import { bsc } from 'viem/chains';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { browserPorts } from '../../src/browser/index.js';
import type { Bnb } from '../../src/ports.js';
import { ended, errorLines, errorSeen, untilEnded } from './record.js';
import { fakeLocalStorage, fakeWindow } from './fakes.js';

const RPCS = [BNB_RPC_URL, ...BNB_RPC_ALTERNATES];
const FACTORY: Address = `0x${'fa'.repeat(20)}`;
const VAULT: Address = `0x${'5b'.repeat(20)}`;
const SENDER: Address = `0x${'51'.repeat(20)}`;
const HASH: Hex = `0x${'ab'.repeat(32)}`;
const OTHER_HASH: Hex = `0x${'cd'.repeat(32)}`;
const ID: Hex = `0x${'1d'.repeat(32)}`;
const BLOCK = 1000n;

// ---- A node ----

type Reply = { result: unknown } | { error: { code: number; message: string; data?: Hex } } | { status: number; body: string } | 'down' | 'silent';
interface Question { method: string; params: unknown[]; rpc: number }
type Node = (q: Question) => Reply;

const place = { blockNumber: numberToHex(BLOCK), blockHash: numberToHex(BLOCK, { size: 32 }), transactionIndex: '0x3' };
const log = {
  address: FACTORY, ...place, transactionHash: HASH, logIndex: '0x7', removed: false,
  topics: encodeEventTopics({ abi: [invoiceSettledEvent], args: { invoiceId: ID, payee: SENDER, token: VAULT } }),
  data: encodeAbiParameters(
    [{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint8' }, { type: 'uint64' }, { type: 'bytes32' }, { type: 'address' }, { type: 'uint64' }],
    [5n, 5n, 5n, 2, 9n, ID, VAULT, 0n],
  ),
};
const receiptOf = (hash: Hex, over: object = {}) => ({ ...place, transactionHash: hash, from: SENDER, to: FACTORY, status: '0x1', type: '0x2', gasUsed: '0x5208', cumulativeGasUsed: '0x5208', effectiveGasPrice: '0x5', contractAddress: null, logsBloom: '0x', logs: [log], ...over });
const txOf = (hash: Hex, over: object = {}) => ({ ...place, hash, from: SENDER, to: FACTORY, value: '0x0', input: '0x1234', nonce: '0x9', gas: '0x5208', gasPrice: '0x5', maxFeePerGas: '0x5', maxPriorityFeePerGas: '0x5', chainId: '0x38', type: '0x2', v: '0x0', r: '0x1', s: '0x1', ...over });
const pending = { blockNumber: null, blockHash: null, transactionIndex: null };
const blockOf = (transactions: unknown[] = [HASH]) => ({ number: place.blockNumber, hash: place.blockHash, timestamp: '0x65000000', transactions, baseFeePerGas: '0x0', difficulty: '0x2', gasLimit: '0x5', gasUsed: '0x5', size: '0x5' });
const record = encodeFunctionResult({ abi: invoiceFactoryAbi, functionName: 'invoices', result: [5n, 1000n, 1000n, 1n] });

const RESULTS: Record<string, unknown> = {
  eth_chainId: '0x38', eth_blockNumber: '0x3e8', eth_getCode: '0x5151', eth_call: record, eth_getBlockByNumber: blockOf(), eth_getTransactionByHash: txOf(HASH), eth_getTransactionReceipt: receiptOf(HASH),
  eth_getBlockReceipts: [receiptOf(HASH), receiptOf(OTHER_HASH, { status: '0x0', logs: [] })], eth_getLogs: [log],
};
const usual: Node = ({ method }) => (method in RESULTS ? { result: RESULTS[method] } : { error: { code: -32601, message: `the method ${method} does not exist` } });

let node: Node = usual;
let asked: string[] = [];
let started = 0;

async function answer(url: string | URL | Request, init?: RequestInit): Promise<Response> {
  const { id, method, params = [], ...more } = JSON.parse(String(init?.body)) as { id: number; method: string; params?: unknown[]; jsonrpc: string };
  const rpc = RPCS.findIndex((r) => new URL(r).href === new URL(String(url)).href);
  // Everything that is sent but the running number of the question.
  asked.push(`${String(Date.now() - started).padStart(6)} ms  rpc ${rpc}  ${init?.method} ${method} ${JSON.stringify(params)}${JSON.stringify([more, init?.headers]).replace('[{"jsonrpc":"2.0"},{"content-type":"application/json"}]', '')}`);
  const reply = node({ method, params, rpc });
  if (reply === 'down') throw new TypeError('fetch failed');
  if (reply === 'silent') return new Promise((_, no) => init?.signal?.addEventListener('abort', () => no(init.signal?.reason)));
  if ('status' in reply) return new Response(reply.body, { status: reply.status, headers: { 'content-type': 'text/html' } });
  return Response.json({ jsonrpc: '2.0', id, ...reply });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], now: 1_800_000_000_000 });
  vi.stubGlobal('fetch', answer);
  node = usual;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// ---- The two readers, and every question the app and the library ask ----

type Reader = Required<BnbReader> & Pick<Bnb, 'waitForTransactionReceipt'>;
const ofTheApp = (): Reader => browserPorts(fakeWindow({ localStorage: fakeLocalStorage(), navigator: {}, document: new EventTarget(), location: { origin: 'https://pay.example' } })).bnb as Reader;
const ofViem = (): Reader => createPublicClient({ chain: bsc, transport: fallback(RPCS.map((url) => http(url)), { rank: false }) }) as unknown as Reader;

const QUESTIONS: Record<keyof Reader, (r: Reader) => Promise<unknown>> = {
  getChainId: (r) => r.getChainId(),
  getCode: (r) => r.getCode({ address: FACTORY }),
  getBlock: (r) => r.getBlock({ blockNumber: BLOCK }),
  getTransaction: (r) => r.getTransaction({ hash: HASH }),
  getTransactionReceipt: (r) => r.getTransactionReceipt({ hash: HASH }),
  getBlockReceipts: (r) => r.getBlockReceipts({ blockNumber: BLOCK }),
  getLogs: (r) => r.getLogs({ address: FACTORY, event: invoiceSettledEvent, args: { invoiceId: ID }, fromBlock: BLOCK, toBlock: BLOCK }),
  readContract: (r) => r.readContract({ address: FACTORY, abi: invoiceFactoryAbi, functionName: 'invoices', args: [ID] }),
  waitForTransactionReceipt: (r) => r.waitForTransactionReceipt({ hash: HASH }),
};
const NAMES = Object.keys(QUESTIONS) as Array<keyof Reader>;

interface Run { asked: string[]; answer?: unknown; error?: unknown; lines?: string[] }
async function run(make: () => Reader, at: Node, ask: (r: Reader) => Promise<unknown>): Promise<Run> {
  node = at;
  asked = [];
  started = Date.now();
  const end = await untilEnded(ended(ask(make())));
  // A question still on its way when the work ended belongs to this run, not to the next one.
  vi.clearAllTimers();
  return 'answer' in end ? { asked, answer: end.answer } : { asked, error: errorSeen(end.error), lines: errorLines(end.error) };
}
/** Runs it with both, and gives back what is worth writing down. */
async function same(at: () => Node, ask: (r: Reader) => Promise<unknown>): Promise<Pick<Run, 'asked' | 'answer' | 'lines'>> {
  const app = await run(ofTheApp, at(), ask);
  expect(app).toEqual(await run(ofViem, at(), ask));
  expect(app.asked.length).toBeGreaterThan(0);
  const { error: _, ...rest } = app;
  return rest;
}

/** One line for each moment: which endpoints were asked what, in their order. */
function brief(lines: string[]): string[] {
  const at = new Map<string, number[]>();
  for (const line of lines) {
    const [, ms, rpc, method] = /^ *(\d+) ms  rpc (-?\d+)  POST (\w+)/.exec(line) ?? [];
    const key = `${ms} ms ${method}`;
    at.set(key, [...(at.get(key) ?? []), Number(rpc)]);
  }
  return [...at].map(([key, rpcs]) => `${key} of ${rpcs.join(' ')}`);
}

// ---- What a node can do to a question ----

const always = (reply: Reply) => (): Node => () => reply;
const NODES: Record<string, () => Node> = {
  'answers': () => usual,
  'answers with nothing': always({ result: null }),
  'answers with nonsense': always({ result: '0x' }),
  'is another chain': () => (q) => (q.method === 'eth_chainId' ? { result: '0x1' } : usual(q)),
  'is down, and the second one answers': () => (q) => (q.rpc === 0 ? 'down' : usual(q)),
  'is down, and so are all others': always('down'),
  'is down, and all come back for the third try': () => {
    let n = 0;
    return (q) => (++n <= 2 * RPCS.length ? 'down' : usual(q));
  },
  'does not answer in time': () => (q) => (q.rpc === 0 ? 'silent' : usual(q)),
  'has too much to do': always({ status: 429, body: 'slow down' }),
  'shows a page of its host': always({ status: 502, body: '<html>Bad gateway</html>' }),
  'refuses the question': always({ error: { code: -32005, message: 'limit exceeded' } }),
  'does not know the question': always({ error: { code: -32601, message: 'the method does not exist' } }),
  'finds the question wrong': always({ error: { code: -32602, message: 'invalid argument 0' } }),
  'fails inside': always({ error: { code: -32603, message: 'internal error' } }),
  'says that the call reverted': always({ error: { code: 3, message: 'execution reverted', data: encodeErrorResult({ abi: invoiceFactoryAbi, errorName: 'InvalidTerms' }) } }),
  'says that the call reverted, with a reason': always({ error: { code: -32000, message: 'execution reverted: paused' } }),
};

describe.each(Object.keys(NODES))('a node that %s', (what) => {
  test.each(NAMES.filter((n) => n !== 'waitForTransactionReceipt'))('%s', async (name) => {
    const r = await same(NODES[what] as () => Node, QUESTIONS[name]);
    // Its fields and its answer are written down once, and here only what this node makes of it.
    expect(what === 'answers' ? r : { asked: brief(r.asked), ...(r.lines ? { lines: r.lines } : { answered: r.answer !== undefined }) }).toMatchSnapshot();
  });
});

test('the same question twice at once: each action asks as often as it did', async () => {
  const times: Record<string, number> = {};
  for (const name of NAMES) times[name] = (await same(() => usual, (r) => Promise.all([QUESTIONS[name](r), QUESTIONS[name](r)]))).asked.length;
  expect(times).toMatchSnapshot();
});
test('several reads at once are not put together', async () => {
  const both = await same(() => usual, (r) => Promise.all([QUESTIONS.readContract(r), QUESTIONS.getCode(r), QUESTIONS.readContract(r)]));
  expect(both.asked).toMatchSnapshot();
});
test('many requests in one call of Multicall3', async () => {
  const results = [{ success: true, returnData: record }, { success: false, returnData: '0x' as Hex }];
  const at: Node = () => ({ result: encodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', result: results }) });
  const calls = results.map(() => ({ target: FACTORY, allowFailure: true, callData: '0x1234' as Hex }));
  expect(await same(() => at, (r) => r.readContract({ address: MULTICALL3, abi: multicall3Abi, functionName: 'aggregate3', args: [calls] }))).toMatchSnapshot();
});

describe('waiting for the receipt of a transaction', () => {
  /** Who was told what about a transaction that took the place of the one sent. */
  const wait = async (at: () => Node) => {
    const told: unknown[] = [];
    const r = await same(at, async (reader) => {
      const mine: unknown[] = [];
      const e = await ended(reader.waitForTransactionReceipt({ hash: HASH, onReplaced: (x) => mine.push(x) }));
      told.push(mine);
      if ('error' in e) throw e.error;
      return e.answer;
    });
    expect(told[0]).toEqual(told[1]);
    const lines = brief(r.asked);
    const short = lines.length > 40 ? [...lines.slice(0, 16), `… ${r.asked.length} questions in all`, ...lines.slice(-3)] : lines;
    // The app looks at these fields of a receipt, and at the reason of a replacement.
    const { status, transactionHash, blockNumber, logs } = (r.answer ?? {}) as { status?: unknown; transactionHash?: unknown; blockNumber?: unknown; logs?: unknown[] };
    const replaced = (told[0] as Array<{ reason: string; transaction: { hash: Hex } }>).map((x) => `${x.reason} by ${x.transaction.hash}`);
    return { asked: short, replaced, ...(r.lines ? { lines: r.lines } : { status, transactionHash, blockNumber, logs: logs?.length }) };
  };
  /** In no block at first, then in one after so many questions for the number of the newest block. */
  const minedAfter = (blocks: number): Node => {
    let seen = 0;
    return (q) => {
      if (q.method === 'eth_blockNumber') return { result: numberToHex(990 + ++seen) };
      if (seen > blocks) return usual(q);
      if (q.method === 'eth_getTransactionReceipt') return { result: null };
      if (q.method === 'eth_getBlockByNumber') return { result: blockOf([]) };
      return q.method === 'eth_getTransactionByHash' ? { result: txOf(HASH, pending) } : usual(q);
    };
  };
  /** Another transaction of the same sender with the same number is in the block. */
  const replacedBy = (over: object, bySender: Reply) => (): Node => (q) => {
    if (q.method === 'eth_getTransactionReceipt') return { result: q.params[0] === HASH ? null : receiptOf(OTHER_HASH) };
    if (q.method === 'eth_getTransactionByHash') return { result: txOf(HASH, pending) };
    if (q.method === 'eth_getBlockByNumber') return { result: blockOf([txOf(OTHER_HASH, over)]) };
    return q.method === 'eth_blockNumber' ? { result: '0x3e8' } : bySender;
  };
  const unknownMethod: Reply = { error: { code: -32601, message: 'the method does not exist' } };

  test.each<[string, () => Node]>([
    ['mined already', () => usual],
    ['mined and reverted', () => (q) => (q.method === 'eth_getTransactionReceipt' ? { result: receiptOf(HASH, { status: '0x0', logs: [] }) } : usual(q))],
    ['mined after three blocks', () => minedAfter(3)],
    ['paid at a higher price', replacedBy({}, unknownMethod)],
    ['cancelled', replacedBy({ to: SENDER, input: '0x' }, unknownMethod)],
    ['replaced by another one', replacedBy({ value: '0x5' }, unknownMethod)],
    ['never mined', () => (q) => (q.method === 'eth_getTransactionReceipt' ? { result: null } : q.method === 'eth_getTransactionByHash' ? { result: txOf(HASH, pending) } : q.method === 'eth_getBlockByNumber' ? { result: blockOf([]) } : usual(q))],
    ['known to nobody', () => (q) => (/^eth_getTransaction/.test(q.method) ? { result: null } : usual(q))],
    ['every node down', always('down')],
    ['every node refuses', always({ error: { code: -32005, message: 'limit exceeded' } })],
    ['the receipt cannot be read, the rest can', () => (q) => (q.method === 'eth_getTransactionReceipt' ? { error: { code: -32603, message: 'internal error' } } : usual(q))],
  ])('%s', async (_, at) => {
    expect(await wait(at)).toMatchSnapshot();
  });
});
