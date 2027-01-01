// Builds the site into apps/web/dist: the bundles, one document per page, the headers for the host. Ends with the
// rules of check-dist.ts and fails when one is broken. `--out <folder>`: into another folder, for whoever works next to others.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, type InlineConfig, type Plugin, type Rolldown } from 'vite';
import { PAGES, entryOf, type PageInfo, type PageName } from '../src/pages.ts';
import { moduleOf, readSite, sizesOf, textOf, type Site } from './built.ts';
import { budgetOf, check } from './check-dist.ts';
import { checkoutContents } from './checkout-files.ts';
import { documentOf, firstFonts } from './document.ts';
import { NOTICES, noticesOf, packageOf, packagesOfStyles } from './notices.ts';
import { headersFile, policyOf } from './policy.ts';
import { REACT_FILES } from './react-files.ts';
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
 * The curve that says who signed something is 10 kB. The check of a payer's signature loads it, and so do the simulated wallet
 * when it signs and viem for a kind of transaction that no page sends. The example of the landing page signs nothing at all, so
 * there the curve is left out. Whoever asks for it gets an error, not a wrong answer.
 */
const CURVE = '@noble/curves/secp256k1';
const withoutCurve: Plugin = {
  name: 'without-curve',
  enforce: 'pre',
  resolveId: (id) => (id === CURVE ? `\0${CURVE}` : null),
  load: (id) => (id === `\0${CURVE}` ? "export const secp256k1 = null; throw new Error('This page has no code for signatures.');" : null),
};

/**
 * Two parts of viem that no page uses, 7 kB together: the bytecode for a call to a contract that is not deployed yet, and the
 * way to an address that a contract names as its helper, which the policy of every page refuses. Our clients say `ccipRead: false`.
 * Whoever asks for the second all the same gets the revert of the contract as an error.
 */
const UNUSED = /[\\/]viem[\\/]_esm[\\/](constants[\\/]contracts|utils[\\/]ccip)\.js$/;
const NO_CCIP = `export const offchainLookupSignature = '0x556f1830';
export const offchainLookupAbiItem = null;
export const offchainLookup = async () => { throw new Error('This contract asks for a helper outside the chain, and this page asks none.'); };
export const ccipRequest = offchainLookup;`;
const withoutUnused: Plugin = {
  name: 'without-unused',
  load(id) {
    const which = UNUSED.exec(id)?.[1];
    if (!which) return null;
    if (which.startsWith('utils')) return NO_CCIP;
    const text = readFileSync(id, 'utf8');
    const short = text.replace(/'0x[0-9a-f]{200,}'/g, "'0x'");
    if (short === text) throw new Error(`${id} holds no bytecode any more: look at scripts/build.ts again.`);
    return short;
  },
};

/**
 * A module that two chunks need stands whole in the first of them. On /pay that would put 12 kB of the search for a receipt into
 * the first load, for a press that most payers never make. So the search gets our two packages once more, for itself, and with them
 * the hash of a Zcash transaction, which nothing else here needs: no answer of it is
 * compared by identity on the page.
 */
const APART = '?apart';
const OWN_COPY = /[\\/]packages[\\/](core|session)[\\/]dist[\\/].*\.js$|[\\/]@noble[\\/]hashes[\\/](_?blake2?|utils)\.js$/;
const finderApart: Plugin = {
  name: 'finder-apart',
  enforce: 'pre',
  async resolveId(id, importer) {
    if (!importer || !(importer.endsWith(APART) || /[\\/]shared[\\/]finder\.real\.ts$/.test(importer))) return null;
    const found = await this.resolve(id, importer.replace(APART, ''), { skipSelf: true });
    // Without this mark of the packages the copy would hold all of their texts.
    return found && OWN_COPY.test(found.id) ? { id: found.id + APART, moduleSideEffects: found.moduleSideEffects ?? null } : found;
  },
  load: (id) => (id.endsWith(APART) ? readFileSync(id.slice(0, -APART.length), 'utf8') : null),
};
/** On / one file needs the helper that names what a module exports, and the helper would be a file of its own, of half a kB with its headers. */
const ASKED = /^import \{ \w+ as __exportAll \} from "[^"]*";$/m;
const HELPER = 'const __exportAll = (all) => { const names = {}; for (const key in all) Object.defineProperty(names, key, { get: all[key], enumerable: true }); return names; };';
const helperWithin: Plugin = {
  name: 'helper-within',
  // Nobody imports that file then, and nobody has to load it beforehand either.
  config: () => ({ build: { modulePreload: { resolveDependencies: (_, files) => files.filter((f) => !f.includes('rolldown-runtime')) } } }),
  renderChunk: (code) => (ASKED.test(code) ? code.replace(ASKED, HELPER) : null),
};
/** What the build of a page changes in what is bundled. */
const pluginsOf = (name: PageName | undefined): Plugin[] => [withoutUnused, ...(name === 'index' ? [withoutCurve, helperWithin] : name === 'pay' ? [finderApart] : [])];

/**
 * /pay loads four parts later. What the first load has in common with them would stand in three more files, which are 3 kB
 * larger than one. So all that it needs from the start stays together.
 */
const splitOf = (name: PageName | undefined) => {
  if (name === 'pay') return { output: { codeSplitting: { groups: [...REACT_FILES, { name: 'first', tags: ['$initial' as const] }] } } };
  // The scenes at the top of / are text in the document, and what draws them comes later. The text asks for some of their measures
  // too. None of these files does anything by being loaded, so the first load need not ask for one of which it uses nothing.
  return name === 'index' ? { treeshake: { moduleSideEffects: [{ test: /[\\/]landing[\\/]stage[\\/](?!index)[a-z]+\.ts$/, sideEffects: false }] } } : {};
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
  const alone = pages.length === 1 ? pages[0]?.name : undefined;
  const chunks = new Map((await run({ plugins: pluginsOf(alone), build: { outDir: SITE, emptyOutDir: false, rolldownOptions: { input, ...splitOf(alone) } } })).map((c) => [`/${c.fileName}`, c]));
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

function write(address: string, text: string | Buffer): void {
  const file = resolve(SITE, `.${address}`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

// A NODE_ENV of the shell would put the development build of React into the bundles.
process.env['NODE_ENV'] = 'production';
rmSync(SITE, { recursive: true, force: true });

/**
 * The simulated pages are built together, so that a visitor loads what they have in common once. A real page is built by
 * itself: what two pages of a build share holds all that one of them needs of it, the address of a service too.
 */
const groupOf = (page: PageInfo): string => (page.simulated ? 'simulated' : page.name);
const files = new Map<PageName, Files>();
for (const pages of Map.groupBy(PAGES, groupOf).values()) for (const [name, its] of await bundle(pages)) files.set(name, its);
const render = await renderer();
const assets = readSite(SITE);
for (const page of PAGES) {
  const { script, modules, styles } = files.get(page.name) as Files;
  const fonts = styles.flatMap((s) => firstFonts(textOf(assets, s)));
  write(`/${page.name}.html`, documentOf({ page, root: render(page.name), script, modules, styles, fonts, policy: policyOf(page) }));
}
for (const [address, content] of checkoutContents()) write(address, content);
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
