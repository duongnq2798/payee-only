// R2 review harness. Everything here is SIMULATED: fake sources with synthetic data, no network.
// Draft 2 of the spec: the chain is modelled by ../fake-chain.ts (record in storage, events block by block).
import type { Address, Hex } from 'viem';
import type { BnbReader } from '../../src/bnb.js';
import { ASSET_ID_USDT_BNB, ASSET_ID_ZEC, USDT_BNB } from '../../src/constants.js';
import { invoiceAddress, invoiceId } from '../../src/invoice.js';
import type { StatusResponse } from '../../src/route.js';
import { refHash, type Terms } from '../../src/terms.js';
import { verifyReceipt, type CheckId, type CheckStatus, type ReceiptInput, type VerifyResult, type VerifySources } from '../two-nodes.js';
import type { ZcashSource, ZcashTxInfo } from '../../src/zcash/sources.js';
import { fakeChain, type FakeChainCalls, type FakeChainOptions, type FakeLogFields, type FakeTransferTx } from '../fake-chain.js';
import { DEPOSIT, FACTORY, PAYEE, REFUND, sampleTerms, TXID, VAULT_IMPL } from '../helpers.js';

export const EXPIRY = 1_798_761_600;
export const terms: Terms = sampleTerms({ expiry: BigInt(EXPIRY) });
export const VAULT: Address = invoiceAddress(terms, { factory: FACTORY, vaultImplementation: VAULT_IMPL });
export const ID: Hex = invoiceId(terms, FACTORY);
export const RH: Hex = refHash(terms);
export const DEST = `0x${'11'.repeat(32)}` as Hex;
export const QUOTED = 1_500_000n;
export const OTHER: Address = '0x1111111111111111111111111111111111111111';
/** Another valid mainnet transparent address. */
export const OTHER_T = REFUND;

export const zinfo = (over: Partial<ZcashTxInfo> = {}): ZcashTxInfo => ({
  txid: TXID, version: 5, height: 3_700_000, blockTime: 1_798_000_000, transparentInputs: 0,
  outputs: [{ address: DEPOSIT, valueZat: QUOTED }, { address: null, valueZat: 0n }], ...over,
});
export type ZRes = ZcashTxInfo | null | Error;
export const zsrc = (name: string, r: ZRes, operator?: string): ZcashSource => ({
  name,
  ...(operator === undefined ? {} : { operator }),
  getTx: async () => {
    if (r instanceof Error) throw r;
    return r;
  },
});

export interface RouteOver {
  status?: StatusResponse['status'];
  recipient?: string;
  asset?: string;
  amount?: string;
  origin?: string[];
  dest?: string[];
  /** Present key with undefined removes amountIn from the record. */
  amountIn?: string | undefined;
  depositAddress?: string;
  swapType?: string;
  originAsset?: string;
  noQuote?: boolean;
  /** Set only when the key is present, as the route sends them: texts in zatoshi. */
  depositedAmount?: unknown;
  refundedAmount?: unknown;
  /** What the route used of the deposit: swapDetails.amountIn. */
  usedAmount?: unknown;
  refundTo?: unknown;
}
export function routeRec(o: RouteOver = {}): StatusResponse {
  const r: Record<string, unknown> = {
    status: o.status ?? 'SUCCESS',
    swapDetails: {
      originChainTxHashes: (o.origin ?? [TXID]).map((hash) => ({ hash })),
      destinationChainTxHashes: (o.dest ?? [DEST]).map((hash) => ({ hash })),
      ...('depositedAmount' in o ? { depositedAmount: o.depositedAmount } : {}),
      ...('refundedAmount' in o ? { refundedAmount: o.refundedAmount } : {}),
      ...('usedAmount' in o ? { amountIn: o.usedAmount } : {}),
    },
    quoteResponse: {
      quote: {
        ...('amountIn' in o ? (o.amountIn === undefined ? {} : { amountIn: o.amountIn }) : { amountIn: QUOTED.toString() }),
        amountInFormatted: '0.015',
        amountOut: terms.amount.toString(),
        depositAddress: o.depositAddress ?? DEPOSIT,
      },
      quoteRequest: {
        swapType: o.swapType ?? 'EXACT_OUTPUT',
        originAsset: o.originAsset ?? ASSET_ID_ZEC,
        recipient: o.recipient ?? VAULT,
        destinationAsset: o.asset ?? ASSET_ID_USDT_BNB,
        amount: o.amount ?? terms.amount.toString(),
        refundTo: 'refundTo' in o ? o.refundTo : REFUND,
      },
    },
  };
  if (o.noQuote) delete r.quoteResponse;
  return r as unknown as StatusResponse;
}

