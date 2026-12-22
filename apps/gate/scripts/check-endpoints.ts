// Drives the local endpoints (server/endpoints.ts) with temporary directories and a SIMULATED RPC reader.
// Nothing under contracts/ or evidence/ is read or written.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { concat, keccak256, type Address, type Hex } from 'viem';
import { MAX_BODY, gateHandler, type PinReader } from '../server/endpoints';

const tmp = mkdtempSync(join(tmpdir(), 'gate-endpoints-'));
const evidenceDir = join(tmp, 'evidence');
const initCode = '0x60806040' as Hex;
const predicted = {
  factory: '0x1111111111111111111111111111111111111111',
  vaultImplementation: '0x2222222222222222222222222222222222222222',
  deployer: '0x4e59b44847b379578588920cA78FbF26c0B4956C',
  salt: `0x${'25'.repeat(32)}`,
  initCodeHash: keccak256(initCode),
};
writeFileSync(join(tmp, 'predicted.json'), JSON.stringify(predicted));
writeFileSync(join(tmp, 'artifact.json'), JSON.stringify({ bytecode: { object: initCode } }));

// SIMULATED chain: one field at a time is made wrong.
const GOOD = {
  chainId: 56,
  // The form a public BNB Chain node answers with (a fixed SIMULATED text here).
  clientVersion: 'Geth/v1.5.7/linux-amd64/go1.24' as unknown,
  known: true,
  status: 'success',
  to: predicted.deployer as Address,
  input: concat([predicted.salt as Hex, initCode]),
  code: '0x6080' as Hex,
  implementation: predicted.vaultImplementation,
  block: 123456n,
};
let chain = { ...GOOD };
const reader: PinReader = {
  getChainId: async () => chain.chainId,
  getTransactionReceipt: async ({ hash }) => {
    if (!chain.known) throw new Error('Transaction receipt with hash could not be found.');
    return { status: chain.status, to: chain.to, blockNumber: chain.block, transactionHash: hash };
  },
  getTransaction: async () => ({ input: chain.input }),
  getCode: async () => chain.code,
  readContract: async () => chain.implementation,
  request: async ({ method }) => {
    assert.equal(method, 'web3_clientVersion');
    if (chain.clientVersion instanceof Error) throw chain.clientVersion;
    return chain.clientVersion;
  },
};

const handler = gateHandler({ evidenceDir, deployDir: tmp, artifact: join(tmp, 'artifact.json'), reader });
const server = createServer((req, res) => void handler(req, res, () => res.writeHead(404).end()));
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
const port = (server.address() as AddressInfo).port;
const self = `http://127.0.0.1:${port}`;

type Answer = { status: number; json: Record<string, unknown> };
function call(method: string, path: string, headers: Record<string, string>, body?: string): Promise<Answer> {
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers: { ...headers, ...(body === undefined ? {} : { 'content-length': String(Buffer.byteLength(body)) }) } }, (res) => {
      let text = '';
      res.on('data', (c: Buffer) => (text += c.toString('utf8')));
      res.on('end', () => ok({ status: res.statusCode ?? 0, json: (text ? JSON.parse(text) : {}) as Record<string, unknown> }));
    });
    req.on('error', fail);
    if (body !== undefined) req.write(body);
    req.end();
  });
}
const PAGE = { 'x-gate': '1', origin: self };
const post = (path: string, body: unknown, headers: Record<string, string> = PAGE) => call('POST', path, headers, JSON.stringify(body));

