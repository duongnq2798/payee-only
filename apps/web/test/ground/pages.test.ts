import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { GROUNDS, SHARED_PICTURE, documentOf, firstFonts } from '../../scripts/document.ts';
import { tagsOf } from '../../scripts/built.ts';
import { policyOf } from '../../scripts/policy.ts';
import { PAGES, entryOf, pageOf } from '../../src/pages.ts';
import { render } from '../../src/render.tsx';

const source = (path: string): string => fileURLToPath(new URL(`../../src/${path}`, import.meta.url));

describe('src/pages.ts', () => {
  test('imports nothing', () => expect(readFileSync(source('pages.ts'), 'utf8')).not.toMatch(/\bimport\b\s*[\w{*('"]/));
  test('no address and no title twice', () => {
    for (const of of [PAGES.map((p) => p.path), PAGES.map((p) => p.title), PAGES.map((p) => entryOf(p.name))]) expect(new Set(of).size).toBe(PAGES.length);
  });
  test('every simulated page asks nobody and has a real page beside it', () => {
    for (const p of PAGES.filter((x) => x.simulated)) {
      expect(p.services).toEqual([]);
      expect(p.path).toMatch(/^\/demo\//);
      // Beside the invented shop stands the page that says how a real one puts the button in.
      expect(PAGES.map((x) => x.path)).toContain(p.name === 'demo/shop' ? '/shops' : p.path.slice('/demo'.length));
    }
  });
  test('every page has an entry, and every entry but the workshop has a page', () => {
    const workshop = ['kit.tsx', 'states.tsx', 'ground.tsx'];
    expect(readdirSync(source('entries')).filter((f) => !workshop.includes(f)).sort()).toEqual(PAGES.map((p) => `${entryOf(p.name)}.tsx`).sort());
  });
});

describe.each(PAGES)('the static HTML of $path', ({ name }) => {
  const html = render(name);
  const tags = tagsOf(html);
  const count = (is: (t: (typeof tags)[number]) => boolean): number => tags.filter(is).length;
  test('has one main part, one headline and one live region', () => {
    expect([count((t) => t.name === 'main'), count((t) => t.name === 'h1'), count((t) => t.attributes.has('aria-live'))]).toEqual([1, 1, 1]);
  });
  test('holds nothing the policy refuses', () => {
    expect(count((t) => t.attributes.has('style') || t.name === 'style' || t.name === 'script' || [...t.attributes.keys()].some((a) => a.startsWith('on')))).toBe(0);
  });
  test('is neutral: no value that is missing shows', () => expect(html).not.toMatch(/undefined|NaN|\[object|null/));
  test('is the same every time', () => expect(render(name)).toBe(html));
});
test('the page for an unknown address leads into the simulation: /demo is no page', () => {
  expect(tagsOf(render('404')).map((t) => t.attributes.get('href'))).toContain('/demo/new');
});

test('the pages that prove something stand on the clear ground, the others on the dark one', () => {
  expect(PAGES.filter((p) => p.ground === 'clear').map((p) => p.name)).toEqual(['r', 'live', 'demo/r']);
});

describe('a document', () => {
  const page = { name: 'pay', title: 'A <b> & "c"', description: '"><script>', indexed: false, live: true, ground: 'dark' as const };
  const html = documentOf({ page, root: '<main>x</main>', script: '/assets/s.js', modules: ['/assets/m.js'], styles: ['/assets/c.css'], fonts: ['/assets/f.woff2'], policy: policyOf(pageOf('pay')) });
  const tags = tagsOf(html);
  test('escapes what it is given', () => {
    expect(html).toContain('<title>A &lt;b&gt; &amp; &quot;c&quot;</title>');
    expect(tags.filter((t) => t.name === 'script')).toHaveLength(1);
  });
  test('states its policy before it asks for the first file', () => {
    const at = (is: (t: (typeof tags)[number]) => boolean): number => tags.findIndex(is);
    const policy = at((t) => t.attributes.get('http-equiv') === 'Content-Security-Policy');
    expect(policy).toBeGreaterThan(0);
    expect(policy).toBeLessThan(at((t) => t.attributes.has('href') || t.attributes.has('src')));
  });
  test('says on which ground it stands, and holds the rule of the fade on both', () => {
    const on = (ground: 'clear' | 'dark'): string => documentOf({ page: { ...page, ground }, root: '', script: '/s.js', policy: null });
    const said = (html: string): unknown[] => [/<html[^>]* data-ground="clear"/.test(html), ...['color-scheme', 'theme-color'].map((name) => tagsOf(html).find((t) => t.attributes.get('name') === name)?.attributes.get('content')), html.includes('@view-transition')];
    expect(said(on('clear'))).toEqual([true, GROUNDS.clear.scheme, GROUNDS.clear.colour, true]);
    expect(said(on('dark'))).toEqual([false, GROUNDS.dark.scheme, GROUNDS.dark.colour, true]);
  });
  test('asks for its font, its styles and its modules', () => {
    expect(tags.flatMap((t) => (t.name === 'link' ? [`${t.attributes.get('rel')} ${t.attributes.get('href')}`] : []))).toEqual(['icon /favicon.svg', 'preload /assets/f.woff2', 'stylesheet /assets/c.css', 'modulepreload /assets/m.js']);
  });
  test('says what other sites show beside a link to it, and not another address', () => {
    const shared = new Map(tags.flatMap(({ attributes: a }) => (/^(og|twitter):/.test(a.get('property') ?? a.get('name') ?? '') ? [[a.get('property') ?? a.get('name'), a.get('content')]] : [])));
    expect(shared.get('og:title')).toBe('A &lt;b&gt; &amp; &quot;c&quot;');
    expect(shared.get('twitter:card')).toBe('summary_large_image');
    expect(shared.has('og:url')).toBe(false);
    expect(shared.get('og:image')).toBe(`https://payeeonly.vercel.app${SHARED_PICTURE}`);
    expect(existsSync(new URL(`../../public${SHARED_PICTURE}`, import.meta.url))).toBe(true);
  });
  test('is kept out of search engines unless the page says otherwise', () => {
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(documentOf({ page: { ...page, indexed: true }, root: '', script: '/s.js', policy: null })).not.toMatch(/robots|Content-Security-Policy/);
  });
  test('names its page, for the screen of a failure', () => {
    expect(tags.find((t) => t.attributes.get('id') === 'root')?.attributes.get('data-page')).toBe('pay');
  });
  test('of a page with a session may not be translated, and says when its script does not run or does not start', () => {
    expect(tags.filter((t) => t.attributes.get('translate') === 'no').map((t) => t.name)).toEqual(['html', 'div']);
    expect(html).toMatch(/<noscript><p[^>]*>This page works with JavaScript only\./);
    expect(tags.find((t) => t.attributes.get('id') === 'late')).toMatchObject({ after: 'This page has not started. Reload it.' });
  });
  test('of any other page may be translated, and is complete without a script', () => {
    expect(documentOf({ page: { ...page, live: false, ground: 'dark' as const }, root: '', script: '/s.js', policy: policyOf(pageOf('terms')) })).not.toMatch(/translate|noscript|late/);
  });
  test('of the dev server leaves out the line about the start: its styles come with the script', () => {
    const dev = documentOf({ page, root: '', script: '/s.js', policy: null });
    expect([dev.includes('<noscript>'), dev.includes('id="late"')]).toEqual([true, false]);
  });
});
test('the pages with a session are those that ask a service, and the simulated ones', () => {
  expect(PAGES.filter((p) => p.live).map((p) => p.name)).toEqual(['new', 'requests', 'pay', 'r', 'live', 'demo/new', 'demo/requests', 'demo/pay', 'demo/r', 'demo/shop']);
});

describe('the font that is asked for at once', () => {
  const face = (family: string, file: string, range: string, style = 'normal'): string => `@font-face{font-family:${family};font-style:${style};font-display:swap;src:url(/assets/${file}.woff2)format("woff2-variations");unicode-range:${range}}`;
  test('is the upright text font with the basic Latin letters', () => {
    const css = [
      face('Chivo Variable', 'ext', 'U+100-2BA,U+2BD-2C5'),
      face('Chivo Variable', 'latin', 'U+0-FF,U+131'),
      face('Chivo Variable', 'italic', 'U+0-FF,U+131', 'italic'),
      face('Chivo Mono Variable', 'mono', 'U+0-FF,U+131'),
      '@font-face{font-family:Chivo Fallback;src:local("Arial");size-adjust:101%}',
    ].join('');
    expect(firstFonts(css)).toEqual(['/assets/latin.woff2']);
  });
  test('in the forms in which a range is written', () => {
    for (const range of ['U+0000-00FF', 'U+0-FF', 'u+??', 'U+0-7F', 'U+20-7E,U+A0-AC', 'U+0020-007E, U+00A0']) expect(firstFonts(face('Chivo', 'latin', range)), range).toEqual(['/assets/latin.woff2']);
    for (const range of ['U+100-17F', 'U+1??', 'U+0100-02BA', 'U+20', 'U+30-39']) expect(firstFonts(face('Chivo', 'ext', range)), range).toEqual([]);
    expect(firstFonts('@font-face { font-family: Chivo; src: url("/assets/all.woff2") format("woff2"); }')).toEqual(['/assets/all.woff2']);
    expect(firstFonts('body{color:red}')).toEqual([]);
  });
  // A page without it reads the same, only later and after a second layout: nobody would see that the line is gone.
  test('finds the font of the app in its own style sheet', () => expect(firstFonts(readFileSync(source('styles/fonts.css'), 'utf8'))).toEqual(['./fonts/host-grotesk.woff2']));
});
