// Drives the page of the payer in Chrome. `tsx drives/pay.ts <part> [name or width …]` runs one part.
// Over every state on /_states:
//   list      every state comes to its sheet, and nothing goes wrong on the way; the code of an address comes with the room for it
//   axe       no finding of axe-core at 390 and at 1440, with everything unfolded
//   narrow    no sideways scroll at 320 pixels, and none on a phone with text of twice the size
//   still     the main action stands at one place in all states that follow each other without a press on this page
//   pictures  of every state at three widths, into the folder of `--out`, and with `--unfolded` of what is folded, too
// Over /demo/pay, a person who pays:
//   good      from the link to the settled payment, with every place of the main action on the way, and what shifts after the press
//   keyboard  the same without a pointer and with reduced motion, and what a reader hears
//   shield    ZEC that is still transparent: declined, shielded, paid, and the receipt signed and checked
//   declined, price, lost, unsynced, expires, bridge, refund    the ways that end or turn elsewhere
//   other     from another wallet: there and back, asked after a reload, sent, arrived, and the receipt found and opened
//   reload    in every state after the press
//   tabs      two of them, the back button, and another link in the same tab
// Over a build:
//   cut       /pay without a link and with half of one: nothing on the page moves when the script finds that out
import { resolve } from 'node:path';
import type { Page } from 'playwright-core';
import { DESKTOP, PHONE, TABLET, shot, type Open, type View } from './harness.ts';
import { atRest, flag, moving, namesAsked, out, run, see, statesOf, unfold, viewsOf, type Parts } from './part.ts';

const unfolded = flag('--unfolded');
const { show, each, parts } = statesOf('pay');

const actionAt = (page: Page): Promise<number> => page.$eval('.action', (e) => Math.round(e.getBoundingClientRect().top + window.scrollY));

/** What comes one after the other while nobody presses anything on this page. */
const RUNS: readonly string[][] = [
  ['static', 'absent-phone', 'absent-other-browser'],
  ['checking', 'looking', 'found', 'connecting', 'wrong-network'],
  ['quote-asking', 'ready', 'ready-eight-digits', 'history-found', 'history-unreadable'],
  // The rows in which nobody has pressed anything for another wallet: a part of the money can come at any time. When the
  // page stops looking, a sentence more moves the place, but until then there was no button in it.
  ['other-said', 'other-part'],
  ['ready', 'preparing', 'wallet', 'wallet-overdue', 'sent', 'seen', 'converting', 'delivered', 'settled'],
];

// ---- A person on /demo/pay ----

const MINUTE = 60_000;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const mainButton = (page: Page) => page.locator('.action > .button');

/** The words in the place of the main action, once they stand there. */
const stands = async (page: Page, words: string): Promise<void> => {
  await page
    .waitForFunction((w) => [...document.querySelectorAll('.action .action-text, .action > .button, .action > .button .labels > :not([aria-hidden])')].some((e) => (e.textContent ?? '').replaceAll('\u00a0', ' ').startsWith(w)), words)
    .catch(async () => {
      throw new Error(`"${words}" does not come. There stands: ${(await page.locator('.sheet').innerText()).replace(/\s+/g, ' ').slice(0, 900)}`);
    });
};
const word = async (page: Page, is: string): Promise<void> => {
  await page.waitForFunction((w) => document.querySelector('.sheet-head > div')?.textContent === w, is).catch(async () => {
    throw new Error(`the word "${is}" does not come. There stands: ${(await page.locator('.sheet').innerText()).replace(/\s+/g, ' ').slice(0, 900)}`);
  });
};
const says = async (page: Page, text: string): Promise<void> => {
  await page.waitForFunction((t) => (document.querySelector('main') as HTMLElement).innerText.replaceAll('\u00a0', ' ').replace(/\s+/g, ' ').includes(t), text).catch(async () => {
    throw new Error(`"${text}" does not come. There stands: ${(await page.locator('.sheet').innerText()).replace(/\s+/g, ' ').slice(0, 900)}`);
  });
};
const set = (page: Page, fault: string): Promise<void> => page.evaluate((f) => window.simulation?.set(f as never), fault);
const clear = (page: Page): Promise<void> => page.evaluate(() => window.simulation?.clear());
const advance = (page: Page, ms: number): Promise<void> => page.evaluate((t) => window.simulation?.advance(t), ms);
const ready = (page: Page): Promise<unknown> => page.waitForFunction(() => /^(Pay |Ask the wallet)/.test(document.querySelector<HTMLElement>('.action > .button[data-kind="gold"]:not([aria-disabled])')?.innerText ?? ''));

