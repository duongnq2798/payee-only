// Headless drive of the page. Usage: tsx scripts/drive-mock.ts mock|real [--screenshots] [--write-sample]
// (the page must already be served on localhost:5174)
// mock: SIMULATED. Every step with fakes, plus the guards. Every scenario, the complete run included, answers the
//       evidence endpoint inside the browser. One part (pinAfterEntries) opens the page in real mode, with a SIMULATED EVM
//       wallet and a SIMULATED chain answered inside the page: the simulation never asks for 56.json.
// real: no wallet; stops after one dry quote. The evidence endpoint is answered inside the browser.
// WITHOUT A FLAG A DRIVE WRITES NOTHING INSIDE THE PROJECT: `git status` is the same before and after. What a flag writes:
//   --screenshots    mock: apps/gate/evidence-of-build/mock-run.png            (the complete SIMULATED run)
//                    real: apps/gate/evidence-of-build/real-mode-no-wallet.png (real mode without a wallet, taken
//                          BEFORE the dry quote is asked for: no answer of the route is ever in a file of the project)
//   --write-sample   mock only. The complete run posts to the real endpoint, which writes one
//                    evidence/g1/sim-run-*.json (the sample kept in the repository), and both screenshots are taken in
//                    the same run: after the simulation it opens the page once in real mode without a wallet for
//                    real-mode-no-wallet.png. That part asks the route for nothing.
//   --only=a,b       mock only, for work on the drive itself: runs the named parts (see mockRun) and ends with the
//                    line "PARTIAL mock drive", never with "mock drive finished". Not an acceptance run.
//   --no-quote       real only, for work on the drive itself: leaves out the part that asks the route for the dry
//                    quote and ends with the line "PARTIAL real drive". Not an acceptance run.
// Nothing here deletes a file under evidence/ or contracts/. The only folder removed is the browser profile that this
// run created in the OS temp directory.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { USDT_BNB, implementationAddress, invoiceAddress, invoiceId, refHash, type Terms } from '@zecpay/core';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import * as sim from '../review4/_d';

const mode = process.argv[2] === 'real' ? 'real' : 'mock';
const writeSample = process.argv.includes('--write-sample');
if (writeSample && mode !== 'mock') throw new Error('--write-sample belongs to the mock drive: tsx scripts/drive-mock.ts mock --write-sample');
/** For work on the drive itself: `--only=deployment,fullRun` runs these parts of the mock drive only. Such a run is no acceptance run and says so. */
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',').filter(Boolean) ?? null;
if (only && (mode !== 'mock' || writeSample)) throw new Error('--only is for the mock drive without --write-sample');
/** For work on the drive itself: `real --no-quote` leaves out the part that asks the route for the dry quote. No acceptance run. */
const noQuote = process.argv.includes('--no-quote');
/** W5: a screenshot is a file inside the project, so it is taken only when a flag asks for it. */
const screenshots = writeSample || process.argv.includes('--screenshots');
if (noQuote && (mode !== 'real' || screenshots)) throw new Error('--no-quote is for the real drive without a flag that writes files');
const chrome = resolve(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const PAYEE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'; // anvil account 1: a public address, no key used
const REFUND = 't1Jw86jw3LnYi49i7qW1f1zCuem7tZX1BEJ'; // public throwaway address from spike evidence, dry quote only
const OTHER_T = 't1QB647tKsHkF5Y3L4eJyYuNz3TrSFmxPsM'; // public test address of scripts/synthetic-link.ts
/** R1 (docs/gate-feedback-6.md): the real mode works at localhost only. */
const REAL_URL = 'http://localhost:5174/';
const URL_ = mode === 'mock' ? `${REAL_URL}?mock=1` : REAL_URL;
const SHOTS = resolve(root, 'apps/gate/evidence-of-build');
const FORBIDDEN = /anonymous|untraceable|private payment|zero risk|production secure|guaranteed/i;

const EVIDENCE_DIR = resolve(root, 'evidence/g1');
const evidenceBefore = readdirSync(EVIDENCE_DIR).sort();
/** W5: names and content hashes of every file a drive could write to inside the project, taken before and after. */
function projectFiles(): string {
  const dirs = [EVIDENCE_DIR, resolve(root, 'apps/gate/evidence-of-build'), resolve(root, 'contracts/deployments')];
  return dirs
    .flatMap((d) => (existsSync(d) ? readdirSync(d).sort().map((f) => `${d.slice(root.length + 1).replaceAll('\\', '/')}/${f} ${createHash('sha256').update(readFileSync(join(d, f))).digest('hex')}`) : [`${d} (absent)`]))
    .join('\n');
}
const filesBefore = projectFiles();
const MOCK_DEPLOY_TX = `0x${'d4'.repeat(32)}`; // src/mock.ts: SIMULATED deployment transaction
const ROUTE_TEXT = 'TEXT-CHOSEN-BY-THE-SIMULATED-ROUTE'; // src/mock.ts MOCK_ROUTE_TEXT
const NO_MATCH = 'the saved request does not match the deployment file; discard the run'; // src/App.tsx
/** A character that is not seen or that changes the reading order. None may be on the page. */
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/;
const NOT_WRITTEN = /The evidence file could not be written \(simulated disk failure\)\. Nothing was sent\./;

const profile = mkdtempSync(join(tmpdir(), 'gate-chrome-'));
// Without the three switches the renderers of background tabs run at idle priority and starve on a loaded machine.
// The last three keep the browser from fetching its own models and components into the profile in the background:
// those files were still held by a helper process after the browser had exited, and the profile could not be removed.
const proc = spawn(
  chrome,
  ['--headless=new', '--hide-scrollbars', '--remote-debugging-port=9333', `--user-data-dir=${profile}`, '--no-first-run', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling', '--disable-background-networking', '--disable-component-update', '--disable-features=OptimizationHints,OptimizationHintsFetching,OptimizationGuideModelDownloading,OptimizationTargetPrediction', 'about:blank'],
  { stdio: 'ignore' },
);
const exited = new Promise<void>((done) => proc.once('exit', () => done()));
console.log(`browser pid ${proc.pid}`);
const browser = await (async () => {
  let last: unknown;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try {
      return await chromium.connectOverCDP('http://127.0.0.1:9333');
    } catch (e) {
      last = e;
    }
  }
  proc.kill();
  throw last;
})();

interface Snapshot {
  entries: Array<{ step: number; event: string; data?: Record<string, unknown> }>;
}
/** One browser context = one localStorage, like the tabs of one profile. */
interface Ctx {
  context: BrowserContext;
  /** Latest snapshot captured for each evidence file name, in the order the files appeared. */
  files: Map<string, Snapshot>;
  events(): Snapshot['entries'];
  /** POSTs to the deployment endpoint. They are answered here and never reach the real endpoint. */
  deployPosts: string[];
}
const pageErrors: string[] = [];
const dialogs: string[] = [];
let acceptDialogs = true;

/** SIMULATED EIP-6963 wallets: announced on request, never able to do anything. */
const announce = (names: string[]) =>
  `window.addEventListener('eip6963:requestProvider', () => { for (const n of ${JSON.stringify(names)}) window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: { uuid: n, name: n, rdns: 'test.simulated.' + n.replace(/\\W/g, '').toLowerCase() }, provider: { request: async () => { throw new Error('simulated provider'); } } } })); });`;

async function newContext(opts: { wallets?: string[]; capture?: boolean } = {}): Promise<Ctx> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  // On a computer whose processors are all busy, Chrome needs seconds to start the process of a new page (measured
  // 2026-12-23: up to 4.7 s, twice more than 30 s; the server answered in 35 ms at most). The drive tests the page, not the speed.
  context.setDefaultNavigationTimeout(90_000);
  await context.addInitScript(TRACK_FETCH);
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
  const deployPosts: string[] = [];
  await context.route('**/__gate/deployment', (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    deployPosts.push(r.request().postData() ?? '');
    return r.fulfill({ status: 400, json: { error: 'answered by the drive: not forwarded' } });
  });
  return { context, files, events: () => [...files.values()].flatMap((f) => f.entries), deployPosts };
}
/**
 * In every page of the drive: counts the requests to the page's own local endpoints (/__gate/..., the only ones that
 * can write a file inside the project) that the page has started and that are not answered yet, and lets the drive end
 * the page's sending (`__driveQuiet()`: no new request of any kind starts, and the promise resolves when every counted
 * one has its answer). The page's own code is not changed: it calls the same `fetch`, which is passed through.
 */
const TRACK_FETCH = `(() => {
  const real = window.fetch.bind(window);
  let open = 0, closed = false;
  const waiting = [];
  const done = () => { open--; if (open === 0) waiting.splice(0).forEach((w) => w()); };
  window.fetch = (...a) => {
    if (closed) return Promise.reject(new TypeError('the drive has closed this page'));
    const p = real(...a);
    if (String(a[0] && a[0].url ? a[0].url : a[0]).includes('/__gate/')) {
      open++;
      p.then(done, done);
    }
    return p;
  };
  window.__driveQuiet = () => { closed = true; return open === 0 ? Promise.resolve(0) : new Promise((r) => waiting.push(() => r(open))); };
})()`;

/**
 * Close a context so that nothing its pages still send can reach the server. Seen twice on a busy machine: a page
 * was posting its evidence while it was closed, and a sim-run file appeared in evidence/g1 (a page load of a paid run
 * writes from the start since W2, so such a post is on its way more often). The cause, shown with a probe server: a
 * request that is held for its answer here is let through to the network when its page is closed. So before a page
 * is closed it is told to start no further request, and the drive waits until every request to a local endpoint
 * that it had started is answered. Only then is the context closed.
 */
