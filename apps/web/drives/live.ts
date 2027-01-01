// Drives the page with live data in Chrome. `tsx drives/live.ts <part> [name or width …]` runs one part.
// Over its states on /_states: list, axe, narrow (drives/receipt.ts says what they look at), and
//   motion    with reduced motion nothing goes on moving
//   widths    from the narrowest phone to a wide window nothing leaves its tile
//   points    the words beside every point stay in the window, and a finger, a pointer and the keyboard get the value they mean
// On /live itself, with the real services:
//   real      every number comes, all payments pass, nothing shifts on the way, and it stays readable with the keyboard
//             alone; a picture at each width goes into the folder of `--out`. A node that says "too many" or "not you" is named and
//             counted: another one has to answer then, and everything still has to be there
//   late      the bridge gives no answer at first: nothing moves when it does
import { resolve } from 'node:path';
import { BRIDGE } from '@payeeonly/session';
import { PAGES } from '../src/pages.ts';
import { SERVICES } from '../src/services.ts';
import { DESKTOP, PHONE, TABLET, shot } from './harness.ts';
import { axe, moving, out, run, see, sideways, statesOf, viewsOf } from './part.ts';

const { each, parts } = statesOf('live');

/** The hosts that /live may ask. */
const ASKED = new Set((PAGES.find((p) => p.name === 'live')?.services ?? []).flatMap((name) => SERVICES[name]).map((o) => new URL(o).host));
/** The host that refused, when this is a refusal of one of them: 403 or 429, and nothing else. Blockchair alone says 402 when
 *  the free requests of a visitor are used up. */
function refusedBy(problem: string): string | null {
  const [, status, url = ''] = /^console: Failed to load resource: the server responded with a status of (\d+) .*\(from (.+)\)$/.exec(problem) ?? [];
  if (!URL.canParse(url)) return null;
  const { host } = new URL(url);
  const refusals = host === 'api.blockchair.com' ? ['402', '403', '429'] : ['403', '429'];
  return ASKED.has(host) && refusals.includes(status ?? '') ? host : null;
}
/** NEAR can skip a height. A node answers with 422 and this cause then, and the page asks for the next one (session, browser/near.ts). */
const skipped = (body: string): boolean => /"name":\s*"UNKNOWN_BLOCK"/.test(body);
/** More than this is no visit any more: a reading that runs in circles. */
const MOST_REQUESTS = 200;

