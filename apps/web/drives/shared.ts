// Drives the shared parts in Chrome, by their states on /_states. `tsx drives/shared.ts <part> [name or width …]` runs one part:
//   list      every state comes to its sheet, and nothing goes wrong on the way
//   axe       no finding of axe-core at 390 and at 1440
//   narrow    no sideways scroll at 320 pixels, and none on a phone with text of twice the size
//   keyboard  every stop of a settle is reached, says its name, and the focus stays with the person through it
//   steady    the button of a settle stands still from the press to the end, and so do the checks when their results come
//   motion    with reduced motion nothing moves for longer than a moment
//   pictures  of every state at three widths, into the folder of `--out`
import { resolve } from 'node:path';
import type { Page } from 'playwright-core';
import { DESKTOP, PHONE, TABLET, shot, type Open } from './harness.ts';
import { NARROW, atRest, moving, out, run, see, statesOf, type Parts } from './part.ts';

const { show, each, parts } = statesOf('shared');

const topOf = (page: Page, selector: string): Promise<number[]> => page.$$eval(selector, (found) => found.map((e) => e.getBoundingClientRect().top + window.scrollY));

/** Where the button stands in every frame, from now until the end of the settle. */
async function watch(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen = new Set<string>();
    const look = (): void => {
      const e = document.querySelector('.action > .button, .action .action-text');
      const box = e?.getBoundingClientRect();
      // The words that take the place of a wide button stand on the line of the texts, and the button reaches out on both sides.
      const reach = e?.classList.contains('action-text') ? parseFloat(getComputedStyle(e).getPropertyValue('--reach') || '0') * 16 : 0;
      if (box) seen.add(JSON.stringify([box.top + window.scrollY, box.left - reach, box.width + 2 * reach, e?.classList.contains('action-text') ? box.height : (e as HTMLElement).offsetHeight]));
      requestAnimationFrame(look);
    };
    look();
    Object.assign(window, { placesSeen: seen });
  });
}
const places = (page: Page): Promise<string[]> => page.evaluate(() => [...(window as unknown as { placesSeen: Set<string> }).placesSeen]);
const focused = (page: Page): Promise<string> => page.evaluate(() => (document.activeElement === document.body ? 'nothing' : ((document.activeElement as HTMLElement).innerText ?? '')));

const PARTS: Parts = {
  ...parts,

  async keyboard(open) {
    const { page, problems } = await open('/_states#shared/settle-live', PHONE);
    await page.waitForSelector('.action > .button');
    const button = page.locator('.action > .button');
    await button.focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('text=Your wallet shows a call');
    see('the focus at the wallet', await focused(page), 'Answer in your wallet');
    see('the button is busy', await button.getAttribute('aria-busy'), 'true');
    await page.keyboard.press('Tab');
    see('the stop after the button', await focused(page), await page.locator('.action .address').innerText());
    await page.keyboard.press('Shift+Tab');
    await page.locator('aside[aria-label="The simulated wallet"] .button').last().press('Enter');
    await page.waitForSelector('text=Not settled');
    // What passes faster is not read out.
    await page.waitForTimeout(300);
    await button.focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('text=Your wallet shows a call');
    await page.waitForTimeout(300);
    // The wallet is another window: what has the focus on this page keeps it.
    await page.evaluate(() => (document.querySelector('aside[aria-label="The simulated wallet"] .button') as HTMLElement).click());
    await page.waitForSelector('.action .action-text');
    see('the focus at the end', await focused(page), 'Settled');
    await page.waitForTimeout(300);
    see('what a reader hears of it', await page.$$eval('[aria-live] p', (all) => all.map((p) => p.textContent)), ['Not settled', 'Answer in your wallet', 'Settled']);
    see('the console', problems, []);
    await page.context().close();

    const both = (await open('/_states#shared/settle-live-all', DESKTOP)).page;
    await both.click('.action > .button');
    await both.waitForSelector('text=Your wallet shows a call');
    await both.waitForTimeout(300);
    see('the buttons that wait for the wallet', await both.locator('.action > .button[aria-busy]').count(), 2);
    see('what a reader hears of two buttons', await both.$$eval('[aria-live] p', (all) => all.map((p) => p.textContent)), ['Answer in your wallet']);
    await both.context().close();
  },

  async steady(open) {
    for (const view of [NARROW, PHONE, TABLET, DESKTOP]) {
      for (const name of ['settle-live', 'settle-live-all']) {
        const { page } = await open(`/_states#shared/${name}`, view);
        await page.waitForSelector('.action > .button');
        await watch(page);
        for (const answer of ['Decline', 'Approve']) {
          await page.click('.action > .button');
          await page.click(`text="${answer}"`);
          await page.waitForSelector(answer === 'Decline' ? 'text=Not settled' : '.action .action-text');
          await page.waitForTimeout(300);
        }
        see(`the places of the button in ${name} at ${view.width}`, (await places(page)).length, 1);
        await page.context().close();
      }
      // The narrowest phone breaks the name of a source from its time, and nobody knows either before the answer.
      if (view === NARROW) continue;
      const { page } = await open('/_states', view);
      // From the first check on: what stands above them is the page's. The names of the simulated sources are longer than
      // the real ones, so each result is held against the wait that it ends.
      const from = async (name: string): Promise<number[]> => {
        await show(page, name);
        const [first = 0, ...others] = await topOf(page, '.check, .band');
        return others.map((top) => Math.round(top - first));
      };
      const waits = await from('receipt-asked');
      for (const name of ['receipt-answers', 'receipt-done']) see(`the checks and the band of ${name} at ${view.width}`, await from(name), waits);
      see(`the checks and the band of the real page at ${view.width}`, await from('receipt-links'), await from('receipt-static'));
      await page.context().close();
    }
  },

  async motion(open) {
    const { page } = await open('/_states', { ...PHONE, reducedMotion: true });
    for (const name of ['payment-converting', 'receipt-answers', 'settle-wallet']) {
      await show(page, name);
      see(`what goes on moving in ${name}`, await moving(page), 0);
    }
    await page.context().close();
  },

  pictures: (open) =>
    each(open, [PHONE, TABLET, DESKTOP], async (page, name, { width }) => {
      await shot(page, resolve(out, `${name}-${width}.png`));
    }),
};

await run(PARTS);
