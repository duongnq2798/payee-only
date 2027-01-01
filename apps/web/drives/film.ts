// Drives the button "Watch demo" and the film it opens, over a build with its policy. `tsx drives/film.ts <part> [width …] --dist <folder>`:
//   mouse     nothing of the film is asked for before the press; it plays with sound, a part jumps, it stops when the window closes
//   keys      open, stay inside, close with Escape, and the focus is back on the button
//   phone     what stands in the head at every width, and no sideways scroll, with the window shut and open
//   rest      what was typed stays, a film that does not load says so and comes back, on paper there is no film, a low window keeps it large
//   axe       no finding of axe-core, shut and open
//   motion    with reduced motion nothing moves for longer than a moment
//   pictures  the head at rest and under the pointer, and the film, into the folder of `--out`
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from 'playwright-core';
import { DESKTOP, PHONE, type View } from './harness.ts';
import { NARROW, atRest, axe, moving, out, run, see, sideways, viewsOf, type Parts } from './part.ts';

const VIEWS: readonly View[] = [NARROW, PHONE, { width: 768, height: 1024 }, { width: 960, height: 700 }, { width: 1100, height: 700 }, { width: 1280, height: 720 }, DESKTOP];
const button = (page: Page) => page.locator('a.watch');
const film = (page: Page): Promise<{ at: number; paused: boolean; muted: boolean; error: string | null }> =>
  page.$eval('.film video', (v) => ({ at: (v as HTMLVideoElement).currentTime, paused: (v as HTMLVideoElement).paused, muted: (v as HTMLVideoElement).muted, error: (v as HTMLVideoElement).error?.message ?? null }));
const runs = (page: Page, from: number): Promise<unknown> => page.waitForFunction((s) => ((document.querySelector('.film video') as HTMLVideoElement | null)?.currentTime ?? 0) > s, from);
const isOpen = (page: Page): Promise<boolean> => page.$eval('.film', (d) => (d as HTMLDialogElement).open);
const focused = (page: Page): Promise<string> => page.evaluate(() => document.activeElement?.className || document.activeElement?.tagName || '');

