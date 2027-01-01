// Opens pages of the app in Chrome and records what should not happen. For the drives, and for whoever builds a screen
// and wants to look at it: `tsx drives/look.ts _kit 390 1440`.
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright-core';
import { createServer } from 'vite';
import { serve } from '../scripts/serve.ts';

export const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export interface View {
  width: number;
  height: number;
  reducedMotion?: boolean;
  /** False: what a visitor sees before, or without, the script. */
  script?: boolean;
}
export const PHONE: View = { width: 390, height: 844 };
export const TABLET: View = { width: 768, height: 1024 };
export const DESKTOP: View = { width: 1440, height: 900 };

export interface Site {
  origin: string;
  close(): Promise<void>;
}

/** The built site on a free port, as a host serves it, with the content security policy. Run the build before. */
export const distSite = (folder?: string): Promise<Site> => serve(0, folder);

/** The dev server on a free port: with the pages `/_kit`, `/_states` and `/_ground`, without the content security policy. */
export async function devSite(): Promise<Site> {
  // Vite keeps what it prepared of the dependencies in one folder, and two servers that write it at the same time break each
  // other. Whoever drives next to others gives a folder of their own.
  const cacheDir = process.env['VITE_CACHE'];
  // No hot reload: a page that is driven stays as it is while somebody writes at the sources.
  const server = await createServer({ root: APP, configFile: resolve(APP, 'vite.config.ts'), logLevel: 'error', ...(cacheDir && { cacheDir }), server: { port: 5190, strictPort: false, forwardConsole: false, hmr: false } });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === 'string') throw new Error('the dev server has no port');
  return { origin: `http://localhost:${address.port}`, close: () => server.close() };
}

export interface Opened {
  page: Page;
  /** Console errors and warnings, errors of the page, what the policy refused, failed requests, and every request to another host. */
  problems: string[];
}
export type Open = (path: string, view?: View) => Promise<Opened>;

/** Without a window Chrome may draw WebGL by software, and the stage of the landing page does not take that: it stays still. */
export const GRAPHICS = ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'];

/** Starts Chrome, hands out a function that opens pages, and closes everything at the end. */
export async function inChrome<T>(site: Site, work: (open: Open) => Promise<T>, args: readonly string[] = []): Promise<T> {
  const browser = await chromium.launch({ channel: 'chrome', args: [...args] });
  try {
    return await work(async (path, view = DESKTOP) => {
      const context = await browser.newContext({
        viewport: { width: view.width, height: view.height },
        deviceScaleFactor: 2,
        reducedMotion: view.reducedMotion ? 'reduce' : 'no-preference',
        javaScriptEnabled: view.script ?? true,
      });
      context.setDefaultTimeout(30_000);
      // tsx wraps functions with a name in a helper of its own, also those that a drive sends to the page.
      await context.addInitScript('globalThis.__name = (f) => f');
      // The console names a refusal in many words. The event names the directive and the address.
      await context.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error(`policy: ${e.effectiveDirective} refuses ${e.blockedURI}`)));
      const page = await context.newPage();
      const problems: string[] = [];
      page.on('console', (m) => {
        if (!['error', 'warning'].includes(m.type())) return;
        const text = m.text();
        // What a host refuses names only its status. The address is where the message comes from.
        problems.push(text.startsWith('policy: ') ? text : `console: ${text}${text.startsWith('Failed to load resource: the server responded') ? ` (from ${m.location().url})` : ''}`);
      });
      page.on('pageerror', (e) => problems.push(`error: ${e.message}`));
      // Aborted: the page was left while the file was still on its way. What the policy or a host refuses has another name.
      page.on('requestfailed', (r) => void (r.failure()?.errorText !== 'net::ERR_ABORTED' && problems.push(`failed: ${r.url()} ${r.failure()?.errorText ?? ''}`)));
      page.on('request', (r) => void (/^https?:/.test(r.url()) && new URL(r.url()).origin !== site.origin && problems.push(`other host: ${r.url()}`)));
      await page.goto(site.origin + path, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      return { page, problems };
    });
  } finally {
    await browser.close();
  }
}

/** Chrome draws 16384 rows and then begins again with the top of the page. A picture has two rows for each pixel of the page. */
const HIGHEST = 8000;

/** A higher page goes into several pictures, and this names them: a.png, a-2.png, a-3.png. */
export async function shot(page: Page, file: string, fullPage = true): Promise<void> {
  mkdirSync(dirname(file), { recursive: true });
  const { width, height } = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight }));
  if (!fullPage || height <= HIGHEST) return void (await page.screenshot({ path: file, fullPage }));
  for (let y = 0; y < height; y += HIGHEST) {
    const path = y === 0 ? file : file.replace(/(\.\w+)$/, `-${y / HIGHEST + 1}$1`);
    await page.screenshot({ path, fullPage, clip: { x: 0, y, width, height: Math.min(HIGHEST, height - y) } });
    if (y > 0) console.log(`${path} goes on at ${y} px of ${height}`);
  }
}
