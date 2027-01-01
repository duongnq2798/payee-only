// The built site as the server, the checks and the size lines read it: its files by address, the tags of a document,
// and the JavaScript a page can load.
import { readFileSync, readdirSync } from 'node:fs';
import { posix, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { Visitor, parseSync } from 'vite';
import type { PageInfo } from '../src/pages.ts';

/** Every file of the site by its address, as `/assets/a.js` or `/pay.html`. */
export type Site = ReadonlyMap<string, Buffer>;

export function readSite(folder: string): Site {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
  const paths = files.map((f) => resolve(f.parentPath, f.name)).sort();
  return new Map(paths.map((path) => [`/${relative(folder, path).replaceAll('\\', '/')}`, readFileSync(path)]));
}

export const textOf = (site: Site, address: string): string => site.get(address)?.toString('utf8') ?? '';
/** The file of a page. A host serves it at the address without `.html`. */
export const fileOf = (page: PageInfo): string => `/${page.name}.html`;

// ---- HTML ----

export interface Tag {
  name: string;
  attributes: ReadonlyMap<string, string>;
  /** What stands between this tag and the next one. */
  after: string;
}

/** A quote opens a value only behind `=`: elsewhere it is a letter like any other. */
const TAG = /<([a-z][\w-]*)((?:=\s*(?:"[^"]*"|'[^']*')|=(?!\s*["'])|[^>=])*)>([^<]*)/gi;
const ATTRIBUTE = /([^\s=/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/g;

/** The opening tags of a document, without those in a comment. Enough for what document.ts and React write: every `<` in a text is escaped there. */
export const tagsOf = (html: string): Tag[] =>
  [...html.replace(/<!--[^]*?-->/g, '').matchAll(TAG)].map(([, name = '', inside = '', after = '']) => ({
    name: name.toLowerCase(),
    attributes: new Map([...inside.matchAll(ATTRIBUTE)].map(([, key = '', a, b, c]) => [key.toLowerCase(), a ?? b ?? c ?? ''])),
    after,
  }));

/** With the characters in place of their numbers and of `&nbsp;`. document.ts and React write no other name that a rule has to read. */
const decoded = (html: string): string =>
  html.replaceAll('&nbsp;', ' ').replace(/&#(?:x([\da-f]+)|(\d+));/gi, (_, hex?: string, decimal?: string) => String.fromCodePoint(hex ? parseInt(hex, 16) : Number(decimal)));

/** What a person reads in a document: a tag or a comment inside a sentence does not part it. */
export const proseOf = (html: string): string => decoded(html.replace(/<[^>]*>/g, ''));

/** The file that a script or a link of a document names. */
const sourceOf = ({ attributes }: Tag): string[] => ['src', 'href'].flatMap((name) => attributes.get(name) ?? []);

/** Every address on a tag, the picture that other sites show with a link to the page included. */
export function addressesOn({ attributes }: Tag): string[] {
  const single = ['href', 'xlink:href', 'src', 'poster', 'action'].map((name) => attributes.get(name));
  const pictures = attributes.get('srcset')?.split(',').map((one) => one.trim().split(/\s/)[0]) ?? [];
  const shared = attributes.get('property') === 'og:image' ? attributes.get('content') : null;
  return [...single, ...pictures, shared].flatMap((address) => (address ? decoded(address) : []));
}

/** Every address in a style sheet. */
export const addressesIn = (css: string): string[] => [...css.matchAll(/(?:url\(\s*|@import\s+)["']?([^"')\s]+)/g)].map((m) => m[1] as string);

// ---- JavaScript ----

export interface Module {
  /** Loaded with the module. */
  imports: string[];
  /** Loaded when the code asks for it, after a press for example. */
  later: string[];
  /** Every text that stands in the code. */
  texts: string[];
  /** Every pattern, with its slashes as they stand in a text. */
  patterns: string[];
  /** Every text behind `href` or `src`. */
  addresses: string[];
}

const parsed = new WeakMap<Buffer, Module>();

/** Reads a module of the site with the parser of the bundler: a pattern would mistake code for text. */
export function moduleOf(site: Site, address: string): Module | null {
  const file = site.get(address);
  if (!file) return null;
  const known = parsed.get(file);
  if (known) return known;
  const code = file.toString('utf8');
  const { program, module, errors } = parseSync(address, code);
  if (errors.length > 0) throw new Error(`${address} is no JavaScript: ${errors[0]?.message}`);
  const beside = (request: string): string => posix.resolve(posix.dirname(address), request);
  const found: Module = {
    imports: module.staticImports.map((i) => beside(i.moduleRequest.value)),
    later: module.dynamicImports.map((i) => beside(code.slice(i.moduleRequest.start + 1, i.moduleRequest.end - 1))),
    texts: [],
    patterns: [],
    addresses: [],
  };
  new Visitor({
    Literal(node) {
      if (typeof node.value === 'string') found.texts.push(node.value);
      else if ('regex' in node) found.patterns.push(node.regex.pattern.replaceAll('\\/', '/'));
    },
    TemplateElement: ({ value }) => void found.texts.push(value.cooked ?? ''),
    Property({ key, value }) {
      if (key.type !== 'Identifier' || !['href', 'src'].includes(key.name)) return;
      if (value.type === 'Literal' && typeof value.value === 'string') found.addresses.push(value.value);
      // The minifier writes some texts as templates.
      if (value.type === 'TemplateLiteral' && value.expressions.length === 0) found.addresses.push(value.quasis[0]?.value.cooked ?? '');
    },
  }).visit(program);
  parsed.set(file, found);
  return found;
}

/** The JavaScript of a page: what its document asks for, and everything it can load after that. */
export function scriptsOf(site: Site, page: PageInfo): { first: string[]; all: string[] } {
  const start = tagsOf(textOf(site, fileOf(page))).filter((t) => t.name === 'script').flatMap(sourceOf);
  const reach = (withLater: boolean): string[] => {
    const found = new Set(start);
    for (const address of found) {
      const m = moduleOf(site, address);
      for (const next of [...(m?.imports ?? []), ...(withLater ? (m?.later ?? []) : [])]) found.add(next);
    }
    return [...found].filter((address) => site.has(address));
  };
  return { first: reach(false), all: reach(true) };
}

/** Kilobytes of 1000 bytes, compressed as a host sends them. */
export const kilobytes = (site: Site, addresses: readonly string[]): number => addresses.reduce((sum, a) => sum + gzipSync(site.get(a) ?? '', { level: 9 }).length, 0) / 1000;

/** The style sheets that the document of a page asks for. */
export const sheetsOf = (site: Site, page: PageInfo): string[] => tagsOf(textOf(site, fileOf(page))).filter((t) => t.name === 'link' && t.attributes.get('rel') === 'stylesheet').flatMap(sourceOf);

export function sizesOf(site: Site, page: PageInfo): { first: number; all: number; css: number } {
  const { first, all } = scriptsOf(site, page);
  return { first: kilobytes(site, first), all: kilobytes(site, all), css: kilobytes(site, sheetsOf(site, page)) };
}
