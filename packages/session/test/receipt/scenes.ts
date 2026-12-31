// Every way a receipt check can end, put together from the answers of its services. SIMULATED: synthetic addresses, ids
// and records, no network. A scene knows the truth, so a test can hold the words of the app against it.
import {
  ASSET_ID_USDT_BNB, ASSET_ID_ZEC, RouteError, encodeReceiptLink, invoiceAddress, invoiceFactoryAbi, toContractTerms,
  type StatusResponse, type Terms, type ZcashSource, type ZcashTxInfo,
} from '@zecpay/core';
import { encodeFunctionData, type Hex } from 'viem';
import type { Ports } from '../../src/ports.js';
import { createReceiptSession } from '../../src/receipt/session.js';
import type { ReceiptSnapshot } from '../../src/types.js';
import { testClock } from '../clock.js';
import { DEPLOYMENT, ORIGIN, OTHER_PAYEE, fakeChain, fakePage, hashOf, syntheticAddress, terms, usdt } from '../payee/world.js';

export const DEPOSIT = syntheticAddress('scenes: deposit');
export const REFUND = syntheticAddress('scenes: refund');
/** In the form of a unified address with one receiver, as some wallets choose for each payment. Nobody holds a key for it. */
export const SHIELDED_REFUND = `u1${'synthetic'.repeat(11)}synth`;
export const TXID = 'c1'.repeat(32);
/** 0.0692 ZEC for 48.50 USDT. */
export const QUOTED = 6_920_000n;
/** The Zcash transaction that paid a surplus back. */
export const BACK = 'e3'.repeat(32);

export const ROUTE = [
  'success', 'no-hash', 'bad-hash', 'pending', 'known', 'incomplete', 'processing', 'refunded', 'refunded-other', 'failed', 'other-address', 'other-amount',
  'other-both', 'other-asset', 'other-deposit', 'other-tx', 'no-amount', 'no-quote', 'bad-origin', 'gone', 'down', 'garbage',
  // Done for good without a Zcash transaction in its list. The record names as deposited: what this one paid, another amount, nothing.
  'unlisted', 'unlisted-other-amount', 'unlisted-no-amount', 'unlisted-other-address',
  // Done with two Zcash transactions in its list: this one brought the amount, or the other one did before it.
  'several', 'several-not-first',
  // No list, and the sources say that the amount was reached with another transaction, or do not answer that, or one alone answers it.
  'unlisted-not-first', 'unlisted-first-unread', 'unlisted-first-by-one',
  // A surplus was paid back, and the route lists that Zcash transaction beside the delivery.
  'surplus',
] as const;
export const ZCASH = ['mined', 'short', 'elsewhere', 'transparent', 'waiting', 'unknown', 'down', 'garbage', 'timeless', 'after'] as const;
export const BNB = ['full', 'contradicted', 'not-final', 'settle-not-final', 'less', 'late', 'reverted', 'elsewhere', 'invisible', 'receipt-down', 'down', 'wrong-chain'] as const;
export const SETTLED = ['settled', 'waiting', 'partly', 'before', 'over', 'unread', 'same-block'] as const;
export interface Scene {
  route: (typeof ROUTE)[number];
  a: (typeof ZCASH)[number];
  b: (typeof ZCASH)[number];
  bnb: (typeof BNB)[number];
  settled: (typeof SETTLED)[number];
}
export const GOOD: Scene = { route: 'success', a: 'mined', b: 'mined', bnb: 'full', settled: 'settled' };

const STATE: Partial<Record<Scene['route'], StatusResponse['status']>> = {
  pending: 'PENDING_DEPOSIT', known: 'KNOWN_DEPOSIT_TX', incomplete: 'INCOMPLETE_DEPOSIT', processing: 'PROCESSING',
  refunded: 'REFUNDED', 'refunded-other': 'REFUNDED', failed: 'FAILED',
};

export interface Staged {
  terms: Terms;
  snapshot: ReceiptSnapshot;
  done: Extract<ReceiptSnapshot['check'], { at: 'done' }>;
}

