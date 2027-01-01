// Drives the ground in Chrome. `tsx drives/ground.ts pages`: every page of dist as a host serves it (run the build before).
// `… site`: what the pages may ask, how one follows another, and a page whose scripts do not come. `… hooks`: the bench
// /_ground of the dev server. Without an argument all three, one after the other. A folder after `pages` or `site` is the build.
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Page } from 'playwright-core';
import { tagsOf } from '../scripts/built.ts';
import { PAGES, pageOf, type ServiceName } from '../src/pages.ts';
import { SERVICES } from '../src/services.ts';
import { DESKTOP, PHONE, devSite, distSite, inChrome, shot, type Open, type Site } from './harness.ts';

let wrong = 0;
function see(what: string, found: unknown, expected: unknown): void {
  const right = isDeepStrictEqual(found, expected);
  if (!right) wrong++;
  console.log(right ? `right  ${what}` : `WRONG  ${what}\n       found    ${JSON.stringify(found)}\n       expected ${JSON.stringify(expected)}`);
}
const rest = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
/** What happens on a page is recorded here a moment later. */
async function soon(is: () => boolean): Promise<boolean> {
  for (let i = 0; i < 40 && !is(); i++) await rest(50);
  return is();
}

/** Three at a time: one after the other takes too long, and all at once is more than a busy computer can do. */
async function each<T>(all: readonly T[], work: (one: T) => Promise<void>): Promise<void> {
  const waiting = [...all];
  const worker = async (): Promise<void> => {
    for (let one = waiting.shift(); one !== undefined; one = waiting.shift()) await work(one);
  };
  await Promise.all([worker(), worker(), worker()]);
}

/**
 * What the translation of a browser does with a page: every text gives way to two elements around its translation, also a
 * text that comes later. It leaves alone what stands under translate="no". The answer: how many texts it took.
 */
const translated = (tab: Page): Promise<number> =>
  tab.evaluate(() => {
    const take = (root: Node): number => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const texts: Text[] = [];
      while (walker.nextNode()) texts.push(walker.currentNode as Text);
      const taken = texts.filter((t) => t.data.trim() !== '' && t.parentElement?.translate && !t.parentElement.closest('font, script, style'));
      for (const t of taken) {
        const outer = document.createElement('font');
        outer.appendChild(document.createElement('font')).textContent = t.data;
        t.replaceWith(outer);
      }
      return taken.length;
    };
    new MutationObserver((changes) => changes.forEach((c) => c.addedNodes.forEach((n) => void (n.nodeName !== 'FONT' && take(n))))).observe(document.body, { childList: true, subtree: true });
    return take(document.body);
  });

/** React marks every element it has taken over. */
const hydrated = (tab: Page): Promise<unknown> => tab.waitForFunction(() => Object.keys(document.querySelector('#root > *') ?? {}).some((key) => key.startsWith('__reactFiber')));

/** Without a link this page takes an example into its address and loads itself anew, in the middle of a look at it. */
const addressOf = (path: string): string => (path === '/demo/pay' ? '/demo/pay#v1' : path);

async function pages(site: Site, open: Open): Promise<void> {
  await each(PAGES, async (page) => {
    const answer = await fetch(site.origin + page.path);
    const meta = tagsOf(await answer.text()).find((t) => t.attributes.get('http-equiv') === 'Content-Security-Policy');
    see(`${page.path} has one policy, in the document and in the header`, answer.headers.get('content-security-policy'), `${meta?.attributes.get('content')}; frame-ancestors 'none'`);

    for (const view of [PHONE, DESKTOP]) {
      const still = await open(page.path, { ...view, script: false });
      const before = await still.page.innerText('#root');
      see(`${page.path} at ${view.width}: text without JavaScript`, before.length > 0, true);
      see(`${page.path} at ${view.width}: a page with a session says that it needs JavaScript`, await still.page.locator('noscript > p').isVisible(), page.live);
      await still.page.context().close();

      // The stage of the landing page says what it shows at the moment once it moves (drives/stage.ts). Standing still it says all.
      const { page: tab, problems } = await open(addressOf(page.path), { ...view, reducedMotion: page.path === '/' });
      await hydrated(tab);
      see(`${page.path} at ${view.width}: the title`, await tab.title(), page.title);
      // The names in the picture are put in their places by its script, and hidden until then.
      await tab.evaluate(() => document.querySelectorAll<HTMLElement>('.path-label').forEach((e) => (e.style.visibility = 'hidden')));
      if (!page.live) see(`${page.path} at ${view.width}: the same text after hydration`, await tab.innerText('#root'), before);
      await rest(200);
      see(`${page.path} at ${view.width}: it has started, and nothing says otherwise`, await tab.locator('#late').count(), 0);
      // One page asks its services as soon as it is there. Whom it may ask is seen in `asking`.
      see(`${page.path} at ${view.width}: no problem`, page.name === 'live' ? problems.filter((p) => !p.startsWith('other host: ')) : problems, []);
      see(`${page.path} at ${view.width}: a browser may translate it, unless it has a session`, (await translated(tab)) > 0, !page.live);
      await tab.context().close();
    }
  });
  see('an unknown address is answered with 404', (await fetch(`${site.origin}/no/such/page`)).status, 404);
  const { page: lost, problems: about } = await open('/no/such/page');
  await hydrated(lost);
  await rest(200);
  see('an unknown address shows the page for it', await lost.title(), pageOf('404').title);
  see('an unknown address: the status is all that the browser complains about', about.map((p) => p.replace(/^.*status of (\d+).*$/, '$1')), ['404']);
  await lost.context().close();
}

