// Rehearses the whole sale on a LOCAL copy of BNB Chain, in a real browser: good path and bad paths.
//
//   pnpm --filter @payeeonly/example-locked-sale rehearse      (first `forge build` in contracts/)
//
// Real here: the contracts' code, the state of BNB Chain that anvil copies (read-only), the page. SIMULATED: both wallets,
// the route, everything on Zcash, and the USDT, which come from a storage write. No key is used: anvil sends for
// addresses nobody holds. Nothing is sent to a public network. Output: run/rehearsal/.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as httpServer, type Server } from 'node:http';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CREATE2_DEPLOYER, FACTORY_DEPLOY_SALT, SANCTIONS_ORACLE, USDT_BNB, encodePayLink, invoiceAddress, invoiceFactoryAbi, invoiceId, isSanctioned, toContractTerms, type Terms } from '@zecpay/core';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { build, preview } from 'vite';
import { concat, createTestClient, encodeAbiParameters, erc20Abi, formatEther, getAddress, http, keccak256, parseEther, parseUnits, publicActions, toBytes, toHex, walletActions, type Address, type Hex, type PublicClient } from 'viem';
import { bsc } from 'viem/chains';
import { ANNOUNCE } from '../../../../apps/gate/scripts/noir-sim.ts';
import { approveItem, deployItem, deploySale, handOver, itemAddress, nextExpiry, openSale, readFacts, stageOf, termsFor, DEPLOYMENT, FACTORY, GRACE, PRICE, SALE, type Call } from '../src/chain.ts';

const here = dirname(fileURLToPath(import.meta.url));
const run = resolve(here, '..');
const out = resolve(run, 'rehearsal');
const NODE_PORT = 8571;
const COPY_PORT = 8570;
const PAGE_PORT = 5186;
const FORK_URL = 'https://bsc-dataseed.bnbchain.org';

/** Addresses that come from a hash of a text: nobody has a key for them. */
const nobody = (name: string): Address => getAddress(`0x${keccak256(toBytes(`locked sale rehearsal: ${name}`)).slice(26)}`);
const SELLER = nobody('seller');
const BUYER = nobody('buyer');
const STRANGER = nobody('stranger');
const BRIDGE = nobody('bridge');

const lines: string[] = [];
const say = (t: string): void => {
  lines.push(t);
  console.log(t);
};
let checks = 0;
function ok(yes: boolean, what: string): void {
  if (!yes) throw new Error(`FAILED: ${what}`);
  checks++;
  say(`  ok  ${what}`);
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(what: string, f: () => Promise<boolean>, ms = 90_000): Promise<void> {
  for (const end = Date.now() + ms; ; await sleep(150)) {
    if (await f().catch(() => false)) return;
    if (Date.now() > end) throw new Error(`TIMED OUT: ${what}`);
  }
}
const portFree = (port: number): Promise<boolean> =>
  new Promise((done) => {
    const s = createServer();
    s.once('error', () => done(false));
    s.listen(port, '127.0.0.1', () => s.close(() => done(true)));
  });

// ---- The local chain ----

const node = createTestClient({ chain: bsc, mode: 'anvil', transport: http(`http://127.0.0.1:${NODE_PORT}`, { timeout: 60_000 }) }).extend(publicActions).extend(walletActions);
const reader = node as unknown as PublicClient;
const gas: Record<string, bigint> = {};

async function send(from: Address, call: Call, name?: string): Promise<Hex> {
  const hash = await node.sendTransaction({ account: from, chain: bsc, ...call });
  const r = await node.waitForTransactionReceipt({ hash, pollingInterval: 200 });
  if (r.status !== 'success') throw new Error(`a transaction of the rehearsal reverted (${name ?? 'no name'})`);
  if (name) gas[name] = r.gasUsed;
  return hash;
}
/** USDT from nothing, on this local chain only, sent as a normal transfer so that a Transfer event exists. */
async function arrive(terms: Terms, amount: bigint): Promise<Hex> {
  const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [BRIDGE, 1n]));
  await node.setStorageAt({ address: USDT_BNB, index: slot, value: toHex(amount, { size: 32 }) });
  const hash = await node.writeContract({ account: BRIDGE, chain: bsc, address: USDT_BNB, abi: erc20Abi, functionName: 'transfer', args: [invoiceAddress(terms, DEPLOYMENT), amount] });
  await node.waitForTransactionReceipt({ hash, pollingInterval: 200 });
  return hash;
}
const settle = (terms: Terms) => node.writeContract({ account: STRANGER, chain: bsc, address: FACTORY, abi: invoiceFactoryAbi, functionName: 'settle', args: [toContractTerms(terms)] }).then((hash) => node.waitForTransactionReceipt({ hash, pollingInterval: 200 }));
const now = async (): Promise<number> => Number((await node.getBlock()).timestamp);
const item = itemAddress(SELLER, 1);

