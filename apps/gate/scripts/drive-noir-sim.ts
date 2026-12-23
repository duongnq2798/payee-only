// Headless drive of the page in REAL MODE (no ?mock=1) at http://localhost:PORT/, with the SIMULATED Noir Wallet of
// noir-sim.ts, a SIMULATED EVM wallet, and a SIMULATED route, BNB Chain and pair of Zcash sources (R10 of
// docs/gate-feedback-6.md).
//
//   cd apps/gate && node node_modules/vite/bin/vite.js build && node node_modules/tsx/dist/cli.mjs scripts/drive-noir-sim.ts [case,case]
//
// Nothing here is a payment, and no request leaves the computer: every request of the browser to a host other than
// localhost is answered by this script or stopped, and both kinds are counted. Evidence and 56.json go to a temporary
// directory per case, written by the project's own endpoint code; nothing is written inside the project.
// Each case says how often the wallet was asked to pay and how many payments left it. Those two numbers are the point.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer, get, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { USDT_BNB, invoiceFactoryAbi, invoiceSettledEvent, scriptToAddress } from '@zecpay/core';
import { chromium, type Browser, type Page } from 'playwright-core';
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionResult, getAddress, keccak256, parseAbi, parseAbiParameters, toHex, zeroAddress, type Address, type Hex } from 'viem';
import { gateHandler, type PinReader, type Predicted } from '../server/endpoints';
import { listenOn } from '../server/loopback';
import { ANNOUNCE, NOIR_SIM_RDNS, noirSimInit, type NoirSimOptions, type NoirSimReport } from './noir-sim';

const gate = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(gate, '../..');
const artifact = resolve(root, 'contracts/out/InvoiceFactory.sol/InvoiceFactory.json');
const predicted = JSON.parse(readFileSync(resolve(root, 'contracts/deployments/predicted.json'), 'utf8')) as Predicted;
const PAYEE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'; // anvil account 1: a public address, no key used
const simAddress = (n: number) => scriptToAddress(Uint8Array.from([0x76, 0xa9, 20, ...Array.from({ length: 20 }, (_, i) => (n * 31 + i * 7) % 256), 0x88, 0xac])) as string;
// SIMULATED ids and addresses: patterns, not real transactions.
const ZEC_TX = '5a'.repeat(32);
const USDT_TX: Hex = `0x${'b7'.repeat(32)}`;
const DEPLOY_TX: Hex = `0x${'d7'.repeat(32)}`;
const SETTLE_TX: Hex = `0x${'c7'.repeat(32)}`;
const REFUND = simAddress(1);

const DECLINED = 'The wallet reports that this payment was declined, or that its window closed without an answer. Nothing was sent. You can press Pay again.';
const LOCKED = 'Noir Wallet is locked, or this page is no longer connected to it. Nothing was sent. Unlock the wallet, press Connect Noir Wallet in step 3, then press Pay again.';
const GONE = 'Noir Wallet is locked or disconnected. Unlock it and press Connect Noir Wallet.';
const ONLY_HERE = 'This page works only at http://localhost:5174/. Noir Wallet answers pages on https and on http://localhost, not this address. Nothing was started.';

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
async function until(cond: () => boolean | Promise<boolean>, what: string, ms = 30_000): Promise<void> {
  for (const end = Date.now() + ms; !(await cond()); await sleep(60)) if (Date.now() > end) throw new Error(`timed out: ${what}`);
}

