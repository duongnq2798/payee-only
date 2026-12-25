// The licences of everything by others that the site hands to its visitors, as one text file of the site. It is made from
// what the bundler really took in, so a new dependency cannot be forgotten: one without a licence text stops the build.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

export const NOTICES = '/third-party.txt';

/** The folder of the package that a file belongs to. Null for a file of our own. */
export function packageOf(id: string): string | null {
  const path = id.replaceAll('\\', '/').replace(/^\0/, '');
  const at = path.lastIndexOf('/node_modules/');
  const name = at < 0 ? null : /^(?:@[^/]+\/)?[^/?]+/.exec(path.slice(at + '/node_modules/'.length))?.[0];
  return name ? `${path.slice(0, at)}/node_modules/${name}` : null;
}

/** In no list of modules: the base styles reach the site through a style sheet. */
export function packagesOfStyles(): string[] {
  const require = createRequire(import.meta.url);
  return ['tailwindcss'].map((name) => dirname(require.resolve(`${name}/package.json`)));
}

/** The fonts are no packages: their files stand in src/styles/fonts, each with its licence. The version is the one that the
 *  file itself names. */
const FONTS = [
  { name: 'Host Grotesk', version: '1.003', file: 'OFL-host-grotesk.txt' },
  { name: 'JetBrains Mono', version: '2.211', file: 'OFL-jetbrains-mono.txt' },
];
export const noticesOfFonts = (): Notice[] =>
  FONTS.map(({ name, version, file }) => ({ name, version, licence: 'OFL-1.1', text: textIn(resolve(import.meta.dirname, '../src/styles/fonts', file)) }));

const textIn = (file: string): string => readFileSync(file, 'utf8').replaceAll('\r\n', '\n').trim();

/** Published without a licence. The reason stands in the file for everyone to read. */
const WITHOUT: Readonly<Record<string, string>> = {
  '@rhea-finance/zcash-wallet-adapter':
    'The package that connects a page to Noir Wallet, published by its makers for that use. It names no licence: its README says that the choice is "pending a maintainer decision" (read on 24 December 2026). All rights stay with its authors.',
};

export interface Notice {
  name: string;
  version: string;
  licence: string;
  text: string;
}

export function noticeOf(folder: string): Notice {
  const { name, version, license } = JSON.parse(readFileSync(resolve(folder, 'package.json'), 'utf8')) as { name: string; version: string; license?: unknown };
  const file = readdirSync(folder).find((f) => /^licen[cs]e(\.(md|txt))?$/i.test(f));
  if (file && typeof license === 'string') return { name, version, licence: license, text: textIn(resolve(folder, file)) };
  const why = WITHOUT[name];
  if (!why) throw new Error(`${name} is in the site, and ${file ? 'names no licence' : 'brings no licence text'}. Read its terms, and leave it out if they do not allow this.`);
  return { name, version, licence: 'none named', text: why };
}

/** What stands in these folders, and the fonts, which are in every page. */
export function noticesOf(folders: Iterable<string>): string {
  const packages = [...folders].filter((f) => existsSync(resolve(f, 'package.json'))).map((f) => noticeOf(f));
  const all = new Map([...packages, ...noticesOfFonts()].map((n) => [`${n.name} ${n.version}`, n]));
  const parts = [...all.values()].sort((a, b) => a.name.localeCompare(b.name, 'en')).map((n) => `${'='.repeat(78)}\n${n.name} ${n.version}\nLicence: ${n.licence}\n\n${n.text}\n`);
  return `Parts of this site that others made, with their licences.\n\n${parts.join('\n')}`;
}
