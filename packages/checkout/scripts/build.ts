// Makes the two files that a shop copies, each with its types. The same sources give the same bytes on every computer.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, transform, type Plugin } from 'esbuild';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as { version: string };
const textIn = (file: string): string => readFileSync(file, 'utf8').replaceAll('\r\n', '\n').trim();
const ours = textIn(resolve(ROOT, '../../LICENSE'));
const SOURCE = 'https://github.com/duongnq2798/payee-only';

const HEAD = {
  server: `/*!
 * Payee Only, the file for a shop's server. Version ${version}. MIT licence. Source: ${SOURCE}, packages/checkout
 *
 * createPayment(request)           makes a request for a payment: { link, payment }. Store payment, then show link.
 * readPayment(payment, options?)   what the contract says: ship when state is 'paid' or 'overpaid', and on nothing else.
 * payLink(payment, options?)       the link of a stored payment.
 * settleCall(payment)              the transaction that moves the money to the payee: { chainId, to, data }.
 *
 * It holds no key and asks nodes of BNB Chain only. Our own code is the last part: first what it shares with the pay page,
 * from "packages/core" on, then "packages/checkout/src/server.ts". What stands before are libraries, and at the end their licences.
 */`,
  button: `/*! Payee Only, the button for a shop's page: <payee-only>. Version ${version}. MIT licence. Source: ${SOURCE}, packages/checkout */`,
};

/** The package that a bundled file belongs to, or null for a file of ours. */
function packageOf(input: string): string | null {
  const at = input.lastIndexOf('node_modules/');
  const name = at < 0 ? null : /^(?:@[^/]+\/)?[^/]+/.exec(input.slice(at + 'node_modules/'.length))?.[0];
  return name ? resolve(ROOT, input.slice(0, at), 'node_modules', name) : null;
}

/** The licences of what the bundler really took in: one without a licence text stops the build. */
function notices(inputs: string[]): string {
  const folders = [...new Set(inputs.map(packageOf).filter((f) => f !== null))];
  const parts = folders.map((folder) => {
    const { name, version: v, license } = JSON.parse(readFileSync(resolve(folder, 'package.json'), 'utf8')) as Record<string, string>;
    const file = readdirSync(folder).find((f) => /^licen[cs]e(\.(md|txt))?$/i.test(f));
    if (!file || !license) throw new Error(`${name} brings no licence`);
    return `${name} ${v} (${license})\n\n${textIn(resolve(folder, file))}`;
  });
  return ['Payee Only (MIT)\n\n' + ours, ...parts.sort()].join(`\n\n${'-'.repeat(78)}\n\n`).replaceAll('*/', '* /');
}

/** The style sheet stands in the source as a readable text. Visitors load it without its spaces. */
const smallStyles: Plugin = {
  name: 'small-styles',
  setup: (b) =>
    b.onLoad({ filter: /src[\\/]button\.ts$/ }, async ({ path }) => {
      const source = readFileSync(path, 'utf8');
      const css = /(?<=const CSS = `)[^`]+(?=`;)/.exec(source)![0];
      const { code } = await transform(css, { loader: 'css', minify: true });
      return { contents: source.replace(css, () => code.trim()), loader: 'ts' };
    }),
};

/** Bundles one file. Nothing is written. */
export async function bundle(which: 'server' | 'button'): Promise<string> {
  const isButton = which === 'button';
  const r = await build({
    absWorkingDir: ROOT,
    entryPoints: [`src/${which}.ts`],
    bundle: true,
    format: 'esm',
    // No module of Node for the server file either: then it runs in every runtime with fetch and Web Crypto.
    platform: 'browser',
    target: isButton ? 'es2022' : 'es2023',
    minify: isButton,
    plugins: isButton ? [smallStyles] : [],
    charset: 'utf8',
    legalComments: 'none',
    write: false,
    metafile: true,
    logLevel: 'warning',
  });
  const taken = Object.entries(Object.values(r.metafile.outputs)[0]!.inputs).filter(([, part]) => part.bytesInOutput > 0).map(([input]) => input);
  const text = r.outputFiles[0]!.text;
  if (isButton) return `${HEAD.button}\n${text}`;
  // The folders of the package manager have other names on other systems. "viem/_esm/…" says as much.
  const plain = text.replace(/^(\s*\/\/ |\s*")(?:\.\.\/)+(?:.*node_modules\/)?/gm, '$1').replace(/^\/\/ src\//gm, '// packages/checkout/src/').replace(/^\/\/ core\//gm, '// packages/core/');
  return `${HEAD.server}\n${plain}\n/*! Licences of what is in this file\n\n${notices(taken)}\n*/\n`;
}

if (import.meta.main) {
  const dist = resolve(ROOT, 'dist');
  if (existsSync(dist)) rmSync(dist, { recursive: true });
  // Types first: the compiler makes the folder.
  const tsc = resolve(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin/tsc');
  execFileSync(process.execPath, [tsc, '-p', 'tsconfig.build.json'], { cwd: ROOT, stdio: 'inherit' });
  for (const which of ['server', 'button'] as const) {
    writeFileSync(resolve(dist, `payee-only-${which}.js`), await bundle(which));
    writeFileSync(resolve(dist, `payee-only-${which}.d.ts`), textIn(resolve(dist, 'types', `${which}.d.ts`)) + '\n');
  }
  rmSync(resolve(dist, 'types'), { recursive: true });
}
