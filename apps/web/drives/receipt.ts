// Drives the receipt page in Chrome. `tsx drives/receipt.ts <part> [name or width …]` runs one part.
// Over its states on /_states:
//   list      every state comes to the screen, and nothing goes wrong on the way
//   axe       no finding of axe-core at 390 and at 1440
//   narrow    no sideways scroll at 320 pixels, and none on a phone with text of twice the size
//   motion    with reduced motion nothing goes on moving
//   paper     one page upright and two across, on A4 and on Letter, also without margins
// On /demo/r, with payments that the simulation made before:
//   paid      a link that is opened directly, the paper of the page itself, and a second receipt in the same tab
//   progress  one that is still under way finishes on the screen, is settled there, and is checked again by itself
//   troubles  a Zcash source away, a route without a record, a refund
//   cheat     the three changes and a typed amount: each is refused, and the original stays
//   paste     a good link, a cut one, a pay link, words, and a refused address
//   keyboard  the same with the keyboard alone, and what a screen reader hears
//   steady    neither the main action nor the checks move between states that follow each other without a press
//   silent    a real receipt on the built /r, with the real services but one that is cut off, and on the built /demo/r one whose USDT
//             has arrived and is not settled: nothing moves when the verdict comes
//   pictures  of every state at three widths, into the folder of `--out`
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from 'playwright-core';
import { NEWEST_RECEIPT } from '../src/landing/facts.ts';
import { SERVICES } from '../src/services.ts';
import { DESKTOP, PHONE, TABLET, shot, type Open, type View } from './harness.ts';
import { axe, moving, out, run, see, sideways, statesOf, viewsOf, type Parts } from './part.ts';

const { show, each, parts } = statesOf('receipt');

// ---- The page itself ----

const MARGIN = { top: '0.4in', bottom: '0.4in', left: '0.4in', right: '0.4in' };
const PAPERS = [
  { paper: 'A4', pages: 1, format: 'A4', margin: MARGIN },
  { paper: 'A4-bare', pages: 1, format: 'A4' },
  { paper: 'A4-across', pages: 2, format: 'A4', margin: MARGIN, landscape: true },
  { paper: 'Letter', pages: 1, format: 'Letter', margin: MARGIN },
  { paper: 'Letter-across', pages: 2, format: 'Letter', margin: MARGIN, landscape: true },
] as const;
const pagesOf = (pdf: Buffer): number => pdf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g)?.length ?? 0;
async function prints(page: Page, name: string): Promise<void> {
  mkdirSync(out, { recursive: true });
  for (const { paper, pages, ...how } of PAPERS) {
    const pdf = await page.pdf(how);
    writeFileSync(resolve(out, `${name}-${paper}.pdf`), pdf);
    see(`the pages of ${name} on ${paper}`, pagesOf(pdf), pages);
  }
}

const headline = (page: Page, text: string): Promise<void> => page.locator('#verdict h2', { hasText: text }).first().waitFor();
const again = (page: Page): Promise<void> => page.getByRole('button', { name: 'Check again' }).click();

interface Payments {
  origin: string;
  links: Record<'paid' | 'waits' | 'sent' | 'refunded' | 'unknown' | 'pay', string>;
  /** In the browser that knows these payments. */
  open(address: string, view: View): Promise<{ page: Page; problems: string[] }>;
}