/** Sends everything up to an open sale without the page. */
async function openedByScript(): Promise<Terms> {
  await send(SELLER, deploySale(), 'deploy-sale');
  await send(SELLER, deployItem(SELLER, 1), 'deploy-item');
  await send(SELLER, approveItem(item), 'approve');
  const terms = termsFor({ seller: SELLER, item, expiry: nextExpiry(await now()), simulated: true });
  await send(SELLER, openSale(item, BUYER, terms), 'open');
  return terms;
}

/**
 * Public nodes keep the state of a block for a minute or two, a rehearsal takes longer. anvil therefore reads through
 * this server, which remembers every answer: the copied block never changes. Reads only; it passes nothing else on.
 */
function rememberingReader(): Promise<Server> {
  const known = new Map<string, unknown>();
  type Ask = { id: unknown; method: string; params?: unknown };
  const one = async (q: Ask): Promise<unknown> => {
    const key = JSON.stringify([q.method, q.params]);
    if (/send|sign/i.test(q.method)) return { jsonrpc: '2.0', id: q.id, error: { code: -32601, message: 'reads only' } };
    if (!known.has(key)) {
      const a = (await (await fetch(FORK_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...q, jsonrpc: '2.0' }) })).json()) as { result?: unknown; error?: unknown };
      if (a.result === undefined || a.result === null) return { ...a, id: q.id };
      known.set(key, a.result);
    }
    return { jsonrpc: '2.0', id: q.id, result: known.get(key) };
  };
  const server = httpServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      void (async () => {
        const q = JSON.parse(body) as Ask | Ask[];
        return Array.isArray(q) ? Promise.all(q.map(one)) : one(q);
      })().then(
        (a) => res.setHeader('content-type', 'application/json').end(JSON.stringify(a)),
        () => res.writeHead(502).end(),
      );
    });
  });
  return new Promise((done) => server.listen(COPY_PORT, '127.0.0.1', () => done(server)));
}

/** One pass over everything, while the public node still knows the block. It also measures the gas. */
async function warmUp(): Promise<void> {
  const base = await node.snapshot();
  const terms = await openedByScript();
  await arrive(terms, PRICE);
  await Promise.all([isSanctioned(reader, SELLER), isSanctioned(reader, invoiceAddress(terms, DEPLOYMENT)), node.getCode({ address: SANCTIONS_ORACLE }), node.getCode({ address: BUYER })]);
  await readFacts(reader, { seller: SELLER, n: 1, simulated: true });
  const paid = await node.snapshot();
  await send(SELLER, handOver(invoiceId(terms, FACTORY)), 'hand-over, settles as well');
  await node.revert({ id: paid });
  await settle(terms);
  await send(SELLER, handOver(invoiceId(terms, FACTORY)), 'hand-over, settled before');
  await node.revert({ id: base });
}

// ---- The simulated wallet of the seller ----

type Mode = 'approve' | 'decline' | 'answer-lost' | 'hold';
class Wallet {
  mode: Mode = 'approve';
  chain = 56;
  switches = true;
  account: Address = SELLER;
  /** Times the wallet was asked to sign, and transactions that went out. */
  asked = 0;
  sent: Hex[] = [];
  private held: Array<(m: Mode) => void> = [];
  letGo(m: Mode): void {
    for (const f of this.held.splice(0)) f(m);
  }
  async answer(method: string, params: unknown[]): Promise<unknown> {
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [this.account];
    if (method === 'eth_chainId') return toHex(this.chain);
    if (method === 'wallet_switchEthereumChain') {
      if (!this.switches) throw { code: 4001, message: 'User rejected the request.' };
      this.chain = Number((params[0] as { chainId: Hex }).chainId);
      return null;
    }
    if (method !== 'eth_sendTransaction') throw { code: -32601, message: `not part of the simulated wallet: ${method}` };
    this.asked++;
    const mode = this.mode === 'hold' ? await new Promise<Mode>((r) => this.held.push(r)) : this.mode;
    if (mode === 'decline') throw { code: 4001, message: 'User rejected the request.' };
    const tx = params[0] as { from: Address; to: Address; data: Hex; value?: Hex };
    if (this.chain !== 56 || BigInt(tx.value ?? '0x0') !== 0n || tx.from.toLowerCase() !== this.account.toLowerCase()) throw { code: -32000, message: 'the simulated wallet refuses this transaction' };
    const hash = await node.sendTransaction({ account: tx.from, chain: bsc, to: tx.to, data: tx.data });
    this.sent.push(hash);
    if (mode === 'answer-lost') throw { code: -32603, message: 'connection to the wallet lost' };
    return hash;
  }
}

