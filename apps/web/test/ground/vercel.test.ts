import { expect, test } from 'vitest';
import { headersOf, type Headers } from '../../scripts/policy.ts';
import { configOf } from '../../scripts/vercel.ts';
import { PAGES } from '../../src/pages.ts';
import { smallSite } from './folder.ts';

const config = configOf(new Map(Object.entries(smallSite()).map(([name, body]) => [`/${name}`, Buffer.from(body)])));

/** What Vercel sends by that file: the routes before the first phase, then those of the phase that fits. */
function sent(address: string, phase: 'hit' | 'error'): Headers {
  let now: string | undefined;
  const headers: Headers = {};
  for (const route of config.routes) {
    if ('handle' in route) now = route.handle;
    else if ((now === undefined || now === phase) && new RegExp(route.src ?? '').test(address)) Object.assign(headers, route.headers);
  }
  return headers;
}

test.each(PAGES)('$path has its own document and exactly its headers', (page) => {
  expect(config.overrides[`${page.name}.html`]).toEqual({ path: page.name, contentType: 'text/html; charset=utf-8' });
  expect(sent(page.path, 'hit')).toEqual(headersOf(page));
});
test('a file of the bundles may be kept, a missing one may not', () => {
  expect(sent('/assets/pay-1a2b.js', 'hit')).toMatchObject({ 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Frame-Options': 'DENY' });
  expect(sent('/assets/pay-1a2b.js', 'error')).toMatchObject({ 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' });
});
test('an unknown address gets the page 404 with that status', () => expect(config.routes.at(-1)).toMatchObject({ status: 404, dest: '/404' }));
test('no rule for one page fits another address', () => expect(sent('/payment', 'hit')).not.toHaveProperty('Content-Security-Policy'));
