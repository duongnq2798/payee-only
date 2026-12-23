// Local-only endpoints of the gate page (Node side): evidence files, deployment pin, init code.
// Used by the dev server and by vite preview; scripts/check-endpoints.ts drives it with temporary directories.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { remoteText } from '@zecpay/core';
import { concat, getAddress, keccak256, parseAbi, type Address, type Hex } from 'viem';

export const MAX_BODY = 4_000_000;
const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const HASH = /^0x[0-9a-f]{64}$/;
const RUN_ID = /^\d{8}T\d{6}Z-[0-9a-f]{8}$/;
const abi = parseAbi(['function vaultImplementation() view returns (address)']);

export interface Predicted {
  factory: string;
  vaultImplementation: string;
  deployer: string;
  salt: string;
  initCodeHash: string;
}
/** What the pin check asks an RPC endpoint. A viem public client has all of it. */
export interface PinReader {
  getChainId(): Promise<number>;
  getTransactionReceipt(a: { hash: Hex }): Promise<{ status: string; to: Address | null | undefined; blockNumber: bigint; transactionHash: Hex }>;
  getTransaction(a: { hash: Hex }): Promise<{ input: Hex }>;
  getCode(a: { address: Address }): Promise<Hex | undefined>;
  readContract(a: { address: Address; abi: typeof abi; functionName: 'vaultImplementation' }): Promise<unknown>;
  /** The node's own name (`web3_clientVersion`). */
  request(a: { method: 'web3_clientVersion' }): Promise<unknown>;
}
/** Names of development nodes, as in contracts/script/Pin.s.sol. Such a node can claim any chain id. */
export const DEVELOPMENT_NODES = ['anvil', 'hardhat', 'ganache', 'tenderly'] as const;

export interface Dirs {
  evidenceDir: string;
  deployDir: string;
  /** The forge artefact of the factory, for the init code. */
  artifact: string;
}
export interface Options extends Dirs {
  reader: PinReader;
}

const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;
const initCodeOf = (artifact: string): Hex => {
  const code = readJson<{ bytecode: { object: string } }>(artifact).bytecode.object;
  return (code.startsWith('0x') ? code : `0x${code}`) as Hex;
};
// The first line of an error. It can hold words of an RPC node, and the page shows it: it goes through the library's
// one function for remote values (at most 80 characters, control and direction characters written out).
const reason = (e: unknown) => remoteText(e instanceof Error ? (e.message.split('\n')[0] ?? '') : e);

/**
 * SPEC section 5, rule 11: the writer of 56.json reads the deployment transaction from the node itself. The block is
 * the receipt's block; nothing the page says about it is used. A local development node is refused by its name, and so
 * is a node that does not give a name: chain id 56 alone proves nothing.
 */
export async function checkPin(rpc: PinReader, p: Predicted, initCode: Hex, hash: Hex): Promise<{ block: number } | { error: string }> {
  try {
    const chainId = await rpc.getChainId();
    if (chainId !== 56) return { error: `the RPC endpoint is on chain id ${remoteText(chainId)}, not 56` };
    let client: unknown;
    try {
      client = await rpc.request({ method: 'web3_clientVersion' });
    } catch (e) {
      return { error: `the RPC endpoint did not give its client version, so a development node cannot be ruled out: ${reason(e)}` };
    }
    if (typeof client !== 'string' || client.trim() === '') return { error: 'the RPC endpoint gave no readable client version, so a development node cannot be ruled out' };
    const development = DEVELOPMENT_NODES.find((n) => client.toLowerCase().includes(n));
    if (development) return { error: `the RPC endpoint is a development node (${development}), not BNB Chain: nothing is written` };
    let rc: Awaited<ReturnType<PinReader['getTransactionReceipt']>>;
    try {
      rc = await rpc.getTransactionReceipt({ hash });
    } catch (e) {
      return { error: `no receipt for this transaction hash: ${reason(e)}` };
    }
    if (rc.transactionHash !== hash) return { error: 'the receipt returned is not the receipt of this hash' };
    if (rc.status !== 'success') return { error: 'the transaction reverted' };
    if (!rc.to || rc.to.toLowerCase() !== p.deployer.toLowerCase()) return { error: `the transaction was sent to ${rc.to ? remoteText(rc.to) : 'no address'}, not to the deterministic deployer` };
    if (keccak256(initCode) !== p.initCodeHash) return { error: 'the init code of the current build does not hash to initCodeHash of predicted.json' };
    const tx = await rpc.getTransaction({ hash });
    if (tx.input.toLowerCase() !== concat([p.salt as Hex, initCode]).toLowerCase()) return { error: 'the transaction input is not the salt followed by the init code of this factory' };
    const factory = getAddress(p.factory);
    const code = await rpc.getCode({ address: factory });
    if (!code || code === '0x') return { error: 'no code at the predicted factory address' };
    const impl = getAddress((await rpc.readContract({ address: factory, abi, functionName: 'vaultImplementation' })) as string);
    if (impl !== getAddress(p.vaultImplementation)) return { error: `vaultImplementation() is ${impl}, not the predicted implementation` };
    const block = Number(rc.blockNumber);
    if (!Number.isSafeInteger(block) || block <= 0) return { error: 'the receipt has no usable block number' };
    return { block };
  } catch (e) {
    return { error: `the check could not be made: ${reason(e)}` };
  }
}

