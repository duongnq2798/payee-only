// A small site in a folder of its own, for the tests of the server and of the rules.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkoutContents, checkoutFiles } from '../../scripts/checkout-files.ts';
import { documentOf } from '../../scripts/document.ts';
import { headersFile, policyOf } from '../../scripts/policy.ts';
import { PAGES, entryOf, type PageName } from '../../src/pages.ts';

/** File names under the folder of the site, with their contents. */
export type Files = Record<string, string | Buffer>;

/** The texts by which scripts/check-dist.ts knows React, the wallet adapter and the simulation. */
const REACT = 'export const mark = "__reactFiber$";';
const ADAPTER = 'wait("noirwallet#initialized");';
const SIMULATION = 'store("payeeonly.simulated-world.v1");';

/** What the build writes, in small: every page with its document and its script, and one file that all scripts import. */
export function smallSite(): Files {
  const code: Partial<Record<PageName, string>> = { pay: ADAPTER, index: 'import("./example.js");' };
  const files: Files = {
    _headers: headersFile(),
    'third-party.txt': '\nreact 19\n\nviem 2\n\nHost Grotesk 1\n\nJetBrains Mono 2\n',
    'favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    'assets/app.css': '@font-face{font-family:Chivo;src:url(/assets/chivo.woff2)}body{color:#1c1d1f}.unstarted{display:none}',
    'assets/chivo.woff2': Buffer.from([0x77, 0x4f, 0x46, 0x32, 0, 1, 2, 3]),
    'assets/shared.js': `export const wait = (name) => name, store = wait;${REACT}`,
    'assets/example.js': SIMULATION + ADAPTER,
    ...Object.fromEntries([...checkoutContents()].map(([address, content]) => [address.slice(1), content])),
  };
  const sums = Object.values(checkoutFiles()).map((f) => `<p>${f.sha256}</p>`).join('');
  for (const page of PAGES) {
    const script = `/assets/${entryOf(page.name)}.js`;
    files[script.slice(1)] = `import { wait, store } from "./shared.js";${code[page.name] ?? (page.simulated ? SIMULATION + ADAPTER : '')}`;
    files[`${page.name}.html`] = documentOf({ page, root: `<main><h1>${page.name}</h1><a href="/new">New request</a>${page.name === 'shops' ? sums : ''}</main>`, script, modules: ['/assets/shared.js'], styles: ['/assets/app.css'], policy: policyOf(page) });
  }
  return files;
}

/** Writes the files into a folder of its own, lets `work` use it, and takes it away. */
export async function inFolder<T>(files: Files, work: (folder: string) => T | Promise<T>): Promise<T> {
  const folder = mkdtempSync(join(tmpdir(), 'payeeonly-site-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, name)), { recursive: true });
      writeFileSync(join(folder, name), content);
    }
    return await work(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
