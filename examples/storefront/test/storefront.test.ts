// The chain in these tests is FAKE: no node is asked and every number is made up. try-local.ts is the run on a real fork.
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { USDT_BNB, decodePayLink } from '@zecpay/core';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEPLOYMENT, fakeNode } from '../../../packages/checkout/test/fake-node.ts';
import { canBePaid, orderPage, policy } from '../pages.ts';
import { payLink, readPayment, type Payment, type PaymentReading, type PaymentState } from '../payee-only.ts';
import { LOCAL_CHAIN, createShopServer } from '../server.ts';
import { loadOrders, openShop, ordersFileFrom, type Checked, type Order } from '../shop.ts';

const folder = fileURLToPath(new URL('..', import.meta.url));
const PAYEE = '0x000000000000000000000000000000000000dEaD';
const PAY_ORIGIN = 'http://localhost:5175';
const scratch = mkdtempSync(join(tmpdir(), 'storefront-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let files = 0;
function setup(ordersFile = join(scratch, `orders-${++files}.json`)) {
  const chain = fakeNode({ slow: 1 });
  const reading = { freshFor: 0, nodes: [{ operator: 'fake', request: chain.request }] };
  // Every look at the clock is a second later, so a second shipping would carry another time.
  const clock = { start: 1_800_000_000_000, calls: 0, now: () => clock.start + clock.calls++ * 1000 };
  const shop = openShop({
    payee: PAYEE, payOrigin: PAY_ORIGIN, ordersFile, now: clock.now,
    read: async (payment) => ({ ...(await readPayment(payment, reading)), expired: clock.start > payment.expiry * 1000 }),
  });
  /** The buyer pays, and somebody settles. */
  const pay = (order: Order = loadOrders(ordersFile)[0]!, usdt = '5', settled = true): void => {
    chain.arrive(payLink(order.payment), usdt);
    if (settled) chain.settle(payLink(order.payment));
  };
  return { shop, chain, clock, ordersFile, pay };
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('over HTTP', () => {
  let t: ReturnType<typeof setup>;
  let server: Server;
  let base: string;
  beforeEach(async () => {
    t = setup();
    server = createShopServer(t.shop, null);
    base = await listen(server);
  });
  afterEach(() => new Promise((r) => server.close(r)));

  const post = (body: string, headers: Record<string, string> = { origin: base }) =>
    fetch(`${base}/orders`, { method: 'POST', body, headers, redirect: 'manual' });
  const order = async (body = 'product=stickers') => (await post(body)).headers.get('location')!;

  it('lists two products marked Example, under strict headers', async () => {
    const res = await fetch(base);
    const html = await res.text();
    expect(html.match(/Example: /g)).toHaveLength(2);
    expect(html).toContain('5.00 USDT');
    expect(html).not.toContain('<script');
    expect(res.headers.get('content-security-policy')).toMatch(/^default-src 'none'; style-src 'sha256-[^']+'; form-action 'self'/);
    expect(res.headers.get('content-security-policy')).not.toMatch(/script|unsafe/);
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('takes the price from its own list, never from the request', async () => {
    const res = await post('product=stickers&price=1&amount=1&payee=0x1111111111111111111111111111111111111111');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toMatch(/^\/orders\/[0-9a-f]{32}$/);
    const [stored] = loadOrders(t.ordersFile);
    expect(stored!.payment).toMatchObject({ chainId: 56, token: USDT_BNB, payee: PAYEE, amount: '5.00', reference: 'Order 1007' });
    expect(stored!.payment.salt).toMatch(/^0x[0-9a-f]{64}$/);
    expect(stored!.payment.expiry).toBeGreaterThanOrEqual(1_800_086_400);
    expect(stored!.payment.expiry).toBeLessThan(1_800_086_410);
  });

  it('shows a pay link that decodes to the stored terms, and no-store', async () => {
    const res = await fetch(base + (await order()));
    expect(res.headers.get('cache-control')).toBe('no-store');
    const html = await res.text();
    const link = /href="([^"]+#[^"]+)"/.exec(html)![1]!;
    expect(link.startsWith(`${PAY_ORIGIN}/pay#v1.`)).toBe(true);
    expect(payLink(loadOrders(t.ordersFile)[0]!.payment, { payOrigin: PAY_ORIGIN })).toBe(link);
    for (const text of ['Order 1007', '5.00 USDT', '<noscript><meta http-equiv="refresh"', 'Do not pay twice']) expect(html).toContain(text);
    expect(html.match(/<script[^>]*>/g)).toEqual(['<script type="module" src="/payee-only-button.js">']);
  });

  it('says it could not read, and calls nothing paid or open, for a wrong chain and for a reader that is down', async () => {
    const path = await order();
    t.pay();
    for (const broken of [{ chainId: 97 }, { down: true }]) {
      Object.assign(t.chain, { chainId: 56, down: false }, broken);
      const html = await (await fetch(base + path)).text();
      expect(html).toContain('>We could not read BNB Chain<');
      expect(html).not.toMatch(/>Paid<|shipped|payee-only|#v1/);
    }
    expect(loadOrders(t.ordersFile)[0]!.shippedAt).toBeUndefined();
  });

  it('ships once when 20 requests see the payment at the same time', async () => {
    const path = await order();
    t.pay();
    const pages = await Promise.all(Array.from({ length: 20 }, async () => (await fetch(base + path)).text()));
    const shippedAt = loadOrders(t.ordersFile)[0]!.shippedAt!;
    expect(shippedAt).toBeTruthy();
    for (const html of pages) expect(html).toContain(`Marked as shipped: ${new Date(shippedAt).toUTCString()}`);
    expect(pages[0]).not.toMatch(/#v1|payee-only/); // no pay button on a paid order
  });

  it('keeps orders, numbers and the shipping time across a restart', async () => {
    const path = await order();
    t.pay();
    await fetch(base + path);
    const [stored] = loadOrders(t.ordersFile);
    const again = setup(t.ordersFile);
    again.clock.start += 3_600_000;
    again.pay();
    const found = await again.shop.check(stored!.id);
    expect(found!.order).toEqual(stored); // with the first shipping time
    expect(again.shop.create('shirt')!.payment.reference).toBe('Order 1008');
    expect(loadOrders(t.ordersFile)).toHaveLength(2);
  });

  it('accepts its own form as a browser sends it, and no other', async () => {
    // With Referrer-Policy: no-referrer a browser sends "Origin: null" from the shop's own page.
    expect((await post('product=shirt', { origin: 'null', 'sec-fetch-site': 'same-origin' })).status).toBe(303);
    expect((await post('product=shirt')).status).toBe(303);
    const refused: Record<string, string>[] = [
      {}, { origin: 'null' }, { origin: 'https://other.example' }, { origin: base, 'sec-fetch-site': 'cross-site' },
    ];
    for (const headers of refused) expect((await post('product=shirt', headers)).status).toBe(403);
    expect(loadOrders(t.ordersFile)).toHaveLength(2);
  });

  it('refuses a host name that is not its own, as in DNS rebinding', async () => {
    const { port } = new URL(base);
    const ask = (host: string) => new Promise<number>((resolve, reject) => {
      const body = 'product=stickers';
      const headers = { host, origin: `http://${host}`, 'sec-fetch-site': 'same-origin', 'content-length': body.length };
      const req = request(`${base}/orders`, { method: 'POST', headers }, (res) => { res.resume(); resolve(res.statusCode!); });
      req.on('error', reject);
      req.end(body);
    });
    expect(await ask(`other.example:${port}`)).toBe(403);
    expect(loadOrders(t.ordersFile)).toHaveLength(0);
    expect(await ask(`localhost:${port}`)).toBe(303);
  });

  it('does not ship by itself when the payment is seen long after the expiry', async () => {
    const path = await order();
    t.pay();
    t.clock.start += 49 * 3_600_000;
    const html = await (await fetch(base + path)).text();
    expect(html).toContain('The shop decides');
    expect(html).not.toMatch(/shipped|#v1/);
    expect(loadOrders(t.ordersFile)[0]!.shippedAt).toBeUndefined();
    t.clock.start -= 2 * 3_600_000; // late, but within a day of the expiry
    expect(await (await fetch(base + path)).text()).toContain('Marked as shipped: ');
  });

  it('is not shipped when the order file cannot be written', async () => {
    const dir = mkdtempSync(join(scratch, 'gone-'));
    const gone = setup(join(dir, 'orders.json'));
    const made = gone.shop.create('stickers')!;
    gone.pay(made);
    rmSync(dir, { recursive: true });
    expect(() => gone.shop.create('shirt')).toThrow();
    await expect(gone.shop.check(made.id)).rejects.toThrow();
    expect(made.shippedAt).toBeUndefined();
  });

  it('tells the button the state and whether the time is over, and nothing else', async () => {
    const path = await order();
    const look = async () => {
      const res = await fetch(`${base}${path}/status`);
      expect([res.status, res.headers.get('content-type'), res.headers.get('cache-control'), res.headers.get('x-content-type-options')]).toEqual([200, 'application/json', 'no-store', 'nosniff']);
      return res.json();
    };
    expect(await look()).toEqual({ state: 'open', expired: false });
    t.pay(undefined, '2', false);
    expect(await look()).toEqual({ state: 'part', expired: false });
    t.pay(undefined, '3', false);
    expect(await look()).toEqual({ state: 'arrived', expired: false });
    expect(loadOrders(t.ordersFile)[0]!.shippedAt).toBeUndefined();
    t.chain.settle(payLink(loadOrders(t.ordersFile)[0]!.payment));
    expect(await look()).toEqual({ state: 'paid', expired: false });
    expect(loadOrders(t.ordersFile)[0]!.shippedAt).toBeTruthy(); // the order page does not have to be open
    t.pay(undefined, '1');
    expect(await look()).toEqual({ state: 'overpaid', expired: false });
    // It was shipped because it was paid, whatever the nodes say now.
    t.chain.down = true;
    expect(await look()).toEqual({ state: 'paid', expired: false });
    Object.assign(t.chain, { down: false });
    t.clock.start += 25 * 3_600_000;
    expect(await look()).toEqual({ state: 'overpaid', expired: true });
  });

  it('notices a payment whose buyer has closed the page, and looks at an order until it is too late to ship by itself', async () => {
    const [closed, late, open] = ['stickers', 'shirt', 'stickers'].map((product) => t.shop.create(product)!) as [Order, Order, Order];
    await t.shop.checkAll();
    expect(loadOrders(t.ordersFile).some((o) => o.shippedAt)).toBe(false);
    t.pay(closed);
    await t.shop.checkAll();
    expect(loadOrders(t.ordersFile).map((o) => Boolean(o.shippedAt))).toEqual([true, false, false]);
    // Two are left to ask for, and one that is shipped is not.
    const asked = async (): Promise<number> => {
      const before = t.chain.count('eth_chainId');
      await t.shop.checkAll();
      return t.chain.count('eth_chainId') - before;
    };
    expect(await asked()).toBe(2);
    t.clock.start += 47 * 3_600_000; // over, and less than a day ago
    t.pay(late, '20');
    await t.shop.checkAll();
    expect(loadOrders(t.ordersFile).map((o) => Boolean(o.shippedAt))).toEqual([true, true, false]);
    t.clock.start += 2 * 3_600_000;
    expect(await asked()).toBe(0);
    t.pay(open);
    expect(open.shippedAt).toBeUndefined();
  });

  it('serves the button itself, under a policy that lets it ask this shop only, on the one page that needs it', async () => {
    const js = await fetch(`${base}/payee-only-button.js`);
    expect(js.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(await js.text()).toMatch(/^\/\*! Payee Only, the button/);
    const path = await order();
    const csp = async () => (await fetch(base + path)).headers.get('content-security-policy');
    expect(await csp()).toBe(`${policy(false)}; script-src 'self'; connect-src 'self'; require-trusted-types-for 'script'; trusted-types 'none'`);
    expect(await csp()).not.toMatch(/unsafe|https?:/);
    t.pay();
    expect(await csp()).toBe(policy(false));
  });

  it('refuses unknown products, big bodies, other methods, other paths and unknown orders', async () => {
    for (const body of ['', 'product=car', 'product=__proto__', 'product=toString']) expect((await post(body)).status).toBe(400);
    expect((await post(`product=shirt&x=${'x'.repeat(2000)}`)).status).toBe(413);
    // A chunked body states no length.
    const chunked = await new Promise<number>((resolve, reject) => {
      const req = request(`${base}/orders`, { method: 'POST', headers: { origin: base } }, (res) => resolve(res.statusCode!));
      req.on('error', reject);
      req.write('product=shirt');
      req.end();
    });
    expect(chunked).toBe(413);
    for (const [method, path, status] of [
      ['PUT', '/', 405], ['DELETE', '/orders', 405], ['GET', '/orders', 405], ['POST', `/orders/${'0'.repeat(32)}`, 405],
      ['GET', `/orders/${'0'.repeat(32)}`, 404], ['GET', `/orders/${'0'.repeat(32)}/status`, 404], ['POST', `/orders/${'0'.repeat(32)}/status`, 405],
      ['POST', '/payee-only-button.js', 405], ['GET', '/payee-only-server.js', 404], ['GET', '/orders.json', 404], ['GET', '/orders/..%2Fserver.ts', 404], ['GET', '/shop.ts', 404],
    ] as const) {
      expect((await fetch(base + path, { method })).status, `${method} ${path}`).toBe(status);
    }
    expect(loadOrders(t.ordersFile)).toHaveLength(0);
  });
});

describe('the page of an order', () => {
  const payment: Payment = { ...openShop({ payee: PAYEE, payOrigin: PAY_ORIGIN, ordersFile: join(scratch, 'one.json'), read: () => Promise.reject() }).create('stickers')!.payment, salt: `0x${'11'.repeat(32)}` };
  const order: Order = { id: 'a'.repeat(32), product: 'stickers', payment };
  const checked = (state: PaymentState, over: Partial<PaymentReading> = {}): Checked =>
    ({ order, reading: { state, expired: false, settled: '0.00', waiting: '0.00', missing: '5.00', block: 1, nodes: ['fake'], reason: null, ...over } });
  const show = (state: PaymentState, notice: string | null = null, over: Partial<PaymentReading> = {}) => orderPage(notice, checked(state, over), 'the-link');

  it('has the pay button only for an open order that can still be paid', () => {
    expect(show('open')).toContain('href="the-link"');
    const others = [show('unread'), show('arrived'), show('part'), show('paid'), show('overpaid'), show('open', null, { expired: true }), show('open', LOCAL_CHAIN)];
    for (const html of others) expect(html).not.toMatch(/the-link|<payee-only|<script/);
    for (const html of others) expect(html).toContain('<meta http-equiv="refresh"');
    // No page promises how long a payment takes, with or without a script.
    for (const html of [show('open'), ...others]) expect(html).not.toMatch(/minute|hour|\bsoon\b/i);
    expect(show('open', LOCAL_CHAIN)).toContain(LOCAL_CHAIN);
    expect(show('unread')).toContain('Do not pay again');
    expect(canBePaid(null, { ...checked('open'), order: { ...order, shippedAt: 'x' } })).toBe(false);
  });

  it('says what came and what is missing after a partial payment', () => {
    const html = show('part', null, { settled: '1.00', waiting: '3.999999999999999999', missing: '0.000000000000000001' });
    expect(html).toContain('Missing: 0.000000000000000001 USDT. Settled to the shop: 1.00 USDT. Waiting: 3.999999999999999999 USDT.');
  });

  it.each(['0', '', '-1'])('refuses a stored order with the amount %j', (amount) => {
    const file = join(scratch, `amount-${++files}.json`);
    writeFileSync(file, JSON.stringify([{ ...order, payment: { ...payment, amount } }]));
    expect(() => loadOrders(file)).toThrow(/amount/);
  });

  it('keeps the orders of a local test chain in another file', () => {
    expect(ordersFileFrom({ ORDERS_FILE: 'x.json' }, false)).toBe('x.json');
    expect(ordersFileFrom({ ORDERS_FILE: 'x.json' }, true)).toBe('x.json.local');
  });
});

it('prints every field as text, never as markup', () => {
  const bad = '"><script>x()</script>\'&';
  const payment = { chainId: 56, factory: bad, token: bad, payee: bad, amount: bad, expiry: 1_800_000_000, reference: bad, salt: bad };
  const reading = { state: 'open', expired: false, settled: bad, waiting: bad, missing: bad, block: 1, nodes: [bad], reason: bad } as PaymentReading;
  const order = { id: bad, product: bad, payment };
  for (const html of [
    orderPage(bad, { order, reading }, bad), orderPage(null, { order, reading }, bad), orderPage(null, { order, reading: { ...reading, state: 'part' } }, bad),
    orderPage(null, { order: { ...order, shippedAt: bad }, reading }, bad),
  ]) {
    expect(html.replace('<script type="module" src="/payee-only-button.js">', '')).not.toContain('<script');
    expect(html).not.toContain(bad);
    expect(html).toContain('&#34;&#62;&#60;script&#62;x()');
  }
});

/** Runs node in this folder, and ends it when `until` is printed. The FAKE servers of a test live in this process, so it must not block. */
function node(args: string[], env: Record<string, string>, input = '', until?: string, cwd = folder): Promise<{ code: number | null; out: string }> {
  const clean = { ...process.env };
  for (const name of ['PAYEE', 'PAY_ORIGIN', 'RPC_URL', 'PORT', 'ORDERS_FILE']) delete clean[name];
  const child = spawn(process.execPath, args, { cwd, env: { ...clean, ...env }, timeout: 60_000 });
  let out = '';
  child.stdout.on('data', (d) => {
    out += d;
    if (until && out.includes(until)) child.kill();
  });
  child.stderr.on('data', (d) => (out += d));
  child.stdin.end(input);
  return new Promise((resolve) => child.on('close', (code) => resolve({ code, out })));
}

describe('processes', { timeout: 90_000 }, () => {
  it('refuses to start without a PAYEE or with a bad one', async () => {
    const fake = await fakeNode().listen();
    const bad = ['', '0x000000000000000000000000000000000000dead', '0x0000000000000000000000000000000000000000', DEPLOYMENT.factory, USDT_BNB];
    for (const payee of bad) {
      const run = await node(['server.ts'], { PAYEE: payee, PORT: '0', RPC_URL: fake.url, ORDERS_FILE: join(scratch, 'none.json') });
      expect(run.code, payee).toBe(1);
      expect(run.out).toMatch(/cannot start: .*(PAYEE|payee)/);
    }
    await fake.close();
  });

  it('says "No real money" only when the node says that it is anvil, not because it is on this computer', async () => {
    for (const [version, local] of [['Geth/fake', false], ['anvil/fake', true]] as const) {
      const fake = await fakeNode({ version }).listen();
      const run = await node(['server.ts'], { PAYEE, PORT: '0', RPC_URL: fake.url, ORDERS_FILE: join(scratch, 'label.json') }, '', 'shop on');
      await fake.close();
      expect(run.out).toContain('shop on');
      expect(run.out.includes(LOCAL_CHAIN)).toBe(local);
    }
    // Whatever the host is called: a test chain that is not up yet would pass for the real one.
    for (const rpc of ['http://127.0.0.1:9', 'http://[::1]:9', 'http://node.invalid:8545']) {
      const nobody = await node(['server.ts'], { PAYEE, PORT: '0', RPC_URL: rpc });
      expect(nobody, rpc).toMatchObject({ code: 1, out: expect.stringContaining('Start it first') });
    }
    // Some nodes answer, and do not say what they are.
    const silent = fakeNode();
    const answer = silent.request;
    silent.request = (q) => (q.method === 'web3_clientVersion' ? Promise.reject(new Error('the method does not exist')) : answer(q));
    const { url, close } = await silent.listen();
    const run = await node(['server.ts'], { PAYEE, PORT: '0', RPC_URL: url, ORDERS_FILE: join(scratch, 'label.json') }, '', 'shop on');
    await close();
    expect(run.out).toContain('shop on');
    expect(run.out).not.toContain(LOCAL_CHAIN);
  });

  it('try-local refuses a node that is not on this computer, and one that is not anvil', async () => {
    const remote = await node(['try-local.ts', 'x'], { RPC_URL: 'https://bsc-dataseed.bnbchain.org' });
    expect(remote).toMatchObject({ code: 1, out: expect.stringContaining('refused: RPC_URL must be on 127.0.0.1 or localhost') });
    const fake = fakeNode();
    const { url, close } = await fake.listen();
    const other = await node(['try-local.ts', 'x'], { RPC_URL: url });
    await close();
    expect(other).toMatchObject({ code: 1, out: expect.stringContaining('refused: the node is not anvil') });
    expect(fake.asked.map((a) => a.method)).toEqual(['web3_clientVersion']);
  });

  const blocks = (file: string, language: string): string[] => [...readFileSync(join(folder, file), 'utf8').matchAll(new RegExp(`\`\`\`${language}\\r?\\n([\\s\\S]*?)\`\`\``, 'g'))].map((m) => m[1]!);

  it('the snippet of ../README.md is at most 15 lines and runs against @zecpay/core', async () => {
    const snippet = blocks('../README.md', 'ts')[0]!;
    expect(snippet.trim().split('\n').length).toBeLessThanOrEqual(15);
    const fake = fakeNode();
    const { url, close } = await fake.listen();
    const run = async (...args: string[]) => {
      const { code, out } = await node(['--input-type=module-typescript', '-', ...args], { PAYEE, RPC_URL: url }, snippet);
      expect(code, out).toBe(0);
      return out.trim().split(/\r?\n/);
    };
    const open = await run();
    expect(decodePayLink(open[0]!, DEPLOYMENT)).toMatchObject({ amount: 5n * 10n ** 18n, payee: PAYEE });
    expect(open[1]).not.toBe('paid');
    fake.arrive(open[0]!, '5');
    fake.settle(open[0]!);
    expect((await run(open[0]!)).at(-1)).toBe('paid'); // the snippet takes the link back
    await close();
  });

  // What somebody has who has never seen this repository: the two built files, and nothing else beside them.
  const outside = (name: string): string => {
    const dir = join(scratch, name);
    mkdirSync(dir);
    for (const file of ['payee-only-server.js', 'payee-only-button.js']) copyFileSync(join(folder, '../../packages/checkout/dist', file), join(dir, file));
    return dir;
  };

  it('the snippet of README.md runs beside the two files', async () => {
    const snippet = blocks('README.md', 'js')[0]!;
    expect(snippet.trim().split('\n').length).toBeLessThanOrEqual(15);
    const { url, close } = await fakeNode().listen();
    const dir = outside('snippet');
    const call = 'await readPayment(payment)';
    expect(snippet.split(call)).toHaveLength(2);
    writeFileSync(join(dir, 'try.js'), `${snippet.replace(call, `await readPayment(payment, { nodes: [{ operator: 'fake', urls: ['${url}'] }] })`)}\nconsole.log(state, expired);`);
    const run = await node(['try.js'], { PAYEE }, '', undefined, dir);
    await close();
    expect(run.code, run.out).toBe(0);
    expect(run.out).toMatch(/https:\/\/payeeonly\.vercel\.app\/pay#v1\.[\w-]+\s+open false/);
  });

  /** Orders as a browser does, pays, and comes back to the page. */
  async function whole(dir: string, args: string[], env: Record<string, string>, home: RegExp, more?: (order: () => Promise<Response>, base: string) => Promise<void>): Promise<void> {
    const child = spawn(process.execPath, args, { cwd: dir, env: { ...process.env, PAYEE, ...env }, timeout: 60_000 });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    try {
      const base = `http://127.0.0.1:${env.PORT}`;
      for (let i = 0; i < 100; i++) {
        if (child.exitCode !== null) throw new Error(out);
        if (await fetch(base).then(() => true, () => false)) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      expect(await (await fetch(base)).text()).toMatch(home);
      expect(await (await fetch(`${base}/payee-only-button.js`)).text()).toContain('payee-only');
      const order = (): Promise<Response> => fetch(`${base}/orders`, { method: 'POST', body: 'product=stickers', headers: { origin: base }, redirect: 'manual' });
      const path = (await order()).headers.get('location')!;
      const link = /<a [^>]*href="([^"]+#v1[^"]+)"/.exec(await (await fetch(base + path)).text())![1]!;
      const state = async () => (await fetch(`${base}${path}/status`)).json();
      expect(await state()).toEqual({ state: 'open', expired: false });
      chain.arrive(link, String(Number(decodePayLink(link, DEPLOYMENT).amount / 10n ** 16n) / 100));
      await new Promise((r) => setTimeout(r, 4_100)); // the memory of the file
      expect(await state()).toEqual({ state: 'arrived', expired: false });
      chain.settle(link);
      await new Promise((r) => setTimeout(r, 4_100));
      expect(await state()).toEqual({ state: 'paid', expired: false });
      expect(await (await fetch(base + path)).text()).not.toContain('#v1');
      expect(readFileSync(join(dir, 'orders.json'), 'utf8')).toContain('shippedAt');
      await more?.(order, base);
    } finally {
      child.kill();
      await new Promise((r) => (child.exitCode === null && child.signalCode === null ? child.on('close', r) : r(0)));
    }
  }
  const chain = fakeNode();
  const freePort = async (): Promise<string> => {
    const probe = createServer();
    const port = new URL(await listen(probe)).port;
    await new Promise((r) => probe.close(r));
    return port;
  };

  it('this example runs the whole way in a folder outside of the workspace, with nothing but its own files and the two', async () => {
    const dir = outside('copy');
    const own = readdirSync(folder).filter((f) => /\.ts$/.test(f) && !/^(try-local|vitest\.config)/.test(f));
    expect(own.sort()).toEqual(['local.ts', 'pages.ts', 'payee-only.ts', 'server.ts', 'shop.ts']);
    for (const file of own) {
      const text = readFileSync(join(folder, file), 'utf8');
      // The two lines that the head of payee-only.ts names, and no other.
      expect(text.match(/@payeeonly\/checkout\/(server|button)'/g) ?? []).toHaveLength(file === 'payee-only.ts' ? 2 : 0);
      writeFileSync(join(dir, file), text.replace(/@payeeonly\/checkout\/(server|button)'/g, "./payee-only-$1.js'"));
    }
    const { url, close } = await chain.listen();
    await whole(dir, ['server.ts'], { PORT: await freePort(), RPC_URL: url, ORDERS_FILE: '' }, /Example: sticker sheet/);
    await close();
  });

  it('the small server of docs/CHECKOUT.md runs the whole way as it stands there', async () => {
    const program = blocks('../../docs/CHECKOUT.md', 'js').find((b) => b.includes('createServer'))!;
    const dir = outside('docs');
    const { url, close } = await chain.listen();
    const port = await freePort();
    const swap = (text: string, a: string, b: string): string => {
      expect(text.split(a), a).toHaveLength(2);
      return text.replace(a, b);
    };
    // Only the node, the port and the pause are others than in the text.
    const fake = swap(swap(swap(program, 'readPayment(order.payment)', 'readPayment(order.payment, NODES)'), '.listen(5180', `.listen(${port}`), 'sleep(60_000)', 'sleep(200)');
    writeFileSync(join(dir, 'shop.js'), `const NODES = { nodes: [{ operator: 'fake', urls: ['${url}'] }] };\n${fake}`);
    await whole(dir, ['shop.js'], { PORT: port }, /Order a lamp, 48\.50 USDT/, async (order, base) => {
      // The buyer pays and never comes back to the page.
      const closed = (await order()).headers.get('location')!.split('/').at(-1)!;
      const stored = () => new Map(JSON.parse(readFileSync(join(dir, 'orders.json'), 'utf8')) as Array<[string, { link: string; shippedAt?: string }]>).get(closed)!;
      chain.arrive(stored().link, '48.5');
      chain.settle(stored().link);
      for (let i = 0; i < 100 && !stored().shippedAt; i++) await new Promise((r) => setTimeout(r, 100));
      expect(stored().shippedAt).toBeTruthy();
      // One write that fails is one failed order, and not the end of the shop.
      mkdirSync(join(dir, 'orders.tmp'));
      expect((await order()).status).toBe(500);
      rmSync(join(dir, 'orders.tmp'), { recursive: true });
      expect((await order()).status).toBe(303);
      expect((await fetch(base)).status).toBe(200);
    });
    const missing = await node(['shop.js'], {}, '', undefined, dir);
    expect(missing).toMatchObject({ code: 1, out: expect.stringMatching(/payee is not an address/) });
    await close();
  });
});
