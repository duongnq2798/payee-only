// Opens the finished files in Chrome as GitHub shows them, as images, and photographs them:
// node src/look.js <folder> [name …]. Needs Chrome and playwright-core of apps/web.
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const { chromium } = createRequire(new URL('../../../apps/web/package.json', import.meta.url))('playwright-core');
const [folder = '.', ...only] = process.argv.slice(2);
const dir = new URL('../', import.meta.url);
const browser = await chromium.launch({ channel: 'chrome' });
for (const file of readdirSync(dir).filter((f) => f.endsWith('.svg') && (!only.length || only.includes(f.replace('.svg', ''))))) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 1400 }, deviceScaleFactor: 1.5 });
  const src = `data:image/svg+xml;base64,${readFileSync(new URL(file, dir)).toString('base64')}`;
  await page.setContent(`<body style="margin:0;padding:12px;background:#fff"><img style="width:100%;display:block" src="${src}">`);
  await page.locator('img').evaluate((i) => i.decode());
  await page.screenshot({ path: resolve(folder, `${file.replace('.svg', '')}.png`), clip: await page.locator('img').boundingBox() });
  await page.close();
}
await browser.close();
