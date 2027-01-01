// The server file against FAKE nodes (./fake-node.ts) and against the library it is made of.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { BNB_NODES, USDT_BNB, decodePayLink, encodePayLink, invoiceFactoryAbi, refHash } from '@zecpay/core';
import { decodeFunctionData, parseUnits } from 'viem';
import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../session/src/config.ts';
import { createPayment, payLink, readPayment, settleCall, type Payment, type ReadOptions } from '../src/server.ts';
import { DEPLOYMENT, fakeNode, type FakeNode } from './fake-node.ts';

const PAYEE = '0x000000000000000000000000000000000000dEaD';
const NOW = 1_800_000_000_000;
const now = (): number => NOW;
const ask = { payee: PAYEE, amount: '48.50', reference: 'Order 1007', now };
const over = (...nodes: FakeNode[]): ReadOptions => ({ now, freshFor: 0, nodes: nodes.map((n, i) => ({ operator: `node-${'abcd'[i]}`, request: n.request })) });

describe('createPayment', () => {
  it('gives a link that the library reads back, and plain JSON that says the same', () => {
    const { link, payment } = createPayment(ask);
    expect(link).toMatch(/^https:\/\/payeeonly\.vercel\.app\/pay#v1\.[\w-]+$/);
    expect(decodePayLink(link, DEPLOYMENT)).toEqual({
      chainId: 56, token: USDT_BNB, payee: PAYEE, amount: parseUnits('48.50', 18), expiry: 1_800_086_400n, reference: 'Order 1007', salt: payment.salt,
    });
    expect(payment).toEqual({ chainId: 56, factory: DEPLOYMENT.factory, token: USDT_BNB, payee: PAYEE, amount: '48.50', expiry: 1_800_086_400, reference: 'Order 1007', salt: expect.stringMatching(/^0x[0-9a-f]{64}$/) });
    expect(JSON.parse(JSON.stringify(payment))).toEqual(payment);
    expect(payLink(JSON.parse(JSON.stringify(payment)))).toBe(link);
    expect(createPayment(ask).payment.salt).not.toBe(payment.salt);
  });

  it('is pinned to the deployment on BNB Chain', () => {
    const { factory, vaultImplementation, chainId } = JSON.parse(readFileSync(new URL('../../../contracts/deployments/56.json', import.meta.url), 'utf8'));
    expect({ factory, vaultImplementation, chainId }).toEqual({ ...DEPLOYMENT, chainId: 56 });
    expect(createPayment(ask).payment.factory).toBe(factory);
    for (const payee of [factory, vaultImplementation, USDT_BNB, '0x0000000000000000000000000000000000000000', PAYEE.toLowerCase(), '', undefined]) {
      expect(() => createPayment({ ...ask, payee: payee as string }), String(payee)).toThrow(/payee/i);
    }
  });

  it.each([48.5, 5n, '', ' 5', '5 ', '5,00', '.5', '5.', '05', '+5', '-5', '1e2', '0x5', '0', '0.00', '5.1234567890123456789', 'NaN', '1'.repeat(70), null, undefined, ['5']])(
    'refuses the amount %s', (amount) => expect(() => createPayment({ ...ask, amount: amount as string })).toThrow(/amount/i),
  );

  it.each([['5', '5.00'], ['5.1', '5.10'], ['0.000000000000000001', '0.000000000000000001'], ['500.000', '500.00'], ['20.120', '20.12']])('takes the amount %s exactly', (given, kept) => {
    const { link, payment } = createPayment({ ...ask, amount: given });
    expect(payment.amount).toBe(kept);
    expect(decodePayLink(link, DEPLOYMENT).amount).toBe(parseUnits(given, 18));
  });

  it('refuses what the pay page would not pay: the largest amount and the times of the app', () => {
    const most = Number(LIMITS.maxRequest / 10n ** 18n);
    expect(createPayment({ ...ask, amount: String(most) }).payment.amount).toBe(`${most}.00`);
    expect(() => createPayment({ ...ask, amount: `${most}.000000000000000001` })).toThrow(`more than ${most} USDT`);
    for (const seconds of [LIMITS.minExpirySeconds, LIMITS.maxExpirySeconds]) expect(createPayment({ ...ask, expiresIn: seconds }).payment.expiry).toBe(NOW / 1000 + seconds);
    for (const seconds of [LIMITS.minExpirySeconds - 1, LIMITS.maxExpirySeconds + 1, 7200.5, NaN, '7200']) expect(() => createPayment({ ...ask, expiresIn: seconds as number })).toThrow(/expiresIn/);
    expect(createPayment({ ...ask, expiresIn: undefined }).payment.expiry).toBe(NOW / 1000 + LIMITS.defaultExpirySeconds);
  });

  it('refuses a reference that a payer could not read, and a pay page without https', () => {
    for (const reference of ['a\u202eb', 'a\nb', 'x'.repeat(141), 7]) expect(() => createPayment({ ...ask, reference: reference as string })).toThrow(/reference/i);
    expect(createPayment({ ...ask, reference: undefined }).payment.reference).toBe('');
    for (const payOrigin of ['http://shop.example', 'javascript:alert(1)', 'shop.example', 'https://a.example/?x=1']) expect(() => createPayment({ ...ask, payOrigin })).toThrow(/BAD_ORIGIN/);
    expect(createPayment({ ...ask, payOrigin: 'http://localhost:5175' }).link).toMatch(/^http:\/\/localhost:5175\/pay#v1\./);
  });

  it('agrees with the library over 300 random requests: link and call', () => {
    for (let i = 0; i < 300; i++) {
      const whole = Math.floor(Math.random() * 499), part = String(Math.floor(Math.random() * 1e9)) + String(i);
      const { link, payment } = createPayment({ payee: PAYEE, amount: `${whole}.${part}`, reference: `Nº ${i} ✓ ${'é'.repeat(i % 60)}` });
      const terms = decodePayLink(link, DEPLOYMENT);
      expect(encodePayLink('https://payeeonly.vercel.app', { ...terms, amount: parseUnits(`${whole}.${part}`, 18) }, DEPLOYMENT)).toBe(link);
      const { to, data, chainId } = settleCall(payment);
      expect([chainId, to]).toEqual([56, DEPLOYMENT.factory]);
      expect(decodeFunctionData({ abi: invoiceFactoryAbi, data })).toEqual({
        functionName: 'settle', args: [{ token: USDT_BNB, payee: PAYEE, amount: terms.amount, expiry: terms.expiry, refHash: refHash(terms) }],
      });
    }
  });
});

describe('readPayment', () => {
  const { link, payment } = createPayment({ ...ask, amount: '10' });
  const all = { expired: false, block: 1000, nodes: ['node-a', 'node-b'], reason: null };

  it('tells every state from the record and the balance at a final block', async () => {
    const pair = [fakeNode(), fakeNode({ final: 1003n })];
    const look = (): Promise<unknown> => readPayment(payment, over(...pair));
    const both = (act: (n: FakeNode) => void): void => pair.forEach(act);
    expect(await look()).toEqual({ ...all, state: 'open', settled: '0.00', waiting: '0.00', missing: '10.00' });
    both((n) => n.arrive(link, '0.000000000000000001'));
    expect(await look()).toMatchObject({ state: 'part', waiting: '0.000000000000000001', missing: '9.999999999999999999' });
    both((n) => n.settle(link));
    expect(await look()).toMatchObject({ state: 'part', settled: '0.000000000000000001', waiting: '0.00' });
    both((n) => n.arrive(link, '9.999999999999999999'));
    expect(await look()).toMatchObject({ state: 'arrived', missing: '0.00' });
    both((n) => n.settle(link));
    expect(await look()).toEqual({ ...all, state: 'paid', settled: '10.00', waiting: '0.00', missing: '0.00' });
    both((n) => n.arrive(link, '4')); // a second payment that waits changes nothing until it is settled
    expect(await look()).toMatchObject({ state: 'paid', waiting: '4.00' });
    both((n) => n.settle(link));
    expect(await look()).toMatchObject({ state: 'overpaid', settled: '14.00' });
    for (const n of pair) for (const q of n.asked.filter((a) => a.method === 'eth_call')) expect(q.params[1]).toBe('0x3e8'); // the lower final block, never "latest"
  });

  it('keeps the time apart from the state: the contract takes money at any time', async () => {
    const pair = [fakeNode(), fakeNode()];
    const later = (ms: number): ReadOptions => ({ ...over(...pair), now: () => payment.expiry * 1000 + ms });
    expect(await readPayment(payment, later(0))).toMatchObject({ state: 'open', expired: false });
    expect(await readPayment(payment, later(1))).toMatchObject({ state: 'open', expired: true });
    for (const n of pair) (n.arrive(link, '10'), n.settle(link));
    expect(await readPayment(payment, later(1))).toMatchObject({ state: 'paid', expired: true });
  });

  it('is unread, never open or paid, when the nodes differ, when one of two answers, and on another chain', async () => {
    const paid = fakeNode();
    paid.arrive(link, '10');
    paid.settle(link);
    const unread = { state: 'unread', settled: null, waiting: null, missing: null, block: null, nodes: [] };
    for (const [nodes, reason] of [
      [[paid, fakeNode()], /node-a and node-b answer differently/],
      [[fakeNode(), paid, paid], /answer differently/],
      [[paid, fakeNode({ down: true })], /only node-a answered/],
      [[paid, fakeNode({ chainId: 97 })], /only node-a answered/],
      [[fakeNode({ down: true }), fakeNode({ down: true })], /could not be read/],
      [[fakeNode({ chainId: 97 }), fakeNode({ chainId: 97 })], /chain id 97/],
      [[paid, fakeNode({ final: 9000n })], /too far apart/],
    ] as const) {
      const got = await readPayment(payment, over(...nodes));
      expect(got).toMatchObject(unread);
      expect(got.reason).toMatch(reason);
    }
    const noBalance = [fakeNode(), fakeNode()];
    for (const n of noBalance) n.noBalance = true;
    expect(await readPayment(payment, over(...noBalance))).toMatchObject({ state: 'unread', reason: expect.stringMatching(/statusOf/) });
    // The third takes the place of one that is down.
    expect(await readPayment(payment, over(paid, fakeNode({ down: true }), paid))).toMatchObject({ state: 'paid', nodes: ['node-a', 'node-c'] });
    // Two names of one operator are one node: its word alone is not enough.
    const twice = { ...over(paid), nodes: ['A', 'a'].map((operator) => ({ operator, request: paid.request })) };
    await expect(readPayment(payment, twice)).rejects.toThrow(/two operators/);
  });

  it('believes one node alone only when the shop names exactly that one', async () => {
    const own = fakeNode();
    own.arrive(link, '10');
    own.settle(link);
    expect(await readPayment(payment, over(own))).toMatchObject({ state: 'paid', nodes: ['node-a'] });
  });

  it('throws for a stored payment that is not one', async () => {
    const bad: Array<[Partial<Record<keyof Payment, unknown>> | null, RegExp]> = [
      [{ amount: '' }, /amount/], [{ amount: '0' }, /amount/], [{ amount: 10 }, /amount/], [{ amount: '-1' }, /amount/], [{ chainId: 97 }, /chain/],
      [{ factory: PAYEE }, /factory/], [{ token: PAYEE }, /token/], [{ payee: PAYEE.toLowerCase() }, /payee/], [{ expiry: '1800086400' }, /expiry/],
      [{ expiry: 0 }, /expiry/], [{ expiry: 1.5 }, /expiry/], [{ salt: '0x00' }, /salt/], [{ salt: undefined }, /salt/], [{ reference: null }, /reference/],
    ];
    const node = fakeNode();
    for (const [change, why] of bad) {
      const stored = { ...payment, ...change } as Payment;
      await expect(readPayment(stored, over(node)), JSON.stringify(change)).rejects.toThrow(why);
      expect(() => payLink(stored)).toThrow(why);
      expect(() => settleCall(stored)).toThrow(why);
    }
    for (const nothing of [null, undefined, '', 'x', [], {}]) await expect(readPayment(nothing as never, over(node))).rejects.toThrow();
    expect(node.count()).toBe(0);
    // What a database adds to a stored object does no harm.
    expect(await readPayment({ ...payment, _id: 7 } as Payment, over(node))).toMatchObject({ state: 'open' });
  });

  it('asks the nodes once for everybody who asks at the same time, and again when the answer is old', async () => {
    const pair = [fakeNode({ slow: 5 }), fakeNode({ slow: 5 })];
    let time = NOW;
    const { nodes } = over(...pair);
    const options: ReadOptions = { nodes, now: () => time };
    const once = async (): Promise<number> => {
      const before = pair[0]!.count();
      const answers = await Promise.all(Array.from({ length: 50 }, () => readPayment(payment, options)));
      expect(new Set(answers.map((a) => a.state)).size).toBe(1);
      return pair[0]!.count() - before;
    };
    const questions = await once();
    expect(questions).toBeLessThanOrEqual(5);
    expect(questions).toBeGreaterThan(0);
    expect(await once()).toBe(0);
    for (const n of pair) (n.arrive(link, '10'), n.settle(link));
    time += 3_999;
    expect((await readPayment(payment, options)).state).toBe('open');
    time += 1;
    expect(await once()).toBe(questions);
    expect((await readPayment(payment, options)).state).toBe('paid');
    // The time is never remembered.
    time = payment.expiry * 1000 + 1;
    expect((await readPayment(payment, options)).expired).toBe(true);
    // Another order is another question.
    expect((await readPayment(createPayment(ask).payment, options)).state).toBe('open');
  });

  it('reads few orders at a time, however many are asked for', async () => {
    let running = 0, most = 0;
    const node = fakeNode();
    const request = async (q: { method: string; params?: unknown }): Promise<unknown> => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 2));
      try { return await node.request(q); } finally { running--; }
    };
    const options: ReadOptions = { now, nodes: [{ operator: 'own', request }] };
    const got = await Promise.all(Array.from({ length: 60 }, () => readPayment(createPayment(ask).payment, options)));
    expect(got.every((g) => g.state === 'open')).toBe(true);
    expect(most).toBeLessThanOrEqual(8);
  });

  it('gives up in time when a node never answers, and uses its late answer for the next question', async () => {
    const late = fakeNode({ slow: 120 });
    const options: ReadOptions = { now, timeLimit: 150, nodes: [{ operator: 'own', request: late.request }] };
    const start = Date.now();
    expect(await readPayment(payment, options)).toMatchObject({ state: 'unread', reason: 'no answer from BNB Chain within 0.15 s' });
    expect(Date.now() - start).toBeLessThan(1500);
    await new Promise((r) => setTimeout(r, 600));
    const before = late.count();
    expect((await readPayment(payment, options)).state).toBe('open');
    expect(late.count()).toBe(before);
  });

  /** A fake node whose state is the one of before `at` when it is asked about an earlier block, as a real node answers. */
  const withPast = (n: FakeNode, at: bigint) => {
    const past = fakeNode();
    return (q: { method: string; params?: any }): Promise<unknown> => (q.method === 'eth_call' && BigInt(q.params[1]) < at ? past.request(q) : n.request(q));
  };

  it('never goes back: a node that lags behind, or a pair that now says less, does not make a payment open again', async () => {
    const all = [fakeNode({ final: 5000n }), fakeNode({ final: 5000n }), fakeNode({ final: 4700n })];
    let time = NOW;
    const options: ReadOptions = { now: () => time, freshFor: 0, nodes: all.map((n, i) => ({ operator: `n${i}`, request: withPast(n, 4900n) })) };
    const look = async (): Promise<unknown[]> => {
      const { state, block, settled, waiting } = await readPayment(payment, options);
      return [state, block, settled, waiting];
    };
    for (const n of all) n.arrive(link, '10');
    expect(await look()).toEqual(['arrived', 5000, '0.00', '10.00']);
    all[1]!.down = true;
    expect(await look()).toEqual(['arrived', 5000, '0.00', '10.00']);
    all[1]!.down = false;
    for (const n of all) n.settle(link);
    time += 6 * 60_000; // the second one has its place again
    expect((await look())[0]).toBe('paid');
    all[1]!.down = true;
    expect((await look())[0]).toBe('paid');
    // The nodes cannot be read in between: that is said, and what was known is still known afterwards.
    for (const n of all) n.down = true;
    expect((await look())[0]).toBe('unread');
    Object.assign(all[0]!, { down: false });
    Object.assign(all[2]!, { down: false });
    expect((await look())[0]).toBe('paid');
    // At a later block two nodes say less than was there. That cannot be, so it is no answer.
    const moving: ReadOptions = { now, freshFor: 0, nodes: [0, 1].map((i) => ({ operator: `m${i}`, request: (q) => current.request(q) })) };
    let current = fakeNode({ final: 6000n });
    current.arrive(link, '10');
    expect((await readPayment(payment, moving)).state).toBe('arrived');
    current = fakeNode({ final: 6001n });
    expect(await readPayment(payment, moving)).toMatchObject({ state: 'unread', reason: expect.stringMatching(/less has come than before/) });
  });

  /** An address that takes a connection and never answers. */
  async function hanging(): Promise<{ url: string; count: () => number; close: () => void }> {
    let count = 0;
    const server = createServer((req) => void (count++, req.resume()));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, count: () => count, close: () => (server.closeAllConnections(), server.close()) };
  }

  it('reads a payment although one address, or a whole operator, takes the question and never answers', async () => {
    const sick = await hanging();
    const healthy = await Promise.all([0, 1, 2, 3].map(async () => {
      const n = fakeNode();
      n.arrive(link, '10');
      n.settle(link);
      return n.listen();
    }));
    const [a, b, c, d] = healthy.map((h) => h.url) as [string, string, string, string];
    const of = (...urls: string[][]): ReadOptions => ({ now, freshFor: 0, timeLimit: 10_000, nodes: urls.map((u, i) => ({ operator: `o${i}`, urls: u })) });
    const places = {
      'the first address of the first operator': of([sick.url, a], [b], [c], [d]),
      'every address of the first operator': of([sick.url, sick.url, sick.url], [b], [c], [d]),
      'the second operator': of([a], [sick.url], [c], [d]),
      'the first and the third operator': of([sick.url], [b], [sick.url], [d]),
      'the first address of the only operator': of([sick.url, a]),
    };
    await Promise.all(Object.entries(places).map(async ([what, options]) => {
      let start = Date.now();
      expect(await readPayment(payment, options), what).toMatchObject({ state: 'paid' });
      expect(Date.now() - start, what).toBeLessThan(9_000);
      // The next reading begins with those that answered.
      start = Date.now();
      expect(await readPayment(payment, options), what).toMatchObject({ state: 'paid' });
      expect(Date.now() - start, `${what}, again`).toBeLessThan(2_000);
    }));
    sick.close();
    await Promise.all(healthy.map((h) => h.close()));
  });

  it('asks an operator that failed last for some minutes, and then in its own place again', async () => {
    const [a, b, c] = [fakeNode(), fakeNode(), fakeNode()];
    let time = NOW;
    const options: ReadOptions = { ...over(a, b, c), now: () => time };
    a.down = true;
    expect((await readPayment(payment, options)).nodes).toEqual(['node-b', 'node-c']);
    a.down = false;
    const before = a.count();
    expect((await readPayment(payment, options)).nodes).toEqual(['node-b', 'node-c']);
    expect(a.count()).toBe(before);
    // It is last, and not out: two are needed.
    c.down = true;
    expect((await readPayment(payment, options)).nodes).toEqual(['node-b', 'node-a']);
    c.down = false;
    time += 6 * 60_000;
    expect((await readPayment(payment, options)).nodes).toEqual(['node-a', 'node-b']);
  });

  it('keeps an answer that came too late for everybody until somebody asks for that payment again', async () => {
    let time = NOW;
    const late = fakeNode({ slow: 120 });
    const options: ReadOptions = { now: () => time, timeLimit: 150, nodes: [{ operator: 'own', request: late.request }] };
    expect((await readPayment(payment, options)).state).toBe('unread');
    await new Promise((r) => setTimeout(r, 600));
    time += 15_000; // as long as a page without a script waits before it loads again
    const before = late.count();
    expect((await readPayment(payment, options)).state).toBe('open');
    expect(late.count()).toBe(before);
    // Used once. Then it is as old as it is.
    expect((await readPayment(payment, options)).state).toBe('unread');
    expect(late.count()).toBeGreaterThan(before);
  });

  it('does not ask for a payment that nobody waits for any more, and lets only so many wait', async () => {
    const node = fakeNode({ slow: 100 });
    const options: ReadOptions = { now, timeLimit: 250, nodes: [{ operator: 'own', request: node.request }] };
    const many = Array.from({ length: 150 }, () => createPayment(ask).payment);
    const got = await Promise.all(many.map((p) => readPayment(p, options)));
    expect(got.filter((g) => /too many/.test(g.reason ?? ''))).toHaveLength(150 - 8 - 100);
    expect(got.every((g) => g.state === 'unread')).toBe(true);
    await new Promise((r) => setTimeout(r, 800));
    // Eight were under way. The other ones were never begun.
    expect(node.count('eth_chainId')).toBe(8);
    node.slow = 0;
    expect((await readPayment(many[100]!, options)).state).toBe('open');
  });

  it('keeps an address with a key in it out of the reason', async () => {
    const server = createServer((_req, res) => res.writeHead(500).end('no'));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v2/SECRET-KEY`;
    const got = await readPayment(payment, { now, nodes: [{ operator: 'own', urls: [url] }] });
    expect(got.state).toBe('unread');
    expect(JSON.stringify(got)).not.toContain('SECRET');
    server.close();
  });

  it('refuses options that would read nothing', async () => {
    for (const nodes of [[], [{ operator: 'a', urls: [] }], [{ operator: 'a', urls: ['file:///x'] }], [{ operator: '', urls: ['https://a.example'] }], [{ operator: 'a' }]]) {
      await expect(readPayment(payment, { nodes } as never)).rejects.toThrow(/nodes/);
    }
    expect(new Set(BNB_NODES.map((n) => n.operator)).size).toBeGreaterThanOrEqual(2);
  });
});
