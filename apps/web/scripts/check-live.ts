// Compares a public address with dist/: every file byte for byte, every header of scripts/policy.ts, and what an unknown
// address gets. `tsx scripts/check-live.ts https://<host>`. It only reads.
import { readSite, textOf } from './built.ts';
import { headersFor, rulesOf } from './policy.ts';
import { DIST } from './serve.ts';

const origin = process.argv[2]?.replace(/\/$/, '');
if (!origin) throw new Error('Name the address to look at.');
const site = readSite(DIST);
const rules = textOf(site, '/_headers');
const problems: string[] = [];
const ask = (address: string): Promise<Response> => fetch(origin + address, { redirect: 'manual', signal: AbortSignal.timeout(20_000) });

/** The headers of `answer` that differ from what this address shall send. */
function compare(address: string, answer: Response, shall: Record<string, string>): void {
  for (const [name, value] of Object.entries(shall)) if (answer.headers.get(name) !== value) problems.push(`${address} sends ${name}: ${answer.headers.get(name)}, not ${value}`);
  const cookie = answer.headers.get('set-cookie');
  if (cookie) problems.push(`${address} sets a cookie: ${cookie.split('=')[0]}`);
}

const files = [...site].filter(([file]) => file !== '/_headers');
await Promise.all(
  files.map(async ([file, body]) => {
    const address = file === '/index.html' ? '/' : file.replace(/\.html$/, '');
    const answer = await ask(address);
    const got = Buffer.from(await answer.arrayBuffer());
    if (answer.status !== 200) return void problems.push(`${address} answers ${answer.status}`);
    if (!got.equals(body)) problems.push(`${address} is not the built file (${got.length} bytes, built ${body.length})`);
    compare(address, answer, headersFor(address, rules));
  }),
);
const unknown = ['/no/such/page', '/assets/no-such-file.js', '/_headers', '/pay.html'];
for (const address of unknown) {
  const answer = await ask(address);
  if (answer.status !== 404) problems.push(`${address} answers ${answer.status}, not 404`);
  if ((await answer.text()) !== textOf(site, '/404.html')) problems.push(`${address} does not show the page for an unknown address`);
  compare(address, answer, { ...(rulesOf()[0]?.[1] ?? {}), 'Cache-Control': 'no-store' });
}
for (const p of problems) console.error(p);
console.log(problems.length === 0 ? `${origin}: ${files.length} files and ${unknown.length} unknown addresses answer as built.` : `${problems.length} differences.`);
process.exitCode = problems.length === 0 ? 0 : 1;