try {
  // Only this page's own origin.
  const get = (h: Record<string, string>) => call('GET', '/__gate/deployment', h);
  assert.equal((await get({ 'x-gate': '1' })).status, 200);
  assert.equal((await get({ ...PAGE, 'sec-fetch-site': 'same-origin' })).status, 200);
  for (const [headers, why] of [
    [{}, 'missing header'],
    [{ 'x-gate': '1', host: 'evil.example' }, 'bad host'],
    [{ 'x-gate': '1', origin: 'http://127.0.0.1:8080' }, 'bad origin'],
    [{ 'x-gate': '1', origin: `http://localhost:${port}` }, 'bad origin'],
    [{ 'x-gate': '1', origin: 'null' }, 'bad origin'],
    [{ 'x-gate': '1', 'sec-fetch-site': 'same-site' }, 'cross-origin request'],
  ] as const) {
    const r = await get(headers as Record<string, string>);
    assert.deepEqual([r.status, r.json.error], [403, why], JSON.stringify(headers));
  }
  const noOrigin = await post('/__gate/evidence', {}, { 'x-gate': '1' });
  assert.deepEqual([noOrigin.status, noOrigin.json.error], [403, 'a POST needs the origin of this page']);
  console.log('ok  endpoints answer this origin only; another local port is refused');

  // Evidence: the run id has a random suffix, and a file only grows.
  const runId = '20000101T000000Z-00000000';
  const write = (log: unknown, id = runId) => post('/__gate/evidence', { runId: id, simulated: true, log });
  assert.equal((await write({ startedAt: 'a', entries: [] }, '20000101T000000Z')).status, 400);
  assert.equal((await write({ startedAt: 'a', entries: [1] })).status, 200);
  assert.equal((await write({ startedAt: 'a', entries: [1, 2] })).status, 200);
  assert.equal((await write({ startedAt: 'a', entries: [1] })).status, 409);
  assert.equal((await write({ startedAt: 'b', entries: [1, 2, 3] })).status, 409);
  assert.equal(readFileSync(join(evidenceDir, `sim-run-${runId}.json`), 'utf8').includes('"startedAt": "a"'), true);
  assert.equal((await write({ startedAt: 'a', entries: [1, 2], pad: 'x'.repeat(MAX_BODY) })).status, 413);
  assert.deepEqual(readdirSync(evidenceDir), [`sim-run-${runId}.json`]);
  console.log('ok  an evidence file is never replaced by another or a shorter log; too large a body gets 413');

  // Deployment pin, SIMULATED RPC.
  const hash = `0x${'ab'.repeat(32)}`;
  const pinFile = join(tmp, '56.json');
  const body = { simulated: false, chainId: 56, factory: predicted.factory, implementation: predicted.vaultImplementation, transactionHash: hash, blockNumber: 999 };
  for (const [change, why] of [
    [{ known: false }, /no receipt for this transaction hash/],
    [{ status: 'reverted' }, /reverted/],
    [{ to: '0x3333333333333333333333333333333333333333' as Address }, /not to the deterministic deployer/],
    [{ input: '0x1234' as Hex }, /not the salt followed by the init code/],
    [{ code: '0x' as Hex }, /no code at the predicted factory/],
    [{ implementation: '0x3333333333333333333333333333333333333333' }, /not the predicted implementation/],
    [{ chainId: 97 }, /chain id 97, not 56/],
    // SPEC section 5, rule 11: a development node that claims chain id 56 is refused by its name.
    [{ clientVersion: 'anvil/v1.0.0' }, /development node \(anvil\)/],
    [{ clientVersion: 'HardhatNetwork/2.22.0/@nomicfoundation/ethereumjs-vm' }, /development node \(hardhat\)/],
    [{ clientVersion: 'Ganache/v7.9.1/EthereumJS TestRPC' }, /development node \(ganache\)/],
    [{ clientVersion: 'Tenderly/1.0' }, /development node \(tenderly\)/],
    [{ clientVersion: '' }, /no readable client version/],
    [{ clientVersion: 56 }, /no readable client version/],
    [{ clientVersion: new Error('method not found') }, /did not give its client version/],
  ] as const) {
    chain = { ...GOOD, ...change };
    const r = await post('/__gate/deployment', body);
    assert.equal(r.status, 422, JSON.stringify(r.json));
    assert.match(String(r.json.error), why);
    assert.equal(existsSync(pinFile), false);
  }
  chain = { ...GOOD };
  assert.equal((await post('/__gate/deployment', { ...body, simulated: true })).status, 400);
  assert.equal((await post('/__gate/deployment', { ...body, factory: predicted.vaultImplementation })).status, 400);
  const good = await post('/__gate/deployment', body);
  assert.equal(good.status, 200, JSON.stringify(good.json));
  const written = JSON.parse(readFileSync(pinFile, 'utf8')) as { blockNumber: number };
  assert.equal(written.blockNumber, 123456, 'the block is the block of the receipt, not the one the page sent');
  assert.equal((await post('/__gate/deployment', body)).status, 409);
  console.log('ok  the pin is refused for: unknown hash, reverted, another address, other input, empty code, other implementation, other chain id, a development node (anvil, hardhat, ganache, tenderly) with chain id 56, a node without a readable client version; the good case writes the receipt block and is never overwritten');
} finally {
  server.closeAllConnections();
  server.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.log('endpoints: all checks passed');
