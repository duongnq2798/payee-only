// Drives the picture of a payment (src/path) in Chrome. `tsx drives/path.ts <part> [state or width …]` runs one part:
//   stills    writes the still pictures of src/path/stills, from the same module (no browser)
//   pictures  of the named states at the named widths, into the folder of `--out`
//   rest      no frame and no processor time while everything stands, and how long a change moves
//   film      one change in steps of 100 ms, by a clock of its own: film <from> <to> [width]
//   reduced   with reduced motion a change stands at once, and off screen nothing runs
//   static    the HTML before the script, and without one: the still pictures
//   labels    on a page, with the real type: no label lies over another one
//   size      what the module weighs, gzipped
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type { Page } from 'playwright-core';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build, createServer, type Rolldown } from 'vite';
import { stillOf, type Values } from '../src/path/still.ts';
import type { FormName } from '../src/path/model.ts';
import { APP, inChrome, shot, type Open, type Site } from './harness.ts';

const STILLS = resolve(APP, 'src/path/stills');
const css = readFileSync(resolve(APP, 'src/styles/app.css'), 'utf8');

/** The values of the tokens on one of the two grounds, read where they are decided. */
export function values(ground: 'dark' | 'clear'): Values {
  const block = css.slice(css.indexOf(`[data-ground='${ground}'] {\n    color-scheme`));
  const of = (name: string): string => {
    const value = new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`).exec(block)?.[1];
    if (!value) throw new Error(`app.css has no --color-${name} on the ${ground} ground`);
    return value;
  };
  return { clear: ground === 'clear', plane: of('ground'), ink: of('ink'), gold: of('gold'), deep: of('gold-deep'), top: of('block-top'), front: of('block-front'), side: of('block-side') };
}

function stills(): void {
  mkdirSync(STILLS, { recursive: true });
  const write = (file: string, text: string): void => {
    writeFileSync(resolve(STILLS, `${file}.svg`), text);
    console.log(file, `${(text.length / 1000).toFixed(0)} kB, gzipped ${(gzipSync(text).length / 1000).toFixed(1)} kB`);
  };
  for (const name of ['low', 'tall', 'flat', 'pool'] satisfies FormName[]) {
    write(name, stillOf(name, values('dark')));
    write(`${name}-clear`, stillOf(name, values('clear')));
  }
}

/** What a host serves of the picture: the static HTML and the style sheets, and no script. */
const staticPage = (element: ReactElement | undefined): string =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Path</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/src/styles/app.css"><link rel="stylesheet" href="/src/styles/path.css">${renderToStaticMarkup(element)}</html>`;

/** A server for src/path/workshop.tsx alone: no page of the app has to work for it. */
async function workshop(): Promise<Site> {
  const cacheDir = process.env['VITE_CACHE'];
  const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Path</title><link rel="icon" href="data:,"><div id="root"></div><script type="module" src="/src/path/workshop.tsx"></script></html>`;
  const server = await createServer({
    root: APP,
    configFile: false,
    appType: 'custom',
    logLevel: 'error',
    ...(cacheDir && { cacheDir }),
    optimizeDeps: { entries: ['src/path/workshop.tsx'] },
    server: { host: 'localhost', port: 5230, strictPort: false, hmr: false },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'path-workshop',
        configureServer: (s) => void s.middlewares.use((req, res, next) => {
          const [, path, state = ''] = /^\/(path|static)(?:\?(.*))?$/.exec(req.url ?? '') ?? [];
          if (!path) return next();
          const html = path === 'path' ? s.transformIndexHtml('/path', page) : s.ssrLoadModule('/src/path/states.tsx').then(({ STATES: all }) => staticPage((all as Array<{ name: string; element: ReactElement }>).find((one) => one.name === state)?.element));
          html.then((text) => res.setHeader('content-type', 'text/html').end(text), next);
        }),
      },
    ],
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === 'string') throw new Error('the server has no port');
  return { origin: `http://localhost:${address.port}`, close: () => server.close() };
}

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = at < 0 ? resolve(APP, 'shots/path') : resolve(args.splice(at, 2)[1] ?? 'shots/path');
const single = args.indexOf('--single');
if (single >= 0) args.splice(single, 1);
const names = args.slice(1).filter((a) => !/^\d+$/.test(a));
const widths = args.slice(1).filter((a) => /^\d+$/.test(a)).map(Number);
const heightAt = (width: number): number => (width < 600 ? 844 : width < 1000 ? 1024 : 900);

async function pictures(open: Open): Promise<void> {
  for (const name of names.length ? names : ['six', 'six-changed']) {
    for (const width of widths.length ? widths : [390, 768, 1440]) {
      const { page, problems } = await open(`/path#${name}`, { width, height: heightAt(width) });
      if (single >= 0) {
        // One pixel of the screen for each pixel of the page.
        await (await page.context().newCDPSession(page)).send('Emulation.setDeviceMetricsOverride', { width, height: heightAt(width), deviceScaleFactor: 1, mobile: false });
        await page.reload();
      }
      await page.waitForSelector('.path[data-drawn]', { timeout: 10000 }).catch(() => { throw new Error(`${name} was not drawn: ${problems.join('; ')}`); });
      await page.waitForTimeout(name.endsWith('-run') ? 900 : 500);
      const file = resolve(out, `${name}-${width}.png`);
      await shot(page, file, false);
      console.log(file, problems.length ? problems : 'no problem');
      await page.context().close();
    }
  }
}

/** Counts the frames that a page asks for. */
const COUNT = (): void => {
  const ask = window.requestAnimationFrame.bind(window);
  Object.assign(window, { frames: 0, last: 0 });
  window.requestAnimationFrame = (f) => {
    Object.assign(window, { frames: (window as unknown as { frames: number }).frames + 1, last: performance.now() });
    return ask(f);
  };
};
const framesOf = (page: Page): Promise<{ frames: number; last: number; now: number }> => page.evaluate(() => ({ frames: (window as unknown as { frames: number }).frames, last: (window as unknown as { last: number }).last, now: performance.now() }));
const change = (page: Page, name: string): Promise<number> => page.evaluate((to) => { location.hash = to; return performance.now(); }, name);

/** Opens a state and counts its frames from the start. */
async function counted(open: Open, name: string, reducedMotion = false): Promise<Page> {
  const { page } = await open('/path', { width: 1440, height: 900, reducedMotion });
  await page.evaluate(COUNT);
  await change(page, name);
  await page.waitForSelector('.path[data-drawn]');
  return page;
}

async function rest(open: Open): Promise<void> {
  const page = await counted(open, 'six-run');
  const began = (await framesOf(page)).now;
  const metrics = await page.context().newCDPSession(page);
  await metrics.send('Performance.enable');
  const busy = async (name = 'ScriptDuration'): Promise<number> => (await metrics.send('Performance.getMetrics')).metrics.find((m) => m.name === name)?.value ?? NaN;
  await page.waitForTimeout(4000);
  const ran = await framesOf(page);
  console.log(`the first run: ${ran.frames} frames, over ${Math.round(ran.last - began)} ms after the first drawing`);
  for (const to of ['six-changed', 'six']) {
    const [before, script] = [await framesOf(page), await busy()];
    const at = await change(page, to);
    await page.waitForTimeout(2500);
    const after = await framesOf(page);
    console.log(`to ${to}: ${after.frames - before.frames} frames in ${Math.round(after.last - at)} ms, ${(((await busy()) - script) * 1000).toFixed(0)} ms of script`);
  }
  const [frames, time] = [(await framesOf(page)).frames, await busy('TaskDuration')];
  await page.waitForTimeout(5000);
  console.log(`at rest for 5 s: ${(await framesOf(page)).frames - frames} frames, ${(((await busy('TaskDuration')) - time) * 1000).toFixed(1)} ms of processor time on the page`);
}

async function reduced(open: Open): Promise<void> {
  const page = await counted(open, 'six-run', true);
  await page.waitForTimeout(1000);
  await change(page, 'six-changed');
  await page.waitForTimeout(1000);
  console.log(`with reduced motion: ${(await framesOf(page)).frames} frames for the first drawing and a change`);
  const away = await counted(open, 'six');
  await away.evaluate(() => { document.body.style.paddingBottom = '3000px'; window.scrollTo(0, 2500); });
  await away.waitForTimeout(500);
  const before = (await framesOf(away)).frames;
  await change(away, 'six-changed');
  await away.waitForTimeout(1000);
  console.log(`off screen: ${(await framesOf(away)).frames - before} frames for a change`);
}

async function film(open: Open): Promise<void> {
  const [from = 'six', to = 'six-changed'] = names;
  const width = widths[0] ?? 1440;
  const { page } = await open('/path', { width, height: heightAt(width) });
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 5000);
  await change(page, from);
  for (let i = 0; i < 30; i++) await page.clock.runFor(100);
  if (to !== from) await change(page, to);
  await page.clock.runFor(1);
  for (let i = 0; i <= 8; i++) {
    await shot(page, resolve(out, `film-${from}-${to}-${i}.png`), false);
    await page.clock.runFor(100);
  }
}

async function before(open: Open): Promise<void> {
  for (const name of names.length ? names : ['six']) {
    for (const width of widths.length ? widths : [390, 768, 1440]) {
      for (const script of [true, false]) {
        const { page, problems } = await open(`/static?${name}`, { width, height: heightAt(width), script });
        const file = resolve(out, `${name}-${width}-${script ? 'before' : 'without'}.png`);
        await shot(page, file, false);
        console.log(file, problems.length ? problems : 'no problem');
        await page.context().close();
      }
    }
  }
}

async function labels(open: Open): Promise<void> {
  for (const name of names.length ? names : STATES) {
    for (const width of widths.length ? widths : [340, 390, 768, 1024, 1280, 1440, 1920]) {
      const { page, problems } = await open(`/path#${name}`, { width, height: heightAt(width) });
      await page.waitForSelector('.path-label[data-shown]');
      await page.waitForTimeout(150);
      const found = await page.evaluate(() => {
        const shown = [...document.querySelectorAll<HTMLElement>('.path-label[data-shown]')].map((e) => ({ id: e.dataset['label'], box: e.getBoundingClientRect() }));
        const over = shown.flatMap((a, i) => shown.slice(i + 1).filter((b) => a.box.left < b.box.right && b.box.left < a.box.right && a.box.top < b.box.bottom && b.box.top < a.box.bottom).map((b) => `${a.id} over ${b.id}`));
        return { shown: shown.length, over, sideways: document.documentElement.scrollWidth - innerWidth };
      });
      console.log(name, width, `${found.shown} labels`, found.over.length || found.sideways > 0 || problems.length ? [found, problems] : 'good');
      await page.context().close();
    }
  }
}
const STATES = ['six', 'six-changed', 'card-changed', 'strip-4'];

const PARTS: Record<string, (open: Open) => Promise<void>> = { pictures, rest, reduced, film, static: before, labels };

if (args[0] === 'stills') stills();
else if (args[0] === 'size') await size();
else {
  const part = PARTS[args[0] ?? ''];
  if (!part) throw new Error(`Say which part: stills, size, ${Object.keys(PARTS).join(', ')}.`);
  const site = await workshop();
  try {
    await inChrome(site, part);
  } finally {
    await site.close();
  }
}

/** The module and its component without React and without the formats, which every page has already. */
async function size(): Promise<void> {
  const result = (await build({
    root: APP,
    configFile: false,
    logLevel: 'warn',
    build: { write: false, target: 'es2023', rolldownOptions: { input: resolve(APP, 'src/path/index.ts'), preserveEntrySignatures: 'strict', external: [/^react/, /ground\/format/, /^@payeeonly/, /\.css$/] } },
  })) as Rolldown.RolldownOutput;
  const sheet = readFileSync(resolve(APP, 'src/styles/path.css'));
  console.log('path.css as it is written', `${(sheet.length / 1000).toFixed(1)} kB, gzipped ${(gzipSync(sheet).length / 1000).toFixed(3)} kB`);
  for (const file of result.output) {
    const text = file.type === 'chunk' ? file.code : file.source;
    console.log(file.fileName, `${(Buffer.byteLength(text) / 1000).toFixed(1)} kB, gzipped ${(gzipSync(text).length / 1000).toFixed(3)} kB`);
  }
}
