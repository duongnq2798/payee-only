// Only for trying the shop without money: a node that says it is anvil, on this computer.
import type { ReadOptions } from './payee-only.ts';

async function post(rpc: string, method: string, params: unknown = []): Promise<{ result?: unknown; error?: { message?: string } }> {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
  const answer = await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(10_000) });
  return answer.json() as Promise<{ result?: unknown; error?: { message?: string } }>;
}

/**
 * True for a local test chain. The host name does not tell: a real node can run on this computer too. A node that gives no
 * answer at all stops the shop, whatever it is called: a test chain that starts later would pass for the real one.
 */
export async function isAnvil(rpc: string): Promise<boolean> {
  const answer = await post(rpc, 'web3_clientVersion').catch(() => null);
  // Some public nodes refuse this question, and that is an answer too.
  if (!answer?.result && !answer?.error) throw new Error('the node of RPC_URL does not answer. Start it first.');
  return String(answer.result).startsWith('anvil/');
}

/** On a local chain nothing is replaced, so its newest block is as good as a final one. Never do this with a real node. */
export const anvilNode = (rpc: string): NonNullable<ReadOptions['nodes']> => [
  {
    operator: 'anvil',
    async request({ method, params }) {
      const { result, error } = await post(rpc, method, JSON.parse(JSON.stringify(params ?? []).replaceAll('"finalized"', '"latest"')));
      if (error) throw new Error(error.message);
      return result;
    },
  },
];