async function browserWith(browser: Browser, wallet: Wallet): Promise<BrowserContext> {
  const context = await browser.newContext({ viewport: { width: 1100, height: 1000 } });
  await context.exposeBinding('__simulatedWallet', async (_s, method: string, params: unknown[]) => {
    try {
      return { result: await wallet.answer(method, params ?? []) };
    } catch (e) {
      const x = e as { code?: number; message?: string };
      return { error: { code: x.code ?? -32603, message: String(x.message).split('\n')[0] } };
    }
  });
  await context.addInitScript(`(${ANNOUNCE})({ uuid: '00000000-0000-4000-8000-000000000001', name: 'SIMULATED wallet', rdns: 'rehearsal.invalid', icon: 'data:,' }, {
    request: async ({ method, params }) => {
      const a = await window.__simulatedWallet(method, params);
      if (a.error) throw Object.assign(new Error(a.error.message), { code: a.error.code });
      return a.result;
    },
  });`);
  return context;
}

// ---- Hands on the page ----

const stage = (p: Page): Promise<string | null> => p.locator('main').getAttribute('data-stage', { timeout: 1000 });
const atStage = (p: Page, s: string): Promise<void> => until(`the page shows the step ${s}`, async () => (await stage(p)) === s);
const idle = (p: Page): Promise<void> => until('the page is idle', async () => (await p.locator('main').getAttribute('data-busy')) === '');
const text = (p: Page, id: string): Promise<string> => p.locator(id).innerText({ timeout: 20_000 });
async function open(c: BrowserContext, url = `http://localhost:${PAGE_PORT}/rehearsal.html?node=${NODE_PORT}`): Promise<Page> {
  const p = await c.newPage();
  p.on('pageerror', (e) => say(`  page error: ${e.message}`));
  p.on('dialog', (d) => void d.accept()); // "Leave site?"
  await p.goto(url);
  return p;
}
async function connect(p: Page): Promise<void> {
  await p.getByRole('button', { name: /^Connect SIMULATED wallet/ }).click();
  await idle(p);
}
async function prepare(p: Page): Promise<void> {
  await p.locator('#prepare').click();
  await idle(p);
  if ((await p.locator('#sign').count()) === 0) throw new Error(`the step could not be prepared: ${await text(p, '#note').catch(() => 'no reason shown')} ${await p.locator('#read-error').innerText({ timeout: 500 }).catch(() => '')}`);
}
async function sign(p: Page): Promise<void> {
  await prepare(p);
  await p.locator('#sign').click();
}
async function getQuote(p: Page): Promise<void> {
  await p.locator('#pay .check input').first().check();
  await p.locator('#noir-connect').click();
  await until('the amount in ZEC is shown', async () => (await p.locator('#quote').getAttribute('data-at')) === 'shown');
}
async function reload(p: Page): Promise<void> {
  await p.reload();
  await until('the page read the chain again', async () => (await stage(p)) !== 'unknown');
}

// ---- The cases ----

