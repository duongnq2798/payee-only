// The verifier as an app wires it: two BNB Chain nodes of different operators. Most tests describe one SIMULATED chain by
// one reader; here two nodes serve it and give the same answers, and the pauses take no time. What happens when nodes
// differ, or only one is there, is tested in bnb-nodes.test.ts and adversary/ on the library itself.
import type { BnbNode } from '../src/bnb-nodes.js';
import type { BnbReader } from '../src/bnb.js';
import * as real from '../src/verify.js';

export * from '../src/verify.js';

const textOf = (args: unknown): string => JSON.stringify(args, (k, v: unknown) => (k === 'abi' ? undefined : typeof v === 'bigint' ? `${v}n` : v));

/** Two nodes over one reader. The reader is asked once per question, so a test can still count the calls. */
export function twoNodes(reader: BnbReader): BnbNode[] {
  const said = new Map<string, unknown>();
  const once = (): BnbReader =>
    Object.fromEntries(
      Object.entries(reader).map(([name, method]) => [
        name,
        typeof method !== 'function'
          ? method
          : (args: unknown) => {
              const key = `${name} ${textOf(args)}`;
              if (!said.has(key)) said.set(key, (method as (a: unknown) => unknown).call(reader, args));
              return said.get(key);
            },
      ]),
    ) as unknown as BnbReader;
  return [{ operator: 'node-a', read: once() }, { operator: 'node-b', read: once() }];
}

export const verifyReceipt: typeof real.verifyReceipt = (input, s) =>
  real.verifyReceipt(input, { wait: async () => {}, ...s, ...(s && typeof s.bnb === 'object' && s.bnb !== null && !Array.isArray(s.bnb) ? { bnb: twoNodes(s.bnb as BnbReader) } : {}) });

/** The part of a trust statement about the Zcash sources: everything before the sentences of 2026-12-31, which must have exactly these words. */
export const zcashPart = (statement: string): string =>
  [
    / What the transaction pays, and from what, follows from its id, which was recomputed from the bytes that [^.]+ handed over\. Its block, its time and the order of payments rest on the services\./,
    / The BNB Chain details come from nodes of node-a and node-b; the page compared their answers\./,
    / That this ZEC paid for this USDT is said by the route alone\.$/,
  ].reduce((text, added) => text.replace(added, ''), statement);
/** What the route check says behind everything else about a SIMULATED record: it carries no signature. */
export const NO_SIGNATURE = '; the quote in the record carries no signature of the route';
/** The flags that this wiring can reach; the one for a single node is tested on the library itself. */
export const FLAGS_WITH_TWO_NODES = real.VERDICT_FLAGS.filter((f) => f !== 'SINGLE_BNB_NODE');
/** A local anvil chain calls a block final 64 blocks after it was made, and nobody makes them. Here its newest block is final. */
export const finalAtHead = (client: unknown): BnbReader => {
  const reader = client as BnbReader;
  return { ...reader, getBlock: ((a: { blockTag?: string }) => reader.getBlock((a.blockTag === 'finalized' ? { blockTag: 'latest' } : a) as never)) as BnbReader['getBlock'] };
};
