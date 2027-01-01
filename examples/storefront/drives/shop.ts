// Opens this shop in Chrome and uses it like a buyer, over a FAKE chain: no wallet, no money, no network. It goes through
// every state of the button on a light and a dark page at three widths, then looks at what is easily broken.
// `node drives/shop.ts [folder for pictures]`
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {} from '@payeeonly/checkout/button';
import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright-core';
import { fakeNode } from '../../../packages/checkout/test/fake-node.ts';
import { readPayment } from '../payee-only.ts';
import { createShopServer } from '../server.ts';
import { openShop } from '../shop.ts';

const pictures = process.argv[2];
if (pictures) mkdirSync(pictures, { recursive: true });
const scratch = mkdtempSync(join(tmpdir(), 'shop-drive-'));
const problems: string[] = [];
let checks = 0;
const expect = (good: boolean, what: string): void => {
  checks++;
  if (!good) problems.push(what);
};

const listen = async (server: Server): Promise<string> => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
/** In place of the pay page: it says what it learns of the shop. */
const payPage = createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<title>pay</title><p id="from">${req.headers.referer ?? 'nobody'}</p>`));
const payOrigin = await listen(payPage);

/** A shop with a chain of its own, so that several can be looked at side by side. */
async function newStage(name: string) {
  const chain = fakeNode();
  const reading = { freshFor: 0, nodes: [{ operator: 'fake', request: chain.request }] };
  const stage = { chain, base: '', late: 0, /** What a step brings about on purpose. */ expected: [] as RegExp[], close: () => void (server.closeAllConnections(), server.close()) };
  const shop = openShop({
    payee: '0x000000000000000000000000000000000000dEaD', payOrigin, ordersFile: join(scratch, `${name}.json`),
    read: async (payment) => ({ ...(await readPayment(payment, reading)), reason: null, expired: Date.now() + stage.late > payment.expiry * 1000 }),
  });
  const server = createShopServer(shop, null);
  stage.base = await listen(server);
  return stage;
}
type Stage = Awaited<ReturnType<typeof newStage>>;

interface Opened {
  page: Page;
  /** The questions of the button. */
  asked: string[];
}

async function open(browser: Browser, stage: Stage, options: BrowserContextOptions, path = '/'): Promise<Opened> {
  const context = await browser.newContext({ deviceScaleFactor: 2, ...options });
  context.setDefaultTimeout(15_000);
  if (options.javaScriptEnabled !== false) {
    await context.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error(`policy: ${e.effectiveDirective} refuses ${e.blockedURI}`)));
  }
  const page = await context.newPage();
  const asked: string[] = [];
  const name = `${options.viewport?.width} ${options.colorScheme ?? 'light'}`;
  page.on('console', (m) => void (['error', 'warning'].includes(m.type()) && !stage.expected.some((e) => e.test(m.text())) && problems.push(`${name}: console: ${m.text()}`)));
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  page.on('request', (r) => {
    if (r.url().endsWith('/status')) asked.push(r.url());
    if (new URL(r.url()).origin !== stage.base) problems.push(`${name}: the shop's page asks another host: ${r.url()}`);
  });
  if (options.javaScriptEnabled !== false) await page.clock.install();
  await page.goto(stage.base + path);
  return { page, asked };
}
const order = async (page: Page, name = 'Order: sticker sheet'): Promise<string> => {
  await page.getByRole('button', { name }).click();
  await page.waitForURL(/\/orders\/[0-9a-f]{32}$/);
  return page.locator('payee-only a').first().getAttribute('href') as Promise<string>;
};
const state = (page: Page): Promise<string> => page.evaluate(() => document.querySelector('payee-only')!.state);
const until = (page: Page, wanted: string): Promise<unknown> => page.waitForFunction((w) => document.querySelector('payee-only')?.state === w, wanted, { polling: 50 });
/** The links with which a buyer could pay now. */
const waysToPay = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const e = document.querySelector('payee-only')!;
    return [...e.querySelectorAll('a'), ...e.shadowRoot!.querySelectorAll('a')].filter((a) => a.href && a.checkVisibility()).length;
  });
const overflow = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

