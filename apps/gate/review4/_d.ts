// REVIEW 4 HELPER (independent verifier of fix round 3b). It reuses the helpers of reviews 2 and 3 without changing them.
// Everything these scripts drive is SIMULATED: no wallet extension, no key, no real quote, no real transaction.
//
// NO script of review 4 lets a write reach the served endpoints. The two local write endpoints (/__gate/evidence and
// POST /__gate/deployment) are answered INSIDE THE PAGE by an injected script, so such a request never exists on the
// network. (Round 3b found that a request which is only held by a route handler of the test is let through to the
// real endpoint when its page is closed; a request that never leaves the page cannot do that.) As a second barrier
// every POST to /__gate/ and every request to a host other than localhost is aborted at the browser.
//
// REAL-MODE pages (no ?mock) are driven with a SIMULATED Noir provider, a SIMULATED EVM wallet (EIP-6963), a SIMULATED
// route and a SIMULATED BNB Chain, all answered inside the page (the method of review3/real-attack.ts). Nothing leaves
// this machine: not a dry quote, not an RPC read. The "transaction id" and the "transaction hash" they return are the
// constants a1a1...a1 and d4d4...d4 of src/mock.ts; they are not real.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toFunctionSelector } from 'viem';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import { GATE, newPage } from '../review3/_c';

export * from '../review3/_c';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const evidenceNames = (): string => readdirSync(resolve(root, 'evidence/g1')).sort().join(',');
export const deploymentNames = (): string => readdirSync(resolve(root, 'contracts/deployments')).sort().join(',');
const predicted = JSON.parse(readFileSync(resolve(root, 'contracts/deployments/predicted.json'), 'utf8')) as { factory: string; vaultImplementation: string; deployer: string };

export const SIM_T = 't1Jw86jw3LnYi49i7qW1f1zCuem7tZX1BEJ'; // public throwaway address from spike evidence (as in src/mock.ts)
export const SIM_DEPOSIT = 't1QB647tKsHkF5Y3L4eJyYuNz3TrSFmxPsM'; // public test address of scripts/synthetic-link.ts
export const SIM_TXID = 'a1'.repeat(32); // src/mock.ts MOCK_ZEC_TXID: SIMULATED, not a real id
export const SIM_DEPLOY_TX = `0x${'d4'.repeat(32)}`; // src/mock.ts MOCK_DEPLOY_TX: SIMULATED, not a real hash
export const SIM_EVM_ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'; // anvil account 1: a public address, no key used

/** The evidence endpoint, answered inside the page. `r4.ev.mode` and `r4.ev.rule` decide what it answers. */
const EVIDENCE = `
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  // mode: what every post gets.  rule: { on: '<last event of the post>' | '*', what, times } overrides it "times" times.
  // what: ok | fail (HTTP 500) | http409 | refuse (no server: fetch rejects) | nofile (200 without a file name) |
  //       nojson (200, not JSON) | hang (no answer until r4.ev.release() is called; then r4.ev.afterHang applies)
  r4.ev = { mode: 'ok', rule: null, afterHang: 'ok', posts: [], release: null };
  async function evidencePost(text) {
    const body = JSON.parse(text);
    const events = body.log.entries.map((e) => e.event);
    // For the remote-text test: how many texts (keys and values) of the posted log hold a control or direction
    // character, and the longest run of a test tag (two letters, a digit, a hyphen, repeated) in any of them.
    let marked = 0, longest = 0;
    const walk = (v) => {
      if (typeof v === 'string') {
        if (/[\\u0000-\\u0008\\u000b-\\u001f\\u007f\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]/.test(v)) marked++;
        for (const m of v.matchAll(/(?:[A-Z]{2}[0-9]-)+/g)) longest = Math.max(longest, m[0].length);
      } else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { walk(k); walk(x); }
    };
    walk(body);
    const post = { n: r4.ev.posts.length + 1, last: events.at(-1), events, simulated: body.simulated, logMode: body.log.mode, logSimulated: body.log.simulated, runId: body.runId, outcome: 'pending', atStart: r4.probe(), marked, longest };
    r4.ev.posts.push(post);
    let what = r4.ev.mode;
    const r = r4.ev.rule;
    if (r && r.times > 0 && (r.on === '*' || r.on === post.last)) { r.times--; what = r.what; }
    if (what === 'hang') { post.outcome = 'held'; await new Promise((ok) => (r4.ev.release = ok)); what = r4.ev.afterHang; }
    post.outcome = what;
    post.atAnswer = r4.probe();
    if (what === 'fail') return json({ error: 'SIMULATED disk failure (review 4)' }, 500);
    if (what === 'http409') return json({ error: 'SIMULATED: the file holds another or a longer log; it is not replaced' }, 409);
    if (what === 'refuse') throw new TypeError('Failed to fetch');
    if (what === 'nofile') return json({});
    if (what === 'nojson') return new Response('<html>SIMULATED answer that is not JSON</html>', { status: 200 });
    return json({ file: '(answered inside the page by review 4, never written) ' + (body.simulated ? 'sim-' : '') + 'run-' + body.runId + '.json' });
  }
`;

