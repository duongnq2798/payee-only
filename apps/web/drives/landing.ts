// Drives the landing page and its neighbours in Chrome. `tsx drives/landing.ts <part> [name or width …]` runs one part:
//   path      the whole example with the mouse, and what stands on the sheet after each press
//   keyboard  the same without a mouse, with the focus where it belongs
//   twice     every press twice, presses in the middle of a movement, and the tabs in every order
//   wrong     terms that are not right, and one wrong character
//   first     headline, sentence, both ways in and the picture are in the first window
//   cent      one cent more: each term changed and put back, by mouse and by keyboard, all in one window and in a place that never moves
//   once      the points are counted and the strokes drawn when somebody comes to them, by wheel, by a key and by a jump
//   motion    with reduced motion the path ends the same, and nothing moves for longer than a moment
//   alive     the picture of the hero goes on by itself, and stands when it is stopped, not seen, covered, or not wanted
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
/** The address under the fields, once the rules of the app have come to the page. */
async function addressOf(page: Page): Promise<string> {
  await page.waitForFunction(() => !document.querySelector('#example form .holding'));
  return page.evaluate(() => [...document.querySelectorAll('#example form .groups')].at(-1)?.textContent ?? '');
}
const field = (page: Page, name: string): Locator => page.locator('#example').getByLabel(name);

const again = (page: Page): Locator => page.locator('#example').getByRole('button', { name: 'Start again' });

const SETTLED = 'Request, Settled';
const CHECKED = 'Receipt, 6 of 6 pass';

