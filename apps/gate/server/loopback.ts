// R1 (docs/gate-feedback-6.md): the page is served on both loopback addresses, because Chrome resolves `localhost` to
// 127.0.0.1 and to [::1]. Vite listens on 127.0.0.1; this file adds [::1] with the same handlers, and makes sure before
// the page is announced that neither address belongs to another program.
//
// A program that listens on all addresses (0.0.0.0 or [::]) does not conflict with a listener on a loopback address on
// Windows: the start goes on, and a connection to the loopback address reaches the more specific listener, this page.
import { createServer, type RequestListener, type Server } from 'node:http';
import type { PreviewServer, ViteDevServer } from 'vite';

export const pageAddress = (port: number): string => `http://localhost:${port}/`;

/** An address the page cannot be served on. The message is the whole text for the operator. */
export class AddressTaken extends Error {}

/** Listen on one address. Null when this computer does not have the address (no IPv6 loopback). */
export function listenOn(server: Server, host: string, port: number): Promise<Server | null> {
  return new Promise((done, fail) => {
    const onError = (e: NodeJS.ErrnoException) => {
      if (e.code === 'EADDRNOTAVAIL' || e.code === 'EAFNOSUPPORT') return done(null);
      const where = host.includes(':') ? `[${host}]` : host;
      fail(new AddressTaken(e.code === 'EADDRINUSE' ? `Port ${port} is already in use on ${where}. Stop the program that uses it, then start again.` : `Port ${port} cannot be used on ${where} (${e.code ?? 'unknown error'}).`));
    };
    server.once('error', onError);
    server.listen({ host, port, exclusive: true }, () => {
      server.off('error', onError);
      done(server);
    });
  });
}

/** Take [::1] for the handler and check 127.0.0.1, which Vite takes next. Null when there is no IPv6 loopback address. */
export async function secondListener(handler: RequestListener, port: number): Promise<Server | null> {
  const probe = await listenOn(createServer(), '127.0.0.1', port);
  if (!probe) throw new AddressTaken('This computer has no IPv4 loopback address.');
  await new Promise((ok) => probe.close(ok));
  return listenOn(createServer(handler), '::1', port);
}

/** For the plugin of vite.config.ts: runs before Vite listens and before it prints an address. */
export async function serveOnBothLoopbacks(server: PreviewServer | ViteDevServer, port: number): Promise<void> {
  server.printUrls = () => server.config.logger.info(`\n  Gate page: ${pageAddress(port)}\n`);
  let second: Server | null;
  try {
    second = await secondListener(server.middlewares, port);
  } catch (e) {
    if (!(e instanceof AddressTaken)) throw e;
    console.error(e.message);
    process.exit(1);
  }
  if (!second) return;
  const extra = second;
  // The live reload of the dev server is a WebSocket of Vite's own server.
  extra.on('upgrade', (...a) => server.httpServer?.emit('upgrade', ...a));
  server.httpServer?.once('close', () => {
    extra.close();
    extra.closeAllConnections();
  });
}
