// Builds the site into apps/web/dist: the bundles, one document per page, the headers for the host. Ends with the
// rules of check-dist.ts and fails when one is broken. `--out <folder>`: into another folder, for whoever works next to others.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, type InlineConfig, type Plugin, type Rolldown } from 'vite';
import { PAGES, entryOf, type PageInfo, type PageName } from '../src/pages.ts';
import { moduleOf, readSite, sizesOf, textOf, type Site } from './built.ts';
import { budgetOf, check } from './check-dist.ts';
import { documentOf, firstFonts } from './document.ts';
import { NOTICES, noticesOf, packageOf, packagesOfStyles } from './notices.ts';
import { headersFile, policyOf } from './policy.ts';
import { DIST } from './serve.ts';

const APP = fileURLToPath(new URL('..', import.meta.url));
const out = process.argv.indexOf('--out');
const SITE = out < 0 ? DIST : resolve(process.argv[out + 1] ?? '');
if (basename(SITE) !== 'dist') throw new Error('The build empties its folder first, so the name of that folder has to be "dist".');

async function run(config: InlineConfig): Promise<Rolldown.OutputChunk[]> {
  const result = (await build({ root: APP, configFile: resolve(APP, 'vite.config.ts'), logLevel: 'warn', ...config })) as Rolldown.RolldownOutput;
  return result.output.filter((o) => o.type === 'chunk');
}

/**
 * viem can work out who signed something, and brings the curve for it: 10 kB. It asks for it when a transaction has a list of
 * authorizations and no address to go to. No page sends such a transaction, and the example of the landing page signs nothing
 * at all, so there the curve is left out. Whoever asks for it gets an error, not a wrong answer. The pages with a wallet keep it.
 */
const CURVE = '@noble/curves/secp256k1';
const withoutCurve: Plugin = {
  name: 'without-curve',
  enforce: 'pre',
  resolveId: (id, from) => (id === CURVE && from?.endsWith('recoverPublicKey.js') ? `\0${CURVE}` : null),
  load: (id) => (id === `\0${CURVE}` ? "throw new Error('This page has no code for signatures.');" : null),
};

interface Files {
  script: string;
  modules: string[];
  styles: string[];
}

/** The packages of others that are in the bundles. */
const taken = new Set<string>(packagesOfStyles());

/** Writes the bundles of these pages. The answer: what the document of each page has to ask for. */
async function bundle(pages: readonly PageInfo[]): Promise<Map<PageName, Files>> {
  const input = Object.fromEntries(pages.map(({ name }) => [entryOf(name), `src/entries/${entryOf(name)}.tsx`]));
  const chunks = new Map((await run({ plugins: pages.every((page) => page.name === 'index') ? [withoutCurve] : [], build: { outDir: SITE, emptyOutDir: false, rolldownOptions: { input } } })).map((c) => [`/${c.fileName}`, c]));
  for (const id of [...chunks.values()].flatMap((c) => c.moduleIds)) {
    const its = packageOf(id);
    if (its) taken.add(its);
  }
  const site: Site = new Map([...chunks].map(([address, c]) => [address, Buffer.from(c.code)]));
  /** A file after everything it imports: the order in which the browser runs them, and in which their styles must stand. */
  const inOrder = (address: string, seen = new Set<string>()): string[] => {
    if (seen.has(address)) return [];
    seen.add(address);
    return [...(moduleOf(site, address)?.imports ?? []).flatMap((next) => inOrder(next, seen)), address];
  };
  return new Map(
    pages.map(({ name }) => {
      const script = [...chunks].find(([, c]) => c.isEntry && c.name === entryOf(name))?.[0];
      if (!script) throw new Error(`the bundler made no entry for the page ${name}`);
      const files = inOrder(script);
      const styles = new Set(files.flatMap((f) => [...(chunks.get(f)?.viteMetadata?.importedCss ?? [])]));
      return [name, { script, modules: files.slice(0, -1), styles: [...styles].map((s) => `/${s}`) }];
    }),
  );
}

/**
 * The same source once more for Node, to render the pages. All packages are bundled in: from here Node would not find those
 * that only a package of the workspace depends on. What is worth a warning was said when the pages were built.
 */
async function renderer(): Promise<(page: PageName) => string> {
  const outDir = resolve(SITE, '.server');
  try {
    const entry = (await run({ logLevel: 'error', ssr: { noExternal: true }, build: { ssr: 'src/render.tsx', outDir, copyPublicDir: false } })).find((c) => c.isEntry);
    if (!entry) throw new Error('the bundler made no entry for src/render.tsx');
    return ((await import(pathToFileURL(resolve(outDir, entry.fileName)).href)) as typeof import('../src/render.tsx')).render;
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

function write(address: string, text: string): void {
  const file = resolve(SITE, `.${address}`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

// A NODE_ENV of the shell would put the development build of React into the bundles.
process.env['NODE_ENV'] = 'production';
rmSync(SITE, { recursive: true, force: true });

/**
 * Pages of the same world that ask the same services are built together, so that a visitor loads what they have in common
 * once. Any other page is built by itself: what two pages of a build share holds all that one of them needs of it, the
 * address of a service too.
 */
const groupOf = (page: PageInfo): string => (page.simulated ? 'simulated' : page.services.join(' ') || page.name);
const files = new Map<PageName, Files>();
for (const pages of Map.groupBy(PAGES, groupOf).values()) for (const [name, its] of await bundle(pages)) files.set(name, its);
const render = await renderer();
const assets = readSite(SITE);
for (const page of PAGES) {
  const { script, modules, styles } = files.get(page.name) as Files;
  const fonts = styles.flatMap((s) => firstFonts(textOf(assets, s)));
  write(`/${page.name}.html`, documentOf({ page, root: render(page.name), script, modules, styles, fonts, policy: policyOf(page) }));
}
write('/_headers', headersFile());
write(NOTICES, noticesOf(taken));

const site = readSite(SITE);
const kB = (n: number): string => n.toFixed(1).padStart(6);
console.log('Page             JavaScript, kB   with later parts, kB   CSS, kB   (gzip)');
for (const page of PAGES) {
  const { first, all, css } = sizesOf(site, page);
  const most = budgetOf(page);
  console.log(`${page.path.padEnd(15)} ${kB(first)} of ${most.first}          ${kB(all)} of ${most.all}  ${kB(css)}`);
}
const problems = check(site);
for (const p of problems) console.error(p);
console.log(problems.length === 0 ? `${site.size} files in dist. They keep every rule of scripts/check-dist.ts.` : `dist breaks its rules in ${problems.length} places.`);
process.exitCode = problems.length === 0 ? 0 : 1;