/** Init script for a MOCK page (?mock=1): only the local write endpoints are answered inside the page. */
export const MOCK_INIT = `(() => {
  const r4 = (window.__r4 = { deployPosts: [] });
  r4.probe = () => { const m = window.__gateMock; return m ? { wallet: m.walletCalls(), evm: m.evmCalls(), realQuotes: m.quoteCalls().real, dryQuotes: m.quoteCalls().dry } : null; };
  ${EVIDENCE}
  const real = window.fetch.bind(window);
  window.fetch = async (u, o = {}) => {
    const url = String(typeof u === 'string' ? u : u.url);
    const method = String(o.method ?? 'GET').toUpperCase();
    if (url.includes('/__gate/evidence')) return evidencePost(String(o.body));
    if (url.includes('/__gate/') && method === 'POST') { r4.deployPosts.push(String(o.body)); return json({ error: 'answered inside the page by review 4: not forwarded' }, 400); }
    return real(u, o);
  };
})()`;

export interface RealSim {
  /** SIMULATED Noir provider; false leaves the page without a wallet. */
  noir?: boolean | { version?: unknown; accounts?: unknown; balance?: unknown; max?: unknown };
  /** SIMULATED EVM wallet announced by EIP-6963; false announces none. */
  evm?: boolean | { name?: string; rdns?: string };
  /** What the SIMULATED chain says about the factory when nothing is stored yet under r4sim.code. */
  code?: 'present' | 'absent';
}
/**
 * Init script for a REAL-MODE page. Everything outside the page is SIMULATED and answered here. Switches are fields of
 * window.__r4 (per tab); the state of the SIMULATED chain is kept in localStorage (r4sim.code, r4sim.receipt) so that
 * every tab of the context sees the same chain.
 */
