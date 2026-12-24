// Drives the landing page and its neighbours in Chrome. `tsx drives/landing.ts <part> [name or width …]` runs one part:
//   path      the whole example with the mouse, and what stands on the sheet after each press
//   keyboard  the same without a mouse, with the focus where it belongs
//   twice     every press twice, presses in the middle of a movement, and the tabs in every order
//   wrong     terms that are not right, the refusal to try, and the receipt with another amount
//   motion    with reduced motion the path ends the same, and nothing moves for longer than a moment
//   steady    the sheet and its button stand still through the example, and nothing on the page shifts
//   axe       no finding of axe-core on any state at 390 and at 1440
//   narrow    no sideways scroll at 320 pixels, and none on a phone with text of twice the size
//   pictures  of the pages, and of the states with a name that was asked for, into the folder of `--out`
// Two parts look at a finished build, whose folder follows `--dist`:
//   plain     without its script the page says everything that matters
//   weight    kilobytes before and after the presses, and what a slow connection shifts
import { resolve } from 'node:path';
import type { Locator, Page } from 'playwright-core';
import { budgetOf } from '../scripts/check-dist.ts';
import { pageOf } from '../src/pages.ts';
import { DESKTOP, PHONE, TABLET, shot } from './harness.ts';
import { NARROW, namesAsked, out, run, see, statesOf, viewsOf, type Parts } from './part.ts';

const { each, parts } = statesOf('landing');

const actionOf = (page: Page): Locator => page.locator('.action > .button').first();
const headOf = async (page: Page): Promise<string> => (await page.locator('.sheet-head').first().innerText()).replace(/\s*\n\s*/g, ', ');
const comesTo = (page: Page, head: string): Promise<unknown> =>
  page.waitForFunction((text) => (document.querySelector('.sheet-head') as HTMLElement | null)?.innerText.replace(/\s*\n\s*/g, ', ') === text, head, { timeout: 15_000 });
/** The words of the button that a person sees: the word of being busy lies over the other one. */
const buttonOf = (page: Page): Promise<[string, boolean]> => actionOf(page).evaluate((e) => [(e as HTMLElement).innerText.trim(), e.getAttribute('aria-busy') === 'true']);
/** What stands in the band, of the four facts. */
const publicOf = (page: Page): Promise<string> => page.locator('.band').first().innerText();
/** The address under the fields, once the rules of the app have come to the page. */
async function addressOf(page: Page): Promise<string> {
  await page.waitForFunction(() => !document.querySelector('#example form .holding'));
  return page.evaluate(() => [...document.querySelectorAll('#example form .groups')].at(-1)?.textContent ?? '');
}
const field = (page: Page, name: string): Locator => page.locator('#example').getByLabel(name);

const SETTLED = 'Request, Settled';
const CHECKED = 'Receipt, 6 of 6 pass';

async function path(page: Page, press: () => Promise<void>): Promise<void> {
  see('the first view', [await headOf(page), await buttonOf(page)], ['New request', ['Fix the terms', false]]);
  await press();
  await comesTo(page, 'Request, Terms fixed');
  see('after the first press', await buttonOf(page), ['Pay from shielded ZEC', false]);
  see('nothing is public yet', (await publicOf(page)).startsWith('Everyone will see'), true);
  const began = Date.now();
  await press();
  await comesTo(page, 'Request, At the wallet');
  see('while the wallet has it', (await buttonOf(page))[1], true);
  await comesTo(page, SETTLED);
  const took = Date.now() - began;
  console.log(`the payment runs for ${(took / 1000).toFixed(1)} seconds`);
  see('it runs for about six seconds', took > 4500 && took < 8000, true);
  see('all is public', (await publicOf(page)).includes('4 of 4'), true);
  see('after the payment', await buttonOf(page), ['Check the receipt', false]);
  await press();
  await comesTo(page, CHECKED);
  see('the last button', await buttonOf(page), ['Start again', false]);
}

/** Every place that something had in some frame, from now on. */
async function watch(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen = new Set<string>();
    const look = (): void => {
      const places = ['.sheet', '.action > .button', '#example', 'section h2'].map((s) => {
        const e = document.querySelector(s) as HTMLElement | null;
        const box = e?.getBoundingClientRect();
        // The size without the press, which draws the button a little smaller.
        return box && [Math.round((box.top + box.height / 2 + window.scrollY) * 10), e?.offsetHeight, e?.offsetWidth];
      });
      seen.add(JSON.stringify(places));
      requestAnimationFrame(look);
    };
    look();
    Object.assign(window, { placesSeen: seen });
  });
}
const places = (page: Page): Promise<string[]> => page.evaluate(() => [...(window as unknown as { placesSeen: Set<string> }).placesSeen]);
const shiftsOf = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as { shifted: number }).shifted);
/** Adds up what shifts. `past`: also from before, back to the first paint. */
const countShifts = (past: boolean): string => `window.shifted = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.shifted += e.value; }).observe({ type: 'layout-shift', buffered: ${past} });`;
const focused = (page: Page): Promise<string> => page.evaluate(() => (document.activeElement === document.body ? 'nothing' : ((document.activeElement as HTMLElement).innerText ?? '').trim()));