const SAY: Record<string, RegExp> = {
  ready: /5\.00 USDT[\s\S]*Pay before[\s\S]*Pay from shielded ZEC[\s\S]*do not pay again/,
  opened: /The payment page was opened in another tab\.[\s\S]*Do not pay twice[\s\S]*Open the payment page again/,
  part: /Only a part[\s\S]*Do not use the payment page again/, arrived: /The money has arrived\.[\s\S]*Do not pay again/, paid: /Paid\.\s+The shop has the full amount/,
  overpaid: /Paid, and more than the amount/, expired: /The time to pay is over[\s\S]*Check again/, unread: /could not read the payment[\s\S]*Check again/, unreachable: /does not answer[\s\S]*Check again/,
};

/** Every state, one after the other, in one page that is never loaded again. */
async function walk(browser: Browser, stage: Stage, width: number, colorScheme: 'light' | 'dark'): Promise<void> {
  const { chain } = stage;
  const name = `${width}-${colorScheme}`;
  const { page, asked } = await open(browser, stage, { viewport: { width, height: width < 700 ? 844 : 900 }, colorScheme });
  const shots: Array<[string, Buffer]> = [];
  const look = async (wanted: string, title = wanted): Promise<void> => {
    await until(page, wanted);
    const text = await page.locator('payee-only').evaluate((e) => [...e.shadowRoot!.querySelectorAll('p, a, button')].filter((x) => x.checkVisibility()).map((x) => x.textContent).join('\n'));
    if (SAY[wanted]) expect(SAY[wanted].test(text), `${name}: ${title} says: ${text}`);
    expect((await waysToPay(page)) === (wanted === 'ready' || wanted === 'opened' ? 1 : 0), `${name}: ${title} has ${await waysToPay(page)} ways to pay`);
    expect((await overflow(page)) <= 0, `${name}: ${title} is ${await overflow(page)} px too wide`);
    const small = await page.locator('payee-only').evaluate((e) => [...e.shadowRoot!.querySelectorAll('a, button')].filter((x) => x.checkVisibility() && x.getBoundingClientRect().height < 44).length);
    expect(small === 0, `${name}: ${title} has a press of less than 44 px`);
    if (pictures) shots.push([title, await page.locator('.pay').screenshot()]);
  };
  const whole = async (what: string): Promise<void> => void (pictures && (await page.screenshot({ path: join(pictures, `storefront-${what}-${name}.png`), fullPage: true })));
  const pass = (seconds: number): Promise<void> => page.clock.runFor(seconds * 1000);

  await whole('home');
  expect((await overflow(page)) <= 0, `${name}: the first page is too wide`);
  chain.slow = 400;
  const link = await order(page);
  await look('checking');
  await look('ready');
  chain.slow = 0;
  await whole('order');
  await pass(50);
  expect(asked.length === 1, `${name}: ${asked.length} questions in the first minute before a press`);

  const main = page.locator('payee-only').getByRole('link', { name: 'Pay from shielded ZEC' });
  const [tab] = await Promise.all([page.context().waitForEvent('page'), main.click()]);
  await tab.waitForLoadState();
  expect(tab.url() === link, `${name}: the tab shows ${tab.url()}`);
  expect((await tab.evaluate(() => `${window.opener} ${document.querySelector('#from')!.textContent}`)) === 'null nobody', `${name}: the pay page can reach the shop or learns its address`);
  await tab.close();
  await look('opened');

  chain.arrive(link, '2');
  await pass(6);
  await look('part');
  await page.evaluate(() => {
    (window as any).said = [];
    new MutationObserver(() => (window as any).said.push(1)).observe(document.querySelector('payee-only')!.shadowRoot!.querySelector('[role=status]')!, { childList: true, subtree: true, characterData: true });
  });
  await pass(6);
  await pass(6);
  expect((await page.evaluate(() => (window as any).said.length)) === 0, `${name}: the same state is said again`);
  chain.arrive(link, '3');
  await pass(6);
  await look('arrived');
  expect((await page.evaluate(() => (window as any).said.length)) === 1, `${name}: a change is not said once`);

  chain.down = true;
  await pass(6);
  await look('unread');
  chain.down = false;
  stage.expected = [/status of 500|ERR_FAILED/];
  await page.route('**/status', (r) => r.fulfill({ status: 500 }));
  await pass(6);
  await look('unreachable');
  await page.unroute('**/status');
  chain.settle(link);
  await page.locator('payee-only').getByRole('button', { name: 'Check again' }).click();
  await look('paid');
  stage.expected = [];
  await whole('paid');
  const before = asked.length;
  await pass(600);
  expect(asked.length === before, `${name}: it asks after the payment is settled`);
  await page.reload();
  expect(/Marked as shipped: /.test(await page.locator('.pay').innerText()) && (await page.locator('payee-only').count()) === 0, `${name}: a paid order has a button after a reload`);
  await whole('shipped');

  // Two more orders, for the states that end otherwise.
  await page.goto(stage.base);
  const second = await order(page, 'Order: T-shirt');
  await until(page, 'ready');
  chain.arrive(second, '21');
  chain.settle(second);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await look('overpaid');
  await page.goto(stage.base);
  await order(page);
  await until(page, 'ready');
  stage.late = 25 * 3_600_000;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await look('expired');
  stage.late = 0;
  await page.locator('payee-only').getByRole('button', { name: 'Check again' }).click();
  await until(page, 'ready');
  await main.click();
  await page.clock.fastForward(3 * 3_600_000 + 1000);
  await look('opened', 'opened, stopped');
  expect(await page.locator('payee-only').getByText('This page has stopped checking by itself.').isVisible(), `${name}: it does not say that it has stopped`);

  if (pictures) {
    const sheet = await browser.newPage({ viewport: { width: 1560, height: 800 } });
    await sheet.setContent(
      `<body style="margin:20px;display:flex;flex-wrap:wrap;gap:20px;align-items:start;font:14px system-ui;background:${colorScheme === 'dark' ? '#0f1d2b;color:#fff' : '#f3f6f8'}">`
      + shots.map(([t, b]) => `<figure style="margin:0;width:360px">${t}<img style="display:block;width:100%" src="data:image/png;base64,${b.toString('base64')}"></figure>`).join(''),
    );
    await sheet.screenshot({ path: join(pictures, `button-states-${name}.png`), fullPage: true });
    await sheet.close();
  }
  await page.context().close();
}

