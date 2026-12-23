// The chain in these tests is FAKE: no node is asked and every number is made up. try-local.ts is the run on a real fork.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { USDT_BNB, decodePayLink, invoiceFactoryAbi, type BnbReader, type Terms } from '@zecpay/core';
import { decodeFunctionData, encodeFunctionResult, parseUnits, type Address, type Hex } from 'viem';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_CHAIN, NOT_DEPLOYED, connect, createShopServer, orderPage } from '../server.ts';
import { loadDeployment, loadOrders, openShop, ordersFileFrom, readState, type Order, type State } from '../shop.ts';

const folder = fileURLToPath(new URL('..', import.meta.url));
const PAYEE: Address = '0x000000000000000000000000000000000000dEaD';
const PAY_ORIGIN = 'http://localhost:5175';
const deployment = loadDeployment();
const PRICE = parseUnits('5', 18);
const scratch = mkdtempSync(join(tmpdir(), 'storefront-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** FAKE chain reader. `total` is the contract's record, `pending` the balance waiting at the address (null: unreadable). */
function fakeChain() {
  const fake = {
    chainId: 56,
    total: 0n,
    pending: 0n as bigint | null,
    down: false,
    getChainId: async () => {
      if (fake.down) throw new Error('fake: the reader is down');
      return fake.chainId;
    },
    readContract: async ({ address, functionName, args }: { address: string; functionName: string; args: any[] }) => {
      await new Promise((r) => setTimeout(r, 5));
      if (fake.down) throw new Error('fake: the reader is down');
      expect(address).toBe(deployment.factory);
      const { total } = fake;
      if (functionName === 'invoices') return total === 0n ? [0n, 0n, 0n, 0n] : [total, 1n, 1n, 1n];
      if (fake.pending === null) throw new Error('fake: statusOf failed');
      const due: bigint = args[0].amount;
      return [total === 0n ? 0 : total < due ? 1 : total === due ? 2 : 3, total, fake.pending];
    },
  };
  return fake;
}
const reader = (fake: ReturnType<typeof fakeChain>) => fake as unknown as BnbReader;

let files = 0;
function setup(ordersFile = join(scratch, `orders-${++files}.json`)) {
  const chain = fakeChain();
  // Every look at the clock is a second later, so a second shipping would carry another time.
  const clock = { start: 1_800_000_000_000, calls: 0, now: () => clock.start + clock.calls++ * 1000 };
  const shop = openShop({ payee: PAYEE, payOrigin: PAY_ORIGIN, ordersFile, deployment, chain: reader(chain), now: clock.now });
  return { shop, chain, clock, ordersFile };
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
    expect(html).toContain('5 USDT');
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
    expect(stored!.terms).toMatchObject({ chainId: 56, token: USDT_BNB, payee: PAYEE, amount: PRICE, reference: 'Order 1007' });
    expect(stored!.terms.salt).toMatch(/^0x[0-9a-f]{64}$/);
    expect(stored!.terms.expiry).toBeGreaterThanOrEqual(1_800_000_000n + 86_400n);
    expect(stored!.terms.expiry).toBeLessThan(1_800_000_000n + 86_410n);
  });

  it('shows a pay link that decodes to the stored terms, and no-store', async () => {
    const res = await fetch(base + (await order()));
    expect(res.headers.get('cache-control')).toBe('no-store');
    const html = await res.text();
    const link = /href="([^"]+)"/.exec(html)![1]!;
    expect(link.startsWith(`${PAY_ORIGIN}/pay#v1.`)).toBe(true);
    expect(decodePayLink(link, deployment)).toEqual(loadOrders(t.ordersFile)[0]!.terms);
    for (const text of ['Order 1007', '5 USDT', '>Open<', 'http-equiv="refresh"', 'Do not pay twice']) expect(html).toContain(text);
    expect(html).not.toContain('<script');
  });

  it('says it could not read, and calls nothing paid or open, for a wrong chain and for a reader that is down', async () => {
    const path = await order();
    for (const broken of [{ chainId: 97 }, { down: true }]) {
      Object.assign(t.chain, { chainId: 56, down: false, total: PRICE }, broken);
      const html = await (await fetch(base + path)).text();
      expect(html).toContain('>Could not read BNB Chain<');
      expect(html).not.toMatch(/>(Open|Paid|Overpaid)<|Shipped/);
    }
    expect(loadOrders(t.ordersFile)[0]!.shippedAt).toBeUndefined();
  });

  it('ships once when 20 requests see the payment at the same time', async () => {
    const path = await order();
    t.chain.total = PRICE;
    const pages = await Promise.all(Array.from({ length: 20 }, async () => (await fetch(base + path)).text()));
    const shippedAt = loadOrders(t.ordersFile)[0]!.shippedAt!;
    expect(shippedAt).toBeTruthy();
    for (const html of pages) expect(html).toContain(`Shipped: ${shippedAt}`);
    expect(pages[0]).not.toContain('href='); // no pay button on a paid order
  });

  it('keeps orders, numbers and the shipping time across a restart', async () => {
    const path = await order();
    t.chain.total = PRICE;
    await fetch(base + path);
    const [stored] = loadOrders(t.ordersFile);
    const again = setup(t.ordersFile);
    again.clock.start += 3_600_000;
    again.chain.total = PRICE;
    const found = await again.shop.check(stored!.id);
    expect(found!.order).toEqual(stored); // with the first shipping time
    expect(again.shop.create('shirt')!.terms.reference).toBe('Order 1008');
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
    t.chain.total = PRICE;
    t.clock.start += 49 * 3_600_000;
    const html = await (await fetch(base + path)).text();
    expect(html).toContain('The shop decides');
    expect(html).not.toMatch(/Shipped|href=/);
    expect(loadOrders(t.ordersFile)[0]!.shippedAt).toBeUndefined();
    t.clock.start -= 2 * 3_600_000; // late, but within a day of the expiry
    expect(await (await fetch(base + path)).text()).toContain('Shipped: ');
  });

  it('is not shipped when the order file cannot be written', async () => {
    const dir = mkdtempSync(join(scratch, 'gone-'));
    const gone = setup(join(dir, 'orders.json'));
    gone.chain.total = PRICE;
    const made = gone.shop.create('stickers')!;
    rmSync(dir, { recursive: true });
    await expect(gone.shop.check(made.id)).rejects.toThrow();
    expect(made.shippedAt).toBeUndefined();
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
      ['GET', `/orders/${'0'.repeat(32)}`, 404], ['GET', '/orders.json', 404], ['GET', '/orders/..%2Fserver.ts', 404], ['GET', '/shop.ts', 404],
    ] as const) {
      expect((await fetch(base + path, { method })).status, `${method} ${path}`).toBe(status);
    }
    expect(loadOrders(t.ordersFile)).toHaveLength(0);
  });
});