async function shut(c: Ctx): Promise<void> {
  const quiet = (p: Page) => p.evaluate('window.__driveQuiet ? window.__driveQuiet() : 0').catch(() => 0);
  const all = Promise.all(c.context.pages().map(quiet));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((r) => (timer = setTimeout(() => r('late'), 20000)));
  const outcome = await Promise.race([all, late]);
  clearTimeout(timer);
  if (outcome === 'late') throw new Error('a page still had an unanswered request to a local endpoint 20 s after it was told to stop sending: not closing it, the request could reach the real endpoint');
  await c.context.close();
}
/** Wait until a condition holds (the page writes evidence and storage a moment after the screen changes). */
async function until(cond: () => boolean | Promise<boolean>, what: string, ms = 15000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
const lockCount = async (p: Page) => Object.keys(JSON.parse((await stored(p, 'gate.sendlocks.v1.mock')) ?? '{}') as object).length;
const rendered = async (p: Page) => (await p.locator('#root').innerHTML()).length;
const quoteLine = async (p: Page, which: 'Real' | 'Indicative') => ((await p.getByText(new RegExp(`^${which} quote needs:`)).count()) ? (await p.getByText(new RegExp(`^${which} quote needs:`)).first().innerText()).replace(/\s+/g, ' ') : '');
const START_OVER = /discard the run to get a new one|create a new request and quote|create a new quote|create a new real quote|start a new request/;
const NO_STORAGE_EVENTS = `(() => { const add = window.addEventListener.bind(window); window.addEventListener = (t, ...r) => { if (t !== 'storage') add(t, ...r); }; })()`;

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
const text = (p: Page, t: string | RegExp, timeout = 45000) => p.getByText(t).first().waitFor({ timeout });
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

  await mockCall(p, `setFault('dry-with-deposit')`);
  await click(p, /Indicative quote/);
  await text(p, /quote rejected: DRY_DEPOSIT_ADDRESS \(expected no deposit address in the answer to a dry request; the address that was sent is not shown\)/);
  await text(p, /The route answered an indicative request with a deposit address\. No address from that answer is shown or used/);
  assert.equal(await has(p, /Indicative quote \(validated\)/), false);
  assert.doesNotMatch(await p.locator('section', { hasText: '5. Quote' }).innerText(), /t1[1-9A-HJ-NP-Za-km-z]{33}/);
  assert.equal(await button(p, /Create real quote/).isDisabled(), true);
  await until(() => JSON.stringify(c.events().filter((e) => e.event === 'quote.error').at(-1)?.data ?? null).includes('DRY_DEPOSIT_ADDRESS'), 'the refused dry answer in the evidence snapshot');
  assert.doesNotMatch(JSON.stringify(c.events().filter((e) => e.step === 5)), /"depositAddress":\s*"t1/);
  assert.deepEqual((c.events().filter((e) => e.event === 'quote.error').at(-1)?.data as { error: { rejected: string[] } }).error.rejected, ['DRY_DEPOSIT_ADDRESS']);
  await mockCall(p, `setFault(null)`);
  ok('an answer to a dry request that carries a deposit address is refused: reason shown, no address shown or recorded, no real quote');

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

  // W8: the deliberate decline of the first attempt, and what it means when the page does not recognise it.
  const FIRST = /At your first Pay, decline once in the wallet on purpose before you approve\. The page should then say that nothing was sent and that you can press Pay again\. If a box with steps appears instead, follow it\.$/; // R3 (docs/gate-feedback-6.md)
  assert.match((await p.locator('#first-decline').innerText()).replace(/\s+/g, ' '), FIRST);
  assert.match(await p.locator('#side-panel').innerText(), /^Close the side panel of Noir Wallet first, or switch Sidebar off in the wallet's menu\./);
  await mockCall(p, `setFault('wallet-reject')`);
  await click(p, 'Pay from shielded funds');
  await text(p, /The wallet reports that this payment was declined, or that its window closed without an answer\. Nothing was sent\. You can press Pay again\./); // R2
  await until(() => c.events().some((e) => e.event === 'pay.declined'), 'the entry pay.declined');
  assert.deepEqual(c.events().find((e) => e.event === 'pay.declined')?.data, { providerCode: 4001, recognisedBy: 'code' });
  assert.equal(await payDisabled(p), false);
  assert.equal(await p.locator('#first-decline').count(), 1);
  ok('user rejection (provider code 4001) releases the lock: Pay enabled again; the hint about the deliberate decline of the first attempt stands above Pay');

  await mockCall(p, `setFault('wallet-unknown')`);
  const before = await calls(p);
  const oldDeposit = (await walletArgs(p)).to;
  await mockCall(p, 'doublePay()');
  await text(p, /this page has no transaction id/);
  assert.equal((await calls(p)) - before, 1);
  assert.equal(await payDisabled(p), true);
  ok('two synchronous pay() calls made one wallet call; unknown error leaves Pay disabled');

  // R3 (docs/gate-feedback-6.md): the steps, with what decides before a run is discarded.
  const STEPS = [
    /Open Activity in Noir Wallet and let the wallet finish syncing\. An entry marked Pending, Submitted or Confirming means that the payment may be on its way or has gone out: wait, and do not discard this run\. Wait at least 30 minutes after the attempt \(made .+\) before you conclude that nothing was sent\./,
    /If Activity shows a transaction id for this payment, or the route shows one, paste it below\./,
    /Discard this run only when all four are true: at least 30 minutes have passed since the attempt; the wallet has finished syncing; Activity has no entry for this payment, or shows it as Cancelled or Failed; the shielded balance has not gone down\. Then start a new request \(new deposit address\)\./,
  ];
  assert.equal(await p.locator('#step-6 p.err').first().innerText(), 'The wallet reported an error: simulated: the wallet window closed without an answer. Do not send again before you have followed the steps below.');
  for (const s of STEPS) assert.equal(await has(p, s), true, String(s));
  await click(p, 'Check the route for this deposit address');
  await text(p, /The route reports no deposit yet/);
  // W8: inside the box of the three steps, and nowhere else while the outcome is unclear.
  assert.match(
    (await p.locator('#unclear #decline-note').innerText()).replace(/\s+/g, ' '),
    /^If you declined in the wallet yourself and this box appeared all the same, the wallet gave an answer that this page does not know\. After your own decline, with nothing new in Activity and an unchanged shielded balance, you can discard this run at once\.$/,
  );
  assert.equal(await p.locator('#first-decline').count(), 0);
  ok('unclear outcome: the three steps and the route check are on the page; the note on a decline the page did not recognise is inside the box of the three steps');

  const UNCLEAR_REASON = 'the wallet was already asked to pay this deposit address or invoice: follow the three steps in step 6.';
  const reasonLines = async () => {
    assert.equal(await whyOff(p), `Pay is off: ${UNCLEAR_REASON}`);
    assert.equal(await quoteLine(p, 'Real'), `Real quote needs: ${UNCLEAR_REASON}`);
    const outside = (await p.locator('body').innerText()).replace(await p.locator('#unclear').innerText(), '');
    assert.equal(await has(p, /Time left before the deadline/), false);
    return (outside.match(new RegExp(START_OVER, 'g')) ?? []).filter((m) => m !== 'start a new request');
  };
  assert.deepEqual(await reasonLines(), []);
  await mockCall(p, `advanceMinutes(95)`);
  await p.waitForTimeout(1500);
  assert.deepEqual(await reasonLines(), []);
  ok('unclear outcome: the reason lines next to the buttons point to the three steps and nothing else, also 25 minutes before the deadline (no "start over" wording outside the box)');

  await mockCall(p, `setFault('route-bad-lists')`);
  await click(p, 'Check the route for this deposit address');
  await text(p, /The route has seen a deposit for this address \(state \w+, transaction a1a1\w+\)\. Its list of Zcash transactions could not be read in full \(entry 2: a number in the origin hash list; entry 3: a text of 34 characters that is not a transaction hash in the origin hash list\)\. Do not discard this run\./);
  assert.doesNotMatch(await p.locator('#route-seen').innerText(), new RegExp(ROUTE_TEXT));
  ok('route check with entries that cannot be read: position and kind are named, the entry itself is not shown, and the run is not to be discarded');

  // W7: a record whose swapDetails is no object is an answer of the route, not "no deposit yet".
  await mockCall(p, `setFault('route-bad-details')`);
  await click(p, 'Check the route for this deposit address');
  await text(p, /The route answered for this address with a record that this page cannot read \(BAD_RESPONSE: swapDetails of the status record is a text of 34 characters, not an object: the record cannot be read\)\. Treat it as a deposit that was seen: do not discard this run\./);
  assert.doesNotMatch(await p.locator('#route-seen').innerText(), new RegExp(ROUTE_TEXT));
  await mockCall(p, `setFault(null)`);
  ok('route check with a swapDetails that is no object: the page says that the record cannot be read and that the run is not to be discarded');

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
  await until(() => dialogs.length > 0, 'the question before a run with a send lock is discarded');
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0] as string, /may have sent a payment to t1\w+ and this page has no transaction id/);
  assert.match(dialogs[0] as string, /only when all four are true: at least 30 minutes have passed since the attempt; the wallet has finished syncing; Activity has no entry for this payment, or shows it as Cancelled or Failed; the shielded balance has not gone down\./); // R3
  assert.ok((dialogs[0] as string).includes(oldDeposit));
  assert.notEqual(await stored(p, 'gate.run.v1.mock'), null);
  acceptDialogs = true;
  await click(p, 'Discard this run');
  await p.getByRole('button', { name: 'Create request' }).waitFor();
  assert.equal(await p.getByText(/Restored run from/).count(), 0);
  await text(p, /factory has code/);
  await p.waitForTimeout(500);
  // Nothing of the new page load is written before a click: the note of the discarded run stays in the browser.
  assert.equal(c.events().some((e) => e.event === 'run.previous-discarded'), false);
  assert.notEqual(await stored(p, 'gate.discarded.v1.mock'), null);
  await newRequest(p);
  await until(() => c.events().some((e) => e.event === 'run.previous-discarded'), 'the note of the discarded run in an evidence snapshot');
  const after = c.events().find((e) => e.event === 'run.previous-discarded');
  assert.equal(after?.data?.depositAddress, oldDeposit);
  await until(async () => (await stored(p, 'gate.discarded.v1.mock')) === null, 'the note of the discarded run leaving the browser');
  ok('discard asks with the deposit address; the next evidence file records the discarded deposit address, at the first click and not at the page load');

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
  await text(p, /The wallet reported an error: simulated: a rejection with code 5000\. Do not send again before you have followed the steps below\./); // R3
  assert.equal(await payDisabled(p), true);
  await until(() => (c.events().filter((e) => e.event === 'pay.error').at(-1)?.data as { providerCode?: number } | undefined)?.providerCode === 5000, 'provider code 5000 in the evidence snapshot');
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
  await shut(c);
  return receipt;
}

async function twoTabs() {
  const c = await newContext();
  const a = await fresh(c);
  const b = await open(c); // restores the request, then is left alone
  await text(b, /Restored run from/);
  // Tab D gets no storage events: only the re-read at the moment of acting can stop it.
  const d = await c.context.newPage();
  await d.addInitScript(NO_STORAGE_EVENTS);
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
  // Not a fixed wait: on a busy machine the question came later than 500 ms (seen once, with the processor at 100%).
  await until(() => dialogs.length > 0, 'the question before the second tab discards a run with a send lock');
  assert.equal(dialogs.length, 1);
  assert.notEqual(await stored(b, 'gate.run.v1.mock'), null);
  acceptDialogs = true;
  ok('"Discard this run" in the second tab asks first (decided from the stored locks)');
  await shut(c);

  // A tab that already holds a validated quote and a passed pre-flight while another tab pays (no storage events).
  const f = await newContext();
  const first = await fresh(f);
  const held = await f.context.newPage();
  await held.addInitScript(NO_STORAGE_EVENTS);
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
  await shut(f);

  // Another tab is at the wallet for this invoice: the Web Lock stops the send before any wallet call.
  const e = await newContext();
  const p = await fresh(e);
  const invoiceId = /invoiceId: +(0x[0-9a-f]{64})/.exec(await p.locator('pre', { hasText: 'invoiceId:' }).first().innerText())?.[1];
  await toRealQuote(p);
  await preflightAndConfirm(p);
  const q = await open(e, 'http://localhost:5174/?mock=2');
  await text(q, /Unknown mock value/);
  ok('?mock=2 stops with a notice instead of running real mode');
  await q.evaluate(`void navigator.locks.request('gate.pay.mock.${invoiceId}', () => new Promise(() => {}))`);
  await click(p, 'Pay from shielded funds');
  await text(p, /Another tab of this page is at the wallet/);
  assert.equal(await calls(p), 0);
  ok('while another tab holds the pay lock of the invoice, Pay makes no wallet call');
  await shut(e);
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
  assert.equal((await walletArgs(p)).amount, '0.00204321');
  assert.equal(await payDisabled(p), true);
  ok('the amount shown for the wallet is formatted from the integer, not taken from the stored string');

  // Typed id: criterion 1 is not passed by it.
  await p.getByLabel(/Wallet shows the transaction but this page has no id/).fill('cd'.repeat(32));
  await click(p, 'Use this id');
  await text(p, /Zcash transaction id:/);
  assert.match(await row1(p), /fail the id was typed in: the wallet did not return it to this page/); // R9
  await click(p, 'Add criteria to the evidence log');
  await p.reload();
  await text(p, /Restored run from/);
  assert.match(await row1(p), /fail the id was typed in: the wallet did not return it to this page/); // R9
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
  await shut(c);

  // The stored keys cannot be read at all: the same visible, blocking state.
  const g = await newContext();
  const b = await g.context.newPage();
  await b.addInitScript(`(() => { const real = Storage.prototype.getItem; Storage.prototype.getItem = function (k) { if (String(k).startsWith('gate.run.') || String(k).startsWith('gate.sendlocks.')) throw new DOMException('denied', 'SecurityError'); return real.call(this, k); }; })()`);
  await b.goto(URL_);
  await text(b, /factory has code/);
  await text(b, /Stored run unreadable/);
  assert.equal(await button(b, 'Create request').isDisabled(), true);
  ok('stored keys that cannot be read: the page says so and blocks');
  await shut(g);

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
  await shut(l);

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
  await shut(e);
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
  assert.match(await row1(q), /pending cannot be judged: restored from a receipt link, this page did not send it/); // R9
  ok('resume from the receipt link in a fresh page: settle and verify work, quote and pay stay off');
  await shut(c);
}

/**
 * The complete run whose screenshot is kept. One page load, one evidence snapshot. The snapshot is answered inside the
 * browser; only with --write-sample does it go to the real endpoint, which then writes one sim-run file.
 */
async function fullRun() {
  const c = await newContext({ wallets: ['SIMULATED Wallet A'], capture: !writeSample });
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
  if (screenshots) {
    await p.screenshot({ path: join(SHOTS, 'mock-run.png'), fullPage: true });
    console.log('wrote apps/gate/evidence-of-build/mock-run.png (asked for by a flag)');
  }
  await report(p);
  const FIELDS = /\w*(balance|maxAmount|spendable|available|amountInUsd|amountOutUsd|signature|correlationId|userAgent)\w*/gi;
  if (writeSample) {
    const written = readdirSync(EVIDENCE_DIR).filter((f) => !evidenceBefore.includes(f));
    assert.equal(written.length, 1, written.join(', '));
    assert.match(written[0] as string, /^sim-run-\d{8}T\d{6}Z-[0-9a-f]{8}\.json$/);
    const file = readFileSync(join(EVIDENCE_DIR, written[0] as string), 'utf8');
    assert.deepEqual(file.match(FIELDS), ['invoiceTokenBalance']);
    assert.doesNotMatch(file, /u1SIMULA/);
    assert.equal((JSON.parse(file) as { simulated: boolean }).simulated, true);
    ok(`full run, --write-sample: one file written through the endpoint: evidence/g1/${written[0]}; the only match of the forbidden field names is invoiceTokenBalance`);
  } else {
    assert.equal(c.files.size, 1, [...c.files.keys()].join(', '));
    const [name, snapshot] = [...c.files.entries()][0] as [string, Snapshot & { simulated?: boolean; mode?: string }];
    assert.match(name, /^evidence\/g1\/sim-run-\d{8}T\d{6}Z-[0-9a-f]{8}\.json$/);
    const body = JSON.stringify(snapshot);
    assert.deepEqual(body.match(FIELDS), ['invoiceTokenBalance']);
    assert.doesNotMatch(body, /u1SIMULA/);
    assert.deepEqual([snapshot.simulated, snapshot.mode], [true, 'simulation']);
    assert.deepEqual(readdirSync(EVIDENCE_DIR).sort(), evidenceBefore);
    ok(`full run: one evidence snapshot of ${snapshot.entries.length} entries, answered inside the browser (${name} was NOT written); the only match of the forbidden field names is invoiceTokenBalance; evidence/g1 unchanged`);
  }
  assert.deepEqual(c.deployPosts, []);
  await shut(c);
}

