// REVIEW 2 HELPER (independent verifier). Starts a private headless Chrome through a pipe (no debugging port) with a
// throwaway profile that Playwright creates in the OS temp directory and removes on close. No wallet extension is
// loaded. Everything these scripts drive in mock mode is SIMULATED: fake wallet, fake route, fake chain.
import { resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';

/** R1 (docs/gate-feedback-6.md): the real mode works at localhost only. */
export const GATE = 'http://localhost:5174';
export const MOCK_URL = `${GATE}/?mock=1`;
export const PAYEE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'; // anvil account 1: a public address, no key used
export const OTHER_T = 't1QB647tKsHkF5Y3L4eJyYuNz3TrSFmxPsM'; // public test address already used by scripts/synthetic-link.ts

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
/**
 * Answers the local write endpoints INSIDE THE PAGE: these scripts write NO file under evidence/ or contracts/.
 * X8 (docs/gate-feedback-5.md): until round 3b this was a route handler of the test. A request that is held by such a
 * handler is let through to the real endpoint when its page is closed, and a sim-run file appeared. Now the page's
 * `fetch` is replaced, so the request never exists on the network; what it held is handed to this script first. As a
 * second barrier a POST to these endpoints that is made in another way is aborted.
 * A script that calls `ctx.unrouteAll()` answers the endpoints with a route of its own from then on, as before.
 */
export async function capture(ctx: BrowserContext): Promise<Captured> {
  const byRun: Captured['byRun'] = new Map();
  const posts: Captured['posts'] = [];
  let inPage = true;
  const unrouteAll = ctx.unrouteAll.bind(ctx);
  ctx.unrouteAll = (options) => {
    inPage = false;
    return unrouteAll(options);
  };
  await ctx.exposeFunction('__reviewPost', (url: string, text: string): { status: number; body: unknown } | null => {
    if (!inPage) return null;
    const b = JSON.parse(text) as { runId: string; simulated: boolean; log: never };
    if (url.includes('/__gate/evidence')) {
      byRun.set(b.runId, { simulated: b.simulated, log: b.log });
      posts.push({ url: '/__gate/evidence', simulated: b.simulated });
      return { status: 200, body: { file: `(captured by the review script, not written) ${b.simulated ? 'sim-' : ''}run-${b.runId}.json` } };
    }
    posts.push({ url: '/__gate/deployment', simulated: b.simulated });
    return { status: 400, body: { error: 'captured by the review script: not forwarded' } };
  });
  await ctx.addInitScript(`(() => {
    const real = window.fetch.bind(window);
    window.fetch = async (u, o = {}) => {
      const url = String(typeof u === 'string' ? u : u.url);
      if (!url.includes('/__gate/') || String(o.method ?? 'GET').toUpperCase() !== 'POST') return real(u, o);
      const a = await window.__reviewPost(url, String(o.body));
      return a === null ? real(u, o) : new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
    };
  })()`);
  await ctx.route('**/__gate/**', (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()));
  return { byRun, posts, entries: () => [...byRun.values()].flatMap((v) => v.log.entries) };
}

/** First lines of what the page shows, for a diagnosis when an expected text does not appear. */
export async function dump(p: Page, label: string, chars = 900): Promise<void> {
  const body = (await p.locator('body').innerText().catch((e: Error) => `(body not readable: ${e.message})`)).replace(/\n+/g, ' | ');
  console.log(`   [${label}] url ${p.url()}`);
  console.log(`   [${label}] page text: ${body.slice(0, chars)}`);
}
export const line = (s: string) => console.log(s);