async function goodPath(browser: Browser): Promise<void> {
  say('\nCase 1. The whole sale, with a reload at every step, and wrong presses on the way');
  const w = new Wallet();
  const c = await browserWith(browser, w);
  const p = await open(c);

  w.chain = 1;
  w.switches = false;
  await connect(p);
  ok((await p.locator('#note').innerText()).includes('did not switch to BNB Chain') && (await p.getByText('Connected, chain id 56').count()) === 0, 'wrong chain and the wallet refuses to change it: not connected, nothing can be signed');
  w.switches = true;
  await connect(p);
  await atStage(p, 'deploy-sale');
  ok(w.chain === 56, 'the wallet was put on chain id 56');

  await prepare(p);
  const shown = await text(p, '#preview');
  ok(shown.includes(SALE) && shown.includes('chain    56') && /gas +about \d+/.test(shown) && /cost +about [\d.]+ BNB/.test(shown), 'before the signature: chain id, computed address, gas and cost in BNB');
  w.chain = 1;
  await p.locator('#sign').click();
  await idle(p);
  ok(w.asked === 0 && (await text(p, '#note')).includes('chain id 1'), 'the wallet changed its chain after the preparation: it is not asked to sign');
  w.chain = 56;

  w.mode = 'decline';
  await sign(p);
  await idle(p);
  ok(w.asked === 1 && w.sent.length === 0 && (await text(p, '#note')).includes('You declined'), 'declined in the wallet: nothing sent, the step can be prepared again');
  w.mode = 'approve';
  await sign(p);
  await atStage(p, 'deploy-item');
  ok(w.sent.length === 1, 'sale contract deployed at the computed address, one transaction');
  await idle(p);
  await reload(p);
  ok((await stage(p)) === 'deploy-item' && w.asked === 2, 'reload: the page is at the next step and the wallet was not asked');

  await connect(p);
  await node.setIntervalMining({ interval: 0 }); // no block: the transaction stays on its way
  await sign(p);
  await until('the transaction went out', async () => w.sent.length === 2);
  await until('the hash is stored', async () => (await p.locator('main').getAttribute('data-busy')) === 'confirm');
  await reload(p);
  ok((await p.locator('main').getAttribute('data-busy')) === 'confirm' && (await p.locator('#sign').count()) === 0, 'reload while a transaction is on its way: the page waits for it and offers no second one');
  await node.setIntervalMining({ interval: 1 });
  await atStage(p, 'approve');
  await idle(p);
  ok(w.asked === 3 && w.sent.length === 2, 'the collection is deployed, one transaction');

  await connect(p);
  w.mode = 'hold';
  await sign(p);
  await until('the wallet is open', async () => w.asked === 4);
  await reload(p);
  await connect(p);
  ok((await text(p, '#waiting')).includes('did not hear the answer') && (await p.locator('#prepare').count()) === 0, 'reload while the wallet is open: the step is locked, nothing is asked again');
  w.letGo('approve');
  w.mode = 'approve';
  await atStage(p, 'open');
  await until('the lock is gone', async () => (await p.locator('#waiting').count()) === 0);
  ok(w.asked === 4, 'the wallet sent it after all: the page learns it from the chain and unlocks');

  ok((await text(p, '#pay-off')).includes('not locked in the sale contract'), 'paying is off while the item is not locked');
  ok(await p.locator('#prepare').isDisabled(), 'the item cannot be locked before the route has named an amount');
  await getQuote(p);
  ok(await p.locator('#pay-button').isDisabled(), 'with an amount shown, paying is still off');
  await p.locator('#recipient').fill(SELLER);
  await p.locator('#prepare').click();
  await idle(p);
  ok((await text(p, '#note')).includes('address of the seller'), 'the seller is refused as the buyer');
  await p.locator('#recipient').fill(USDT_BNB);
  await p.locator('#prepare').click();
  await idle(p);
  ok((await text(p, '#note')).includes('contract of this run'), 'a contract is refused as the buyer');
  await p.locator('#recipient').fill(BUYER);
  const link = await text(p, '#pay-link');
  await sign(p);
  await atStage(p, 'pay');
  const facts = await readFacts(reader, { seller: SELLER, n: 1, simulated: true });
  if (!facts.sale) throw new Error('no sale');
  const { terms } = facts.sale;
  ok(facts.holder === SALE && facts.sale.recipient === BUYER, 'the item is locked in the sale contract for the buyer');
  ok(link === encodePayLink(`http://localhost:${PAGE_PORT}`, terms) && (await text(p, '#pay-link')) === link, 'the pay link carries exactly the terms of the sale');
  await idle(p);
  await reload(p);
  ok((await stage(p)) === 'pay' && (await text(p, '#pay-link')) === link, 'reload: the same sale and the same pay link, from the chain');

  await getQuoteAgain(p);
  await until('the sale is final and paying is on', async () => p.locator('#pay-button').isEnabled());
  await p.evaluate(() => (window as never as { rehearsal: { set(f: string): void } }).rehearsal.set('wallet-declined'));
  await p.locator('#pay-button').click();
  await until('the decline is shown', async () => (await p.locator('#pay-notice').count()) === 1);
  ok((await p.locator('#pay-sent').count()) === 0, 'payment declined in the simulated Noir Wallet: nothing sent, it can be paid again');
  await p.evaluate(() => (window as never as { rehearsal: { clear(): void } }).rehearsal.clear());
  await until('paying is on again', async () => p.locator('#pay-button').isEnabled());
  await p.locator('#pay-button').click();
  await p.locator('#pay-sent').waitFor({ timeout: 60_000 });
  const receipt = await text(p, '#receipt-link');
  await reload(p);
  await p.locator('#pay-sent').waitFor({ timeout: 60_000 });
  ok((await text(p, '#receipt-link')) === receipt && (await p.locator('#pay-button').count()) === 0, 'reload after the payment: the same receipt, and no button to pay again');
  const arrival = await arrive(terms, PRICE);
  say('  --  SIMULATED arrival of 1.5 USDT at the address of the request');
  await atStage(p, 'hand-over');
  await connect(p);
  await reload(p);
  ok((await stage(p)) === 'hand-over', 'reload: the page is at the handover');

  await connect(p);
  const second = await open(c);
  await atStage(second, 'hand-over');
  await connect(second);
  await prepare(second);
  await prepare(p);
  w.mode = 'hold';
  const asked = w.asked;
  await p.evaluate(() => {
    const b = document.querySelector<HTMLButtonElement>('#sign');
    b?.click();
    b?.click();
  });
  await until('the wallet is open', async () => w.asked === asked + 1);
  await second.locator('#sign').click();
  await idle(second);
  ok((await text(second, '#note')).includes('Another tab'), 'the same step in a second tab: refused while the first is at the wallet');
  w.letGo('approve');
  await atStage(p, 'done');
  await idle(p);
  ok(w.asked === asked + 1, 'handover pressed twice and in two tabs: the wallet was asked once');
  const end = await readFacts(reader, { seller: SELLER, n: 1, simulated: true });
  const usdt = await node.readContract({ address: USDT_BNB, abi: erc20Abi, functionName: 'balanceOf', args: [SELLER] });
  ok(end.holder === BUYER && usdt === PRICE, 'the buyer holds the item and the seller has 1.5 USDT');
  const again = await node.call({ account: SELLER, ...handOver(invoiceId(terms, FACTORY)) }).then(() => false, () => true);
  ok(again, 'a second handover sent past the page reverts');
  await second.close();

  const command = await text(p, '#command');
  const hashes = [...command.matchAll(/--(open|hand-over|deploy-sale|deploy-item) (0x[0-9a-f]{64})/g)].flatMap((m) => [`--${m[1]}`, m[2] as string]);
  ok(hashes.length === 8 && command.includes(receipt), 'the page names the command for the evidence, with all four hashes and the receipt');
  await p.screenshot({ path: resolve(out, 'SIMULATED-done.png'), fullPage: true });
  const mined = await node.getBlockNumber();
  await until('the handover is final', async () => (await node.getBlock({ blockTag: 'finalized' })).number >= mined);
  const evidence = (a: string[]): Promise<{ code: number | null; text: string }> => evidenceScript(a);
  const good = ['--receipt', receipt, ...hashes, '--rehearsal', String(NODE_PORT), '--arrival', arrival];
  const swap = (flag: string, value: string): string[] => good.map((x, i) => (good[i - 1] === flag ? value : x));
  const bad: Array<[string, string[], string]> = [
    ['another transaction as the handover', swap('--hand-over', arrival), 'did not hand over'],
    ['another transaction as the opening', swap('--open', arrival), 'did not open a sale'],
    ['another transaction as the arrival', swap('--arrival', hashes[1] as string), 'did not bring the full price'],
    ['another transaction as the deployment', swap('--deploy-sale', hashes[1] as string), 'is another one'],
    ['a rehearsal passed off as a real sale', ['--receipt', receipt, ...hashes], 'no evidence of anything real'],
  ];
  for (const [what, a, why] of bad) {
    const r = await evidence(a);
    ok(r.code === 1 && r.text.includes('REFUSED') && r.text.includes(why), `evidence script, ${what}: refused, nothing written`);
  }
  const r = await evidence(good);
  if (r.code !== 0) say(r.text);
  ok(r.code === 0 && r.text.includes('SIMULATED-sale-'), 'evidence script: every check passed, one file labelled SIMULATED');
  await c.close();
}
/** After a reload the terms tick is gone; the simulated Noir Wallet may still be connected. */
async function getQuoteAgain(p: Page): Promise<void> {
  const box = p.locator('#pay .check input').first();
  if (!(await box.isChecked())) await box.check();
  const button = p.locator('#noir-connect');
  await until('Noir Wallet is connected or can be', async () => (await button.count()) > 0 || (await p.locator('#quote').getAttribute('data-at')) === 'shown');
  if ((await button.count()) > 0) await button.click();
  await until('the amount in ZEC is shown', async () => (await p.locator('#quote').getAttribute('data-at')) === 'shown');
}
function evidenceScript(a: string[]): Promise<{ code: number | null; text: string }> {
  return new Promise((done) => {
    const tsx = resolve(run, '../node_modules/tsx/dist/cli.mjs');
    const child = spawn(process.execPath, [tsx, resolve(here, 'evidence.ts'), ...a], { stdio: ['ignore', 'pipe', 'pipe'] });
    let t = '';
    child.stdout.on('data', (d) => (t += d));
    child.stderr.on('data', (d) => (t += d));
    child.on('close', (code) => done({ code, text: t }));
  });
}