/** V8: a page that is only looked at writes nothing. Run against the REAL evidence endpoint (nothing is answered here). */
async function lookOnly() {
  const c = await newContext({ capture: false });
  const posts: string[] = [];
  c.context.on('request', (r) => {
    if (r.url().includes('/__gate/evidence')) posts.push(r.method());
  });
  const p = await open(c);
  await text(p, /factory has code/);
  await text(p, /kept in memory: a file is written at your first click that adds an entry/);
  await p.getByPlaceholder('0x...').fill(PAYEE); // typing is not a click
  await p.mouse.move(300, 300);
  await p.waitForTimeout(3000);
  assert.deepEqual(posts, []);
  assert.deepEqual(readdirSync(EVIDENCE_DIR).sort(), evidenceBefore);
  assert.match(await p.locator('#run-line').innerText(), /evidence files of this run: not written yet \| \d+ entries of this page load kept in memory/);
  await shut(c);
  await new Promise((r) => setTimeout(r, 500));
  assert.deepEqual(readdirSync(EVIDENCE_DIR).sort(), evidenceBefore);
  ok('a page load without any click, against the real endpoint: 0 requests to /__gate/evidence, evidence/g1 unchanged, also after the page is closed');

  // The same page load with the endpoint answered here: the entries of before the click arrive with the first entry after it.
  const d = await newContext();
  const q = await open(d);
  await text(q, /factory has code/);
  await q.waitForTimeout(1000);
  assert.equal(d.files.size, 0);
  await q.evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Re-check').click()`); // a click made by a script
  await q.waitForTimeout(1000);
  assert.equal(d.files.size, 0);
  const heldBefore = Number(/(\d+) entr/.exec(await q.locator('#run-line').innerText())?.[1]);
  assert.ok(heldBefore >= 3, `entries held: ${heldBefore}`);
  await click(q, 'Re-check');
  await until(() => d.files.size === 1, 'the first evidence snapshot');
  await until(() => d.events().length >= heldBefore + 1, 'the held entries in the snapshot');
  const names = d.events().map((e) => e.event);
  assert.ok(names.includes('wallet.detect') && names.filter((n) => n === 'deployment.check').length >= 3, names.join(','));
  assert.doesNotMatch(await q.locator('#run-line').innerText(), /kept in memory/);
  ok(`a click made by a script writes nothing; the first click of the operator writes one snapshot that holds the ${heldBefore} earlier entries too (${names.join(', ')})`);
  await shut(d);
}

/** V1: a quote restored from the browser is never paid, also when the lock that made it restorable is released. */
async function restoredQuoteIsNotPaid() {
  const c = await newContext();
  const a = await fresh(c);
  await toRealQuote(a);
  await preflightAndConfirm(a);
  const validated = await walletArgs(a);
  await mockCall(a, `setFault('wallet-reject')`);
  await mockCall(a, 'holdWallet()');
  await click(a, 'Pay from shielded funds');
  await text(a, /Waiting for the wallet/);
  await until(async () => (await lockCount(a)) === 2, 'the two send locks');

  // Opened while the first tab is at the SIMULATED wallet prompt: both restore the quote, for display only.
  const b = await open(c);
  const d = await c.context.newPage(); // gets no storage events: only the rule on the restored quote can stop it
  await d.addInitScript(NO_STORAGE_EVENTS);
  d.on('pageerror', (e) => pageErrors.push(e.message));
  await d.goto(URL_);
  for (const t of [b, d]) {
    await text(t, /Restored run from/);
    await text(t, /Quote of this run, restored from this browser: for display only, it cannot be paid again/);
    assert.equal((await walletArgs(t)).to, validated.to);
    assert.equal(await payDisabled(t), true);
  }

  await mockCall(a, 'releaseWallet()'); // the operator declines in the first tab: provider code 4001
  await text(a, /The wallet reports that this payment was declined/); // R2
  assert.equal(await lockCount(a), 0);

  await text(b, /This run changed in another tab/);
  assert.equal(await has(d, /This run changed in another tab/), false);
  for (const t of [b, d]) {
    await walletAndTerms(t);
    assert.equal(await button(t, /Pre-flight/).isDisabled(), true);
    await text(t, /Pre-flight is off: this quote was restored from this browser and is shown only: create a new real quote\./);
    await t.getByLabel(/I will send/).check();
    assert.equal(await payDisabled(t), true);
    assert.match(await whyOff(t), /this quote was restored from this browser and is shown only: create a new real quote/);
    await mockCall(t, 'doublePay()');
    await t.waitForTimeout(500);
    assert.equal(await calls(t), 0);
  }
  assert.match(await whyOff(b), /this run changed in another tab: reload the page/);
  assert.equal(await calls(a), 1);
  assert.equal(await lockCount(a), 0);
  ok('two tabs, decline (4001) in the first: the second tab is marked as changed by the change of the send locks; Pre-flight and Pay stay off for the restored quote in both other tabs, 0 wallet calls from them');

  // After a reload the restored quote is gone (nothing was sent, no lock): a new real quote is needed.
  await d.reload();
  await text(d, /Restored run from/);
  await text(d, /The quote saved before the reload is not used again/);
  assert.equal(await d.locator('#pay').count(), 0);
  // The first tab, which validated the quote itself in this page load, may pay it again after the 4001 decline.
  assert.equal(await payDisabled(a), false);
  ok('after a reload the released quote is not shown as payable; the tab that validated it keeps Pay after its own 4001 decline');
  await shut(c);
}

/** V10: the browser asks before the page is left while the wallet is asked, and not at other times. */
async function leaveWhileAsked() {
  const c = await newContext();
  const p = await fresh(c);
  const kinds: string[] = [];
  p.on('dialog', (d) => kinds.push(d.type()));
  await toRealQuote(p);
  await preflightAndConfirm(p);
  await p.reload();
  await text(p, /Restored run from/);
  assert.equal(kinds.join(','), '');
  await toRealQuote(p);
  await preflightAndConfirm(p);
  await mockCall(p, 'holdWallet()');
  await click(p, 'Pay from shielded funds');
  await text(p, /Waiting for the wallet/);
  await until(async () => (await lockCount(p)) === 2, 'the two send locks');
  acceptDialogs = false; // the operator answers "stay on the page"
  await p.reload({ timeout: 4000 }).catch(() => {});
  await until(() => kinds.includes('beforeunload'), 'the beforeunload prompt', 8000);
  assert.equal(kinds.join(','), 'beforeunload');
  acceptDialogs = true;
  await text(p, /Waiting for the wallet/);
  assert.equal(await calls(p), 1);
  await mockCall(p, 'releaseWallet()');
  await text(p, /Zcash transaction id:/);
  kinds.length = 0;
  await p.reload();
  await text(p, /Restored run from/);
  assert.equal(kinds.join(','), '');
  ok('leaving the page: no prompt before Pay; a beforeunload prompt while the wallet is asked (the operator stays, the answer still arrives, one wallet call); no prompt after the transaction id');

  // X2: the same for the EVM wallet, at the settle and at the deployment, with a line that says what the page waits for.
  const EVM_WAIT = 'Waiting for the EVM wallet: answer in its window and stay on this page.';
  const evmAsked = async (what: 'settle' | 'deployment', step: number, answered: RegExp) => {
    const sent = await mockCall<number>(p, 'evmCalls()');
    await click(p, new RegExp(`Prepare ${what} transaction`));
    await text(p, /Check this against your wallet prompt/);
    await mockCall(p, 'holdWallet()');
    kinds.length = 0;
    await click(p, 'Open wallet to sign');
    await p.locator(`#step-${step} .waits`, { hasText: EVM_WAIT }).waitFor();
    assert.equal(await mockCall<number>(p, 'evmCalls()'), sent + 1);
    acceptDialogs = false;
    await p.reload({ timeout: 4000 }).catch(() => {});
    await until(() => kinds.includes('beforeunload'), `the beforeunload prompt at the ${what}`, 8000);
    acceptDialogs = true;
    assert.equal(kinds.join(','), 'beforeunload');
    assert.equal(await p.locator(`#step-${step} .waits`, { hasText: EVM_WAIT }).count(), 1);
    await mockCall(p, 'releaseWallet()');
    await text(p, answered);
    assert.equal(await p.locator('.waits').count(), 0);
    assert.equal(await mockCall<number>(p, 'evmCalls()'), sent + 1);
    kinds.length = 0;
    await p.reload();
    await text(p, /Restored run from/);
    assert.equal(kinds.join(','), '');
  };
  await text(p, /The invoice address holds/, 30000);
  await evmAsked('settle', 8, /Event history:/);
  await text(p, /factory has code/);
  await mockCall(p, 'setFactoryAbsent(true)');
  await click(p, 'Re-check');
  await text(p, /check: PASS/);
  await evmAsked('deployment', 1, /factory has code/);
  ok(`the EVM wallet is asked (settle, deployment): the step says "${EVM_WAIT}", a reload asks first (the operator stays, the answer still arrives, one transaction), and neither is there after the answer`);
  await shut(c);
}

/** V10: each case of review/storage-faults.ts leaves a visible state, never a blank page. */
async function storageFaultCases() {
  const set = (p: Page, key: string, value: string) => p.evaluate(`localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(value)})`);
  const withQuote = async () => {
    const c = await newContext();
    const p = await fresh(c);
    await toRealQuote(p);
    return { c, p };
  };
  const blocked = async (p: Page, shown: RegExp) => {
    await text(p, /Gate G1 runner/);
    assert.ok((await rendered(p)) > 2000, 'the page is rendered');
    await text(p, shown);
    assert.equal(await button(p, /Create real quote/).isDisabled(), true);
    assert.equal(await button(p, /Indicative quote/).isDisabled(), true);
    assert.equal(await button(p, 'Resume').isDisabled(), true);
    assert.equal(await p.locator('#pay').count() === 0 || (await payDisabled(p)), true);
    assert.equal(await button(p, 'Discard stored data').isVisible(), true);
  };
  for (const [n, what, value] of [[1, 'the lock value is not JSON', '{oops'], [2, 'the lock value is "null"', 'null']] as const) {
    const { c, p } = await withQuote();
    await set(p, 'gate.sendlocks.v1.mock', value);
    await p.reload();
    await blocked(p, /Stored run unreadable \(send locks: .+; treated as locked\)\. Nothing is sent from this page until it is discarded/);
    ok(`storage case ${n}, ${what}: the page says "Stored run unreadable (send locks: ...; treated as locked)", shows the raw text, quoting, paying and resuming are off`);
    await shut(c);
  }
  {
    const { c, p } = await withQuote();
    await p.evaluate(`(() => { const k = 'gate.run.v1.mock'; const j = JSON.parse(localStorage.getItem(k)); j.txid = 'xyz'; localStorage.setItem(k, JSON.stringify(j)); })()`);
    await p.reload();
    await blocked(p, /Stored run unreadable: stored run: bad transaction id/);
    assert.equal(await button(p, 'Create request').isDisabled(), true);
    ok('storage case 3, the stored transaction id is "xyz": "Stored run unreadable: stored run: bad transaction id", everything off, the stored text shown');
    await shut(c);
  }
  {
    const { c, p } = await withQuote();
    await p.evaluate(`localStorage.setItem('gate.run.v1.mock', localStorage.getItem('gate.run.v1.mock').slice(0, 200))`);
    await p.reload();
    await blocked(p, /Stored run unreadable: /);
    assert.equal(((await stored(p, 'gate.run.v1.mock')) ?? '').length, 200);
    ok('storage case 4, the stored run is cut short: "Stored run unreadable", the cut text is shown and still stored');
    await shut(c);
  }
  {
    const c = await newContext();
    const p = await c.context.newPage();
    p.on('pageerror', (e) => pageErrors.push(e.message));
    await p.addInitScript(`(() => { const real = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (String(k).startsWith('gate.run.') || String(k).startsWith('gate.sendlocks.')) throw new DOMException('quota', 'QuotaExceededError'); return real.call(this, k, v); }; })()`);
    await p.goto(URL_);
    await text(p, /factory has code/);
    await newRequest(p);
    await text(p, /the run cannot be stored in this browser \(quota\); quoting and paying are off/);
    assert.ok((await rendered(p)) > 2000);
    await walletAndTerms(p);
    assert.equal(await button(p, /Create real quote/).isDisabled(), true);
    assert.match(await quoteLine(p, 'Real'), /the run cannot be stored in this browser/);
    ok('storage case 5, the run cannot be stored: the page says so in red and the real quote is off with that reason');
    await shut(c);
  }
  {
    const { c, p } = await withQuote();
    await preflightAndConfirm(p);
    await p.evaluate(`(() => { const real = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (String(k).includes('sendlocks')) throw new DOMException('quota', 'QuotaExceededError'); return real.call(this, k, v); }; })()`);
    await click(p, 'Pay from shielded funds');
    await text(p, /The send lock could not be stored \(quota\), so the wallet was not called\. Nothing was sent\./);
    assert.equal(await calls(p), 0);
    assert.ok((await rendered(p)) > 2000);
    ok('storage case 6, the send lock cannot be stored at Pay: the message is shown and the wallet is not called');
    await shut(c);
  }
  {
    const c = await newContext();
    const p = await c.context.newPage();
    p.on('pageerror', (e) => pageErrors.push(e.message));
    await p.addInitScript(`(() => { const real = Storage.prototype.getItem; Storage.prototype.getItem = function (k) { if (String(k).startsWith('gate.run.') || String(k).startsWith('gate.sendlocks.')) throw new DOMException('denied', 'SecurityError'); return real.call(this, k); }; })()`);
    await p.goto(URL_);
    await text(p, /factory has code/);
    await blocked(p, /Stored run unreadable: denied \(send locks: denied; treated as locked\)/);
    assert.equal(await button(p, 'Create request').isDisabled(), true);
    ok('storage case 7, the stored keys cannot be read: "Stored run unreadable: denied", and no request can be created (so the reviewer script stops at its step 7b)');
    await shut(c);
  }
}

