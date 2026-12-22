// REVIEW 2 HELPER (independent verifier). Starts a private headless Chrome through a pipe (no debugging port) with a
// throwaway profile that Playwright creates in the OS temp directory and removes on close. No wallet extension is
// loaded. Everything these scripts drive in mock mode is SIMULATED: fake wallet, fake route, fake chain.
import { resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';

export const GATE = 'http://127.0.0.1:5174';
export const MOCK_URL = `${GATE}/?mock=1`;
export const PAYEE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'; // anvil account 1: a public address, no key used
export const OTHER_T = 't1LFZPC9XRNnLjsSnGaW56SNdf4iGzhi4wr'; // public test address already used by scripts/synthetic-link.ts

export async function launch(): Promise<Browser> {
  const chrome = resolve(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe');
  return chromium.launch({ executablePath: chrome, headless: true });
}

export const dialogs: string[] = [];
export const dialogMode = { accept: true };
export async function newPage(ctx: BrowserContext, label = 'page', initScript?: string): Promise<Page> {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`   [${label}] PAGE ERROR: ${e.message.split('\n')[0]}`));
  page.on('console', (m) => {
    if (m.type() === 'error') console.log(`   [${label}] console.error: ${m.text().split('\n')[0]?.slice(0, 200)}`);
  });
  page.on('dialog', (d) => {
    dialogs.push(d.message());
    void (dialogMode.accept ? d.accept() : d.dismiss());
  });
  if (initScript) await page.addInitScript(initScript);
  return page;
}

export const button = (p: Page, name: string | RegExp) => p.getByRole('button', { name }).first();
export const click = (p: Page, name: string | RegExp) => button(p, name).click();
export const seen = (p: Page, t: string | RegExp, timeout = 20000) => p.getByText(t).first().waitFor({ timeout });
export const has = async (p: Page, t: string | RegExp) => (await p.getByText(t).count()) > 0;
export const mockCall = <T>(p: Page, js: string) => p.evaluate(`window.__gateMock.${js}`) as Promise<T>;
export const payDisabled = (p: Page) => p.locator('#pay').isDisabled();
export const stored = (p: Page, key: string) => p.evaluate(`localStorage.getItem(${JSON.stringify(key)})`) as Promise<string | null>;
export const whyOff = async (p: Page) => ((await p.getByText(/^Pay is off:/).count()) ? p.getByText(/^Pay is off:/).innerText() : '(no "Pay is off" line)');
export const walletArgs = async (p: Page) => JSON.parse(await p.locator('#wallet-args').innerText()) as { to: string; amount: string };

/** SIMULATED: a new request on a page that has finished its deployment check. */
export async function newRequest(p: Page): Promise<void> {
  await seen(p, /factory has code/);
  await p.getByPlaceholder('0x...').fill(PAYEE);
  await click(p, 'Create request');
  await seen(p, /invoice address:/);
}
export async function walletAndTerms(p: Page): Promise<void> {
  await click(p, /Connect Noir Wallet/);
  await seen(p, /no public history seen/i);
  await p.getByLabel(/I understand that transactions/).check();
}
export async function quotes(p: Page): Promise<void> {
  await click(p, /Indicative quote/);
  await seen(p, /Indicative quote \(validated\)/);
  await click(p, /Create real quote/);
  await seen(p, /Real quote \(validated/);
}
export async function preflightAndConfirm(p: Page): Promise<void> {
  await click(p, /Pre-flight/);
  await seen(p, /max 0.0499/);
  await p.getByLabel(/I will send/).check();
}

export interface Captured {
  byRun: Map<string, { simulated: boolean; log: { entries: Array<{ step: number; event: string; data?: unknown }> } & Record<string, unknown> }>;
  posts: Array<{ url: string; simulated: unknown }>;
  entries(): Array<{ step: number; event: string; data?: unknown }>;
}
/** Answers the local write endpoints inside the browser: these scripts write NO file under evidence/ or contracts/. */
export async function capture(ctx: BrowserContext): Promise<Captured> {
  const byRun: Captured['byRun'] = new Map();
  const posts: Captured['posts'] = [];
  await ctx.route('**/__gate/evidence', (r) => {
    const b = r.request().postDataJSON() as { runId: string; simulated: boolean; log: never };
    byRun.set(b.runId, { simulated: b.simulated, log: b.log });
    posts.push({ url: '/__gate/evidence', simulated: b.simulated });
    return r.fulfill({ json: { file: `(captured by the review script, not written) ${b.simulated ? 'sim-' : ''}run-${b.runId}.json` } });
  });
  await ctx.route('**/__gate/deployment', (r) => {
    if (r.request().method() !== 'POST') return r.continue();
    const b = r.request().postDataJSON() as { simulated?: unknown };
    posts.push({ url: '/__gate/deployment', simulated: b.simulated });
    return r.fulfill({ status: 400, json: { error: 'captured by the review script: not forwarded' } });
  });
  return { byRun, posts, entries: () => [...byRun.values()].flatMap((v) => v.log.entries) };
}

/** First lines of what the page shows, for a diagnosis when an expected text does not appear. */
export async function dump(p: Page, label: string, chars = 900): Promise<void> {
  const body = (await p.locator('body').innerText().catch((e: Error) => `(body not readable: ${e.message})`)).replace(/\n+/g, ' | ');
  console.log(`   [${label}] url ${p.url()}`);
  console.log(`   [${label}] page text: ${body.slice(0, chars)}`);
}
export const line = (s: string) => console.log(s);
