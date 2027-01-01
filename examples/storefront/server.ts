// A shop that takes USDT on BNB Chain, paid from ZEC, with the payment button of Payee Only. It holds no key.
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { anvilNode, isAnvil } from './local.ts';
import { canBePaid, homePage, messagePage, orderPage, policy } from './pages.ts';
import { BUTTON_FILE, readPayment, type ReadOptions } from './payee-only.ts';
import { openShop, ordersFileFrom, type Shop } from './shop.ts';

// No pay button there: the pay page works on the real chain and with real money.
export const LOCAL_CHAIN = 'This server reads a local test chain. No real money. Do not pay this order.';
const MAX_BODY = 1024;
const BUTTON = readFileSync(BUTTON_FILE);

function send(res: ServerResponse, status: number, body: string | Buffer, headers: OutgoingHttpHeaders = {}): void {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': policy(false),
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(body);
}

function sameOrigin(req: IncomingMessage): boolean {
  // With Referrer-Policy: no-referrer a browser sends "Origin: null" with its own form, so Sec-Fetch-Site is read first.
  const site = req.headers['sec-fetch-site'];
  return site ? site === 'same-origin' : req.headers.origin === `http://${req.headers.host}`;
}

async function handle(shop: Shop, notice: string | null, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const refuse = (status: number, text: string, headers?: OutgoingHttpHeaders) => send(res, status, messagePage(text), headers);
  // Another site can point its own name at 127.0.0.1. Behind a proxy, put the public host name of the shop here.
  const port = req.socket.localPort;
  if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host ?? '')) return refuse(403, 'Unknown host name');
  const path = (req.url ?? '').split('?')[0]!;
  const [, id, status] = /^\/orders\/([0-9a-f]{32})(\/status)?$/.exec(path) ?? [];
  const isButton = path === '/payee-only-button.js';
  const method = path === '/' || id || isButton ? 'GET' : path === '/orders' ? 'POST' : null;
  if (!method) return refuse(404, 'Not found');
  if (req.method !== method) return refuse(405, 'Method not allowed', { allow: method });

  if (isButton) return send(res, 200, BUTTON, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
  if (id) {
    const found = await shop.check(id);
    if (!found) return refuse(404, 'Not found');
    const { state, expired } = found.reading;
    // What the button asks. It says nothing that the order page does not say: a shipped order was paid, also when nobody can read that now.
    const shown = found.order.shippedAt && state !== 'overpaid' ? 'paid' : state;
    if (status) return send(res, 200, JSON.stringify({ state: shown, expired }), { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return send(res, 200, orderPage(notice, found, shop.payLink(found.order)), { 'cache-control': 'no-store', 'content-security-policy': policy(canBePaid(notice, found)) });
  }
  if (method === 'GET') return send(res, 200, homePage(notice));

  if (!sameOrigin(req)) return refuse(403, 'This form must be sent from the shop');
  // A body without a stated length is refused too.
  if (!(Number(req.headers['content-length']) <= MAX_BODY)) return refuse(413, 'Request too large', { connection: 'close' });
  let body = '';
  for await (const chunk of req) body += chunk;
  const order = shop.create(new URLSearchParams(body).get('product') ?? '');
  if (!order) return refuse(400, 'No such product');
  send(res, 303, '', { location: `/orders/${order.id}` });
}

export function createShopServer(shop: Shop, notice: string | null) {
  return createServer((req, res) => {
    handle(shop, notice, req, res).catch((e) => {
      console.error(e);
      if (!res.headersSent) send(res, 500, messagePage('Something failed on the server'));
    });
  });
}

async function start(env: NodeJS.ProcessEnv): Promise<void> {
  if (!env.PAYEE) throw new Error('set PAYEE to the checksummed address that is to be paid. There is no default.');
  const local = env.RPC_URL ? await isAnvil(env.RPC_URL) : false;
  // One object for all reads: the memory of readPayment belongs to it. With RPC_URL that one node alone is believed.
  const own = env.RPC_URL && (local ? anvilNode(env.RPC_URL) : [{ operator: 'my own node', urls: [env.RPC_URL] }]);
  const reading: ReadOptions = { timeLimit: 10_000, ...(own && { nodes: own }) };
  const shop = openShop({
    payee: env.PAYEE,
    payOrigin: env.PAY_ORIGIN || 'http://localhost:5175',
    ordersFile: ordersFileFrom(env, local),
    read: (payment) => readPayment(payment, reading),
  });
  const notice = local ? LOCAL_CHAIN : null;
  const server = createShopServer(shop, notice).listen(Number(env.PORT || 5180), '127.0.0.1', () => {
    if (notice) console.log(notice);
    console.log(`shop on http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  });
  for (;;) {
    await sleep(60_000);
    await shop.checkAll();
  }
}

if (import.meta.main) {
  start(process.env).catch((e) => {
    console.error(`cannot start: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
}
