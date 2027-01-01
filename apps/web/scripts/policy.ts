// What a page may load and ask (docs/WEB.md section 5). The document carries its policy as a meta element, for a host
// that sends no headers; the file `_headers` says the same once more for a host that reads it.
import { createHash } from 'node:crypto';
import { PAGES, type PageInfo } from '../src/pages.ts';
import { SERVICES } from '../src/services.ts';
import { FADE } from './document.ts';

/** By this a browser knows the one style element it may use. */
const FADE_ONLY = `'sha256-${createHash('sha256').update(FADE).digest('base64')}'`;

export function policyOf(page: PageInfo): string {
  const services = page.services.flatMap((name) => SERVICES[name]);
  return [
    "default-src 'none'",
    "script-src 'self'",
    `style-src 'self' ${FADE_ONLY}`,
    "font-src 'self'",
    "img-src 'self'",
    // The film of the app and its words. It lies on this site: nobody else learns who watches it.
    "media-src 'self'",
    `connect-src ${services.length > 0 ? services.join(' ') : "'none'"}`,
    "base-uri 'none'",
    "form-action 'none'",
    "require-trusted-types-for 'script'",
    "trusted-types 'none'",
  ].join('; ');
}

export type Headers = Record<string, string>;

/** For every file, the page for an unknown address included. */
const EVERYWHERE: Headers = {
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  // The policy goes out with the exact address of a page. Under another one that a host may serve, as /pay.html, this alone keeps the page out of a frame.
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};
/** The name of a file in this folder changes with its content, so a browser may keep it. Every page is a document of its own and asks for the same files again. */
const ASSETS: Headers = { 'Cache-Control': 'public, max-age=31536000, immutable' };
/** The files that a shop copies keep their names when they change, so nobody keeps an old one for long. */
const CHECKOUT: Headers = { 'Cache-Control': 'public, max-age=300' };
/** `frame-ancestors` works in a header only: in a meta element a browser ignores it and complains. */
const ownHeaders = (page: PageInfo): Headers => ({ 'Content-Security-Policy': `${policyOf(page)}; frame-ancestors 'none'` });

export const headersOf = (page: PageInfo): Headers => ({ ...EVERYWHERE, ...ownHeaders(page) });

/** What a host has to send, for every address first. No header stands in two rules that fit one address: the host would join them. */
export const rulesOf = (): Array<[address: string, headers: Headers]> => [['/*', EVERYWHERE], ['/assets/*', ASSETS], ['/checkout/*', CHECKOUT], ...PAGES.map((page): [string, Headers] => [page.path, ownHeaders(page)])];

/** The file `_headers`, in the form that Cloudflare Pages and Netlify read. */
export function headersFile(): string {
  return rulesOf().map(([address, headers]) => `${address}\n${Object.entries(headers).map(([name, value]) => `  ${name}: ${value}\n`).join('')}`).join('\n');
}

/** What a host sends with an address by that file: the headers of every rule that fits. */
export function headersFor(address: string, file: string): Headers {
  const sent: Headers = {};
  let fits = false;
  for (const line of file.split('\n')) {
    const rule = /^\S+/.exec(line)?.[0];
    if (rule) fits = rule.endsWith('*') ? address.startsWith(rule.slice(0, -1)) : address === rule;
    const header = /^\s+([^:\s]+):\s*(.+)$/.exec(line);
    if (fits && header) sent[header[1] as string] = header[2] as string;
  }
  return sent;
}