// ---- the SIMULATED world outside the page ----
const usdt = parseAbi(['function balanceOf(address) view returns (uint256)', 'event Transfer(address indexed from, address indexed to, uint256 value)']);
type Terms = { token: Address; payee: Address; amount: bigint; expiry: bigint; refHash: Hex };
class World {
  code: boolean;
  /** False: the node shows no code although the deployment was mined (a node that lags). */
  codeAfterDeploy = true;
  /** What the SIMULATED EVM wallet does with the next transactions, first one first; then it signs. */
  evmAnswers: Array<{ code?: number; message: string }> = [];
  evmSends = 0;
  asked: Array<{ to: string; amount: string; fundingSource: string }> = [];
  broadcasts: Array<{ to: string; amount: string }> = [];
  /** Requests of the page to other hosts: answered here, or unknown and stopped. */
  served = new Set<string>();
  stopped: string[] = [];
  private quotes = new Map<string, { res: Record<string, unknown>; request: Record<string, string> }>();
  private paid: { deposit: string; zat: bigint; invoice: Address; amount: bigint } | null = null;
  private settled: { terms: Terms; id: Hex } | null = null;
  private t0 = Math.floor(Date.now() / 1000);
  constructor(code: 'present' | 'absent') {
    this.code = code === 'present';
  }
  report(r: NoirSimReport): void {
    if (r.kind === 'asked') return void this.asked.push(r);
    this.broadcasts.push(r);
    const q = this.quotes.get(r.to);
    if (!q) return;
    this.paid = { deposit: r.to, zat: BigInt(Math.round(Number(r.amount) * 1e8)), invoice: getAddress(q.request.recipient as string), amount: BigInt(q.request.amount as string) };
  }
  evmSend(tx: { to: string; data: Hex }): { hash?: Hex; error?: { code?: number; message: string } } {
    this.evmSends++;
    const error = this.evmAnswers.shift();
    if (error) return { error };
    if (tx.to.toLowerCase() === predicted.deployer.toLowerCase()) {
      this.code = this.codeAfterDeploy;
      return { hash: DEPLOY_TX };
    }
    const { args } = decodeFunctionData({ abi: invoiceFactoryAbi, data: tx.data });
    const t = (args as unknown as [Terms])[0];
    // The invoice id as the contract makes it.
    const id = keccak256(encodeAbiParameters(parseAbiParameters('uint256, address, address, address, uint256, uint64, bytes32'), [56n, predicted.factory as Address, t.token, t.payee, t.amount, t.expiry, t.refHash]));
    this.settled = { terms: t, id };
    return { hash: SETTLE_TX };
  }
  private route(method: string, path: string, query: URLSearchParams, body: Record<string, unknown> | null): [number, unknown] {
    if (path === '/v0/quote' && body) {
      const depositAddress = body.dry ? undefined : simAddress(100 + this.quotes.size);
      const res = {
        quote: { amountIn: '204321', amountInFormatted: '0.00204321', amountOut: body.amount, minAmountOut: body.amount, deadline: body.deadline, timeEstimate: 460, ...(depositAddress ? { depositAddress } : {}) },
        quoteRequest: body,
        timestamp: new Date().toISOString(),
      };
      if (depositAddress) this.quotes.set(depositAddress, { res, request: body as Record<string, string> });
      return [200, res];
    }
    const deposit = path === '/v0/status' ? query.get('depositAddress') : path === '/v0/deposit/submit' ? (body?.depositAddress as string) : null;
    if (!deposit) return [404, { message: 'SIMULATED route: no such path' }];
    const done = this.paid?.deposit === deposit;
    return [200, {
      status: done ? 'SUCCESS' : 'PENDING_DEPOSIT',
      updatedAt: new Date().toISOString(),
      swapDetails: { originChainTxHashes: done ? [{ hash: ZEC_TX, explorerUrl: '' }] : [], destinationChainTxHashes: done ? [{ hash: USDT_TX, explorerUrl: '' }] : [] },
      ...(this.quotes.has(deposit) ? { quoteResponse: this.quotes.get(deposit)?.res } : {}),
    }];
  }
  private log(address: string, topics: unknown, data: Hex, block: bigint, hash: Hex) {
    return { address, topics, data, blockNumber: toHex(block), blockHash: `0x${'11'.repeat(32)}`, transactionHash: hash, transactionIndex: '0x0', logIndex: '0x0', removed: false };
  }
  receipt(hash: string) {
    const make = (block: bigint, to: string, logs: unknown[]) => ({
      blockHash: `0x${'11'.repeat(32)}`, blockNumber: toHex(block), contractAddress: null, cumulativeGasUsed: '0x1', effectiveGasPrice: '0x1', from: PAYEE.toLowerCase(), gasUsed: '0x1', logs,
      logsBloom: `0x${'00'.repeat(256)}`, status: '0x1', to: to.toLowerCase(), transactionHash: hash, transactionIndex: '0x0', type: '0x0',
    });
    if (hash === DEPLOY_TX && this.evmSends > 0) return make(50_000_000n, predicted.deployer, []);
    if (hash === USDT_TX && this.paid) {
      const { invoice, amount } = this.paid;
      return make(50_000_100n, USDT_BNB, [this.log(USDT_BNB, encodeEventTopics({ abi: usdt, eventName: 'Transfer', args: { from: zeroAddress, to: invoice } }), encodeAbiParameters([{ type: 'uint256' }], [amount]), 50_000_100n, USDT_TX)]);
    }
    if (hash === SETTLE_TX && this.settled && this.paid) {
      const { terms: t, id } = this.settled;
      return make(50_000_110n, predicted.factory, [this.log(predicted.factory, encodeEventTopics({ abi: invoiceFactoryAbi, eventName: 'InvoiceSettled', args: { invoiceId: id, payee: t.payee, token: t.token } }),
        encodeAbiParameters(invoiceSettledEvent.inputs.filter((i) => !('indexed' in i && i.indexed)), [t.amount, t.amount, t.amount, 2, t.expiry, t.refHash, this.paid.invoice, 0n] as never), 50_000_110n, SETTLE_TX)]);
    }
    return null;
  }
  private call(to: string, data: Hex): Hex {
    const held = this.paid && !this.settled ? this.paid.amount : 0n;
    if (to.toLowerCase() === USDT_BNB.toLowerCase()) return encodeFunctionResult({ abi: usdt, functionName: 'balanceOf', result: held });
    if (to.toLowerCase() !== predicted.factory.toLowerCase()) return `0x${'00'.repeat(32)}`;
    const { functionName } = decodeFunctionData({ abi: invoiceFactoryAbi, data });
    const total = this.settled?.terms.amount ?? 0n;
    if (functionName === 'vaultImplementation') return encodeFunctionResult({ abi: invoiceFactoryAbi, functionName, result: predicted.vaultImplementation as Address });
    if (functionName === 'invoices') return encodeFunctionResult({ abi: invoiceFactoryAbi, functionName, result: total ? [total, 50_000_110n, 50_000_110n, 1n] : [0n, 0n, 0n, 0n] });
    if (functionName === 'statusOf') return encodeFunctionResult({ abi: invoiceFactoryAbi, functionName, result: [total ? 2 : 0, total, held] });
    throw new Error(`SIMULATED chain: unexpected call ${functionName}`);
  }
  rpc(method: string, params: unknown[]): unknown {
    if (method === 'eth_chainId') return '0x38';
    if (method === 'eth_blockNumber') return toHex(50_000_200n + BigInt(Math.floor(Date.now() / 1000) - this.t0));
    if (method === 'eth_getCode') return this.code ? '0x6080604052' : '0x';
    if (method === 'eth_call') return this.call((params[0] as { to: string }).to, (params[0] as { data: Hex }).data);
    if (method === 'eth_getTransactionReceipt') return this.receipt(params[0] as string);
    if (method === 'eth_getTransactionByHash') {
      const r = this.receipt(params[0] as string);
      return r && { blockHash: r.blockHash, blockNumber: r.blockNumber, from: r.from, gas: '0x1', gasPrice: '0x1', hash: r.transactionHash, input: '0x', nonce: '0x0', to: r.to, transactionIndex: '0x0', value: '0x0', type: '0x0', v: '0x1b', r: '0x1', s: '0x1', chainId: '0x38' };
    }
    if (method === 'eth_getBlockByNumber') return { number: params[0], timestamp: toHex(this.t0 + 60), hash: `0x${'11'.repeat(32)}`, parentHash: `0x${'10'.repeat(32)}`, transactions: [], uncles: [], gasLimit: '0x1', gasUsed: '0x1', size: '0x1', difficulty: '0x0', extraData: '0x', logsBloom: `0x${'00'.repeat(256)}`, miner: zeroAddress, mixHash: `0x${'00'.repeat(32)}`, nonce: '0x0000000000000000', receiptsRoot: `0x${'00'.repeat(32)}`, sha3Uncles: `0x${'00'.repeat(32)}`, stateRoot: `0x${'00'.repeat(32)}`, transactionsRoot: `0x${'00'.repeat(32)}` };
    if (method === 'eth_getBlockReceipts') return [USDT_TX, SETTLE_TX].map((h) => this.receipt(h)).filter((r) => r?.blockNumber === params[0]);
    if (method === 'eth_getLogs') return [SETTLE_TX].map((h) => this.receipt(h)).filter((r) => r?.blockNumber === (params[0] as { fromBlock: string }).fromBlock).flatMap((r) => r?.logs);
    throw new Error(`SIMULATED chain: unexpected ${method}`);
  }
  private zcash(host: string, path: string): [number, unknown] {
    const p = this.paid;
    const time = this.t0 + 30;
    if (/\/addresses\//.test(path)) return [200, { data: { address: REFUND, type: 'transparent', txCount: 3 }, meta: { network: 'mainnet' } }];
    if (!p || !path.includes(ZEC_TX)) return [404, null];
    if (host === 'api.blockchair.com') {
      return [200, { context: { code: 200 }, data: { [ZEC_TX]: { transaction: { hash: ZEC_TX, version: 5, input_count: 0, output_count: 1, is_coinbase: false, block_id: 3_703_000, time: new Date(time * 1000).toISOString().slice(0, 19).replace('T', ' ') }, inputs: [], outputs: [{ transaction_hash: ZEC_TX, recipient: p.deposit, value: Number(p.zat) }] } } }];
    }
    // SIMULATED bytes in the form of a version 5 transaction: no transparent input, one output to the deposit address.
    const script = depositScript(p.deposit);
    const value = Buffer.alloc(8);
    value.writeBigUInt64LE(p.zat);
    const hex = `050000800a27a726${'00'.repeat(12)}0001${value.toString('hex')}19${script}000000`;
    return [200, { data: { txid: ZEC_TX, hex, decoded: { txid: ZEC_TX, in_active_chain: true, height: 3_703_000, blocktime: time } }, meta: { network: 'mainnet' } }];
  }
  /** Status and JSON for a request of the page to another host; null for a host that is not simulated. */
  answer(method: string, u: URL, body: string | null): [number, unknown] | null {
    if (u.hostname === 'zcash-mainnet.chainsafe.dev') return [503, { error: 'SIMULATED: this source does not answer' }];
    if (!/^(1click\.chaindefuser\.com|api\.blockchair\.com|api\.zecblock\.com|bsc-.+)$/.test(u.hostname)) return null;
    const json = body ? (JSON.parse(body) as Record<string, unknown> | Array<Record<string, unknown>>) : null;
    if (u.hostname === '1click.chaindefuser.com') return this.route(method, u.pathname, u.searchParams, json as Record<string, unknown> | null);
    if (u.hostname === 'api.blockchair.com' || u.hostname === 'api.zecblock.com') return this.zcash(u.hostname, u.pathname);
    if (json) {
      const one = (q: Record<string, unknown>) => {
        try {
          return { jsonrpc: '2.0', id: q.id, result: this.rpc(q.method as string, (q.params ?? []) as unknown[]) };
        } catch (e) {
          this.stopped.push((e as Error).message);
          return { jsonrpc: '2.0', id: q.id, error: { code: -32601, message: (e as Error).message } };
        }
      };
      return [200, Array.isArray(json) ? json.map(one) : one(json)];
    }
    return null;
  }
}
/** The script of one of the SIMULATED deposit addresses: found again by its number. */
function depositScript(address: string): string {
  for (let n = 100; n < 120; n++) if (simAddress(n) === address) return `76a914${Buffer.from(Array.from({ length: 20 }, (_, i) => (n * 31 + i * 7) % 256)).toString('hex')}88ac`;
  throw new Error('not a deposit address of this script');
}

// ---- the page, served on both loopback addresses with the project's own endpoint code on temporary directories ----
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
async function servePage(world: World) {
  const tmp = mkdtempSync(join(tmpdir(), 'gate-noir-sim-'));
  const evidenceDir = join(tmp, 'evidence');
  const deployDir = join(tmp, 'deployments');
  mkdirSync(evidenceDir);
  mkdirSync(deployDir);
  cpSync(resolve(root, 'contracts/deployments/predicted.json'), join(deployDir, 'predicted.json'));
  const code = (JSON.parse(readFileSync(artifact, 'utf8')) as { bytecode: { object: string } }).bytecode.object;
  const reader: PinReader = {
    getChainId: async () => 56,
    request: async () => 'SIMULATED node of drive-noir-sim',
    getTransactionReceipt: async ({ hash }) => ({ status: 'success', to: predicted.deployer as Address, blockNumber: 50_000_000n, transactionHash: hash }),
    getTransaction: async () => ({ input: `${predicted.salt}${code.replace(/^0x/, '')}` as Hex }),
    getCode: async () => (world.code ? '0x6080' : '0x'),
    readContract: async () => predicted.vaultImplementation,
  };
  const endpoints = gateHandler({ evidenceDir, deployDir, artifact, reader });
  const dist = resolve(gate, 'dist');
  const hits: string[] = [];
  const handler: RequestListener = (req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    hits.push(`${req.method} ${path}`);
    if (path.startsWith('/__gate/')) return void endpoints(req, res, () => res.end());
    const file = join(dist, extname(path) ? path : 'index.html');
    if (!file.startsWith(dist) || !existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
  };
  const first = (await listenOn(createServer(handler), '127.0.0.1', 0)) as Server;
  const { port } = first.address() as AddressInfo;
  const second = await listenOn(createServer(handler), '::1', port);
  const entries = () => readdirSync(evidenceDir).filter((f) => f.endsWith('.json')).flatMap((f) => (JSON.parse(readFileSync(join(evidenceDir, f), 'utf8')) as { entries: Array<{ event: string; data?: Record<string, unknown> }> }).entries);
  return {
    port, hits, entries,
    entry: (event: string) => entries().filter((e) => e.event === event),
    pinned: () => existsSync(join(deployDir, '56.json')),
    async close() {
      for (const s of [first, second]) {
        s?.close();
        s?.closeAllConnections();
      }
      rmSync(tmp, { recursive: true, force: true });
    },
  };
}
const evmInit = `(() => {
  const p = { async request({ method, params }) {
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return ['${PAYEE}'];
    if (method === 'eth_chainId') return '0x38';
    if (method === 'wallet_switchEthereumChain') return null;
    if (method !== 'eth_sendTransaction') throw Object.assign(new Error('SIMULATED EVM wallet: unsupported ' + method), { code: 4200 });
    const a = await window.__simEvmSend(params[0]);
    if (a.error) throw Object.assign(new Error(a.error.message), a.error.code === undefined ? {} : { code: a.error.code });
    return a.hash;
  } };
  ${ANNOUNCE}({ uuid: 'simulated-evm', name: 'SIMULATED EVM wallet', rdns: 'simulated.evm.test', icon: '' }, p);
})()`;

let browser: Browser;
interface Case {
  p: Page;
  w: World;
  site: Awaited<ReturnType<typeof servePage>>;
  ok(what: string, yes: boolean, detail?: string): void;
  step(n: number): Promise<string>;
  press(name: string | RegExp): Promise<void>;
  sim<T = unknown>(js: string): Promise<T>;
  dialogs: string[];
}
const lines: string[] = [];
let bad = 0;
interface CaseOptions { wallet?: Partial<NoirSimOptions>; code?: 'present' | 'absent'; host?: string; query?: string }
async function runCase(name: string, o: CaseOptions, body: (c: Case) => Promise<void>): Promise<void> {
  const out: string[] = [];
  const ok = (what: string, yes: boolean, detail = '') => {
    if (!yes) bad++;
    out.push(`${yes ? 'ok ' : 'BAD'} [${name}] ${what}${detail ? `: ${detail}` : ''}`);
  };
  const w = new World(o.code ?? 'present');
  const site = await servePage(w);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    await ctx.exposeBinding('__noirSimReport', (_s, r: NoirSimReport) => w.report(r));
    await ctx.exposeBinding('__simEvmSend', (_s, tx: { to: string; data: Hex }) => w.evmSend(tx));
    await ctx.route('**/*', async (r) => {
      const u = new URL(r.request().url());
      if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return r.continue();
      const a = w.answer(r.request().method(), u, r.request().postData());
      if (!a) {
        w.stopped.push(`${r.request().method()} ${u.origin}${u.pathname} from ${r.request().frame().url().slice(0, 60)}`);
        return r.abort();
      }
      w.served.add(u.hostname);
      return r.fulfill({ status: a[0], json: a[1], headers: { 'access-control-allow-origin': '*' } });
    });
    // The clock of the page can be moved forward: Date.now() plus window.__ahead.
    await ctx.addInitScript(`(() => { const now = Date.now.bind(Date); window.__ahead = 0; Date.now = () => now() + window.__ahead; })()`);
    await ctx.addInitScript(noirSimInit({ transparent: REFUND, shielded: 'u1SIMULATEDSIMULATEDSIMULATEDSIMULATED', txid: ZEC_TX, evmAccount: '0x90F79bf6EB2c4f870365E785982E1f101E93b906', ...o.wallet }));
    await ctx.addInitScript(evmInit);
    const p = await ctx.newPage();
    p.setDefaultTimeout(30_000);
    p.setDefaultNavigationTimeout(90_000); // a busy computer starts the process of a new page late
    const dialogs: string[] = [];
    p.on('dialog', (d) => {
      dialogs.push(oneLine(d.message()));
      void d.accept();
    });
    p.on('pageerror', (e) => ok('no error of the page', false, e.message));
    await p.goto(`http://${o.host ?? 'localhost'}:${site.port}/${o.query ?? ''}`);
    await body({
      p, w, site, ok, dialogs,
      step: async (n) => oneLine(await p.locator(`#step-${n}`).innerText()),
      press: (b) => p.getByRole('button', { name: b }).first().click(),
      sim: (js) => p.evaluate(`(() => { const sim = window.__noirSim; return ${js}; })()`) as Promise<never>,
    });
    ok('no request that is not simulated', w.stopped.length === 0, w.stopped.join(', '));
  } catch (e) {
    ok('the case runs to its end', false, oneLine((e as Error).message).slice(0, 400));
  } finally {
    await ctx.close().catch(() => {});
    await site.close();
  }
  out.push(`    [${name}] payments the SIMULATED wallet was asked for: ${w.asked.length}; payments that left it: ${w.broadcasts.length}`);
  lines.push(...out);
  console.log(out.join('\n'));
}

// ---- parts of the way ----
const says = (c: Case, n: number, text: string, ms?: number) => until(async () => (await c.step(n)).includes(text), `step ${n} shows "${text.slice(0, 90)}"`, ms);
const payOn = (c: Case) => c.p.locator('#pay').isEnabled();
const locks = (c: Case) => c.p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('gate.sendlocks.v1') ?? '{}') as object).length);
const counts = (c: Case, asked: number, sent: number) => c.ok(`the wallet was asked for ${asked} payment(s) and sent ${sent}`, c.w.asked.length === asked && c.w.broadcasts.length === sent, `asked ${c.w.asked.length}, sent ${c.w.broadcasts.length}`);
async function toRequest(c: Case): Promise<void> {
  await c.p.getByLabel('Payee address (EIP-55 checksummed)').fill(PAYEE);
  await c.press('Create request');
  await says(c, 2, 'invoice address:');
}
async function toDryQuote(c: Case): Promise<void> {
  await c.press('Connect Noir Wallet');
  await says(c, 3, 'WARNING: the refund address already has public history');
  await c.p.getByLabel(/I understand that transactions/).check();
  await c.press('Indicative quote (dry: true)');
  await says(c, 5, 'Indicative quote (validated)');
}
async function toPay(c: Case): Promise<void> {
  await c.press('Create real quote (dry: false)');
  await says(c, 5, 'Real quote (validated by @zecpay/core)');
  await c.press(/Pre-flight/);
  await says(c, 6, 'max 0.0499');
  await c.p.getByLabel(/I will send/).check();
  await until(() => payOn(c), 'Pay is on');
}
async function ready(c: Case): Promise<void> {
  await says(c, 1, 'factory has code');
  await toRequest(c);
  await toDryQuote(c);
  await toPay(c);
}
const askWallet = async (c: Case) => {
  await c.p.locator('#pay').click();
  await until(() => c.sim<boolean>('sim.window !== null'), 'the window of the wallet is open');
};
async function unclear(c: Case, text: string): Promise<void> {
  await says(c, 6, text);
  await c.p.locator('#unclear').waitFor();
  c.ok(`the page says "${text.slice(0, 80)}..."`, true);
  c.ok('the send locks are kept and Pay is off', (await locks(c)) > 0 && !(await payOn(c)));
}
const criteria = async (c: Case) => (await c.p.locator('#step-9 table').last().locator('tr').allInnerTexts()).map(oneLine);

