// Packs dist/ for Vercel, which does not read `_headers`: the same files, addresses and headers in the form of its Build
// Output API. `tsx scripts/vercel.ts <folder>` writes <folder>/.vercel/output; `vercel deploy --prebuilt --prod` in that folder sends it out.
// Only built files leave this computer that way: no source, and nothing about the repository when the folder stands outside it.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { readSite, type Site } from './built.ts';
import { check } from './check-dist.ts';
import { rulesOf, type Headers } from './policy.ts';
import { DIST } from './serve.ts';

interface Route {
  src?: string;
  headers?: Headers;
  continue?: true;
  handle?: 'hit' | 'error';
  status?: number;
  dest?: string;
}

/** The address of a rule as the pattern that Vercel wants: the whole path, and `*` for any rest. */
const patternOf = (address: string): string => `^${address.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*$/, '.*')}$`;

export function configOf(site: Site) {
  const documents = [...site.keys()].filter((file) => file.endsWith('.html')).map((file) => file.slice(1));
  const asRoute = ([address, headers]: [string, Headers]): Route => ({ src: patternOf(address), headers, continue: true });
  const [everywhere, ...others] = rulesOf().map(asRoute);
  return {
    version: 3,
    routes: [
      everywhere as Route,
      // After a file is found, so that a browser does not keep the answer for a missing one a year long.
      { handle: 'hit' },
      ...others,
      { handle: 'error' },
      { src: '^/.*$', status: 404, dest: '/404', headers: { 'Cache-Control': 'no-store' } },
    ] satisfies Route[],
    /** /pay instead of /pay.html, which then is an unknown address, as with scripts/serve.ts. */
    overrides: Object.fromEntries(documents.map((file) => [file, { path: file.replace(/\.html$/, ''), contentType: 'text/html; charset=utf-8' }])),
  };
}

if (import.meta.main) {
  const folder = process.argv[2];
  if (!folder) throw new Error('Name the folder that takes .vercel/output.');
  if (!existsSync(DIST)) throw new Error('There is no built site yet. Run the script "build" first.');
  const site = readSite(DIST);
  const problems = check(site);
  if (problems.length > 0) throw new Error(`dist breaks its rules:\n${problems.join('\n')}`);
  const output = resolve(folder, '.vercel/output');
  rmSync(output, { recursive: true, force: true });
  for (const [address, body] of site) {
    if (address === '/_headers') continue;
    const file = resolve(output, `static${address}`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
  }
  writeFileSync(resolve(output, 'config.json'), JSON.stringify(configOf(site), null, 2));
  console.log(`${site.size - 1} files in ${output}`);
}
