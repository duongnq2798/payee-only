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
/** A connection that does not come about says nothing about the site, so it is tried again. An answer of the site is taken as it is. */
async function ask(address: string, left = 3): Promise<{ answer: Response; got: Buffer }> {
  try {
    // The film is 17 MB, and three others come at the same time.
    const answer = await fetch(origin + address, { redirect: 'manual', signal: AbortSignal.timeout(address.endsWith('.mp4') ? 180_000 : 30_000) });
    return { answer, got: Buffer.from(await answer.arrayBuffer()) };
  } catch (e) {
    if (left === 0) throw new Error(`${address} could not be asked`, { cause: e });
    return ask(address, left - 1);
  }
}

/** The headers of `answer` that differ from what this address shall send. */
function compare(address: string, answer: Response, shall: Record<string, string>): void {
  for (const [name, value] of Object.entries(shall)) if (answer.headers.get(name) !== value) problems.push(`${address} sends ${name}: ${answer.headers.get(name)}, not ${value}`);
  const cookie = answer.headers.get('set-cookie');
  if (cookie) problems.push(`${address} sets a cookie: ${cookie.split('=')[0]}`);
}

const files = [...site].filter(([file]) => file !== '/_headers');
const waiting = [...files];
async function look(): Promise<void> {
  for (let next = waiting.shift(); next; next = waiting.shift()) {
    const [file, body] = next;
    const address = file === '/index.html' ? '/' : file.replace(/\.html$/, '');
    const { answer, got } = await ask(address);
    if (answer.status !== 200) problems.push(`${address} answers ${answer.status}`);
    if (!got.equals(body)) problems.push(`${address} is not the built file (${got.length} bytes, built ${body.length})`);
    compare(address, answer, headersFor(address, rules));
  }
}
// Four at a time.
await Promise.all(Array.from({ length: 4 }, look));
const unknown = ['/no/such/page', '/assets/no-such-file.js', '/_headers', '/pay.html'];
for (const address of unknown) {
  const { answer, got } = await ask(address);
  if (answer.status !== 404) problems.push(`${address} answers ${answer.status}, not 404`);
  if (got.toString() !== textOf(site, '/404.html')) problems.push(`${address} does not show the page for an unknown address`);
  compare(address, answer, { ...(rulesOf()[0]?.[1] ?? {}), 'Cache-Control': 'no-store' });
}
for (const p of problems) console.error(p);
console.log(problems.length === 0 ? `${origin}: ${files.length} files and ${unknown.length} unknown addresses answer as built.` : `${problems.length} differences.`);
process.exitCode = problems.length === 0 ? 0 : 1;
