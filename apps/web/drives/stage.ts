// Drives the first four scenes of the landing page in Chrome, always a finished build, whose folder follows `--dist`.
// `tsx drives/stage.ts <part> [width …]` runs one part:
//   places    at each width, at the places where somebody stops: no line is cut by the edge or by the window, none lies over another,
//             nothing goes sideways or shifts, and in a narrow head the edge halts beside the buttons
//   names     the first scene in every height of a window: no line over another, each at a distance from the next, and in a wide window
//             none so near to the dome that it tears a hole into its outline
//   low       on a phone that is held sideways the head is there, and its buttons answer a tap
//   still     the same for the page that does not move
//   under     what is drawn behind a line of text
//   reader    wheel, keys, jumps and other sizes come back to the same picture, nothing runs at rest, and the pause holds
//   keep      another size, a turn, paper, a reload and the way back leave the reader at the same line
//   large     letters of one and a half and of twice the size: nothing cut, nothing one over another, moving and still
//   film      nothing is drawn under the film, and the first scene draws no more often than it has to
//   head      over both grounds: the focus, the pointer, the press, the menu
//   failures  no script, no graphics unit, a lost one, and paper: the still page, whole
//   twice     mounted and taken away, in one task and many times
//   frames    an even scroll through all of it, in pictures a second
//   axe       no finding of axe-core in any scene, moving and still
import type { Page } from 'playwright-core';
import { DESKTOP, GRAPHICS, PHONE, TABLET, type Open, type View } from './harness.ts';
import { axe, run, see, sideways, viewsOf, type Parts } from './part.ts';

const SIZES: readonly View[] = ([[1440, 900], [1920, 1080], [1280, 720], [1024, 768], [768, 1024], [390, 844], [390, 664], [320, 640], [1366, 650], [720, 560], [660, 800], [480, 800], [960, 600], [844, 390], [932, 430]] as const).map(([width, height]) => ({ width, height }));
/** A place: a number of windows, or s, c, q and a number of windows from the top of the second, third, fourth scene. */
const PLACES = ['0', '0.15', '0.3', '0.45', 's0', 's0.15', 'c0.05', 'c0.12', 'c0.36', 'q0', 'q0.3', 'q0.6', 'q0.9', 'q1.15'];

const go = (page: Page, place: string): Promise<void> =>
  page.evaluate((p) => {
    const scene = { s: 'shielded', c: 'crossing', q: 'checks' }[p[0] ?? ''];
    const top = scene ? (document.querySelector(`[data-scene=${scene}]`) as Element).getBoundingClientRect().top + scrollY : 0;
    scrollTo(0, top + Number(scene ? p.slice(1) : p) * innerHeight);
  }, place);
const lives = (page: Page): Promise<boolean> => page.evaluate(() => (document.querySelector('.stage') as Element).hasAttribute('data-live'));
const comes = (page: Page): Promise<unknown> => page.waitForSelector('.stage[data-live]', { state: 'attached', timeout: 15_000 });
/** Counts what is drawn and adds up what shifts. */
const COUNT = `window.draws = 0; window.shifted = 0;
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.shifted += e.value; }).observe({ type: 'layout-shift', buffered: true });
  { const draw = WebGLRenderingContext.prototype.drawArrays; WebGLRenderingContext.prototype.drawArrays = function (...a) { window.draws++; draw.apply(this, a); }; }`;
const number = (page: Page, name: 'draws' | 'shifted'): Promise<number> => page.evaluate((n) => (window as unknown as Record<string, number>)[n] as number, name);
/** The page with something that has to be there before it. */
async function stageAt(open: Open, view: View, before?: (page: Page) => Promise<unknown>): Promise<Awaited<ReturnType<Open>>> {
  const opened = await open('/terms', view);
  await opened.page.addInitScript(COUNT);
  await before?.(opened.page);
  await opened.page.goto(new URL('/', opened.page.url()).href);
  await opened.page.evaluate(() => document.fonts.ready.then(() => undefined));
  return opened;
}
/** What moves without the hand comes to an end in this time. */
const settle = (page: Page): Promise<void> => page.waitForTimeout(700);

