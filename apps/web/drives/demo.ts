// Drives what the simulation puts around a page, by its states on /_states. The walk through the simulated pages themselves is
// drives/flow.ts; four parts here look at how they are handled, and take a build with `--dist`. `tsx drives/demo.ts <part> [name or width …]` runs one part:
//   list      every state comes to its sheet, and nothing goes wrong on the way
//   axe       no finding of axe-core at 390 and at 1440
//   narrow    no sideways scroll at 320 pixels, and none on a phone with text of twice the size
//   band      the band is one line high from 1024 and two below, always in view, and as high in every state
//   form      a request starts with an example, and what somebody types stays
//   focus     no press on the pages leaves the focus on nothing
//   question  what the wallet asks covers nothing that the Tab key comes to, and in a low window its facts are in sight
//   targets   what is pressed in the band is 44 pixels high and wide
//   motion    with reduced motion nothing moves for longer than a moment
//   pictures  of every state at three widths, into the folder of `--out`
import { resolve } from 'node:path';
import type { Page } from 'playwright-core';
import { EXAMPLE } from '../src/example/draft.ts';
import { DESKTOP, PHONE, TABLET, shot, type Open, type Opened, type View } from './harness.ts';
import { atRest, moving, out, run, see, statesOf, viewsOf, widthsAsked, type Parts } from './part.ts';

const { show, each, parts } = statesOf('demo');
const focused = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const e = document.activeElement as HTMLElement;
    return e === document.body ? 'nothing' : e.id || e.innerText.replace(/\s+/g, ' ').trim().slice(0, 40);
  });
