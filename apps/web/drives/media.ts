// Makes the pictures that stand outside the app, from a finished build. `tsx drives/media.ts <part> --dist <folder> --out <folder>`
// (apps/web/dist without a folder):
//   share     public/share.jpg: what other sites show beside a link to the landing page, its first scene without the presses
//   film      docs/media/one-payment.webp: one payment in the simulation in eight steps, each faded into the next
//   receipt   docs/media/real-receipt.png: the newest real receipt, checked by the real services
//   live      docs/media/live-data.png, live-receipts.png and live-deposits.png: /live with the real services
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from 'playwright-core';
import { NEWEST_RECEIPT } from '../src/landing/facts.ts';
import { DESKTOP, GRAPHICS } from './harness.ts';
import { atRest, out, run, type Parts } from './part.ts';

const PUBLIC = 'https://payeeonly.xyz';
const file = (name: string): string => resolve(out, name);
const press = (page: Page, name: string): Promise<void> => page.getByRole('button', { name, exact: true }).first().click();

/** An animated WebP out of pictures that are WebP files themselves (RFC 9649, section 2.7): Chrome writes only single ones. */
function animated(width: number, height: number, frames: ReadonlyArray<{ webp: Buffer; ms: number }>): Buffer {
  const number = (value: number, bytes: number): Buffer => {
    const b = Buffer.alloc(bytes);
    b.writeUIntLE(value, 0, bytes);
    return b;
  };
  const chunk = (name: string, ...parts: Buffer[]): Buffer => {
    const data = Buffer.concat(parts);
    return Buffer.concat([Buffer.from(name), number(data.length, 4), data, Buffer.alloc(data.length % 2)]);
  };
  /** Of the file of one picture a frame holds only the chunk with the picture. Chrome writes its colour profile before it. */
  const picture = (webp: Buffer): Buffer => {
    for (let at = 12; at < webp.length; ) {
      const end = at + 8 + webp.readUInt32LE(at + 4);
      if (webp.toString('latin1', at, at + 4) === 'VP8 ') return webp.subarray(at, end + (end % 2));
      at = end + (end % 2);
    }
    throw new Error('a picture of the film is no lossy WebP');
  };
  const size = [number(width - 1, 3), number(height - 1, 3)];
  const all = [
    chunk('VP8X', number(0x02, 4), ...size),
    chunk('ANIM', Buffer.alloc(6)),
    // 0x02: it replaces the one before it.
    ...frames.map(({ webp, ms }) => chunk('ANMF', Buffer.alloc(6), ...size, number(ms, 3), number(0x02, 1), picture(webp))),
  ];
  return chunk('RIFF', Buffer.from('WEBP'), ...all);
}

