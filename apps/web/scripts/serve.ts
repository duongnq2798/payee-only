// The built site as a static host serves it: clean addresses, the headers of its `_headers` file, compressed text,
// 404.html for everything else. `tsx scripts/serve.ts` serves dist on http://localhost:5175 and nowhere else.
import { existsSync } from 'node:fs';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { readSite, textOf, type Site } from './built.ts';
import { headersFor, type Headers } from './policy.ts';

export const DIST = fileURLToPath(new URL('../dist', import.meta.url));

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.vtt': 'text/vtt; charset=utf-8',
};
/** Files that a host compresses. The others are compressed already. */
const isText = (type: string): boolean => /charset|svg/.test(type);

interface Answer {
  body: Buffer;
  gzip: Buffer | null;
  headers: Headers;
}

/** Every address the site has, with its answer. Nothing else is ever looked up, so no request reaches a file outside the folder. */
function answersOf(site: Site): Map<string, Answer> {
  const rules = textOf(site, '/_headers');
  const answers = new Map<string, Answer>();
  for (const [file, body] of site) {
    if (file === '/_headers') continue;
    const type = TYPES[extname(file)];
    if (!type) throw new Error(`${file} has an ending that scripts/serve.ts knows no content type for. Add it there.`);
    const address = file === '/index.html' ? '/' : file.replace(/\.html$/, '');
    answers.set(address, { body, gzip: isText(type) ? gzipSync(body) : null, headers: { ...headersFor(address, rules), 'Content-Type': type } });
  }
  return answers;
}

/** The bytes a player asks for when somebody jumps in a film: from and to, or null when the file does not reach there. Undefined without a wish. */
function partOf(range: string | undefined, length: number): [from: number, to: number] | null | undefined {
  const asked = /^bytes=(\d*)-(\d*)$/.exec(range ?? '');
  if (!asked || (asked[1] === '' && asked[2] === '')) return undefined;
  const from = asked[1] === '' ? Math.max(0, length - Number(asked[2])) : Number(asked[1]);
  const to = asked[1] === '' || asked[2] === '' ? length - 1 : Math.min(length - 1, Number(asked[2]));
  return from <= to ? [from, to] : null;
}

function handlerOf(site: Site): RequestListener {
  const answers = answersOf(site);
  const missing = answers.get('/404') as Answer;
  const rules = textOf(site, '/_headers');
  return (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    const address = (req.url ?? '/').replace(/[?#].*$/s, '');
    const known = answers.get(address);
    // The rule for /assets lets a browser keep a file for a year. A file that is missing for a moment must not be missing that long.
    const { body, gzip, headers } = known ?? { ...missing, headers: { ...headersFor(address, rules), 'Cache-Control': 'no-store', 'Content-Type': TYPES['.html'] as string } };
    const packed = gzip !== null && /\bgzip\b/.test(String(req.headers['accept-encoding']));
    // What is not compressed can be had in parts, as every host gives it. Safari plays no film without that.
    const part = known && !gzip ? partOf(req.headers.range, body.length) : undefined;
    if (part === null) return void res.writeHead(416, { 'Content-Range': `bytes */${body.length}` }).end();
    const sent = packed ? gzip : part ? body.subarray(part[0], part[1] + 1) : body;
    const parts = known && !gzip ? { 'Accept-Ranges': 'bytes', ...(part ? { 'Content-Range': `bytes ${part[0]}-${part[1]}/${body.length}` } : {}) } : {};
    res.writeHead(part ? 206 : known ? 200 : 404, { ...headers, ...parts, ...(gzip ? { Vary: 'Accept-Encoding' } : {}), ...(packed ? { 'Content-Encoding': 'gzip' } : {}), 'Content-Length': sent.length });
    res.end(req.method === 'HEAD' ? undefined : sent);
  };
}

const codeOf = (e: unknown): string | undefined => (e as NodeJS.ErrnoException).code;

/** Listens on one address. Null when this computer does not have it (no IPv6). */
function listenOn(server: Server, host: string, port: number): Promise<number | null> {
  return new Promise((done, fail) => {
    server.once('error', (e) => (['EADDRNOTAVAIL', 'EAFNOSUPPORT'].includes(codeOf(e) ?? '') ? done(null) : fail(e)));
    server.listen({ host, port }, () => done((server.address() as AddressInfo).port));
  });
}

export interface Serving {
  origin: string;
  close(): Promise<void>;
}

/**
 * Serves a built site under `http://localhost:<port>`; port 0 takes a free one. It listens on both loopback addresses,
 * because a browser resolves `localhost` to either of them, and on no other.
 */
export async function serve(port: number, folder: string = DIST): Promise<Serving> {
  if (!existsSync(resolve(folder, '404.html'))) throw new Error('There is no built site yet. Run the script "build" first.');
  const handler = handlerOf(readSite(folder));
  const servers = [createServer(handler), createServer(handler)] as const;
  const close = async (): Promise<void> => {
    await Promise.all(
      servers.map((s) => {
        s.closeAllConnections();
        return new Promise((done) => s.close(done));
      }),
    );
  };
  try {
    const taken = await listenOn(servers[0], '127.0.0.1', port);
    if (taken === null) throw new Error('This computer has no IPv4 loopback address.');
    await listenOn(servers[1], '::1', taken);
    return { origin: `http://localhost:${taken}`, close };
  } catch (e) {
    await close();
    // The free port of the one address can be taken on the other.
    if (port === 0 && codeOf(e) === 'EADDRINUSE') return serve(0, folder);
    throw e;
  }
}

if (import.meta.main) {
  try {
    const { origin } = await serve(5175);
    console.log(`The built site is at ${origin}. A new build is served after a restart.`);
  } catch (e) {
    console.error(codeOf(e) === 'EADDRINUSE' ? 'Port 5175 is already in use. Stop the program that uses it, then start again.' : (e as Error).message);
    process.exitCode = 1;
  }
}