async function path(page: Page, press: () => Promise<void>): Promise<void> {
  see('the first view', [await headOf(page), await buttonOf(page)], ['New request', ['Create the request', false]]);
  await press();
  await comesTo(page, 'Request, Terms fixed');
  see('after the first press', await buttonOf(page), ['Pay from shielded ZEC', false]);
  const began = Date.now();
  await press();
  await comesTo(page, 'Request, At the wallet');
  see('while the wallet has it', (await buttonOf(page))[1], true);
  await comesTo(page, SETTLED);
  const took = Date.now() - began;
  console.log(`the payment runs for ${(took / 1000).toFixed(1)} seconds`);
  see('it runs for about six seconds', took > 4500 && took < 8000, true);
  see('after the payment', await buttonOf(page), ['Check the receipt', false]);
  await press();
  await comesTo(page, CHECKED);
  const on = page.locator('.walk-on > a');
  see('the ways on', await on.allInnerTexts(), ['Check a real payment', 'Request a payment']);
  see('the first one is a real receipt', /^\/r#v1\./.test((await on.first().getAttribute('href')) ?? ''), true);
}

/** Every place that something had in some frame, from now on. */
async function watch(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen = new Set<string>();
    const look = (): void => {
      const places = ['.sheet', '.action > :first-child', '#example', 'section h2'].map((s) => {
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

const centOf = (page: Page): Locator => page.getByRole('region', { name: 'One cent more is another address' });
/** What stands there once the checks have answered for the terms as they are. */
async function verdictOf(page: Page): Promise<string> {
  await page.waitForFunction(() => document.querySelector('.cent-verdict:not([data-busy])'), undefined, { timeout: 15_000 });
  return page.locator('.cent-verdict').innerText();
}
const PAID = 'Paid on time from shielded funds';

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
      await again(page).click();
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
    for (let i = 0; i < 40 && !(await actionOf(page).evaluate((e) => e === document.activeElement)); i++) {
      await page.keyboard.press('Tab');
      stops.push(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? ((document.activeElement as HTMLInputElement).labels?.[0]?.innerText || (document.activeElement as HTMLElement).innerText).split('\n')[0] ?? ''));
    }
    console.log(`the stops: ${stops.join(' > ')}`);
    see('the fields are on the way', ['Reference', 'Amount', "The payee's wallet", 'Expires', 'Create the request'].every((s) => stops.some((x) => x.startsWith(s))), true);
    // Nobody presses before the sentence of a state is read out, a tenth of a second after it came.
    await path(page, () => page.waitForTimeout(200).then(() => page.keyboard.press('Enter')));
    see('the focus goes on to the first way', await focused(page), 'Check a real payment');
    await page.waitForTimeout(400);
    const heard = await page.evaluate(() => (window as unknown as { heard: string[] }).heard);
    // The checks of the example can be over before their word is worth a sentence.
    see('a reader hears', heard.filter((x) => x !== 'Checking'), ['Terms fixed', 'Paying', 'At the wallet', 'Seen on Zcash', 'Converting', 'Arrived', 'Settled', '6 of 6 pass. Paid on time from shielded funds']);
    await again(page).focus();
    await page.keyboard.press('Enter');
    await comesTo(page, 'New request');
    see('and back to the button', await focused(page), 'Create the request');
    await path(page, () => page.waitForTimeout(200).then(() => page.keyboard.press('Enter')));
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
    await again(page).click();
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
    await again(page).click();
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

      await page.reload();
      const payee = page.locator('#example').getByRole('textbox', { name: "The payee's wallet" });
      const right = await payee.inputValue();
      await payee.fill(right.slice(0, -1) + (right.endsWith('e') ? 'd' : 'e'));
      await actionOf(page).click();
      await page.locator('#example').getByText('do not fit together').last().waitFor();
      see('one wrong character is refused', await headOf(page), 'New request');
      await payee.fill(right);
      await actionOf(page).click();
      await comesTo(page, 'Request, Terms fixed');
      see('the console', problems, []);
      await page.context().close();
    }
  },

  async first(open) {
    for (const view of viewsOf([PHONE, { width: 1280, height: 720 }, DESKTOP])) {
      const { page } = await open('/', view);
      const bottoms = await page.evaluate(() => ['h1', '.hero-lead', '.hero-ways', '.hero .path'].map((s) => document.querySelector(s)?.getBoundingClientRect().bottom ?? Infinity));
      // The last rows of the picture are empty.
      see(`all of it is in the first window of ${view.width}: ${bottoms.map(Math.round).join(', ')}`, bottoms.slice(0, 3).every((b) => b <= view.height) && (bottoms[3] as number) <= view.height + 80, true);
      await page.context().close();
    }
  },

  async cent(open) {
    for (const view of viewsOf([NARROW, { width: 390, height: 664 }, PHONE, TABLET, { width: 1024, height: 768 }, { width: 1280, height: 720 }, DESKTOP])) {
      const { page, problems } = await open('/', view);
      const scene = centOf(page);
      const amount = scene.getByRole('textbox');
      const press = (name: string): Promise<void> => scene.getByRole('button', { name }).click();
      const answer = async (): Promise<[string, string | null, string]> => {
        const verdict = await verdictOf(page);
        await page.waitForTimeout(600);
        return [verdict, await scene.getAttribute('data-gate'), await scene.locator('.cent-name').innerText()];
      };
      const address = (): Promise<string> => scene.locator('.cent-address .sr-only').innerText();
      const box = (): Promise<number[]> => scene.evaluate((e) => [e, ...e.querySelectorAll('.cent-row, .cent-address, .cent-verdict, .cent-press, .cent-box')].flatMap((x) => { const b = x.getBoundingClientRect(); return [b.top + window.scrollY, b.left, b.height].map(Math.round); }));
      const OPEN = [PAID, 'open', 'Six checks'];
      await scene.scrollIntoViewIfNeeded();
      see('the first view', await answer(), OPEN);
      const room = await box();
      const first = await address();
      const high = await page.evaluate(() => {
        const [top, bottom, head] = ['.cent-head', '.cent-others', '.frame-head'].map((s) => (document.querySelector(s) as Element).getBoundingClientRect());
        return (bottom as DOMRect).bottom - (top as DOMRect).top + (innerHeight >= 480 ? (head as DOMRect).height : 0);
      });
      see(`all of it is in one window of ${view.width} by ${view.height}: ${Math.round(high)}`, high <= view.height || view === NARROW, true);
      for (const [name, other] of [['One cent more', /another amount, 48\.50/], ['One cent less', /another amount, 48\.50/], ['Payee 0x', /another address/], ['One day later', /another address/], ['One day earlier', /another address/]] as const) {
        await press(name);
        see(`${name} at ${view.width}`, await answer(), ['Not verifiable', 'shut', "The route's record"]);
        const why = await scene.locator('#cent-why').innerText();
        see(`why: ${why}`, other.test(why), true);
        see('another address', (await address()) !== first && /^0x[\da-f]{40}$/i.test(await address()), true);
        see('hollow is what nothing was paid for', await scene.locator('[data-hollow]').count(), 1);
        see('it needs no more room', await box(), room);
        await press('Put it back');
        see('put back', [...(await answer()), await address()], [...OPEN, first]);
        see('nor then', await box(), room);
      }
      for (let i = 0; i < 5; i++) await press('One cent more');
      see('after many presses', [(await answer())[1], await amount.inputValue()], ['shut', '48.55']);
      await amount.fill('much');
      see('no amount', await answer(), ['Nothing to check', 'waits', 'Six checks']);
      see('its field says so', await amount.getAttribute('aria-invalid'), 'true');
      see('nor does that need more room', await box(), room);
      await amount.fill('1234567.123456');
      await answer();
      see('nor the longest amount', await box(), room);
      await amount.fill('48.5');
      see('the same amount in another writing', await answer(), OPEN);
      await amount.fill('48.50');
      await scene.getByRole('button', { name: 'One cent more' }).focus();
      await page.keyboard.press('Enter');
      see('by keyboard', (await answer())[1], 'shut');
      await scene.getByRole('button', { name: 'Put it back' }).focus();
      await page.keyboard.press('Space');
      see('put back by keyboard', [await answer(), await focused(page)], [OPEN, 'Put it back']);
      const small = await scene.evaluate((e) => [...e.querySelectorAll('button, input')].filter((b) => { const r = b.getBoundingClientRect(); const more = b.matches('.cent-back') ? 24 : 0; return r.width < 44 || r.height + more < 44; }).map((b) => b.getAttribute('aria-label') ?? b.textContent));
      see('each target is 44 pixels at least', small, []);
      see('the console', problems, []);
      await page.context().close();
    }
  },

  async once(open) {
    const POINTS = '.points:visible';
    const topOf = (page: Page): Promise<number> => page.locator(POINTS).evaluate((e) => e.getBoundingClientRect().top / innerHeight);
    const WAYS: ReadonlyArray<[name: string, go: (page: Page) => Promise<unknown>]> = [
      ['a jump', (page) => page.locator(POINTS).evaluate((e) => e.scrollIntoView({ block: 'center' }))],
      ['the wheel', async (page) => { while ((await topOf(page)) > 0.6) { await page.mouse.wheel(0, 200); await page.waitForTimeout(50); } }],
    ];
    const seen = (page: Page): Promise<Array<string | null>> => page.evaluate(() => [[...document.querySelectorAll('.points')].find((e) => e.getClientRects().length > 0), document.querySelector('.close-strokes')].map((e) => e?.getAttribute('data-seen') ?? null));
    for (const view of viewsOf([PHONE, { width: 740, height: 360 }, DESKTOP])) {
      for (const [name, go] of WAYS) {
        const { page, problems } = await open('/', view);
        await page.waitForSelector('.points[data-seen]', { state: 'attached' });
        see('both wait', await seen(page), ['no', 'no']);
        await go(page);
        await page.waitForTimeout(300);
        see(`the points come by ${name} at ${view.width}`, (await seen(page))[0], 'yes');
        await page.keyboard.press('End');
        await page.waitForFunction(() => document.querySelector('.close-strokes')?.getAttribute('data-seen') === 'yes', undefined, { timeout: 5000 }).catch(() => see(`the strokes come by ${name} at ${view.width}`, false, true));
        see('the console', problems, []);
        await page.context().close();
      }
    }
    const { page } = await open('/', { ...DESKTOP, script: false });
    see('without the script nothing waits', await page.locator('[data-seen]').count(), 0);
    await page.context().close();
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

  async alive(open) {
    const [GOES, STANDS] = [[false, true, true], [false, false, false]];
    /** Which of its three canvases change within half a second: what never does, the blocks, the light. */
    const moves = (page: Page): Promise<boolean[]> =>
      page.evaluate(async () => {
        const all = [...document.querySelectorAll<HTMLCanvasElement>('.hero-path > canvas')];
        const look = (): string[] => all.map((c) => c.toDataURL());
        const before = look();
        await new Promise((done) => setTimeout(done, 500));
        const after = look();
        return before.map((picture, i) => picture !== after[i]);
      });
    /** It has some seconds to come to that: a computer may be busy with something else. */
    const comes = async (page: Page, what: string, wanted: boolean[]): Promise<void> => {
      let now = await moves(page);
      for (let i = 0; i < 8 && String(now) !== String(wanted); i++) now = await moves(page);
      see(what, now, wanted);
    };
    /** Counts how often each canvas is drawn anew. `slow`: the third one needs so many ms for it. */
    const count = (slow: number): string =>
      `window.drawn = [0, 0, 0]; { const clear = CanvasRenderingContext2D.prototype.clearRect; CanvasRenderingContext2D.prototype.clearRect = function (...a) {
        const i = [...document.querySelectorAll('.hero-path > canvas')].indexOf(this.canvas); if (i >= 0) window.drawn[i]++;
        if (i === 2) for (const end = performance.now() + ${slow}; performance.now() < end; );
        return clear.apply(this, a); }; }`;
    const drawn = (page: Page, ms: number): Promise<number[]> =>
      page.evaluate(async (time) => {
        const counts = (window as unknown as { drawn: number[] }).drawn;
        const [before, began] = [[...counts], performance.now()];
        await new Promise((done) => setTimeout(done, time));
        return counts.map((n, i) => ((n - (before[i] as number)) * 1000) / (performance.now() - began));
      }, ms);
    for (const view of viewsOf([NARROW, PHONE, TABLET, { width: 1024, height: 768 }, DESKTOP])) {
      const { page, problems } = await open('/terms', view);
      await page.addInitScript(count(0));
      await page.goto(new URL('/', page.url()).href);
      const button = (name: string): Locator => page.getByRole('button', { name, exact: true });
      await page.waitForSelector('.hero-path[data-drawn]');
      await comes(page, 'it goes on by itself', GOES);
      // By then the light has come in, which the picture draws by itself, at the pace of the screen.
      await page.waitForTimeout(3000);
      const rate = await drawn(page, 2000);
      see(`about thirty pictures a second at most: ${rate.map(Math.round).join(', ')}`, rate[0] === 0 && rate.slice(1).every((n) => n > 0 && n < 34), true);
      const box = await button('Pause the picture').boundingBox();
      see('the button is large enough', !!box && box.width >= 44 && box.height >= 44, true);
      const under = await page.evaluate(() => {
        const b = document.querySelector('.hero-stop > button')?.getBoundingClientRect() as DOMRect;
        return [...document.querySelectorAll<HTMLElement>('.hero .path-label[data-shown], .hero [data-clear]:not(.hero-stop > *)')].filter((e) => { const r = e.getBoundingClientRect(); return r.x < b.right && b.x < r.right && r.y < b.bottom && b.y < r.bottom; }).map((e) => e.innerText);
      });
      see('it stands over no text', under, []);
      const sign = (): Promise<number | undefined> => page.locator('.hero-stop svg').boundingBox().then((b) => b?.x);
      const place = await sign();
      await button('Pause the picture').click();
      await comes(page, 'it is stopped', STANDS);
      see('its sign keeps its place', await sign(), place);
      see('the focus stays on the button', await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Play the picture');
      await page.setViewportSize({ width: view.width - 20, height: view.height });
      await page.waitForTimeout(200);
      see('it is drawn anew for another size, and stands', [await page.evaluate(() => [...document.querySelectorAll<HTMLCanvasElement>('.hero-path > canvas')].every((c) => c.width === Math.round((c.parentElement as HTMLElement).clientWidth * Math.min(2, devicePixelRatio)))), await moves(page)], [true, STANDS]);
      await button('Play the picture').press('Enter');
      await comes(page, 'it goes on by keyboard', GOES);
      await page.locator('a.watch').click();
      await page.waitForSelector('dialog[open]');
      await comes(page, 'it stands under the film', STANDS);
      await page.keyboard.press('Escape');
      await comes(page, 'it goes on after the film', GOES);
      await page.evaluate(() => window.scrollTo(0, 4000));
      await comes(page, 'out of sight it stands', STANDS);
      await page.evaluate(() => window.scrollTo(0, 0));
      await comes(page, 'back in sight it goes on', GOES);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await comes(page, 'whoever wants less motion has none', STANDS);
      see('and no button', await page.locator('.hero-stop').isVisible(), false);
      see('the console', problems, []);
      await page.context().close();
    }
    const { page } = await open('/terms', PHONE);
    await page.addInitScript(count(30));
    await page.goto(new URL('/', page.url()).href);
    await page.waitForSelector('.hero-path[data-drawn]');
    await page.waitForTimeout(5000);
    await comes(page, 'where the stream takes too long it stands, and the blocks go on', [false, true, false]);
    await page.context().close();
  },

  async steady(open) {
    for (const view of viewsOf([NARROW, PHONE, TABLET, DESKTOP])) {
      const { page } = await open('/', view);
      // The dev server brings its styles and the font by script. How the built page comes is seen in `weight`.
      await page.waitForFunction(() => [...document.fonts].some((f) => f.status === 'loaded') && ![...document.fonts].some((f) => f.status === 'loading'));
      await page.waitForTimeout(100);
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
      'get paid from shielded ZEC', 'Paid on time from shielded funds', 'Address of this request', 'Example. Nothing is sent.', 'the payment reveals no balance, history or shielded address of the payer',
      'NEAR Intents', 'We take no fee', 'function isPaid', 'Payments on mainnet', 'Tested, not audited', 'Check the receipt', '472 of 473',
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
    // The headline comes with the first paint. The still picture is larger, and it is a file of its own that comes after it.
    const painted = await page.evaluate(
      () =>
        new Promise<string[]>((done) =>
          new PerformanceObserver((l) => {
            const zero = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0;
            done(
              (l.getEntries() as Array<PerformanceEntry & { element?: Element }>).map(({ element, startTime }) => {
                const what = element?.closest('h1, h1 + p') ? 'the headline' : element?.matches('.path-still') ? 'the picture' : (element?.outerHTML.slice(0, 80) ?? 'nothing');
                return `${what} ${startTime === zero ? 'at once' : startTime - zero < 1000 ? 'within a second' : 'late'}`;
              }),
            );
          }).observe({ type: 'largest-contentful-paint', buffered: true }),
        ),
    );
    console.log(`painted: ${painted.join(', ')}`);
    see('the headline is painted at once', painted[0], 'the headline at once');
    see('nothing but the picture is larger, and it follows within a second', painted.slice(1).filter((p) => p !== 'the headline at once' && p !== 'the picture within a second'), []);
    const first = loaded();
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    for (const [head, wait] of [['Request, Terms fixed', 300], [SETTLED, 0], [CHECKED, 0]] as const) {
      await actionOf(page).click();
      await comesTo(page, head);
      await page.waitForTimeout(wait);
    }
    await centOf(page).getByRole('button', { name: 'One cent more' }).click();
    see('a changed term is refused', await verdictOf(page), 'Not verifiable');
    see('nothing shifts after that', await shiftsOf(page), coming);
    console.log(`JavaScript over the wire: ${first} kB before the first press, ${loaded()} kB after all of them`);
    const most = budgetOf(pageOf('index'));
    see(`within ${most.first} kB and ${most.all} kB`, first <= most.first && loaded() <= most.all, true);
    see('the console', problems, []);
    await page.context().close();
  },
};

await run(PARTS, ['plain', 'weight']);
