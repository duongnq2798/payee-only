// Pictures of one page of the dev server: look.ts <page> [width …] [--out <folder>]. Prints what went wrong on the page.
// The page is written without its first slash (`_kit`, `demo/new`), because Git Bash turns `/_kit` into a file name.
import { resolve } from 'node:path';
import { APP, DESKTOP, PHONE, TABLET, devSite, inChrome, shot } from './harness.ts';

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = at < 0 ? resolve(APP, 'shots') : resolve(args.splice(at, 2)[1] ?? 'shots');
const path = `/${args[0] ?? ''}`;
const widths = args.slice(1).map(Number);
const views = [PHONE, TABLET, DESKTOP].filter((v) => !widths.length || widths.includes(v.width));
for (const w of widths) if (!views.some((v) => v.width === w)) views.push({ width: w, height: 900 });

const site = await devSite();
try {
  await inChrome(site, async (open) => {
    for (const view of views) {
      const { page, problems } = await open(path, view);
      // The dev server may still be preparing the page when the browser says that it has loaded.
      await page.locator('h1').first().waitFor();
      const file = resolve(out, `${path.replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'index'}-${view.width}.png`);
      await shot(page, file);
      console.log(file, problems.length ? problems : 'no problem');
      await page.context().close();
    }
  });
} finally {
  await site.close();
}
