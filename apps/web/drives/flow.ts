// Drives the whole simulation as a person goes through it: over a build, as a host serves it with its policy.
// `tsx drives/flow.ts <part> [name or width …] --dist <folder>` (apps/web/dist without a folder):
//   tour      from an empty browser over the request, the payment and the settle to the checked receipt and a cheat that is
//             refused, at `1440` or `390`, with the seconds it takes, and with `--out` a picture of every step
//   keys      the same with the keyboard alone
//   motion    the same with reduced motion: the same ends, and nothing moves for longer than a moment
//   switches  every switch of the simulation, by its name, and the sentence of the product that it is there for
//   reload    loaded anew, and left and come back to with the back button: before a payment, at the wallet, and once it is sent
//   after     the same in every state from there to the settle
//   tabs      two tabs of one request, and a third on the list of the payee
//   finds     the payee looks for the receipt with the keyboard, settles after that, and leaves a search that is under way
//   examples  what the empty pages offer
//   time      a stop, a reload while time runs faster, and the way back from the receipt
//   steady    while time runs, neither the wallet nor the band nor the main action moves by a pixel
//   over      start over in the middle of a payment, asked once
import { resolve } from 'node:path';
import type { Page } from 'playwright-core';
import { TROUBLES } from '../src/demo/troubles.ts';
import type {} from '../src/demo/world.ts';
import { DESKTOP, PHONE, shot, type Open, type Opened, type View } from './harness.ts';
import { flag, moving, namesAsked, out, run, see, viewsOf, type Parts } from './part.ts';

/** Every step of the tour goes into a picture. */
const pictures = flag('--pictures');

// ---- What the page says ----

const plain = (text: string): string => text.replace(/\s+/g, ' ').trim();
const read = (page: Page): Promise<string> => page.locator('main').innerText().then(plain);
/** What the product says, and nothing of the simulation: the words of the one must not pass for those of the other. */
const says = (page: Page, text: string | RegExp): Promise<unknown> =>
  page
    .waitForFunction(([source, flags]) => {
      const main = document.querySelector('main')?.cloneNode(true) as HTMLElement | undefined;
      main?.querySelector('section[aria-label="Simulated wallet"]')?.parentElement?.remove();
      return new RegExp(source ?? '', flags).test(main?.textContent?.replace(/\s+/g, ' ') ?? '');
    }, typeof text === 'string' ? [text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), ''] : [text.source, text.flags])
    .catch(async () => {
      throw new Error(`the page does not say ${String(text)}, but: ${(await read(page)).slice(0, 2500)}`);
    });
const bandSays = (page: Page, text: RegExp): Promise<unknown> => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('.frame-band')?.textContent ?? ''), text.source);
/** The state of the payment: the word at the head of the sheet. */
const word = (page: Page): Promise<string> => page.locator('.sheet-head').first().innerText().then((t) => plain(t).replace('Payment', '').trim());
const comesTo = (page: Page, is: string | RegExp): Promise<unknown> =>
  page.waitForFunction((source) => new RegExp(source).test((document.querySelector('.sheet-head') as HTMLElement | null)?.innerText ?? ''), typeof is === 'string' ? is : is.source).catch(async () => {
    throw new Error(`the word ${String(is)} does not come, but: ${await word(page)}`);
  });

// ---- How a person goes: with a mouse or a finger, or with the keyboard alone ----

interface Way {
  press(page: Page, name: string | RegExp): Promise<void>;
  type(page: Page, name: string, text: string): Promise<void>;
  tick(page: Page, name: RegExp): Promise<void>;
}
const pressable = (page: Page, name: string | RegExp) => {
  const named = { name, exact: true };
  return page.getByRole('button', named).or(page.getByRole('link', named)).filter({ visible: true }).first();
};
const mouse: Way = {
  press: (page, name) => pressable(page, name).click(),
  type: (page, name, text) => page.getByLabel(name).first().fill(text),
  tick: (page, name) => page.getByRole('checkbox', { name }).check(),
};
/** Tab until the focus is there, as a person would, and never through more stops than a page has. */
async function reach(page: Page, name: string | RegExp): Promise<void> {
  const here = (): Promise<string> =>
    page.evaluate(() => {
      const e = document.activeElement as HTMLInputElement;
      return (e.labels?.[0]?.innerText ?? e.getAttribute('aria-label') ?? (e === document.body ? '' : e.innerText)).trim();
    });
  const seen: string[] = [];
  for (let stops = 0; stops < 90; stops++) {
    const at = await here();
    if (typeof name === 'string' ? at === name : name.test(at)) return;
    seen.push(at.slice(0, 24));
    await page.keyboard.press('Tab');
  }
  throw new Error(`the keyboard does not come to ${String(name)}, but to ${seen.join(' | ')}`);
}
const keys: Way = {
  async press(page, name) {
    await reach(page, name);
    await page.keyboard.press('Enter');
  },
  async type(page, name, text) {
    await reach(page, new RegExp(`^${name}`));
    await page.keyboard.press('Control+a');
    await page.keyboard.type(text);
  },
  async tick(page, name) {
    await reach(page, name);
    await page.keyboard.press('Space');
  },
};