const cases: Record<string, () => Promise<void>> = {
  // The whole way of the runbook: deployment, 56.json, a decline on purpose, the payment, settle, verdict, criteria.
  whole: () =>
    runCase('whole way, decline by button first', { code: 'absent' }, async (c) => {
      await says(c, 1, 'absent');
      await toRequest(c);
      await toDryQuote(c);
      // Two wallets are announced; the one that holds BNB is picked.
      await c.p.locator('#step-1').getByLabel(/SIMULATED EVM wallet/).check();
      await c.press('Prepare deployment transaction');
      await c.p.locator('#step-1 .evm-preview').waitFor();
      await c.press('Open wallet to sign');
      await until(() => c.site.pinned(), '56.json is written', 60_000);
      await says(c, 1, 'deployed');
      c.ok('56.json was written by the endpoint code (temporary directory)', true);
      await toPay(c);
      await askWallet(c);
      const wait = oneLine(await c.p.locator('#pay-wait').innerText());
      c.ok('the waiting text shows a running time', /^Waiting for the wallet \(0:0\d\)\. Answer in the wallet window within 2 minutes: after that it closes by itself and counts as declined\./.test(wait), wait.slice(0, 40));
      c.ok('the waiting text says what to do when the side panel offers only Retry', wait.includes('If the wallet offers only Retry, close its side panel.'));
      await c.sim('sim.decline()');
      await says(c, 6, DECLINED);
      c.ok('decline by button: the text of R2, no box, no lock', (await c.p.locator('#unclear').count()) === 0 && (await locks(c)) === 0);
      await until(() => c.site.entry('pay.declined').length === 1, 'pay.declined is in the file');
      const entry = c.site.entry('pay.declined')[0]?.data;
      c.ok('entry pay.declined: code -32603, recognised by text, without the text of the wallet', entry?.providerCode === -32603 && entry.recognisedBy === 'text' && !JSON.stringify(c.site.entries()).includes('User rejected the transaction'), JSON.stringify(entry));
      c.ok('Pay is on again', await payOn(c));
      await askWallet(c);
      await c.sim('sim.approve()');
      await says(c, 6, ZEC_TX);
      await c.press('Poll now');
      await says(c, 7, 'Route status: SUCCESS');
      await c.p.getByRole('button', { name: 'Read', exact: true }).click();
      await says(c, 7, ': 1.5 ');
      await c.press('Prepare settle transaction');
      await c.p.locator('#step-8 .evm-preview').waitFor();
      await c.press('Open wallet to sign');
      await says(c, 8, 'totalPaid 1.5 of 1.5 USDT');
      await c.press(/Run verifyReceipt/);
      await says(c, 9, 'Verdict:');
      c.ok('the verdict', (await c.step(9)).includes('Paid on time from shielded funds'), /Verdict: .{0,120}/.exec(await c.step(9))?.[0]);
      const rows = await criteria(c);
      c.ok('all five criteria pass', rows.filter((r) => / pass /.test(`${r} `)).length === 5, rows.map((r) => /\b(pass|fail|pending)\b/.exec(r)?.[0]).join(' '));
      await c.press('Add criteria to the evidence log');
      await says(c, 9, 'Criteria added to the evidence log at ');
      c.ok('the page says when the criteria were added', /Criteria added to the evidence log at \d\d:\d\d:\d\d\./.test(await c.step(9)));
      c.ok('the wallet got the deposit address, the amount of the quote and "shielded"', c.w.asked[1]?.fundingSource === 'shielded' && c.w.asked[1].amount === '0.00204321');
      c.ok('hosts answered by this script', true, [...c.w.served].join(', '));
      counts(c, 2, 1);
    }),
  window: () =>
    runCase('the window closes by itself', { wallet: { approvalMs: 1200 } }, async (c) => {
      await ready(c);
      await c.p.locator('#pay').click();
      await says(c, 6, DECLINED);
      c.ok('it counts as declined: no box, no lock, Pay is on', (await c.p.locator('#unclear').count()) === 0 && (await locks(c)) === 0 && (await payOn(c)));
      counts(c, 1, 0);
      await c.sim('sim.approvalMs = 120000');
      await askWallet(c);
      await c.sim('sim.approve()');
      await says(c, 6, ZEC_TX);
      counts(c, 2, 1);
    }),
  timeout: () =>
    runCase('no answer in time, the payment goes out later', { wallet: { requestTimeoutMs: 6000, approvalMs: 5500, buildMs: 7000 } }, async (c) => {
      await ready(c);
      await askWallet(c);
      await c.sim('sim.approve()');
      await c.p.evaluate(() => void ((window as unknown as { __ahead: number }).__ahead = 361_000));
      await says(c, 6, 'The wallet should have answered by now. Reload this page: the send lock is kept, and the steps for an unclear outcome appear here.');
      c.ok('after 6 minutes on the clock of the page the second line appears', /Waiting for the wallet \(6:0\d\)/.test(await c.step(6)));
      await unclear(c, 'The wallet gave no answer within 5 minutes. It may still be building or sending this payment. If a window of the wallet for this payment is still open, or opens now, decline it. Do not send again: follow the steps below.');
      await until(() => c.w.broadcasts.length === 1, 'the payment leaves the wallet');
      await c.press('Check the route for this deposit address');
      await until(async () => (await c.step(6)).includes(ZEC_TX.slice(0, 16)), 'the route shows the id');
      await c.p.getByLabel(/Paste it/).fill(ZEC_TX);
      await c.press('Use this id');
      await says(c, 7, 'Route status: SUCCESS');
      const rows = await criteria(c);
      c.ok('the run goes on with the typed id, and criterion 1 is "fail"', /fail/.test(rows.find((r) => /^1\b/.test(r)) ?? '') && (rows.join(' ')).includes('the id was typed in: the wallet did not return it to this page'));
      counts(c, 1, 1);
    }),
  uncertain: () =>
    runCase('uncertain broadcast', {}, async (c) => {
      await ready(c);
      await askWallet(c);
      await c.sim(`sim.approve('uncertain')`);
      await unclear(c, 'The wallet reports that this payment may have been sent and that its status is not known yet. Do not send again: follow the steps below.');
      await c.p.reload();
      await c.p.locator('#unclear').waitFor();
      c.ok('after a reload the box and the lock are still there', (await locks(c)) > 0 && !(await payOn(c)));
      await Promise.all([c.p.waitForEvent('load'), c.press('Discard and start a new request')]);
      c.ok('the question before discarding names the four conditions', /only when all four are true: at least 30 minutes have passed since the attempt; the wallet has finished syncing; Activity has no entry for this payment, or shows it as Cancelled or Failed; the shielded balance has not gone down/.test(c.dialogs.at(-1) ?? ''), `${c.dialogs.length} dialog(s)`);
      counts(c, 1, 0);
    }),
  failed: () =>
    runCase('the send fails', {}, async (c) => {
      await ready(c);
      await askWallet(c);
      // Near miss: the text of a decline inside another sentence is no decline.
      await c.sim(`sim.approve('failed', 'User rejected the transaction.')`);
      await unclear(c, 'The wallet reported an error: User rejected the transaction. Do not send again before you have followed the steps below.');
      await until(() => c.site.entry('pay.error').length === 1, 'pay.error is in the file');
      c.ok('no entry pay.declined', c.site.entry('pay.declined').length === 0);
      // 125 minutes later the deadline of the request has passed. The reasons next to the buttons still name the three steps only.
      await c.p.evaluate(() => void ((window as unknown as { __ahead: number }).__ahead = 125 * 60_000));
      const steps = 'the wallet was already asked to pay this deposit address or invoice: follow the three steps in step 6.';
      await says(c, 5, `Indicative quote needs: ${steps}`);
      const five = await c.step(5);
      c.ok('after the deadline no line of an unclear run asks for a new request', five.includes(`Real quote needs: ${steps}`) && !/a new request|has passed/.test(five) && (await c.step(6)).includes(`Pay is off: ${steps}`), /Indicative quote needs: [^.]*\./.exec(five)?.[0]);
      counts(c, 1, 0);
    }),
  locked: () =>
    runCase('locked before Pay, unlocked, paid', {}, async (c) => {
      await says(c, 1, 'factory has code');
      await toRequest(c);
      await c.sim(`sim.balanceError = 'Zcash balance is unavailable. Try again after the wallet refreshes.'`);
      await toDryQuote(c);
      c.ok('a balance that cannot be read does not end the connection', (await c.step(3)).includes('The balance could not be read (Zcash balance is unavailable. Try again after the wallet refreshes') && (await c.step(3)).includes('Network: pass Zcash mainnet'));
      await until(() => c.site.entry('wallet.connected').length === 1, 'wallet.connected is in the file');
      await c.sim('sim.balanceError = null');
      await toPay(c);
      await c.sim('sim.lock()'); // accountsChanged with [], as in the source
      await c.p.locator('#pay').click();
      await says(c, 6, LOCKED);
      c.ok('locked: the text of R4, the wallet was not asked, no lock is stored', c.w.asked.length === 0 && (await locks(c)) === 0);
      c.ok('step 3 asks for the connection', (await c.step(3)).includes(GONE));
      await until(() => c.site.entry('pay.not-sent').length === 1, 'pay.not-sent is in the file');
      c.ok('entry pay.not-sent with the reason', /locked or no longer connected/.test(String(c.site.entry('pay.not-sent')[0]?.data?.reason)));
      await c.sim('sim.unlock()');
      await c.press('Connect Noir Wallet');
      await until(() => payOn(c), 'quote, pre-flight and ticks are still there: Pay is on after the new connection');
      c.ok('after the new connection Pay is on without another step', c.site.entry('quote.real.ok').length <= 1);
      // The same with accountsChanged null (the site was removed in the wallet).
      await c.sim('sim.revoke()');
      await says(c, 3, GONE);
      c.ok('accountsChanged with null: step 3 says so at once, Pay is off', !(await payOn(c)));
      await c.press('Connect Noir Wallet');
      await until(() => payOn(c), 'Pay is on after the second connection');
      await askWallet(c);
      await c.sim('sim.approve()');
      await says(c, 6, ZEC_TX);
      counts(c, 1, 1);
    }),
  building: () =>
    runCase('locked and disconnected while the payment is built', { wallet: { buildMs: 2500 } }, async (c) => {
      await ready(c);
      await askWallet(c);
      await c.sim('sim.approve()');
      await c.sim('sim.lock()');
      await c.sim('sim.revoke()');
      await says(c, 3, GONE);
      c.ok('the page goes on waiting for the payment', (await c.step(6)).includes('Waiting for the wallet (') && (await locks(c)) > 0);
      await says(c, 6, ZEC_TX);
      await until(() => c.site.entry('pay.txid').length === 1, 'pay.txid is in the file');
      const rows = await criteria(c);
      c.ok('the id is taken over as returned by the wallet (criterion 1 passes)', /pass/.test(rows.find((r) => /^1\b/.test(r)) ?? ''));
      counts(c, 1, 1);
    }),
  'locked-window': () =>
    runCase('locked while the window of the wallet is open', {}, async (c) => {
      await ready(c);
      await askWallet(c);
      await c.sim('sim.lock()');
      await says(c, 6, DECLINED);
      c.ok('it counts as declined: no lock is kept', (await locks(c)) === 0);
      await c.p.locator('#pay').click();
      await says(c, 6, LOCKED);
      counts(c, 1, 0);
    }),
  evm: () =>
    runCase('two EVM wallets, Noir among them', { code: 'absent' }, async (c) => {
      await says(c, 1, 'absent');
      const s = await c.step(1);
      c.ok('both are listed, none is picked, and the page says which one to use', s.includes('Noir Wallet') && s.includes('SIMULATED EVM wallet') && s.includes('Noir Wallet is also an EVM wallet. Use the wallet that holds your BNB.') && (await c.p.locator('#step-1 input[type=radio]:checked').count()) === 0);
      c.ok('nothing can be prepared before one is picked', await c.p.getByRole('button', { name: 'Prepare deployment transaction' }).isDisabled());
      c.ok('the text next to the button', s.includes('This asks the EVM wallet to connect and to switch to BNB Smart Chain. It costs nothing. The transaction is shown here before you sign it.'));
      await c.p.locator('#step-1').getByLabel(/SIMULATED EVM wallet/).check();
      const sign = async () => {
        await c.press('Prepare deployment transaction');
        await c.p.locator('#step-1 .evm-preview').waitFor();
        await c.press('Open wallet to sign');
      };
      c.w.evmAnswers = [{ code: 4001, message: 'SIMULATED: declined' }, { code: -32603, message: 'SIMULATED: the node did not answer' }];
      await sign();
      await says(c, 1, 'You declined in the EVM wallet. Nothing was sent.');
      c.ok('EVM wallet, code 4001', true);
      await sign();
      await says(c, 1, 'The EVM wallet reported an error: SIMULATED: the node did not answer. It may have sent the transaction all the same: look at its history before you try again.');
      c.ok('EVM wallet, another error', true);
      // R7: the transaction is mined while the node shows no code yet; the next check finds the factory.
      c.w.codeAfterDeploy = false;
      await sign();
      await until(() => c.w.evmSends === 3 && c.site.entry('deploy.txhash').length === 1, 'the hash is in the file');
      await says(c, 1, 'no code at the factory yet', 60_000);
      c.ok('56.json does not exist yet', !c.site.pinned());
      c.w.code = true;
      await c.press('Re-check');
      await until(() => c.site.pinned(), 'the check asks for 56.json by itself');
      await says(c, 1, 'wrote ');
      c.ok('R7: after Re-check 56.json is written with the hash this browser holds', true);
      c.ok('the EVM side of Noir was asked for nothing but its chain and accounts', (await c.sim<string[]>('sim.evmRequests')).every((m) => m === 'eth_chainId' || m === 'eth_accounts'));
      c.ok('EVM transactions handed to the SIMULATED EVM wallet: 3', c.w.evmSends === 3);
      counts(c, 0, 0);
    }),
  host: async () => {
    await runCase('the page at 127.0.0.1', { host: '127.0.0.1' }, async (c) => {
      await c.p.getByText(ONLY_HERE).waitFor();
      const link = `http://localhost:${c.site.port}/`;
      c.ok('only the text and the link to the same place on localhost', oneLine(await c.p.locator('body').innerText()) === `${ONLY_HERE} ${link}` && (await c.p.locator('a').getAttribute('href')) === link);
      await sleep(1500);
      c.ok('nothing stored, nothing asked for', (await c.p.evaluate(() => localStorage.length + sessionStorage.length)) === 0 && c.w.served.size === 0 && !c.site.hits.some((h) => h.includes('__gate')) && (await c.sim<string[]>('sim.requests')).length === 0, c.site.hits.join(', '));
      await c.p.goto(`http://127.0.0.1:${c.site.port}/r#v1.x`);
      c.ok('the link keeps path and hash', (await c.p.locator('a').getAttribute('href')) === `${link}r#v1.x`);
      counts(c, 0, 0);
    });
    await runCase('the simulation at 127.0.0.1', { host: '127.0.0.1', query: '?mock=1' }, async (c) => {
      await says(c, 1, 'factory has code');
      c.ok('?mock=1 stays usable there', true);
    });
  },
  serve: () => serveCases(),
};