const cheatOf = (page: Page) => page.locator('section').filter({ has: page.getByRole('heading', { name: 'Try to cheat' }) });

const PARTS: Parts = {
  ...parts,

  async path(open) {
    for (const view of [DESKTOP, PHONE]) {
      const { page, problems } = await open('/', view);
      const first = await addressOf(page);
      await field(page, 'Amount').fill('120');
      see('another amount is another address', (await addressOf(page)) !== first && /^0x[\da-f]{40}$/i.test(await addressOf(page)), true);
      await field(page, 'Amount').fill('48.50');
      see('the old amount is the old address', await addressOf(page), first);
      await path(page, () => actionOf(page).click());
      see('the request that was paid is the one of the first view', await addressOf(page), first);
      await actionOf(page).click();
      await comesTo(page, 'New request');
      see('the console', problems, []);
      await page.context().close();
    }
  },

  async keyboard(open) {
    const { page, problems } = await open('/', DESKTOP);
    // The live region keeps its last sentences only.
    await page.evaluate(() => {
      const heard: string[] = [];
      new MutationObserver((all) => all.forEach((m) => m.addedNodes.forEach((n) => heard.push(n.textContent ?? '')))).observe(document.querySelector('[aria-live]') as Element, { childList: true });
      Object.assign(window, { heard });
    });
    const stops: string[] = [];
    for (let i = 0; i < 30 && !(await actionOf(page).evaluate((e) => e === document.activeElement)); i++) {
      await page.keyboard.press('Tab');
      stops.push(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? ((document.activeElement as HTMLInputElement).labels?.[0]?.innerText || (document.activeElement as HTMLElement).innerText).split('\n')[0] ?? ''));
    }
    console.log(`the stops: ${stops.join(' > ')}`);
    see('the fields are on the way', ['Reference', 'Amount', "The payee's wallet", 'Expires', 'Fix the terms'].every((s) => stops.some((x) => x.startsWith(s))), true);
    // Nobody presses before the sentence of a state is read out, a tenth of a second after it came.
    await path(page, () => page.waitForTimeout(200).then(() => page.keyboard.press('Enter')));
    see('the focus stays on the button', await focused(page), 'Start again');
    await page.waitForTimeout(400);
    const heard = await page.evaluate(() => (window as unknown as { heard: string[] }).heard);
    // The checks of the example can be over before their word is worth a sentence.
    see('a reader hears', heard.filter((x) => x !== 'Checking'), ['Terms fixed', 'Paying', 'At the wallet', 'Seen on Zcash', 'Converting', 'Arrived', 'Settled', '6 of 6 pass. Paid on time from shielded funds']);
    // The tabs go by arrows.
    await page.getByRole('tab', { selected: true }).focus();
    await page.keyboard.press('ArrowUp');
    await comesTo(page, SETTLED);
    await page.keyboard.press('ArrowUp');
    await comesTo(page, 'Request, Terms fixed');
    await actionOf(page).focus();
    see('the way to the receipt is still open', await buttonOf(page), ['Check the receipt', false]);
    // Enter in a field presses the main action.
    await page.reload();
    await field(page, 'Amount').focus();
    await page.keyboard.press('Enter');
    await comesTo(page, 'Request, Terms fixed');
    see('the console', problems, []);
    await page.context().close();
  },

  async twice(open) {
    const { page, problems } = await open('/', PHONE);
    const button = actionOf(page);
    await button.dblclick();
    await comesTo(page, 'Request, Terms fixed');
    await page.waitForTimeout(500);
    see('the second click of a double one does not pay', await headOf(page), 'Request, Terms fixed');
    await button.dblclick();
    // The button is busy. Chrome's driver would wait for it, a person does not.
    await button.click({ force: true });
    await page.waitForTimeout(150);
    await button.click({ force: true });
    await comesTo(page, SETTLED);
    await button.dblclick();
    await comesTo(page, CHECKED);
    await page.waitForTimeout(400);
    see('a double click does not start again', await headOf(page), CHECKED);
    await button.click();
    await comesTo(page, 'New request');
    // Straight to the receipt, and through the tabs in the middle of every movement: the last press counts.
    const tab = (name: string): Locator => page.getByRole('tab', { name });
    for (const name of ['Anyone checks', 'The payee asks', 'The payer pays', 'Anyone checks', 'The payer pays', 'The payee asks', 'Anyone checks']) {
      await tab(name).click();
      await page.waitForTimeout(50);
    }
    await comesTo(page, CHECKED);
    await page.waitForTimeout(300);
    const shown = await page.evaluate(() => [...document.querySelectorAll('#example .sheet > .grid > div')].map((e) => getComputedStyle(e).opacity));
    see('one view is there and the others are gone', shown, ['0', '0', '1']);
    // A new start in the middle of a payment leaves nothing of the old one.
    await button.click();
    await comesTo(page, 'New request');
    await button.click();
    await page.waitForTimeout(400);
    await button.click();
    await comesTo(page, 'Request, Seen on Zcash');
    await tab('Anyone checks').click();
    await comesTo(page, CHECKED);
    see('the console', problems, []);
    await page.context().close();
  },

  async wrong(open) {
    for (const view of viewsOf([PHONE, DESKTOP])) {
      const { page, problems } = await open('/', view);
      await field(page, 'Amount').fill('0');
      see('nothing is said while somebody types', await page.locator('#example').getByText('The smallest request').count(), 0);
      await page.getByRole('tab', { name: 'The payer pays' }).click();
      see('there is nothing to pay', await headOf(page), 'New request');
      await page.locator('#example').getByText('The smallest request').waitFor();
      await actionOf(page).click();
      see('the button does not fix it', await headOf(page), 'New request');
      await field(page, 'Amount').fill('12');
      await actionOf(page).click();
      await comesTo(page, 'Request, Terms fixed');

      const refused = page.locator('section').filter({ has: page.getByRole('heading', { name: 'What is wrong is refused' }) });
      const high = (e: Locator): Promise<number> => e.evaluate((x) => x.getBoundingClientRect().height);
      const before = await high(refused);
      await refused.getByRole('button', { name: 'Change one character' }).click();
      await refused.getByText('do not fit together').last().waitFor();
      see('the refusal needs no more room', await high(refused), before);
      await refused.getByRole('button', { name: 'Put it back' }).click();
      await refused.getByText('Capital and small letters fit together.').waitFor();

      const cheat = cheatOf(page);
      const room = await high(cheat);
      await cheat.getByLabel('Amount in the receipt').fill('99');
      await cheat.getByLabel('Amount in the receipt').press('Enter');
      await cheat.getByText('99.00 USDT to').waitFor();
      see('the changed receipt is refused', await cheat.getByText('Not verifiable', { exact: true }).last().isVisible(), true);
      const short = (await cheat.innerText()).match(/0x\w{4}(?:…|\.\.\.)\w{4}/gu) ?? [];
      see('it names the real address and the new one, and no other', new Set(short).size, 2);
      see('the answer needs no more room', await high(cheat), room);
      await cheat.getByLabel('Amount in the receipt').fill('48.5');
      await cheat.getByText('Nothing is changed yet').waitFor();
      see('nor does what stands there before it', await high(cheat), room);
      see('the console', problems, []);
      await page.context().close();
    }
  },

  async motion(open) {
    const { page, problems } = await open('/', { ...PHONE, reducedMotion: true });
    const moving = (): Promise<number> =>
      page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && (Number(a.effect?.getComputedTiming().duration) > 200 || a.effect?.getComputedTiming().iterations === Infinity)).length);
    await actionOf(page).click();
    see('the crossing does not run', await moving(), 0);
    await comesTo(page, 'Request, Terms fixed');
    await actionOf(page).click();
    await comesTo(page, 'Request, Converting');
    see('nothing turns while the route converts', await moving(), 0);
    await comesTo(page, SETTLED);
    await actionOf(page).click();
    await comesTo(page, CHECKED);
    see('the console', problems, []);
    await page.context().close();
  },

  async steady(open) {
    for (const view of viewsOf([NARROW, PHONE, TABLET, DESKTOP])) {
      const { page } = await open('/', view);
      // The dev server brings its styles by script. How the built page comes is seen in `weight`.
      await page.evaluate(countShifts(false));
      await actionOf(page).scrollIntoViewIfNeeded();
      await watch(page);
      await actionOf(page).click();
      await comesTo(page, 'Request, Terms fixed');
      await page.waitForTimeout(300);
      await actionOf(page).click();
      await comesTo(page, SETTLED);
      await actionOf(page).click();
      await comesTo(page, CHECKED);
      await page.waitForTimeout(300);
      see(`the places at ${view.width}`, (await places(page)).slice(1), []);
      see(`what shifted at ${view.width}`, await shiftsOf(page), 0);
      await page.context().close();
    }
  },

  async pictures(open) {
    for (const view of viewsOf([PHONE, TABLET, DESKTOP])) {
      for (const [name, at] of [['index', '/'], ['terms', '/terms'], ['404', '/404']] as const) {
        if (namesAsked().length > 0 && !namesAsked().includes(name)) continue;
        const { page, problems } = await open(at, view);
        await shot(page, resolve(out, `${name}-${view.width}.png`));
        see(`${name} at ${view.width}`, problems, []);
        await page.context().close();
      }
    }
    if (namesAsked().length > 0) await each(open, [PHONE, TABLET, DESKTOP], async (page, name, { width }) => shot(page, resolve(out, `${name}-${width}.png`)));
  },

  async plain(open) {
    const { page, problems } = await open('/', { ...PHONE, script: false });
    const text = await page.locator('main').innerText();
    for (const said of [
      'get paid from shielded ZEC', 'Address of this request', 'Example. Nothing is sent.', 'the payment reveals no balance, history or shielded address of the payer',
      'NEAR Intents', 'We take no fee', 'function isPaid', 'What is proven today', 'Not there yet', 'None yet',
    ])
      see(`without the script it says: ${said}`, text.includes(said), true);
    see('the example is filled in', [await field(page, 'Reference').inputValue(), await field(page, 'Amount').inputValue()], ['Server rent, January', '48.50']);
    const closed = page.locator('main details:not([open]) > summary');
    while ((await closed.count()) > 0) await closed.first().click();
    see('the answers open without the script', await closed.count(), 0);
    see('it says that it is not audited', /not (?:been )?audited/i.test(await page.locator('main').innerText()), true);
    for (const name of ['Request a payment', 'Try it without a wallet']) see(`${name} is a link`, await page.locator('main').getByRole('link', { name }).first().getAttribute('href').then(Boolean), true);
    // Chrome names the scripts that it was told not to load.
    see('the console', problems.filter((p) => !p.endsWith('.js csp')), []);
    await page.context().close();
  },

  async weight(open) {
    const { page, problems } = await open('/terms', PHONE);
    await page.context().addInitScript(countShifts(true));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    const scripts = new Map<string, number>();
    const kinds = new Map<string, string>();
    cdp.on('Network.responseReceived', ({ requestId, type }) => void kinds.set(requestId, type));
    cdp.on('Network.loadingFinished', ({ requestId, encodedDataLength }) => void (kinds.get(requestId) === 'Script' && scripts.set(requestId, encodedDataLength)));
    const loaded = (): number => Math.round([...scripts.values()].reduce((sum, x) => sum + x, 0) / 100) / 10;
    // About a weak mobile connection.
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 90_000 });
    await page.goto(new URL('/', page.url()).href, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.waitForTimeout(500);
    // The buttons get narrower by some pixels when the font comes: about 0.002 on a phone. 0.1 is where Google's "good" ends.
    const coming = await shiftsOf(page);
    console.log(`what shifted while the page came: ${coming.toFixed(4)}`);
    see('next to nothing shifts while the page comes', coming < 0.005, true);
    const [largest, atOnce] = await page.evaluate(
      () =>
        new Promise<[string | undefined, boolean]>((done) =>
          new PerformanceObserver((l) => {
            const last = l.getEntries().at(-1) as PerformanceEntry & { element?: Element };
            done([last.element?.closest('h1, h1 + p')?.tagName, last.startTime === performance.getEntriesByName('first-contentful-paint')[0]?.startTime]);
          }).observe({ type: 'largest-contentful-paint', buffered: true }),
        ),
    );
    // On a phone the sentence under the headline covers more than the headline does.
    see('the largest paint is the headline or its sentence, with the first paint', [largest === 'H1' || largest === 'P', atOnce], [true, true]);
    const first = loaded();
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    for (const [head, wait] of [['Request, Terms fixed', 300], [SETTLED, 0], [CHECKED, 0]] as const) {
      await actionOf(page).click();
      await comesTo(page, head);
      await page.waitForTimeout(wait);
    }
    await cheatOf(page).getByRole('button', { name: 'Check the changed receipt' }).click();
    await cheatOf(page).getByText('485.00 USDT to').waitFor();
    see('nothing shifts after that', await shiftsOf(page), coming);
    console.log(`JavaScript over the wire: ${first} kB before the first press, ${loaded()} kB after all of them`);
    const most = budgetOf(pageOf('index'));
    see(`within ${most.first} kB and ${most.all} kB`, first <= most.first && loaded() <= most.all, true);
    see('the console', problems, []);
    await page.context().close();
  },
};

await run(PARTS, ['plain', 'weight']);
