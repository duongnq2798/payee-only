// A FAKE BNB Chain node for the tests and the drive: no network, every number is made up. It knows one contract, the pinned
// factory, and answers the few questions that reading a payment asks. Money "arrives" and is "settled" by a call here.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { BNB_CHAIN_ID, decodePayLink, invoiceFactoryAbi, invoiceId } from '@zecpay/core';
import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, keccak256, numberToHex, parseUnits, type Address, type Hex } from 'viem';

export const DEPLOYMENT = { factory: '0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97', vaultImplementation: '0x9A2aBf43351Ef70c130A7a73EDa0a242dA5E69E4' } as const;

export interface FakeNode {
  chainId: number;
  /** The newest block and the last final one. What a node answers depends on neither. */
  final: bigint;
  /** Every question fails. */
  down: boolean;
  /** Every question waits this long. */
  slow: number;
  /** statusOf fails, as the balance of a token can. */
  noBalance: boolean;
  /** The name that the node gives itself. */
  version: string;
  asked: Array<{ method: string; params: any[] }>;
  arrive(link: string, usdt: string): void;
  settle(link: string): void;
  /** How many questions, of one method or of all. */
  count(method?: string): number;
  request(q: { method: string; params?: any }): Promise<unknown>;
  /** The same over HTTP on a free port of this computer. */
  listen(): Promise<{ url: string; close(): Promise<void> }>;
}

export function fakeNode(over: Partial<Pick<FakeNode, 'chainId' | 'final' | 'down' | 'slow' | 'version'>> = {}): FakeNode {
  const records = new Map<string, { total: bigint; waiting: bigint; settlements: bigint }>();
  const of = (id: string) => {
    const known = records.get(id) ?? { total: 0n, waiting: 0n, settlements: 0n };
    records.set(id, known);
    return known;
  };
  const idOf = (link: string): string => invoiceId(decodePayLink(link, DEPLOYMENT), DEPLOYMENT.factory);
  const answer = (method: string, params: any[]): unknown => {
    if (method === 'eth_chainId') return numberToHex(node.chainId);
    if (method === 'web3_clientVersion') return node.version;
    if (method === 'eth_getBlockByNumber') return { number: numberToHex(node.final), hash: numberToHex(node.final, { size: 32 }), timestamp: '0x6b49d200', transactions: [] };
    if (method !== 'eth_call') throw new Error(`fake node: no answer to ${method}`);
    if (params[0].to.toLowerCase() !== DEPLOYMENT.factory.toLowerCase()) return '0x';
    const { functionName, args } = decodeFunctionData({ abi: invoiceFactoryAbi, data: params[0].data as Hex });
    if (functionName === 'invoices') {
      const { total, settlements } = of(args[0]);
      return encodeFunctionResult({ abi: invoiceFactoryAbi, functionName, result: settlements ? [total, 900n, 900n, settlements] : [0n, 0n, 0n, 0n] });
    }
    if (functionName !== 'statusOf') throw new Error(`fake node: no answer to ${functionName}`);
    if (node.noBalance) throw new Error('fake node: no balance');
    const t = args[0];
    const { total, waiting } = of(
      keccak256(
        encodeAbiParameters(
          ['uint256', 'address', 'address', 'address', 'uint256', 'uint64', 'bytes32'].map((type) => ({ type })),
          [BigInt(BNB_CHAIN_ID), DEPLOYMENT.factory as Address, t.token, t.payee, t.amount, t.expiry, t.refHash],
        ),
      ),
    );
    return encodeFunctionResult({ abi: invoiceFactoryAbi, functionName, result: [total === 0n ? 0 : total < t.amount ? 1 : total === t.amount ? 2 : 3, total, waiting] });
  };
  const node: FakeNode = {
    chainId: 56, final: 1000n, down: false, slow: 0, noBalance: false, version: 'Geth/fake', ...over,
    asked: [],
    arrive: (link, usdt) => void (of(idOf(link)).waiting += parseUnits(usdt, 18)),
    settle(link) {
      const r = of(idOf(link));
      if (r.waiting === 0n) throw new Error('fake node: NothingToSettle');
      Object.assign(r, { total: r.total + r.waiting, waiting: 0n, settlements: r.settlements + 1n });
    },
    count: (method) => node.asked.filter((a) => !method || a.method === method).length,
    async request({ method, params = [] }) {
      node.asked.push({ method, params });
      await new Promise((r) => setTimeout(r, node.slow));
      if (node.down) throw new Error('fake node: down');
      return answer(method, params);
    },
    async listen() {
      const server = createServer(async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        const { id, method, params } = JSON.parse(body);
        const said = await node.request({ method, params }).then((result) => ({ result }), (e: Error) => ({ error: { code: -32000, message: e.message } }));
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, ...said }));
      });
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      return {
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))),
      };
    },
  };
  return node;
}