/** Pays in the simulation of a fresh browser, from a page that has no simulated world of its own. */
async function payments(open: Open, minutesBack = 0): Promise<Payments> {
  const { page, problems } = await open('/terms');
  const links = await page.evaluate(async (minutesBack) => {
    const load = (path: string): Promise<never> => import(/* @vite-ignore */ path) as Promise<never>;
    const { simulatedWorld } = (await load('/src/ground/simulated.ts')) as typeof import('../src/ground/simulated.ts');
    const { makeRequest, payRequest } = (await load('/src/example/example.ts')) as typeof import('../src/example/example.ts');
    const at = simulatedWorld();
    const { control } = at;
    const first = await makeRequest(at);
    const paid = await payRequest(at, first);
    const waits = await payRequest(at, await makeRequest(at), false);
    const sent = await payRequest(at, await makeRequest(at), false);
    // The last one: an address that a refund went to has a history, and the next payment would ask about it.
    control.set('route-refund');
    const refunded = await payRequest(at, await makeRequest(at), false);
    control.clear('route-refund');
    control.advance(-minutesBack * 60_000);
    // The first receipt with an address that is none of a deposit: the one that refunds would go to.
    const world = JSON.parse(localStorage.getItem('payeeonly.simulated-world.v1') ?? '') as { deposits: Array<{ address: string; quote: { quoteRequest: { refundTo: string } } }> };
    const [deposit] = world.deposits;
    const unknown = deposit ? paid.replace(deposit.address, deposit.quote.quoteRequest.refundTo) : '';
    return { paid, waits, refunded, sent, unknown, pay: first.payLink };
  }, minutesBack);
  const { origin } = new URL(page.url());
  return {
    origin,
    links,
    async open(address, view) {
      await page.setViewportSize({ width: view.width, height: view.height });
      // The same document with another hash would not be loaded again.
      await page.goto(`${origin}/terms`, { waitUntil: 'networkidle' });
      await page.goto(new URL(address, origin).href);
      return { page, problems };
    },
  };
}

/** Runs in the page, before it. Below 0.005 is a word at the right side of its row that another one replaces, and a row at the lower
 *  edge of the window. */
const noteShifts = (): void => {
  const w = window as unknown as { shifted: string[] };
  w.shifted = [];
  type Shift = PerformanceEntry & { value: number; sources: Array<{ node: Node | null }> };
  new PerformanceObserver((l) => (l.getEntries() as Shift[]).forEach((e) => e.value > 0.005 && w.shifted.push(`${e.value.toFixed(4)} ${e.sources.map((s) => (s.node as Element | null)?.className).join(', ')}`))).observe({ type: 'layout-shift', buffered: true });
};
const shifted = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { shifted: string[] }).shifted);