/** What is easily broken. */
async function corners(browser: Browser, stage: Stage): Promise<void> {
  const { chain } = stage;
  const view = { viewport: { width: 390, height: 844 } };
  const inButton = (page: Page) => page.locator('payee-only');
  const focused = (page: Page): Promise<string> => page.evaluate(() => (document.activeElement?.shadowRoot?.activeElement ?? document.activeElement)?.className ?? '');

  // The keyboard alone.
  {
    const { page } = await open(browser, stage, view);
    const link = await order(page);
    await until(page, 'ready');
    await page.keyboard.press('Tab');
    for (let i = 0; i < 5 && !(await focused(page)).includes('press'); i++) await page.keyboard.press('Tab');
    expect((await focused(page)).includes('main'), 'keyboard: the press is not reached with Tab');
    if (pictures) await page.locator('.pay').screenshot({ path: join(pictures, 'button-focus.png') });
    await Promise.all([page.context().waitForEvent('page'), page.keyboard.press('Enter')]);
    await until(page, 'opened');
    expect((await focused(page)) === 'press', `keyboard: after the press the focus stands on "${await focused(page)}"`);
    chain.arrive(link, '5');
    await page.clock.runFor(6000);
    await until(page, 'arrived');
    expect((await focused(page)) === 'box', `keyboard: the focus is lost with the link, and stands on "${await focused(page)}"`);
    await page.context().close();
  }

  // A double press opens one page. A hidden page does not ask, and asks at once when it is seen. A removed one never asks.
  {
    const { page, asked } = await open(browser, stage, view);
    await order(page);
    await until(page, 'ready');
    const box = (await inButton(page).getByRole('link', { name: 'Pay from shielded ZEC' }).boundingBox())!;
    await page.evaluate(() => {
      const a = document.querySelector('payee-only')!.shadowRoot!.querySelector('a')!;
      a.click();
      a.click();
    });
    await page.waitForTimeout(500);
    expect(page.context().pages().length === 2, `a double press opens ${page.context().pages().length - 1} pages`);
    expect(box.height >= 44, 'the press is too low');
    const hide = (hidden: boolean): Promise<void> =>
      page.evaluate((h) => {
        Object.defineProperty(document, 'hidden', { value: h, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      }, hidden);
    await hide(true);
    const before = asked.length;
    await page.clock.runFor(120_000);
    expect(asked.length === before, 'a hidden page asks');
    await hide(false);
    await page.waitForTimeout(200);
    expect(asked.length === before + 1, 'a page that is seen again does not ask at once');
    const events = await page.evaluate(() => {
      const heard: string[] = [];
      document.addEventListener('payeeonly:state', (e) => heard.push((e as CustomEvent).detail.state));
      const e = document.querySelector('payee-only')!;
      const parent = e.parentElement!;
      e.remove();
      (window as any).back = () => parent.append(e);
      return heard.length;
    });
    const gone = asked.length;
    await page.clock.runFor(120_000);
    expect(asked.length === gone && events === 0, 'a button that was taken out of the page asks');
    await page.evaluate(() => (window as any).back());
    await until(page, 'opened');
    expect(asked.length === gone + 1, 'a button that was put back does not ask');
    await page.context().close();
  }

  // Two windows on one order. Nobody presses in the second one, and it stays in sight: it learns of the payment all the same.
  // And the way to pay goes away when its time is over.
  {
    const { page } = await open(browser, stage, view);
    const link = await order(page);
    await until(page, 'ready');
    chain.arrive(link, '5');
    await page.clock.runFor(62_000);
    await until(page, 'arrived').catch(() => problems.push('a button that nobody pressed still shows "ready" a minute after the money came'));
    chain.settle(link);
    await page.clock.runFor(16_000);
    await until(page, 'paid').catch(() => problems.push('a button that nobody pressed does not come to "paid"'));
    checks += 2;
    await page.goto(stage.base);
    await order(page);
    await until(page, 'ready');
    await page.clock.fastForward(23 * 3_600_000);
    await page.waitForTimeout(500); // the answer to the question of that minute
    stage.late = 25 * 3_600_000;
    await page.clock.fastForward(3_600_000 + 2000);
    await until(page, 'expired').catch(() => problems.push('the way to pay is still there after its time'));
    checks++;
    stage.late = 0;
    await page.context().close();
  }

  // What the page of a shop does to the element: it hides it, it sets a new function at each render, and it has sizes of its own.
  {
    const { page } = await open(browser, stage, view);
    await order(page);
    await until(page, 'ready');
    const seen = await page.evaluate(() => {
      const e = document.querySelector('payee-only')!;
      e.hidden = true;
      const hidden = e.checkVisibility();
      e.hidden = false;
      return [hidden, e.checkVisibility()];
    });
    expect(JSON.stringify(seen) === '[false,true]', `the hidden attribute: ${JSON.stringify(seen)}`);
    const renders = await page.evaluate(async () => {
      const e = document.querySelector('payee-only')!;
      let asked = 0;
      const told: string[] = [];
      const pause = (): Promise<void> => new Promise((r) => queueMicrotask(() => r()));
      const render = (state: 'open' | 'arrived'): void => void (e.check = async () => (asked++, { state, expired: false }));
      e.addEventListener('payeeonly:state', (x) => void (told.push(x.detail.state), told.length < 50 && render('open')));
      render('open');
      for (let i = 0; i < 20; i++) await pause();
      for (let i = 0; i < 20; i++) (render('open'), await pause());
      const before = [asked, e.state];
      render('arrived');
      e.refresh();
      for (let i = 0; i < 20; i++) await pause();
      return [...before, asked, e.state, told.length];
    });
    expect(JSON.stringify(renders) === JSON.stringify([1, 'ready', 2, 'arrived', 2]), `a function for each render: ${JSON.stringify(renders)}`);
    await page.context().close();
  }
  for (const [name, css] of [['a root of 62.5 %', 'html{font-size:62.5%} body{font-size:1.6rem}'], ['small text everywhere', '*{font:12px/1 serif}']] as const) {
    const { page } = await open(browser, stage, view);
    await page.route('**/orders/*', async (r) => {
      const answer = await r.fetch();
      const { 'content-security-policy': _, ...headers } = answer.headers();
      await r.fulfill({ response: answer, headers, body: (await answer.text()).replace('</style>', `${css}</style>`) });
    });
    await order(page);
    await until(page, 'ready');
    const low = (): Promise<number[]> => page.locator('payee-only').evaluate((e) => [...e.shadowRoot!.querySelectorAll('a, button')].filter((x) => x.checkVisibility()).map((x) => x.getBoundingClientRect().height).filter((h) => h < 44));
    const small = await low();
    await page.evaluate(() => document.querySelector('payee-only')!.shadowRoot!.querySelector('a')!.click());
    await until(page, 'opened');
    small.push(...(await low()));
    await page.route('**/status', (r) => r.fulfill({ json: { state: 'unread', expired: false } }));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await until(page, 'unread');
    small.push(...(await low()));
    expect(small.length === 0, `${name}: presses of ${small.join(', ')} px`);
    await page.context().close();
  }

  // Answers of a server that is not in order, and a page that changes what stands in the element.
  {
    const { page } = await open(browser, stage, view);
    await order(page);
    await until(page, 'ready');
    const ask = async (wanted: string, what: string): Promise<void> => {
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await until(page, wanted).catch(async () => problems.push(`${what}: ${await state(page)} and not ${wanted}`));
      checks++;
      expect((await waysToPay(page)) === 0, `${what}: there is a way to pay`);
    };
    stage.expected = [/status of 4|ERR_FAILED|ERR_ABORTED|Failed to load|must be an address of this site/];
    for (const [answer, wanted, what] of [
      [{ body: '<html>' }, 'unread', 'no JSON'], [{ json: { state: 'PAID', expired: false } }, 'unread', 'an unknown state'], [{ json: { state: 'paid' } }, 'unread', 'no word about the time'],
      [{ body: `{"state":"paid","expired":false,"x":"${'x'.repeat(5000)}"}` }, 'unread', 'a long answer'], [{ status: 404 }, 'unreachable', 'not found'],
      [{ status: 302, headers: { location: '/orders/x' } }, 'unreachable', 'a detour'],
    ] as const) {
      await page.route('**/status', (r) => r.fulfill(answer as never));
      await ask(wanted, what);
      await page.unroute('**/status');
    }
    await page.route('**/status', (r) => r.abort());
    await ask('unreachable', 'no network');
    await page.unroute('**/status');

    const plain = async (what: string, change: () => void): Promise<void> => {
      await page.evaluate(change);
      await page.waitForTimeout(50);
      const shown = await page.evaluate(() => {
        const e = document.querySelector('payee-only')!;
        return [e.querySelector('a')!.checkVisibility(), (e.shadowRoot!.querySelector('.box') as HTMLElement).checkVisibility()];
      });
      expect(shown[0] === true && shown[1] === false, `${what}: the plain link is not left alone (${shown})`);
    };
    await page.evaluate(() => ((window as any).link = document.querySelector<HTMLAnchorElement>('payee-only a')!.href));
    await plain('a javascript: link', () => void (document.querySelector<HTMLAnchorElement>('payee-only a')!.href = 'javascript:alert(1)'));
    await plain('a link that is no pay link', () => void (document.querySelector<HTMLAnchorElement>('payee-only a')!.href = 'https://shop.example/help'));
    await page.evaluate(() => void (document.querySelector<HTMLAnchorElement>('payee-only a')!.href = (window as any).link));
    await until(page, 'ready');
    await plain('a status of another site', () => document.querySelector('payee-only')!.setAttribute('status', 'https://other.example/status'));
    const heard = await page.evaluate(async () => {
      const e = document.querySelector('payee-only')!;
      const got: string[] = [];
      document.addEventListener('payeeonly:state', (x) => got.push((x as CustomEvent).detail.state));
      let answer: unknown = { state: 'open', expired: false };
      e.texts = { arrived: 'Là <b>arrivé</b>.' };
      e.setAttribute('text-paid', 'Payé.');
      e.check = async () => answer as never;
      const next = async (a: unknown): Promise<void> => {
        answer = a;
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise((r) => requestAnimationFrame(() => r(0)));
        got.push(e.shadowRoot!.querySelector('.what')?.textContent ?? '');
      };
      await new Promise((r) => requestAnimationFrame(() => r(0)));
      await next({ state: 'arrived', expired: false });
      await next({ state: 'paid', expired: false });
      return got;
    });
    expect(JSON.stringify(heard) === JSON.stringify(['ready', 'arrived', 'Là <b>arrivé</b>.', 'paid', 'Payé.']), `check, texts and events: ${JSON.stringify(heard)}`);
    stage.expected = [];
    await page.context().close();
  }

  // Large text, from right to left, forced colours, in a narrow window; a style of the page that reaches for everything.
  {
    for (const [name, options, change] of [
      ['text-200', {}, () => void (document.documentElement.style.fontSize = '200%')],
      ['rtl', {}, () => void (document.documentElement.dir = 'rtl')],
      ['forced-colors', { forcedColors: 'active', reducedMotion: 'reduce' }, () => {}],
      ['own-look', {}, () => {
        const s = (document.querySelector('payee-only') as HTMLElement).style;
        for (const [k, v] of [['background', '#14532d'], ['ink', '#f0fdf4'], ['radius', '999px'], ['font', 'Georgia, serif']] as const) s.setProperty(`--payee-only-${k}`, v);
      }],
    ] as const) {
      const { page } = await open(browser, stage, { viewport: { width: 320, height: 800 }, ...(options as BrowserContextOptions) });
      const link = await order(page);
      await until(page, 'ready');
      await page.evaluate(change);
      for (const wanted of ['ready', 'arrived']) {
        if (wanted === 'arrived') chain.arrive(link, '5');
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        await until(page, wanted);
        expect((await overflow(page)) <= 0, `${name}, ${wanted}: ${await overflow(page)} px too wide`);
        if (pictures) await page.locator('.pay').screenshot({ path: join(pictures, `button-${name}-${wanted}.png`) });
      }
      await page.context().close();
    }
  }

  // Without a script, and with a script that does not load: the link stands there and can be used.
  for (const javaScriptEnabled of [false, true]) {
    const { page } = await open(browser, stage, { ...view, javaScriptEnabled });
    stage.expected = [/ERR_FAILED/];
    await page.route('**/payee-only-button.js', (r) => r.abort());
    await page.getByRole('button', { name: 'Order: sticker sheet' }).click();
    const a = page.getByRole('link', { name: 'Pay from shielded ZEC' });
    expect(((await a.getAttribute('href')) ?? '').startsWith(`${payOrigin}/pay#v1.`), 'without the script there is no link');
    expect((await page.locator('noscript p').isVisible()) === !javaScriptEnabled, 'the words for a page without a script');
    if (pictures && !javaScriptEnabled) await page.screenshot({ path: join(pictures, 'storefront-no-script-390.png'), fullPage: true });
    stage.expected = [];
    await page.context().close();
  }
}

const browser = await chromium.launch({ channel: 'chrome' });
try {
  const part = async (name: string, work: (stage: Stage) => Promise<void>): Promise<void> => {
    const stage = await newStage(name);
    await work(stage).catch((e) => problems.push(`${name}: ${e instanceof Error ? e.stack : e}`));
    stage.close();
  };
  await Promise.all([
    ...[320, 390, 1440].flatMap((width) => (['light', 'dark'] as const).map((scheme) => part(`${width}-${scheme}`, (stage) => walk(browser, stage, width, scheme)))),
    part('corners', (stage) => corners(browser, stage)),
  ]);
} finally {
  await browser.close();
  payPage.closeAllConnections();
  payPage.close();
  rmSync(scratch, { recursive: true, force: true });
}
for (const p of problems) console.error(p);
console.log(problems.length ? `${problems.length} problems in ${checks} checks` : `${checks} checks, all well`);
process.exit(problems.length ? 1 : 0);
