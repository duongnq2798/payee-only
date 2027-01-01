// Drives /new and /requests in Chrome. `tsx drives/payee.ts <part> [name or width …]` runs one part:
//   person    a request, a payment and a settle, as a payee does them on the /demo pages, with the list as a file
//   list      the list: another row on a phone, a request added from its link, a request removed, a list in two tabs
//   keyboard  a request and its settle without a mouse: every stop, and where the focus is after each press
//   steady    the main action stands still from the press on, and while nobody presses anything
//   forced    fixed terms can be read in forced colours
//   load      the list comes without pushing anything away, empty and with a request, and without one the foot stays as well
//   motion    with reduced motion nothing moves, and a check that is interrupted leaves nothing behind
//   axe       no finding of axe-core in any state, at 390 and at 1440
//   narrow    no sideways scroll at 320 pixels, and none on a phone with text of twice the size
//   pictures  of every state at three widths, into the folder of `--out`
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { USDT_DECIMALS } from '@zecpay/core';
import type { Page } from 'playwright-core';
import { parseUnits } from 'viem';
import type {} from '../src/demo/world.ts';
import { EXAMPLE } from '../src/example/example.ts';
import { DESKTOP, PHONE, TABLET, shot } from './harness.ts';
import { NARROW, out, run, see, statesOf, viewsOf, type Parts } from './part.ts';

const { each, parts } = statesOf('payee');

// ---- The simulated pages, as a payee uses them ----

const FIX = 'button[type="submit"]';
const SHEET = '.sheet';
/** The rows of the list. The simulation beside the sheet has lists of its own. */
const ROWS = 'ul[aria-label="Your requests"] > li > div > button';
const text = (page: Page, selector: string): Promise<string> => page.locator(selector).first().innerText();
const has = async (page: Page, words: string): Promise<void> => void (await page.waitForSelector(`main >> text=${words}`));
const focused = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const e = document.activeElement as HTMLElement | null;
    if (!e || e === document.body) return 'nothing';
    const label = (e as HTMLInputElement).labels?.[0]?.textContent;
    return (label ?? e.innerText).replaceAll('\u00a0', ' ').split('\n')[0]?.trim() ?? '';
  });
const field = (page: Page, label: string) => page.getByLabel(label, { exact: false }).first();

/** Fills the form as a person does, field after field. */
async function fill(page: Page, { amount, reference }: { amount: string; reference: string }): Promise<void> {
  await field(page, 'Reference').fill(reference);
  await field(page, 'Amount').fill(amount);
  await field(page, 'Your wallet on BNB Chain').fill(EXAMPLE.payee);
}
/** The simulation starts with an example in the form: it goes, as if the payee emptied the fields. */
async function clear(page: Page): Promise<void> {
  await page.waitForFunction((amount) => [...document.querySelectorAll('main input')].some((i) => (i as HTMLInputElement).value === amount), EXAMPLE.amount);
  for (const label of ['Reference', 'Amount', 'Your wallet on BNB Chain']) await field(page, label).fill('');
}
async function fix(page: Page): Promise<string> {
  await page.click(FIX);
  await has(page, 'Terms fixed');
  return addressOn(page);
}
/** The address of the request on the open sheet, as a screen reader reads it: whole. */
const addressOn = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const row = [...document.querySelectorAll('.sheet .row')].find((r) => r.textContent?.includes('Address of this request'));
    return /0x[0-9a-fA-F]{40}/.exec((row?.textContent ?? '').replace(/\s/g, ''))?.[0] ?? '';
  });
/** USDT comes to an address from anywhere: the hand of the simulation (src/demo/world.ts). */
const send = (page: Page, to: string, amount: string): Promise<void> =>
  page.evaluate(([address, units]) => window.simulation?.transfer(address as `0x${string}`, BigInt(units)), [to, String(parseUnits(amount, USDT_DECIMALS))] as const);