export async function play(s: Scene, o: { simulated?: boolean; /** What the record names as refund address. */ refundTo?: unknown } = {}): Promise<Staged> {
  const chain = fakeChain();
  const clock = testClock(Date.UTC(2027, 0, 5, 10));
  // The chain of the tests has a block each second from 09:00 on. The terms are due at 12:00, or before the money came.
  const t = chain.learn(terms({ amount: usdt('48.5'), reference: 'Server rent, January', expiry: s.bnb === 'late' ? chain.time(1000n) : BigInt(Date.UTC(2027, 0, 5, 12) / 1000) }));
  const address = invoiceAddress(t, DEPLOYMENT);
  const settle = (): Hex => chain.execute({ to: DEPLOYMENT.factory, data: encodeFunctionData({ abi: invoiceFactoryAbi, functionName: 'settle', args: [toContractTerms(t)] }) });

  // ---- BNB Chain ----
  if (s.settled === 'before' || s.settled === 'partly') {
    chain.deliver(t, s.settled === 'before' ? t.amount : usdt('20'));
    settle();
  }
  const comes = s.bnb === 'less' ? usdt('20') : t.amount;
  let delivery: Hex;
  if (s.bnb === 'elsewhere') delivery = chain.deliver({ ...t, payee: OTHER_PAYEE }, comes);
  else if (s.bnb === 'invisible') delivery = hashOf(0xdead);
  else delivery = chain.deliver(t, comes);
  if (s.bnb === 'reverted') (chain.receipts.get(delivery) as { status: string }).status = 'reverted';
  if (s.settled === 'over') chain.deliver(t, usdt('1.5'));
  if (s.settled === 'settled' || s.settled === 'over') settle();
  if (s.settled === 'same-block' && s.bnb !== 'elsewhere' && s.bnb !== 'invisible') {
    settle();
    const block = chain.receipts.get(delivery)?.blockNumber ?? 0n;
    const invoices = chain.raw.readContract as (a: { functionName: string }) => Promise<unknown>;
    chain.raw.readContract = async (a: { functionName: string; blockNumber?: bigint }) => {
      const x = await invoices(a);
      return a.functionName === 'invoices' && (a.blockNumber === undefined || a.blockNumber > block) ? [(x as bigint[])[0], block, block, 1n] : x;
    };
    chain.raw.getBlockReceipts = async () => {
      throw new Error('rate limited');
    };
  }
  if (s.settled === 'unread') {
    const read = chain.raw.readContract as (a: { functionName: string }) => Promise<unknown>;
    chain.raw.readContract = async (a: { functionName: string }) => {
      if (a.functionName === 'invoices') throw new Error('rate limited');
      return read(a);
    };
  }
  if (s.bnb === 'settle-not-final') chain.fault.finalBlock = chain.receipts.get(delivery)?.blockNumber ?? 0n;
  if (s.bnb === 'not-final') chain.fault.finalBlock = (chain.receipts.get(delivery)?.blockNumber ?? 0n) - 1n;
  if (s.bnb === 'down') chain.fault.down = 'rpc down';
  if (s.bnb === 'wrong-chain') chain.fault.chainId = 1;
  if (s.bnb === 'receipt-down') {
    chain.raw.getTransactionReceipt = async () => {
      throw new Error('rate limited');
    };
  }

  // ---- The route ----
  const isFar = STATE[s.route] === undefined;
  const status = STATE[s.route] ?? 'SUCCESS';
  const other = 'd2'.repeat(32);
  const isUnlisted = s.route.startsWith('unlisted');
  const deposited = s.route === 'unlisted-other-amount' ? '5000000' : s.route === 'unlisted-no-amount' ? undefined : QUOTED.toString();
  const origin = isUnlisted ? [] : s.route.startsWith('several') ? [{ hash: other }, { hash: TXID }] : s.route === 'bad-origin' ? [{ hash: TXID }, { hash: 7 }] : s.route === 'other-tx' || s.route === 'refunded-other' ? [{ hash: other }] : s.route === 'pending' ? [] : [{ hash: TXID }];
  const record = {
    status,
    swapDetails: {
      originChainTxHashes: origin,
      destinationChainTxHashes: !isFar || s.route === 'no-hash' ? [] : s.route === 'bad-hash' ? [{ hash: delivery }, { hash: 'soon' }] : s.route === 'surplus' ? [{ hash: delivery }, { hash: BACK }] : [{ hash: delivery }],
      depositedAmount: deposited,
      amountIn: (s.route === 'surplus' ? QUOTED - 80_000n : QUOTED).toString(),
      refundedAmount: s.route === 'surplus' ? '72000' : '0',
    },
    quoteResponse: {
      quote: { amountIn: s.route === 'no-amount' ? 'some' : QUOTED.toString(), amountInFormatted: '0.0692', amountOut: t.amount.toString(), depositAddress: s.route === 'other-deposit' ? REFUND : DEPOSIT },
      quoteRequest: {
        swapType: 'EXACT_OUTPUT',
        originAsset: ASSET_ID_ZEC,
        destinationAsset: s.route === 'other-asset' ? 'nep141:bnb.omdep.near' : ASSET_ID_USDT_BNB,
        amount: s.route === 'other-amount' || s.route === 'other-both' ? usdt('2.5').toString() : t.amount.toString(),
        recipient: s.route === 'other-address' || s.route === 'other-both' || s.route === 'unlisted-other-address' ? OTHER_PAYEE : address,
        refundTo: 'refundTo' in o ? o.refundTo : REFUND,
      },
    },
  };
  const route = {
    status: async (): Promise<StatusResponse> => {
      if (s.route === 'gone') throw new RouteError('HTTP', 'not found', 404);
      if (s.route === 'down') throw new Error('timeout');
      if (s.route === 'garbage') return { status: 'WHAT' } as unknown as StatusResponse;
      return (s.route === 'no-quote' ? { ...record, quoteResponse: null } : record) as unknown as StatusResponse;
    },
  } as unknown as Ports['route'];

  // ---- Zcash ----
  const zcash = (name: 'a' | 'b'): ZcashSource => ({
    name: `source-${name}`, operator: `operator-${name}`, label: `Source ${name.toUpperCase()}`,
    getTx: async (id) => {
      const how = s[name];
      if (id === BACK && (how === 'mined' || how === 'transparent')) return { txid: BACK, version: 5, height: 3_702_510, blockTime: Number(chain.time(1000n)) + 600, transparentInputs: 3, outputs: [{ address: REFUND, valueZat: 75_000n }] };
      if (how === 'down') throw new Error('rate limited');
      if (how === 'unknown') return null;
      if (how === 'garbage') return { txid: TXID, height: 'high' } as unknown as ZcashTxInfo;
      const waits = how === 'waiting';
      const blockTime = Number(chain.time(1000n)) + (how === 'after' ? 3 * 3600 : 0);
      return {
        txid: TXID, version: 5, height: waits ? null : 3_702_500, blockTime: waits || how === 'timeless' ? null : blockTime,
        transparentInputs: how === 'transparent' ? 2 : 0,
        outputs: [{ address: how === 'elsewhere' ? REFUND : DEPOSIT, valueZat: how === 'short' ? 5_000_000n : QUOTED }],
      };
    },
    url: (id) => `https://zcash.example/${name}/${id}`,
    // A transaction that pays the address nothing, or too little, cannot have brought the amount.
    coveringPaymentTo: async (to, amount) => (s[name] === 'elsewhere' || s[name] === 'short' ? null : completing(name, to, amount)),
  });
  const completing = (name: 'a' | 'b', to: string, amount: bigint): string => {
    if (to !== DEPOSIT || amount !== QUOTED || s[name] === 'down' || s.route === 'unlisted-first-unread' || (s.route === 'unlisted-first-by-one' && name === 'b')) throw new Error('rate limited');
    return s.route.endsWith('-not-first') ? other : TXID;
  };
  // Two nodes with one chain behind them. For one scene the second lies about the time of a block.
  const second = s.bnb === 'contradicted' ? { ...chain.bnb, getBlock: async (a: { blockTag?: string }) => { const b = await (chain.bnb.getBlock as (a: unknown) => Promise<{ timestamp: bigint }>)(a); return a.blockTag ? b : { ...b, timestamp: b.timestamp + 7200n }; } } : { ...chain.bnb };
  const session = createReceiptSession({
    link: encodeReceiptLink(ORIGIN, { terms: t, depositAddress: DEPOSIT, zcashTxid: TXID }, DEPLOYMENT),
    deployment: DEPLOYMENT,
    ports: { simulated: o.simulated ?? false, route, bnb: chain.bnb, bnbNodes: [{ operator: 'node one', read: chain.bnb }, { operator: 'node two', read: second as unknown as typeof chain.bnb }], zcash: [zcash('a'), zcash('b')], clock, page: fakePage().page },
  });
  await session.check();
  const snapshot = session.getSnapshot();
  if (snapshot.check.at !== 'done') throw new Error(`the check is ${snapshot.check.at}`);
  return { terms: t, snapshot, done: snapshot.check };
}

/** Every route against the pairs of Zcash answers, of BNB Chain and of the settlement that differ in what they lead to. */
export function* allScenes(): Generator<Scene> {
  for (const route of ROUTE) {
    for (const a of ZCASH) {
      for (const b of ZCASH) {
        // Away from the normal course one state of BNB Chain is enough to see what the Zcash answers do.
        const usual = a === 'mined' && b === 'mined';
        for (const bnb of usual ? BNB : (['full'] as const)) for (const settled of usual ? SETTLED : (['settled'] as const)) yield { route, a, b, bnb, settled };
      }
    }
  }
}