await run({
  ...parts,

  async motion(open) {
    await each(open, [{ ...PHONE, reducedMotion: true }], async (page, name) => see(`what moves in ${name}`, await moving(page), 0));
  },

  async widths(open) {
    const all = [320, 360, 390, 480, 640, 768, 900, 960, 1000, 1024, 1060, 1100, 1180, 1280, 1440, 1920].map((width) => ({ width, height: 900 }));
    await each(open, all, async (page, name, { width }) => {
      see(`${name} scrolls sideways at ${width}`, await sideways(page), 0);
      const outside = await page.$$eval('.tile', (tiles) =>
        tiles.flatMap((tile) => {
          const { left, right } = tile.getBoundingClientRect();
          const parts = [...tile.querySelectorAll('table, td, th, p, a, .plot')].map((e) => ({ e, r: e.getBoundingClientRect() })).filter(({ r }) => r.width > 0);
          return parts.filter(({ r }) => r.left < left + 8 || r.right > right - 8).map(({ e }) => `${e.tagName} ${(e.textContent ?? '').slice(0, 30)}`);
        }),
      );
      see(`${name}: what leaves its tile at ${width}`, outside.slice(0, 3), []);
      const names = await page.$$eval('.plot-across, .plot-up', (axes) =>
        axes.flatMap((axis) => {
          const boxes = [...axis.querySelectorAll('text')].map((t) => ({ text: t.textContent, r: t.getBoundingClientRect() })).filter(({ r }) => r.width > 0);
          return boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => a.r.left < b.r.right + 2 && b.r.left < a.r.right + 2 && a.r.top < b.r.bottom && b.r.top < a.r.bottom).map((b) => `${a.text} on ${b.text}`));
        }),
      );
      see(`${name}: names of an axis over each other at ${width}`, names, []);
    });
  },

  async points(open) {
    for (const view of viewsOf([{ width: 320, height: 800 }, PHONE, { width: 600, height: 900 }, TABLET, DESKTOP])) {
      const { page } = await open('/_states#live/all', view);
      const cdp = await page.context().newCDPSession(page);
      for (const [name, step] of [['.plot-low', 1], ['.plot-high', 7]] as const) {
        const field = page.locator(`${name} .plot-field`);
        const said = page.locator(`${name} .plot-said`);
        await field.scrollIntoViewIfNeeded();
        await field.focus();
        const found = await field.evaluate(async (e, by) => {
          const out: string[] = [];
          const press = (key: string): boolean => e.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
          press('Home');
          for (let i = 0; i < Number(e.getAttribute('aria-valuemax')); i++) {
            await new Promise((done) => requestAnimationFrame(done));
            const box = e.querySelector('.plot-said')?.getBoundingClientRect();
            const wide = document.documentElement.clientWidth;
            if (i % by === 0 && (!box || box.left < 0 || box.right > wide || document.documentElement.scrollWidth > wide)) out.push(`${i}: ${Math.round(box?.left ?? 0)} to ${Math.round(box?.right ?? 0)}`);
            press('ArrowRight');
          }
          return out;
        }, step);
        see(`${name}: words outside the window at ${view.width}`, found, []);
        await field.blur();
        const { x, y, width, height } = (await field.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
        const heard: Array<string | null> = [];
        const last = await field.getAttribute('aria-valuetext');
        for (const part of [0.25, 0.45, 0.6]) {
          await cdp.send('Input.synthesizeTapGesture', { x: x + width * part, y: y + height * 0.7, gestureSourceType: 'touch' });
          heard.push((await said.count()) === 1 ? await said.textContent() : null);
        }
        see(`${name}: three taps say three other values than the last at ${view.width}`, [new Set(heard).size, heard.includes(null), heard.includes(last)], [3, false, false]);
      }
      await page.context().close();
    }
  },

  async late(open) {
    for (const view of viewsOf([PHONE, TABLET, DESKTOP])) {
      const { page } = await open('/terms', view);
      let silent = true;
      await page.route(`${BRIDGE.rpc}/**`, (route) => (silent ? route.abort() : route.continue()));
      await page.addInitScript(`window.shifted = []; new PerformanceObserver((l) => l.getEntries().forEach((e) => e.value > 0.0005 && window.shifted.push(e.value.toFixed(4) + e.sources.map((s) => ' ' + s.node?.className)))).observe({ type: 'layout-shift' });`);
      await page.goto(new URL('/live', page.url()).href);
      await page.getByText('No number from NEAR yet.').waitFor({ timeout: 30_000 });
      silent = false;
      // The node itself may say "too many" for a while. It is asked again until it answers.
      await page.locator('.curve').waitFor({ timeout: 240_000 });
      await page.waitForTimeout(500);
      see(`what shifted at ${view.width}`, await page.evaluate(() => (window as unknown as { shifted: string[] }).shifted), []);
      await page.context().close();
    }
  },

  async real(open) {
    for (const [i, view] of viewsOf([PHONE, TABLET, DESKTOP]).entries()) {
      // The public nodes count how often somebody asks.
      if (i > 0) await new Promise((done) => setTimeout(done, 20_000));
      const { page, problems } = await open('/terms', view);
      const answers422: Array<Promise<string>> = [];
      page.on('response', (r) => void (r.status() === 422 && answers422.push(r.text())));
      await page.goto(new URL('/live', page.url()).href);
      await page.evaluate(() => {
        const w = window as unknown as { shifted: string[] };
        w.shifted = [];
        type Shift = PerformanceEntry & { value: number; sources: Array<{ node: Node | null }> };
        new PerformanceObserver((l) => (l.getEntries() as Shift[]).forEach((e) => e.value > 0.001 && w.shifted.push(`${e.value.toFixed(4)} ${e.sources.map((s) => (s.node as Element | null)?.className).join(', ')}`))).observe({ type: 'layout-shift' });
      });
      await page.getByText('Live, 4 of 4 pass').waitFor({ timeout: 60_000 });
      await page.locator('.curve').waitFor({ timeout: 60_000 });
      see(`services that are read at ${view.width}`, await page.locator('.stamp[data-live]').count(), 4);
      see(`what shifted at ${view.width}`, await page.evaluate(() => (window as unknown as { shifted: string[] }).shifted), []);
      see(`scrolls sideways at ${view.width}`, await sideways(page), 0);
      await shot(page, resolve(out, `live-${view.width}.png`));

      const points = page.getByRole('slider', { name: /by amount/ });
      await points.focus();
      await page.keyboard.press('Home');
      see(`the first point at ${view.width}`, await points.getAttribute('aria-valuetext'), 'About 0.0014 ZEC, 66 seconds');
      see(`it is said beside it at ${view.width}`, await page.locator('.plot-said').textContent(), 'About 0.0014 ZEC, 66 seconds');
      await page.keyboard.press('End');
      see(`scrolls sideways at the last point at ${view.width}`, await sideways(page), 0);
      await axe(page, `the page at ${view.width}`);
      see(`after all of that at ${view.width}`, [await page.getByText('Live, 4 of 4 pass').count(), await page.locator('.stamp[data-live]').count()], [1, 4]);
      const asked = problems.filter((p) => p.startsWith('other host: '));
      see(`${asked.length} requests at ${view.width} are at most ${MOST_REQUESTS}`, asked.length <= MOST_REQUESTS, true);
      const refusals = Map.groupBy(problems.flatMap((p) => refusedBy(p) ?? []), (host) => host);
      const without = await Promise.all(answers422);
      see(`every answer 422 at ${view.width} is a height without a block`, without.filter((body) => !skipped(body)), []);
      console.log(`${view.width}: ${asked.length} requests; refused: ${[...refusals].map(([host, all]) => `${host} ${all.length}`).join(', ') || 'none'}; heights without a block: ${without.length}`);
      const said422 = problems.filter((p) => p.includes('status of 422 ') && p.endsWith(`(from ${BRIDGE.rpc}/)`));
      see(`what the console says of them at ${view.width}`, said422.length, without.length);
      see(`problems at ${view.width}`, problems.filter((p) => !p.startsWith('other host: ') && refusedBy(p) === null && !said422.includes(p)), []);
      await page.context().close();
    }
  },
});