/** The wallet of the simulation asks beside the page. */
const answer = (page: Page, how: 'Approve' | 'Decline'): Promise<void> => page.locator(`main button:has-text("${how}")`).first().click();
const read = async (page: Page): Promise<void> => {
  await page.click('main button:has-text("Check again")');
  await page.waitForFunction(() => !document.querySelector('main [aria-busy="true"]'));
};
const row = (page: Page, reference: string) => page.locator(ROWS, { hasText: reference }).first();

/** Where something stands on the page in every frame from now on. */
async function watch(page: Page, selector: string): Promise<void> {
  await page.evaluate((wanted) => {
    const seen = new Set<string>();
    const look = (): void => {
      const e = document.querySelector(wanted);
      const box = e?.getBoundingClientRect();
      // The words that take the place of a wide button stand on the line of the texts, and the button reaches out on both sides.
      const reach = e?.classList.contains('action-text') ? parseFloat(getComputedStyle(e).getPropertyValue('--reach') || '0') * 16 : 0;
      if (box) seen.add([box.top + window.scrollY, box.left - reach, box.width + 2 * reach].map((n) => Math.round(n * 10) / 10).join(' '));
      requestAnimationFrame(look);
    };
    look();
    Object.assign(window, { placesSeen: seen });
  }, selector);
}
const places = (page: Page): Promise<string[]> => page.evaluate(() => [...(window as unknown as { placesSeen: Set<string> }).placesSeen]);