const whole = async (site: Site, open: Open): Promise<void> => {
  await Promise.all([asking(site, open), ...[true, false].map((reducedMotion) => notStarted(site, open, reducedMotion))]);
  await fading(site, open);
};

/** From page to page the sheets fade into each other, and with reduced motion never. On a busy computer Chrome lets a fade be now and then. */
async function fading(site: Site, open: Open): Promise<void> {
  for (const reducedMotion of [false, true]) {
    const { page: tab } = await open('/', { ...DESKTOP, reducedMotion });
    await tab.addInitScript(() => addEventListener('pagereveal', (e) => {
      const moving = (): number => document.getAnimations().filter((a) => a.effect instanceof KeyframeEffect && a.effect.pseudoElement?.startsWith('::view-transition')).length;
      if (!e.viewTransition) return void Object.assign(window, { way: { fades: false, moving: 0 } });
      void e.viewTransition.ready.then(() => Object.assign(window, { way: { fades: true, moving: moving() } }), () => Object.assign(window, { way: { fades: false, moving: 0 } }));
    }));
    const without: string[] = [];
    const mixed: string[] = [];
    let from = pageOf('index');
    for (const page of [...PAGES, pageOf('index')]) {
      // A fade belongs to a way that a person goes, and not to an address typed anew.
      const to = addressOf(page.path);
      // Not at once: the answer to this call has to be back before its page goes.
      await tab.evaluate((path) => void setTimeout(() => location.assign(path), 50), to);
      await tab.waitForURL(site.origin + to);
      const way = await tab.waitForFunction(() => (window as unknown as { way?: { fades: boolean; moving: number } }).way);
      const { fades = false, moving = 0 } = (await way.jsonValue()) ?? {};
      if (!fades) without.push(page.path);
      if ((from.ground === 'clear' || page.ground === 'clear') && moving > 0) mixed.push(`${from.path} to ${page.path}`);
      from = page;
    }
    see('no way from or to a clear page shows a mixture of both grounds', mixed, []);
    if (reducedMotion) see('with reduced motion no way to another page fades', without.length, PAGES.length + 1);
    else see(`the ways to other pages fade${without.length > 0 ? `, but not to ${without.join(', ')}` : ''}`, without.length < 2, true);
    await tab.context().close();
  }
}

/** A page whose scripts do not come says so by itself. With reduced motion, too. */
async function notStarted(site: Site, open: Open, reducedMotion: boolean): Promise<void> {
  const how = `/pay without its scripts${reducedMotion ? ', reduced motion' : ''}`;
  const { page: tab } = await open('/404', { ...PHONE, reducedMotion });
  await tab.route(/\.js$/, (route) => route.abort());
  await tab.goto(`${site.origin}/pay`);
  const line = tab.getByText('This page has not started. Reload it.');
  await rest(8000);
  see(`${how}: it waits, a slow connection may still bring them`, await line.isVisible(), false);
  await rest(3000);
  see(`${how}: it says so after ten seconds`, await line.isVisible(), true);
  await tab.context().close();
}

