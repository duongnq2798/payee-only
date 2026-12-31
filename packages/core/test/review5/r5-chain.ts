// Review 5 harness. EVERYTHING HERE IS SIMULATED: a block model of BNB Chain written for this review, no network.
//
// It is written apart from test/fake-chain.ts (the engineer's) and from test/review4/sim.ts (review 4) on purpose: the
// order rule of SPEC draft 4 (section 7, row settlement) is about positions INSIDE a block, so this model keeps whole
// blocks. A block is an ordered list of transactions; a transaction is an ordered list of logs; the log index of a log
// is its position in the block, counted over all transactions before it, as a real node reports it. One transaction can
// therefore hold a Transfer to the invoice address and an InvoiceSettled event in either order.
//
// The record of the factory (invoices(id), statusOf) is derived from the InvoiceSettled logs in chain order, as the
// contract of SPEC section 5 writes it: totalPaid, firstSettledBlock, lastSettledBlock, settlements, and the
// previousSettledBlock of each event.
import { encodeAbiParameters, encodeEventTopics, getAddress, parseAbiItem, type Address, type Hex } from 'viem';
import type { BnbReader } from '../../src/bnb.js';
import { invoiceAddress, invoiceId } from '../../src/invoice.js';
import { refHash, type Terms } from '../../src/terms.js';
import { FINAL_BLOCK, blockHashOf } from '../fake-chain.js';
import { verifyReceipt, type VerifyResult } from '../two-nodes.js';
import { B_TRANSFER, DEPOSIT, FACTORY, PIN, TERMS, TXID, honestWorld, routeBody, sourcesOf, timeOfBlock, type World } from '../review4/sim.js';

const settledEvent = parseAbiItem(
  'event InvoiceSettled(bytes32 indexed invoiceId, address indexed payee, address indexed token, uint256 amountDue, uint256 amountSwept, uint256 totalPaid, uint8 status, uint64 expiry, bytes32 refHash, address vault, uint64 previousSettledBlock)',
);
const transferEvent = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const BRIDGE: Address = getAddress('0x00000000000000000000000000000000000b71d9');

/** A token Transfer log. Default: the terms token, to the invoice address. */
export interface R5Transfer {
  kind: 'transfer';
  value: bigint;
  token?: Address;
  to?: Address;
}
/** An InvoiceSettled log of THIS invoice. `emitter` other than the factory, or `removed`, is a log that must not count. */
export interface R5Settle {
  kind: 'settle';
  swept: bigint;
  emitter?: Address;
  removed?: boolean;
  /** An InvoiceSettled event of ANOTHER invoice (it never touches the record of this one). */
  otherInvoice?: Hex;
}
export type R5Log = R5Transfer | R5Settle;

export interface R5Tx {
  hash: Hex;
  status?: 'success' | 'reverted';
  logs: R5Log[];
  /** Native value of the transaction and its recipient (plain transfers). */
  value?: bigint;
  to?: Address;
}
export interface R5Block {
  number: bigint;
  /** Unix seconds. */
  time: number;
  txs: R5Tx[];
}

export interface R5Chain {
  blocks: R5Block[];
  /** statusOf(terms).pending: what waits at the invoice address. */
  pending: bigint;
  chainId?: unknown;
  /** How the node serves the logs of a block. Default: block receipts. */
  history?: 'blockReceipts' | 'getLogs' | 'none';
  /** Changes one raw log before it is handed out (both in transaction receipts and in block receipts). */
  mutateLog?: (log: Record<string, unknown>, where: { tx: Hex; kind: R5Log['kind']; via: 'receipt' | 'block' }) => Record<string, unknown> | null;
  /** Changes a transaction receipt before it is handed out. */
  mutateReceipt?: (receipt: Record<string, unknown>) => Record<string, unknown>;
  /** Changes a block answer before it is handed out. */
  mutateBlock?: (block: Record<string, unknown>, asked: bigint) => unknown;
  /** Every read, in order. */
  calls: string[];
}

