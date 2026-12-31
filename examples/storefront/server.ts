// A shop that takes USDT on BNB Chain, paid from ZEC: a link and one contract read. It holds no key.
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { BNB_RPC_URL, USDT_DECIMALS } from '@zecpay/core';
import { createPublicClient, formatUnits, http, type Address } from 'viem';
import { PRODUCTS, loadDeployment, openShop, ordersFileFrom, type Checked, type Shop } from './shop.ts';

export const NOT_DEPLOYED = 'The contract is not deployed yet: nobody can pay this order.';
// No pay button there: the pay page works on the real chain and with real money.
export const LOCAL_CHAIN = 'This server reads a local test chain. No real money. Do not pay this order.';
const MAX_BODY = 1024;

const STYLE = 'body{font:16px/1.5 system-ui;max-width:34rem;margin:2rem auto;padding:0 1rem;overflow-wrap:break-word}'
  + '.button,button{display:inline-block;padding:.5rem 1rem;border:0;border-radius:.4rem;background:#111;color:#fff;font:inherit;text-decoration:none}';
// No script runs on these pages. The one style block is allowed by its hash.
const CSP = `default-src 'none'; style-src 'sha256-${createHash('sha256').update(STYLE).digest('base64')}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`;

const esc = (value: unknown): string => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const usdt = (amount: bigint): string => `${formatUnits(amount, USDT_DECIMALS)} USDT`;

function page(title: string, notice: string | null, body: string, head = ''): string {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${head}`
    + `<title>${esc(title)}</title><style>${STYLE}</style>${notice ? `<p><strong>${esc(notice)}</strong></p>` : ''}${body}`;
}

function homePage(notice: string | null): string {
  const products = Object.entries(PRODUCTS).map(([key, p]) =>
    `<form method="post" action="/orders"><p>${esc(p.name)}, ${esc(usdt(p.price))} `
    + `<button name="product" value="${esc(key)}">Order</button></p></form>`);
  return page('Example shop', notice, `<h1>Example shop</h1>${products.join('')}`);
}

/** What the payer should do now. Whatever is sent goes to the shop, so the button is there only when nothing has come. */
function nextStep(notice: string | null, { order, state, arrived, expired }: Checked, link: string): string {
  if (order.shippedAt) return `Shipped: ${esc(order.shippedAt)}`;
  if (state === 'Paid' || state === 'Overpaid') return 'Paid, but seen more than a day after the time above. The shop decides what to do.';
  if (state === 'Arrived (waiting for settle)') return 'Do not pay again. Anyone can call settle on the contract. The money can only go to the shop.';
  if (state === 'Part of it came') {
    return `Came: ${esc(usdt(arrived))}. Missing: ${esc(usdt(order.terms.amount - arrived))}. `
      + 'The pay link asks for the full amount, so do not use it again. Ask the shop.';
  }
  if (state !== 'Open') return 'If you have paid, wait. Do not pay again.';
  if (expired) return 'The time to pay is over. If you have paid, wait. If not, make a new order.';
  if (notice) return '';
  // The salt is after the # of the link. A browser does not send that part to the server of the pay page.
  return `<a class="button" rel="noreferrer" href="${esc(link)}">Pay with ZEC</a></p>`
    + '<p>A payment usually takes a few minutes. Allow 15 minutes. If you have paid, wait. Do not pay twice.';
}

/** `notice` says why nobody should pay now, or is null. */
export function orderPage(notice: string | null, checked: Checked, link: string): string {
  const { product, terms } = checked.order;
  return page(terms.reference, notice,
    `<h1>${esc(terms.reference)}</h1>`
    + `<p>${esc(PRODUCTS[product]?.name ?? product)}</p>`
    + `<p>Amount: ${esc(usdt(terms.amount))} on BNB Chain</p>`
    + `<p>Pay before: ${esc(new Date(Number(terms.expiry) * 1000).toISOString())}</p>`
    + `<p>State: <strong>${esc(checked.state)}</strong></p><p>${nextStep(notice, checked, link)}</p>`,
    '<meta http-equiv="refresh" content="15">');
}

function send(res: ServerResponse, status: number, html: string, headers: OutgoingHttpHeaders = {}): void {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': CSP,
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(html);
}

function sameOrigin(req: IncomingMessage): boolean {
  // With Referrer-Policy: no-referrer a browser sends "Origin: null" with its own form, so Sec-Fetch-Site is read first.
  const site = req.headers['sec-fetch-site'];
  return site ? site === 'same-origin' : req.headers.origin === `http://${req.headers.host}`;
}

async function handle(shop: Shop, notice: string | null, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const refuse = (status: number, text: string, headers?: OutgoingHttpHeaders) => send(res, status, page(text, null, `<p>${esc(text)}</p>`), headers);
  // Another site can point its own name at 127.0.0.1. Behind a proxy, put the public host name of the shop here.
  const port = req.socket.localPort;
  if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host ?? '')) return refuse(403, 'Unknown host name');
  const path = (req.url ?? '').split('?')[0]!;
  const id = /^\/orders\/([0-9a-f]{32})$/.exec(path)?.[1];
  const method = path === '/' || id ? 'GET' : path === '/orders' ? 'POST' : null;
  if (!method) return refuse(404, 'Not found');
  if (req.method !== method) return refuse(405, 'Method not allowed', { allow: method });

  if (id) {
    const found = await shop.check(id);
    if (!found) return refuse(404, 'Not found');
    return send(res, 200, orderPage(notice, found, shop.payLink(found.order.terms)), { 'cache-control': 'no-store' });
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
      if (!res.headersSent) send(res, 500, page('Error', null, '<p>Something failed on the server.</p>'));
    });
  });
}

/** Gives up after about 10 seconds. With the defaults of viem a payer looks at an empty page for 40. */
export const connect = (rpc: string) => createPublicClient({ transport: http(rpc, { timeout: 5_000, retryCount: 1 }) });

/** True for a local test chain. The host name does not tell: a real node can run on this computer too. */
async function isAnvil(rpc: string): Promise<boolean> {
  try {
    return (await connect(rpc).request({ method: 'web3_clientVersion' })).startsWith('anvil/');
  } catch (e) {
    if (['127.0.0.1', 'localhost'].includes(new URL(rpc).hostname)) throw new Error('the node on this computer does not answer. Start it first.');
    return false; // some public nodes do not answer this question
  }
}

async function start(env: NodeJS.ProcessEnv): Promise<void> {
  if (!env.PAYEE) throw new Error('set PAYEE to the checksummed address that is to be paid. There is no default.');
  const rpc = env.RPC_URL || BNB_RPC_URL;
  const local = await isAnvil(rpc);
  const deployment = loadDeployment(env.DEPLOYMENT);
  const shop = openShop({
    payee: env.PAYEE as Address,
    payOrigin: env.PAY_ORIGIN || 'http://localhost:5175',
    ordersFile: ordersFileFrom(env, local),
    deployment,
    chain: connect(rpc),
  });
  const notice = local ? LOCAL_CHAIN : deployment.deployed ? null : NOT_DEPLOYED;
  const server = createShopServer(shop, notice).listen(Number(env.PORT || 5180), '127.0.0.1', () => {
    if (notice) console.log(notice);
    console.log(`shop on http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  });
}

if (import.meta.main) {
  start(process.env).catch((e) => {
    console.error(`cannot start: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
}