async function someoneSettlesFirst(browser: Browser): Promise<void> {
  say('\nCase 2. Someone else settles first, then someone else hands over first');
  const terms = await openedByScript();
  await arrive(terms, PRICE);
  await settle(terms);
  const w = new Wallet();
  const c = await browserWith(browser, w);
  const p = await open(c);
  await connect(p);
  await atStage(p, 'hand-over');
  ok((await p.locator('main').innerText()).includes('1.5 USDT settled, 0 USDT waiting'), 'a stranger settled: the USDT are with the seller and the handover is still offered');
  const before = await node.snapshot();
  await sign(p);
  await atStage(p, 'done');
  ok((await readFacts(reader, { seller: SELLER, n: 1, simulated: true })).holder === BUYER, 'the handover works after a settle of a stranger');
  await c.close();
  await node.revert({ id: before });

  const c2 = await browserWith(browser, w);
  const q = await open(c2);
  await connect(q);
  await atStage(q, 'hand-over');
  await prepare(q);
  const asked = w.asked;
  await send(STRANGER, handOver(invoiceId(terms, FACTORY)));
  await q.locator('#sign').click({ timeout: 2000 }).catch(() => {});
  await atStage(q, 'done');
  await idle(q);
  ok(w.asked === asked, 'a stranger hands over between preparation and signature: the wallet is not asked');
  ok((await readFacts(reader, { seller: SELLER, n: 1, simulated: true })).holder === BUYER, 'the item went to the buyer all the same');
  ok((await text(q, '#command')).includes('<hash from the wallet history>'), 'the page says that it does not know the hash of the handover');
  await c2.close();
}