const PARTS: Parts = {
  ...parts,

  async motion(open) {
    const { page } = await open('/_states', { ...PHONE, reducedMotion: true });
    for (const name of ['asked', 'in-progress', 'settle-wallet', 'cheat-running']) {
      await show(page, name);
      see(`what goes on moving in ${name}`, await moving(page), 0);
    }
    await page.context().close();
  },

  async paper(open) {
    await each(open, [DESKTOP], async (page, name) => {
      if (!name.startsWith('paste') && name !== 'static') await prints(page, name);
    });
  },

  async paid(open) {
    const made = await payments(open);
    for (const view of [PHONE, DESKTOP]) {
      const { page, problems } = await made.open(made.links.paid, view);
      await headline(page, 'Paid on time from shielded funds');
      see('the checks', await page.locator('.check .check-word').allInnerTexts(), Array(6).fill('Pass'));
      const press = page.getByRole('button', { name: 'Try to cheat' });
      const { y = 0, height = 0 } = (await press.boundingBox()) ?? {};
      if (view === PHONE) see('the way to "Try to cheat" stands within a screen and a half', y > 0 && y + height <= view.height * 1.5, true);
      await press.click();
      const heading = page.getByRole('heading', { name: 'Try to cheat' });
      see('and it leads there', [((await heading.boundingBox())?.y ?? -1) >= 0, await heading.evaluate((e) => e === document.activeElement), page.url()], [true, true, made.links.paid]);
      see('sideways', await sideways(page), 0);
      await axe(page, `the receipt at ${view.width}`);
      await prints(page, `demo-r-${view.width}`);
      // Another link in the same tab is another receipt.
      await page.evaluate((hash) => void (window.location.hash = hash), new URL(made.links.waits).hash);
      await headline(page, 'Arrived, not settled');
      see('what went wrong', problems, []);
    }
  },

  async progress(open) {
    // Nine minutes for each of the last two payments: of the first of them the ZEC is on its way.
    const made = await payments(open, 17);
    const { page, problems } = await made.open(made.links.sent, PHONE);
    await headline(page, 'In progress');
    see('it says when it looks again', await page.getByText(/^The page looks again by itself in \d+ seconds?\.$/).count(), 1);
    for (let i = 0; i < 20 && (await page.locator('#verdict h2').first().innerText()).startsWith('In progress'); i++) {
      await page.evaluate(() => window.simulation?.advance(31_000));
      await page.waitForTimeout(150);
    }
    await headline(page, 'Arrived, not settled');
    await page.getByRole('button', { name: 'Settle to the payee' }).click();
    await page.getByRole('button', { name: 'Approve' }).click();
    await headline(page, 'Paid on time from shielded funds');
    see('no more to settle', await page.getByRole('button', { name: 'Settle to the payee' }).count(), 0);
    see('the request beside it', (await page.getByText('This request on BNB Chain').locator('..').innerText()).replace(/0x\S+/, '0x').split(/\n+/), ['This request on BNB Chain', 'Paid', '48.50\u00a0USDT moved to the payee. Transaction 0x']);
    await shot(page, resolve(out, 'demo-r-settled-390.png'));
    see('what went wrong', problems, []);
  },

  async troubles(open) {
    const made = await payments(open);
    const { page, problems } = await made.open(made.links.paid, DESKTOP);
    await headline(page, 'Paid on time from shielded funds');
    await page.evaluate(() => window.simulation?.set('zcash-second-down'));
    await again(page);
    await headline(page, 'Paid on time, one Zcash source');
    see('the second source', await page.locator('.check .check-word').nth(2).innerText(), 'Could not check');
    await page.evaluate(() => (window.simulation?.clear('zcash-second-down'), window.simulation?.set('zcash-down')));
    await again(page);
    await headline(page, 'Not verifiable');
    await page.evaluate(() => window.simulation?.clear('zcash-down'));
    await again(page);
    await headline(page, 'Paid on time from shielded funds');
    // The deposit address of another payment, as in a receipt that the route has forgotten.
    await made.open(made.links.unknown, DESKTOP);
    await headline(page, 'Not verifiable');
    see('the request itself is still read', await page.getByText('This is about the request. It does not confirm this payment.').count(), 1);
    await made.open(made.links.refunded, DESKTOP);
    await headline(page, 'Refunded');
    see('what went wrong', problems, []);
  },

  async cheat(open) {
    const made = await payments(open);
    for (const view of [PHONE, DESKTOP]) {
      const { page, problems } = await made.open(made.links.paid, view);
      await headline(page, 'Paid on time from shielded funds');
      const cheat = page.locator('section', { has: page.getByRole('heading', { name: 'Try to cheat' }) });
      const cells = () => cheat.locator('td').allInnerTexts();
      const [, , , , , , address] = await cells();
      for (const [press, row] of [['Ten times the amount', 0], ['Another payee', 1], ['A later expiry', 2]] as const) {
        const began = Date.now();
        await cheat.getByRole('button', { name: press }).click();
        await cheat.getByText(/^Refused by this check: The route's record names/).waitFor();
        if (Date.now() - began > 1000) console.log(`${press} took ${Date.now() - began} ms`);
        const now = await cells();
        see(`what "${press}" changes`, [0, 1, 2].filter((i) => now[i * 2 + 1] !== 'The same'), [row]);
        see('the address of the original', now[6], address);
        see('another address', now[7] !== 'The same' && now[7] !== address, true);
      }
      const field = cheat.getByRole('textbox');
      await field.fill('48.51');
      await cheat.getByText('Not checked yet').waitFor();
      await field.press('Enter');
      await cheat.getByText(/^Refused by this check/).waitFor();
      await field.fill('1,000');
      await field.press('Enter');
      await cheat.getByText(/^Type an amount/).waitFor();
      await field.fill('48.50');
      await cheat.getByText('Nothing is changed yet').waitFor();
      see('the original', await page.locator('#verdict h2').first().innerText(), 'Paid on time from shielded funds');
      see('its address in the browser', page.url(), made.links.paid);
      see('sideways', await sideways(page), 0);
      see('what went wrong', problems, []);
    }
  },

  async paste(open) {
    const made = await payments(open);
    const { page, problems } = await made.open('/demo/r', PHONE);
    const field = page.getByLabel('Paste the link here');
    const press = page.getByRole('button', { name: 'Check the receipt' });
    await page.getByRole('heading', { name: 'Check a receipt' }).waitFor();
    for (const [typed, says] of [['', 'Paste a receipt link first.'], ['the receipt for January', /^This is not a receipt link/], [made.links.paid.slice(0, -20), /not written correctly/]] as const) {
      await field.fill(typed);
      await press.click();
      await page.locator('form').getByText(says).last().waitFor();
      see('what was pasted stays', await field.inputValue(), typed);
      see('no band', await page.getByText('Everyone can see').count(), 0);
    }
    await field.fill(made.links.pay);
    await press.click();
    see('where a pay link leads', new URL((await page.getByRole('link', { name: 'Open the request' }).getAttribute('href')) ?? '', page.url()).href, made.links.pay);
    // As an e-mail breaks it.
    await field.fill(made.links.paid.replace(/(.{60})/g, '$1\n  '));
    await press.click();
    await headline(page, 'Paid on time from shielded funds');
    see('the focus', await page.evaluate(() => document.activeElement?.id), 'verdict');
    see('the page starts with the verdict', await page.evaluate(() => window.scrollY), 0);
    see('the address of the page', page.url(), made.links.paid);
    await page.goBack();
    await page.getByRole('heading', { name: 'Check a receipt' }).waitFor();
    // A cut link that was opened says so, and can be mended in the field.
    await page.goto(made.links.paid.slice(0, -20));
    await page.getByText(/not written correctly/).waitFor();
    see('the field holds it', await field.inputValue(), made.links.paid.slice(0, -20));
    // It is about the simulation, so the real page hands it over.
    await page.goto(`${made.origin}/r`);
    await field.fill(made.links.paid);
    await press.click();
    await page.waitForURL(/\/demo\/r#/);
    await headline(page, 'Paid on time from shielded funds');
    // With the address of the real page before it: that one says so, and asks nobody.
    const asked: string[] = [];
    page.on('request', (r) => void (r.url().startsWith(made.origin) || asked.push(r.url())));
    await made.open(`/r${new URL(made.links.paid).hash}`, PHONE);
    await page.getByText('This receipt was made in a simulation').first().waitFor();
    await page.waitForTimeout(1_000);
    see('the services that were asked', asked, []);
    await shot(page, resolve(out, 'simulated-390.png'));
    await page.getByRole('link', { name: 'Open it in the simulation' }).click();
    await headline(page, 'Paid on time from shielded funds');
    see('what went wrong', problems, []);
  },

  async keyboard(open) {
    const made = await payments(open);
    const { page, problems } = await made.open('/demo/r', DESKTOP);
    const tabTo = async (text: string): Promise<void> => {
      for (let i = 0; i < 60; i++) {
        await page.keyboard.press('Tab');
        const now = await page.evaluate(() => {
          const e = document.activeElement as HTMLElement;
          return { text: (e.getAttribute('aria-label') ?? e.innerText ?? '').trim() || (e as HTMLInputElement).labels?.[0]?.innerText || '', outline: getComputedStyle(e).outlineStyle };
        });
        if (!now.text.startsWith(text)) continue;
        see(`"${text}" shows that it has the focus`, now.outline !== 'none' || (await page.evaluate(() => document.activeElement?.matches('input, textarea'))), true);
        return;
      }
      see(`a stop at "${text}"`, 'none', text);
    };
    await page.getByRole('heading', { name: 'Check a receipt' }).waitFor();
    await tabTo('Paste the link here');
    await page.keyboard.insertText(made.links.waits);
    await tabTo('Check the receipt');
    await page.keyboard.press('Enter');
    await headline(page, 'Arrived, not settled');
    await page.waitForTimeout(300);
    see('what a reader hears', (await page.$$eval('[aria-live] p', (all) => all.map((p) => p.textContent))).at(-1), 'Arrived, not settled');
    await tabTo('Settle to the payee');
    await tabTo('Check again');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
    see('the focus stays on the press', await page.evaluate(() => document.activeElement?.textContent?.includes('Check again')), true);
    await tabTo('Copy the link');
    await tabTo('Print or save as PDF');
    await tabTo('Ten times the amount');
    await page.keyboard.press('Enter');
    await page.getByText(/^Refused by this check/).waitFor();
    await page.waitForTimeout(300);
    see('and of the changed one', (await page.$$eval('[aria-live] p', (all) => all.map((p) => p.textContent))).at(-1), 'The changed receipt: Not verifiable');
    see('what went wrong', problems, []);
  },

  async steady(open) {
    for (const view of [PHONE, TABLET, DESKTOP]) {
      const { page } = await open('/_states', view);
      const at = async (name: string, what: string): Promise<number[]> => {
        await show(page, name);
        return page.$$eval(what, (all) => all.map((e) => Math.round(e.getBoundingClientRect().top + window.scrollY)));
      };
      const CHECKS = '#verdict h2, .check, .band';
      const FIRST = '#verdict h2, .check';
      const waits = await at('asked', CHECKS);
      for (const name of ['answers', 'paid']) see(`the headline, the checks and the band of ${name} at ${view.width}`, await at(name, CHECKS), waits);
      see(`a check of the result that stands there at ${view.width}`, (await at('again', FIRST)).slice(0, 2), (await at('one-source', FIRST)).slice(0, 2));
      const button = await at('waits', '.action > .button');
      see(`the main action of a receipt that waits stands in the first screen at ${view.width}`, (button[0] ?? Infinity) + 44 <= view.height, true);
      for (const name of ['settle-wallet', 'settle-confirming']) see(`the main action of ${name} at ${view.width}`, await at(name, '.action > .button'), button);
      await page.context().close();
    }
  },

  async silent(open) {
    const cut: Record<string, readonly string[]> = { nobody: [], route: SERVICES.route, 'the first Zcash source': SERVICES.zecblock, 'BNB Chain': [...SERVICES.bnb, ...SERVICES.nodes], 'a second Zcash source': [...SERVICES.blockchair, ...SERVICES.chainsafe] };
    const verdicts: Record<string, string> = { route: 'Not verifiable', 'BNB Chain': 'Not verifiable', 'a second Zcash source': 'Paid on time, one Zcash source' };
    // At 1024 and at 1180 the headline is the largest for its column.
    for (const view of viewsOf([PHONE, { width: 1024, height: 768 }, { width: 1180, height: 820 }, DESKTOP])) {
      for (const [who, origins] of Object.entries(cut)) {
        const { page } = await open('/terms', view);
        await page.route((url) => origins.includes(url.origin), (route) => route.abort());
        await page.addInitScript(noteShifts);
        await page.goto(`${new URL(page.url()).origin}/r#${NEWEST_RECEIPT}`);
        await page.getByText(/^Checked /).first().waitFor({ timeout: 60_000 });
        await page.waitForTimeout(500);
        see(`the verdict without ${who} at ${view.width}`, await page.locator('#verdict h2').first().innerText(), verdicts[who] ?? 'Paid on time from shielded funds');
        see(`what shifted without ${who} at ${view.width}`, await shifted(page), []);
        await page.context().close();
      }
    }
    for (const view of viewsOf([PHONE, TABLET, { width: 1024, height: 768 }, DESKTOP])) {
      const { page } = await open('/demo/new', view);
      const press = (name: string | RegExp): Promise<void> => page.getByRole('button', { name }).first().click();
      await press('Create the request');
      await page.getByRole('link', { name: 'See what the payer sees' }).click();
      await press('Connect Noir Wallet');
      await press('Approve');
      await page.getByRole('checkbox', { name: 'I accept the terms of use' }).check();
      await press(/^Pay .*ZEC/);
      await page.getByText('Send this payment?').waitFor();
      await press('Approve');
      await page.locator('.sheet-head > div', { hasText: /^Arrived$/ }).waitFor({ timeout: 60_000 });
      const link = await page.getByRole('link', { name: 'Open it' }).evaluate((a) => (a as HTMLAnchorElement).href);
      await page.addInitScript(noteShifts);
      await page.goto(link);
      await page.getByText(/^Checked /).first().waitFor({ timeout: 60_000 });
      await page.waitForTimeout(500);
      see(`the verdict before it is settled at ${view.width}`, await page.locator('#verdict h2').first().innerText(), 'Arrived, not settled');
      see(`what shifted before it is settled at ${view.width}`, await shifted(page), []);
      await page.context().close();
    }
  },

  pictures: (open) => each(open, [PHONE, TABLET, DESKTOP], (page, name, { width }) => shot(page, resolve(out, `${name}-${width}.png`))),
};

await run(PARTS, ['silent']);
