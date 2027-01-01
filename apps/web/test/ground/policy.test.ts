import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { documentOf } from '../../scripts/document.ts';
import { headersFile, headersFor, headersOf, policyOf } from '../../scripts/policy.ts';
import { PAGES, pageOf, type PageName } from '../../src/pages.ts';
import { SERVICES } from '../../src/services.ts';

const directives = (policy: string): Record<string, string> => Object.fromEntries(policy.split('; ').map((d) => [d.slice(0, d.indexOf(' ')), d.slice(d.indexOf(' ') + 1)]));

/** The table of docs/WEB.md section 5, written once more by hand. */
const MAY_ASK: Record<PageName, string[]> = {
  index: [],
  shops: [],
  terms: [],
  '404': [],
  'demo/new': [],
  'demo/requests': [],
  'demo/pay': [],
  'demo/r': [],
  'demo/shop': [],
  live: [...SERVICES.bnb, ...SERVICES.nodes, ...SERVICES.route, ...SERVICES.zecblock, ...SERVICES.blockchair, ...SERVICES.chainsafe, ...SERVICES.near],
  new: SERVICES.bnb.slice(),
  requests: [...SERVICES.bnb, ...SERVICES.nodes, ...SERVICES.route, ...SERVICES.zecblock, ...SERVICES.blockchair, ...SERVICES.chainsafe],
  r: [...SERVICES.bnb, ...SERVICES.nodes, ...SERVICES.route, ...SERVICES.zecblock, ...SERVICES.blockchair, ...SERVICES.chainsafe],
  pay: [...SERVICES.bnb, ...SERVICES.nodes, ...SERVICES.route, ...SERVICES.zecblock, ...SERVICES.blockchair, ...SERVICES.chainsafe, ...SERVICES.near],
};

describe.each(PAGES)('$path', (page) => {
  test('the policy lets the page ask its services and nobody else', () => {
    expect(directives(policyOf(page))).toEqual({
      'default-src': "'none'",
      'script-src': "'self'",
      'style-src': expect.stringMatching(/^'self' 'sha256-[\w+/]{43}='$/),
      'font-src': "'self'",
      'img-src': "'self'",
      'media-src': "'self'",
      'connect-src': MAY_ASK[page.name].join(' ') || "'none'",
      'base-uri': "'none'",
      'form-action': "'none'",
      'require-trusted-types-for': "'script'",
      'trusted-types': "'none'",
    });
  });
  test('the headers say the same, and that no other page may frame this one', () => {
    expect(headersOf(page)).toEqual({
      'Content-Security-Policy': `${policyOf(page)}; frame-ancestors 'none'`,
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    });
  });
  test('the host sends them by the file _headers', () => expect(headersFor(page.path, headersFile())).toEqual(headersOf(page)));
});

test('the policy allows the style that stands in the document, and no other', () => {
  const page = pageOf('pay');
  const html = documentOf({ page, root: '', script: '/assets/pay.js', policy: policyOf(page) });
  const styles = [...html.matchAll(/<style>([^<]*)<\/style>/g)].map(([, text = '']) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`);
  expect(directives(policyOf(page))['style-src']).toBe(["'self'", ...styles].join(' '));
  expect(styles).toHaveLength(1);
});
test('a file of the bundles may be kept, and carries no policy of a page', () => {
  expect(headersFor('/assets/pay-1a2b.js', headersFile())).toMatchObject({ 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
  expect(headersFor('/assets/pay-1a2b.js', headersFile())).not.toHaveProperty('Content-Security-Policy');
});
test('a file for shops is fetched again after some minutes: it keeps its name when it changes', () => {
  const sent = headersFor('/checkout/payee-only-button.js', headersFile());
  expect(sent).toMatchObject({ 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' });
  expect(sent).not.toHaveProperty('Content-Security-Policy');
});
test('no address of a page lets another page frame it', () => {
  for (const address of ['/pay', '/pay.html', '/pay/', '/demo/pay.html']) expect(headersFor(address, headersFile())['X-Frame-Options'], address).toBe('DENY');
});
test('no rule for one page fits another address', () => {
  expect(headersFor('/payment', headersFile())).not.toHaveProperty('Content-Security-Policy');
  expect(headersFor('/no/such/page', headersFile())).toEqual({ ...headersOf(pageOf('404')), 'Content-Security-Policy': undefined });
});
test('the file stays within the limits of Cloudflare Pages: 100 rules, 2000 characters a line', () => {
  const lines = headersFile().split('\n');
  expect(lines.filter((l) => l.startsWith('/')).length).toBeLessThan(100);
  expect(Math.max(...lines.map((l) => l.length))).toBeLessThan(2000);
});

test('the terms name every service that a page may ask', () => {
  const terms = readFileSync(fileURLToPath(new URL('../../../../docs/TERMS.md', import.meta.url)), 'utf8').split(/^## /m).find((s) => s.startsWith('8.')) ?? '';
  const site = (origin: string): string => new URL(origin).hostname.split('.').slice(-2).join('.');
  for (const origin of [...SERVICES.bnb, ...SERVICES.nodes, ...SERVICES.near]) expect(terms).toContain(site(origin));
  for (const name of ['1Click Swap API', 'ZecBlock', 'Blockchair', 'ChainSafe']) expect(terms).toContain(name);
  expect(Object.keys(SERVICES)).toHaveLength(7);
});