export function realInit(cfg: RealSim = {}): string {
  const CFG = {
    impl: predicted.vaultImplementation,
    deployer: predicted.deployer,
    selVault: toFunctionSelector('function vaultImplementation()'),
    T: SIM_T,
    deposit: SIM_DEPOSIT,
    txid: SIM_TXID,
    deployTx: SIM_DEPLOY_TX,
    account: SIM_EVM_ACCOUNT,
    noir: cfg.noir ?? true,
    evm: cfg.evm ?? false,
    code: cfg.code ?? 'present',
  };
  return `(() => {
  const CFG = ${JSON.stringify(CFG)};
  const r4 = (window.__r4 = { deployPosts: [], pinAnswer: null, other: [] });
  if (localStorage.getItem('r4sim.code') === null) localStorage.setItem('r4sim.code', CFG.code);
  const nc = typeof CFG.noir === 'object' ? CFG.noir : {};
  r4.noir = { requests: [], sendCalls: 0, sendArgs: [], atSend: [], maxCalls: 0, send: 'txid', sendValue: null, sendText: '', hold: false, release: null, errorOn: {},
    accounts: nc.accounts ?? { transparent: CFG.T, shielded: 'u1SIMULATEDSIMULATEDSIMULATEDSIMULATED' }, balance: nc.balance ?? { transparent: '0', shielded: '0.05' }, max: nc.max ?? { maxAmount: '0.0499', fee: '0.0001' } };
  r4.evm = { requests: [], sendCalls: 0, sendParams: [], atSend: [], hold: false, release: null, result: CFG.deployTx, codeAfterSend: false, errorOn: {} };
  r4.route = { calls: [], quote: null, quotePatch: null, status: null, lastQuote: undefined };
  r4.rpc = { calls: [], error: null };
  r4.zcash = null;
  r4.probe = () => ({ noirSend: r4.noir.sendCalls, evmSend: r4.evm.sendCalls, realQuotes: r4.route.calls.filter((c) => c === 'POST /v0/quote dry=false').length, submits: r4.route.calls.filter((c) => c.startsWith('POST /v0/deposit/submit')).length, pinPosts: r4.deployPosts.length });
  ${EVIDENCE}
  const written = () => r4.ev.posts.map((p) => p.last + ':' + p.outcome);
  const fail = (spec) => Object.assign(new Error(spec.message), spec.code === undefined ? {} : { code: spec.code });

  if (CFG.noir) {
    const provider = {
      on() {},
      removeListener() {},
      async request({ method, params }) {
        const n = r4.noir;
        n.requests.push(method);
        if (n.errorOn[method]) throw fail(n.errorOn[method]);
        if (method === 'zcash_requestAccounts' || method === 'zcash_getAccounts') return n.accounts;
        if (method === 'zcash_getBalance') return n.balance;
        if (method === 'zcash_getMaxTransfer') { n.maxCalls++; return n.max; }
        if (method === 'zcash_sendTransaction') {
          n.sendCalls++;
          n.sendArgs.push(params[0]);
          n.atSend.push({ evidence: written(), locks: localStorage.getItem('gate.sendlocks.v1') });
          if (n.hold) await new Promise((r) => (n.release = r));
          else await new Promise((r) => setTimeout(r, 150));
          if (n.send === 'reject4001') throw Object.assign(new Error('SIMULATED: declined'), { code: 4001 });
          if (n.send === 'reject5000') throw Object.assign(new Error('SIMULATED: a rejection with code 5000'), { code: 5000 });
          if (n.send === 'error') throw new Error('SIMULATED: the wallet window closed');
          if (n.send === 'text') throw new Error(n.sendText);
          if (n.send === 'value') return n.sendValue;
          return CFG.txid;
        }
        throw Object.assign(new Error('SIMULATED: unsupported ' + method), { code: 4200 });
      },
    };
    window.noirwallet = { isNoirWallet: true, version: 'version' in nc ? nc.version : 'SIMULATED-0', zcash: provider };
  }

  if (CFG.evm) {
    const ec = typeof CFG.evm === 'object' ? CFG.evm : {};
    const provider = {
      async request({ method, params }) {
        const e = r4.evm;
        e.requests.push(method);
        if (e.errorOn[method]) throw fail(e.errorOn[method]);
        if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [CFG.account];
        if (method === 'eth_chainId') return '0x38';
        if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') return null;
        if (method === 'eth_sendTransaction') {
          e.sendCalls++;
          e.sendParams.push(params[0]);
          // Counted across reloads and tabs of the context: every transaction the SIMULATED EVM wallet was handed.
          localStorage.setItem('r4sim.evmSends', String(Number(localStorage.getItem('r4sim.evmSends') ?? '0') + 1));
          e.atSend.push({ evidence: written(), note: localStorage.getItem('gate.deploysent.v1') });
          if (e.hold) await new Promise((r) => (e.release = r));
          if (e.codeAfterSend) localStorage.setItem('r4sim.code', 'present');
          return e.result;
        }
        throw Object.assign(new Error('SIMULATED EVM wallet: unsupported ' + method), { code: 4200 });
      },
    };
    const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: { uuid: 'r4-simulated-evm', name: ec.name ?? 'SIMULATED EVM wallet (review 4)', rdns: ec.rdns ?? 'test.simulated.review4', icon: '' }, provider } }));
    window.addEventListener('eip6963:requestProvider', announce);
  }

  const word = (hex) => '0x' + String(hex).replace(/^0x/, '').padStart(64, '0');
  const BLOCK = '0x2faf000';
  const receipt = (hash, mode) => ({ blockHash: '0x' + '11'.repeat(32), blockNumber: BLOCK, contractAddress: null, cumulativeGasUsed: '0x1', effectiveGasPrice: '0x1', from: CFG.account.toLowerCase(), gasUsed: '0x1', logs: [], logsBloom: '0x' + '00'.repeat(256), status: mode === 'success' ? '0x1' : '0x0', to: CFG.deployer.toLowerCase(), transactionHash: hash, transactionIndex: '0x0', type: '0x0' });
  const tx = (hash) => ({ blockHash: '0x' + '11'.repeat(32), blockNumber: BLOCK, from: CFG.account.toLowerCase(), gas: '0x1', gasPrice: '0x1', hash, input: '0x', nonce: '0x0', to: CFG.deployer.toLowerCase(), transactionIndex: '0x0', value: '0x0', type: '0x0', v: '0x1b', r: '0x1', s: '0x1', chainId: '0x38' });
  const rpc = (q) => {
    r4.rpc.calls.push(q.method);
    const mined = localStorage.getItem('r4sim.receipt');
    if (q.method === 'eth_chainId') return '0x38';
    if (q.method === 'eth_getCode') return localStorage.getItem('r4sim.code') === 'present' ? '0x6080604052' : '0x';
    if (q.method === 'eth_blockNumber') return '0x' + (50000000 + (Math.floor(Date.now() / 1000) % 1000000)).toString(16);
    if (q.method === 'eth_call') {
      const data = String(q.params[0].data);
      if (data.startsWith(CFG.selVault)) return word(CFG.impl);
      // balanceOf(address): what the SIMULATED token says the invoice address holds (r4sim.balance, in base units).
      if (data.startsWith('0x70a08231')) return word(BigInt(localStorage.getItem('r4sim.balance') ?? '0').toString(16));
      return '0x' + '00'.repeat(128);
    }
    if (q.method === 'eth_getTransactionReceipt') return mined === 'success' || mined === 'reverted' ? receipt(q.params[0], mined) : null;
    if (q.method === 'eth_getTransactionByHash') return mined === 'success' || mined === 'reverted' ? tx(q.params[0]) : null;
    return null;
  };

  const real = window.fetch.bind(window);
  window.fetch = async (u, o = {}) => {
    const url = String(typeof u === 'string' ? u : u.url);
    const method = String(o.method ?? 'GET').toUpperCase();
    if (url.includes('/__gate/evidence')) return evidencePost(String(o.body));
    if (url.includes('/__gate/') && method === 'POST') {
      r4.deployPosts.push({ body: String(o.body), evidence: written() });
      const a = r4.pinAnswer ?? { status: 400, body: { error: 'answered inside the page by review 4: not forwarded' } };
      return json(a.body, a.status);
    }
    if (url.startsWith('/') || url.startsWith(location.origin)) return real(u, o);
    const at = new URL(url);
    if (at.hostname === '1click.chaindefuser.com') {
      const body = o.body ? JSON.parse(o.body) : null;
      r4.route.calls.push(method + ' ' + at.pathname + (body && 'dry' in body ? ' dry=' + body.dry : ''));
      if (at.pathname === '/v0/quote') {
        if (r4.route.quote) return typeof r4.route.quote.text === 'string' ? new Response(r4.route.quote.text, { status: r4.route.quote.status }) : json(r4.route.quote.body, r4.route.quote.status);
        const res = { quote: { amountIn: '204321', amountInFormatted: '0.00204321', amountOut: body.amount, minAmountOut: body.amount, deadline: body.deadline, timeEstimate: 460, ...(body.dry ? {} : { depositAddress: CFG.deposit }) }, quoteRequest: { ...body }, timestamp: new Date().toISOString() };
        const patch = r4.route.quotePatch;
        if (patch) { Object.assign(res.quote, patch.quote ?? {}); Object.assign(res.quoteRequest, patch.quoteRequest ?? {}); Object.assign(res, patch.top ?? {}); }
        if (!body.dry) r4.route.lastQuote = res;
        return json(res);
      }
      if (at.pathname === '/v0/status' || at.pathname === '/v0/deposit/submit') {
        if (r4.route.status) return typeof r4.route.status.text === 'string' ? new Response(r4.route.status.text, { status: r4.route.status.status ?? 200 }) : json(r4.route.status.body, r4.route.status.status ?? 200);
        return json({ status: 'PENDING_DEPOSIT', swapDetails: { originChainTxHashes: [], destinationChainTxHashes: [] }, ...(r4.route.lastQuote ? { quoteResponse: r4.route.lastQuote } : {}) });
      }
      return json({ message: 'SIMULATED route: no such path' }, 404);
    }
    if (/bsc-dataseed|defibit|ninicoin|publicnode/.test(at.hostname)) {
      const b = JSON.parse(o.body);
      const one = (q) => (r4.rpc.error ? { jsonrpc: '2.0', id: q.id, error: r4.rpc.error } : { jsonrpc: '2.0', id: q.id, result: rpc(q) });
      return json(Array.isArray(b) ? b.map(one) : one(b));
    }
    if (r4.zcash && /zecblock|blockchair|chainsafe/.test(at.hostname)) return typeof r4.zcash.text === 'string' ? new Response(r4.zcash.text, { status: r4.zcash.status ?? 200 }) : json(r4.zcash.body, r4.zcash.status ?? 200);
    r4.other.push(at.hostname);
    return json({ error: 'SIMULATED: service not reachable' }, 503);
  };
})()`;
}