/** Opens a request of its own, and goes as far as the wallet is found. */
async function arrive(open: Open, view: View = DESKTOP): Promise<{ page: Page; problems: string[] }> {
  // The page without a link makes one and loads itself anew, so the link comes from the page of the payee.
  const opened = await open('/demo/new', view);
  await button(opened.page, 'Create the request').click();
  const link = await opened.page.getByRole('link', { name: 'See what the payer sees' }).evaluate((a) => (a as HTMLAnchorElement).href);
  await opened.page.goto(link);
  await stands(opened.page, 'Connect Noir Wallet');
  return opened;
}
async function connect(page: Page): Promise<void> {
  await mainButton(page).click();
  await button(page, 'Approve').click();
  await page.getByRole('checkbox', { name: 'I accept the terms of use' }).check();
}
async function readyToPay(open: Open, view?: View): Promise<{ page: Page; problems: string[] }> {
  const opened = await arrive(open, view);
  await connect(opened.page);
  await ready(opened.page);
  return opened;
}
async function pay(page: Page, answer: 'Approve' | 'Decline' = 'Approve'): Promise<void> {
  await mainButton(page).click();
  await word(page, 'At the wallet');
  await button(page, answer).click();
}
/** Opens the way out of an unclear payment, confirms the points, and gives it up. */
async function giveUp(page: Page, myself: boolean): Promise<void> {
  await page.locator('summary', { hasText: 'The wallet did not send it' }).click();
  for (const name of [/finished syncing/, /Activity shows no entry/, /balance is as high/]) await page.getByRole('checkbox', { name }).check();
  if (myself) {
    await says(page, 'Do not pay again yet');
    await stands(page, 'First find out what the wallet did');
    await page.getByRole('checkbox', { name: /I declined this payment/ }).check();
  }
  await stands(page, 'Give this payment up');
  if (myself) {
    // A key that stays down, also while the button of this press becomes the one that pays.
    await mainButton(page).focus();
    for (let i = 0; i < 40; i++) {
      await page.keyboard.down('Enter');
      await page.waitForTimeout(33);
    }
    await page.keyboard.up('Enter');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    see('the wallet is not asked by the key that gave the payment up', await button(page, 'Approve').count(), 0);
  } else await mainButton(page).click();
  await says(page, 'You gave up the first payment');
  see('the focus is at the note', await page.evaluate(() => (document.activeElement as HTMLElement).innerText.split('\n')[0]), 'Given up');
  await ready(page);
}
/** The payee settles, on another page of the same simulated world. */
const settle = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    const load = (path: string): Promise<Record<string, (...a: unknown[]) => unknown>> => import(/* @vite-ignore */ path);
    const { simulatedWorld } = await load('/src/ground/simulated.ts');
    const { settleRequests } = await load('/src/example/example.ts');
    const { readPayLink } = await load('/@id/@payeeonly/session');
    const world = simulatedWorld?.() as { deployment: unknown };
    await settleRequests?.(world, [readPayLink?.(window.location.hash, world.deployment, `${window.location.origin}/demo`)]);
  });

/** Every place of the main action and every word at the head, in every frame from now on: simulated time runs fast, and a state may stand for a moment only. */
async function watch(page: Page): Promise<() => Promise<{ places: number[]; words: string[] }>> {
  await page.evaluate(() => {
    const seen = { places: [] as number[], words: [] as string[] };
    const keep = <T,>(list: T[], value: T): void => void (list.at(-1) !== value && list.push(value));
    const look = (): void => {
      const e = document.querySelector('.action');
      if (e) keep(seen.places, Math.round(e.getBoundingClientRect().top + window.scrollY));
      keep(seen.words, document.querySelector('.sheet-head > div')?.textContent ?? '');
      requestAnimationFrame(look);
    };
    look();
    Object.assign(window, { seenHere: seen });
  });
  return () => page.evaluate(() => (window as unknown as { seenHere: { places: number[]; words: string[] } }).seenHere);
}
const AFTER = ['Sent', 'Seen on Zcash', 'Converting', 'Arrived'];
/** The wallet has sent, and the page follows: whichever word stands there by now. */
const followed = (page: Page): Promise<void> => stands(page, 'Copy the receipt link');