/** The lines of text in the window: cut by its sides or by the edge, or one over another. */
const look = (page: Page, place: string): Promise<string[]> =>
  page.evaluate((at) => {
    const faults: string[] = [];
    const stage = document.querySelector('.stage') as HTMLElement;
    const moves = stage.hasAttribute('data-live');
    const lines: Array<{ text: string; box: DOMRect }> = [];
    const margin = innerWidth - (stage.querySelector('h1') as Element).getBoundingClientRect().left;
    const request = (stage.querySelector('.stage-request') as Element).getBoundingClientRect();
    const second = stage.querySelector('.stage-second') as HTMLElement;
    const walk = document.createTreeWalker(stage, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const parent = node.parentElement as HTMLElement;
      const text = (node.textContent ?? '').trim().slice(0, 24);
      if (!text || parent.closest('.stage-signs, .sr-only, .stage-points, .stage-over, svg') || !parent.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const side = parent.closest<HTMLElement>('[data-side]');
      const clip = side ? getComputedStyle(side).clipPath : 'none';
      if (clip === 'inset(50%)') continue;
      const corners = [...clip.matchAll(/(-?[\d.]+)px (-?[\d.]+)px/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
      /** Whether the edge has taken this place away. */
      const away = (x: number, y: number): boolean => {
        if (clip === 'none' || !side) return false;
        const box = side.getBoundingClientRect();
        const [a, , c, d] = corners;
        const edge = moves && a && c && d ? a[0] + ((d[0] - a[0]) * (y - box.top)) / c[1] : (side.querySelector('.stage-edge') as Element).getBoundingClientRect().left - box.left - 0.4 * (y - box.top);
        return side.dataset['side'] === 'clear' ? x - box.left < edge : x - box.left > edge;
      };
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const box of range.getClientRects()) {
        if (box.bottom < 0 || box.top > innerHeight || box.width < 2) continue;
        const pad = box.height > 60 ? box.height * 0.3 : Math.min(4, box.height * 0.2);
        const cut = [[box.left, box.top + pad], [box.right, box.top + pad], [box.left, box.bottom - pad], [box.right, box.bottom - pad]].map(([x, y]) => away(x as number, y as number));
        if (cut.every(Boolean)) continue;
        // The edge runs through the figure of the third scene. On its way out of the first it wipes the request and shows the second.
        const wiped = moves && ((parent.closest('.stage-shielded') && at.startsWith('0')) || (parent.closest('.stage-request') && Number(at) >= 0.25));
        if (cut.some(Boolean) && !parent.closest('.stage-amount') && !wiped) faults.push(`cut by the edge: ${text}`);
        if (parent.closest('.stage-request') && !parent.closest('.stage-asked') && [box.top + pad, box.bottom - pad].some((y) => box.left < request.left + second.offsetLeft + second.offsetWidth - 0.4 * (y - request.top))) faults.push(`over the second stroke: ${text}`);
        if (box.left < -1 || box.right > margin + Math.max(4, box.height * 0.05)) faults.push(`over the margin: ${text}`);
        lines.push({ text, box });
      }
    }
    const ink = (b: DOMRect): readonly [number, number] => [b.top + b.height * 0.22, b.bottom - b.height * 0.22];
    lines.forEach((a, i) =>
      lines.slice(i + 1).forEach((b) => {
        const [p, q] = [ink(a.box), ink(b.box)];
        if (a.text !== b.text && a.box.left < b.box.right - 1 && b.box.left < a.box.right - 1 && p[0] < q[1] && q[0] < p[1]) faults.push(`${a.text} over ${b.text}`);
      }),
    );
    return [...new Set(faults)];
  }, place);

/** The buttons and links of the head that the edge goes through. */
const cutInHead = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const over = document.querySelector<HTMLElement>('.stage > .stage-over .frame-head') as HTMLElement;
    const corners = [...over.style.clipPath.matchAll(/(-?[\d.]+)px (-?[\d.]+)px/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
    const [a, , c, d] = corners;
    if (!a || !c || !d) return [];
    const edge = (y: number): number => a[0] + ((d[0] - a[0]) * y) / c[1];
    return [...document.querySelectorAll<HTMLElement>('.frame > .frame-head a, .frame > .frame-head button')]
      .map((e) => ({ name: (e.textContent ?? '').trim(), box: e.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && edge(box.top) > box.left + 1 && edge(box.bottom) < box.right - 1)
      .map(({ name }) => name);
  });

async function atPlaces(open: Open, still: boolean): Promise<void> {
  for (const view of viewsOf(SIZES)) {
    const { page, problems } = await stageAt(open, { ...view, reducedMotion: still });
    const size = `${view.width} by ${view.height}`;
    const moves = !still && view.height >= 560 && (view.width >= 960 || view.width / view.height <= 1.1);
    if (moves) await comes(page);
    else await settle(page);
    see(`${size}: it moves`, await lives(page), moves);
    for (const place of moves ? PLACES : [...PLACES, '0.5', '1.5', 'q1.5', 'q2', 'q3']) {
      await go(page, place);
      await page.waitForTimeout(moves ? 420 : 120);
      see(`${size} at ${place}`, await look(page, place), []);
      if (moves && view.width < 960 && ['0', 'c0.05', 'c0.12'].includes(place)) see(`${size} at ${place}: the edge goes through`, await cutInHead(page), []);
    }
    if (moves) {
      const asked = await page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name).filter((n) => n.includes('/stills/')));
      see(`${size}: the moving page loads no still picture`, asked, []);
    }
    see(`${size}: sideways`, await sideways(page), 0);
    see(`${size}: nothing shifts`, (await number(page, 'shifted')) < 0.005, true);
    see(`${size}: the console`, problems, []);
    console.log(`${size}: ${moves ? 'moving' : 'still'}, shifted ${(await number(page, 'shifted')).toFixed(4)}`);
    await page.context().close();
  }
}

/** What is drawn behind the lines of these texts: the largest share of a line whose pixels are far from its ground. */
async function behind(page: Page, query: string): Promise<{ share: number; text: string; lines: number }> {
  const lines = await page.evaluate((q) => {
    const found: Array<{ text: string; x: number; y: number; w: number; h: number }> = [];
    for (const root of document.querySelectorAll<HTMLElement>(q)) {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const parent = node.parentElement as HTMLElement;
        if (!node.textContent?.trim() || parent.closest('.example-tag, .sr-only, .button, .stage-address') || !parent.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const { top, bottom, left, width, height } of range.getClientRects()) {
          const pad = height * 0.2;
          if (top > 76 && bottom < innerHeight && width > 2) found.push({ text: node.textContent.trim().slice(0, 24), x: left, y: top + pad, w: width, h: height - 2 * pad });
        }
      }
      for (const e of [root, ...root.querySelectorAll<HTMLElement>('*')]) e.style.visibility = 'hidden';
    }
    return found;
  }, query);
  const picture = (await page.screenshot({ scale: 'css' })).toString('base64');
  const worst = await page.evaluate(
    async ([data, all, q]) => {
      for (const root of document.querySelectorAll<HTMLElement>(q)) for (const e of [root, ...root.querySelectorAll<HTMLElement>('*')]) e.style.visibility = '';
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (x) => x.charCodeAt(0))]));
      const sheet = new OffscreenCanvas(image.width, image.height).getContext('2d') as OffscreenCanvasRenderingContext2D;
      sheet.drawImage(image, 0, 0);
      let worst = { share: 0, text: '' };
      for (const { text, x, y, w, h } of all) {
        const { data: pixels } = sheet.getImageData(x, y, Math.max(1, w), Math.max(1, h));
        const light: number[] = [];
        for (let i = 0; i < pixels.length; i += 4) light.push((pixels[i] as number) * 0.3 + (pixels[i + 1] as number) * 0.6 + (pixels[i + 2] as number) * 0.1);
        const ground = [...light].sort((a, b) => a - b)[light.length >> 1] as number;
        const share = light.filter((v) => Math.abs(v - ground) > 40).length / light.length;
        if (share > worst.share) worst = { share, text };
      }
      return worst;
    },
    [picture, lines, query] as const,
  );
  return { ...worst, lines: lines.length };
}