export const tx = (n: number, logs: R5Log[], over: Partial<R5Tx> = {}): R5Tx => ({ hash: `0x${n.toString(16).padStart(64, '0')}`, logs, ...over });
export const transfer = (value: bigint, over: Partial<R5Transfer> = {}): R5Transfer => ({ kind: 'transfer', value, ...over });
export const settle = (swept: bigint, over: Partial<R5Settle> = {}): R5Settle => ({ kind: 'settle', swept, ...over });

export function r5Reader(c: R5Chain, terms: Terms = TERMS): BnbReader {
  const vault = invoiceAddress(terms, PIN);
  const id = invoiceId(terms, FACTORY);
  const rh = refHash(terms);
  const statusIndex = (total: bigint): number => (total === 0n ? 0 : total < terms.amount ? 1 : total === terms.amount ? 2 : 3);

  interface Placed { block: R5Block; tx: R5Tx; txIndex: number; logs: Array<{ kind: R5Log['kind']; raw: Record<string, unknown> }> }
  /** Lays the chain out: log indexes, and the record the contract would hold. Computed once: a chain is not changed after it is read. */
  let laidOut: { placed: Placed[]; total: bigint; first: bigint; last: bigint; count: bigint } | null = null;
  const layout = (): { placed: Placed[]; total: bigint; first: bigint; last: bigint; count: bigint } => (laidOut ??= computeLayout());
  const computeLayout = (): { placed: Placed[]; total: bigint; first: bigint; last: bigint; count: bigint } => {
    let total = 0n;
    let first = 0n;
    let last = 0n;
    let count = 0n;
    const placed: Placed[] = [];
    for (const block of [...c.blocks].sort((a, b) => (a.number < b.number ? -1 : 1))) {
      let logIndex = 0;
      block.txs.forEach((t, txIndex) => {
        const logs: Placed['logs'] = [];
        for (const l of t.status === 'reverted' ? [] : t.logs) {
          const common = { blockNumber: block.number, transactionHash: t.hash, transactionIndex: txIndex, logIndex: logIndex++, removed: false };
          if (l.kind === 'transfer') {
            logs.push({
              kind: 'transfer',
              raw: {
                ...common,
                address: l.token ?? terms.token,
                topics: encodeEventTopics({ abi: [transferEvent], eventName: 'Transfer', args: { from: BRIDGE, to: l.to ?? vault } }),
                data: encodeAbiParameters([{ type: 'uint256' }], [l.value]),
              },
            });
          } else {
            const real = l.emitter === undefined && l.removed !== true && l.otherInvoice === undefined;
            const after = total + l.swept; // a log that must not count still carries a plausible total
            logs.push({
              kind: 'settle',
              raw: {
                ...common,
                removed: l.removed === true,
                address: l.emitter ?? FACTORY,
                topics: encodeEventTopics({ abi: [settledEvent], eventName: 'InvoiceSettled', args: { invoiceId: l.otherInvoice ?? id, payee: terms.payee, token: terms.token } }),
                data: encodeAbiParameters(
                  [{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint8' }, { type: 'uint64' }, { type: 'bytes32' }, { type: 'address' }, { type: 'uint64' }],
                  [terms.amount, l.swept, after, statusIndex(after), terms.expiry, rh, vault, last],
                ),
              },
            });
            if (real) {
              total = after;
              if (first === 0n) first = block.number;
              last = block.number;
              count++;
            }
          }
        }
        placed.push({ block, tx: t, txIndex, logs });
      });
    }
    return { placed, total, first, last, count };
  };
  const handOut = (p: Placed, via: 'receipt' | 'block'): Record<string, unknown>[] =>
    p.logs.flatMap((l) => {
      const out = c.mutateLog ? c.mutateLog({ ...l.raw }, { tx: p.tx.hash, kind: l.kind, via }) : l.raw;
      return out === null ? [] : [out];
    });
  const receiptOf = (p: Placed, via: 'receipt' | 'block'): Record<string, unknown> => {
    const r = { status: p.tx.status ?? 'success', blockNumber: p.block.number, blockHash: blockHashOf(p.block.number), transactionHash: p.tx.hash, transactionIndex: p.txIndex, logs: handOut(p, via) };
    return via === 'receipt' && c.mutateReceipt ? c.mutateReceipt(r) : r;
  };

  const reader: Record<string, unknown> = {
    getChainId: async () => {
      c.calls.push('eth_chainId');
      return c.chainId === undefined ? 56 : c.chainId;
    },
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
      c.calls.push(`receipt ${hash}`);
      const p = layout().placed.find((x) => x.tx.hash.toLowerCase() === hash.toLowerCase());
      if (!p) throw Object.assign(new Error(`Transaction receipt with hash "${hash}" could not be found.`), { name: 'TransactionReceiptNotFoundError' });
      return receiptOf(p, 'receipt');
    },
    getTransaction: async ({ hash }: { hash: Hex }) => {
      c.calls.push(`tx ${hash}`);
      const p = layout().placed.find((x) => x.tx.hash.toLowerCase() === hash.toLowerCase());
      return p ? { hash, to: p.tx.to ?? terms.token, value: p.tx.value ?? 0n } : null;
    },
    getBlock: async ({ blockNumber, blockTag }: { blockNumber: bigint; blockTag?: string }) => {
      if (blockTag === 'finalized') return { number: FINAL_BLOCK };
      c.calls.push(`block ${blockNumber}`);
      const b = c.blocks.find((x) => x.number === blockNumber);
      if (!b) throw new Error(`SIMULATED: block ${blockNumber} is not known`);
      const answer = { number: b.number, hash: blockHashOf(b.number), timestamp: BigInt(b.time) };
      return c.mutateBlock ? c.mutateBlock(answer, blockNumber) : answer;
    },
    readContract: async (a: { address: Address; functionName: string; args: readonly unknown[] }) => {
      c.calls.push(`eth_call ${a.functionName}`);
      if (a.address.toLowerCase() !== FACTORY.toLowerCase()) throw new Error('SIMULATED: no contract at this address');
      const m = layout();
      if (a.functionName === 'invoices') return String(a.args[0]).toLowerCase() === id.toLowerCase() ? [m.total, m.first, m.last, m.count] : [0n, 0n, 0n, 0n];
      if (a.functionName === 'statusOf') return [statusIndex(m.total), m.total, c.pending];
      throw new Error(`SIMULATED: unexpected call ${a.functionName}`);
    },
    getCode: async () => '0x60',
  };
  const mode = c.history ?? 'blockReceipts';
  if (mode === 'blockReceipts') {
    reader.getBlockReceipts = async ({ blockNumber }: { blockNumber: bigint }) => {
      c.calls.push(`blockReceipts ${blockNumber}`);
      return layout().placed.filter((p) => p.block.number === blockNumber).map((p) => receiptOf(p, 'block'));
    };
  }
  if (mode === 'getLogs') {
    reader.getLogs = async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) => {
      c.calls.push(`getLogs ${fromBlock}-${toBlock}`);
      return layout().placed.filter((p) => p.block.number >= fromBlock && p.block.number <= toBlock).flatMap((p) => handOut(p, 'block')).filter((l) => String(l.address).toLowerCase() === FACTORY.toLowerCase());
    };
  }
  return reader as unknown as BnbReader;
}

// ---- the SIMULATED world of one receipt on this block model ----

/** The block of the receipt's transfer in the SIMULATED worlds of review 4: one hour before the expiry. */
export const N = B_TRANSFER;
export const block = (number: bigint, txs: R5Tx[], time: number = timeOfBlock(number)): R5Block => ({ number, time, txs });
export const chainOf = (blocks: R5Block[], over: Partial<R5Chain> = {}): R5Chain => ({ blocks, pending: 0n, calls: [], ...over });

/**
 * verifyReceipt for the honest SIMULATED payment of review 4 (the route record through the library's RouteClient, the
 * Zcash facts through the library's ZecBlock and Blockchair sources) with the BNB Chain side replaced by this block
 * model. `dest` are the destination hashes the route record lists.
 */
export function verifyOn(c: R5Chain, dest: Hex[], change?: (w: World) => void): Promise<VerifyResult> {
  const w = honestWorld();
  w.route.body = routeBody({ dest: dest.map((hash) => ({ hash, explorerUrl: '' })) });
  change?.(w);
  return verifyReceipt({ terms: w.terms, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(w), bnb: r5Reader(c, w.terms) });
}

/** A small seeded generator (mulberry32), so that a failing draw can be repeated. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
