// Drives /shops and /demo/shop in Chrome. `tsx drives/shop.ts <part> [name or width …]` runs one part:
//   walk      from the page for shops over the order and the payment in the other tab back to the shop, which has turned to paid
//             without a reload, with a mouse at 1440 and a finger at 390; then the same order after a reload, and the next one
//   keys      the same with the keyboard alone: every press is reached, and where the focus is after it
//   wrong     a part, nodes that do not answer, and "Start over"
//   still     the page for shops: without a script, its two files, narrow, with large text, and axe-core
//   noscript  /demo/shop without a script
//   axe       no finding of axe-core in any state of the shop, at 390 and at 1440
//   narrow    no sideways scroll at 320 pixels, and none on a phone with text of twice the size
//   pictures  of every state at 390 and 1440, into the folder of `--out`
// The first three take a build with `--dist <folder>` as well. `still` and `noscript` look at a build in any case, and the others
// need the states of the dev server.
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import type {} from '@payeeonly/checkout/button';
import type { Page } from 'playwright-core';
import { checkoutContents, checkoutFiles } from '../scripts/checkout-files.ts';
import { DESKTOP, PHONE, shot, type Open, type View } from './harness.ts';
import { NARROW, axe, flag, out, run, see, sideways, statesOf, unfold, viewsOf, type Parts } from './part.ts';

const { each, parts } = statesOf('shop');
const pictures = flag('--pictures');

const button = (page: Page) => page.locator('payee-only');
const stateOf = (page: Page): Promise<string> => page.evaluate(() => document.querySelector('payee-only')?.state ?? 'none');
const until = (page: Page, state: string): Promise<unknown> =>
  page.waitForFunction((s) => document.querySelector('payee-only')?.state === s, state, { polling: 50 }).catch(async () => {
    throw new Error(`the button does not come to ${state}, but shows ${await stateOf(page)}`);
  });
/** What the button says: its own texts stand in its shadow. */
const words = (page: Page): Promise<string> => page.evaluate(() => [...(document.querySelector('payee-only')?.shadowRoot?.children ?? [])].map((e) => (e instanceof HTMLElement && e.localName !== 'style' ? e.innerText : '')).join(' '));
/** What stands behind the counter, by the marks of its four steps. */
const steps = (page: Page): Promise<string[]> => page.$$eval('.steps > li', (all) => all.map((li) => li.getAttribute('data-mark') ?? ''));
const untilShipped = (page: Page): Promise<unknown> => page.waitForSelector('.shop >> text=Here a real shop ships your print');
/** Counts the moments in which the shop thanks for a payment that the button above it does not call paid. */
const watchThanks = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const w = window as unknown as { early: number };
    w.early = 0;
    setInterval(() => {
      const state = document.querySelector('payee-only')?.state;
      if (state && state !== 'paid' && state !== 'overpaid' && document.querySelector('.shop')?.textContent?.includes('Thank you')) w.early++;
    }, 20);
  });
/** The part of the press that lies outside of the window, in pixels. */
const outside = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const at = document.querySelector('payee-only')!.shadowRoot!.querySelector('a')!.getBoundingClientRect();
    return Math.max(0, -at.top, at.bottom - innerHeight);
  });
/** No address that money could be sent to stands on a page of the shop. */
const addresses = (page: Page): Promise<number> => page.evaluate(() => [document.body.innerText, document.querySelector('payee-only')?.shadowRoot?.textContent].join(' ').match(/0x[0-9a-f]{6,}/gi)?.length ?? 0);

/** Goes to a press with the Tab key alone, also into the button. */
async function reach(page: Page, name: RegExp): Promise<void> {
  const seen: string[] = [];
  for (let i = 0; i < 60; i++) {
    const at = await page.evaluate(() => {
      const e = document.activeElement?.shadowRoot?.activeElement ?? document.activeElement;
      return e === document.body ? '' : ((e as HTMLElement | null)?.innerText ?? '').trim();
    });
    if (name.test(at)) return;
    seen.push(at.slice(0, 20));
    await page.keyboard.press('Tab');
  }
  throw new Error(`the keyboard does not come to ${name}, but to ${seen.join(' | ')}`);
}
interface Way {
  press(page: Page, name: RegExp): Promise<void>;
}
const pointer: Way = { press: (page, name) => page.getByRole('button', { name }).or(page.getByRole('link', { name })).filter({ visible: true }).first().click() };
const keys: Way = {
  async press(page, name) {
    await reach(page, name);
    await page.keyboard.press('Enter');
  },
};

