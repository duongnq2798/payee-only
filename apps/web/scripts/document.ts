// One HTML document. The build fills it with the rendered page and the files of the bundle, the dev server with the
// source of the entry and an empty root.
import type { PageInfo } from '../src/pages.ts';

export interface DocumentParts {
  page: Pick<PageInfo, 'title' | 'description' | 'indexed' | 'live' | 'ground'> & { name: string };
  /** The HTML inside #root. */
  root: string;
  /** Address of the module that starts the page. */
  script: string;
  /** Modules the script imports, so that the browser asks for them at once. */
  modules?: readonly string[];
  styles?: readonly string[];
  /** Font files the first screen needs. */
  fonts?: readonly string[];
  /** The content security policy; null in the dev server, whose client needs inline styles. */
  policy: string | null;
}

/**
 * From one page to the next the sheets fade into each other. Chrome looks for this rule before it has read a style sheet
 * that has just arrived, so it is the one style that stands in the document itself. The policy allows it by its hash.
 * Every page holds it, or Chrome reports an error on the way to the one without it. To and from a clear
 * page, and to and from /, which stands on both grounds, the change is a cut all the same (styles/app.css).
 */
export const FADE = '@media (prefers-reduced-motion:no-preference){@view-transition{navigation:auto}}';

/** The colours of each ground (styles/app.css), for what the browser draws itself before and around the page. */
export const GROUNDS = { dark: { scheme: 'dark', colour: '#0b0b09' }, clear: { scheme: 'light', colour: '#f4f2ea' } } as const;

/** Where the app is public. Only the picture beside a shared link needs it: other sites fetch it by its full address. */
const PUBLIC = 'https://payeeonly.xyz';
/** 1200 by 630, in public/. */
export const SHARED_PICTURE = '/share.jpg';

export const escapeHtml = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/**
 * No browser may translate a page that shows a session. A translation puts elements of its own in place of the texts, and
 * React goes on changing the old ones: the page would name an old amount while the wallet is asked for another. It stands
 * on #root as well as on <html>, because the translation of Firefox starts below <html>.
 */
const FIXED = ' translate="no"';
/** For a page whose script does not start. src/ground/late.css shows the second line after ten seconds, unless start() has taken it away. */
const NO_SCRIPT = '<noscript><p class="unstarted">This page works with JavaScript only. Allow it for this site, then reload the page.</p></noscript>';
const LATE = '<p id="late" class="unstarted" role="alert">This page has not started. Reload it.</p>';

export function documentOf(o: DocumentParts): string {
  const { page } = o;
  const { scheme, colour } = GROUNDS[page.ground];
  const head = [
    '<meta charset="utf-8">',
    o.policy === null ? '' : `<meta http-equiv="Content-Security-Policy" content="${escapeHtml(o.policy)}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    `<title>${escapeHtml(page.title)}</title>`,
    `<meta name="description" content="${escapeHtml(page.description)}">`,
    // No og:url: it would stand in for the shared link, and the terms of a request and a receipt are behind its #.
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="Payee Only">',
    `<meta property="og:title" content="${escapeHtml(page.title)}">`,
    `<meta property="og:description" content="${escapeHtml(page.description)}">`,
    `<meta property="og:image" content="${PUBLIC}${SHARED_PICTURE}">`,
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    '<meta property="og:image:alt" content="Request USDT, get paid from shielded ZEC. A request for 48.50 USDT on BNB Chain.">',
    '<meta name="twitter:card" content="summary_large_image">',
    page.indexed ? '' : '<meta name="robots" content="noindex">',
    '<meta name="referrer" content="no-referrer">',
    `<meta name="color-scheme" content="${scheme}">`,
    `<meta name="theme-color" content="${colour}">`,
    '<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
    `<style>${FADE}</style>`,
    ...(o.fonts ?? []).map((f) => `<link rel="preload" href="${f}" as="font" type="font/woff2" crossorigin>`),
    ...(o.styles ?? []).map((f) => `<link rel="stylesheet" href="${f}">`),
    ...(o.modules ?? []).map((f) => `<link rel="modulepreload" href="${f}">`),
    `<script type="module" src="${o.script}"></script>`,
  ];
  const fixed = page.live ? FIXED : '';
  // start() reads the name: a page that fails says what is true on this one.
  const root = `<div id="root" data-page="${page.name}"${fixed}>${o.root}</div>`;
  // The styles of the dev server come with the script. Until then they could not hide the line.
  const body = page.live ? [NO_SCRIPT, root, o.policy === null ? '' : LATE] : [root];
  // A page that says nothing is dark.
  const ground = page.ground === 'clear' ? ' data-ground="clear"' : '';
  return `<!doctype html>\n<html lang="en"${ground}${fixed}>\n<head>\n${head.filter(Boolean).join('\n')}\n</head>\n<body>\n${body.filter(Boolean).join('\n')}\n</body>\n</html>\n`;
}

/** Whether a range of CSS, `U+20-7E` or `U+??`, holds the letter A. */
const holdsA = (from: string, to = from.replaceAll('?', 'f')): boolean => parseInt(from.replaceAll('?', '0'), 16) <= 0x41 && parseInt(to, 16) >= 0x41;

/**
 * The files of a style sheet that every first screen needs: the upright text font with the basic Latin letters. The font
 * for machine text is fetched when such a text is there. Not every page has one.
 */
export const firstFonts = (css: string): string[] =>
  [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].flatMap(([, face = '']) => {
    const upright = !/font-style:\s*(italic|oblique)/.test(face);
    const forPeople = !/font-family:[^;]*mono/i.test(face);
    const ranges = /unicode-range:([^;]*)/i.exec(face)?.[1];
    const latin = !ranges || [...ranges.matchAll(/U\+([0-9a-f?]+)(?:-([0-9a-f]+))?/gi)].some(([, from = '', to]) => holdsA(from, to));
    return upright && forPeople && latin ? (/url\(["']?([^"')]+\.woff2)/.exec(face)?.slice(1, 2) ?? []) : [];
  });