const PARTS: Parts = {
  ...parts,

  async person(open) {
    const { page, problems } = await open('/demo/new', DESKTOP);
    await page.waitForFunction(() => /where you are/.test(document.querySelector('main')?.textContent ?? ''));
    await clear(page);
    // Too early: the first field with a problem has the focus, and says what it needs.
    await page.click(FIX);
    see('the focus after a press that came too early', await focused(page), 'Amount');
    await has(page, 'Enter the amount in USDT.');
    await fill(page, { amount: '48.5', reference: '  Server   rent, January ' });
    await field(page, 'Your wallet on BNB Chain').blur();
    see('the tidied fields', [await field(page, 'Amount').inputValue(), await field(page, 'Reference').inputValue()], ['48.50', EXAMPLE.reference]);
    const before = await addressOn(page);
    const first = await fix(page);
    see('the address that is fixed is the one that stood on the form', first, before);
    // Copied is what stands in the address of the payer's page.
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.click('main button:has-text("Copy the link")');
    const link = await page.evaluate(() => navigator.clipboard.readText());
    see('the link', /\/demo\/pay#v1\./.test(link) && link === (await page.getByRole('link', { name: 'See what the payer sees' }).evaluate((a: HTMLAnchorElement) => a.href)), true);
    // The next one takes the wallet over.
    await page.click('text="Make another request"');
    see('the focus of the next request', await focused(page), 'Reference');
    see('the wallet of the last request', (await field(page, 'Your wallet on BNB Chain').inputValue()).replace(/\s/g, ''), EXAMPLE.payee);
    await has(page, 'From the last request');
    await field(page, 'Amount').fill('120');
    await field(page, 'Reference').fill('Logo, second half');
    const second = await fix(page);
    see('two requests have two addresses', first === second, false);

    await page.click('main >> text="Your requests"');
    await has(page, 'Nothing waits to be settled');
    see('open is the newest', await addressOn(page), second);
    await send(page, first, '48.50');
    await send(page, second, '120');
    await read(page);
    await has(page, '168.50 USDT wait in 2 requests');
    see('the rows', await page.$$eval(ROWS, (all) => all.map((b) => (b as HTMLElement).innerText.replaceAll('\u00a0', ' ').split('\n').filter((l) => /^(Open|Arrived|Paid)/.test(l))[0])), ['Arrived', 'Arrived']);
    // One, declined at first.
    await row(page, 'Server rent').click();
    see('one button in gold while two wait: the one for both', await page.locator('main button[data-kind="gold"]').allInnerTexts().then((all) => all.map((t) => t.split('\n')[0])), ['Settle 2 requests']);
    const one = page.locator(SHEET).getByRole('button', { name: 'Settle to the payee' });
    see('the one on the sheet', await one.getAttribute('data-kind'), 'outline');
    await one.click();
    await answer(page, 'Decline');
    await has(page, 'Not settled');
    await one.click();
    await answer(page, 'Approve');
    await has(page, '48.50 USDT moved to the payee');
    await page.waitForFunction((rows) => [...document.querySelectorAll(rows)].some((b) => b.textContent?.includes('Paid')), ROWS);
    await has(page, '120.00 USDT waits in 1 request');
    see('the one on the sheet of the request that is left', await row(page, 'Logo').click().then(() => page.locator(SHEET).getByRole('button', { name: 'Settle to the payee' }).getAttribute('data-kind')), 'gold');
    see('the button for all is gone with the second request', await page.locator('main button:has-text("Settle 2")').count(), 0);

    const file = page.waitForEvent('download');
    await page.click('text="Download the list"');
    const download = await file;
    see('the name of the file', /^payee-only-simulated-requests-\d{4}-\d\d-\d\d\.csv$/.test(download.suggestedFilename()), true);
    const csv = readFileSync(await download.path(), 'utf8');
    see('the file', [csv.charCodeAt(0), csv.includes(first), csv.includes(second), csv.includes(EXAMPLE.reference)], [0xfeff, true, true, true]);
    see('the console', problems, []);
  },

  async list(open) {
    const { page, problems } = await open('/demo/new', PHONE);
    const links: string[] = [];
    for (const [amount, reference] of [['48.50', 'First'], ['9.90', 'Second'], ['20', 'Third']] as const) {
      if (links.length > 0) await page.click('text="Make another request"');
      await fill(page, { amount, reference });
      await fix(page);
      links.push(await page.getByRole('link', { name: 'See what the payer sees' }).evaluate((a: HTMLAnchorElement) => a.href));
    }
    await page.click('main >> text="Your requests"');
    await has(page, 'Nothing waits to be settled');
    const top = (reference: string): Promise<number> => row(page, reference).evaluate((e) => Math.round(e.getBoundingClientRect().top));
    // The sheet over the pressed row closes, and the row stays under the finger.
    await row(page, 'Second').evaluate((e) => e.scrollIntoView());
    // Before this scroll is over the driver scrolls once more by itself to press the row.
    await page.waitForTimeout(300);
    const before = await top('Second');
    await row(page, 'Second').click();
    see('the row stays where it was pressed', Math.abs((await top('Second')) - before) <= 1, true);
    see('one sheet, under its row', [await page.locator(SHEET).count(), await page.locator('ul[aria-label="Your requests"] > li:has(.sheet) > div > button').first().innerText().then((t) => t.startsWith('Second'))], [1, true]);

    // Another tab of the payee: money comes for the third one, and the sheet that is open stays.
    const other = await page.context().newPage();
    await other.goto(page.url());
    await other.waitForSelector(`main >> text=Nothing waits to be settled`);
    await send(page, await addressOn(other), '20');
    await read(page);
    await has(page, '20.00 USDT waits in 1 request');
    see('the open sheet stays', await page.locator(`${ROWS}[aria-current]`).innerText().then((t) => t.startsWith('Second')), true);
    see('one that waits is settled on its sheet and nowhere else', await page.locator('main button[data-kind="gold"]').count(), 0);
    await row(page, 'Third').click();
    see('while money waits nobody can remove it', await page.locator('text="Remove from this list"').count(), 0);

    // Removed, after one more question, and back again by its link.
    await row(page, 'First').click();
    await page.click('text="Remove from this list"');
    await has(page, 'Whoever has the link can still pay this request.');
    await page.click('text="Keep it"');
    see('the focus after "Keep it"', await focused(page), 'Remove from this list');
    await page.click('text="Remove from this list"');
    await page.click('text="Remove it"');
    await page.waitForFunction((rows) => document.querySelectorAll(rows).length === 2 && document.activeElement?.getAttribute('aria-current') === 'true', ROWS);
    await other.waitForFunction((rows) => document.querySelectorAll(rows).length === 2, ROWS);
    await page.click('summary:has-text("Add a request from its link")');
    await page.click('text="Add the request"');
    await has(page, 'Paste the link of the request first.');
    await field(page, 'The link of the request').fill('https://example.org/');
    await page.click('text="Add the request"');
    see('the focus after a link that is none', await focused(page), 'The link of the request');
    await field(page, 'The link of the request').fill(links[0] ?? '');
    await page.click('text="Add the request"');
    await page.waitForFunction((rows) => document.querySelectorAll(rows).length === 3, ROWS);
    see('the added request is open', await page.locator(`${ROWS}[aria-current]`).innerText().then((t) => t.startsWith('First')), true);

    // The storage was damaged: nothing is written over it.
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((k) => k.endsWith('book'));
      if (key) localStorage.setItem(key, '[{');
    });
    await page.reload();
    await has(page, 'The list cannot be read');
    see('the raw text', await page.locator('main pre').innerText(), '[{');
    see('the console', problems, []);
  },

  async keyboard(open) {
    const { page, problems } = await open('/demo/new', DESKTOP);
    const press = async (...keys: string[]): Promise<void> => {
      for (const key of keys) await page.keyboard.press(key);
    };
    await clear(page);
    await field(page, 'Reference').focus();
    await page.keyboard.type(EXAMPLE.reference);
    await press('Tab');
    see('the stop after the reference', await focused(page), 'Amount');
    await page.keyboard.type('48.50');
    await press('Tab');
    see('the stop after the amount', await focused(page), 'Your wallet on BNB Chain');
    await page.keyboard.type(EXAMPLE.payee);
    // Enter fixes the terms from any field. The button keeps its place, and the focus is not lost with the form.
    await page.focus(FIX);
    await press('Enter');
    await has(page, 'Terms fixed');
    see('the focus once the terms are fixed', await focused(page), 'Copy the link');
    const to = await addressOn(page);
    const stops: string[] = [];
    for (let i = 0; i < 4; i++) {
      await press('Tab');
      stops.push(await focused(page));
    }
    see('the stops after it', stops, ['Show the whole link', 'See what the payer sees', 'Make another request', 'Your requests']);
    await press('Enter');
    await page.waitForURL('**/demo/requests');
    await has(page, 'Nothing waits to be settled');
    await send(page, to, '48.50');
    await page.getByRole('button', { name: 'Check again' }).focus();
    await press('Enter');
    await has(page, '48.50 USDT waits in 1 request');
    see('the focus after "Check again"', await focused(page), 'Check again');
    await press('Tab');
    see('the first row', await focused(page), EXAMPLE.reference);
    await press('Enter');
    await page.locator(`${SHEET} button[data-kind="gold"]`).focus();
    await press('Enter');
    await has(page, 'Your wallet shows a call');
    await page.locator('main button:has-text("Approve")').first().press('Enter');
    await has(page, 'moved to the payee');
    await page.waitForFunction((rows) => document.querySelector(rows)?.textContent?.includes('Paid'), ROWS);
    see('the console', problems, []);
  },

  async steady(open) {
    {
      // Beside sixty requests the sheet stays in view, and both of its ends are a short scroll away.
      const { page } = await open('/_states#payee/requests-sixty', { width: 1440, height: 700 });
      await page.waitForSelector(ROWS);
      await page.waitForTimeout(300);
      const ends = async (by: number): Promise<number[]> => {
        await page.evaluate((y) => window.scrollBy(0, y), by);
        await page.waitForTimeout(300);
        const box = await page.locator('.sheet-ground').boundingBox();
        return box ? [Math.round(box.y), Math.round(box.y + box.height)] : [];
      };
      see('the end of the sheet further down', (await ends(1500))[1], 700 - 24);
      see('the end of the sheet still further down', (await ends(900))[1], 700 - 24);
      // Under the band and the head, which stay in view.
      see('its beginning on the way up', (await ends(-700))[0], 136);
      await page.context().close();
    }
    for (const view of viewsOf([NARROW, PHONE, TABLET, DESKTOP])) {
      const { page } = await open('/_states', view);
      for (const name of ['list', 'two-wallets', 'no-wallet']) {
        await page.goto(new URL(`/_states#payee/requests-${name}`, page.url()).href);
        await page.reload();
        await page.waitForSelector(ROWS);
        const [room = 0, used = 1] = await page.$$eval('.requests-all > .in-place > *', (all) => all.map((e) => Math.round((e.firstElementChild?.getBoundingClientRect().height ?? 0) * 10) / 10));
        see(`the place for all that wait is there beforehand in ${name} at ${view.width}`, used > 0 && used <= room, true);
      }
      await page.context().close();
    }
    for (const view of viewsOf([PHONE, DESKTOP])) {
      const { page, problems } = await open('/demo/new', view);
      await fill(page, { amount: '48.50', reference: EXAMPLE.reference });
      await field(page, 'Your wallet on BNB Chain').blur();
      await page.waitForTimeout(100);
      await watch(page, '.action > .button');
      const height = (): Promise<number> => page.locator('.action > .button').first().evaluate((e) => (e as HTMLElement).offsetHeight);
      const high = await height();
      const to = await fix(page);
      await page.waitForTimeout(700);
      see(`the places of the main action of /new at ${view.width}`, (await places(page)).length, 1);
      see(`its height at ${view.width}`, await height(), high);

      await page.click('main >> text="Your requests"');
      await has(page, 'Nothing waits to be settled');
      await page.waitForTimeout(300);
      // The money comes by itself: what stands under the place of the main action stays where it is.
      await watch(page, `${SHEET} .row:nth-child(5)`);
      await send(page, to, '48.50');
      await read(page);
      await has(page, '48.50 USDT waits in 1 request');
      await page.waitForTimeout(300);
      see(`the places of the row under the main action of /requests at ${view.width}`, (await places(page)).length, 1);
      await watch(page, `${SHEET} .action > .button, ${SHEET} .action > .action-text`);
      await page.click(`${SHEET} button[data-kind="gold"]`);
      await answer(page, 'Approve');
      await has(page, 'moved to the payee');
      await page.waitForTimeout(300);
      see(`the places of the settle on the sheet at ${view.width}`, (await places(page)).length, 1);

      // Money for two of them: the button for both comes to its place, and no row moves for it.
      await page.goto(new URL('/demo/new', page.url()).href);
      const more: string[] = [];
      for (const reference of ['Logo', 'Hosting']) {
        if (more.length > 0) await page.click('text="Make another request"');
        await fill(page, { amount: '20', reference });
        more.push(await fix(page));
      }
      await page.click('main >> text="Your requests"');
      await has(page, 'Nothing waits to be settled');
      await page.waitForTimeout(300);
      await watch(page, ROWS);
      for (const address of more) await send(page, address, '20');
      await read(page);
      await has(page, '40.00 USDT wait in 2 requests');
      await page.locator('main button:has-text("Settle 2 requests")').waitFor();
      await page.waitForTimeout(300);
      see(`the places of the first row while money comes at ${view.width}`, (await places(page)).length, 1);
      see(`the console at ${view.width}`, problems, []);
      await page.context().close();
    }
  },

  async load(open) {
    for (const view of viewsOf([PHONE, TABLET, DESKTOP, { width: 1920, height: 1080 }])) {
      const { page, problems } = await open('/demo/new', view);
      const moved = async (what: string): Promise<void> => {
        await page.goto(new URL('/demo/requests', page.url()).href);
        await page.waitForSelector('main >> text="Start over"');
        const pushed = await page.evaluate(
          () =>
            new Promise<string[]>((done) => {
              const seen: string[] = [];
              const note = (all: PerformanceEntryList): void => {
                for (const e of all as Array<PerformanceEntry & { sources: Array<{ node: Node | null }> }>) {
                  seen.push(...e.sources.map(({ node }) => node).filter((n) => document.querySelector('main')?.contains(n)).map((n) => n?.textContent?.slice(0, 40) ?? ''));
                }
              };
              new PerformanceObserver((list) => note(list.getEntries())).observe({ type: 'layout-shift', buffered: true });
              setTimeout(() => done(seen), 800);
            }),
        );
        see(`what the list pushes away, ${what}, at ${view.width}`, pushed, []);
      };
      await moved('empty');
      // Without a request, on both pages, and all of the page: under a list that is short the foot stands in the window.
      for (const path of ['/requests', '/demo/requests']) {
        await page.goto(new URL(path, page.url()).href);
        await page.locator('main').getByText('Request a payment').first().waitFor();
        const shifts = await page.evaluate(
          () =>
            new Promise<number>((done) => {
              let sum = 0;
              new PerformanceObserver((list) => (list.getEntries() as Array<PerformanceEntry & { value: number }>).forEach((e) => void (sum += e.value))).observe({ type: 'layout-shift', buffered: true });
              setTimeout(() => done(sum), 800);
            }),
        );
        see(`next to nothing shifts on ${path} without a request at ${view.width}, ${shifts.toFixed(4)}`, shifts < 0.005, true);
      }
      await page.goto(new URL('/demo/new', page.url()).href);
      if (view.width < 768) {
        const [top, low] = await page.evaluate(() => [[...document.querySelectorAll('.new-terms .field')].at(-1)?.getBoundingClientRect().top ?? 0, document.querySelector('.new-sheet .action > .button')?.getBoundingClientRect().bottom ?? Infinity]);
        see(`the last field and the button that follows it stand in one window at ${view.width}`, (low ?? Infinity) - (top ?? 0) < view.height / 2, true);
      }
      await fill(page, { amount: '48.50', reference: EXAMPLE.reference });
      await fix(page);
      await moved('with one request');
      see(`the console at ${view.width}`, problems, []);
      await page.context().close();
    }
  },

  async forced(open) {
    // The system's own colours: the words of fixed terms stay, and above all the wallet that the money goes to.
    const { page, problems } = await open('/demo/new', DESKTOP);
    await page.emulateMedia({ forcedColors: 'active' });
    await fill(page, { amount: '48.50', reference: EXAMPLE.reference });
    await fix(page);
    const read = await page.$$eval('.field[data-fixed]', (all) => all.map((f) => [(f.querySelector('.field-text') as HTMLElement).innerText.replace(/\s/g, ''), getComputedStyle(f.querySelector('.field-text') as Element).visibility]));
    see('fixed terms in forced colours', [read.length > 2, read.every(([text, visibility]) => text !== '' && visibility === 'visible'), read.some(([text]) => /^0x[0-9a-fA-F]{40}$/.test(text ?? ''))], [true, true, true]);
    see('problems', problems, []);
  },

  async motion(open) {
    const { page, problems } = await open('/demo/new', { ...PHONE, reducedMotion: true });
    await fill(page, { amount: '48.50', reference: EXAMPLE.reference });
    // A change during the check ends it: nothing is fixed, and nothing is stored.
    await field(page, 'Amount').evaluate((input: HTMLInputElement, selector) => {
      document.querySelector<HTMLElement>(selector)?.click();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, '49.50');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, FIX);
    await page.waitForTimeout(600);
    see('the changed amount', await field(page, 'Amount').inputValue(), '49.50');
    see('after a change during the check', [await page.locator('text="Terms fixed"').count(), await page.evaluate(() => Object.keys(localStorage).filter((k) => k.endsWith('book')).length)], [0, 0]);
    await fix(page);
    const long = await page.evaluate(() => document.getAnimations().map((a) => a.effect?.getComputedTiming()).filter((t) => Number(t?.duration) > 200).length);
    see('what moves for longer than a moment when the terms are fixed', long, 0);
    await page.click('text="Make another request"');
    see('the form is empty again', await field(page, 'Amount').inputValue(), '');
    see('the console', problems, []);
  },

  pictures: (open) => each(open, [PHONE, TABLET, DESKTOP], (page, name, { width }) => shot(page, resolve(out, `${name}-${width}.png`))),
};

await run(PARTS);
