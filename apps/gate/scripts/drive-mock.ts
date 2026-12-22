// Headless drive of the page. Usage: tsx scripts/drive-mock.ts mock|real   (the page must already be served on 127.0.0.1:5174)
// mock: SIMULATED. Every step with fakes, plus the guards. Only the last, complete run writes an evidence file
//       (evidence/g1/sim-run-*.json); the other scenarios answer the evidence endpoint inside the browser.
// real: no wallet; stops after one dry quote, and writes no evidence file.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type BrowserContext, type Page } from 'playwright-core';

const mode = process.argv[2] === 'real' ? 'real' : 'mock';
const chrome = resolve(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const PAYEE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'; // anvil account 1: a public address, no key used
const REFUND = 't1WbXzjCJuhPCDtotWZZFHQFUTLLsiumtiy'; // public throwaway address from spike evidence, dry quote only
const OTHER_T = 't1LFZPC9XRNnLjsSnGaW56SNdf4iGzhi4wr'; // public test address of scripts/synthetic-link.ts
const URL_ = `http://127.0.0.1:5174/${mode === 'mock' ? '?mock=1' : ''}`;
const FORBIDDEN = /anonymous|untraceable|private payment|zero risk|production secure|guaranteed/i;

const profile = mkdtempSync(join(tmpdir(), 'gate-chrome-'));
const proc = spawn(chrome, ['--headless=new', '--hide-scrollbars', '--remote-debugging-port=9333', `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
console.log(`browser pid ${proc.pid}`);
await new Promise((r) => setTimeout(r, 3000));
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');

interface Snapshot {
  entries: Array<{ step: number; event: string; data?: Record<string, unknown> }>;
}
/** One browser context = one localStorage, like the tabs of one profile. */
interface Ctx {
  context: BrowserContext;
  /** Latest snapshot captured for each evidence file name, in the order the files appeared. */
  files: Map<string, Snapshot>;
  events(): Snapshot['entries'];
}
const pageErrors: string[] = [];
const dialogs: string[] = [];
let acceptDialogs = true;

/** SIMULATED EIP-6963 wallets: announced on request, never able to do anything. */
const announce = (names: string[]) =>
  `window.addEventListener('eip6963:requestProvider', () => { for (const n of ${JSON.stringify(names)}) window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: { uuid: n, name: n, rdns: 'test.simulated.' + n.replace(/\\W/g, '').toLowerCase() }, provider: { request: async () => { throw new Error('simulated provider'); } } } })); });`;

async function newContext(opts: { wallets?: string[]; capture?: boolean } = {}): Promise<Ctx> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  if (opts.wallets?.length) await context.addInitScript(announce(opts.wallets));
  const files = new Map<string, Snapshot>();
  if (opts.capture !== false) {
    await context.route('**/__gate/evidence', (r) => {
      const b = r.request().postDataJSON() as { runId: string; simulated: boolean; log: Snapshot };
      assert.match(b.runId, /^\d{8}T\d{6}Z-[0-9a-f]{8}$/);
      const name = `evidence/g1/${b.simulated ? 'sim-' : ''}run-${b.runId}.json`;
      files.set(name, b.log);
      return r.fulfill({ json: { file: name } });
    });
  }
  return { context, files, events: () => [...files.values()].flatMap((f) => f.entries) };
}
async function open(c: Ctx, url = URL_) {
  const page = await c.context.newPage();
  page.on('pageerror', (e) => {
    pageErrors.push(e.message);
    console.log('PAGE ERROR', e.message);
  });
  page.on('dialog', (d) => {
    dialogs.push(d.message());
    void (acceptDialogs ? d.accept() : d.dismiss());
  });
  await page.goto(url);
  return page;
}
const button = (p: Page, name: string | RegExp) => p.getByRole('button', { name }).first();
const click = (p: Page, name: string | RegExp) => button(p, name).click();
const text = (p: Page, t: string | RegExp, timeout = 20000) => p.getByText(t).first().waitFor({ timeout });
const has = async (p: Page, t: string | RegExp) => (await p.getByText(t).count()) > 0;
const mockCall = <T>(p: Page, js: string) => p.evaluate(`window.__gateMock.${js}`) as Promise<T>;
const payDisabled = (p: Page) => p.locator('#pay').isDisabled();
const whyOff = async (p: Page) => (await p.getByText(/^Pay is off:/).count() ? p.getByText(/^Pay is off:/).innerText() : '');
const ok = (what: string) => console.log(`ok  SIMULATED ${what}`);
const walletArgs = async (p: Page) => JSON.parse(await p.locator('#wallet-args').innerText()) as { to: string; amount: string };
const row1 = async (p: Page) => (await p.locator('h3:has-text("Gate G1 criteria") + table tr').first().innerText()).replace(/\s+/g, ' ');
const stored = (p: Page, key: string) => p.evaluate(`localStorage.getItem(${JSON.stringify(key)})`) as Promise<string | null>;
const calls = (p: Page) => mockCall<number>(p, 'walletCalls()');

async function newRequest(p: Page) {
  await p.getByPlaceholder('0x...').fill(PAYEE);
  await click(p, 'Create request');
  await text(p, /invoice address:/);
}
async function walletAndTerms(p: Page) {
  await click(p, /Connect Noir Wallet/);
  await text(p, /no public history seen|linkability check could not be made/i);
  await p.getByLabel(/I understand that transactions/).check();
}
async function quotes(p: Page) {
  await click(p, /Indicative quote/);
  await text(p, /Indicative quote \(validated\)/);
  await click(p, /Create real quote/);
  await text(p, /Real quote \(validated/);
}
async function preflightAndConfirm(p: Page) {
  await click(p, /Pre-flight/);
  await text(p, /max 0.0499/);
  await p.getByLabel(/I will send/).check();
}
async function toRealQuote(p: Page) {
  await walletAndTerms(p);
  await quotes(p);
}
/** A page with a factory check done and a new request. */
async function fresh(c: Ctx) {
  const p = await open(c);
  await text(p, /factory has code/);
  await newRequest(p);
  return p;
}

async function guards() {
  const c = await newContext();
  const p = await open(c);
  await text(p, /factory has code/);
  await text(p, /EVM wallet: none announced \(EIP-6963\) and no window\.ethereum\. The simulated wallet is used\./);
  await text(p, /recomputed from deployer, salt and init code hash of predicted\.json: same/);
  await text(p, /bsc-dataseed\.bnbchain\.org, https:\/\/bsc-dataseed1\.defibit\.io, https:\/\/bsc-dataseed1\.ninicoin\.io, https:\/\/bsc-rpc\.publicnode\.com/);
  await text(p, /valid on BNB Chain only: funds sent to it on another network cannot be recovered/);
  ok('no wallet announced: note shown; endpoint list, factory recomputation and BNB-Chain-only note shown');
  await newRequest(p);
  await walletAndTerms(p);
  assert.equal(await button(p, /Create real quote/).isDisabled(), true);
  ok('no real quote before an indicative one');

  await click(p, /Indicative quote/);
  await text(p, /Indicative quote \(validated\)/);
  await mockCall(p, `setFault('quote-over-bound')`);
  await click(p, /Create real quote/);
  await text(p, /AMOUNT_IN_TOO_HIGH/);
  assert.equal(await p.locator('#pay').count(), 0);
  ok('real quote above 110% of the indicative one is refused');

  await mockCall(p, `setFault('quote-over-cap')`);
  await quotes(p);
  await preflightAndConfirm(p);
  await text(p, 'ABOVE CAP: refusing');
  assert.equal(await payDisabled(p), true);
  ok('1000001 zatoshi is above the cap: Pay disabled');

  await mockCall(p, `setFault('preflight-low')`);
  await quotes(p);
  await click(p, /Pre-flight/);
  await text(p, /max 0.001 /);
  await p.getByLabel(/I will send/).check();
  assert.equal(await payDisabled(p), true);
  assert.equal(await p.getByLabel(/I checked my shielded balance myself/).count(), 0);
  ok('maximum below the amount: Pay disabled, no override offered');

  await mockCall(p, `setFault('preflight-garbage')`);
  await quotes(p);
  await click(p, /Pre-flight/);
  await text(p, /max not a number/);
  await p.getByLabel(/I will send/).check();
  assert.equal(await payDisabled(p), true);
  await p.getByLabel(/I checked my shielded balance myself/).check();
  assert.equal(await payDisabled(p), false);
  ok('non-numeric pre-flight answer: Pay disabled until the operator acknowledges it');

  await mockCall(p, `setFault('clock-skew')`);
  await click(p, /Indicative quote/);
  await text(p, /clock of this computer is 10 min/);
  assert.equal(await button(p, /Create real quote/).isDisabled(), true);
  await mockCall(p, `setFault(null)`);
  await click(p, /Indicative quote/);
  await p.getByText(/clock of this computer is/).first().waitFor({ state: 'hidden' }).catch(() => {});
  await quotes(p);
  await preflightAndConfirm(p);
  await mockCall(p, `setFault('clock-skew')`);
  await click(p, /Create real quote/);
  await text(p, /clock of this computer is 10 min/);
  await preflightAndConfirm(p);
  assert.equal(await payDisabled(p), true);
  assert.match(await whyOff(p), /clock of this computer differs/);
  ok('a clock 10 minutes off the route blocks the real quote and Pay');

  await mockCall(p, `setFault('linkability')`);
  await click(p, 'Refresh');
  await text(p, /linkability check could not be made\. This does not mean/i);
  await mockCall(p, `setFault(null)`);
  await quotes(p);
  await preflightAndConfirm(p);
  assert.equal(await payDisabled(p), true);
  await p.getByLabel(/I accept that this payment may be linked/).check();
  assert.equal(await payDisabled(p), false);
  ok('"could not check" blocks Pay until acknowledged');

  await mockCall(p, 'switchAccount()');
  await text(p, /refunds to another address than the connected wallet/);
  assert.equal(await payDisabled(p), true);
  await mockCall(p, 'switchAccount()');
  await text(p, /no public history seen/);
  assert.equal(await payDisabled(p), false);
  ok('account change in the wallet: addresses read again, Pay off while the quote refunds elsewhere');

  await mockCall(p, `setFault('account-silent')`);
  const sent = await calls(p);
  await click(p, 'Pay from shielded funds');
  await text(p, /The wallet now reports another account than the one of this quote\. Nothing was sent/);
  assert.equal(await calls(p), sent);
  await mockCall(p, `setFault(null)`);
  ok('an account change the page was not told about is found at the moment of sending: no wallet call');

  await mockCall(p, `advanceMinutes(11)`);
  await text(p, /minutes old\. The price may have moved/);
  assert.equal(await payDisabled(p), true);
  await p.getByLabel('Send with this old quote anyway.').check();
  assert.equal(await payDisabled(p), false);
  ok('quote older than 10 minutes needs a second tick');

  await mockCall(p, `setFault('wallet-reject')`);
  await click(p, 'Pay from shielded funds');
  await text(p, /You declined the request/);
  assert.equal(await payDisabled(p), false);
  ok('user rejection (provider code 4001) releases the lock: Pay enabled again');

  await mockCall(p, `setFault('wallet-unknown')`);
  const before = await calls(p);
  const oldDeposit = (await walletArgs(p)).to;
  await mockCall(p, 'doublePay()');
  await text(p, /this page has no transaction id/);
  assert.equal((await calls(p)) - before, 1);
  assert.equal(await payDisabled(p), true);
  ok('two synchronous pay() calls made one wallet call; unknown error leaves Pay disabled');

  const STEPS = [/Open the wallet's history\. A shielded send takes time to build and can appear late: wait at least 15 minutes/, /If the transaction is there, or the route shows one, paste its id below\./, /Only if it is still not there after that, discard this run and start a new request \(new deposit address\)\./];
  for (const s of STEPS) assert.equal(await has(p, s), true, String(s));
  await click(p, 'Check the route for this deposit address');
  await text(p, /The route reports no deposit yet/);
  ok('unclear outcome: the three steps and the route check are on the page');

  const firstFiles = [...c.files.keys()];
  await p.reload();
  await text(p, /Restored run from/);
  await text(p, /this page has no transaction id/);
  for (const s of STEPS) assert.equal(await has(p, s), true, String(s));
  await text(p, /Quote of this run, restored from this browser: for display only/);
  await click(p, /Connect Noir Wallet/);
  await text(p, /no public history seen/);
  await p.getByLabel(/I understand that transactions/).check();
  assert.equal(await payDisabled(p), true);
  assert.equal(await button(p, /Pre-flight/).isDisabled(), true);
  assert.equal(await button(p, /Create real quote/).isDisabled(), true);
  ok('after a reload Pay stays disabled for that deposit address and the same text is shown');

  const newest = [...c.files.keys()].at(-1) as string;
  const head = c.files.get(newest)?.entries[0];
  assert.equal(head?.event, 'run.restored');
  assert.deepEqual(head?.data?.previousEvidenceFiles, firstFiles);
  const line = await p.locator('#run-line').innerText();
  assert.ok([...firstFiles, newest].every((f) => line.includes(f)), line);
  ok(`the new evidence file starts with run.restored and names the earlier file (${firstFiles.join(', ')}); the header lists both`);

  acceptDialogs = false;
  dialogs.length = 0;
  await click(p, 'Discard this run');
  await p.waitForTimeout(300);
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0] as string, /may have sent a payment to t1\w+ and this page has no transaction id/);
  assert.ok((dialogs[0] as string).includes(oldDeposit));
  assert.notEqual(await stored(p, 'gate.run.v1.mock'), null);
  acceptDialogs = true;
  await click(p, 'Discard this run');
  await p.getByRole('button', { name: 'Create request' }).waitFor();
  assert.equal(await p.getByText(/Restored run from/).count(), 0);
  await text(p, /factory has code/);
  await p.waitForTimeout(300);
  const after = c.events().find((e) => e.event === 'run.previous-discarded');
  assert.equal(after?.data?.depositAddress, oldDeposit);
  ok('discard asks with the deposit address; the next evidence file records the discarded deposit address');

  await newRequest(p);
  await toRealQuote(p);
  await preflightAndConfirm(p);
  await mockCall(p, `advanceMinutes(91)`);
  await text(p, /only 2[89] min \d\d s left before the deadline/);
  assert.equal(await payDisabled(p), true);
  ok('under 30 minutes before the deadline: Pay disabled with the reason');

  await p.reload(); // also puts the simulated clock back
  await text(p, /Restored run from/);
  await text(p, /The quote saved before the reload is not used again/);
  await toRealQuote(p);
  await preflightAndConfirm(p);
  await mockCall(p, `setFault('wallet-reject-5000')`);
  await click(p, 'Pay from shielded funds');
  await text(p, /rejection with provider code 5000\. Only code 4001 releases the send lock/);
  assert.equal(await payDisabled(p), true);
  await p.waitForTimeout(300);
  assert.equal((c.events().filter((e) => e.event === 'pay.error').at(-1)?.data as { providerCode: number }).providerCode, 5000);
  ok('a rejection with provider code 5000 keeps the lock, and the code is in the evidence file');

  await click(p, 'Discard and start a new request');
  await p.getByRole('button', { name: 'Create request' }).waitFor();
  await text(p, /factory has code/);
  await newRequest(p);
  await toRealQuote(p);
  await preflightAndConfirm(p);
  await mockCall(p, `setFault('wallet-object')`);
  await click(p, 'Pay from shielded funds');
  await text(p, /Zcash transaction id:/);
  assert.match(await row1(p), /pass/);
  ok('a wallet answer of the form {txid} is accepted');

  const receipt = await p.locator('#receipt-link').innerText();
  const deposit = (await walletArgs(p)).to;
  await p.reload();
  await text(p, /Restored run from/);
  assert.equal(await p.locator('#receipt-link').innerText(), receipt);
  assert.equal((await walletArgs(p)).to, deposit);
  assert.match(await row1(p), /pass/);
  ok('reload after the payment keeps terms, deposit address and transaction id');
  await settleAndVerify(p);
  await p.waitForTimeout(300);
  const all = JSON.stringify([...c.files.values()]);
  assert.doesNotMatch(all, /u1SIMULA|SIMULATION"|LATION"/);
  const connected = c.events().find((e) => e.event === 'wallet.connected')?.data;
  assert.deepEqual([connected?.shieldedKind, connected?.shieldedLength, connected?.shieldedShort], ['unified', 42, undefined]);
  ok('no character of the shielded address is in any evidence snapshot: only its kind and length');
  assert.doesNotMatch(await p.locator('body').innerText(), FORBIDDEN);
  await c.context.close();
  return receipt;
}

async function twoTabs() {
  const c = await newContext();
  const a = await fresh(c);
  const b = await open(c); // restores the request, then is left alone
  await text(b, /Restored run from/);
  // Tab D gets no storage events: only the re-read at the moment of acting can stop it.
  const d = await c.context.newPage();
  await d.addInitScript(`(() => { const add = window.addEventListener.bind(window); window.addEventListener = (t, ...r) => { if (t !== 'storage') add(t, ...r); }; })()`);
  await d.goto(URL_);
  await text(d, /Restored run from/);
  await a.waitForTimeout(500);
  assert.equal(await has(a, /This run changed in another tab/), false);
  ok('opening further tabs does not disturb the first one');

  await toRealQuote(a);
  await preflightAndConfirm(a);
  await mockCall(a, `setFault('wallet-unknown')`);
  await click(a, 'Pay from shielded funds');
  await text(a, /this page has no transaction id/);

  await text(b, /This run changed in another tab/);
  await walletAndTerms(b);
  assert.equal(await button(b, /Indicative quote/).isDisabled(), true);
  assert.equal(await button(b, /Create real quote/).isDisabled(), true);
  await text(b, /Indicative quote needs: a reload: this run changed in another tab/);
  assert.equal(await calls(b), 0);
  ok('the second tab says that the run changed and cannot quote');

  await walletAndTerms(d);
  await click(d, /Indicative quote/);
  await text(d, /Indicative quote \(validated\)/);
  assert.equal(await button(d, /Create real quote/).isDisabled(), true);
  await text(d, /Real quote needs: this run changed in another tab/);
  assert.equal(await calls(d), 0);
  ok('a tab that got no storage event is stopped by re-reading the stored run and locks');

  acceptDialogs = false;
  dialogs.length = 0;
  await click(b, 'Discard this run');
  await b.waitForTimeout(500);
  assert.equal(dialogs.length, 1);
  assert.notEqual(await stored(b, 'gate.run.v1.mock'), null);
  acceptDialogs = true;
  ok('"Discard this run" in the second tab asks first (decided from the stored locks)');
  await c.context.close();

  // A tab that already holds a validated quote and a passed pre-flight while another tab pays (no storage events).
  const f = await newContext();
  const first = await fresh(f);
  const held = await f.context.newPage();
  await held.addInitScript(`(() => { const add = window.addEventListener.bind(window); window.addEventListener = (t, ...r) => { if (t !== 'storage') add(t, ...r); }; })()`);
  await held.goto(URL_);
  await text(held, /Restored run from/);
  await toRealQuote(held);
  await preflightAndConfirm(held);
  assert.equal(await payDisabled(held), false);
  await first.reload();
  await text(first, /Restored run from/);
  await toRealQuote(first);
  await preflightAndConfirm(first);
  await click(first, 'Pay from shielded funds');
  await text(first, /Zcash transaction id:/);
  await mockCall(held, 'doublePay()');
  await held.getByText(/^Pay is off:/).waitFor();
  assert.match(await whyOff(held), /this run changed in another tab/);
  assert.equal(await payDisabled(held), true);
  assert.equal(await calls(held), 0);
  assert.equal(await calls(first), 1);
  ok('a tab holding its own validated quote cannot pay after another tab paid: one wallet call in all');
  await f.context.close();

  // Another tab is at the wallet for this invoice: the Web Lock stops the send before any wallet call.
  const e = await newContext();
  const p = await fresh(e);
  const invoiceId = /invoiceId: +(0x[0-9a-f]{64})/.exec(await p.locator('pre', { hasText: 'invoiceId:' }).first().innerText())?.[1];
  await toRealQuote(p);
  await preflightAndConfirm(p);
  const q = await open(e, 'http://127.0.0.1:5174/?mock=2');
  await text(q, /Unknown mock value/);
  ok('?mock=2 stops with a notice instead of running real mode');
  await q.evaluate(`void navigator.locks.request('gate.pay.mock.${invoiceId}', () => new Promise(() => {}))`);
  await click(p, 'Pay from shielded funds');
  await text(p, /Another tab of this page is at the wallet/);
  assert.equal(await calls(p), 0);
  ok('while another tab holds the pay lock of the invoice, Pay makes no wallet call');
  await e.context.close();
}

async function restoreAndStorage() {
  const c = await newContext();
  const p = await fresh(c);
  await toRealQuote(p);
  await p.evaluate(`(() => { const k = 'gate.run.v1.mock'; const j = JSON.parse(localStorage.getItem(k)); j.real.ok.depositAddress = '${OTHER_T}'; j.real.ok.amountInFormatted = '0.04'; localStorage.setItem(k, JSON.stringify(j)); })()`);
  await p.reload();
  await text(p, /Restored run from/);
  await walletAndTerms(p);
  assert.equal(await p.locator('#pay').count(), 0);
  await text(p, /The quote saved before the reload is not used again/);
  ok('a stored quote with nothing sent is not used after a reload, edited or not');

  await quotes(p);
  await preflightAndConfirm(p);
  await mockCall(p, `setFault('wallet-unknown')`);
  await click(p, 'Pay from shielded funds');
  await text(p, /this page has no transaction id/);
  await p.evaluate(`(() => { const k = 'gate.run.v1.mock'; const j = JSON.parse(localStorage.getItem(k)); j.real.ok.amountInFormatted = '0.04'; localStorage.setItem(k, JSON.stringify(j)); })()`);
  await p.reload();
  await text(p, /Restored run from/);
  assert.equal((await walletArgs(p)).amount, '0.04321005');
  assert.equal(await payDisabled(p), true);
  ok('the amount shown for the wallet is formatted from the integer, not taken from the stored string');

  // Typed id: criterion 1 is not passed by it.
  await p.getByLabel(/Wallet shows the transaction but this page has no id/).fill('cd'.repeat(32));
  await click(p, 'Use this id');
  await text(p, /Zcash transaction id:/);
  assert.match(await row1(p), /pending manual: id entered by the operator, adapter returned none/);
  await click(p, 'Add criteria to the evidence log');
  await p.reload();
  await text(p, /Restored run from/);
  assert.match(await row1(p), /pending manual: id entered by the operator, adapter returned none/);
  assert.equal((JSON.parse((await stored(p, 'gate.run.v1.mock')) as string) as { txidSource: string }).txidSource, 'manual');
  ok('a transaction id typed by hand does not pass criterion 1, also after a reload');

  await p.evaluate(`localStorage.setItem('gate.sendlocks.v1.mock', '{oops')`);
  await p.reload();
  await text(p, /Stored run unreadable/);
  assert.equal(await button(p, /Create real quote/).isDisabled(), true);
  await p.evaluate(`localStorage.setItem('gate.run.v1.mock', '{"cut')`);
  await p.reload();
  await text(p, /Stored run unreadable/);
  await text(p, '{"cut', 5000);
  assert.equal(await button(p, 'Create request').isDisabled(), true);
  await click(p, 'Discard stored data');
  await p.getByText(/Stored run unreadable/).waitFor({ state: 'hidden' });
  assert.equal(await stored(p, 'gate.run.v1.mock'), null);
  ok('unreadable run or lock map: the page renders, shows the raw text, blocks and offers to discard');

  await p.addInitScript(`(() => { const real = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (String(k).startsWith('gate.run.')) throw new DOMException('quota', 'QuotaExceededError'); return real.call(this, k, v); }; })()`);
  await p.reload();
  await text(p, /factory has code/);
  await newRequest(p);
  await text(p, /the run cannot be stored in this browser/);
  await walletAndTerms(p);
  await click(p, /Indicative quote/);
  await text(p, /Indicative quote \(validated\)/);
  assert.equal(await button(p, /Create real quote/).isDisabled(), true);
  ok('a run that cannot be stored: no blank page, real quote off');
  await c.context.close();

  // The stored keys cannot be read at all: the same visible, blocking state.
  const g = await newContext();
  const b = await g.context.newPage();
  await b.addInitScript(`(() => { const real = Storage.prototype.getItem; Storage.prototype.getItem = function (k) { if (String(k).startsWith('gate.run.') || String(k).startsWith('gate.sendlocks.')) throw new DOMException('denied', 'SecurityError'); return real.call(this, k); }; })()`);
  await b.goto(URL_);
  await text(b, /factory has code/);
  await text(b, /Stored run unreadable/);
  assert.equal(await button(b, 'Create request').isDisabled(), true);
  ok('stored keys that cannot be read: the page says so and blocks');
  await g.context.close();

  // The send lock cannot be written: the wallet is not called.
  const l = await newContext();
  const s = await fresh(l);
  await toRealQuote(s);
  await preflightAndConfirm(s);
  await s.evaluate(`(() => { const real = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (String(k).includes('sendlocks')) throw new DOMException('quota', 'QuotaExceededError'); return real.call(this, k, v); }; })()`);
  await click(s, 'Pay from shielded funds');
  await text(s, /The send lock could not be stored \(quota\), so the wallet was not called\. Nothing was sent\./);
  assert.equal(await calls(s), 0);
  ok('when the send lock cannot be stored, the wallet is not called');
  await l.context.close();

  // Evidence cannot be written: nothing is sent.
  const e = await newContext();
  const q = await fresh(e);
  await toRealQuote(q);
  await preflightAndConfirm(q);
  await e.context.unrouteAll();
  await e.context.route('**/__gate/evidence', (r) => r.fulfill({ status: 500, json: { error: 'simulated disk failure' } }));
  await click(q, 'Pay from shielded funds');
  await text(q, /evidence file could not be written \(simulated disk failure\)\. Nothing was sent/);
  assert.equal(await calls(q), 0);
  assert.equal(await payDisabled(q), true);
  assert.equal(await stored(q, 'gate.sendlocks.v1.mock'), null);
  ok('when the evidence write fails, the wallet is not called and no lock is set');
  await e.context.close();
}

async function resumeWithTwoWallets(receipt: string) {
  const c = await newContext({ wallets: ['SIMULATED Wallet A', 'SIMULATED Wallet B'] });
  const q = await open(c);
  await text(q, /factory has code/);
  await q.getByPlaceholder('.../r#v1...').fill(receipt);
  await click(q, 'Resume');
  await text(q, /from a receipt link: track, settle and verify only/);
  assert.equal(await button(q, /Indicative quote/).isDisabled(), true);
  assert.equal(await button(q, /Create real quote/).isDisabled(), true);
  assert.equal(await q.locator('#pay').count(), 0);
  await text(q, /The invoice address holds/, 30000);
  await text(q, /Pick the EVM wallet for deploy and settle\. Nothing can be prepared until one is picked\./);
  assert.equal(await button(q, /Prepare settle transaction/).isDisabled(), true);
  ok('two wallets announced: no transaction can be prepared until one is picked');
  await q.locator('section', { hasText: '8. Settle' }).getByLabel(/SIMULATED Wallet B/).check();
  assert.equal(await button(q, /Prepare settle transaction/).isDisabled(), false);
  await click(q, /Prepare settle transaction/);
  await text(q, /Check this against your wallet prompt/);
  assert.match(await q.locator('pre.evm-preview').innerText(), /wallet: +SIMULATED Wallet B \(test\.simulated\.simulatedwalletb\)/);
  ok('the picked wallet is shown next to the EVM preview');
  await click(q, 'Cancel');
  await settleAndVerify(q);
  assert.match(await row1(q), /pending restored from a receipt link/);
  ok('resume from the receipt link in a fresh page: settle and verify work, quote and pay stay off');
  await c.context.close();
}

/** The complete run whose evidence file and screenshot are kept. One page load, one file. */
async function fullRun() {
  const dir = resolve(root, 'evidence/g1');
  const before = new Set(readdirSync(dir));
  const c = await newContext({ wallets: ['SIMULATED Wallet A'], capture: false });
  const p = await open(c);
  await text(p, /factory has code/);
  await text(p, /EVM wallet: SIMULATED Wallet A \(test\.simulated\.simulatedwalleta\), the only one announced\./);
  ok('one wallet announced: used and named');
  await newRequest(p);
  await toRealQuote(p);
  await preflightAndConfirm(p);
  await click(p, 'Pay from shielded funds');
  await text(p, /Zcash transaction id:/);
  await settleAndVerify(p);
  await click(p, 'Add criteria to the evidence log');
  await p.waitForTimeout(1500);
  assert.doesNotMatch(await p.locator('body').innerText(), FORBIDDEN);
  await p.screenshot({ path: 'evidence-of-build/mock-run.png', fullPage: true });
  await report(p);
  const written = readdirSync(dir).filter((f) => !before.has(f));
  assert.equal(written.length, 1, written.join(', '));
  assert.match(written[0] as string, /^sim-run-\d{8}T\d{6}Z-[0-9a-f]{8}\.json$/);
  const file = readFileSync(join(dir, written[0] as string), 'utf8');
  assert.deepEqual(file.match(/\w*(balance|maxAmount|spendable|available|amountInUsd|amountOutUsd|signature|correlationId|userAgent)\w*/gi), ['invoiceTokenBalance']);
  assert.doesNotMatch(file, /u1SIMULA/);
  ok(`full run wrote one file through the endpoint: evidence/g1/${written[0]}; the only match of the forbidden field names is invoiceTokenBalance`);
  await c.context.close();
}

async function settleAndVerify(p: Page) {
  await text(p, /The invoice address holds/, 30000);
  await click(p, /Prepare settle transaction/);
  await text(p, /Check this against your wallet prompt/);
  await click(p, 'Open wallet to sign');
  await text(p, /Event history:/);
  await text(p, 'complete');
  await click(p, /Run verifyReceipt/);
  await text(p, /Verdict:/);
  assert.match(await p.getByText(/Code:/).first().innerText(), /PAID_ON_TIME_SHIELDED \| flags: none/);
  await p.waitForTimeout(500);
}
async function report(p: Page) {
  console.log('verdict line:', await p.getByText(/Verdict:/).first().innerText());
  console.log('criteria:', (await p.locator('h3:has-text("Gate G1 criteria") + table').innerText()).replace(/\s+/g, ' '));
  console.log('evidence line:', await p.locator('#run-line').innerText());
}

async function mockRun() {
  const receipt = await guards();
  await twoTabs();
  await restoreAndStorage();
  await resumeWithTwoWallets(receipt);
  await fullRun();
  assert.deepEqual(pageErrors, []);
}

async function realRun() {
  const c = await newContext({ capture: false });
  // Nothing may be written under evidence/g1/ by this drive: answer the evidence endpoint inside the browser.
  await c.context.route('**/__gate/evidence', (r) => r.fulfill({ json: { file: '(not written: headless drive)' } }));
  let quoteRequests = 0;
  await c.context.route('**/v0/quote', (r) => {
    assert.equal((r.request().postDataJSON() as { dry: unknown }).dry, true, 'only dry quotes may be requested');
    quoteRequests++;
    return r.continue();
  });
  const p = await open(c);
  await text(p, 'Noir Wallet not found', 15000);
  console.log('ok  install message shown');
  await text(p, /keccak256\(init code\)|factory has code/, 30000);
  await newRequest(p);
  await p.getByLabel(/I understand that transactions/).check();
  await p.getByPlaceholder(/t1\.\.\./).fill(REFUND);
  await click(p, /Indicative quote/);
  await text(p, /Indicative quote \(validated\)|rejected|Error|HTTP|NETWORK/, 30000);
  console.log('dry quote area:', (await p.locator('h3:has-text("Indicative quote")').count()) ? (await p.locator('pre', { hasText: 'ZEC to pay' }).innerText()).replace(/\n/g, ' | ') : await p.locator('.err').first().innerText());
  console.log('clock note:', (await p.getByText(/clock of this computer/).count()) ? await p.getByText(/clock of this computer/).first().innerText() : 'none (within 60 s of the route)');
  console.log('deployment:', await p.getByText(/On chain:/).innerText());
  console.log('factory recomputation:', await p.getByText(/recomputed from deployer/).innerText());
  console.log('init code check:', (await p.locator('pre', { hasText: 'check: ' }).count()) ? /check: \w+/.exec(await p.locator('pre', { hasText: 'check: ' }).innerText())?.[0] : 'not shown');
  console.log('evm wallet:', await p.locator('.wallet-choice').first().innerText());
  assert.equal(await button(p, /Create real quote/).isDisabled(), true);
  assert.equal(await p.locator('#pay').count(), 0);
  assert.doesNotMatch(await p.locator('body').innerText(), FORBIDDEN);
  console.log(`dry quote requests sent to the route: ${quoteRequests}`);
  await p.screenshot({ path: 'evidence-of-build/real-mode-no-wallet.png', fullPage: true });
  assert.deepEqual(pageErrors, []);
}

try {
  await (mode === 'mock' ? mockRun() : realRun());
  console.log(`${mode} drive finished`);
} finally {
  await browser.close().catch(() => {});
  proc.kill();
  await new Promise((r) => setTimeout(r, 1500));
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    /* the browser may still hold a file */
  }
  console.log(`closed browser ${proc.pid}`);
}
