// What the drives of the pages have in common. Each runs one part: `tsx drives/<name>.ts <part> [name or width …]`, without a
// part its first one. With names, or the beginnings of names, a part over the states looks at those only, and with widths at
// those only: all states of a page at one width are up to a minute.
//   --out <folder>    where pictures go
//   --dist <folder>   a build, as a host serves it with its policy, in place of the dev server. It has no /_states.
//   --at <origin>     a public address, in place of both
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import type { Page } from 'playwright-core';
import { APP, DESKTOP, PHONE, devSite, distSite, inChrome, type Open, type View } from './harness.ts';

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args.splice(at, 2)[1];
};
export const flag = (name: string): boolean => {
  const at = args.indexOf(name);
  return at >= 0 && args.splice(at, 1).length > 0;
};
const folder = option('--out');
export const out = resolve(folder ?? resolve(APP, 'shots'));
const dist = option('--dist');
const at = option('--at');
const isWidth = (a: string): boolean => /^\d+$/.test(a);
export const widthsAsked = (): number[] => args.slice(1).filter(isWidth).map(Number);
export const namesAsked = (): string[] => args.slice(1).filter((a) => !isWidth(a));
/** Of these views the ones that were asked for: all of them without a width. */
export const viewsOf = (all: readonly View[]): View[] => all.filter((v) => widthsAsked().length === 0 || widthsAsked().includes(v.width));

let wrong = 0;
export function see(what: string, found: unknown, expected: unknown): void {
  if (JSON.stringify(found) === JSON.stringify(expected)) return;
  wrong++;
  console.log(`WRONG ${what}: ${JSON.stringify(found)} instead of ${JSON.stringify(expected)}`);
}

export type Parts = Record<string, (open: Open) => Promise<void>>;
/** `built`: the parts that look at a build in any case, apps/web/dist without `--dist`. `browser`: what Chrome is started with. */
export async function run(parts: Parts, built: readonly string[] = [], browser: readonly string[] = []): Promise<void> {
  const part = args[0] ?? Object.keys(parts)[0] ?? '';
  const work = parts[part];
  if (!work) throw new Error(`the parts are ${Object.keys(parts).join(', ')}`);
  const site = at !== undefined ? { origin: new URL(at).origin, close: async () => undefined } : dist !== undefined || built.includes(part) ? await distSite(dist && resolve(dist)) : await devSite();
  try {
    await inChrome(site, work, browser);
  } finally {
    await site.close();
  }
  console.log(wrong === 0 ? `${part}: all is well` : `${part}: ${wrong} wrong`);
  process.exitCode = wrong === 0 ? 0 : 1;
}

export const NARROW: View = { width: 320, height: 700 };
export const sideways = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
/** Ends what moves, but for a mark that turns for as long as it is there. What fades in is then read in its last colour. */
export const atRest = (page: Page): Promise<unknown> =>
  page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => null))).then(() => null));
/** With reduced motion: how many things move for longer than a moment. */
export const moving = (page: Page): Promise<number> => page.evaluate(() => document.getAnimations().filter((a) => Number(a.effect?.getComputedTiming().duration) > 1).length);
/** What is folded is a part of the state, and is looked at as well. */
export const unfold = (page: Page): Promise<void> => page.$$eval('details', (all) => all.forEach((d) => void ((d as HTMLDetailsElement).open = true)));

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
export async function axe(page: Page, what: string): Promise<void> {
  await atRest(page);
  await page.evaluate(AXE);
  const found = await page.evaluate(async () => {
    const { violations } = await (window as unknown as { axe: { run(): Promise<{ violations: Array<{ id: string; nodes: Array<{ html: string }> }> }> } }).axe.run();
    return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 120)).join(' | ')}`);
  });
  see(`axe on ${what}`, found, []);
}

type Look = (page: Page, name: string, view: View) => Promise<void> | void;

/** The states of one package on /_states, and the three parts that look at all of them in the same way. */
export function statesOf(pack: string) {
  const links = `main a[href^="#${pack}/"]`;

  /** Goes to a state on a page that is open already: the simulation behind it is made once for each page. */
  async function show(page: Page, name: string): Promise<void> {
    await page.evaluate((hash) => void (window.location.hash = hash), `${pack}/${name}`);
    await page.waitForSelector('.frame h1').catch(() => {
      throw new Error(`${name} does not come to its page`);
    });
    await atRest(page);
  }

  /** Every state that was asked for, on one page of each view. */
  async function each(open: Open, views: readonly View[], look: Look): Promise<void> {
    for (const view of viewsOf(views)) {
      const { page, problems } = await open('/_states', view);
      await page.waitForSelector(links);
      const all = await page.$$eval(links, (found) => found.map((a) => a.textContent ?? ''));
      const names = all.filter((name) => namesAsked().length === 0 || namesAsked().some((asked) => name.startsWith(asked)));
      for (const name of names) {
        await show(page, name).catch((e: Error) => {
          throw new Error(`${e.message} at ${view.width}: ${problems.join(' ').slice(0, 600)}`);
        });
        await look(page, name, view);
        see(`${name} at ${view.width}`, problems.splice(0), []);
        await page.evaluate(() => void (window.location.hash = ''));
        await page.waitForSelector('.frame', { state: 'detached' });
      }
      console.log(`${names.length} states at ${view.width}`);
      await page.context().close();
    }
  }

  const parts: Parts = {
    list: (open) => each(open, [DESKTOP], () => {}),

    axe: (open) =>
      each(open, [PHONE, DESKTOP], async (page, name, { width }) => {
        await unfold(page);
        await axe(page, `${name} at ${width}`);
      }),

    async narrow(open) {
      await each(open, [NARROW], async (page, name) => {
        await unfold(page);
        see(`${name} scrolls sideways at 320`, await sideways(page), 0);
      });
      await each(open, [PHONE], async (page, name) => {
        await unfold(page);
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Page.enable');
        await cdp.send('Page.setFontSizes', { fontSizes: { standard: 32, fixed: 26 } });
        see(`${name} scrolls sideways with large text`, await sideways(page), 0);
        await cdp.send('Page.setFontSizes', { fontSizes: { standard: 16, fixed: 13 } });
        await cdp.detach();
      });
    },
  };
  return { show, each, parts };
}