// ---- The steps ----

const WALLET = 'section[aria-label="Simulated wallet"]';
const question = (page: Page, text: string): Promise<unknown> => page.waitForSelector(`${WALLET} h2:text-is("${text}")`);
const PAY = 'Pay from shielded ZEC';
const canPay = (page: Page): Promise<unknown> =>
  page.waitForSelector(`main .button:not([aria-disabled]):has-text("${PAY}")`, { timeout: 8_000 }).catch(async () => {
    throw new Error(`the payment cannot be pressed: ${await read(page)}`);
  });
/** Time has run until nothing is under way any more. */
async function timeHasRun(page: Page): Promise<void> {
  await bandSays(page, /minute in about/);
  await bandSays(page, /Anyone checks/);
}
async function connect(page: Page, way: Way = mouse): Promise<void> {
  await way.press(page, 'Connect Noir Wallet');
  await question(page, 'Connect to this site?');
  await way.press(page, 'Approve');
  await way.tick(page, /accept the terms/);
}
async function toThePayment(page: Page, way: Way = mouse): Promise<void> {
  await connect(page, way);
  await canPay(page);
  await way.press(page, PAY);
}
async function pay(page: Page, way: Way = mouse): Promise<void> {
  await toThePayment(page, way);
  await question(page, 'Send this payment?');
  await way.press(page, 'Approve');
}
/** To another page of the same site, as its address is typed. */
const visit = (page: Page, path: string, tab = page): Promise<unknown> => tab.goto(new URL(path, page.url()).href);
/** A page with the example request, which the simulation has made. */
async function example(open: Open, view: View = DESKTOP): Promise<Opened> {
  const opened = await open('/demo/new', view);
  await visit(opened.page, '/demo/pay');
  await opened.page.waitForURL(/#v1/);
  await opened.page.waitForSelector('text="Connect Noir Wallet"');
  see('what went wrong on the way to the example', opened.problems.splice(0), []);
  return opened;
}
const stored = (page: Page): Promise<string[]> => page.evaluate(() => Object.keys(localStorage));
const offset = (page: Page): Promise<number> => page.evaluate(() => (JSON.parse(localStorage.getItem('payeeonly.simulated-world.v1') ?? '{}') as { offsetMs: number }).offsetMs);

/** How many of these no scrolling brings out from under what lies over the page. */
const hidden = (page: Page, selector: string): Promise<number> =>
  page.evaluate((s) => {
    const before = window.scrollY;
    const covered = [...document.querySelectorAll(s)].filter((e) => {
      e.scrollIntoView({ block: 'nearest' });
      const reached = (at: number): boolean => {
        window.scrollTo(0, at);
        const { left, top, width, height } = e.getBoundingClientRect();
        return [left + 4, left + width / 2, left + width - 4].every((x) => [top + 4, top + height - 4].every((y) => e.contains(document.elementFromPoint(x, y))));
      };
      const { top } = e.getBoundingClientRect();
      return !reached(window.scrollY) && !reached(window.scrollY + top - 120);
    });
    window.scrollTo(0, before);
    return covered.length;
  }, selector);

/** The band of the simulation stays at the top. The head of the sheet says how the payment stands, so it has to be below that. */
async function headSeen(page: Page, when: string): Promise<void> {
  await page.waitForTimeout(900);
  const [head, band] = await page.evaluate(() => [document.querySelector('.sheet-head')?.getBoundingClientRect().top ?? -1, document.querySelector('.frame-band')?.getBoundingClientRect().bottom ?? Infinity]);
  see(`the head of the sheet is in sight when the wallet ${when}`, (head ?? -1) >= (band ?? Infinity), true);
}

const hollow = (page: Page, selector: string): Promise<boolean> => page.locator(selector).first().evaluate((e) => parseFloat(getComputedStyle(e).webkitTextStrokeWidth) > 0);

/** From an empty browser to a cheat that is refused, in one tab. */
async function tour(open: Open, name: string, way: Way, view: View): Promise<void> {
  const { page, problems } = await open('/', view);
  see('the browser is empty', await stored(page), []);
  const began = Date.now();
  let step = 0;
  const at = async (what: string): Promise<void> => {
    step++;
    console.log(`${name}: ${what} after ${((Date.now() - began) / 1000).toFixed(1)} s`);
    if (view.reducedMotion) see(`what moves when ${what}`, await moving(page), 0);
    if (!pictures) return;
    await page.waitForTimeout(600);
    await shot(page, resolve(out, `tour-${view.width}-${String(step).padStart(2, '0')}-${what.replace(/\W+/g, '-')}.png`), false);
  };
  await at('the page is there');
  // On the first screen of the page these words lead to its own example. In the head, or in its menu, they lead here.
  if (view.width < 768) await way.press(page, 'Menu');
  await way.press(page, 'Try it without a wallet');
  await page.waitForURL(/demo\/new$/);
  await page.waitForFunction(() => document.querySelector('.frame-band button') !== null);
  await at('the simulation is there');
  await way.type(page, 'Amount', '25');
  await way.type(page, 'Reference', 'Two coffees and a cake');
  await way.type(page, 'Your wallet on BNB Chain', '0xb0Ea289C81Dd4037Fb63Fd89324d11491297829d');
  await at('the fields are filled in');
  await way.press(page, 'Create the request');
  await comesTo(page, 'Terms fixed');
  see('the amount is hollow while it is asked', await hollow(page, '.new-terms [data-kind="amount"] .field-text'), true);
  await at('the terms are fixed');
  await way.press(page, 'The payer pays');
  await page.waitForURL(/demo\/pay#v1/);
  await page.waitForSelector('text="Connect Noir Wallet"');
  await says(page, 'Two coffees and a cake');
  await at('the payer has the link');
  await connect(page, way);
  await canPay(page);
  await says(page, 'No history seen on Zcash');
  await at('the wallet is connected');
  await way.press(page, PAY);
  await question(page, 'Send this payment?');
  await headSeen(page, 'asks');
  await at('the wallet asks');
  await way.press(page, 'Approve');
  await comesTo(page, 'Converting');
  await headSeen(page, 'has sent');
  await at('the route converts');
  await timeHasRun(page);
  await comesTo(page, 'Arrived');
  await headSeen(page, 'is done');
  await at('the USDT is there');
  await way.press(page, 'Anyone checks');
  await page.waitForURL(/demo\/r#v1/);
  await says(page, 'not settled to the payee yet');
  see('and solid once it is there', await hollow(page, '.receipt-side .amount-number'), false);
  see('what everyone can see begins within two windows, before the checks on a phone', await page.evaluate((narrow) => {
    const [band, checks] = ['.receipt-band', '.checks'].map((s) => document.querySelector(s)!.getBoundingClientRect().top + window.scrollY) as [number, number];
    return band < 2 * window.innerHeight && (!narrow || band < checks);
  }, view.width < 768), true);
  await at('the receipt says that it waits');
  await way.press(page, 'Settle to the payee');
  await question(page, 'Send this call on BNB Chain?');
  await at('the wallet asks about the settle');
  see('checks that the question hides, once each of them was scrolled to', await hidden(page, '.check'), 0);
  if (view.width >= DESKTOP.width) {
    const right = await page.locator('section[aria-label="Simulated wallet"] h2').evaluate((e) => e.closest('[tabindex]')?.getBoundingClientRect().right ?? Infinity);
    see('the question stands beside the checks and not over them', right <= ((await page.locator('.checks').boundingBox())?.x ?? 0), true);
  }
  await way.press(page, 'Approve');
  await says(page, 'Paid on time from shielded funds');
  see('the checks', await page.locator('.check .check-word').allInnerTexts(), Array(6).fill('Pass'));
  see('the one gold way on from a payment that is done', await page.locator('main [data-kind="gold"]').allInnerTexts(), ['Request a payment']);
  await at('the receipt is checked');
  await way.press(page, 'Ten times the amount');
  await says(page, /Refused by this check: The route's record names/);
  await page.getByText(/^Refused by this check/).first().scrollIntoViewIfNeeded();
  await at('the cheat is refused');
  if (view.width < 768) await way.press(page, 'Menu');
  await way.press(page, 'Your requests');
  await page.waitForURL(/demo\/requests$/);
  await says(page, /Two coffees and a cake.{0,80}Paid/);
  await at('the payee sees it paid');
  see(`what went wrong on the tour by ${name}`, problems, []);
  await page.context().close();
}

// ---- What goes wrong on purpose ----

const switchOn = async (page: Page, title: string): Promise<void> => {
  await page.waitForSelector('summary:has-text("Make something go wrong")');
  await page.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open ||= d.textContent?.startsWith('Make something') ?? false)));
  await page.getByRole('checkbox', { name: new RegExp(`^${title}`) }).click();
};

/** Each switch by its place on the page, and the sentence of the product that it is there for. */
const SWITCHES: Record<string, { title: string; play: (page: Page) => Promise<RegExp> }> = {
  transparent: {
    title: 'The ZEC is not shielded yet',
    async play(page) {
      await connect(page);
      // An address with transparent funds has a history, whatever an index says.
      await mouse.tick(page, /I accept that this payment is linked to its history/);
      await mouse.press(page, 'Shield your ZEC first');
      await question(page, 'Shield your ZEC?');
      await mouse.press(page, 'Approve');
      await canPay(page);
      return /Pay from shielded ZEC/;
    },
  },
  price: {
    title: 'The price moves',
    async play(page) {
      await toThePayment(page);
      return /The price moved\. It costs \d\.\d% more than you saw\..*Nothing was sent/;
    },
  },
  declines: {
    title: 'The payer declines',
    async play(page) {
      await toThePayment(page);
      await question(page, 'Send this payment?');
      return /The wallet says that the payment was declined.*Nothing was sent\. You can press Pay again/;
    },
  },
  lost: {
    title: 'The answer of the wallet gets lost',
    async play(page) {
      await pay(page);
      await says(page, /If the wallet sent it, its Activity shows a transaction id/);
      await mouse.press(page, 'Let time run faster');
      return /Waits to be settled/;
    },
  },
  bridge: {
    title: 'The bridge stands still',
    async play(page) {
      await connect(page);
      return /for at least 1\d minutes/;
    },
  },
  refund: {
    title: 'The route sends the money back',
    async play(page) {
      await pay(page);
      await timeHasRun(page);
      return /The route says that it sent the ZEC back to .* Look there before you pay again/;
    },
  },
  unmined: {
    title: 'No block takes the payment',
    async play(page) {
      await pay(page);
      await bandSays(page, /minute in about/);
      await mouse.press(page, /^Move the time to/);
      await says(page, /The wallet did not send it/);
      await page.click('text="The wallet did not send it"');
      return /the payment can be given up here, and you can pay again/;
    },
  },
  sanctions: { title: 'The payee is on a sanctions list', play: async () => /on a sanctions list, so this app does not pay it\. Send nothing to this request/ },
  source: {
    title: 'One Zcash source is down',
    async play(page) {
      await pay(page);
      await timeHasRun(page);
      await mouse.press(page, 'Anyone checks');
      return /Could not check/;
    },
  },
  overtaken: {
    title: 'Somebody else settles first',
    async play(page) {
      // Its place is where somebody settles.
      await pay(page);
      await timeHasRun(page);
      await visit(page, '/demo/requests');
      await switchOn(page, 'Somebody else settles first');
      await mouse.press(page, 'Settle to the payee');
      await question(page, 'Send this call on BNB Chain?');
      await mouse.press(page, 'Approve');
      return /Nothing waits any more, because another transaction settled it/;
    },
  },
  part: {
    title: 'Somebody pays a part directly',
    async play(page) {
      await page.click('text="Make something go wrong"');
      await mouse.press(page, 'Pay a part');
      await page.waitForLoadState('load');
      return /16\.00 USDT/;
    },
  },
};
const PLACED = new Set(['overtaken', 'part']);

const AFTER = ['Seen on Zcash', 'Converting', 'Arrived', 'Settled'];

/** Loaded anew, and left for the list and back again: the same state both times, or a later one that time has brought. */
async function comesBack(page: Page, is: string): Promise<void> {
  const link = page.url();
  await page.reload();
  await comesTo(page, is);
  await visit(page, '/demo/requests');
  await page.waitForSelector('main h1');
  await page.goBack();
  see(`the address after the back button in ${is}`, page.url(), link);
  await comesTo(page, is);
}

const parts: Parts = {
  async tour(open) {
    for (const view of viewsOf([DESKTOP, PHONE])) await tour(open, String(view.width), mouse, view);
  },
  keys: (open) => tour(open, 'the keyboard', keys, DESKTOP),
  motion: (open) => tour(open, 'reduced motion', mouse, { ...PHONE, reducedMotion: true }),

  async switches(open) {
    const names = namesAsked().length === 0 ? Object.keys(SWITCHES) : namesAsked();
    // What works on one page alone is driven there: drives/shop.ts.
    see('switches that nobody drives', TROUBLES.filter((t) => !t.here).map((t) => t.title).filter((title) => !Object.values(SWITCHES).some((s) => s.title === title)), []);
    for (const name of names) {
      const { title, play } = SWITCHES[name] ?? { title: name, play: async () => /never/ };
      const { page, problems } = await example(open);
      if (!PLACED.has(name)) await switchOn(page, title);
      const text = await play(page);
      await says(page, text);
      if (pictures) await shot(page, resolve(out, `switch-${name}.png`));
      see(`what went wrong with ${name}`, problems, []);
      console.log(`${name}: the page says ${text}`);
      await page.context().close();
    }
  },

  async reload(open) {
    const { page, problems } = await example(open);
    page.on('dialog', (d) => void d.accept());
    await page.reload();
    await page.waitForSelector('text="Connect Noir Wallet"');
    await connect(page);
    await canPay(page);
    await comesBack(page, '');
    // The wallet knows this site by now, and the terms were accepted.
    await canPay(page);
    await mouse.press(page, PAY);
    await comesTo(page, 'At the wallet');
    // The answer of a wallet does not come to a page that was left: from here nobody knows, and the page says so.
    await comesBack(page, 'Not known yet');
    await says(page, 'Do not pay again yet');
    see('what went wrong before the payment', problems, []);
    await page.context().close();

    // A payment that no block takes stays where it is, however fast time runs.
    const still = await example(open);
    await still.page.evaluate(() => window.simulation?.set('wallet-expires'));
    await pay(still.page);
    await comesTo(still.page, 'Sent');
    await comesBack(still.page, 'Sent');
    see('what went wrong while nothing took it', still.problems, []);
    await still.page.context().close();
  },

  async after(open) {
    const { page, problems } = await example(open);
    await pay(page);
    await bandSays(page, /minute in about/);
    await mouse.press(page, 'Stop');
    const met: string[] = [];
    for (let i = 0; i < 40 && met.at(-1) !== 'Arrived'; i++) {
      const is = await word(page);
      if (is !== 'Sent' && met.at(-1) !== is) {
        met.push(is);
        await comesBack(page, AFTER.slice(AFTER.indexOf(is)).join('|'));
      }
      await page.evaluate(() => window.simulation?.advance(30_000));
      await page.waitForTimeout(150);
    }
    see('every state was met', met, AFTER.slice(0, 3));
    await visit(page, '/demo/requests');
    await mouse.press(page, 'Settle to the payee');
    await question(page, 'Send this call on BNB Chain?');
    // In the middle of a settle: nothing was sent, and it can be pressed again.
    await page.reload();
    await mouse.press(page, 'Settle to the payee');
    await question(page, 'Send this call on BNB Chain?');
    await mouse.press(page, 'Approve');
    await says(page, 'moved to the payee');
    await page.goBack();
    await comesBack(page, 'Settled');
    see('what went wrong after the payment', problems, []);
    await page.context().close();
  },

  async tabs(open) {
    const { page, problems } = await example(open);
    const second = await page.context().newPage();
    await second.goto(page.url());
    await second.waitForSelector('text="Connect Noir Wallet"');
    await toThePayment(page);
    await question(page, 'Send this payment?');
    // Whoever opens the request twice is not asked to pay twice.
    await says(second, 'Another tab is at the wallet');
    see('nothing can be paid in the second tab', await second.locator('main .button[data-kind="gold"]:not([aria-disabled])').count(), 0);
    await mouse.press(page, 'Approve');
    await bandSays(page, /minute in about/);
    await second.waitForFunction(() => /Sent|Seen on Zcash|Converting|Arrived/.test((document.querySelector('.sheet-head') as HTMLElement).innerText));
    const third = await page.context().newPage();
    await visit(page, '/demo/requests', third);
    await says(third, /Server rent, January/);
    await bandSays(third, /minute in about/);
    const before = await offset(page);
    await page.waitForTimeout(2_000);
    const minutes = ((await offset(page)) - before) / 60_000;
    console.log(`three tabs: ${minutes.toFixed(1)} simulated minutes in two seconds`);
    see('more tabs make time run faster', minutes < 2.5, true);
    for (const tab of [page, second, third]) await bandSays(tab, /Anyone checks/);
    await comesTo(page, 'Arrived');
    await comesTo(second, 'Arrived');
    await says(third, /Arrived/);
    await mouse.press(third, 'Settle to the payee');
    await question(third, 'Send this call on BNB Chain?');
    await mouse.press(third, 'Approve');
    await says(third, 'moved to the payee');
    await comesTo(page, 'Settled');
    await comesTo(second, 'Settled');
    see('what went wrong with three tabs', problems, []);
    await page.context().close();
  },

  async finds(open) {
    const { page, problems } = await example(open);
    await pay(page);
    await timeHasRun(page);
    await visit(page, '/demo/new');
    await mouse.type(page, 'Amount', '25');
    await mouse.type(page, 'Reference', 'Another one');
    await mouse.type(page, 'Your wallet on BNB Chain', '0xb0Ea289C81Dd4037Fb63Fd89324d11491297829d');
    await mouse.press(page, 'Create the request');
    await comesTo(page, 'Terms fixed');
    await visit(page, '/demo/requests');
    const row = (reference: string) => page.locator('ul[aria-label="Your requests"] > li > div > button', { hasText: reference }).first();
    const sheet = (): Promise<string> => page.locator('.sheet').innerText().then(plain);
    const focused = (): Promise<string> => page.evaluate(() => (document.activeElement === document.body ? 'nothing' : ((document.activeElement as HTMLElement).innerText.split('\n')[0] ?? '')));
    await row('Server rent').click();

    // A search ends with the sheet that it was asked on.
    await page.evaluate(() => window.simulation?.set('index-down'));
    await keys.press(page, 'Find the receipt');
    await says(page, 'Looking for the receipt');
    await row('Another one').click();
    await page.waitForFunction(() => document.querySelector('.sheet')?.textContent?.includes('Another one'));
    await row('Server rent').click();
    see('the search after another request was open', [/Find the receipt/.test(await sheet()), /Looking for/.test(await sheet())], [true, false]);
    await page.evaluate(() => window.simulation?.clear());

    await keys.press(page, 'Find the receipt');
    await says(page, 'Receipt found.');
    see('the focus when the receipt is found', await focused(), 'Open the receipt');
    await mouse.press(page, 'Settle to the payee');
    await question(page, 'Send this call on BNB Chain?');
    await mouse.press(page, 'Approve');
    await says(page, 'moved to the payee');
    see('the sheet after the settle', [/Receipt found\./.test(await sheet()), /not settled/.test(await sheet())], [true, false]);
    // What was found stays.
    await row('Another one').click();
    await row('Server rent').click();
    see('the receipt after another request was open', /Receipt found\./.test(await sheet()), true);
    see('what went wrong while the receipt was looked for', problems, []);
  },

  async examples(open) {
    for (const view of viewsOf([PHONE, DESKTOP])) {
      const { page, problems } = await open('/demo/requests', view);
      await mouse.press(page, 'Fill the list with examples');
      const began = Date.now();
      await says(page, /Server rent, January.*Translation, three pages/);
      console.log(`the list stands ${((Date.now() - began) / 1000).toFixed(1)} s after the press, the new load of the page included`);
      if (pictures) await shot(page, resolve(out, `examples-list-${view.width}.png`));
      await page.context().close();

      const other = await open('/demo/r', view);
      await mouse.press(other.page, 'Take the example receipt');
      const pressed = Date.now();
      await other.page.waitForURL(/#v1/);
      await says(other.page, /Paid/);
      console.log(`the receipt is checked ${((Date.now() - pressed) / 1000).toFixed(1)} s after the press`);
      if (pictures) await shot(other.page, resolve(out, `examples-receipt-${view.width}.png`));
      await other.page.goBack();
      await other.page.waitForSelector('text="Take the example receipt"');
      see('the back button leads to the page without a receipt', new URL(other.page.url()).hash, '');
      see(`what went wrong with the examples at ${view.width}`, [...problems, ...other.problems], []);
      await other.page.context().close();
    }
    const { page } = await example(open);
    see('the example request takes no step back with it', await page.evaluate(() => window.history.length), 3);
    await page.context().close();
  },

  async time(open) {
    const { page, problems } = await example(open);
    await pay(page);
    await bandSays(page, /minute in about/);
    await mouse.press(page, 'Stop');
    await bandSays(page, /as it does outside/);
    const held = await offset(page);
    await page.waitForTimeout(700);
    see('time moves after the stop', (await offset(page)) - held, 0);
    await mouse.press(page, 'Go on faster');
    await bandSays(page, /minute in about/);
    await page.reload();
    await timeHasRun(page);
    await says(page, /Waits to be settled/);
    await mouse.press(page, 'Anyone checks');
    await page.waitForURL(/demo\/r#v1/);
    await page.goBack();
    await page.waitForURL(/demo\/pay#v1/);
    await says(page, /Waits to be settled/);
    const after = await offset(page);
    await page.waitForTimeout(700);
    see('time moves for a payment that is there', (await offset(page)) - after, 0);
    see('what went wrong with the time', problems, []);
    await page.context().close();
  },

  /** A page that is under the hand of nobody: from the approval to the money, nothing of the simulation moves. */
  async steady(open) {
    for (const view of viewsOf([PHONE, DESKTOP])) {
      const { page } = await example(open, view);
      await pay(page);
      await bandSays(page, /minute in about/);
      await page.evaluate(() => {
        const seen = new Set<string>();
        const look = (): void => {
          const place = (selector: string): number[] => [...document.querySelectorAll(selector)].map((e) => e.getBoundingClientRect()).flatMap((r) => [r.top + window.scrollY, r.height]);
          seen.add(JSON.stringify([place('section[aria-label="Simulated wallet"]'), document.querySelector('.frame-band')?.getBoundingClientRect().height, place('.action > .button')]));
          requestAnimationFrame(look);
        };
        look();
        Object.assign(window, { placesSeen: seen });
      });
      await bandSays(page, /Anyone checks/);
      const seen = await page.evaluate(() => [...(window as unknown as { placesSeen: Set<string> }).placesSeen]);
      const [wallet = [], band = 0, action = []] = JSON.parse(seen[0] ?? '[]') as [number[], number, number[]];
      see('all three are there to be measured', [wallet.length, band > 0, action.length], [2, true, 2]);
      see(`the places of the wallet, the band and the main action at ${view.width}`, seen, seen.slice(0, 1));
      await page.context().close();
    }
  },

  async over(open) {
    for (const view of viewsOf([PHONE, DESKTOP])) {
      const { page, problems } = await example(open, view);
      const left = async (): Promise<string[]> => (await stored(page)).filter((k) => k !== 'payeeonly.simulated-world.v1');
      await switchOn(page, 'One Zcash source is down');
      await toThePayment(page);
      await question(page, 'Send this payment?');
      await page.evaluate(() => localStorage.setItem('somebody-else', 'stays'));
      // The question lies over the lower half of the window. The Tab key has to bring a button out from under it.
      const uncovered = async (name: string): Promise<void> => {
        await reach(page, name);
        const free = await page.evaluate(() => {
          const e = document.activeElement as HTMLElement;
          const { left, top, width, height } = e.getBoundingClientRect();
          return [top + 1, top + height - 1].every((y) => e.contains(document.elementFromPoint(left + width / 2, y)));
        });
        see(`nothing covers "${name}" at ${view.width} when the focus is there`, free, true);
        await page.keyboard.press('Enter');
      };
      await uncovered('Start over');
      await uncovered('Keep everything');
      see('one press starts over', (await left()).length > 3, true);
      await uncovered('Start over');
      await uncovered('Start over');
      await page.waitForURL(/demo\/new$/);
      await bandSays(page, /Anyone checks/);
      await page.waitForTimeout(500);
      see('what is left', await left(), ['somebody-else']);
      // Nobody has asked for money now, and the band says so.
      await mouse.press(page, 'The payer pays');
      await page.waitForSelector('text="Open the example"');
      await page.click('text="Open the example"');
      await page.waitForURL(/demo\/pay#v1/);
      see('what went wrong when starting over', problems, []);
      await page.context().close();
    }
  },
};

await run(parts, Object.keys(parts));