async function partial(browser: Browser): Promise<void> {
  say('\nCase 3. Only a part of the price arrives, then the rest; the answer of the wallet is lost');
  const terms = await openedByScript();
  await arrive(terms, parseUnits('1', 18));
  const w = new Wallet();
  const c = await browserWith(browser, w);
  const p = await open(c);
  await connect(p);
  await atStage(p, 'pay');
  ok((await text(p, '#stage-text')).includes('A part of the price has arrived') && (await p.locator('#prepare').count()) === 0, '1 of 1.5 USDT: the page says so and offers no handover');
  const refused = await node.call({ account: SELLER, ...handOver(invoiceId(terms, FACTORY)) }).then(() => false, () => true);
  ok(refused, 'the contract refuses the handover too');
  await arrive(terms, parseUnits('0.5', 18));
  await atStage(p, 'hand-over');
  w.mode = 'answer-lost';
  await sign(p);
  await atStage(p, 'done');
  await until('the lock is gone', async () => (await p.locator('#waiting').count()) === 0);
  ok(w.asked === 1 && w.sent.length === 1, 'the rest arrived, the wallet lost its answer: done once, and the page learns it from the chain');
  await c.close();
}

async function forgotten(browser: Browser): Promise<void> {
  say('\nCase 4. Reload while the wallet is open, then declined there');
  const w = new Wallet();
  const c = await browserWith(browser, w);
  const p = await open(c);
  await connect(p);
  await atStage(p, 'deploy-sale');
  w.mode = 'hold';
  await sign(p);
  await until('the wallet is open', async () => w.asked === 1);
  await reload(p);
  w.letGo('decline');
  await connect(p);
  const forget = p.getByRole('button', { name: /^Forget it/ });
  ok(await forget.isDisabled(), 'the step stays locked until the owner says what the wallet shows');
  await p.locator('#waiting input').check();
  await forget.click();
  await p.locator('#prepare').waitFor();
  ok(w.asked === 1 && w.sent.length === 0, 'after the tick the step can be prepared again; nothing was sent by itself');
  w.account = STRANGER;
  await connect2(p);
  ok(await p.locator('#prepare').isDisabled(), 'another account in the wallet: the run of the first account takes no signature');
  await c.close();
}
async function connect2(p: Page): Promise<void> {
  await reload(p);
  await connect(p);
  await p.locator('#other-account').waitFor();
}

