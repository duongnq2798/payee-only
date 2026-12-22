// Headless drive of the page. Usage: tsx scripts/drive-mock.ts mock|real [--write-sample]
// (the page must already be served on 127.0.0.1:5174)
// mock: SIMULATED. Every step with fakes, plus the guards. It writes NO file: every scenario, the complete run
//       included, answers the evidence endpoint inside the browser. With --write-sample the complete run posts to the
//       real endpoint and so writes one evidence/g1/sim-run-*.json (the sample that is kept in the repository).
// real: no wallet; stops after one dry quote, and writes no evidence file.
// Nothing here deletes a file under evidence/ or contracts/. The only folder removed is the browser profile that this
// run created in the OS temp directory.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { implementationAddress } from '@zecpay/core';
import { chromium, type BrowserContext, type Page } from 'playwright-core';

const mode = process.argv[2] === 'real' ? 'real' : 'mock';
const writeSample = process.argv.includes('--write-sample');
const chrome = resolve(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const PAYEE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'; // anvil account 1: a public address, no key used
const REFUND = 't1WbXzjCJuhPCDtotWZZFHQFUTLLsiumtiy'; // public throwaway address from spike evidence, dry quote only
const OTHER_T = 't1LFZPC9XRNnLjsSnGaW56SNdf4iGzhi4wr'; // public test address of scripts/synthetic-link.ts
const URL_ = `http://127.0.0.1:5174/${mode === 'mock' ? '?mock=1' : ''}`;
const FORBIDDEN = /anonymous|untraceable|private payment|zero risk|production secure|guaranteed/i;

const EVIDENCE_DIR = resolve(root, 'evidence/g1');
const evidenceBefore = readdirSync(EVIDENCE_DIR).sort();
const MOCK_DEPLOY_TX = `0x${'d4'.repeat(32)}`; // src/mock.ts: SIMULATED deployment transaction
const ROUTE_TEXT = 'TEXT-CHOSEN-BY-THE-SIMULATED-ROUTE'; // src/mock.ts MOCK_ROUTE_TEXT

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
  await text(p, /rejection with provider code 5000\. Only code 4001 releases the send lock/);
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
  await c.context.close();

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
  await p.screenshot({ path: 'evidence-of-build/mock-run.png', fullPage: true });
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
  await c.context.close();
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
  await c.context.close();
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
  await d.context.close();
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
  await text(a, /You declined the request in the wallet \(provider code 4001\)/);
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
  await c.context.close();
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
  await c.context.close();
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
    await c.context.close();
  }
  {
    const { c, p } = await withQuote();
    await p.evaluate(`(() => { const k = 'gate.run.v1.mock'; const j = JSON.parse(localStorage.getItem(k)); j.txid = 'xyz'; localStorage.setItem(k, JSON.stringify(j)); })()`);
    await p.reload();
    await blocked(p, /Stored run unreadable: stored run: bad transaction id/);
    assert.equal(await button(p, 'Create request').isDisabled(), true);
    ok('storage case 3, the stored transaction id is "xyz": "Stored run unreadable: stored run: bad transaction id", everything off, the stored text shown');
    await c.context.close();
  }
  {
    const { c, p } = await withQuote();
    await p.evaluate(`localStorage.setItem('gate.run.v1.mock', localStorage.getItem('gate.run.v1.mock').slice(0, 200))`);
    await p.reload();
    await blocked(p, /Stored run unreadable: /);
    assert.equal(((await stored(p, 'gate.run.v1.mock')) ?? '').length, 200);
    ok('storage case 4, the stored run is cut short: "Stored run unreadable", the cut text is shown and still stored');
    await c.context.close();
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
    await c.context.close();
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
    await c.context.close();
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
    await c.context.close();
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
  await c.context.close();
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
  assert.equal(await note.isVisible(), true);
  acceptDialogs = true;
  await click(p, /The wallet shows it was cancelled or dropped: forget it/);
  await note.waitFor({ state: 'hidden' });
  assert.equal(await stored(p, key), null);
  ok('"forget it" asks first; only after the confirmation is the note removed');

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
  await c.context.close();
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
  await lookOnly();
  const receipt = await guards();
  await twoTabs();
  await restoredQuoteIsNotPaid();
  await leaveWhileAsked();
  await restoreAndStorage();
  await storageFaultCases();
  await factoryMismatch();
  await deployment();
  await unreadableRouteLists();
  await resumeWithTwoWallets(receipt);
  await fullRun();
  assert.deepEqual(pageErrors, []);
  if (!writeSample) assert.deepEqual(readdirSync(EVIDENCE_DIR).sort(), evidenceBefore, 'the drive wrote no file in evidence/g1');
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
  assert.ok(quoteRequests <= 1, 'at most one indicative quote');
  // V11: the hint above the deployment button, when the factory is not on chain.
  if ((await p.locator('#route-first').count()) > 0) console.log(`hint above the deployment button: class "${await p.locator('#route-first').getAttribute('class')}": ${await p.locator('#route-first').innerText()}`);
  // V8: this page load made clicks, so its entries were posted (answered here, not written).
  console.log('evidence line:', await p.locator('#run-line').innerText());
  await p.screenshot({ path: 'evidence-of-build/real-mode-no-wallet.png', fullPage: true });
  await c.context.close();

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
  await v.context.close();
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
  console.log(`${mode} drive finished`);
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
  // some seconds: seen once, where the folder could be removed a minute later. So the retry waits for them, up to 40 s.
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
      : `closed browser ${proc.pid}; its profile folder in the temp directory was NOT removed after ${waited} s (${left}): ${profile}`,
  );
  if (left !== null) process.exitCode = 1;
}