const PARTS: Parts = {
  ...parts,

  async list(open) {
    await parts['list']?.(open);
    if (namesAsked().length > 0) return;
    // A tablet that is turned, or a window that is made wide: the code of the address comes then.
    const { page } = await open('/_states', PHONE);
    await show(page, 'other-open-real');
    see('a code on a phone', await page.locator('.pay-code svg').count(), 0);
    await page.setViewportSize({ width: DESKTOP.width, height: DESKTOP.height });
    await page.locator('.pay-code svg').waitFor();
    await page.context().close();
  },

  async still(open) {
    for (const view of [PHONE, TABLET, DESKTOP]) {
      const { page } = await open('/_states', view);
      for (const run of RUNS) {
        const places: Record<string, number> = {};
        for (const name of run) {
          await show(page, name);
          places[name] = await actionAt(page);
        }
        const first = places[run[0] ?? ''];
        see(`the main action at ${view.width}`, places, Object.fromEntries(run.map((name) => [name, first])));
      }
      await page.context().close();
    }
  },

  pictures: (open) =>
    each(open, [PHONE, TABLET, DESKTOP], async (page, name, { width }) => {
      if (unfolded) await unfold(page);
      await shot(page, resolve(out, `${name}${unfolded ? '-unfolded' : ''}-${width}.png`));
    }),

  // ---- A person who pays ----

  async good(open) {
    for (const view of viewsOf([PHONE, DESKTOP])) {
      const { page, problems } = await arrive(open, view);
      see('the head before the press', await page.locator('.sheet-head > div').count(), 0);
      await mainButton(page).click();
      await stands(page, 'Answer in the wallet window');
      await button(page, 'Approve').click();
      await stands(page, 'Pay from shielded ZEC');
      see('why the button is off', await page.locator('.action .reason').innerText(), 'Accept the terms of use first');
      const terms = page.getByRole('checkbox', { name: 'I accept the terms of use' });
      await button(page, 'Accept the terms of use first').click();
      see('the reason leads to the tick', await terms.evaluate((e) => [e === document.activeElement, e.getBoundingClientRect().top > 100, e.getBoundingClientRect().bottom < window.innerHeight]), [true, true, true]);
      await page.keyboard.press('Space');
      await ready(page);
      await says(page, 'No history seen on Zcash');
      const amount = await page.locator('.body-view:not([data-room]):not([data-leaving]) .amount').first().innerText();
      const seen = await watch(page);
      await mainButton(page).click();
      await word(page, 'At the wallet');
      await says(page, 'Keep this page open until the wallet has answered.');
      await atRest(page);
      await page.waitForTimeout(700);
      const shown = await page.evaluate(() => {
        const here = document.activeElement as HTMLElement;
        return { focus: here.className, top: here.closest('.sheet')?.getBoundingClientRect().top ?? -1, band: document.querySelector('.frame-band')?.getBoundingClientRect().bottom ?? 0, bottom: here.getBoundingClientRect().bottom, atEnd: window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1, scrolled: window.scrollY, addresses: [...document.querySelectorAll('.body-view:not([data-room]) .groups, section[aria-label="Simulated wallet"] .groups')].map((e) => e.textContent), low: document.querySelector('.body-view:not([data-room]) .groups')?.getBoundingClientRect().bottom ?? 0, high: document.querySelector('section[aria-label="Simulated wallet"] h2')?.getBoundingClientRect().top ?? 0 };
      });
      see('the focus is at what has to be compared', shown.focus, 'body-view');
      // With its head, which says how the payment stands: nothing that stays at the top of the window covers it.
      if (shown.top < shown.band || (shown.top > 130 && !shown.atEnd)) see(`the sheet is at the top of the window at ${view.width}`, shown, 'from the band to 130');
      see('page and wallet show the same address', new Set(shown.addresses).size, 1);
      if (namesAsked().includes('shot')) await shot(page, resolve(out, `at-wallet-${view.width}.png`), false);
      if (view === PHONE && shown.low > shown.high) see('the wallet covers the address', shown.low, shown.high);
      await says(page, amount);
      await button(page, 'Approve').click();
      await followed(page);
      await atRest(page);
      // From here on nobody presses anything: what stands there stays, when the route answers and when the USDT arrives.
      await page.evaluate(() => {
        const w = window as unknown as { shifted: number };
        w.shifted = 0;
        new PerformanceObserver((l) => (l.getEntries() as Array<PerformanceEntry & { value: number }>).forEach((e) => void (w.shifted += e.value))).observe({ type: 'layout-shift' });
      });
      // Steps, transaction and picture, and the button.
      const tops = (): Promise<number[]> => page.evaluate(() => [...[...document.querySelectorAll('.body-view:not([data-room], [data-leaving]) .pay-followed > *')].slice(0, 3), document.querySelector('.action > .button')].map((e) => Math.round(e?.getBoundingClientRect().top ?? -1)));
      const held = await tops();
      await says(page, 'You can close this page. The payment goes on, and this browser remembers it.');
      await word(page, 'Arrived');
      await says(page, 'The payee settles it from the list of requests, and anyone can settle it from the receipt.');
      await atRest(page);
      see(`what stood there when the USDT arrived at ${view.width}`, await tops(), held);
      const moved = await page.evaluate(() => (window as unknown as { shifted: number }).shifted);
      console.log(`what shifted from the press to the arrival at ${view.width}: ${moved.toFixed(4)}`);
      see(`next to nothing shifts until the USDT arrives at ${view.width}`, moved < 0.005, true);
      await settle(page);
      await advance(page, MINUTE);
      await word(page, 'Settled');
      await says(page, '48.50 USDT reached the payee');
      await atRest(page);
      const { places, words } = await seen();
      see(`the places of the main action at ${view.width}`, places.length, 1);
      const order = ['', 'At the wallet', ...AFTER, 'Settled'];
      see(`the words at ${view.width} come in their order`, words, order.filter((w) => words.includes(w)));
      if (words.length < 6) see(`the words at ${view.width}`, words, order);
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.locator('.action > .button').click();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      see('the receipt link', [copied.includes('/demo/r#v1.'), copied === (await page.getByRole('link', { name: 'Open it' }).getAttribute('href'))], [true, true]);
      see(`the console at ${view.width}`, problems, []);
      await page.context().close();
    }
  },

  async keyboard(open) {
    const { page, problems } = await arrive(open, { ...PHONE, reducedMotion: true });
    const said = await page.evaluateHandle(() => {
      const list: string[] = [];
      new MutationObserver((all) => {
        for (const m of all) for (const n of m.addedNodes) list.push(n.textContent ?? '');
      }).observe(document.querySelector('[aria-live="polite"]') as Node, { childList: true });
      return list;
    });
    /** The next stop with this name, by Tab alone. */
    const to = async (name: string): Promise<void> => {
      for (let i = 0; i < 60; i++) {
        await page.keyboard.press('Tab');
        const here = await page.evaluate(() => {
          const e = document.activeElement as HTMLElement;
          return e.innerText || (e.closest('label') as HTMLElement | null)?.innerText || '';
        });
        if (here.trim().startsWith(name)) return;
      }
      throw new Error(`no stop is called ${name}`);
    };
    const focus = (): Promise<string> => page.evaluate(() => (document.activeElement === document.body ? 'nothing' : (document.activeElement as HTMLElement).innerText.replaceAll('\u00a0', ' ').replace(/\s+/g, ' ').trim()));
    await to('Connect Noir Wallet');
    await page.keyboard.press('Enter');
    await page.waitForSelector('text=Connect to this site?');
    await page.waitForTimeout(300);
    await to('Approve');
    await page.keyboard.press('Enter');
    await stands(page, 'Pay from shielded ZEC');
    see('the focus after the wallet was connected', await focus(), 'Pay from shielded ZEC');
    await page.evaluate(() => (document.querySelector('main') as HTMLElement).focus());
    await to('I accept the terms');
    await page.keyboard.press('Space');
    await ready(page);
    await to('Use another address of mine');
    await to('More about the amount');
    await to('Pay from shielded ZEC');
    await page.waitForTimeout(300);
    await page.keyboard.press('Enter');
    await page.waitForSelector('text=Send this payment?');
    await page.waitForTimeout(300);
    await to('Approve');
    await page.keyboard.press('Enter');
    await followed(page);
    await page.waitForTimeout(100);
    if ((await focus()) === 'nothing') see('the focus after the wallet has sent', 'nothing', 'a place on the sheet');
    await word(page, 'Arrived');
    await page.waitForTimeout(300);
    see('what goes on moving with reduced motion', await moving(page), 0);
    const all = await said.evaluate((list) => list);
    // In simulated time a word may be overtaken before it is read out. None is said twice, and none after a later one.
    const ours = ['Ready to pay', 'At the wallet', ...AFTER];
    const words = all.filter((t) => ours.includes(t));
    see('what a reader hears of the payment, once each', words, ours.filter((w) => words.includes(w)));
    for (const must of ['Ready to pay', 'At the wallet', 'Arrived']) if (!words.includes(must)) see('a reader hears', words, must);
    console.log(`heard: ${all.join(' / ')}`);
    see('the console', problems, []);
    await page.context().close();
  },

  async declined(open) {
    const { page, problems } = await arrive(open);
    await mainButton(page).click();
    await button(page, 'Decline').click();
    await says(page, 'The wallet did not connect');
    await page.waitForTimeout(300);
    see('what a reader hears of a declined connection', await page.$$eval('[aria-live] p', (all) => all.at(-1)?.textContent), 'Not connected');
    await connect(page);
    await ready(page);
    await pay(page, 'Decline');
    await says(page, 'Nothing was sent. You can press Pay again.');
    await ready(page);
    await pay(page);
    await followed(page);
    see('the notice is gone', await page.locator('.notice').count(), 0);
    see('the console', problems, []);
    await page.context().close();
  },

  async shield(open) {
    for (const view of viewsOf([PHONE, DESKTOP])) {
      const { page, problems } = await arrive(open, view);
      await set(page, 'wallet-transparent-only');
      await connect(page);
      // An address with transparent funds has a history, whatever an index says.
      await page.getByRole('checkbox', { name: 'I accept that this payment is linked to its history' }).check();
      await stands(page, 'Shield your ZEC first');
      await says(page, 'Everyone can see that this address did so, and how much it was.');
      await page.waitForSelector('.action > .button:not([aria-disabled])');
      await mainButton(page).click();
      await page.getByRole('heading', { name: 'Shield your ZEC?' }).waitFor();
      await stands(page, 'Answer in the wallet window');
      await button(page, 'Decline').click();
      await says(page, 'You did not shield');
      await stands(page, 'Shield your ZEC first');
      await mainButton(page).click();
      await button(page, 'Approve').click();
      await stands(page, 'Pay from shielded ZEC');
      await says(page, 'This page looks again by itself.');
      await ready(page);
      await pay(page);
      await followed(page);
      await word(page, 'Arrived');
      await page.locator('summary', { hasText: 'Show that you paid' }).click();
      await page.getByLabel('Your note').fill('Order 4711');
      await button(page, 'Sign the receipt').click();
      await page.getByRole('heading', { name: 'Sign this text?' }).waitFor();
      see('the wallet shows the note', (await page.locator('section[aria-label="Simulated wallet"] dl dd').first().innerText()).endsWith('Note: Order 4711'), true);
      await atRest(page);
      await shot(page, resolve(out, `sign-${view.width}.png`), false);
      await button(page, 'Approve').click();
      await says(page, 'Signed with your refund address');
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await button(page, 'Copy the signed receipt link').click();
      const signed = await page.evaluate(() => navigator.clipboard.readText());
      await page.goto(signed);
      await page.getByText('Signed by the payer').waitFor();
      await says(page, 'Order 4711');
      see('the page keeps the signature in its link', page.url(), signed);
      see(`the console at ${view.width}`, problems, []);
      await page.context().close();
    }
  },

  async price(open) {
    const { page, problems } = await readyToPay(open);
    const youSend = (): Promise<string> => page.locator('.body-view:not([data-room]):not([data-leaving]) .amount').first().innerText();
    const before = await youSend();
    await page.evaluate(() => window.simulation?.movePrice(4));
    await mainButton(page).click();
    await says(page, 'It costs 4.0% more than you saw.');
    const now = (await mainButton(page).innerText()).replace('Pay', '').trim();
    await button(page, 'Not now').click();
    await stands(page, 'Pay from shielded ZEC');
    await ready(page);
    await atRest(page);
    const after = await youSend();
    if (after === before || !after.replace(/\s/g, ' ').startsWith(now.replace(/\s/g, ' '))) see('the amount after "Not now"', after, now);
    // The amount that stands there now was seen: no second question, and it is the one at the wallet.
    await pay(page, 'Decline');
    await says(page, 'You can press Pay again.');
    // The balance that the wallet does not name, in the same way.
    await ready(page);
    await set(page, 'maximum-unreadable');
    await mainButton(page).click();
    await stands(page, 'Ask the wallet anyway');
    await mainButton(page).click();
    await word(page, 'At the wallet');

    const other = await readyToPay(open);
    await other.page.evaluate(() => window.simulation?.movePrice(4));
    await mainButton(other.page).click();
    await stands(other.page, `Pay ${now.replace(/\s/g, ' ')}`);
    // A second press that was meant for the button before does not accept the new price, by hand or by key.
    await mainButton(other.page).click({ force: true });
    await other.page.keyboard.press('Enter');
    await other.page.waitForTimeout(300);
    see('a press too early leaves the question', await other.page.getByText('It costs 4.0% more than you saw.').count(), 1);
    await mainButton(other.page).click();
    await word(other.page, 'At the wallet');
    await says(other.page, now.replace(/\s/g, ' '));
    see('the console', [...problems, ...other.problems], []);
  },

  async lost(open) {
    const { page, problems } = await readyToPay(open);
    await set(page, 'wallet-answer-lost');
    await pay(page);
    await word(page, 'Not known yet');
    await stands(page, 'First find out what the wallet did');
    await page.setViewportSize({ width: PHONE.width, height: PHONE.height });
    await page.evaluate(() => window.scrollTo(0, 0));
    const { y = Infinity, height = 0 } = (await page.getByText('Do not pay again yet', { exact: true }).boundingBox()) ?? {};
    see('what not to do stands in the first screen of a phone', y + height <= PHONE.height, true);
    await page.setViewportSize({ width: DESKTOP.width, height: DESKTOP.height });
    see('nothing gold can be pressed', await page.locator('[data-kind="gold"]').count(), 0);
    await page.getByRole('textbox', { name: 'Transaction id' }).fill('not an id');
    await button(page, 'Follow this transaction').click();
    await says(page, 'This is not a transaction id.');
    await advance(page, 2 * MINUTE);
    await stands(page, 'Copy the receipt link');
    await word(page, 'Converting');
    see('the console', problems, []);
    await page.context().close();
  },

  async unsynced(open) {
    const { page, problems } = await readyToPay(open);
    await set(page, 'wallet-not-synced');
    await pay(page);
    await word(page, 'Not known yet');
    await says(page, 'The route has seen no deposit yet');
    await clear(page);
    await giveUp(page, true);
    await pay(page);
    await followed(page);
    see('the console', problems, []);
    await page.context().close();
  },

  async expires(open) {
    const { page, problems } = await readyToPay(open);
    await set(page, 'wallet-expires');
    await pay(page);
    await followed(page);
    for (let i = 0; i < 24 && (await page.locator('.sheet-head > div').innerText()) === 'Sent'; i++) {
      await advance(page, 5 * MINUTE);
      await page.waitForTimeout(400);
    }
    await word(page, 'Not known yet');
    await says(page, 'its time to be mined should be over');
    await clear(page);
    await giveUp(page, false);
    await pay(page);
    await followed(page);
    see('the console', problems, []);
    await page.context().close();
  },

  async bridge(open) {
    const { page, problems } = await arrive(open);
    await set(page, 'bridge-still');
    await connect(page);
    await says(page, 'The bridge that credits ZEC has recorded nothing');
    await page.waitForFunction(() => document.querySelector('.action .reason')?.textContent === 'The bridge stands still: see above');
    const pays = page.getByRole('checkbox', { name: 'Pay all the same' });
    await pays.check();
    await ready(page);
    await pays.uncheck();
    see('off again', await mainButton(page).getAttribute('aria-disabled'), 'true');
    await pays.check();
    await pay(page);
    await followed(page);
    see('the console', problems, []);
    await page.context().close();
  },

  async refund(open) {
    const { page, problems } = await readyToPay(open);
    await set(page, 'route-refund');
    await pay(page);
    await word(page, 'Refunded');
    await says(page, 'less its fee. Look there before you pay again.');
    await button(page, 'Copy the receipt link').waitFor();
    await clear(page);
    await mainButton(page).click();
    await ready(page);
    await pay(page);
    await followed(page);
    see('the console', problems, []);
    await page.context().close();
  },

  async other(open) {
    const THERE = 'Pay from another Zcash wallet';
    const focus = (page: Page): Promise<string> => page.evaluate(() => (document.activeElement === document.body ? 'nothing' : (document.activeElement as HTMLElement).innerText.trim()));
    for (const view of viewsOf([{ ...PHONE, reducedMotion: true }, DESKTOP])) {
      const { page, problems } = await arrive(open, view);
      const place = await actionAt(page);
      // There and back by the keyboard.
      await button(page, THERE).focus();
      await page.keyboard.press('Enter');
      await stands(page, 'I have sent it');
      await atRest(page);
      see(`the focus is at the heading at ${view.width}`, await focus(page), THERE);
      see('the heading is in sight', await page.evaluate(() => { const r = (document.activeElement as HTMLElement).getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; }), true);
      see('nothing gold beside another wallet', await page.locator('[data-kind="gold"]').count(), 0);
      // On the whole page, also what is folded or in a popover: the address beside the steps is the same one.
      const whole = (): Promise<number> => page.evaluate(() => (document.querySelector('main')!.textContent!.match(/0x[0-9a-fA-F]{40}/g) ?? []).length + [...document.querySelectorAll('main .groups, main svg.scan')].filter((e) => !e.closest('[inert]')).length);
      see('no whole address of the simulation', await whole(), 0);
      see('nothing of the simulation to copy', await page.locator('main button', { hasText: /^Copy the/ }).evaluateAll((all) => all.filter((e) => !e.closest('[inert]')).length), 0);
      see('the word waits for the simulated wallet', await mainButton(page).getAttribute('aria-disabled'), 'true');
      await button(page, 'Back to Noir Wallet').focus();
      await page.keyboard.press('Enter');
      await stands(page, 'Connect Noir Wallet');
      await atRest(page);
      see(`the focus is back where the way began at ${view.width}`, await focus(page), THERE);
      see('the main action is back at its place', await actionAt(page), place);
      await page.keyboard.press('Enter');
      await button(page, 'Send it from the simulated wallet').focus();
      await page.keyboard.press('Enter');
      await says(page, 'Sent from the simulated wallet');
      see('the focus is at what came of the press', await focus(page), 'Sent from the simulated wallet');
      await page.locator('[aria-live] p', { hasText: 'Sent from the simulated wallet' }).waitFor({ state: 'attached' });
      // Something may be under way: whoever goes back, or gets a page that the browser had dropped, is asked first.
      await button(page, 'Back to Noir Wallet').click();
      await says(page, 'Have you sent it already?');
      await atRest(page);
      see('the focus is at the question', await focus(page), 'Have you sent it already?');
      await page.reload();
      await says(page, 'Have you sent it already?');
      await atRest(page);
      see('a page load takes no focus', await focus(page), 'nothing');
      see('no wallet is offered before the answer', await page.locator('[data-kind="gold"]').count(), 0);
      if (namesAsked().includes('shot')) await shot(page, resolve(out, `other-asked-${view.width}.png`));
      await mainButton(page).click();
      await word(page, 'Waiting for the USDT').catch(() => word(page, 'Arrived'));
      await atRest(page);
      see('the focus is at what matters now', await focus(page), 'Do not pay again');
      see('Noir Wallet is not offered as well', await page.locator('[data-kind="gold"]').count(), 0);
      // This browser remembers it.
      await page.reload();
      await word(page, 'Waiting for the USDT').catch(() => word(page, 'Arrived'));
      // Whoever reads at the foot of the page stays there when the USDT comes.
      await page.locator('footer a').first().focus();
      const at = await focus(page);
      await word(page, 'Arrived');
      await stands(page, 'There is nothing left to pay');
      await says(page, 'The full 48.50 USDT are there.');
      await atRest(page);
      see('the arrival takes no focus', await focus(page), at);
      see('the index was not asked before the press', await page.evaluate(() => window.simulation?.calls().index ?? 0), 0);
      await button(page, 'Find the receipt').click();
      await says(page, 'Receipt found.');
      await atRest(page);
      if (namesAsked().includes('shot')) await shot(page, resolve(out, `other-found-${view.width}.png`));
      const receipt = await page.getByRole('link', { name: 'Open the receipt' }).getAttribute('href');
      await page.goto(receipt ?? '');
      await says(page, 'The USDT reached the address of the request, in full and before the expiry');
      see('the marks of the receipt', await page.locator('.receipt-checks .sheet').evaluate((e) => ((e as HTMLElement).innerText.match(/\b(Pass|Waiting|Fail|Could not check)\b/g) ?? []).join(' ')), 'Pass Pass Pass Pass Pass Waiting');
      see(`the console at ${view.width}`, problems, []);
      await page.context().close();
    }
    // Nothing was sent: the word is taken back, and Noir Wallet can be asked again.
    const { page, problems } = await arrive(open);
    await button(page, THERE).click();
    await button(page, 'Send it from the simulated wallet').click();
    await says(page, 'Sent from the simulated wallet');
    await mainButton(page).click();
    await word(page, 'Waiting for the USDT');
    await page.locator('summary', { hasText: 'Nothing was sent, or it was refunded' }).click();
    await page.getByRole('checkbox', { name: /or it says that the payment was refunded/ }).check();
    await button(page, 'Take it back').click();
    await stands(page, 'Connect Noir Wallet');
    // The question has a way out as well.
    await button(page, THERE).click();
    await stands(page, 'I have sent it');
    await page.reload();
    await says(page, 'Have you sent it already?');
    await button(page, 'I sent nothing from there').click();
    await stands(page, 'Connect Noir Wallet');
    await page.reload();
    await stands(page, 'Connect Noir Wallet');
    see('the console after the word was taken back', problems, []);
    await page.context().close();
  },

  async reload(open) {
    const { page, problems } = await readyToPay(open);
    const asked: string[] = [];
    page.on('dialog', (d) => {
      asked.push(d.type());
      void d.accept();
    });
    const again = async (): Promise<void> => {
      await page.reload();
      await page.waitForSelector('.sheet-head > div');
    };
    await mainButton(page).click();
    await word(page, 'At the wallet');
    await again();
    see('the browser asks before the page at the wallet is left', asked, ['beforeunload']);
    await word(page, 'Not known yet');
    await again();
    await word(page, 'Not known yet');
    await giveUp(page, true);
    await pay(page);
    await followed(page);
    const at = async (): Promise<string> => (await page.locator('.sheet-head > div').innerText()).trim();
    const met = new Set<string>();
    for (let had = await at(); had !== 'Arrived'; had = await at()) {
      met.add(had);
      await again();
      await followed(page);
      const has = await at();
      if (AFTER.indexOf(has) < AFTER.indexOf(had)) see(`after a reload in ${had}`, has, had);
      await page.waitForTimeout(700);
    }
    console.log(`loaded anew in ${[...met].join(', ')}`);
    await again();
    await word(page, 'Arrived');
    await settle(page);
    await advance(page, MINUTE);
    await word(page, 'Settled');
    await again();
    await word(page, 'Settled');
    see('the browser asked once', asked.length, 1);
    see('the console', problems.filter((p) => !p.startsWith('failed: ')), []);
    await page.context().close();
  },

  async cut(open) {
    for (const view of viewsOf([PHONE, TABLET, DESKTOP])) {
      for (const path of ['/pay', '/pay#v1.rubbish']) {
        const { page } = await open('/404', view);
        // As slow as a phone: the static page is painted before the script runs, and at times before all of it is read.
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Network.enable');
        await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 90_000 });
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
        await page.addInitScript(() => {
          const moved = { moved: 0 };
          new PerformanceObserver((list) => list.getEntries().forEach((e) => (moved.moved += (e as unknown as { value: number }).value))).observe({ type: 'layout-shift', buffered: true });
          Object.assign(window, { movedHere: moved });
        });
        await page.goto(new URL(path, page.url()).href);
        await stands(page, 'There is nothing to pay');
        await page.waitForTimeout(500);
        const moved = await page.evaluate(() => (window as unknown as { movedHere: { moved: number } }).movedHere.moved);
        if (moved > 0.01) see(`what moves on ${path} at ${view.width}`, moved, 0);
        await page.context().close();
      }
      // A request that is paid already says one word less there.
      const { page } = await open('/pay', { ...view, script: false });
      await page.$eval('.pay-way figcaption li:last-child', (e) => e.remove());
      const beside = await page.$eval('.pay-way figcaption > p:last-child', (e) => e.getBoundingClientRect().top < (e.previousElementSibling as Element).getBoundingClientRect().bottom);
      see(`the sentence comes up beside what stays shielded at ${view.width}`, beside, false);
      await page.context().close();
    }
  },

  async tabs(open) {
    const { page, problems } = await readyToPay(open);
    const link = page.url();
    const second = await page.context().newPage();
    // The wallet knows this site by now, and the terms were accepted: the second tab comes to the amount by itself.
    await second.goto(link);
    await ready(second);
    await mainButton(page).click();
    await word(page, 'At the wallet');
    await second.bringToFront();
    await stands(second, 'Another tab is at the wallet');
    await page.bringToFront();
    await button(page, 'Approve').click();
    await followed(page);
    await second.bringToFront();
    await stands(second, 'Copy the receipt link');
    // Another link in the same tab loads the document anew, and back leads to the first request.
    const before = await second.evaluate(() => Object.assign(window, { same: true }) && performance.timeOrigin);
    await second.evaluate(() => void (window.location.hash = '#v1.another'));
    await stands(second, 'There is nothing to pay');
    if ((await second.evaluate(() => performance.timeOrigin)) === before) see('the document', 'the same', 'a new one');
    await second.goBack();
    await stands(second, 'Copy the receipt link');
    see('the console', problems, []);
    await page.context().close();
  },
};

await run(PARTS, ['cut']);