async function expired(browser: Browser): Promise<void> {
  say('\nCase 6. Nobody pays, the sale expires');
  const terms = await openedByScript();
  const w = new Wallet();
  const c = await browserWith(browser, w);
  const p = await open(c);
  await connect(p);
  await atStage(p, 'pay');
  await node.increaseTime({ seconds: Number(terms.expiry) - (await now()) + 60 });
  await atStage(p, 'expired');
  ok((await text(p, '#pay-off')).includes('takes no payment any more') && (await p.locator('#prepare').count()) === 0, 'after the expiry: paying is off and there is nothing to sign');
  await node.increaseTime({ seconds: GRACE });
  await atStage(p, 'take-back');
  await sign(p);
  await atStage(p, 'approve');
  await idle(p);
  gas['take-back'] = (await node.getTransactionReceipt({ hash: w.sent[0] as Hex })).gasUsed;
  ok((await readFacts(reader, { seller: SELLER, n: 1, simulated: true })).holder === SELLER && w.sent.length === 1, 'three days later the seller took the item back, one transaction');
  await c.close();
}

/** The page that the owner opens, with its reads of BNB Chain sent to the local copy. Everything else is stopped. */
async function realBuild(browser: Browser): Promise<void> {
  say('\nCase 5. The REAL build at its own address, its BNB Chain reads answered by the local copy');
  const w = new Wallet();
  const c = await browserWith(browser, w);
  const stopped = new Set<string>();
  await c.route((u) => !['localhost', '127.0.0.1'].includes(u.hostname), async (route) => {
    const r = route.request();
    const { hostname } = new URL(r.url());
    if (r.method() !== 'POST' || !/bnbchain|publicnode|binance|bsc/.test(hostname)) {
      stopped.add(hostname);
      return route.abort();
    }
    const a = await fetch(`http://127.0.0.1:${NODE_PORT}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: r.postData() ?? '' });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await a.text() });
  });
  const p = await open(c, 'http://localhost:5176/');
  const words = await p.locator('main').innerText();
  ok(words.includes('REAL. BNB Chain mainnet') && !words.includes('REHEARSAL') && !words.includes('SIMULATED payment'), 'it says REAL and shows no word of a simulation');
  await connect(p);
  for (const next of ['deploy-item', 'approve', 'open']) {
    await sign(p);
    await atStage(p, next);
    await idle(p);
  }
  ok(w.sent.length === 3, 'contract, collection and permission: three signatures, three transactions');
  await until('the search for Noir Wallet ends', async () => (await text(p, '#pay')).includes('Noir Wallet was not found'));
  ok((await p.locator('#prepare').isDisabled()) && (await p.locator('#pay-button').isDisabled()), 'without Noir Wallet the item cannot be locked and nothing can be paid');
  const other = await open(c, 'http://127.0.0.1:5176/');
  ok((await other.locator('main').innerText()).includes('works only at http://localhost:5176'), 'at 127.0.0.1 the page does not start');
  say(`  --  hosts the page asked besides BNB Chain (stopped here): ${[...stopped].sort().join(', ') || 'none'}`);
  await c.close();
}

// ---- Start and end ----

async function main(): Promise<void> {
  for (const port of [COPY_PORT, NODE_PORT, PAGE_PORT, 5176]) if (!(await portFree(port))) throw new Error(`port ${port} is in use`);
  mkdirSync(out, { recursive: true });
  for (const f of readdirSync(out)) if (/^SIMULATED-/.test(f)) rmSync(resolve(out, f));
  say('REHEARSAL on a local copy of BNB Chain. SIMULATED: both wallets, the route, the Zcash side, and the USDT (a storage write). Nothing was sent to a public network.');
  const copy = await rememberingReader();
  const anvil = spawn('anvil', ['--fork-url', `http://127.0.0.1:${COPY_PORT}`, '--chain-id', '56', '--host', '127.0.0.1', '--port', String(NODE_PORT), '--block-time', '1', '--slots-in-an-epoch', '1', '--auto-impersonate', '--accounts', '1', '--silent'], { stdio: 'ignore' });
  const config = resolve(run, 'vite.config.ts');
  const servers: Array<{ close(): Promise<void> }> = [];
  let browser: Browser | null = null;
  try {
    await until('anvil answers', async () => String(await node.request({ method: 'web3_clientVersion' } as never)).startsWith('anvil/'), 60_000);
    say(`local chain: ${(String(await node.request({ method: 'web3_clientVersion' } as never))).split('/').slice(0, 2).join(' ')}, copied at block ${await node.getBlockNumber()}`);
    // Every new block writes to a new slot of these two system contracts, which nobody asked for before: once the public
    // node forgets the state, the local chain would stop. No contract of this project reads them.
    for (const a of ['0x000F3df6D732807Ef1319fB7B8bB8522d0Beac02', '0x0000F90827F1C53a10cb7A02335B175320002935'] as const) await node.setCode({ address: a, bytecode: '0x' });
    for (const a of [SELLER, BUYER, STRANGER, BRIDGE]) await node.setBalance({ address: a, value: parseEther('0.01') });
    const artifact = JSON.parse(readFileSync(resolve(run, '../../../contracts/out/InvoiceFactory.sol/InvoiceFactory.json'), 'utf8')) as { bytecode: { object: Hex } };
    if (await node.getCode({ address: FACTORY })) say('factory: already on BNB Chain');
    else {
      await send(STRANGER, { to: CREATE2_DEPLOYER, data: concat([FACTORY_DEPLOY_SALT, artifact.bytecode.object]) });
      ok(Boolean(await node.getCode({ address: FACTORY })), 'the factory is not on BNB Chain yet: deployed on the local copy, at its predicted address');
    }
    await warmUp();
    ok(stageOf(await readFacts(reader, { seller: SELLER, n: 1, simulated: true })) === 'deploy-sale', 'local chain ready');

    for (const mode of ['rehearsal', 'production']) await build({ configFile: config, mode, logLevel: 'error' });
    servers.push(await preview({ configFile: config, mode: 'rehearsal', logLevel: 'error', preview: { port: PAGE_PORT }, build: { outDir: resolve(run, 'dist/rehearsal') } }));
    servers.push(await preview({ configFile: config, mode: 'production', logLevel: 'error', build: { outDir: resolve(run, 'dist/index') } }));
    browser = await chromium.launch({ channel: 'chrome', headless: true });

    const only = process.argv[2]?.split(',');
    const cases = [goodPath, someoneSettlesFirst, partial, forgotten, realBuild, expired]; // the last one moves the time
    for (const f of cases) {
      if (only && !only.includes(f.name)) continue;
      const start = await node.snapshot();
      await f(browser);
      await node.revert({ id: start });
    }
    say('\nGas used, from the receipts of the local chain (at 0.05 gwei, the gas price of BNB Chain on 2026-12-24, and at 1 gwei)');
    for (const [name, g] of Object.entries(gas)) say(`  ${name.padEnd(28)} ${String(g).padStart(8)} gas   ${formatEther(g * 50_000_000n)} BNB   ${formatEther(g * 1_000_000_000n)} BNB`);
    say(`\n${checks} checks passed.`);
  } catch (e) {
    say(`\n${e instanceof Error ? e.message.split('\n').slice(0, 6).join('\n') : String(e)}`);
    process.exitCode = 1;
  } finally {
    await browser?.close();
    for (const s of servers) await s.close();
    anvil.kill();
    copy.close();
    writeFileSync(resolve(out, 'SIMULATED-output.txt'), `${lines.join('\n')}\n`);
  }
}
await main();
process.exit();
