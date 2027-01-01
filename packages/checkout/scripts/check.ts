// What the two files must be, checked on the built files themselves. Each line that is printed is a reason not to ship them.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { transform, build } from 'esbuild';
import { bundle } from './build.ts';

/** A visitor of the shop loads it on every order page. */
const MOST_GZIP = 5000;
/** The only hosts that each file may ever ask or link to. */
const HOSTS = {
  server: [
    'payeeonly.vercel.app',
    'bsc-dataseed.bnbchain.org', 'bsc-dataseed1.defibit.io', 'bsc-dataseed1.ninicoin.io', 'bsc.api.pocket.network', 'bsc-rpc.publicnode.com', 'rpc-bnb.blockmachine.io',
  ],
  button: ['www.w3.org'], // the name of SVG, no address
};
/** Named in comments and in the error texts of the libraries: where a developer can read more. */
const NAMED = ['github.com', 'paulmillr.com', 'abitype.dev', 'viem.sh', 'oxlib.sh', 'docs.soliditylang.org', 'docs.walletconnect.com', '4byte.sourcify.dev'];
/** docs/SPEC.md section 2. The libraries in the server file have such words in texts of their own. */
const FORBIDDEN = /anonym\w*|untrace\w*|guarante\w*|private\s+payment|zero[\s-]+risk|\bsecure\w*/i;

export async function problemsOf(which: 'server' | 'button', text: string): Promise<string[]> {
  const found: string[] = [];
  const say = (bad: unknown, what: string): void => void (bad && found.push(`payee-only-${which}.js ${what}`));
  // The parser finds every import, also one that is made while the program runs. An import of another file ends up in this list.
  const parsed = await build({ stdin: { contents: text, loader: 'js' }, bundle: true, format: 'esm', write: false, metafile: true, logLevel: 'silent', plugins: [{ name: 'outside', setup: (b) => b.onResolve({ filter: /./ }, ({ path }) => ({ path, external: true })) }] });
  const imports = Object.values(parsed.metafile.inputs).flatMap((i) => i.imports.map((x) => x.path));
  say(imports.length, `imports ${imports.join(', ')}`);
  // Without comments, and with names and texts as they run.
  const { code } = await transform(text, { loader: 'js', minifyWhitespace: true, legalComments: 'none' });
  for (const word of ['eval(', 'Function(', 'innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'localStorage', 'sessionStorage', 'document.cookie', 'indexedDB', 'require(', 'process.env', 'import.meta', 'import(']) {
    say(new RegExp(`(?<![\\w$])${word.replace(/[.()]/g, '\\$&')}`).test(code), `holds "${word}"`);
  }
  const allowed = [...HOSTS[which], ...(which === 'server' ? NAMED : [])];
  for (const [, host] of code.matchAll(/(?:https?|wss?):\/\/([\w.-]+)/g)) say(!allowed.includes(host!), `names the host ${host}`);
  if (which === 'button') {
    const size = gzipSync(text, { level: 9 }).length;
    say(size > MOST_GZIP, `has ${size} bytes in gzip, more than ${MOST_GZIP}`);
    say(FORBIDDEN.exec(code), `says "${FORBIDDEN.exec(code)?.[0]}"`);
    say(/\bfetch\b.*\bfetch\(/.test(code), 'asks at more than one place');
  }
  return found;
}

if (import.meta.main) {
  const dist = resolve(import.meta.dirname, '../dist');
  let problems: string[] = [];
  for (const which of ['server', 'button'] as const) {
    const text = readFileSync(resolve(dist, `payee-only-${which}.js`), 'utf8');
    problems = problems.concat(await problemsOf(which, text));
    if ((await bundle(which)) !== text) problems.push(`payee-only-${which}.js is not what the sources give: build it again`);
    if (/\b(import|require)\b/.test(readFileSync(resolve(dist, `payee-only-${which}.d.ts`), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''))) problems.push(`payee-only-${which}.d.ts needs another file`);
    console.log(`payee-only-${which}.js: ${text.length} characters, ${gzipSync(text, { level: 9 }).length} bytes in gzip`);
  }
  for (const p of problems) console.error(p);
  if (problems.length) process.exit(1);
}