/** V10: a deployment file whose factory address is not the one recomputed from deployer, salt and init code hash. */
async function factoryMismatch() {
  const OTHER = '0x1111111111111111111111111111111111111111';
  const c = await newContext();
  // SIMULATED file content: the factory (and the implementation that follows from it) is another address.
  await c.context.route('**/__gate/deployment', async (r) => {
    if (r.request().method() !== 'GET') return r.fallback();
    const res = await r.fetch();
    const j = (await res.json()) as { data: Record<string, unknown> };
    j.data = { ...j.data, factory: OTHER, vaultImplementation: implementationAddress(OTHER) };
    return r.fulfill({ response: res, json: j });
  });
  const p = await open(c);
  await text(p, /On chain: fail mismatch\. the address recomputed from deployer, salt and init code hash is 0x[0-9a-fA-F]{40}/);
  await mockCall(p, 'setFactoryAbsent(true)'); // even with no code on the SIMULATED chain, nothing can be deployed
  await click(p, 'Re-check');
  await p.waitForTimeout(800);
  await text(p, /On chain: fail mismatch\./);
  assert.equal(await p.getByRole('button', { name: /Prepare deployment transaction/ }).count(), 0);
  await newRequest(p);
  await walletAndTerms(p);
  assert.equal(await button(p, /Indicative quote/).isDisabled(), true);
  assert.equal(await button(p, /Create real quote/).isDisabled(), true);
  assert.match(await quoteLine(p, 'Indicative'), /the deployment file does not pass its own checks \(step 1\)/);
  assert.match(await quoteLine(p, 'Real'), /the deployment file does not pass its own checks \(step 1\)/);
  assert.equal(await p.locator('#pay').count(), 0);
  assert.equal(await calls(p), 0);
  ok('a factory address that is not the recomputed one: step 1 says mismatch, no deployment can be prepared, both quotes are off with the reason');
  await shut(c);
}

/** V6, V10, V11: the deployment flow on the SIMULATED chain. Nothing is posted to the deployment endpoint. */
async function deployment() {
  const c = await newContext();
  const p = await open(c);
  await text(p, /factory has code/);
  await mockCall(p, 'setFactoryAbsent(true)');
  await click(p, 'Re-check');
  await text(p, /no code at the factory address on BNB Chain/);
  await text(p, /check: PASS/);
  const first = p.locator('#route-first');
  await text(p, /Take an indicative quote in step 5 first \(it sends nothing\)\. If the route refuses the pair, wait and try again before you deploy or fund anything\./);
  assert.equal(await first.getAttribute('class'), 'warn');
  assert.match(await first.innerText(), /No indicative quote was validated in this page load yet\./);
  const prepare = button(p, /Prepare deployment transaction/);
  assert.equal(await prepare.isDisabled(), false); // a hint, not a blocker
  await newRequest(p);
  await walletAndTerms(p);
  await click(p, /Indicative quote/);
  await text(p, /Indicative quote \(validated\)/);
  assert.equal(await first.getAttribute('class'), 'muted');
  assert.equal(await button(p, /Create real quote/).isDisabled(), true);
  assert.match(await quoteLine(p, 'Real'), /the factory is not confirmed on chain \(step 1\)/);
  ok('factory absent: the line "take an indicative quote first" is a warning until one was validated in this page load, and never a blocker; no real quote without the factory');

  const send = async () => {
    await click(p, /Prepare deployment transaction/);
    await text(p, /Check this against your wallet prompt/);
    await click(p, 'Open wallet to sign');
  };
  const note = p.locator('#deploy-sent');
  const key = 'gate.deploysent.v1.mock';
  await mockCall(p, `setFault('deploy-pending')`);
  await send();
  await text(p, new RegExp(`sent, not yet confirmed: ${MOCK_DEPLOY_TX}`));
  await note.waitFor();
  assert.match(await note.innerText(), new RegExp(`A deployment transaction was sent: ${MOCK_DEPLOY_TX}\\. Do not send another one\\.`));
  assert.equal(await prepare.isDisabled(), true);
  assert.equal((JSON.parse((await stored(p, key)) as string) as { hash: string }).hash, MOCK_DEPLOY_TX);
  assert.equal(await stored(p, 'gate.deploysent.v1'), null);
  await p.reload();
  await text(p, /no code at the factory address on BNB Chain/);
  await note.waitFor();
  assert.match(await note.innerText(), new RegExp(`A deployment transaction was sent: ${MOCK_DEPLOY_TX}`));
  await text(p, /check: PASS/);
  assert.equal(await prepare.isDisabled(), true);
  ok('a sent deployment transaction without a receipt: the note and the disabled button survive a reload (stored under the key of the simulation; the real key is untouched)');

  const over = async (fault: string, shown: RegExp, viaNote: boolean) => {
    await mockCall(p, `setFault('${fault}')`);
    if (viaNote) await click(p, 'Check this transaction again');
    else await send();
    await text(p, shown);
    await note.waitFor({ state: 'hidden' });
    await until(async () => (await stored(p, key)) === null, 'the stored note being cleared');
    assert.equal(await prepare.isDisabled(), false);
    await text(p, /no code at the factory address on BNB Chain/);
  };
  await over('deploy-cancelled', /was cancelled in the wallet \(mined instead: 0xe5e5/, true);
  await over('deploy-replaced', /was replaced in the wallet \(mined instead: 0xe5e5/, false);
  await over('deploy-reverted', new RegExp(`transaction ${MOCK_DEPLOY_TX} reverted`), false);
  await until(() => c.events().filter((e) => e.event === 'deploy.unconfirmed').length >= 4, 'four deploy.unconfirmed entries in the evidence snapshot');
  const ends = c.events().filter((e) => e.event === 'deploy.unconfirmed').map((e) => e.data?.over);
  assert.deepEqual(ends, [false, true, true, true]);
  assert.equal(c.events().some((e) => e.event === 'deploy.receipt'), false);
  assert.deepEqual(c.deployPosts, []);
  assert.equal(await has(p, /wrote contracts\/deployments/), false);
  ok('a cancelled, a replaced and a reverted deployment transaction: none is recorded as the deployment (no deploy.receipt entry, nothing posted to the deployment endpoint, step 1 still says absent); the note is cleared and the button comes back');

  // The operator's own statement clears the note too, after a confirmation.
  await mockCall(p, `setFault('deploy-pending')`);
  await send();
  await note.waitFor();
  acceptDialogs = false;
  dialogs.length = 0;
  await click(p, /The wallet shows it was cancelled or dropped: forget it/);
  await until(() => dialogs.length > 0, 'the question before the deployment note is removed');
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0] as string, /Do this only after the wallet history shows that it was cancelled, replaced or dropped/);
  // W8: the question says what a wrong answer costs.
  assert.match(dialogs[0] as string, /What a wrong answer costs: if the first transaction is still on its way, a second deployment sent now fails and costs its gas, nothing else\.$/);
  assert.equal(await note.isVisible(), true);
  acceptDialogs = true;
  await click(p, /The wallet shows it was cancelled or dropped: forget it/);
  await note.waitFor({ state: 'hidden' });
  assert.equal(await stored(p, key), null);
  ok('"forget it" asks first and says what a wrong answer costs (a failed second deployment and its gas, nothing else); only after the confirmation is the note removed');

  await mockCall(p, `setFault(null)`);
  await send();
  await text(p, new RegExp(`SIMULATED deployment ${MOCK_DEPLOY_TX}: a simulation never writes 56\\.json`));
  await text(p, /factory has code/);
  await until(() => c.events().some((e) => e.event === 'deploy.receipt'), 'the deploy.receipt entry');
  assert.equal(await stored(p, key), null);
  assert.deepEqual(c.deployPosts, []);
  assert.equal(await p.getByRole('button', { name: /Prepare deployment transaction/ }).count(), 0);
  assert.equal(existsSync(resolve(root, 'contracts/deployments/56.json')), false);
  ok('a SIMULATED deployment that succeeds: step 1 says deployed, the note is cleared, and a simulation posts nothing to the deployment endpoint');
  await shut(c);
}

/** V9: hash lists of the route that cannot be read in full, in the tracking table, in verify and in the evidence. */
async function unreadableRouteLists() {
  const c = await newContext();
  const p = await fresh(c);
  await toRealQuote(p);
  await preflightAndConfirm(p);
  await click(p, 'Pay from shielded funds');
  await text(p, /Zcash transaction id:/);
  await mockCall(p, `setFault('route-bad-lists')`);
  await click(p, 'Poll now');
  const table = p.locator('section', { hasText: '7. Track' }).locator('table');
  await text(p, /cannot be read: entry 2: a number in the origin hash list/);
  await text(p, /cannot be read: entry 3: a text of 34 characters that is not a transaction hash in the origin hash list/);
  await text(p, /cannot be read: the list itself: a text of 34 characters in place of the destination hash list/);
  assert.match(await table.innerText(), /a1a1a1a1a1a1\.\.\./);
  assert.doesNotMatch(await table.innerText(), new RegExp(ROUTE_TEXT));
  await click(p, /Run verifyReceipt/);
  await text(p, /Verdict:/);
  assert.match(await p.getByText(/Code:/).first().innerText(), /NOT_VERIFIABLE/);
  await until(() => c.events().some((e) => e.event === 'verify.result') && c.events().some((e) => e.event === 'status.change' && Array.isArray((e.data as { originUnreadable?: unknown } | undefined)?.originUnreadable)), 'the unreadable lists and the verify result in the evidence snapshot');
  const all = JSON.stringify([...c.files.values()]);
  assert.doesNotMatch(all, new RegExp(ROUTE_TEXT));
  const change = c.events().filter((e) => e.event === 'status.change').at(-1)?.data as { origin: Array<{ hash: string }>; originUnreadable: string[]; destination: unknown[]; destinationUnreadable: string[] };
  assert.deepEqual([change.origin.length, change.originUnreadable.length, change.destination.length, change.destinationUnreadable.length], [1, 2, 0, 1]);
  assert.equal(c.events().some((e) => e.event === 'verify.result'), true);
  ok('route hash lists with entries that cannot be read: the table shows the readable hash and, for the others, position and kind; verify says NOT_VERIFIABLE; no text chosen by the route is in any evidence snapshot');

  // W7: a swapDetails that is no object. The library's reader of a status record refuses the record.
  await mockCall(p, `setFault('route-bad-details')`);
  await click(p, 'Poll now');
  const PROBLEM = 'BAD_RESPONSE: swapDetails of the status record is a text of 34 characters, not an object: the record cannot be read';
  await text(p, `cannot be read: ${PROBLEM}`);
  assert.match((await table.locator('tbody tr').last().innerText()).replace(/\s+/g, ' '), new RegExp(`UTC record cannot be read cannot be read: ${PROBLEM}$`));
  const note = (await p.locator('#record-problem').innerText()).replace(/\s+/g, ' ');
  assert.match(note, /^The route answered for this deposit address with a record that cannot be read \(BAD_RESPONSE: .+\)\. Nothing is concluded from it, and it is not "no transaction reported yet": do not discard this run\./);
  await text(p, /Route status: the record cannot be read/);
  assert.doesNotMatch(await p.locator('section', { hasText: '7. Track' }).locator('table').innerText(), new RegExp(ROUTE_TEXT));
  assert.doesNotMatch(note, new RegExp(ROUTE_TEXT));
  const verifiedBefore = c.events().filter((e) => e.event === 'verify.result').length;
  await click(p, /Run verifyReceipt/);
  await until(() => c.events().filter((e) => e.event === 'verify.result').length > verifiedBefore, 'the second verify result in the evidence snapshot');
  assert.match(await p.getByText(/Code:/).first().innerText(), /NOT_VERIFIABLE/);
  const routeCheck = (c.events().filter((e) => e.event === 'verify.result').at(-1)?.data as { checks: Array<{ id: string; status: string }>; verdict: { code: string } });
  assert.deepEqual([routeCheck.verdict.code, routeCheck.checks.find((x) => x.id === 'route')?.status], ['NOT_VERIFIABLE', 'unavailable']);
  await until(() => c.events().some((e) => e.event === 'status.unreadable'), 'the unreadable record in the evidence snapshot');
  assert.deepEqual((c.events().find((e) => e.event === 'status.unreadable')?.data as { error: unknown }).error, { code: 'BAD_RESPONSE', httpStatus: null });
  assert.doesNotMatch(JSON.stringify([...c.files.values()]), new RegExp(ROUTE_TEXT));
  // The next record that can be read takes the note away again.
  await mockCall(p, `setFault(null)`);
  await click(p, 'Poll now');
  await p.locator('#record-problem').waitFor({ state: 'hidden' });
  ok('a swapDetails that is no object: the tracking table and the status line say that the record cannot be read, "do not discard this run" is shown, verify says NOT_VERIFIABLE (route unavailable), the evidence holds the code only; a readable record clears the note');
  await shut(c);
}

