// The two built files as a shop gets them.
import { execFile, spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { bundle } from '../scripts/build.ts';
import { problemsOf } from '../scripts/check.ts';
import { createPayment, readPayment } from '../src/server.ts';
import { fakeNode } from './fake-node.ts';

const folder = mkdtempSync(join(tmpdir(), 'payee-only-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe('the check of the files', () => {
  it('finds nothing in them, and twice the same bytes', async () => {
    for (const which of ['server', 'button'] as const) {
      const text = await bundle(which);
      expect(await problemsOf(which, text)).toEqual([]);
      expect(await bundle(which)).toBe(text);
      expect(text).not.toMatch(/\.pnpm|[A-Z]:\\|\r/); // nothing of the computer that built it
    }
  });

  it.each([
    ['import "x";', /imports x/], ['import { a } from "./y.js"; a();', /imports/], ['const a = await import("z"); a;', /imports z/], ['eval("1")', /eval/], ['new Function("a")', /Function/],
    ['x.innerHTML = ""', /innerHTML/], ['fetch("https://api.example/x")', /host api\.example/], ['localStorage.x = 1', /localStorage/], ['let a = "private payment"; a;', /private payment/],
    [`x("${Array.from({ length: 9000 }, () => Math.random().toString(36).slice(2, 4)).join('')}")`, /bytes in gzip/],
  ])('finds %s', async (bad, what) => expect((await problemsOf('button', bad)).join()).toMatch(what));
});

it('the server file runs in plain Node with no package beside it, in a folder outside of this one', async () => {
  const built = fileURLToPath(new URL('../dist/payee-only-server.js', import.meta.url));
  copyFileSync(built, join(folder, 'payee-only-server.js'));
  writeFileSync(join(folder, 'package.json'), '{"type":"module"}');
  const node = fakeNode();
  const { url, close } = await node.listen();
  const { link, payment } = createPayment({ payee: '0x000000000000000000000000000000000000dEaD', amount: '5' });
  node.arrive(link, '5');
  node.settle(link);
  writeFileSync(
    join(folder, 'try.js'),
    `import { createPayment, readPayment, settleCall, payLink } from './payee-only-server.js';
     const made = createPayment({ payee: '0x000000000000000000000000000000000000dEaD', amount: '48.50', reference: 'Order 1007' });
     const payment = ${JSON.stringify(payment)};
     const nodes = [{ operator: 'own', urls: ['${url}'] }];
     console.log(JSON.stringify([made.link === payLink(made.payment), payLink(payment), settleCall(payment).data.length, (await readPayment(made.payment, { nodes })).state, (await readPayment(payment, { nodes })).state]));`,
  );
  const child = spawn(process.execPath, ['try.js'], { cwd: folder, timeout: 50_000 });
  let out = '', err = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (err += d));
  expect(await new Promise((r) => child.on('close', r)), err).toBe(0);
  await close();
  expect(JSON.parse(out)).toEqual([true, link, 2 + 8 + 5 * 64, 'open', 'paid']);
});

it('the types are enough for the snippets of docs/CHECKOUT.md and for a wallet library, under strict rules', async () => {
  const doc = readFileSync(new URL('../../../docs/CHECKOUT.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const listener = [...doc.matchAll(/```js\n(.*?)```/gs)].map((m) => m[1]!).find((code) => code.includes('payeeonly:state'))!;
  const dir = join(folder, 'types');
  mkdirSync(dir);
  for (const which of ['server', 'button']) for (const end of ['js', 'd.ts']) copyFileSync(fileURLToPath(new URL(`../dist/payee-only-${which}.${end}`, import.meta.url)), join(dir, `payee-only-${which}.${end}`));
  writeFileSync(join(dir, 'page.ts'), `import './payee-only-button.js';\n${listener}
    window.addEventListener('payeeonly:state', (e) => e.detail.expired satisfies boolean);
    document.querySelector('payee-only')!.addEventListener('payeeonly:state', (e) => e.detail.state satisfies string);
    document.querySelector('payee-only')!.refresh();
  `);
  writeFileSync(join(dir, 'server.ts'), `import { settleCall, type Payment } from './payee-only-server.js';
    declare function sendTransaction(tx: { to: \`0x\${string}\`; data: \`0x\${string}\` }): void;
    export const settle = (payment: Payment) => { const { to, data } = settleCall(payment); sendTransaction({ to, data }); };
  `);
  const tsc = join(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin/tsc');
  const args = [tsc, '--noEmit', '--strict', '--target', 'es2024', '--module', 'nodenext', '--lib', 'es2024,dom,dom.iterable', '--types', '', 'page.ts', 'server.ts'];
  const said = await new Promise<string>((done) => execFile(process.execPath, args, { cwd: dir }, (_e, out, err) => done(out + err)));
  expect(said).toBe('');
});

it('a node cannot send this server to an address of its choice (EIP-3668)', async () => {
  const fetched = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', fetched);
  const node = fakeNode();
  // OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callback, bytes extraData)
  const word = (v: bigint | string): string => (typeof v === 'string' ? v.toLowerCase().replace('0x', '') : v.toString(16)).padStart(64, '0');
  const url = Buffer.from('http://127.0.0.1:1/x').toString('hex');
  const data = `0x556f1830${[word('0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97'), word(160n), word(288n), '12345678'.padEnd(64, '0'), word(320n), word(1n), word(32n), word(20n), url.padEnd(64, '0'), word(0n), word(0n)].join('')}`;
  const request = async (q: { method: string; params?: unknown }): Promise<unknown> => {
    if (q.method === 'eth_call') throw Object.assign(new Error('execution reverted'), { code: 3, data });
    return node.request(q);
  };
  const got = await readPayment(createPayment({ payee: '0x000000000000000000000000000000000000dEaD', amount: '5' }).payment, { nodes: [{ operator: 'own', request }] });
  vi.unstubAllGlobals();
  expect(got.state).toBe('unread');
  expect(fetched).not.toHaveBeenCalled();
});
