// Drives what the simulation puts around a page, by its states on /_states. The walk through the simulated pages themselves is
// drives/flow.ts. `tsx drives/demo.ts <part> [name or width …]` runs one part:
//   list      every state comes to its sheet, and nothing goes wrong on the way
//   axe       no finding of axe-core at 390 and at 1440
//   narrow    no sideways scroll at 320 pixels, and none on a phone with text of twice the size
//   band      the band is one line high from 1024 and two below, always in view, and as high in every state
//   motion    with reduced motion nothing moves for longer than a moment
//   pictures  of every state at three widths, into the folder of `--out`
import { resolve } from 'node:path';
import type { Page } from 'playwright-core';
import { DESKTOP, PHONE, TABLET, shot } from './harness.ts';
import { moving, out, run, see, statesOf, type Parts } from './part.ts';

const { show, each, parts } = statesOf('demo');
const bandHeight = (page: Page): Promise<number> => page.$eval('.frame-band', (e) => e.getBoundingClientRect().height);

const PARTS: Parts = {
  ...parts,

  async band(open) {
    const heights = new Map<number, Set<number>>();
    await each(open, [PHONE, TABLET, { width: 1024, height: 768 }, DESKTOP], async (page, _name, { width }) => {
      heights.set(width, (heights.get(width) ?? new Set()).add(await bandHeight(page)));
      await page.evaluate(() => window.scrollTo(0, 400));
      see('the band stays at the top', await page.$eval('.frame-band', (e) => e.getBoundingClientRect().top), 0);
    });
    // One line is 20 pixels, two smaller ones are 18 each. 8 stand above, between and below them.
    const high = new Map([[PHONE.width, 60], [TABLET.width, 60], [1024, 36], [DESKTOP.width, 36]]);
    for (const [width, seen] of heights) see(`the height of the band at ${width}`, [...seen], [high.get(width)]);
  },

  async motion(open) {
    const { page } = await open('/_states', { ...PHONE, reducedMotion: true });
    for (const name of ['pay-asked', 'pay-running']) {
      await show(page, name);
      see(`what moves in ${name}`, await moving(page), 0);
    }
    await page.context().close();
  },

  pictures: (open) =>
    each(open, [PHONE, TABLET, DESKTOP], async (page, name, { width }) => {
      // The question of the wallet is fixed to the window: it has no place in a picture of the whole page.
      await shot(page, resolve(out, `${name}-${width}.png`), !/asked|connect|settle|declining/.test(name));
      if (name !== 'pay-open' && name !== 'pay-switched') return;
      await page.click('summary');
      await page.click('text="Start over"');
      await shot(page, resolve(out, `${name}-unfolded-${width}.png`));
    }),
};

await run(PARTS);