/** W7: a text that a wallet chose is cut to 80 characters, and its direction and control characters are written out. */
async function hostileWalletText() {
  const c = await newContext();
  const p = await fresh(c);
  await toRealQuote(p);
  await preflightAndConfirm(p);
  await mockCall(p, `setFault('wallet-hostile')`);
  await click(p, 'Pay from shielded funds');
  await text(p, /this page has no transaction id/);
  const shown = await p.locator('#step-6 p.err').first().innerText();
  assert.equal(shown, `The wallet reported an error: simulated: \\u202E${'wallet-text '.repeat(20).slice(0, 68)}… (253 characters). Do not send again before you have followed the steps below.`); // R3
  const body = await p.locator('body').innerText();
  assert.doesNotMatch(body, HIDDEN);
  await until(() => c.events().some((e) => e.event === 'pay.error'), 'the pay.error entry');
  assert.deepEqual(c.events().find((e) => e.event === 'pay.error')?.data, { name: 'Error', code: null, providerCode: null });
  assert.doesNotMatch(JSON.stringify([...c.files.values()]), /wallet-text/);
  ok('an error text chosen by the wallet (253 characters, with U+202E and U+0007): the page shows 80 characters with the two written out as \\uXXXX and the full length; no such character is on the page; the evidence holds the name and codes only');
  await shut(c);
}

/**
 * W1: the deployment, a real quote and the settle wait for the evidence write, as Pay does. The evidence endpoint is
 * answered here and can be made to fail (SIMULATED disk failure).
 */