/** The largest difference of one pixel between two pictures, of 255. */
const apart = (page: Page, a: Buffer, b: Buffer): Promise<number> =>
  a.equals(b)
    ? Promise.resolve(0)
    : page.evaluate(
        async (both) => {
          const [x, y] = await Promise.all(
            both.map(async (data) => {
              const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]));
              const sheet = new OffscreenCanvas(image.width, image.height).getContext('2d') as OffscreenCanvasRenderingContext2D;
              sheet.drawImage(image, 0, 0);
              return sheet.getImageData(0, 0, image.width, image.height).data;
            }),
          );
          return (x as Uint8ClampedArray).reduce((most, v, i) => Math.max(most, Math.abs(v - ((y as Uint8ClampedArray)[i] as number))), 0);
        },
        [a.toString('base64'), b.toString('base64')],
      );
/** The still page, with every text of it. */
const isStill = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const stage = document.querySelector('.stage') as HTMLElement;
    return !stage.hasAttribute('data-live') && getComputedStyle(stage.querySelector('.stage-sky') as Element).display === 'none' && [...stage.querySelectorAll('h1, h2, li, dt, dd, .stage-lead')].filter((e) => !e.closest('.head-over')).every((e) => e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }));
  });
const stillsOf = (page: Page): Promise<number> => page.evaluate(() => performance.getEntriesByType('resource').filter((e) => e.name.includes('/stills/')).length);

/** What the button says, in the words that a reader hears. */
const nameOf = (page: Page): Promise<string> => page.locator('[data-pause]').evaluate((e) => (e.textContent ?? '').trim());

/** Where a part stands in the window. */
const topOf = (page: Page, query: string): Promise<number> => page.evaluate((q) => (document.querySelector(q) as Element).getBoundingClientRect().top, query);
/** The middle of something that is pressed, as a place in the window: whatever lies there takes the press. */
const middle = (page: Page, query: string): Promise<[number, number]> => page.locator(query).evaluate((e) => { const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; });
const letters = async (page: Page, size: number): Promise<void> => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.setFontSizes', { fontSizes: { standard: size, fixed: Math.round(size * 0.8125) } });
};