export interface Guarded {
  ctx: BrowserContext;
  /** Requests the second barrier had to stop (0 means the page-side simulation caught everything). */
  aborted(): string[];
}
/** A context whose pages can reach localhost only, and cannot POST to the local write endpoints. */
export async function guarded(browser: Browser, init: string): Promise<Guarded> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const aborted: string[] = [];
  await ctx.route('**/*', (r) => {
    const u = new URL(r.request().url());
    // R1 (docs/gate-feedback-6.md): the page is opened at localhost.
    if (u.hostname === 'localhost' && !(u.pathname.startsWith('/__gate/') && r.request().method() === 'POST')) return r.continue();
    aborted.push(`${r.request().method()} ${u.hostname}${u.pathname}`);
    return r.abort();
  });
  await ctx.addInitScript(init);
  return { ctx, aborted: () => aborted };
}
export async function openPage(g: Guarded, label: string, url: string): Promise<Page> {
  const p = await newPage(g.ctx, label);
  await p.goto(url);
  return p;
}
export const REAL_URL = `${GATE}/`;
/** Evaluate an expression in the page with `r4` bound to the simulation's switches and records. */
export const r4 = <T>(p: Page, js: string) => p.evaluate(`(() => { const r4 = window.__r4; return ${js}; })()`) as Promise<T>;
export interface Post {
  n: number;
  last: string;
  events: string[];
  simulated: unknown;
  logMode: unknown;
  logSimulated: unknown;
  runId: string;
  outcome: string;
  atStart: Record<string, number> | null;
  atAnswer?: Record<string, number> | null;
  /** Texts of the posted log that hold a control or direction character. */
  marked: number;
  /** Longest run of a repeated test tag in any text of the posted log. */
  longest: number;
}
export const posts = (p: Page) => r4<Post[]>(p, 'r4.ev.posts');
export const body = async (p: Page) => (await p.locator('body').innerText()).replace(/\s+/g, ' ');
export const stepText = async (p: Page, n: number) => (await p.locator(`#step-${n}`).innerText()).replace(/\s+/g, ' ');
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Wait until a condition holds. */
export async function until(cond: () => boolean | Promise<boolean>, what: string, ms = 15000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await sleep(100);
  }
}