/** The body, or null when it is larger than the limit (the rest is read and dropped, so that the answer arrives). */
function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((ok, fail) => {
    let size = 0;
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= MAX_BODY) parts.push(c);
    });
    req.on('end', () => ok(size > MAX_BODY ? null : Buffer.concat(parts).toString('utf8')));
    req.on('error', fail);
  });
}

function send(res: ServerResponse, code: number, body: unknown): void {
  res.statusCode = code;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(body));
}

/** Why a request is refused before it is looked at; null when it may go on. */
export function refusal(req: IncomingMessage): string | null {
  if (!LOCAL.has(req.socket.remoteAddress ?? '')) return 'local only';
  const host = req.headers.host ?? '';
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return 'bad host';
  const origin = req.headers.origin;
  const site = req.headers['sec-fetch-site'];
  // Only this page itself: another local port is another origin.
  if (origin !== undefined && origin !== `http://${host}`) return 'bad origin';
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return 'cross-origin request';
  if (req.method === 'POST' && origin === undefined && site !== 'same-origin') return 'a POST needs the origin of this page';
  if (req.headers['x-gate'] !== '1') return 'missing header';
  return null;
}

/** An evidence file only grows: the same page load, the same start time, at least as many entries. */
function keepsLog(file: string, next: { startedAt?: unknown; entries?: unknown }): boolean {
  if (!existsSync(file)) return true;
  try {
    const old = readJson<{ startedAt?: unknown; entries?: unknown }>(file);
    if (old.startedAt !== next.startedAt) return false;
    const n = (x: unknown) => (Array.isArray(x) ? x.length : 0);
    return n(next.entries) >= n(old.entries);
  } catch {
    return false;
  }
}

export function gateHandler(o: Options) {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void): Promise<void> => {
    const url = (req.url ?? '').split('?')[0] ?? '';
    if (!url.startsWith('/__gate/')) return next();
    try {
      const no = refusal(req);
      if (no) return send(res, 403, { error: no });
      const pinned = resolve(o.deployDir, '56.json');
      const predictedFile = resolve(o.deployDir, 'predicted.json');

      if (req.method === 'GET' && url === '/__gate/deployment') {
        const has = existsSync(pinned);
        return send(res, 200, { source: has ? '56.json' : 'predicted.json', data: readJson(has ? pinned : predictedFile), predicted: readJson(predictedFile) });
      }
      if (req.method === 'GET' && url === '/__gate/initcode') return send(res, 200, { initCode: initCodeOf(o.artifact) });
      if (req.method === 'POST' && (url === '/__gate/evidence' || url === '/__gate/deployment')) {
        const text = await readBody(req);
        if (text === null) return send(res, 413, { error: `body larger than ${MAX_BODY} bytes` });
        const b = JSON.parse(text) as Record<string, unknown>;

        if (url === '/__gate/evidence') {
          if (typeof b.runId !== 'string' || !RUN_ID.test(b.runId)) return send(res, 400, { error: 'bad runId' });
          if (typeof b.simulated !== 'boolean' || typeof b.log !== 'object' || b.log === null) return send(res, 400, { error: 'bad body' });
          mkdirSync(o.evidenceDir, { recursive: true });
          const name = `${b.simulated ? 'sim-' : ''}run-${b.runId}.json`;
          const file = resolve(o.evidenceDir, name);
          const log: { startedAt?: unknown; entries?: unknown; simulated: boolean } = { ...(b.log as object), simulated: b.simulated };
          if (!keepsLog(file, log)) return send(res, 409, { error: `${name} holds another or a longer log; it is not replaced` });
          writeFileSync(`${file}.tmp`, `${JSON.stringify(log, null, 2)}\n`);
          renameSync(`${file}.tmp`, file);
          return send(res, 200, { file: `evidence/g1/${name}` });
        }

        if (b.simulated !== false) return send(res, 400, { error: 'simulated runs never write a deployment' });
        if (b.chainId !== 56) return send(res, 400, { error: 'chainId must be 56' });
        const p = readJson<Predicted>(predictedFile);
        if (typeof b.factory !== 'string' || b.factory.toLowerCase() !== p.factory.toLowerCase()) return send(res, 400, { error: 'factory differs from predicted.json' });
        if (typeof b.implementation !== 'string' || b.implementation.toLowerCase() !== p.vaultImplementation.toLowerCase()) return send(res, 400, { error: 'implementation differs from predicted.json' });
        if (typeof b.transactionHash !== 'string' || !HASH.test(b.transactionHash)) return send(res, 400, { error: 'bad transactionHash' });
        if (existsSync(pinned)) return send(res, 409, { error: '56.json already exists' });
        const checked = await checkPin(o.reader, p, initCodeOf(o.artifact), b.transactionHash as Hex);
        if ('error' in checked) return send(res, 422, { error: checked.error });
        const out = { chainId: 56, factory: p.factory, vaultImplementation: p.vaultImplementation, transactionHash: b.transactionHash, blockNumber: checked.block };
        // 'wx': another request may have written the file while the node was asked.
        writeFileSync(pinned, `${JSON.stringify(out, null, 2)}\n`, { flag: 'wx' });
        return send(res, 200, { file: 'contracts/deployments/56.json' });
      }
      return send(res, 404, { error: 'not found' });
    } catch (e) {
      return send(res, 400, { error: reason(e) });
    }
  };
}