const PARTS: Parts = {
  places: (open) => atPlaces(open, false),
  still: (open) => atPlaces(open, true),

  async names(open) {
    const row = (from: number, to: number): number[] => Array.from({ length: (to - from) / 20 + 1 }, (_, i) => from + 20 * i);
    for (const [widths, heights] of [[[360, 375, 390, 393, 402, 412, 430], row(560, 920)], [[1024, 1280, 1366, 1440, 1536, 1680, 1920], row(560, 1080)]] as const) {
      for (const { width } of viewsOf(widths.map((width) => ({ width, height: 900 })))) {
        const { page } = await stageAt(open, { width, height: heights.at(-1) as number });
        await comes(page);
        const at: string[] = [];
        for (const height of heights) {
          await page.setViewportSize({ width, height });
          await page.waitForTimeout(250);
          const faults = await look(page, '0');
          const near = await page.evaluate(() => {
            const name = document.querySelector('.stage-promise .stage-name') as HTMLElement;
            if (!name.checkVisibility()) return null;
            const it = name.getBoundingClientRect();
            const others = [...document.querySelectorAll('.stage-promise .stage-ways > *, .stage-promise .stage-real > *, .stage-promise .stage-pause')].filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect());
            return Math.min(...others.filter((b) => b.left < it.right && it.left < b.right).map((b) => (b.top < it.top ? it.top - b.bottom : b.top - it.bottom)), Infinity);
          });
          const dome = await page.evaluate(() => {
            const pool = (document.querySelector('.stage-promise .stage-pool') as HTMLElement).getBoundingClientRect();
            const [r, x, y] = [pool.width / 2, pool.left + pool.width / 2, pool.bottom];
            const texts = [...document.querySelectorAll('.stage-promise [data-quiet]')].filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect());
            return Math.min(...texts.map((b) => Math.hypot(Math.max(b.left - x, x - b.right, 0), Math.max(b.top - y, y - b.bottom, 0)) - r));
          });
          // From 42 on no point goes out (pen.ts). Where the window leaves no room for that, the first of them may.
          if (width >= 960 && dome < (height >= 680 ? 41 : 33)) faults.push(`a text is ${dome.toFixed(0)} px from the outline of the pool`);
          if (near !== null) at.push(String(height));
          if (near !== null && near < 12) faults.push(`the name of the pool is ${near.toFixed(0)} px from what is pressed`);
          see(`${width} by ${height}`, faults, []);
        }
        console.log(`${width}: the pool is named in the heights ${at.join(', ') || 'none'}`);
        await page.context().close();
      }
    }
  },

  async low(open) {
    for (const view of viewsOf([{ width: 844, height: 390 }, { width: 740, height: 360 }, { width: 932, height: 430 }, { width: 568, height: 320 }])) {
      const { page, problems } = await stageAt(open, view);
      const size = `${view.width} by ${view.height}`;
      const over = await page.evaluate(() => [...document.querySelectorAll('.frame > .frame-head .logo, .frame > .frame-head .watch, .frame > .frame-head .frame-menu')].filter((e) => { const b = e.getBoundingClientRect(); return !e.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)); }).map((e) => e.className));
      see(`${size}: what lies over the head`, over, []);
      await page.mouse.click(...(await middle(page, '.frame > .frame-head .frame-menu')));
      await page.waitForSelector('.menu:popover-open', { timeout: 3000 }).catch(() => see(`${size}: the menu opens`, false, true));
      await page.keyboard.press('Escape');
      await page.mouse.click(...(await middle(page, '.frame > .frame-head .watch')));
      await page.waitForSelector('dialog[open]', { timeout: 3000 }).catch(() => see(`${size}: the film opens`, false, true));
      see(`${size}: the console`, problems, []);
      await page.context().close();
    }
  },

  async under(open) {
    for (const view of viewsOf(SIZES)) {
      const { page } = await stageAt(open, view);
      await settle(page);
      const moves = await lives(page);
      let worst = { share: 0, text: '', place: '' };
      let lines = 0;
      for (const place of ['0', '0.2', 's-0.3', 's0', 's0.3', ...Array.from({ length: moves ? 18 : 1 }, (_, i) => `q${(i * 0.085 - 0.1).toFixed(2)}`)]) {
        await go(page, place);
        await page.waitForTimeout(450);
        const found = await behind(page, place.startsWith('q') ? '[data-at=say]' : '.stage-promise [data-quiet], .stage-shielded [data-quiet]');
        lines += found.lines;
        if (found.share > worst.share) worst = { ...found, place };
      }
      console.log(`${view.width} by ${view.height}: of ${lines} lines, behind one at most ${(worst.share * 100).toFixed(1)} percent is drawn (${worst.text}, ${worst.place})`);
      see(`${view.width} by ${view.height}: next to nothing is drawn behind a text`, lines > (moves ? 50 : 20) && worst.share < 0.03, true);
      await page.context().close();
    }
  },

  async reader(open) {
    const { page, problems } = await stageAt(open, DESKTOP);
    await comes(page);
    await page.click('[data-pause]');
    const picture = async (): Promise<Buffer> => {
      await settle(page);
      return page.screenshot({ scale: 'css' });
    };
    const same = async (what: string, place: string, move: () => Promise<unknown>): Promise<void> => {
      await go(page, place);
      const before = await picture();
      await move();
      await go(page, place);
      const far = await apart(page, before, await picture());
      see(`${what}: the same picture at ${place}, a pixel is ${far} of 255 away`, far < 24, true);
    };
    const wheel = async (by: number): Promise<void> => {
      for (let i = 0; i < 14; i++) {
        await page.mouse.wheel(0, by);
        await page.waitForTimeout(16);
      }
    };
    await same('the wheel, far down and back', 'c0.1', async () => {
      await wheel(900);
      await wheel(-900);
    });
    await same('End and Home', 'q0.6', async () => {
      for (const key of ['End', 'Home']) {
        await page.keyboard.press(key);
        await page.waitForTimeout(200);
      }
    });
    await same('other sizes in the middle', 'q0.6', async () => {
      for (const view of [PHONE, { width: 1440, height: 500 }, DESKTOP]) {
        await page.setViewportSize(view);
        await page.waitForTimeout(250);
      }
    });

    const draws = async (what: string, wanted: boolean): Promise<void> => {
      await settle(page);
      const before = await number(page, 'draws');
      await page.waitForTimeout(600);
      const more = (await number(page, 'draws')) - before;
      see(`${what}: it draws, ${more} times`, more > 0, wanted);
    };
    await page.keyboard.press('End');
    await draws('at the end of the page', false);
    for (const place of ['q0.3', 'c0.1', 's0.2']) {
      await go(page, place);
      await draws(`at rest at ${place}`, false);
    }
    await go(page, '0');
    await draws('the first scene, paused', false);
    see('the button says what it does now', await nameOf(page), 'Play the picture');
    await page.locator('[data-pause]').press('Enter');
    await draws('the first scene, playing', true);
    see('the button is large enough', await page.locator('[data-pause]').evaluate((e) => e.getBoundingClientRect().width >= 44 && e.getBoundingClientRect().height >= 44), true);

    // After a jump the new place is there with the third frame, and not after the time of a way.
    const jump = await page.evaluate(async () => {
      scrollTo(0, (document.querySelector('[data-scene=checks]') as Element).getBoundingClientRect().top + scrollY + innerHeight * 0.6);
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
      return [Number(document.querySelector('[data-count]')?.textContent), document.querySelectorAll('.stage-signs [data-on]').length] as const;
    });
    see(`a jump: ${jump[0]} checks passed, ${jump[1]} writings`, jump[0] > 2 && jump[1] > 0, true);
    see('the console', problems, []);
    await page.context().close();

    for (const view of [DESKTOP, PHONE]) {
      const { page: walk } = await stageAt(open, view);
      await comes(walk);
      const stops: string[] = [];
      for (let i = 0; i < 30; i++) {
        await walk.keyboard.press('Tab');
        await walk.waitForTimeout(250);
        const stop = await walk.evaluate(() => {
          const e = document.activeElement as HTMLElement;
          const box = e.getBoundingClientRect();
          const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          return { name: (e.ariaLabel ?? e.textContent ?? '').trim().slice(0, 30), ok: box.top >= -1 && box.bottom <= innerHeight + 1 && box.width > 0 && !!top && e.contains(top) && !e.closest('[inert]'), on: !!e.closest('.stage, .frame-head') };
        });
        // The link over the page stands in front of it only while it has the focus.
        if (!stop.on && stops.length > 0) break;
        if (stop.on) stops.push(stop.name);
        if (stop.on) see(`by Tab at ${view.width}: ${stop.name} is whole and not covered`, stop.ok, true);
      }
      console.log(`by Tab at ${view.width}: ${stops.join(' > ')}`);
      see(`by Tab at ${view.width}: the ways in and the button`, ['Request a payment', 'Go through a payment', '4 real payments on mainnet', 'Pause the picture'].filter((name) => !stops.includes(name)), []);
      await walk.context().close();
    }
    // 200 percent at 1440 by 900: half the window, with pixels twice as large.
    const { page: zoom } = await stageAt(open, { width: 720, height: 450 });
    await settle(zoom);
    see('at 200 percent: the still page, and nothing sideways', [await isStill(zoom), await sideways(zoom)], [true, 0]);
    await zoom.context().close();
    // Text of twice the size, in a phone.
    const { page: large } = await stageAt(open, PHONE);
    await comes(large);
    const cdp = await large.context().newCDPSession(large);
    await cdp.send('Page.setFontSizes', { fontSizes: { standard: 32, fixed: 26 } });
    await settle(large);
    see('with text of twice the size: nothing sideways', await sideways(large), 0);
    await large.context().close();
  },

  async keep(open) {
    for (const [view, others] of [[DESKTOP, [{ width: 1440, height: 540 }]], [PHONE, [{ width: 844, height: 390 }]], [TABLET, [{ width: 1024, height: 768 }]]] as const) {
      const size = `${view.width} by ${view.height}`;
      const { page, problems } = await stageAt(open, view);
      await comes(page);
      const near = (what: string, before: number, now: number): void => see(`${size}: ${what}, from ${before.toFixed(1)} to ${now.toFixed(1)}`, Math.abs(now - before) <= 2, true);
      for (const query of ['#evidence', '#three', '[data-scene=crossing]', '[data-scene=checks]']) {
        await page.evaluate((q) => scrollTo(0, (document.querySelector(q) as Element).getBoundingClientRect().top + scrollY + (q.startsWith('#') ? -120 : 300)), query);
        await settle(page);
        const before = await topOf(page, query);
        for (const other of [...others, view]) {
          await page.setViewportSize(other);
          await settle(page);
        }
        near(`${query} after another size and back`, before, await topOf(page, query));
        await page.emulateMedia({ media: 'print' });
        await settle(page);
        await page.emulateMedia({ media: 'screen' });
        await settle(page);
        near(`${query} after paper`, before, await topOf(page, query));
        for (let i = 0; i < 3; i++) {
          await page.reload();
          await comes(page);
          await settle(page);
        }
        near(`${query} after three reloads`, before, await topOf(page, query));
        await page.goto(new URL('/terms', page.url()).href);
        await page.goBack();
        await comes(page);
        await settle(page);
        near(`${query} after the way back`, before, await topOf(page, query));
      }
      see(`${size}: the console`, problems, []);
      await page.context().close();
    }
  },

  async large(open) {
    for (const view of viewsOf([PHONE, { width: 320, height: 640 }, TABLET, DESKTOP])) {
      for (const size of [24, 32]) {
        for (const still of [false, true]) {
          const { page } = await stageAt(open, { ...view, reducedMotion: still }, (one) => letters(one, size));
          await settle(page);
          const moves = await lives(page);
          const name = `letters of ${size} at ${view.width}, ${moves ? 'moving' : 'still'}`;
          for (const place of moves ? PLACES : [...PLACES, '0.5', '1', '1.5', 's0.5', 's1', 'c0.7', 'c1', 'q1.5', 'q2', 'q3']) {
            await go(page, place);
            await page.waitForTimeout(moves ? 420 : 120);
            see(`${name}, at ${place}`, await look(page, place), []);
          }
          see(`${name}: sideways`, await sideways(page), 0);
          console.log(name);
          await page.context().close();
        }
      }
    }
  },

  async film(open) {
    const { page } = await stageAt(open, DESKTOP);
    await comes(page);
    await settle(page);
    const drawn = async (ms: number): Promise<number> => {
      const before = await number(page, 'draws');
      await page.waitForTimeout(ms);
      return (await number(page, 'draws')) - before;
    };
    const calls = await page.evaluate(
      () =>
        new Promise<number>((done) => {
          // How many frames have a drawing in them, of those in two seconds.
          const w = window as unknown as { draws: number };
          let [drew, seen, began] = [0, w.draws, performance.now()];
          const frame = (now: number): void => {
            if (w.draws !== seen) drew++;
            seen = w.draws;
            if (now - began < 2000) requestAnimationFrame(frame);
            else done(drew / 2);
          };
          requestAnimationFrame((now) => ((began = now), frame(now)));
        }),
    );
    see(`the first scene draws ${calls} pictures a second`, calls > 0 && calls <= 36, true);
    await page.locator('.frame > .frame-head .watch').click();
    await page.waitForSelector('dialog[open]');
    await settle(page);
    see('under the film nothing is drawn', await drawn(1500), 0);
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]', { state: 'detached' }).catch(() => undefined);
    await settle(page);
    see('and it goes on when the film is closed', (await drawn(600)) > 0, true);
    await page.context().close();
  },

  async head(open) {
    for (const view of viewsOf([DESKTOP, TABLET, PHONE])) {
      const { page, problems } = await stageAt(open, view);
      await comes(page);
      const clip = { x: 0, y: 0, width: view.width, height: 74 };
      for (const [ground, place] of [['dark', 's0'], ['clear', 'q0.3'], ['cut', 'c0.1']] as const) {
        const on = `at ${view.width} on ${ground}`;
        await go(page, place);
        await page.mouse.move(view.width / 2, 400);
        await settle(page);
        const picture = async (): Promise<Buffer> => {
          await page.waitForTimeout(350);
          return page.screenshot({ clip, scale: 'css' });
        };
        const before = await picture();
        const first = page.locator('.frame > .frame-head').locator('a, button').locator('visible=true').nth(1);
        await first.evaluate((e) => (e as HTMLElement).focus({ preventScroll: true, focusVisible: true } as FocusOptions));
        see(`${on}: the focus can be seen`, (await apart(page, before, await picture())) > 60, true);
        await first.evaluate((e) => (e as HTMLElement).blur());
        await page.locator('.frame > .frame-head .watch').hover();
        see(`${on}: it answers to the pointer`, (await apart(page, before, await picture())) > 30, true);
        see(`${on}: the head itself is pressed`, await page.locator('.frame > .frame-head').evaluate((head) => [...head.querySelectorAll('a, button')].filter((e) => e.getClientRects().length > 0).every((e) => { const b = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)); })), true);
        const menu = page.locator('.frame > .frame-head .frame-menu');
        if (await menu.isVisible()) {
          await menu.click();
          await page.waitForTimeout(350);
          see(`${on}: with the menu open there is one head, in its colours`, await page.locator('.stage .head-over').evaluateAll((all) => all.every((e) => getComputedStyle(e).visibility === 'hidden')), true);
          await axe(page, `the open menu ${on}`);
          await page.keyboard.press('Escape');
        }
        await page.mouse.move(view.width / 2, 400);
      }
      see('the console', problems, []);
      await page.context().close();
    }
  },

  async failures(open) {
    const { page: none } = await stageAt(open, DESKTOP, (page) => page.route('**/*.js', (r) => r.abort()));
    see('the script does not come: every text is there', await isStill(none), true);
    await none.waitForTimeout(11_000);
    see('and after ten seconds the still pictures', (await stillsOf(none)) > 0, true);
    await none.context().close();

    const { page: chunk } = await stageAt(open, PHONE, (page) => page.route('**/stage-*.js', (r) => r.abort()));
    await settle(chunk);
    see('only the script of the stage does not come: the still page with its pictures', [await isStill(chunk), (await stillsOf(chunk)) > 0], [true, true]);
    await chunk.context().close();

    const { page: plain } = await open('/', { ...PHONE, script: false });
    see('without JavaScript: the whole count, and no button that does nothing', [await plain.locator('.stage-count').innerText().then((t) => t.startsWith('6 of 6 pass')), await plain.locator('[data-pause]').isVisible()], [true, false]);
    await plain.context().close();

    const { page: unit, problems } = await stageAt(open, DESKTOP, (page) => page.addInitScript(`{ const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...a) { return kind.startsWith('webgl') ? null : get.call(this, kind, ...a); }; }`));
    await settle(unit);
    see('no graphics unit: the still page with its pictures', [await isStill(unit), (await stillsOf(unit)) > 0, problems], [true, true, []]);
    await unit.context().close();

    const { page: lost } = await stageAt(open, DESKTOP);
    await comes(lost);
    await go(lost, 'c0.1');
    await settle(lost);
    await lost.evaluate(() => document.querySelector<HTMLCanvasElement>('.stage canvas')?.getContext('webgl')?.getExtension('WEBGL_lose_context')?.loseContext());
    await lost.waitForTimeout(900);
    see('a lost one: the still page with its pictures', [await isStill(lost), (await stillsOf(lost)) > 0], [true, true]);
    see('and the same scene is in the window', await lost.evaluate(() => { const b = (document.querySelector('[data-scene=crossing]') as Element).getBoundingClientRect(); return b.top < innerHeight / 2 && b.bottom > innerHeight / 2; }), true);
    await lost.context().close();

    // A browser that cannot space out the type of a canvas: each character of the amount is drawn where the page has it.
    const { page: type } = await stageAt(open, DESKTOP, (page) =>
      page.addInitScript(`window.drawn = []; delete CanvasRenderingContext2D.prototype.letterSpacing;
        { const fill = CanvasRenderingContext2D.prototype.fillText; CanvasRenderingContext2D.prototype.fillText = function (text, x, ...a) { window.drawn.push([text, x]); fill.call(this, text, x, ...a); }; }`),
    );
    await comes(type);
    await go(type, 'c0.1');
    await settle(type);
    see(
      'without the spacing of a canvas: every character of the amount in its place',
      await type.evaluate(() => {
        const points = document.querySelector('.stage-crossing .stage-points') as HTMLElement;
        const node = points.firstChild as Text;
        // The moving stage hides the amount in its own type: it is shown again to be measured.
        points.style.setProperty('display', 'block', 'important');
        const range = document.createRange();
        const left = (i: number): number => (range.setStart(node, i), range.setEnd(node, i + 1), range.getBoundingClientRect().left);
        const drawn = (window as unknown as { drawn: Array<[string, number]> }).drawn.slice(-node.length);
        return [...node.data].map((c, i) => c === drawn[i]?.[0] && Math.abs((drawn[i]?.[1] ?? 0) - (left(i) - left(0))) < 1);
      }),
      [true, true, true, true, true],
    );
    // The count keeps its text node: with a new one the browser lays out the whole page while the camera moves.
    const kept = await type.evaluateHandle(() => document.querySelector('[data-count]')?.firstChild);
    await go(type, 'q0.9');
    await settle(type);
    see('the count changes its text and not its node', await type.evaluate((node) => [node === document.querySelector('[data-count]')?.firstChild, node?.textContent !== '6'], kept), [true, true]);
    await type.context().close();

    const { page: late } = await stageAt(open, DESKTOP, (page) => page.route('**/stage-*.js', (r) => void setTimeout(() => void r.continue(), 4500)));
    await go(late, 'c0.1');
    await settle(late);
    const stood = await topOf(late, '[data-scene=crossing]');
    await late.waitForTimeout(5000);
    see('a file that comes late changes nothing under a reader', [await isStill(late), Math.abs((await topOf(late, '[data-scene=crossing]')) - stood) < 2], [true, true]);
    await late.evaluate(() => scrollTo(0, (document.querySelector('#evidence') as Element).getBoundingClientRect().top + scrollY - 120));
    await comes(late);
    await settle(late);
    see('and the page moves when they are past those scenes, at the same line', Math.abs((await topOf(late, '#evidence')) - 120) <= 2, true);
    await late.context().close();

    const { page: paper } = await stageAt(open, DESKTOP);
    await comes(paper);
    await paper.emulateMedia({ media: 'print' });
    await settle(paper);
    see('on paper: the still page', await isStill(paper), true);
    await paper.context().close();
  },

  async twice(open) {
    // The page does not get its file of the stage, and the drive asks for it under another name: nobody else mounts it here.
    let file = '';
    const { page } = await stageAt(open, DESKTOP, (one) =>
      one.route('**/stage-*.js*', (r) => {
        if (r.request().url().endsWith('.js')) file = r.request().url();
        return r.request().url().endsWith('.js') ? r.abort() : r.continue();
      }),
    );
    await settle(page);
    await page.evaluate(async (name) => {
      const { mount } = (await import(name)) as { mount: (root: Element) => () => void };
      const w = window as unknown as { end: () => void; again: () => void };
      w.again = () => void (w.end = mount(document.querySelector('.stage') as Element));
    }, `${file}?own`);
    const draws = await page.evaluate(async () => {
      const w = window as unknown as { end: () => void; again: () => void; draws: number };
      w.draws = 0;
      for (let i = 0; i < 2; i++) {
        w.again();
        w.end();
      }
      await new Promise((done) => setTimeout(done, 700));
      return w.draws;
    });
    see('mounted and taken away twice in one task: nothing is drawn, and the still page stands', [draws, await isStill(page)], [0, true]);
    await go(page, 'q0.6');
    await page.evaluate(async () => {
      const w = window as unknown as { end: () => void; again: () => void };
      w.again();
      for (let i = 0; i < 40; i++) {
        w.end();
        w.again();
        await new Promise((done) => setTimeout(done, 40));
      }
    });
    await settle(page);
    see('mounted forty times after one another: it stands, with its writing', [await lives(page), await page.evaluate(() => document.querySelectorAll('.stage-signs [data-on]').length > 0)], [true, true]);
    await go(page, '0');
    await page.click('[data-pause]');
    see('one press of the button is one press', await nameOf(page), 'Play the picture');
    await page.evaluate(() => {
      const w = window as unknown as { end: () => void; again: () => void };
      w.end();
      w.again();
    });
    await settle(page);
    const before = await number(page, 'draws');
    await page.waitForTimeout(600);
    see('the pause holds over a second mount', [(await number(page, 'draws')) - before, await nameOf(page)], [0, 'Play the picture']);
    await page.context().close();
  },

  async frames(open) {
    for (const view of viewsOf([DESKTOP, PHONE])) {
      for (const slower of [1, 4]) {
        const { page } = await stageAt(open, view);
        await comes(page);
        await page.waitForTimeout(1000);
        await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: slower });
        const gaps = await page.evaluate(async () => {
          const long = (document.querySelector('.stage') as HTMLElement).offsetHeight - innerHeight * 0.5;
          const all: number[] = [];
          const began = await new Promise<number>((done) => requestAnimationFrame(done));
          let last = began;
          await new Promise<void>((done) => {
            const next = (now: number): void => {
              const part = Math.min(1, (now - began) / 10_000);
              all.push(now - last);
              last = now;
              scrollTo(0, part * long);
              if (part < 1) requestAnimationFrame(next);
              else done();
            };
            requestAnimationFrame(next);
          });
          return all.sort((a, b) => a - b);
        });
        const at = (share: number): number => gaps[Math.floor((gaps.length - 1) * share)] as number;
        console.log(`${view.width}, a processor ${slower} times slower: ${(gaps.length / 10).toFixed(1)} pictures a second, from one to the next ${at(0.5).toFixed(1)} ms, 95 of 100 within ${at(0.95).toFixed(1)}, the longest ${at(1).toFixed(0)}`);
        see(`${view.width}, ${slower} times slower: most pictures come at the pace of the screen`, at(0.5) < 20 && at(0.95) < 40, true);
        await page.context().close();
      }
    }
  },

  async axe(open) {
    for (const view of viewsOf([DESKTOP, PHONE])) {
      for (const reducedMotion of [false, true]) {
        const { page } = await stageAt(open, { ...view, reducedMotion });
        if (!reducedMotion) await comes(page);
        for (const place of reducedMotion ? ['0'] : ['0', 's0', 'c0.1', 'q0.3', 'q1.1']) {
          await go(page, place);
          await settle(page);
          await axe(page, `${view.width}, ${reducedMotion ? 'still' : place}`);
        }
        await page.context().close();
      }
    }
  },
};

await run(PARTS, Object.keys(PARTS), GRAPHICS);