export type FakeTx = FakeTransferTx;
export interface SettleEv {
  /** The contract that emitted the log. */
  address: Address;
  invoiceId: Hex;
  payee: Address;
  token: Address;
  amountDue: bigint;
  /** Running total after this settle (what the contract's record holds). */
  totalPaid: bigint;
  expiry: bigint;
  refHash: Hex;
  vault: Address;
  block: bigint;
}
export interface BnbOver {
  /** Per destination hash (lowercase, 0x-prefixed); falls back to `tx`. */
  txs?: Record<string, FakeTx>;
  tx?: FakeTx;
  /**
   * The settles the contract recorded, oldest first; default: one settle of the full amount.
   * Fields other than `totalPaid` and `block` change the emitted LOG only (an RPC that lies), never the record.
   * 'throw': the settlement record cannot be read (eth_call fails).
   */
  settle?: Array<Partial<SettleEv>> | 'throw';
  throwBlock?: boolean;
  /** How the RPC serves the event history and the record. */
  chain?: Partial<Pick<FakeChainOptions, 'blockReceipts' | 'getLogs' | 'missingBlocks' | 'extraLogs' | 'pending' | 'record' | 'statusOf'>>;
  /** Filled with every read, to inspect which RPC methods the library used. */
  calls?: FakeChainCalls;
}
export function fakeBnb(o: BnbOver = {}): BnbReader {
  const settlements = o.settle === 'throw' ? [] : (o.settle ?? [{}]).map((s) => {
    const log: Partial<FakeLogFields> = {};
    if (s.address !== undefined) log.emitter = s.address;
    for (const k of ['invoiceId', 'payee', 'token', 'amountDue', 'expiry', 'refHash', 'vault'] as const) if (s[k] !== undefined) (log as Record<string, unknown>)[k] = s[k];
    return { block: s.block, totalPaid: s.totalPaid, log };
  });
  return fakeChain({
    factory: FACTORY, invoiceId: ID, vault: VAULT, token: terms.token, payee: PAYEE, amountDue: terms.amount, expiry: terms.expiry, refHash: RH,
    defaultTime: EXPIRY - 3600, txs: o.txs, tx: o.tx, throwBlock: o.throwBlock, settlements,
    ...(o.settle === 'throw' ? { record: 'throw' } : {}),
    ...o.chain,
    calls: o.calls,
  });
}

export interface Over {
  route?: StatusResponse | Error;
  a?: ZRes;
  b?: ZRes;
  /** Replaces the two default sources. */
  zcash?: ZcashSource[];
  bnb?: BnbOver;
}
export function sources(o: Over = {}): VerifySources & { bnb: BnbReader } {
  const route = o.route ?? routeRec();
  return {
    route: {
      status: async () => {
        if (route instanceof Error) throw route;
        return route;
      },
    },
    zcash: o.zcash ?? [zsrc('source-a', o.a === undefined ? zinfo() : o.a), zsrc('source-b', o.b === undefined ? zinfo() : o.b)],
    bnb: fakeBnb(o.bnb),
    factory: FACTORY,
    vaultImplementation: VAULT_IMPL,
  };
}
export const run = (s: VerifySources, input: Partial<ReceiptInput> = {}): Promise<VerifyResult> =>
  verifyReceipt({ terms, depositAddress: DEPOSIT, zcashTxid: TXID, ...input }, s);
export const st = (r: VerifyResult, id: CheckId): CheckStatus => r.checks.find((c) => c.id === id)!.status;
export const line = (r: VerifyResult): string => `${r.verdict.code} [${r.checks.map((c) => `${c.id}:${c.status}`).join(' ')}]${r.verdict.flags.length ? ` {${r.verdict.flags.join(',')}}` : ''}`;

/** Verdicts that tell the reader that the invoice received money. */
export const PAID_CODES = ['PAID_ON_TIME_SHIELDED', 'PAID_ON_TIME_SHIELDED_ONE_SOURCE', 'PAID_FROM_TRANSPARENT', 'PAID_LATE', 'PARTIALLY_PAID', 'AWAITING_SETTLEMENT'] as const;
/** Verdicts that state that the payee was paid in full. */
export const SETTLED_CODES = ['PAID_ON_TIME_SHIELDED', 'PAID_ON_TIME_SHIELDED_ONE_SOURCE', 'PAID_FROM_TRANSPARENT', 'PAID_LATE'] as const;