/** Every page asks every service and a stranger. A request that the policy lets through is answered here: nothing leaves this computer. */
async function asking(site: Site, open: Open): Promise<void> {
  const stranger = 'https://example.com';
  await each(PAGES, async (page) => {
    const { page: tab, problems } = await open(addressOf(page.path));
    await tab.route((url) => url.origin !== site.origin, (route) => route.fulfill({ body: '', headers: { 'access-control-allow-origin': '*' } }));
    const answered = await tab.evaluate(
      async (origins) => {
        const results = await Promise.all(origins.map((o) => fetch(o).then(() => true, () => false)));
        return origins.filter((_, i) => results[i]);
      },
      [...Object.values(SERVICES).flat(), stranger],
    );
    const allowed = (Object.keys(SERVICES) as ServiceName[]).filter((s) => page.services.includes(s)).flatMap((s) => SERVICES[s]);
    see(`${page.path} can ask ${page.services.join(', ') || 'nobody'}, and no one else`, answered, allowed);
    see(`${page.path}: the refusal is recorded`, await soon(() => problems.includes(`policy: connect-src refuses ${stranger}/`)), true);
    await tab.context().close();
  });
}

async function hooks(site: Site, open: Open): Promise<void> {
  const { page: tab, problems } = await open('/_ground#one');
  const shows = (id: string, text: string): Promise<void> => tab.locator(`#${id}`, { hasText: new RegExp(`^${text}$`) }).waitFor();
  const press = (name: string): Promise<void> => tab.getByRole('button', { name }).click();
  const number = async (id: string): Promise<number> => Number(await tab.innerText(`#${id}`));
  /** The links of the sessions that run, how many were made, and whether one was started again. */
  const sessions = () =>
    tab.evaluate(() => {
      const all = window.bench.sessions;
      return { made: all.length, running: all.filter((s) => s.started > s.stopped).map((s) => s.link), again: all.filter((s) => s.started !== 1 || s.stopped > 1).length };
    });

  await shows('session', '#one');
  see('the world is made once', await tab.evaluate(() => window.bench.worlds), 1);
  see('one session for the link', await sessions(), { made: 1, running: ['#one'], again: 0 });
  await shows('requests', '0');
  const ticks = await number('ticks');
  await rest(300);
  see('the snapshot follows the session', (await number('ticks')) > ticks, true);

  const follows = async (): Promise<boolean> => {
    const before = await tab.innerText('#sentence');
    await rest(300);
    return (await tab.innerText('#sentence')) !== before;
  };
  see('a translation finds nothing on a page with a session', await translated(tab), 0);
  see('and a value inside a sentence follows the session', await follows(), true);

  await tab.evaluate(() => void (window.location.hash = '#two'));
  await shows('session', '#two');
  see('another link: the old session is stopped, a new one runs', await sessions(), { made: 2, running: ['#two'], again: 0 });
  await tab.evaluate(() => void (window.location.hash = '#one'));
  await shows('session', '#one');
  see('back to the first link: a new session, not the stopped one', await sessions(), { made: 3, running: ['#one'], again: 0 });

  await press('Session wanted or not');
  await shows('session', 'nothing yet');
  see('no session is wanted: nothing runs', await sessions(), { made: 3, running: [], again: 0 });
  await press('Session wanted or not');
  await shows('session', '#one');
  see('it is wanted again: a new session', await sessions(), { made: 4, running: ['#one'], again: 0 });
  await press('Sessions there or gone');
  see('the part of the page is gone: nothing runs', await sessions(), { made: 4, running: [], again: 0 });
  await press('Sessions there or gone');
  await shows('session', '#one');
  see('it comes back, StrictMode runs the effect twice: one session runs', await sessions(), { made: 6, running: ['#one'], again: 0 });
  see('nothing was ever shown of another link or of a stopped session', await tab.evaluate(() => window.bench.strangers), 0);

  const turn = (state: 'hidden' | 'visible'): Promise<number> =>
    tab.evaluate((next) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => next });
      document.dispatchEvent(new Event('visibilitychange'));
      return Date.now();
    }, state);
  await turn('hidden');
  await rest(300);
  const asleep = await number('now');
  await rest(700);
  see('a hidden page does not look at the clock', await number('now'), asleep);
  const woke = await turn('visible');
  see('a page that is seen again has the right time at once', Math.abs((await number('now')) - woke) < 150, true);
  await tab.evaluate(() => window.bench.control?.advance(3_600_000));
  await rest(400);
  const ahead = (await number('now')) - (await tab.evaluate(() => Date.now()));
  see('the time is the time of the simulation, one hour ahead', Math.abs(ahead - 3_600_000) < 400, true);

  const said = (): Promise<string[]> => tab.locator('[aria-live] > p').allTextContents();
  see('one live region', await tab.locator('[aria-live]').count(), 1);
  // The part of the page with this sentence came twice, and StrictMode ran its effect twice each time.
  see('a sentence is announced once each time it appears', await said(), ['The sessions are there.', 'The sessions are there.']);
  await press('Say it or be quiet');
  await rest(300);
  see('another sentence is added', await said(), ['The sessions are there.', 'The sessions are there.', 'The same sentence.']);
  await press('Say it or be quiet');
  await press('Say it or be quiet');
  await rest(300);
  see('the same sentence is announced again, and no more than three are kept', await said(), ['The sessions are there.', 'The same sentence.', 'The same sentence.']);
  see('no problem on the bench', problems, []);
  await tab.evaluate(() => document.querySelectorAll('[translate]').forEach((e) => e.removeAttribute('translate')));
  see('without the mark a translation takes the texts', (await translated(tab)) > 0, true);
  see('and the page stands still: this is what the mark is for', await follows(), false);
  await tab.context().close();

  see('an address that is no address is answered with 404', (await fetch(`${site.origin}//`)).status, 404);

  for (const how of ['throws', 'rejects']) {
    const { page: broken } = await open(`/_ground?make=${how}&page=pay`);
    const text = "This page has stopped working.\nIf you were paying, look at the wallet's activity before you pay again. This browser remembers the payment and shows it after a reload.\nReload the page\nGo to the start page";
    const seen = async (): Promise<string> => (await broken.locator('main:has([role=alert])').innerText()).replace(/\n+/g, '\n');
    see(`make ${how}: the page says so, and nothing of the error`, await seen(), text);
    see(`make ${how}: it was asked once`, await broken.evaluate(() => window.bench.worlds), 1);
    await Promise.all([broken.waitForEvent('load'), broken.getByRole('button', { name: 'Reload the page' }).click()]);
    see(`make ${how}: the button loads the page again`, await seen(), text);
    await broken.context().close();

    const { page: part } = await open(`/_ground?make=${how}&part`);
    see(`make ${how}, for one part of a page: that part says so`, await part.innerText('#failed'), 'This part could not be loaded.');
    see(`make ${how}, for one part of a page: the rest stays`, [await part.locator('#beside').isVisible(), await part.getByRole('alert').count()], [true, 0]);
    await part.context().close();
  }
  await longPicture(open);
}