const PARTS: Parts = {
  async share(open) {
    const { page } = await open('/', { width: 1200, height: 630 });
    await page.waitForSelector('.stage[data-live]', { state: 'attached' });
    // The policy of the page takes no style element.
    await page.evaluate(() => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('.stage-pause, .stage-real, .stage-ways, .frame-head > :not(:first-child), .head-over > * > :not(:first-child) { visibility: hidden !important; }');
      document.adoptedStyleSheets = [sheet];
    });
    await page.waitForTimeout(3_000);
    await page.screenshot({ path: file('share.jpg'), type: 'jpeg', quality: 90, scale: 'css' });
  },

  async film(open) {
    const { page } = await open('/terms', DESKTOP);
    // The page shows its own address, in the link and in the wallet. So the build answers under the public one, and nobody is asked.
    const { origin } = new URL(page.url());
    await page.route(`${PUBLIC}/**`, async (route) => route.fulfill({ response: await route.fetch({ url: route.request().url().replace(PUBLIC, origin) }) }));
    await page.goto(`${PUBLIC}/demo/new`);
    await page.getByRole('button', { name: 'Create the request' }).waitFor();
    const steps: string[] = [];
    const step = async (): Promise<void> => {
      await atRest(page);
      await page.waitForTimeout(2_200);
      steps.push((await page.screenshot({ scale: 'css' })).toString('base64'));
    };
    await step();
    await press(page, 'Create the request');
    await page.waitForTimeout(600);
    await page.evaluate(() => window.scrollTo(0, 0));
    await step();
    await page.locator('.frame-band a', { hasText: 'The payer pays' }).click();
    await page.waitForURL(/demo\/pay#v1/);
    await page.getByRole('button', { name: 'Connect Noir Wallet' }).waitFor();
    await step();
    await press(page, 'Connect Noir Wallet');
    await press(page, 'Approve');
    await page.getByRole('checkbox', { name: /accept the terms/ }).check();
    await page.locator('main .button:not([aria-disabled])', { hasText: 'Pay from shielded ZEC' }).click();
    await page.getByRole('heading', { name: 'Send this payment?' }).waitFor();
    await step();
    await press(page, 'Approve');
    await page.getByText('The route converts it to USDT').first().waitFor();
    await step();
    const next = page.locator('.frame-band a', { hasText: 'Anyone checks' });
    await page.waitForFunction(() => document.querySelector('main')?.textContent?.includes('Settle it as the payee'), undefined, { timeout: 90_000 });
    await step();
    await next.click();
    await page.waitForURL(/demo\/r/);
    await page.getByRole('button', { name: 'Settle to the payee' }).waitFor();
    await press(page, 'Settle to the payee');
    await press(page, 'Approve');
    await page.locator('#verdict h2', { hasText: 'Paid on time' }).first().waitFor();
    await page.evaluate(() => window.scrollTo(0, 0));
    await step();
    await press(page, 'Try to cheat');
    await press(page, 'Ten times the amount');
    await page.getByText(/^Refused by this check/).waitFor();
    await step();

    const [width, height] = [1200, 750];
    const { page: board } = await open('/404');
    const webps = await board.evaluate(
      async ({ steps, width, height }) => {
        const pictures = await Promise.all(steps.map(async (s) => createImageBitmap(new Blob([Uint8Array.from(atob(s), (c) => c.charCodeAt(0))]), { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' })));
        const canvas = Object.assign(document.createElement('canvas'), { width, height });
        const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
        return pictures.flatMap((now, i) =>
          [0, 1 / 3, 2 / 3].map((part) => {
            ctx.globalAlpha = 1;
            ctx.drawImage(now, 0, 0);
            ctx.globalAlpha = part;
            ctx.drawImage(pictures[(i + 1) % pictures.length] as ImageBitmap, 0, 0);
            return canvas.toDataURL('image/webp', 0.8).split(',')[1] ?? '';
          }),
        );
      },
      { steps, width, height },
    );
    const last = webps.length - 3;
    writeFileSync(file('one-payment.webp'), animated(width, height, webps.map((webp, i) => ({ webp: Buffer.from(webp, 'base64'), ms: i % 3 ? 60 : i === last ? 2_600 : 1_900 }))));
  },

  async receipt(open) {
    const { page } = await open(`/r#${NEWEST_RECEIPT}`, { width: 1280, height: 800 });
    await page.locator('#verdict h2', { hasText: 'Paid on time from shielded funds' }).first().waitFor({ timeout: 60_000 });
    await page.getByText(/^Checked /).first().waitFor();
    await page.waitForTimeout(3_000);
    await page.screenshot({ path: file('real-receipt.png') });
  },

  async live(open) {
    const { page } = await open('/live', { width: 1280, height: 1_000 });
    await page.getByText('Live, 4 of 4 pass').waitFor({ timeout: 60_000 });
    await page.locator('.curve').waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1_000);
    const over = async (name: string, first: string, last: string): Promise<void> => {
      const clip = await page.evaluate(
        ([a, b]) => {
          const [from, to] = [a, b].map((s) => (document.querySelector(s ?? '') as Element).getBoundingClientRect()) as [DOMRect, DOMRect];
          const main = (document.querySelector('.tile') as Element).parentElement?.getBoundingClientRect() as DOMRect;
          return { x: main.left - 16, y: from.top + window.scrollY - 16, width: main.width + 32, height: to.bottom - from.top + 32 };
        },
        [first, last],
      );
      await page.screenshot({ path: file(name), fullPage: true, clip });
    };
    await over('live-data.png', 'main h1', '.live-bridge');
    await over('live-receipts.png', '.live-receipts', '.live-receipts');
    await over('live-deposits.png', '.tile:has(.plot-high)', '.tile:has(.plot-high)');
  },
};

mkdirSync(out, { recursive: true });
await run(PARTS, Object.keys(PARTS), GRAPHICS);