describe('the state of an order', () => {
  const terms: Terms = {
    chainId: 56, token: USDT_BNB, payee: PAYEE, amount: PRICE, expiry: 1_800_000_000n, reference: 'Order 1007', salt: `0x${'11'.repeat(32)}`,
  };
  const half = PRICE / 2n;
  const U: State = 'Could not read BNB Chain';
  const A: State = 'Arrived (waiting for settle)';
  const Part: State = 'Part of it came';
  // Rows: the record. Columns: the waiting balance 0, 1, what completes a half, more than the price, unreadable.
  const table: [bigint, State[]][] = [
    [0n, ['Open', Part, Part, A, U]],
    [half, [Part, Part, A, A, U]],
    [PRICE, ['Paid', 'Paid', 'Paid', 'Paid', U]],
    [PRICE + 1n, ['Overpaid', 'Overpaid', 'Overpaid', 'Overpaid', U]],
  ];
  it.each(table)('record %s', async (total, expected) => {
    const chain = fakeChain();
    const got: State[] = [];
    for (const pending of [0n, 1n, PRICE - half, PRICE + 1n, null]) {
      Object.assign(chain, { total, pending });
      got.push((await readState(reader(chain), deployment.factory, terms)).state);
    }
    expect(got).toEqual(expected);
  });

  it('is unknown when the two reads of the record contradict each other', async () => {
    const answers: Record<string, unknown> = { invoices: [PRICE, 9n, 9n, 1n], statusOf: [1, 1n, 0n] };
    const chain = { getChainId: async () => 56, readContract: async (call: { functionName: string }) => answers[call.functionName] };
    expect(await readState(chain as unknown as BnbReader, deployment.factory, terms)).toEqual({ state: U, arrived: 0n });
  });

  it('is unknown after about 10 seconds when the node never answers', { timeout: 60_000 }, async () => {
    const silent = createServer(() => {});
    const url = await listen(silent);
    const start = Date.now();
    expect((await readState(connect(url), deployment.factory, terms)).state).toBe(U);
    expect(Date.now() - start).toBeLessThan(20_000);
    silent.closeAllConnections();
    silent.close();
  });

  const order: Order = { id: 'a'.repeat(32), product: 'stickers', terms };
  const show = (state: State, notice: string | null = null, arrived = 0n, expired = false) => orderPage(notice, { order, state, arrived, expired }, 'the-link');

  it('shows the pay button only for an open order that can still be paid', () => {
    expect(show('Open')).toContain('href="the-link"');
    const others = [
      show(U), show(A, null, PRICE), show(Part, null, 1n), show('Paid', null, PRICE), show('Overpaid', null, PRICE + 1n),
      show('Open', null, 0n, true), show('Open', NOT_DEPLOYED), show('Open', LOCAL_CHAIN),
    ];
    for (const html of others) expect(html).not.toContain('the-link');
    expect(show('Open', NOT_DEPLOYED)).toContain(NOT_DEPLOYED);
    expect(show(U)).toContain('Do not pay again');
  });

  it('says what came and what is missing after a partial payment', () => {
    expect(show(Part, null, PRICE - 1n)).toContain('Came: 4.999999999999999999 USDT. Missing: 0.000000000000000001 USDT.');
  });

  it.each(['0', '', '-1'])('refuses a stored order with the amount %j', (amount) => {
    const file = join(scratch, `amount-${++files}.json`);
    writeFileSync(file, JSON.stringify([{ ...order, terms: { ...terms, amount, expiry: String(terms.expiry) } }]));
    expect(() => loadOrders(file)).toThrow(/amount/);
  });

  it('keeps the orders of a local test chain in another file', () => {
    expect(ordersFileFrom({ ORDERS_FILE: 'x.json' }, false)).toBe('x.json');
    expect(ordersFileFrom({ ORDERS_FILE: 'x.json' }, true)).toBe('x.json.local');
  });
});