/** A page of 19000 pixels, every thousand in a colour of its own: the pictures of it show all of them, in their order. */
async function longPicture(open: Open): Promise<void> {
  const { page: tab } = await open('/_ground', PHONE);
  const folder = mkdtempSync(join(tmpdir(), 'payeeonly-shot-'));
  try {
    await tab.evaluate(() => document.body.replaceChildren(...Array.from({ length: 19 }, (_, i) => Object.assign(document.createElement('div'), { style: `height: 1000px; background: rgb(${i} 0 0)` }))));
    await shot(tab, join(folder, 'long.png'));
    const pictures = readdirSync(folder).sort((a, b) => a.length - b.length || a.localeCompare(b)).map((name) => readFileSync(join(folder, name), 'base64'));
    const colours = await tab.evaluate(async (all) => {
      const found: Array<number | undefined> = [];
      for (const one of all) {
        const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${one}`)).blob());
        const sheet = new OffscreenCanvas(1, picture.height).getContext('2d');
        sheet?.drawImage(picture, 0, 0);
        for (let y = 1000; y < picture.height; y += 2000) found.push(sheet?.getImageData(0, y, 1, 1).data[0]);
      }
      return found;
    }, pictures);
    see('the pictures of a long page show all of it', colours, Array.from({ length: 19 }, (_, i) => i));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  await tab.context().close();
}

const [, , part, folder] = process.argv;
for (const [name, where, drive] of [['pages', () => distSite(folder), pages], ['site', () => distSite(folder), whole], ['hooks', devSite, hooks]] as const) {
  if (part && part !== name) continue;
  const site = await where();
  try {
    await inChrome(site, (open) => drive(site, open));
  } finally {
    await site.close();
  }
}
console.log(wrong === 0 ? 'The ground holds.' : `${wrong} things are wrong.`);
process.exitCode = wrong === 0 ? 0 : 1;