/** Every press by the keyboard, so that the focus counts as one that is seen. */
async function enter(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name, exact: true }).first().focus();
  await page.keyboard.press('Enter');
}
/** On the page of the payer, up to the question about the payment. */
async function toTheQuestion(open: Open, view: View): Promise<Opened> {
  const opened = await open('/demo/pay', view);
  const { page } = opened;
  await page.waitForURL(/#v1/);
  await enter(page, 'Connect Noir Wallet');
  await page.getByRole('heading', { name: 'Connect to this site?' }).waitFor();
  await enter(page, 'Approve');
  await page.getByRole('checkbox', { name: /accept the terms/ }).check();
  await page.waitForSelector('main .button:not([aria-disabled]):has-text("Pay from shielded ZEC")');
  await enter(page, 'Pay from shielded ZEC');
  await page.getByRole('heading', { name: 'Send this payment?' }).waitFor();
  await atRest(page);
  return opened;
}
/** How far to each side of its middle an element answers to a finger. */
const target = (page: Page, text: string): Promise<{ high: boolean; wide: boolean }> =>
  page.evaluate((starts) => {
    const e = [...document.querySelectorAll('.frame-band :is(a, button)')].find((x) => x.textContent?.startsWith(starts));
    if (!e) throw new Error(`no ${starts} in the band`);
    const { left, top, width, height } = e.getBoundingClientRect();
    const [x, y] = [left + width / 2, top + height / 2];
    const reach = (dx: number, dy: number): number => {
      let n = 0;
      while (n < 200 && e.contains(document.elementFromPoint(x + dx * (n + 1), y + dy * (n + 1)))) n++;
      return n;
    };
    return { high: reach(0, 1) + reach(0, -1) + 1 >= 44, wide: reach(1, 0) + reach(-1, 0) + 1 >= 44 };
  }, text);
const bandHeight = (page: Page): Promise<number> => page.$eval('.frame-band', (e) => e.getBoundingClientRect().height);

const PARTS: Parts = {
  ...parts,

  async band(open) {
    const heights = new Map<number, Set<number>>();
    await each(open, [PHONE, TABLET, { width: 1024, height: 768 }, DESKTOP], async (page, _name, { width }) => {
      heights.set(width, (heights.get(width) ?? new Set()).add(await bandHeight(page)));
      await page.evaluate(() => window.scrollTo(0, 400));
      see('the band stays at the top', await page.$eval('.frame-band', (e) => e.getBoundingClientRect().top), 0);
    });
    // One line is 20 pixels, two smaller ones are 18 each. 8 stand above, between and below them.
    const high = new Map([[PHONE.width, 60], [TABLET.width, 60], [1024, 36], [DESKTOP.width, 36]]);
    for (const [width, seen] of heights) see(`the height of the band at ${width}`, [...seen], [high.get(width)]);
  },

  async form(open) {
    const { page, problems } = await open('/demo/new', PHONE);
    const field = (label: string) => page.getByLabel(label).first();
    await page.waitForFunction((amount) => [...document.querySelectorAll('input')].some((i) => i.value === amount), EXAMPLE.amount);
    see('the example', [await field('Reference').inputValue(), await field('Amount').inputValue(), await field('Your wallet').inputValue()], [EXAMPLE.reference, EXAMPLE.amount, EXAMPLE.payee]);
    see('what is wrong with it', await page.locator('main [aria-invalid="true"]').count(), 0);
    await shot(page, resolve(out, 'form-390.png'));
    await field('Amount').fill('12');
    await page.getByRole('button', { name: 'Create the request' }).click();
    await page.getByText('Terms fixed').first().waitFor();
    see('the amount that was typed', (await page.locator('main').innerText()).includes('12.00'), true);
    see('what went wrong', problems, []);
    await page.context().close();
  },

  async focus(open) {
    const list = await open('/demo/requests', PHONE);
    await enter(list.page, 'Start over');
    see('after "Start over"', await focused(list.page), 'Every request, payment and receipt of th');
    await enter(list.page, 'Keep everything');
    see('after "Keep everything"', await focused(list.page), 'Start over');
    await enter(list.page, 'Fill the list with examples');
    await list.page.waitForFunction(() => document.querySelector('[aria-live]')?.textContent?.includes('Seven examples are in the list'));
    see('after the list was filled', [await focused(list.page), await list.page.evaluate(() => window.scrollY)], ['main', 0]);
    see('what went wrong with the list', list.problems, []);
    await list.page.context().close();

    const receipt = await open('/demo/r', PHONE);
    await enter(receipt.page, 'Take the example receipt');
    await receipt.page.getByRole('heading', { name: 'Paid on time from shielded funds' }).waitFor();
    see('after the example receipt', [await focused(receipt.page), await receipt.page.evaluate(() => window.scrollY)], ['verdict', 0]);
    await receipt.page.context().close();

    const { page, problems } = await toTheQuestion(open, DESKTOP);
    await enter(page, 'Approve');
    await page.getByRole('button', { name: 'Stop', exact: true }).focus();
    await page.waitForFunction(() => document.querySelector('.frame-band')?.textContent?.includes('Anyone checks'));
    see('once the time has run', await focused(page), 'Anyone checks');
    await shot(page, resolve(out, 'arrived-1440.png'));
    await page.getByRole('link', { name: 'Settle it as the payee' }).click();
    await page.waitForURL(/\/demo\/requests$/);
    await page.getByRole('button', { name: /^Settle/ }).first().waitFor();
    see('what went wrong with the payment', problems, []);
    await page.context().close();
  },

  async question(open) {
    for (const view of viewsOf([PHONE, TABLET, DESKTOP])) {
      const { page } = await toTheQuestion(open, view);
      await shot(page, resolve(out, `question-${view.width}.png`), false);
      const covered: string[] = [];
      for (let i = 0; i < 80; i++) {
        await page.keyboard.press('Tab');
        const under = await page.evaluate(() => {
          const e = document.activeElement;
          const wallet = document.querySelector('section[aria-label="Simulated wallet"]');
          if (!e || e === document.body || wallet?.contains(e)) return null;
          const [it, over] = [e.getBoundingClientRect(), wallet?.querySelector('[tabindex="-1"]')?.getBoundingClientRect()];
          const hides = over && it.right > over.left && it.left < over.right && it.bottom > over.top && it.top < over.bottom;
          return hides ? (e.textContent ?? '').slice(0, 30) || e.tagName : null;
        });
        if (under !== null) covered.push(under);
      }
      see(`what the question covers at ${view.width}`, covered, []);
      await page.context().close();
    }
    if (widthsAsked().length > 0) return;
    // A window of 1280 by 1024 at 400 %.
    const low = await toTheQuestion(open, { width: 320, height: 256 });
    see('the facts in a low window', await low.page.evaluate(() => {
      const card = document.querySelector('section[aria-label="Simulated wallet"] [tabindex="-1"]');
      const facts = card?.querySelector('dl');
      if (!card || !facts) return 'no question';
      card.scrollTop += facts.getBoundingClientRect().top - card.getBoundingClientRect().top;
      const { top, height } = facts.getBoundingClientRect();
      return top + Math.min(height, 100) <= window.innerHeight && facts.contains(document.elementFromPoint(40, top + 90));
    }), true);
    await shot(low.page, resolve(out, 'question-320.png'), false);
    await low.page.context().close();
  },

  async targets(open) {
    for (const view of [PHONE, DESKTOP]) {
      const { page } = await toTheQuestion(open, view);
      const look = async (names: string[]): Promise<void> => {
        for (const name of names) see(`"${name}" at ${view.width}`, await target(page, name), { high: true, wide: true });
      };
      await look(['The payee asks', 'The payer pays', 'Anyone checks', 'Leave']);
      await enter(page, 'Approve');
      await page.getByRole('button', { name: 'Stop', exact: true }).waitFor();
      await look(['Stop', 'Leave']);
      await page.context().close();
    }
  },

  async motion(open) {
    const { page } = await open('/_states', { ...PHONE, reducedMotion: true });
    for (const name of ['pay-asked', 'pay-running']) {
      await show(page, name);
      see(`what moves in ${name}`, await moving(page), 0);
    }
    await page.context().close();
  },

  pictures: (open) =>
    each(open, [PHONE, TABLET, DESKTOP], async (page, name, { width }) => {
      // The question of the wallet is fixed to the window: it has no place in a picture of the whole page.
      await shot(page, resolve(out, `${name}-${width}.png`), !/asked|connect|settle|declining/.test(name));
      if (name !== 'pay-open' && name !== 'pay-switched') return;
      await page.click('summary');
      await page.click('text="Start over"');
      await shot(page, resolve(out, `${name}-unfolded-${width}.png`));
    }),
};

await run(PARTS);