async function actionsWaitForEvidence() {
  const c = await newContext({ capture: false });
  // Which writes fail is decided from what a post holds, not from the moment it arrives: a write of an earlier entry
  // that is still on its way when the drive goes on is answered as it would have been (seen once: such a write failed
  // because the switch was already thrown, and the page rightly kept the real quote off before the click).
  let fails: (events: string[]) => boolean = () => true;
  const posts: Array<{ ok: boolean; events: string[] }> = [];
  await c.context.route('**/__gate/evidence', (r) => {
    const b = r.request().postDataJSON() as { runId: string; log: Snapshot };
    const events = b.log.entries.map((e) => e.event);
    const failing = fails(events);
    posts.push({ ok: !failing, events });
    return failing ? r.fulfill({ status: 500, json: { error: 'simulated disk failure' } }) : r.fulfill({ json: { file: `evidence/g1/sim-run-${b.runId}.json` } });
  });
  const notice = (n: number) => p.locator(`#step-${n} p.not-written`);
  const writeAgain = async (n: number) => {
    fails = () => false;
    await notice(n).getByRole('button', { name: 'Write again' }).click();
    await notice(n).waitFor({ state: 'hidden' });
  };
  const evm = () => mockCall<number>(p, 'evmCalls()');
  const quoted = () => mockCall<{ dry: number; real: number }>(p, 'quoteCalls()');

  // (a) Deployment, with every write failing from the first one: no file exists at all.
  const p = await open(c);
  await text(p, /factory has code/);
  await mockCall(p, 'setFactoryAbsent(true)');
  await click(p, 'Re-check');
  await text(p, /no code at the factory address on BNB Chain/);
  await text(p, /check: PASS/);
  await text(p, /evidence write error: simulated disk failure/);
  await click(p, /Prepare deployment transaction/);
  await text(p, /Check this against your wallet prompt/);
  await click(p, 'Open wallet to sign');
  await notice(1).waitFor();
  assert.match(await notice(1).innerText(), NOT_WRITTEN);
  await p.waitForTimeout(800);
  assert.equal(await evm(), 0);
  assert.equal(await stored(p, 'gate.mockfactory.v1'), 'absent');
  assert.equal(await stored(p, 'gate.deploysent.v1.mock'), null);
  assert.equal(await has(p, /no code at the factory address on BNB Chain/), true);
  assert.equal(posts.every((x) => !x.ok) && posts.some((x) => x.events.includes('deploy.send')), true, 'every write so far failed, the one of deploy.send included');
  const deployPostsFailed = posts.length;
  // "Write again" brings the action back: the same prepared transaction is sent once.
  await writeAgain(1);
  await click(p, 'Open wallet to sign');
  await text(p, new RegExp(`SIMULATED deployment ${MOCK_DEPLOY_TX}: a simulation never writes 56\\.json`));
  await text(p, /factory has code/);
  assert.equal(await evm(), 1);
  ok(`the deployment while every evidence write fails (${deployPostsFailed} of ${deployPostsFailed} posts failed, no file exists): "The evidence file could not be written. Nothing was sent." with "Write again" is shown in step 1, the SIMULATED wallet was handed 0 transactions, the factory is still absent, no note of a sent deployment is stored; after "Write again" the same transaction is sent once`);

  // (b) A real quote. A dry quote is not held back.
  await newRequest(p);
  await walletAndTerms(p);
  await click(p, /Indicative quote/);
  await text(p, /Indicative quote \(validated\)/);
  fails = (events) => events.includes('quote.real.request'); // every write from the real quote request on
  const before = await quoted();
  await click(p, /Create real quote/); // every write so far succeeded, so the button is on: the write of this request fails
  await notice(5).waitFor();
  assert.match(await notice(5).innerText(), NOT_WRITTEN);
  await p.waitForTimeout(500);
  assert.deepEqual(await quoted(), before, 'no quote request reached the SIMULATED route');
  assert.equal(await has(p, /Real quote \(validated/), false);
  assert.equal(await p.locator('#pay').count(), 0);
  assert.equal(await button(p, /Create real quote/).isDisabled(), true);
  assert.match(await quoteLine(p, 'Real'), /the evidence file could not be written \(last write failed\)/);
  await click(p, /Indicative quote/);
  await until(async () => (await quoted()).dry === before.dry + 1, 'a dry quote while the evidence writes fail');
  assert.equal((await quoted()).real, before.real);
  await writeAgain(5);
  await click(p, /Create real quote/);
  await text(p, /Real quote \(validated/);
  assert.equal((await quoted()).real, before.real + 1);
  ok('a real quote while the evidence write fails: the notice with "Write again" is shown in step 5, the SIMULATED route received no real quote request and no deposit address exists; the button then stays off with the reason; a dry quote is not held back; after "Write again" one real quote is created');

  // (c) Settle.
  await preflightAndConfirm(p);
  await click(p, 'Pay from shielded funds');
  await text(p, /Zcash transaction id:/);
  await text(p, /The invoice address holds/, 30000);
  await click(p, /Prepare settle transaction/);
  await text(p, /Check this against your wallet prompt/);
  fails = (events) => events.includes('settle.send'); // every write from the settle on
  await click(p, 'Open wallet to sign');
  await notice(8).waitFor();
  assert.match(await notice(8).innerText(), NOT_WRITTEN);
  await p.waitForTimeout(800);
  assert.equal(await evm(), 1, 'the settle transaction was not handed to the SIMULATED wallet');
  assert.equal(await has(p, /Settle transaction:/), false);
  assert.equal((JSON.parse((await stored(p, 'gate.mockbackend.v1')) as string) as { settled: boolean }).settled, false);
  await writeAgain(8);
  await click(p, 'Open wallet to sign');
  await text(p, /Event history:/);
  await text(p, 'complete');
  assert.equal(await evm(), 2);
  await until(() => (posts.filter((x) => x.ok).at(-1)?.events ?? []).includes('settle.event'), 'the settle in the written log');
  const last = posts.filter((x) => x.ok).at(-1)?.events ?? [];
  for (const [event, n] of [['deploy.not-sent', 1], ['quote.real.not-requested', 1], ['settle.not-sent', 1], ['deploy.send', 2], ['quote.real.request', 2], ['settle.send', 2], ['deploy.txhash', 1], ['settle.txhash', 1]] as const) {
    assert.equal(last.filter((e) => e === event).length, n, `${event} in the written log`);
  }
  ok('the settle while the evidence write fails: the notice with "Write again" is shown in step 8 and the SIMULATED wallet was handed no settle transaction; after "Write again" it is sent once. The written log names each stopped action (deploy.not-sent, quote.real.not-requested, settle.not-sent)');
  await shut(c);
}

/** W2: the page load of a run that has a transaction id writes from the start, with no click at all. */
async function watchedPaidRun() {
  const c = await newContext();
  const p = await fresh(c);
  await toRealQuote(p);
  await preflightAndConfirm(p);
  await click(p, 'Pay from shielded funds');
  await text(p, /Zcash transaction id:/);
  await until(() => c.events().some((e) => e.event === 'pay.txid'), 'the transaction id in the evidence snapshot');
  const firstFiles = [...c.files.keys()];
  await p.reload(); // from here on: no click, no key, only watching
  await text(p, /Restored run from/);
  const track = p.locator('section', { hasText: '7. Track' });
  await track.locator('tbody tr', { hasText: 'SUCCESS' }).first().waitFor({ timeout: 30000 });
  await text(p, /stopped: route state SUCCESS/);
  await until(() => c.files.size === firstFiles.length + 1 && ([...c.files.values()].at(-1)?.entries ?? []).some((e) => e.event === 'track.stop'), 'the entries of the watched page load in a new evidence snapshot');
  const watched = [...c.files.values()].at(-1) as Snapshot;
  const names = watched.entries.map((e) => e.event);
  assert.equal(names[0], 'run.restored');
  const rows = await track.locator('tbody tr').count();
  assert.equal(names.filter((n) => n === 'status.change').length, rows, `one status.change entry per row of the tracking table (${rows})`);
  assert.ok(names.includes('track.stop') && names.includes('deployment.check') && names.includes('wallet.detect'), names.join(', '));
  const line = (await p.locator('#run-line').innerText()).replace(/\s+/g, ' ');
  assert.doesNotMatch(line, /kept in memory/);
  assert.ok(line.includes([...c.files.keys()].at(-1) as string), line);
  ok(`a reload of a paid run that is only watched (no click): its ${names.length} entries are in a new evidence snapshot, ${rows} route state(s) up to SUCCESS and the stop of tracking included (${names.join(', ')}); the run line names the file and nothing waits in memory`);
  await shut(c);
}

/** W3: a stored run edited by hand. The invoice id and the reference hash are recomputed, not only the address. */
async function editedStoredRequest() {
  for (const field of ['id', 'refHash'] as const) {
    const c = await newContext();
    const p = await fresh(c);
    const invoice = /invoice address: +(0x[0-9a-fA-F]{40})/.exec(await p.locator('pre', { hasText: 'invoiceId:' }).first().innerText())?.[1];
    await toRealQuote(p);
    await preflightAndConfirm(p);
    await click(p, 'Pay from shielded funds');
    await text(p, /Zcash transaction id:/);
    await text(p, /stopped: route state SUCCESS/, 30000); // the page writes its run no more after this
    const requestText = () => p.locator('#step-2 pre').first().innerText();
    const payLink = /pay link: +(\S+)/.exec(await requestText())?.[1] as string;
    assert.match(payLink, /\/pay#v1\./);
    assert.match(await p.locator('#step-8').innerText(), /cast send 0x/);
    // The transaction id and the quote are removed, one stored field of the request is replaced; terms, invoice address
    // and the send locks stay as they are.
    await p.evaluate((f) => {
      const run = JSON.parse(localStorage.getItem('gate.run.v1.mock') as string) as Record<string, unknown> & { request: Record<string, string> };
      Object.assign(run, { txid: '', txidSource: null, txidAt: null, successAt: null, real: null, depositAddress: null });
      run.request[f] = `0x${'ab'.repeat(32)}`;
      run.request.payLink = 'http://localhost:5174/pay#SIMULATED-link-of-other-terms';
      localStorage.setItem('gate.run.v1.mock', JSON.stringify(run));
    }, field);
    await p.reload();
    await text(p, /Restored run from/);
    await text(p, /factory has code/);
    assert.ok((await p.locator('pre', { hasText: 'invoiceId:' }).first().innerText()).includes(invoice as string), 'the invoice address is the one of the paid run');
    await walletAndTerms(p);
    assert.equal(await button(p, /Indicative quote/).isDisabled(), true);
    assert.equal(await button(p, /Create real quote/).isDisabled(), true);
    assert.ok((await quoteLine(p, 'Indicative')).includes(NO_MATCH), await quoteLine(p, 'Indicative'));
    // With the invoice id replaced, the send lock of the paid invoice is not found any more: the recomputation is what
    // stops the real quote. With the id untouched the lock is found, and its reason stands alone, as always.
    const realReason = field === 'id' ? NO_MATCH : 'the wallet was already asked to pay this deposit address or invoice: follow the three steps in step 6';
    assert.ok((await quoteLine(p, 'Real')).includes(realReason), await quoteLine(p, 'Real'));
    assert.equal(await p.locator('#pay').count(), 0);
    assert.equal(await button(p, /Prepare settle transaction/).isDisabled(), true);
    // X9: the reason stands next to the settle button, no command is offered, and the pay link comes from the terms.
    assert.ok((await p.locator('#step-8').innerText()).includes(`disabled: ${NO_MATCH}`));
    assert.doesNotMatch(await p.locator('#step-8').innerText(), /cast send|Equivalent command/);
    assert.ok((await requestText()).includes(payLink) && !(await requestText()).includes('SIMULATED-link'), await requestText());
    // Also with the buttons switched on in the DOM: the same rule is applied again inside.
    const before = await mockCall<{ dry: number; real: number }>(p, 'quoteCalls()');
    for (const name of ['Indicative quote', 'Create real quote']) {
      await p.evaluate((t) => {
        const el = [...document.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(t)) as HTMLButtonElement;
        el.disabled = false;
        el.click();
      }, name);
    }
    await mockCall(p, 'doublePay()');
    await p.waitForTimeout(800);
    assert.equal(await has(p, /Indicative quote \(validated\)|Real quote \(validated/), false);
    assert.deepEqual(await mockCall(p, 'quoteCalls()'), before);
    assert.equal(await calls(p), 0);
    ok(`a stored run whose ${field === 'id' ? 'invoice id' : 'reference hash'} was replaced by hand (terms, invoice address and send locks untouched): the indicative quote is off with "${NO_MATCH}" and the real quote with "${realReason}"; with the buttons forced on in the DOM no quote request is made either; no Pay button, 0 wallet calls, settle cannot be prepared, with the reason next to its button and no cast line; an edited pay link is not shown, the one of the stored terms is`);
    await shut(c);
  }
}

/** W4: a second tab cannot send a second deployment. */
async function deployTwoTabs() {
  const c = await newContext();
  const a = await open(c);
  await text(a, /factory has code/);
  await mockCall(a, 'setFactoryAbsent(true)');
  await click(a, 'Re-check');
  await text(a, /no code at the factory address on BNB Chain/);
  await text(a, /check: PASS/);
  // Tab B is open before anything is sent and gets the storage events. Tab D gets none, and has its deployment
  // transaction prepared already: only the re-read immediately before the wallet is asked can stop it.
  const b = await open(c);
  await text(b, /check: PASS/);
  const d = await c.context.newPage();
  await d.addInitScript(NO_STORAGE_EVENTS);
  d.on('pageerror', (e) => pageErrors.push(e.message));
  await d.goto(URL_);
  await text(d, /check: PASS/);
  await click(d, /Prepare deployment transaction/);
  await text(d, /Check this against your wallet prompt/);
  // Tab F gets no storage events either and has prepared nothing yet.
  const f = await c.context.newPage();
  await f.addInitScript(NO_STORAGE_EVENTS);
  f.on('pageerror', (e) => pageErrors.push(e.message));
  await f.goto(URL_);
  await text(f, /check: PASS/);
  for (const t of [a, b, d, f]) await mockCall(t, `setFault('deploy-pending')`);

  await click(a, /Prepare deployment transaction/);
  await text(a, /Check this against your wallet prompt/);
  await click(a, 'Open wallet to sign');
  await a.locator('#deploy-sent').waitFor();
  assert.equal(await mockCall<number>(a, 'evmCalls()'), 1);

  await b.locator('#deploy-sent').waitFor({ timeout: 5000 });
  assert.match(await b.locator('#deploy-sent').innerText(), new RegExp(`A deployment transaction was sent: ${MOCK_DEPLOY_TX}\\. Do not send another one\\.`));
  assert.equal(await button(b, /Prepare deployment transaction/).isDisabled(), true);
  // Forced on in the DOM: nothing is prepared.
  await b.evaluate(`(() => { const el = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('Prepare deployment transaction')); el.disabled = false; el.click(); })()`);
  await b.waitForTimeout(500);
  assert.equal(await b.getByRole('button', { name: 'Open wallet to sign' }).count(), 0);
  assert.equal(await mockCall<number>(b, 'evmCalls()'), 0);

  // Tab F was told nothing, so its button is still on: the note is read again when a transaction is to be prepared.
  assert.equal(await button(f, /Prepare deployment transaction/).isDisabled(), false);
  await click(f, /Prepare deployment transaction/);
  await text(f, /a deployment transaction was already sent from this browser, or its stored note cannot be read: nothing is prepared/);
  await f.locator('#deploy-sent').waitFor();
  assert.equal(await f.getByRole('button', { name: 'Open wallet to sign' }).count(), 0);
  assert.equal(await button(f, /Prepare deployment transaction/).isDisabled(), true);
  assert.equal(await mockCall<number>(f, 'evmCalls()'), 0);

  assert.equal(await d.locator('#deploy-sent').count(), 0); // it was told nothing
  await click(d, 'Open wallet to sign');
  await text(d, new RegExp(`Nothing was sent: a deployment transaction was already sent from this browser \\(${MOCK_DEPLOY_TX}\\)\\.`));
  await d.locator('#deploy-sent').waitFor();
  assert.equal(await button(d, /Prepare deployment transaction/).isDisabled(), true);
  assert.equal(await mockCall<number>(d, 'evmCalls()'), 0);
  await until(() => c.events().some((e) => e.event === 'deploy.not-sent'), 'the deploy.not-sent entry');
  assert.equal(c.events().filter((e) => e.event === 'deploy.txhash').length, 1);

  // The note becomes unreadable: the same stop. (Watched in tab A: the button of tab B was touched in the DOM above.)
  await d.evaluate(`localStorage.setItem('gate.deploysent.v1.mock', '{oops')`);
  await text(a, /a stored note about a sent deployment transaction cannot be read/);
  await text(b, /a stored note about a sent deployment transaction cannot be read/);
  assert.equal(await button(a, /Prepare deployment transaction/).isDisabled(), true);
  // Removed in another tab (the operator's "forget it" there): the other tabs follow, and the button comes back.
  await d.evaluate(`localStorage.removeItem('gate.deploysent.v1.mock')`);
  await a.locator('#deploy-sent').waitFor({ state: 'hidden' });
  await b.locator('#deploy-sent').waitFor({ state: 'hidden' });
  await until(async () => !(await button(a, /Prepare deployment transaction/).isDisabled()), 'the deployment button coming back after the note was removed in another tab');
  assert.equal(await stored(a, 'gate.deploysent.v1'), null);
  assert.deepEqual(c.deployPosts, []);
  ok('a second tab, open since before the first one sent its deployment transaction: it shows the note and switches its button off at once (a storage event), and prepares nothing when the button is forced on; a tab that got no storage event prepares nothing (the note is read again); a tab that got no storage event and had its transaction prepared already is stopped by the re-read immediately before the wallet is asked ("Nothing was sent"); one SIMULATED deployment transaction in all; an unreadable note stops too, and a removed note brings the button back');
  await shut(c);

  // While one tab is at the wallet with the deployment, another tab cannot hand over a second one (Web Lock).
  const e = await newContext();
  const x = await open(e);
  await text(x, /factory has code/);
  await mockCall(x, 'setFactoryAbsent(true)');
  await click(x, 'Re-check');
  await text(x, /check: PASS/);
  await click(x, /Prepare deployment transaction/);
  await text(x, /Check this against your wallet prompt/);
  const holder = await open(e, 'http://localhost:5174/?mock=2');
  await text(holder, /Unknown mock value/);
  await holder.evaluate(`void navigator.locks.request('gate.deploy.mock', () => new Promise(() => {}))`);
  await click(x, 'Open wallet to sign');
  await text(x, /Nothing was sent: another tab of this page is at the wallet with the deployment transaction\./);
  assert.equal(await mockCall<number>(x, 'evmCalls()'), 0);
  assert.equal(await stored(x, 'gate.deploysent.v1.mock'), null);
  ok('while another tab holds the deployment lock, "Open wallet to sign" hands nothing to the wallet');
  await shut(e);

  // X1: the deployment of tab S is confirmed, so its note is gone. Tab T is told so; tab U gets no storage event and has
  // its transaction prepared since before: only the read of the code at the factory can stop it.
  const k = await newContext();
  const s = await open(k);
  await text(s, /factory has code/);
  await mockCall(s, 'setFactoryAbsent(true)');
  await click(s, 'Re-check');
  await text(s, /check: PASS/);
  const t = await open(k);
  await text(t, /check: PASS/);
  const u = await k.context.newPage();
  await u.addInitScript(NO_STORAGE_EVENTS);
  u.on('pageerror', (err) => pageErrors.push(err.message));
  await u.goto(URL_);
  await text(u, /check: PASS/);
  await click(u, /Prepare deployment transaction/);
  await text(u, /Check this against your wallet prompt/);
  await click(s, /Prepare deployment transaction/);
  await text(s, /Check this against your wallet prompt/);
  await click(s, 'Open wallet to sign');
  await text(s, /On chain: pass deployed/);
  assert.equal(await stored(s, 'gate.deploysent.v1.mock'), null);
  await text(t, /On chain: pass deployed/);
  assert.equal(await t.getByRole('button', { name: /Prepare deployment transaction/ }).count(), 0);
  assert.equal(await has(u, /On chain: fail absent/), true);
  await click(u, 'Open wallet to sign');
  await text(u, 'Nothing was sent: the factory already has code on BNB Chain.');
  await text(u, /On chain: pass deployed/);
  assert.deepEqual([await mockCall<number>(s, 'evmCalls()'), await mockCall<number>(t, 'evmCalls()'), await mockCall<number>(u, 'evmCalls()')], [1, 0, 0]);
  await until(() => k.events().some((x) => x.event === 'deploy.not-sent' && x.data?.reason === 'the factory already has code on BNB Chain'), 'the deploy.not-sent entry');
  // The read fails: nothing is sent either.
  await mockCall(u, 'setFactoryAbsent(true)');
  await click(u, 'Re-check');
  await text(u, /check: PASS/);
  await click(u, /Prepare deployment transaction/);
  await text(u, /Check this against your wallet prompt/);
  await mockCall(u, `setFault('code-unread')`);
  await click(u, 'Open wallet to sign');
  await text(u, 'Nothing was sent: BNB Chain could not be read (simulated: no endpoint answered).');
  assert.equal(await mockCall<number>(u, 'evmCalls()'), 0);
  assert.equal(await stored(u, 'gate.deploysent.v1.mock'), null);
  ok('after the deployment of one tab is confirmed: a tab that was open before says "deployed" without a reload; a tab that was told nothing and has its transaction prepared reads the code at the factory before the wallet is asked ("Nothing was sent: the factory already has code on BNB Chain.") and checks again; a failed read stops too; one SIMULATED transaction in all');
  await shut(k);
}

/** X5, X6: no Pay and no pre-flight while a quote is requested; what the page says while a write has no answer; its time limit. */
async function quoteInFlight() {
  const c = await newContext();
  const p = await fresh(c);
  await toRealQuote(p);
  await preflightAndConfirm(p);
  const first = await walletArgs(p);
  const preflights = () => c.events().filter((e) => e.event === 'preflight').length;
  await until(() => preflights() === 1, 'the first preflight entry');
  assert.equal(await payDisabled(p), false);
  const press = (name: string) => `[...document.querySelectorAll('button')].find((b) => b.textContent.includes(${JSON.stringify(name)})).click();`;
  // In the tick of the press nothing on the page has changed yet: only what quote() set synchronously can stop these.
  await p.evaluate(`(() => { ${press('Indicative quote')} ${press('Pre-flight')} window.__gateMock.doublePay(); })()`);
  await p.waitForTimeout(1500);
  assert.equal((await mockCall<{ dry: number; real: number }>(p, 'quoteCalls()')).dry, 2);
  assert.equal(await calls(p), 0, 'pay() in the tick of a quote request asks no wallet');
  assert.equal(await lockCount(p), 0);
  assert.equal(await payDisabled(p), false);

  // One post to the evidence endpoint gets no answer at all (it does not leave the page); it ends only by its own time limit.
  await p.evaluate(`(() => { const f = window.fetch; window.__noAnswer = 0; window.fetch = (u, o = {}) => (String(u).includes('/__gate/evidence') && window.__noAnswer-- > 0 ? new Promise((_, no) => o.signal && o.signal.addEventListener('abort', () => no(o.signal.reason))) : f(u, o)); })()`);
  const notice = (n: number) => p.locator(`#step-${n} p.not-written`);
  const SLOW = /The evidence file could not be written \(no answer within 10 s\)\. Nothing was sent\./;
  await p.evaluate('window.__noAnswer = 1');
  let at = Date.now();
  await click(p, /Create real quote/);
  await p.locator('#step-5 .waits', { hasText: 'Writing the evidence file. The route has not been asked yet.' }).waitFor();
  assert.deepEqual(await walletArgs(p), first); // the first quote is still on the screen
  assert.equal(await payDisabled(p), true);
  assert.equal(await button(p, /Pre-flight/).isDisabled(), true);
  await mockCall(p, 'doublePay()');
  await notice(5).waitFor();
  const quoteWait = Date.now() - at;
  assert.match(await notice(5).innerText(), SLOW);
  assert.equal((await mockCall<{ dry: number; real: number }>(p, 'quoteCalls()')).real, 1);
  assert.equal(await p.locator('.waits').count(), 0);
  await notice(5).getByRole('button', { name: 'Write again' }).click();
  await notice(5).waitFor({ state: 'hidden' });
  await until(() => c.events().some((e) => e.event === 'evidence.retry'), 'the written log');
  assert.equal(c.events().some((e) => e.event === 'pay.send'), false);
  assert.equal(preflights(), 1, 'no pre-flight ran while a quote was requested');
  assert.equal(await payDisabled(p), false);

  await p.evaluate('window.__noAnswer = 1');
  at = Date.now();
  await click(p, 'Pay from shielded funds');
  await p.locator('#step-6 .waits', { hasText: 'Writing the evidence file. The wallet has not been asked yet.' }).waitFor();
  assert.equal(await has(p, /Waiting for the wallet/), false);
  assert.deepEqual([await calls(p), await lockCount(p)], [0, 0]);
  await notice(6).waitFor();
  const payWait = Date.now() - at;
  assert.match(await notice(6).innerText(), SLOW);
  assert.deepEqual([await calls(p), await lockCount(p)], [0, 0]);
  assert.ok(Math.min(quoteWait, payWait) > 8000, `${quoteWait} ms and ${payWait} ms`);
  await notice(6).getByRole('button', { name: 'Write again' }).click();
  await notice(6).waitFor({ state: 'hidden' });
  await mockCall(p, 'holdWallet()');
  await click(p, 'Pay from shielded funds');
  await text(p, /Waiting for the wallet \(\d:\d\d\)\. Answer in the wallet window within 2 minutes/); // R3
  assert.deepEqual([await calls(p), await lockCount(p), await p.locator('.waits').count()], [1, 2, 0]);
  await mockCall(p, 'releaseWallet()');
  await text(p, /Zcash transaction id:/);
  assert.equal(await calls(p), 1);
  ok(`while a quote is requested, real or indicative, Pay and Pre-flight are off and pay() called in the same tick asks no wallet; a write without an answer: the step says "Writing the evidence file. The route (at Pay: The wallet) has not been asked yet.", ends after its time limit (${(quoteWait / 1000).toFixed(1)} s and ${(payWait / 1000).toFixed(1)} s here) with "no answer within 10 s", nothing requested, no wallet asked, no send lock; the text about the open wallet window appears only with the send lock stored`);
  await shut(c);
}

/**
 * X7: 56.json is asked for only after the entries of the hash and the receipt were written, and a request that throws
 * neither loses the button nor the deployment check. REAL-MODE page, because a simulation never asks for 56.json: the EVM
 * wallet and the BNB Chain nodes are SIMULATED and answered inside the page (review4/_d.ts), and so are both write
 * endpoints. Nothing leaves this machine; the "hash" is the constant d4d4...d4.
 */
async function pinAfterEntries() {
  const g = await sim.guarded(browser, sim.realInit({ noir: false, evm: true, code: 'absent' }));
  const p = await sim.openPage(g, 'pinAfterEntries', REAL_URL);
  p.on('pageerror', (e) => pageErrors.push(e.message));
  await text(p, /no code at the factory address/);
  await text(p, /check: PASS/);
  await p.evaluate(`localStorage.setItem('r4sim.receipt', 'success')`);
  // The first request for 56.json is recorded and then throws, as a request does when the local server is gone.
  await p.evaluate(`(() => { const f = window.fetch; let n = 0; window.fetch = async (u, o = {}) => { const a = await f(u, o); if (String(u).includes('/__gate/deployment') && o.method === 'POST' && n++ === 0) throw new TypeError('Failed to fetch'); return a; }; })()`);
  await sim.r4(p, `(r4.evm.codeAfterSend = true, r4.ev.rule = { on: 'deploy.receipt', what: 'hang', times: 1 })`);
  await click(p, /Prepare deployment transaction/);
  await text(p, /Check this against your wallet prompt/);
  await click(p, 'Open wallet to sign');
  await until(async () => (await sim.posts(p)).some((x) => x.last === 'deploy.receipt' && x.outcome === 'held'), 'the held write of deploy.receipt', 30000);
  await p.waitForTimeout(1500);
  const pins = () => sim.r4<Array<{ evidence: string[] }>>(p, 'r4.deployPosts');
  assert.equal((await pins()).length, 0, '56.json is not asked for while the write of deploy.receipt has no answer');
  await sim.r4(p, 'r4.ev.release()');
  await text(p, new RegExp(`deployed \\(${MOCK_DEPLOY_TX}\\) but 56\\.json was not written: Failed to fetch`));
  await text(p, /On chain: pass deployed/);
  const atPin = (await pins())[0]?.evidence ?? [];
  assert.ok(atPin.includes('deploy.txhash:ok') && atPin.includes('deploy.receipt:ok'), atPin.join(', '));
  await until(async () => (await sim.posts(p)).some((x) => x.outcome === 'ok' && x.events.includes('deploy.pin.refused')), 'the deploy.pin.refused entry');
  assert.equal((await sim.posts(p)).some((x) => x.events.includes('deploy.unconfirmed')), false);
  await sim.r4(p, `(r4.pinAnswer = { status: 200, body: { file: '56.json (SIMULATED answer of the drive: nothing was written)' } })`);
  await click(p, 'Try to write 56.json again');
  await text(p, /wrote 56\.json \(SIMULATED answer of the drive: nothing was written\)/);
  assert.equal((await pins()).length, 2);
  assert.equal(await p.getByRole('button', { name: 'Try to write 56.json again' }).count(), 0);
  assert.deepEqual(g.aborted(), []);
  assert.equal(existsSync(resolve(root, 'contracts/deployments/56.json')), false);
  ok('(real-mode page, SIMULATED EVM wallet and chain, endpoints answered inside the page) 56.json is asked for only after the entries deploy.txhash and deploy.receipt were written; a request that throws ends in "56.json was not written: Failed to fetch", the deployment check runs (deployed), nothing is recorded as unconfirmed, and "Try to write 56.json again" works');
  await g.ctx.close();
}

/** X3: the EVM wallet's announced name, and an answer of it that is no transaction hash. */
async function hostileEvmWallet() {
  const NAME = `EVM\u202E${'wallet-name '.repeat(20)}\u0007`; // 245 characters, chosen by a SIMULATED wallet
  const SHOWN = `EVM\\u202E${'wallet-name '.repeat(20).slice(0, 76)}… (245 characters)`;
  // R6 (docs/gate-feedback-6.md): the same sentence after every error of an EVM wallet that was asked to send.
  const ANSWER = /The EVM wallet reported an error: the wallet answered with something that is not a transaction hash \(simulated: \\u202E(wallet-text )+wallet-t… \(253 characters\)\)\. It may have sent the transaction all the same: look at its history before you try again\./;
  const c = await newContext({ wallets: [NAME, 'SIMULATED Wallet B'] });
  const p = await open(c);
  await text(p, /factory has code/);
  assert.ok((await p.locator('.wallet-choice').first().innerText()).includes(SHOWN), await p.locator('.wallet-choice').first().innerText());
  await p.locator('#step-1 .wallet-choice input').first().check();
  await mockCall(p, 'setFactoryAbsent(true)');
  await click(p, 'Re-check');
  await text(p, /check: PASS/);
  await click(p, /Prepare deployment transaction/);
  await text(p, /Check this against your wallet prompt/);
  assert.ok((await p.locator('pre.evm-preview').innerText()).includes(`wallet:  ${SHOWN}`));
  assert.doesNotMatch(await p.locator('body').innerText(), HIDDEN);
  await mockCall(p, `setFault('evm-no-hash')`);
  await click(p, 'Open wallet to sign');
  await text(p, ANSWER);
  assert.equal(await mockCall<number>(p, 'evmCalls()'), 1);
  const signButtons = () => p.getByRole('button', { name: 'Open wallet to sign' }).count();
  assert.equal(await signButtons(), 0, 'after such an answer a new try needs a new preview (deployment)');
  assert.equal(await stored(p, 'gate.deploysent.v1.mock'), null);
  assert.equal(await p.locator('#deploy-sent').count(), 0);
  assert.doesNotMatch(await p.locator('body').innerText(), HIDDEN);

  await mockCall(p, `setFault(null)`);
  await mockCall(p, 'setFactoryAbsent(false)');
  await click(p, 'Re-check');
  await text(p, /factory has code/);
  await newRequest(p);
  await toRealQuote(p);
  await preflightAndConfirm(p);
  await click(p, 'Pay from shielded funds');
  await text(p, /The invoice address holds/, 30000);
  await click(p, /Prepare settle transaction/);
  await text(p, /Check this against your wallet prompt/);
  await mockCall(p, `setFault('evm-no-hash')`);
  await click(p, 'Open wallet to sign');
  await p.locator('#step-8 .err', { hasText: ANSWER }).waitFor();
  assert.equal(await signButtons(), 0, 'after such an answer a new try needs a new preview (settle)');
  assert.equal(await has(p, /Settle transaction:/), false);
  assert.equal((JSON.parse((await stored(p, 'gate.run.v1.mock')) as string) as { settleTx: unknown }).settleTx, null);
  assert.doesNotMatch(await p.locator('body').innerText(), HIDDEN);
  await mockCall(p, `setFault(null)`);
  await click(p, /Prepare settle transaction/);
  await text(p, /Check this against your wallet prompt/);
  await click(p, 'Open wallet to sign');
  await text(p, /Settle transaction:/);
  await until(() => c.events().some((e) => e.event === 'settle.txhash'), 'the settle in the evidence snapshot');
  const unclear = { name: 'PageError', code: 'NOT_A_TRANSACTION_HASH', providerCode: null, walletAsked: true };
  assert.deepEqual(c.events().filter((e) => /^(deploy|settle)\.error$/.test(e.event)).map((e) => [e.event, e.data]), [['deploy.error', unclear], ['settle.error', { ...unclear, over: false }]]);
  assert.deepEqual([c.events().filter((e) => e.event === 'deploy.txhash').length, c.events().filter((e) => e.event === 'settle.txhash').length], [0, 1]);
  assert.doesNotMatch(JSON.stringify([...c.files.values()]), /wallet-text|wallet-name/);
  ok('the EVM wallet: a name of 245 characters with U+202E and U+0007 is shown cut and written out in the picker and in the preview; an answer that is no transaction hash ends in an error at the deployment and at the settle (shown cut and written out), closes the preview and leaves an entry with a code of the page; nothing of it is stored as a note, used as a link or in the evidence');
  await shut(c);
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
  let receipt = '';
  const steps: Array<[string, () => Promise<unknown>]> = [
    ['lookOnly', lookOnly],
    ['guards', async () => (receipt = await guards())],
    ['twoTabs', twoTabs],
    ['restoredQuoteIsNotPaid', restoredQuoteIsNotPaid],
    ['leaveWhileAsked', leaveWhileAsked],
    ['restoreAndStorage', restoreAndStorage],
    ['storageFaultCases', storageFaultCases],
    ['factoryMismatch', factoryMismatch],
    ['deployment', deployment],
    ['deployTwoTabs', deployTwoTabs],
    ['actionsWaitForEvidence', actionsWaitForEvidence],
    ['quoteInFlight', quoteInFlight],
    ['pinAfterEntries', pinAfterEntries],
    ['watchedPaidRun', watchedPaidRun],
    ['editedStoredRequest', editedStoredRequest],
    ['unreadableRouteLists', unreadableRouteLists],
    ['hostileWalletText', hostileWalletText],
    ['hostileEvmWallet', hostileEvmWallet],
    ['resumeWithTwoWallets', () => resumeWithTwoWallets(receipt)],
    ['fullRun', fullRun],
  ];
  if (only) {
    const unknown = only.filter((n) => !steps.some(([name]) => name === n));
    if (unknown.length) throw new Error(`--only: unknown part ${unknown.join(', ')}; the parts are ${steps.map(([n]) => n).join(', ')}`);
    if (only.includes('resumeWithTwoWallets') && !only.includes('guards')) throw new Error('--only: resumeWithTwoWallets needs the receipt link that guards makes');
  }
  for (const [name, run] of steps) if (!only || only.includes(name)) await run();
  assert.deepEqual(pageErrors, []);
  if (!writeSample) assert.deepEqual(readdirSync(EVIDENCE_DIR).sort(), evidenceBefore, 'the drive wrote no file in evidence/g1');
  // --write-sample takes both screenshots in the same run: the page once in real mode, without a wallet. The route is
  // not asked for anything there.
  if (writeSample) await realNoWallet(false);
}

/** W5: without a flag nothing inside the project is written, changed or removed by a drive. */
function nothingWritten() {
  if (screenshots) return console.log('a flag asked for files: the comparison of the project files before and after is skipped');
  assert.equal(projectFiles(), filesBefore, 'the drive changed a file under evidence/g1, apps/gate/evidence-of-build or contracts/deployments');
  console.log(`ok  no flag: every file under evidence/g1, apps/gate/evidence-of-build and contracts/deployments has the same name and content hash as before the drive (${filesBefore.split('\n').length} files compared)`);
}

/**
 * Real mode without a wallet. The evidence endpoint is answered inside the browser. With `quote`: one dry quote, nothing
 * else; the route is asked for dry quotes only (asserted on every request), at most one. Without: no request to the
 * route at all (any is aborted in the browser and fails the drive).
 * The screenshot is taken BEFORE the route is asked, so that no answer of the route is in a file of the project: what
 * the route answers is printed here and stored nowhere.
 */
async function realNoWallet(quote: boolean) {
  const c = await newContext({ capture: false });
  // Nothing may be written under evidence/g1/ by this drive: answer the evidence endpoint inside the browser.
  await c.context.route('**/__gate/evidence', (r) => r.fulfill({ json: { file: '(not written: headless drive)' } }));
  let quoteRequests = 0;
  await c.context.route('**/v0/quote', (r) => {
    assert.equal((r.request().postDataJSON() as { dry: unknown }).dry, true, 'only dry quotes may be requested');
    quoteRequests++;
    return !quote || quoteRequests > 1 ? r.abort() : r.continue();
  });
  let routeRequests = 0;
  await c.context.route(/\/v0\/(?!quote)/, (r) => {
    routeRequests++;
    return r.abort(); // this part of the drive needs nothing else from the route
  });
  const p = await open(c, REAL_URL);
  await text(p, /Noir Wallet was not found\. Open this page in the Chrome profile in which the wallet is installed and switched on, then reload it\./, 15000); // R1
  console.log('ok  install message shown');
  await text(p, /keccak256\(init code\)|factory has code/, 30000);
  await newRequest(p);
  await p.getByLabel(/I understand that transactions/).check();
  await p.getByPlaceholder(/t1\.\.\./).fill(REFUND);
  assert.equal(await button(p, /Indicative quote/).isDisabled(), false);
  if (screenshots) {
    assert.equal(quoteRequests + routeRequests, 0, 'the screenshot is taken before the route was asked anything');
    assert.equal(await has(p, /Indicative quote \(validated\)|response \(on screen only/), false);
    assert.doesNotMatch(await p.locator('body').innerText(), FORBIDDEN);
    await p.screenshot({ path: join(SHOTS, 'real-mode-no-wallet.png'), fullPage: true });
    console.log('wrote apps/gate/evidence-of-build/real-mode-no-wallet.png (asked for by a flag; taken before the route was asked, so it holds no answer of the route)');
  }
  if (quote) {
    await click(p, /Indicative quote/);
    await text(p, /Indicative quote \(validated\)|rejected|Error|HTTP|NETWORK/, 30000);
    console.log('dry quote area:', (await p.locator('h3:has-text("Indicative quote")').count()) ? (await p.locator('pre', { hasText: 'ZEC to pay' }).innerText()).replace(/\n/g, ' | ') : await p.locator('#step-5 .err').first().innerText());
    console.log('clock note:', (await p.getByText(/clock of this computer/).count()) ? await p.getByText(/clock of this computer/).first().innerText() : 'none (within 60 s of the route)');
  }
  console.log('deployment:', await p.getByText(/On chain:/).innerText());
  console.log('factory recomputation:', await p.getByText(/recomputed from deployer/).innerText());
  console.log('init code check:', (await p.locator('pre', { hasText: 'check: ' }).count()) ? /check: \w+/.exec(await p.locator('pre', { hasText: 'check: ' }).innerText())?.[0] : 'not shown');
  console.log('evm wallet:', await p.locator('.wallet-choice').first().innerText());
  assert.equal(await button(p, /Create real quote/).isDisabled(), true);
  assert.equal(await p.locator('#pay').count(), 0);
  assert.doesNotMatch(await p.locator('body').innerText(), FORBIDDEN);
  console.log(`dry quote requests sent to the route: ${quote ? quoteRequests : 0}; other requests to the route, aborted in the browser: ${routeRequests}`);
  assert.ok(quote ? quoteRequests <= 1 : quoteRequests === 0, quote ? 'at most one indicative quote' : 'no request to the route in this part');
  assert.equal(routeRequests, 0);
  // V11: the hint above the deployment button, when the factory is not on chain.
  if ((await p.locator('#route-first').count()) > 0) console.log(`hint above the deployment button: class "${await p.locator('#route-first').getAttribute('class')}": ${await p.locator('#route-first').innerText()}`);
  // V8: this page load made clicks, so its entries were posted (answered here, not written).
  console.log('evidence line:', await p.locator('#run-line').innerText());
  await shut(c);
}

async function realRun() {
  if (!noQuote) await realNoWallet(true);

  // V8 in real mode: a page load without a click posts nothing. V6 in real mode: a stored note of a sent deployment
  // transaction is restored. The hash below is SIMULATED test input (the hash of src/mock.ts): no such transaction was
  // sent, nothing is clicked, and no quote is requested.
  const v = await newContext({ capture: false });
  const posts: string[] = [];
  v.context.on('request', (r) => {
    if (r.url().includes('/__gate/evidence')) posts.push(r.method());
  });
  await v.context.route('**/__gate/evidence', (r) => r.fulfill({ json: { file: '(not written: headless drive)' } }));
  await v.context.route('**/v0/**', (r) => r.abort());
  await v.context.addInitScript(`localStorage.setItem('gate.deploysent.v1', JSON.stringify({ hash: '${MOCK_DEPLOY_TX}', at: new Date().toISOString() }))`);
  const q = await open(v);
  await text(q, /On chain:/);
  await text(q, /keccak256\(init code\)|factory has code/, 30000);
  await q.waitForTimeout(2500);
  assert.deepEqual(posts, []);
  if (await has(q, /no code at the factory address on BNB Chain/)) {
    assert.match(await q.locator('#deploy-sent').innerText(), new RegExp(`A deployment transaction was sent: ${MOCK_DEPLOY_TX}\\. Do not send another one\\.`));
    assert.equal(await button(q, /Prepare deployment transaction/).isDisabled(), true);
    console.log('ok  real mode, SIMULATED stored note of a sent deployment transaction: restored at load, the note is shown and the deployment button is off; 0 evidence posts without a click');
  } else {
    assert.equal(await stored(q, 'gate.deploysent.v1'), null);
    console.log('ok  real mode: the factory has code, so the SIMULATED stored note was cleared at load; 0 evidence posts without a click');
  }
  await shut(v);

  // W2 in real mode: a stored run that has a transaction id makes the page load write from the start, with no click.
  // W3 in real mode: the same stored run with its invoice id replaced does not match the deployment file. Everything
  // stored here is SIMULATED test input (a synthetic request and transaction id; nothing was sent, no quote is asked
  // for, and the route is not reached: its requests are aborted in the browser).
  for (const edited of [false, true]) {
    const w = await newContext({ capture: false });
    const snapshots: Snapshot[] = [];
    await w.context.route('**/__gate/evidence', (r) => {
      const b = r.request().postDataJSON() as { simulated: boolean; log: Snapshot };
      assert.equal(b.simulated, false);
      snapshots.push(b.log);
      return r.fulfill({ json: { file: '(not written: headless drive)' } });
    });
    let aborted = 0;
    await w.context.route('**/v0/**', (r) => {
      aborted++;
      return r.abort();
    });
    const seed = await w.context.newPage();
    await seed.goto(`${REAL_URL}?mock=2`); // the notice page: same origin, runs nothing
    const dep = (await seed.evaluate(`fetch('/__gate/deployment', { headers: { 'x-gate': '1' } }).then((r) => r.json())`)) as { data: { factory: string; vaultImplementation?: string; implementation?: string } };
    const factory = dep.data.factory as `0x${string}`;
    const impl = (dep.data.vaultImplementation ?? dep.data.implementation) as `0x${string}`;
    const terms: Terms = { chainId: 56, token: USDT_BNB, payee: PAYEE, amount: 10n ** 18n, expiry: BigInt(Math.floor(Date.now() / 1000) + 7200), reference: 'G1 run 9999', salt: `0x${'5a'.repeat(32)}` };
    const request = { terms: { ...terms, amount: terms.amount.toString(), expiry: terms.expiry.toString() }, refHash: refHash(terms), id: edited ? `0x${'ab'.repeat(32)}` : invoiceId(terms, factory), invoice: invoiceAddress(terms, { factory, vaultImplementation: impl }), payLink: 'SIMULATED test input of the drive' };
    const run = { savedAt: new Date().toISOString(), resumed: false, request, real: null, depositAddress: edited ? null : OTHER_T, txid: edited ? '' : 'c7'.repeat(32), txidSource: edited ? null : 'adapter', txidAt: null, successAt: null, settleTx: null, evidenceFiles: [] };
    await seed.evaluate(`localStorage.setItem('gate.run.v1', ${JSON.stringify(JSON.stringify(run))})`);
    await seed.close();
    const q2 = await open(w, REAL_URL);
    await text(q2, /Restored run from/);
    await text(q2, /keccak256\(init code\)|factory has code/, 30000);
    if (!edited) {
      await until(() => snapshots.length > 0 && (snapshots.at(-1) as Snapshot).entries.some((e) => e.event === 'wallet.detect'), 'the entries of the watched page load of a run with a transaction id', 20000);
      const names = (snapshots.at(-1) as Snapshot).entries.map((e) => e.event);
      assert.equal(names[0], 'run.restored');
      assert.doesNotMatch(await q2.locator('#run-line').innerText(), /kept in memory/);
      console.log(`ok  real mode, SIMULATED stored run with a transaction id, no click: the page load posted its entries at once (${names.join(', ')}); route requests aborted in the browser: ${aborted}`);
    } else {
      await q2.waitForTimeout(2500);
      assert.deepEqual(snapshots, [], 'a restored run without a transaction id or a send lock stays silent until a click');
      await q2.getByLabel(/I understand that transactions/).check();
      await q2.getByPlaceholder(/t1\.\.\./).fill(REFUND);
      assert.equal(await button(q2, /Indicative quote/).isDisabled(), true);
      assert.equal(await button(q2, /Create real quote/).isDisabled(), true);
      assert.ok((await quoteLine(q2, 'Indicative')).includes(NO_MATCH) && (await quoteLine(q2, 'Real')).includes(NO_MATCH), `${await quoteLine(q2, 'Indicative')} || ${await quoteLine(q2, 'Real')}`);
      assert.equal(await q2.locator('#pay').count(), 0);
      assert.equal(aborted, 0, 'no request to the route');
      console.log(`ok  real mode, SIMULATED stored run whose invoice id was replaced: no evidence post before a click; both quotes are off with "${NO_MATCH}"; no Pay button; 0 requests to the route`);
    }
    await shut(w);
  }
  assert.deepEqual(readdirSync(EVIDENCE_DIR).sort(), evidenceBefore, 'the drive wrote no file in evidence/g1');
  assert.deepEqual(pageErrors, []);
}

/** Remove the browser profile this run created, and nothing else. Returns the reason when it is still there. */
function removeProfile(): string | null {
  let reason = 'still there';
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
  } catch (e) {
    reason = (e as { code?: string }).code ?? 'error without a code';
  }
  return existsSync(profile) ? reason : null;
}

try {
  await (mode === 'mock' ? mockRun() : realRun());
  nothingWritten();
  console.log(only ? `PARTIAL mock drive (only ${only.join(', ')}): this is not an acceptance run` : noQuote ? 'PARTIAL real drive (without the dry quote): this is not an acceptance run' : `${mode} drive finished`);
} finally {
  // Ask the browser itself to quit (closing the connection alone leaves it running), then wait for its process.
  await browser
    .newBrowserCDPSession()
    .then((session) => session.send('Browser.close'))
    .catch(() => {});
  await browser.close().catch(() => {});
  // The profile is removed only after the browser process is gone.
  const gone = await Promise.race([exited.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 10_000))]);
  if (!gone) {
    proc.kill();
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
  }
  // Helper processes of the browser (GPU, network, crash handler) can outlive it and hold a file of the profile for
  // some seconds, and for minutes on a computer at full load. So the retry waits for them, up to 40 s. A folder that is
  // still there is named; it says nothing about the page, so it does not change the exit code.
  let left = removeProfile();
  let waited = 0;
  while (left !== null && waited < 40) {
    await new Promise((r) => setTimeout(r, 2000));
    waited += 2;
    left = removeProfile();
  }
  console.log(
    left === null
      ? `closed browser ${proc.pid}; its profile folder in the temp directory was removed${waited > 0 ? ` (after waiting ${waited} s for the browser's helper processes)` : ''}`
      : `NOTE: closed browser ${proc.pid}, but its profile folder in the temp directory was NOT removed after ${waited} s (${left}). Remove it by hand: ${profile}`,
  );
}
