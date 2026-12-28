// A public NEAR node, asked for blocks and for the supply of the ZEC token of the bridge. The answers are read strictly: one
// of another shape throws.
import { BRIDGE } from '../config.js';

/** A height can be without a block. So many of them are tried, one after the other. */
const HEIGHTS_TRIED = 5;

/** The supply of the token at a block, and the time in the header of that block. */
export interface Moment {
  height: number;
  time: number;
  supply: string;
}
class NoBlock extends Error {}

/** A field of an answer, or undefined when there is no such thing. */
const field = (v: unknown, name: string): unknown => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[name] : undefined);

/** The bytes of a JSON text that holds a whole number in quotation marks. */
function supplyIn(bytes: unknown): string {
  const text = Array.isArray(bytes) && bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255) ? String.fromCharCode(...(bytes as number[])) : '';
  if (!/^"(0|[1-9]\d{0,38})"$/.test(text)) throw new Error('the NEAR node gave no supply');
  return text.slice(1, -1);
}

export function nodeWith(ask: typeof fetch, signal: AbortSignal) {
  async function rpc(method: string, params: object): Promise<unknown> {
    const answer = await ask(BRIDGE.rpc, {
      method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'omit', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal,
    });
    const body: unknown = await answer.json();
    if (field(field(field(body, 'error'), 'cause'), 'name') === 'UNKNOWN_BLOCK') throw new NoBlock('the NEAR node has no block at this height');
    if (!answer.ok) throw new Error(`the NEAR node answered with HTTP ${answer.status}`);
    return field(body, 'result');
  }
  async function block(which: { finality: 'final' } | { block_id: number }): Promise<{ height: number; time: number }> {
    const header = field(await rpc('block', which), 'header');
    const height = field(header, 'height');
    const nanoseconds = field(header, 'timestamp_nanosec');
    if (typeof height !== 'number' || !Number.isSafeInteger(height) || typeof nanoseconds !== 'string' || !/^\d{1,20}$/.test(nanoseconds)) throw new Error('the NEAR node gave no block');
    if ('block_id' in which && height !== which.block_id) throw new Error('the NEAR node gave another block');
    return { height, time: Number(BigInt(nanoseconds) / 1_000_000n) };
  }
  async function supply(height: number): Promise<string> {
    const answer = await rpc('query', { request_type: 'call_function', block_id: height, account_id: BRIDGE.token, method_name: 'ft_total_supply', args_base64: 'e30=' });
    const amount = supplyIn(field(answer, 'result'));
    // An answer out of a cache can be of another block, and would look like a stand-still.
    if (field(answer, 'block_height') !== height) throw new Error('the NEAR node gave the supply of another block');
    return amount;
  }
  /** At this height, or at the next one that has a block. */
  async function moment(from: number): Promise<Moment> {
    for (let height = from; ; height++) {
      try {
        const [at, amount] = await Promise.all([block({ block_id: height }), supply(height)]);
        return { ...at, supply: amount };
      } catch (e) {
        if (!(e instanceof NoBlock) || height - from + 1 >= HEIGHTS_TRIED) throw e;
      }
    }
  }
  return { block, supply, moment };
}