/** The other tab: the payer connects the simulated wallet, accepts the terms, pays and approves. */
async function pay(tab: Page, way: Way): Promise<void> {
  const asks = (text: string): Promise<unknown> => tab.waitForSelector(`section[aria-label="Simulated wallet"] h2:text-is("${text}")`);
  await way.press(tab, /^Connect Noir Wallet$/);
  await asks('Connect to this site?');
  await way.press(tab, /^Approve$/);
  await tab.getByRole('checkbox', { name: /accept the terms/ }).check();
  await tab.waitForSelector('main .button:not([aria-disabled]):has-text("Pay from shielded ZEC")');
  await way.press(tab, /^Pay from shielded ZEC$/);
  await asks('Send this payment?');
  await way.press(tab, /^Approve$/);
}

async function walk(open: Open, view: View, way: Way): Promise<void> {
  const name = `${way === keys ? 'keys' : 'walk'}-${view.width}`;
  const look = async (page: Page, what: string): Promise<void> => void (pictures && (await shot(page, resolve(out, `${name}-${what}.png`), false)));
  const { page, problems } = await open('/shops', view);
  // Every load of the shop's page counts itself.
  await page.context().addInitScript(() => {
    if (location.pathname === '/demo/shop') sessionStorage.setItem('loads', String(Number(sessionStorage.getItem('loads') ?? 0) + 1));
  });
  await way.press(page, /^Try the example shop$/);
  await page.waitForURL(/\/demo\/shop$/);
  await page.waitForSelector('.shop-press:not([aria-disabled])');
  see(`${name}: before the order`, [await steps(page), await button(page).count()], [['waiting', 'waiting', 'waiting', 'waiting'], 0]);
  await way.press(page, /^Order the print$/);
  await until(page, 'ready');
  see(`${name}: ordered`, [await steps(page), await page.locator('.shop h2').innerText()], [['done', 'waiting', 'waiting', 'waiting'], 'Order 1007']);
  see(`${name}: the button says`, /48\.50 USDT[^]*Pay before \d+ \w{3} \d{4}, \d\d:\d\d UTC/.test(await words(page)), true);
  see(`${name}: addresses in the shop`, await addresses(page), 0);
  see(`${name}: pixels of the press outside of the window`, await outside(page), 0);
  await watchThanks(page);
  await look(page, '1-ready');

  const loads = (): Promise<string | null> => page.evaluate(() => sessionStorage.getItem('loads'));
  const before = await loads();
  const [tab] = await Promise.all([page.context().waitForEvent('page'), way.press(page, /Pay from shielded ZEC$/)]);
  tab.on('pageerror', (e) => problems.push(`the other tab: ${e.message}`));
  tab.on('console', (m) => void (['error', 'warning'].includes(m.type()) && problems.push(`the other tab: ${m.text()}`)));
  await tab.waitForURL(/\/demo\/pay#v1\./);
  await until(page, 'opened');
  await look(page, '2-opened');
  await tab.waitForSelector('main >> text=Order 1007');
  see(`${name}: the payment page`, [await tab.evaluate(() => window.opener), /48\.50/.test(await tab.locator('.sheet').first().innerText())], [null, true]);
  await pay(tab, way);
  // Nobody touches the shop: it is another tab, and hears that the money has arrived.
  await untilShipped(page);
  await until(page, 'paid');
  see(`${name}: paid`, await steps(page), ['done', 'done', 'done', 'done']);
  see(`${name}: loads of the shop since the order`, await loads(), before);
  see(`${name}: ways to pay`, await button(page).locator('a:visible').count(), 0);
  see(`${name}: moments in which the shop thanked too early`, await page.evaluate(() => (window as unknown as { early: number }).early), 0);
  // Who stays on the payment page is led back to the shop, and never told to settle for it.
  await tab.waitForSelector('a:text-is("Back to the shop")');
  see(
    `${name}: the ways from the payment page`,
    [await tab.getByRole('link', { name: 'Back to the shop' }).getAttribute('href'), await tab.getByRole('link', { name: 'The payee asks' }).getAttribute('href'), await tab.getByText('Settle it as the payee').count()],
    ['/demo/shop', '/demo/shop', 0],
  );
  await tab.close();
  await page.bringToFront();
  await look(page, '3-paid');

  await page.reload();
  await untilShipped(page);
  see(`${name}: an order that was paid before the page was loaded has no button`, await button(page).count(), 0);
  await way.press(page, /^Order another one$/);
  await until(page, 'ready');
  see(`${name}: the next order`, [await page.locator('.shop h2').innerText(), await steps(page)], ['Order 1008', ['done', 'waiting', 'waiting', 'waiting']]);
  see(`what went wrong on ${name}`, problems, []);
  await page.context().close();
}

const PARTS: Parts = {
  async walk(open) {
    for (const view of viewsOf([DESKTOP, PHONE])) await walk(open, view, pointer);
  },

  async keys(open) {
    const { page, problems } = await open('/demo/shop', DESKTOP);
    await page.waitForSelector('.shop-press:not([aria-disabled])');
    await keys.press(page, /^Order the print$/);
    await until(page, 'ready');
    see('after the order the focus is at its title', await page.evaluate(() => document.activeElement?.textContent), 'Order 1007');
    see('what went wrong', problems, []);
    await page.context().close();
    await walk(open, DESKTOP, keys);
  },

  async wrong(open) {
    const { page, problems } = await open('/demo/shop', DESKTOP);
    await page.waitForSelector('.shop-press:not([aria-disabled])');
    await unfold(page);
    const part = page.getByRole('button', { name: 'Pay a part' });
    see('no part before an order', [await part.getAttribute('aria-disabled'), await page.getByText('Order the print first.').count()], ['true', 1]);
    await pointer.press(page, /^Order the print$/);
    await until(page, 'ready');
    const turn = async (title: RegExp): Promise<void> => {
      await unfold(page);
      await Promise.all([page.waitForEvent('load'), page.getByRole('checkbox', { name: title }).click()]);
    };
    await turn(/^The shop cannot read BNB Chain/);
    await until(page, 'unread');
    see('not read', [(await steps(page))[1], await button(page).locator('a:visible').count()], ['unknown', 0]);
    see('the switch is named', await page.getByText('Switched on: the shop cannot read BNB Chain.').count(), 1);
    await turn(/^The shop cannot read BNB Chain/);
    await until(page, 'ready');

    // A part goes to the order of the shop, also when the payee has made another request since.
    await unfold(page);
    await Promise.all([page.waitForEvent('load'), part.click()]);
    await until(page, 'part');
    see('a part', await steps(page), ['done', 'partway', 'waiting', 'waiting']);
    see('the shop asks the buyer to write, and offers no second payment', [await page.getByText('Your part payment has come. Write to us.').count(), await page.locator('.shop-press').count()], [1, 0]);

    await pointer.press(page, /^Start over$/);
    await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Start over' }).click()]);
    await page.waitForSelector('text="Order the print"');
    see('after "Start over"', [new URL(page.url()).pathname, await page.evaluate(() => localStorage.getItem('payeeonly.sim.v1.shop'))], ['/demo/shop', null]);
    see('what went wrong', problems, []);
    await page.context().close();
  },

  async still(open) {
    const { page, problems } = await open('/shops', { ...DESKTOP, script: false });
    const files = checkoutFiles();
    const words = await page.locator('main').innerText();
    see('without a script: both checksums', Object.values(files).map((f) => words.includes(f.sha256)), [true, true]);
    for (const [address, content] of checkoutContents()) {
      const r = await page.request.get(new URL(address, page.url()).href);
      const sum = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
      see(address, [r.status(), /^text\/javascript/.test(r.headers()['content-type'] ?? ''), sum(await r.body())], [200, true, sum(content)]);
    }
    // Chrome names the scripts that it was told not to load.
    see('what went wrong without a script', problems.filter((p) => !p.endsWith('.js csp')), []);
    await page.context().close();

    const phone = await open('/shops', PHONE);
    const [download] = await Promise.all([phone.page.waitForEvent('download'), phone.page.getByRole('link', { name: 'Download payee-only-button.js' }).click()]);
    see('the name of a download', download.suggestedFilename(), 'payee-only-button.js');
    see('the page stays', new URL(phone.page.url()).pathname, '/shops');
    await axe(phone.page, '/shops at 390');
    const cdp = await phone.page.context().newCDPSession(phone.page);
    await cdp.send('Page.enable');
    await cdp.send('Page.setFontSizes', { fontSizes: { standard: 32, fixed: 26 } });
    see('/shops scrolls sideways with large text', await sideways(phone.page), 0);
    see('what went wrong', phone.problems, []);
    await phone.page.context().close();

    const narrow = await open('/shops', NARROW);
    see('/shops scrolls sideways at 320', await sideways(narrow.page), 0);
    await narrow.page.context().close();
    const wide = await open('/shops', DESKTOP);
    await axe(wide.page, '/shops at 1440');
    await wide.page.context().close();
  },

  async noscript(open) {
    const { page } = await open('/demo/shop', { ...PHONE, script: false });
    see('without a script the page says so', await page.locator('noscript > p').isVisible(), true);
    see('and nothing in it can be paid', await page.locator('payee-only').count(), 0);
    if (pictures) await shot(page, resolve(out, 'noscript-390.png'));
    await page.context().close();
  },

  ...parts,

  pictures: (open) => each(open, [PHONE, DESKTOP], (page, name, { width }) => shot(page, resolve(out, `shop-${name}-${width}.png`))),
};

// The dev server sends no text without a script.
await run(PARTS, ['still', 'noscript']);
