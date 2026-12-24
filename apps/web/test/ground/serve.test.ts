import { writeFileSync } from 'node:fs';
import { request, type IncomingHttpHeaders } from 'node:http';
import { createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { headersOf } from '../../scripts/policy.ts';
import { serve } from '../../scripts/serve.ts';
import { PAGES } from '../../src/pages.ts';
import { inFolder, smallSite, type Files } from './folder.ts';

interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}
/** A request as it is written: `fetch` would clean the address before it is sent. */
const ask = (origin: string, path: string, o: { method?: string; host?: string; gzip?: boolean } = {}): Promise<Answer> =>
  new Promise((done, fail) => {
    const { port } = new URL(origin);
    const req = request({ host: o.host ?? '127.0.0.1', port, path, method: o.method ?? 'GET', headers: o.gzip ? { 'accept-encoding': 'br, gzip' } : {} }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (p: Buffer) => parts.push(p));
      res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts) }));
    });
    req.on('error', fail);
    req.end();
  });
const withServer = (files: Files, work: (origin: string, folder: string) => Promise<void>): Promise<void> =>
  inFolder(files, async (folder) => {
    const { origin, close } = await serve(0, folder);
    try {
      await work(origin, folder);
    } finally {
      await close();
    }
  });
const small = smallSite();

describe('the built site is served as a static host does it', () => {
  test('every page at its clean address, with its headers', () =>
    withServer(small, async (origin) => {
      for (const page of PAGES) {
        const { status, headers, body } = await ask(origin, page.path);
        expect([status, headers['content-type'], body.toString()], page.path).toEqual([200, 'text/html; charset=utf-8', small[`${page.name}.html`]]);
        for (const [name, value] of Object.entries(headersOf(page))) expect(headers[name.toLowerCase()], `${page.path} ${name}`).toBe(value);
      }
      expect((await ask(origin, '/pay?from=chat')).status).toBe(200);
    }));

  test('every file with its content type', () =>
    withServer({ ...small, 'icon.png': 'x', 'robots.txt': 'x' }, async (origin) => {
      const types: Record<string, string> = { '/assets/pay.js': 'text/javascript; charset=utf-8', '/assets/app.css': 'text/css; charset=utf-8', '/assets/chivo.woff2': 'font/woff2', '/favicon.svg': 'image/svg+xml', '/icon.png': 'image/png', '/robots.txt': 'text/plain; charset=utf-8' };
      for (const [path, type] of Object.entries(types)) expect((await ask(origin, path)).headers['content-type'], path).toBe(type);
      expect((await ask(origin, '/assets/pay.js')).headers['cache-control']).toBe('public, max-age=31536000, immutable');
      expect((await ask(origin, '/favicon.svg')).headers['cache-control']).toBeUndefined();
    }));

  test('an ending it does not know stops it at the start', () =>
    inFolder({ ...small, 'film.xyz': 'x' }, (folder) => expect(serve(0, folder)).rejects.toThrow('/film.xyz has an ending')));

  test('text is compressed for a browser that asks for it, a font never', () =>
    withServer(small, async (origin) => {
      const packed = await ask(origin, '/pay', { gzip: true });
      expect([packed.headers['content-encoding'], packed.headers.vary]).toEqual(['gzip', 'Accept-Encoding']);
      expect(gunzipSync(packed.body).toString()).toBe(small['pay.html']);
      const plain = await ask(origin, '/pay');
      expect([plain.headers['content-encoding'], plain.headers.vary]).toEqual([undefined, 'Accept-Encoding']);
      const font = await ask(origin, '/assets/chivo.woff2', { gzip: true });
      expect([font.headers['content-encoding'], font.body]).toEqual([undefined, small['assets/chivo.woff2']]);
    }));

  test('HEAD says what GET would send, and sends nothing', () =>
    withServer(small, async (origin) => {
      for (const path of ['/pay', '/no/such/page']) {
        const [head, get] = [await ask(origin, path, { method: 'HEAD' }), await ask(origin, path)];
        expect(head.body).toHaveLength(0);
        expect({ ...head.headers, date: '' }).toEqual({ ...get.headers, date: '' });
      }
    }));

  test('any other method is refused', () =>
    withServer(small, async (origin) => {
      for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
        const { status, headers, body } = await ask(origin, '/pay', { method });
        expect([status, headers.allow, body.length], method).toEqual([405, 'GET, HEAD', 0]);
      }
    }));
});

describe('nothing else is served', () => {
  test('an address without a file gets 404.html and the status 404', () =>
    withServer(small, async (origin) => {
      for (const path of ['/no/such/page', '/pay.html', '/pay/', '/PAY', '/assets/', '/index', '/%', '/_headers', '/.server/render.js']) {
        const { status, headers, body } = await ask(origin, path);
        expect([status, headers['content-type'], body.toString()], path).toEqual([404, 'text/html; charset=utf-8', small['404.html']]);
        expect(headers['referrer-policy'], path).toBe('no-referrer');
      }
    }));

  test('a browser keeps no answer for a file that is missing', () =>
    withServer(small, async (origin) => {
      for (const path of ['/assets/gone-1a2b.js', '/no/such/page']) {
        const { status, headers } = await ask(origin, path);
        expect([status, headers['cache-control']], path).toEqual([404, 'no-store']);
      }
    }));

  test('no request reaches a file beside the folder, or one that came after the start', () =>
    withServer(small, async (origin, folder) => {
      writeFileSync(join(folder, 'later.html'), 'later');
      const name = folder.split(/[\\/]/).at(-1);
      for (const path of ['/later', '/../serve.ts', '/%2e%2e/serve.ts', '/..%2fserve.ts', '/..%5cserve.ts', '/..\\serve.ts', `/../${name}/pay.html`, '//etc/passwd', '/assets/../pay', '/C:/secret.txt', 'http://example.com/pay']) {
        const { status, body } = await ask(origin, path);
        expect([status, body.toString()], path).toEqual([404, small['404.html']]);
      }
    }));

  test('it listens on both loopback addresses and on no other', () =>
    withServer(small, async (origin) => {
      const all = Object.values(networkInterfaces()).flatMap((i) => i ?? []);
      expect((await ask(origin, '/pay')).status).toBe(200);
      if (all.some((a) => a.address === '::1')) expect((await ask(origin, '/pay', { host: '::1' })).status).toBe(200);
      const outside = all.find((a) => !a.internal && a.family === 'IPv4');
      if (outside) await expect(ask(origin, '/pay', { host: outside.address })).rejects.toThrow('ECONNREFUSED');
    }));
});

describe('it starts, or says why not', () => {
  test('without a built site', () => inFolder({}, (folder) => expect(serve(0, folder)).rejects.toThrow('Run the script "build" first.')));

  test('on a port that is in use on one of the two addresses it does not start at all', () =>
    inFolder(small, async (folder) => {
      for (const host of ['127.0.0.1', '::1']) {
        const other = createServer();
        const port = await new Promise<number>((done) => other.listen({ host, port: 0 }, () => done((other.address() as { port: number }).port)));
        await expect(serve(port, folder), host).rejects.toMatchObject({ code: 'EADDRINUSE' });
        await new Promise((done) => other.close(done));
        // Nothing stayed behind: the port is free on both.
        const { close } = await serve(port, folder);
        await close();
      }
    }));
});