it('prints every field as text, never as markup', () => {
  const bad = '"><script>x()</script>\'&';
  const order = {
    id: 'a', product: bad, shippedAt: bad,
    terms: { chainId: 56, token: USDT_BNB, payee: PAYEE, amount: PRICE, expiry: 1_800_000_000n, reference: bad, salt: '0x00' as Hex },
  };
  const open = { ...order, shippedAt: undefined as never };
  for (const html of [
    orderPage(bad, { order, state: bad as State, arrived: 0n, expired: false }, bad),
    orderPage(null, { order: open, state: 'Open', arrived: 0n, expired: false }, bad),
  ]) {
    expect(html).not.toContain('<script');
    expect(html).not.toContain(bad);
    expect(html).toContain('&#34;&#62;&#60;script&#62;x()');
  }
});

/** Runs node in this folder, and ends it when `until` is printed. The FAKE servers of a test live in this process, so it must not block. */
function node(args: string[], env: Record<string, string>, input = '', until?: string): Promise<{ code: number | null; out: string }> {
  const clean = { ...process.env };
  for (const name of ['PAYEE', 'PAY_ORIGIN', 'RPC_URL', 'PORT', 'DEPLOYMENT', 'ORDERS_FILE']) delete clean[name];
  const child = spawn(process.execPath, args, { cwd: folder, env: { ...clean, ...env }, timeout: 60_000 });
  let out = '';
  child.stdout.on('data', (d) => {
    out += d;
    if (until && out.includes(until)) child.kill();
  });
  child.stderr.on('data', (d) => (out += d));
  child.stdin.end(input);
  return new Promise((resolve) => child.on('close', (code) => resolve({ code, out })));
}