const PARTS: Parts = {
  async mouse(open) {
    for (const view of viewsOf([PHONE, DESKTOP])) {
      const { page, problems } = await open('/', view);
      const asked: string[] = [];
      page.on('request', (r) => asked.push(new URL(r.url()).pathname));
      await page.waitForTimeout(500);
      see('asked before the press', asked.filter((a) => a.startsWith('/film')), []);
      await button(page).click();
      await runs(page, 0.3);
      see('it plays with sound', { ...(await film(page)), at: 0 }, { at: 0, paused: false, muted: false, error: null });
      see('the address of the page', new URL(page.url()).pathname, '/');
      for (const [name, at] of [['Try to cheat', 143.5], ['The payer pays', 36.3]] as const) {
        await page.click(`.film-part:has-text("${name}")`);
        await runs(page, 0);
        await page.waitForFunction((s) => Math.abs((document.querySelector('.film video') as HTMLVideoElement).currentTime - s) < 3 && (document.querySelector('.film video') as HTMLVideoElement).currentTime > s + 0.2, at);
        see(`the part that runs after "${name}"`, await page.$$eval('.film-part[aria-current]', (all) => all.map((e) => e.lastElementChild?.textContent)), [name]);
      }
      await page.click('.film >> text="Close"');
      see('closed, and still', [await isOpen(page), (await film(page)).paused], [false, true]);
      await button(page).click();
      await runs(page, 36);
      await page.mouse.click(view.width / 2, 3);
      see('a press beside it closes it', await isOpen(page), false);
      see(`the console at ${view.width}`, problems, []);
      await page.context().close();
    }
  },
  async keys(open) {
    const { page, problems } = await open('/terms', DESKTOP);
    await button(page).focus();
    await page.keyboard.press('Enter');
    await runs(page, 0.2);
    see('the focus when it opens', await focused(page), 'VIDEO');
    const stops = new Set<string>();
    for (let i = 0; i < 24; i++) {
      await page.keyboard.press('Tab');
      stops.add(await page.evaluate(() => (document.activeElement === document.body ? 'browser' : document.activeElement?.closest('.film') ? 'film' : 'page')));
    }
    see('no stop behind the film', stops.has('page'), false);
    await page.keyboard.press('Escape');
    see('closed with Escape', await isOpen(page), false);
    see('the focus is back', await focused(page), 'watch');
    see('the console', problems, []);
    await page.context().close();
  },
  async phone(open) {
    for (const view of viewsOf(VIEWS)) {
      const { page } = await open('/', view);
      const boxes = await page.$$eval('header.frame-head > *', (all) => all.map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => [Math.round(r.left), Math.round(r.right), Math.round(r.top), Math.round(r.height)]));
      see(`one line at ${view.width}`, boxes.every(([, right = 0], i) => i === boxes.length - 1 || right + 8 <= (boxes[i + 1]?.[0] ?? 0)), true);
      see(`the button is as high as a finger at ${view.width}`, await button(page).evaluate((e) => e.getBoundingClientRect().height >= 44 && e.getBoundingClientRect().width >= 44), true);
      console.log(view.width, JSON.stringify(boxes));
      see(`sideways at ${view.width}`, await sideways(page), 0);
      await button(page).click();
      await runs(page, 0.1);
      await atRest(page);
      const box = await page.$eval('.film', (d) => [d.getBoundingClientRect().left >= 0, d.getBoundingClientRect().right <= window.innerWidth, d.scrollWidth <= d.clientWidth, Math.round(d.getBoundingClientRect().width), d.scrollHeight - d.clientHeight]);
      see(`the film inside the window at ${view.width}`, box.slice(0, 3), [true, true, true]);
      console.log('film', JSON.stringify(box));
      await page.context().close();
    }
    const { page } = await open('/pay', DESKTOP);
    see('no button beside a payment', await button(page).count(), 0);
    await page.context().close();
  },
  async rest(open) {
    const { page } = await open('/new', DESKTOP);
    const amount = page.locator('main input').first();
    await amount.fill('12.5');
    await button(page).focus();
    await page.keyboard.press('Space');
    await runs(page, 0.2);
    const [beside] = await Promise.all([page.context().waitForEvent('page'), page.click('.film >> text="Try it without a wallet"')]);
    see('the simulation opens beside it', [new URL(beside.url()).pathname, new URL(page.url()).pathname, await amount.inputValue()], ['/demo/new', '/new', '12.50']);
    await page.emulateMedia({ media: 'print' });
    see('on paper', await page.$$eval('.film, a.watch', (all) => all.map((e) => getComputedStyle(e).display)), ['none', 'none']);
    await page.context().close();

    const other = (await open('/terms', DESKTOP)).page;
    await other.route('**/film.mp4', (r) => r.abort());
    await button(other).focus();
    await other.keyboard.press('Enter');
    await other.waitForSelector('.film-failed');
    see('the focus when it did not load', await focused(other), 'film-failed');
    await other.unroute('**/film.mp4');
    await other.click('.film-part:has-text("Anyone checks")');
    await runs(other, 107.9);
    see('it is back', [await other.locator('.film-failed').count(), (await film(other)).error], [0, null]);
    await other.context().close();

    const low = (await open('/demo/new', { width: 1093, height: 520 })).page;
    await button(low).click();
    await runs(low, 0.1);
    see('the film in a low window', await low.$eval('.film', (e) => e.getBoundingClientRect().width >= 640), true);
    see('no way to where one is', await low.locator('.film >> text="Try it without a wallet"').count(), 0);
    await low.context().close();
  },
  async axe(open) {
    for (const view of viewsOf([PHONE, DESKTOP])) {
      const { page } = await open('/', view);
      await axe(page, `/ at ${view.width}`);
      await button(page).click();
      await runs(page, 0.1);
      await axe(page, `the film at ${view.width}`);
      await page.context().close();
    }
  },
  async motion(open) {
    const { page } = await open('/', { ...DESKTOP, reducedMotion: true });
    await button(page).hover();
    see('moving under the pointer', await moving(page), 0);
    await button(page).click();
    see('moving when it opens', await moving(page), 0);
    await page.context().close();
  },
  async pictures(open) {
    mkdirSync(out, { recursive: true });
    for (const view of viewsOf(VIEWS)) {
      const { page } = await open('/', view);
      const head = { x: 0, y: 0, width: view.width, height: 72 };
      await page.screenshot({ path: resolve(out, `head-${view.width}.png`), clip: head });
      await button(page).hover();
      await page.waitForTimeout(110);
      await page.screenshot({ path: resolve(out, `head-${view.width}-half.png`), clip: head });
      await atRest(page);
      await page.screenshot({ path: resolve(out, `head-${view.width}-over.png`), clip: head });
      await button(page).click();
      await runs(page, 0.1);
      await page.click('.film-part:has-text("Anyone checks")');
      await runs(page, 112);
      await page.mouse.move(2, 2);
      await page.waitForTimeout(3200);
      await page.screenshot({ path: resolve(out, `film-${view.width}.png`) });
      await page.context().close();
    }
  },
};

await run(PARTS, Object.keys(PARTS));