// ---- the start command itself (vite preview), on free ports ----
async function freePort(): Promise<number> {
  const s = (await listenOn(createServer(), '127.0.0.1', 0)) as Server;
  const { port } = s.address() as AddressInfo;
  await new Promise((ok) => s.close(ok));
  return port;
}
/** `--bypass-lock`: Vite refuses a second preview of the same project, and these cases start several side by side. */
function start(port: number) {
  const proc = spawn(process.execPath, [resolve(gate, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(port), '--strictPort', '--bypass-lock'], { cwd: gate, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  proc.stdout.on('data', (d: Buffer) => (said += d.toString()));
  proc.stderr.on('data', (d: Buffer) => (said += d.toString()));
  return { proc, said: () => oneLine(said.replace(/\u001b\[\d+m/g, '')) };
}
async function serveCases(): Promise<void> {
  const out: string[] = [];
  const ok = (what: string, yes: boolean, detail = '') => {
    if (!yes) bad++;
    out.push(`${yes ? 'ok ' : 'BAD'} [start] ${what}${detail ? `: ${detail}` : ''}`);
  };
  const status = async (url: string) => fetch(url).then(async (r) => `${r.status} ${(await r.text()).includes('<div id="root">') ? 'page' : 'other'}`, (e: Error) => e.message);
  /** The local endpoint through [::1], asked as the page at localhost asks it. */
  const endpoint = (port: number) => new Promise<number>((done, no) => void get({ host: '::1', port, path: '/__gate/deployment', headers: { host: `localhost:${port}`, 'x-gate': '1' } }, (r) => done(r.resume().statusCode ?? 0)).on('error', no));
  const busy = async (host: string, shown: string) => {
    const port = await freePort();
    const other = (await listenOn(createServer((_q, r) => r.end('another program')), host, port)) as Server;
    const s = start(port);
    await until(() => s.proc.exitCode !== null, 'the start ends', 60_000).catch(() => s.proc.kill());
    ok(`port in use on ${shown}: exit code 1, the text, no address announced`, s.proc.exitCode === 1 && s.said() === `Port ${port} is already in use on ${shown}. Stop the program that uses it, then start again.`, s.said());
    other.close();
  };
  const both = async (wildcard: string | null) => {
    const port = await freePort();
    const other = wildcard === null ? null : await new Promise<Server>((done, no) => { const x = createServer((_q, r) => r.end('another program')); x.once('error', no); x.listen({ host: wildcard, port, ipv6Only: wildcard === '::' }, () => done(x)); });
    const s = start(port);
    try {
      await until(() => /http:/.test(s.said()) || s.proc.exitCode !== null, 'the start names its address', 60_000);
      if (s.proc.exitCode !== null) throw new Error(`the start ended: ${s.said()}`);
      const [a, b, c] = [await status(`http://127.0.0.1:${port}/`), await status(`http://[::1]:${port}/`), await endpoint(port)];
      ok(`${wildcard === null ? 'both loopback addresses answer' : `another program listens on ${wildcard}: the start goes on and both loopback addresses are the page`}`, a === '200 page' && b === a && c === 200, `127.0.0.1 ${a}, [::1] ${b}, endpoint on [::1] ${c}`);
      ok('the start prints http://localhost:PORT/ and no other address', s.said().includes(`http://localhost:${port}/`) && (s.said().match(/https?:\/\//g) ?? []).length === 1, s.said());
    } finally {
      s.proc.kill();
      other?.close();
    }
  };
  await Promise.all([busy('::1', '[::1]'), busy('127.0.0.1', '127.0.0.1'), both(null), both('0.0.0.0'), both('::')].map((x) => x.catch((e: Error) => ok('the case runs to its end', false, e.message))));
  // An address this computer does not have stands for "no IPv6 loopback" (a documentation address, RFC 3849).
  ok('an address the computer does not have gives no listener and no error', (await listenOn(createServer(), '2001:db8::1', await freePort())) === null);
  lines.push(...out);
  console.log(out.join('\n'));
}

// ---- run ----
const t = Date.now();
const names = process.argv[2]?.split(',') ?? Object.keys(cases);
browser = await chromium.launch({ executablePath: resolve(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe'), headless: true, args: ['--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] });
try {
  await Promise.all(names.map((n) => (cases[n] ?? (async () => { throw new Error(`no case ${n}`); }))()));
} finally {
  await browser.close();
}
console.log(`\nSIMULATED wallet ${NOIR_SIM_RDNS}: ${lines.filter((l) => l.startsWith('ok')).length} ok, ${bad} BAD, ${Math.round((Date.now() - t) / 1000)} s${names.length === Object.keys(cases).length ? '' : ' (PARTIAL)'}`);
process.exitCode = bad ? 1 : 0;