/** FAKE JSON-RPC node: answers as `method` says and remembers what it was asked. */
async function fakeNode(answer: (method: string, params: any[]) => unknown) {
  const asked: string[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { id, method, params } = JSON.parse(body);
    asked.push(method);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result: answer(method, params) }));
  });
  return { asked, url: await listen(server), close: () => new Promise((r) => server.close(r)) };
}

describe('processes', { timeout: 90_000 }, () => {
  it('refuses to start without a PAYEE or with a bad one', async () => {
    const fake = await fakeNode(() => 'Geth/fake');
    const bad = ['', '0x000000000000000000000000000000000000dead', '0x0000000000000000000000000000000000000000', deployment.factory, USDT_BNB];
    for (const payee of bad) {
      const run = await node(['server.ts'], { PAYEE: payee, PORT: '0', RPC_URL: fake.url, ORDERS_FILE: join(scratch, 'none.json') });
      expect(run.code, payee).toBe(1);
      expect(run.out).toMatch(/cannot start: .*(PAYEE|payee)/);
    }
    await fake.close();
  });

  it('says "No real money" only when the node says that it is anvil, not because it is on this computer', async () => {
    for (const [version, local] of [['Geth/fake', false], ['anvil/fake', true]] as const) {
      const fake = await fakeNode(() => version);
      const run = await node(['server.ts'], { PAYEE, PORT: '0', RPC_URL: fake.url, ORDERS_FILE: join(scratch, 'label.json') }, '', 'shop on');
      await fake.close();
      expect(run.out).toContain('shop on');
      expect(run.out.includes(LOCAL_CHAIN)).toBe(local);
    }
    const nobody = await node(['server.ts'], { PAYEE, PORT: '0', RPC_URL: 'http://127.0.0.1:9' });
    expect(nobody).toMatchObject({ code: 1, out: expect.stringContaining('Start it first') });
  });

  it('try-local refuses a node that is not on this computer, and one that is not anvil', async () => {
    const remote = await node(['try-local.ts', 'x'], { RPC_URL: 'https://bsc-dataseed.bnbchain.org' });
    expect(remote).toMatchObject({ code: 1, out: expect.stringContaining('refused: RPC_URL must be on 127.0.0.1 or localhost') });
    const fake = await fakeNode(() => 'Geth/fake');
    const other = await node(['try-local.ts', 'x'], { RPC_URL: fake.url });
    await fake.close();
    expect(other).toMatchObject({ code: 1, out: expect.stringContaining('refused: the node is not anvil') });
    expect(fake.asked).toEqual(['web3_clientVersion']);
  });

  it.each([['README.md', 'ship'], ['../README.md', 'paid']])('the TypeScript snippet of %s is at most 15 lines and runs against @zecpay/core', async (file, paidWord) => {
    const snippet = /```ts\r?\n([\s\S]*?)```/.exec(readFileSync(join(folder, file), 'utf8'))![1]!;
    expect(snippet.trim().split('\n').length).toBeLessThanOrEqual(15);
    let total = 0n;
    const fake = await fakeNode((method, params) => {
      if (method === 'eth_chainId') return '0x38';
      const { functionName } = decodeFunctionData({ abi: invoiceFactoryAbi, data: params[0].data });
      return functionName === 'invoices'
        ? encodeFunctionResult({ abi: invoiceFactoryAbi, functionName: 'invoices', result: total ? [total, 1n, 1n, 1n] : [0n, 0n, 0n, 0n] })
        : encodeFunctionResult({ abi: invoiceFactoryAbi, functionName: 'statusOf', result: [total ? 2 : 0, total, 0n] });
    });
    const run = async (...args: string[]) => {
      const { code, out } = await node(['--input-type=module-typescript', '-', ...args], { PAYEE, RPC_URL: fake.url }, snippet);
      expect(code, out).toBe(0);
      return out.trim().split(/\r?\n/);
    };
    const open = await run();
    expect(decodePayLink(open[0]!, deployment)).toMatchObject({ amount: PRICE, payee: PAYEE });
    expect(open[1]).not.toBe(paidWord);
    total = PRICE;
    expect((await run(open[0]!)).at(-1)).toBe(paidWord); // the snippet of ../README.md takes the link back
    await fake.close();
  });
});
