// The transactions of the seller: what each one does, in words, and what it needs. The page shows this before a wallet opens.
import { type Terms } from '@zecpay/core';
import { decodeFunctionData, formatEther, type Address, type PublicClient } from 'viem';
import { SALE, approveItem, deployItem, deploySale, handOver, openSale, revertReason, saleAbi, stageOf, takeBack, type Call, type Facts, type Stage } from './chain.ts';

export type ActionId = Extract<Stage, 'deploy-sale' | 'deploy-item' | 'approve' | 'open' | 'hand-over' | 'take-back'>;
export const ACTIONS: readonly ActionId[] = ['deploy-sale', 'deploy-item', 'approve', 'open', 'hand-over', 'take-back'];
export const isAction = (s: Stage): s is ActionId => (ACTIONS as readonly Stage[]).includes(s);

export const TITLES: Record<ActionId, string> = {
  'deploy-sale': 'Deploy the sale contract',
  'deploy-item': 'Deploy the collection with one item',
  approve: 'Allow the sale contract to take the item',
  open: 'Open the sale: the item is locked',
  'hand-over': 'Hand the item over to the buyer',
  'take-back': 'Take the item back',
};

/** What happens, and what follows from it. */
export function describe(id: ActionId, f: Facts, recipient: Address | null): string {
  switch (id) {
    case 'deploy-sale':
      return `Puts LockedSale on BNB Chain at ${SALE}. It has no owner and holds nothing. Anyone can use it afterwards.`;
    case 'deploy-item':
      return `Puts a collection with one NFT at ${f.item}. The NFT goes to your account ${f.seller}. It has no value.`;
    case 'approve':
      return `Allows the sale contract ${SALE} to take item 1, and only this item. The item stays with you until the next step.`;
    case 'open':
      return `The sale contract takes item 1. It gives the item to ${recipient ?? 'the buyer'} once 1.5 USDT were paid for this request. You cannot cancel: without a payment you get the item back 3 days after the expiry.`;
    case 'hand-over':
      return `The sale contract reads the record of the payment, settles the 1.5 USDT to you if nobody did, and gives item 1 to ${f.sale?.recipient ?? 'the buyer'}.`;
    case 'take-back':
      return `The price did not arrive. The sale contract gives item 1 back to ${f.seller}.`;
  }
}

/** The chain shows the work of this transaction. An answer of a node that lags behind never does. */
export function isDone(id: ActionId, f: Facts): boolean {
  const opened = f.sale !== null;
  switch (id) {
    case 'deploy-sale':
      return f.saleThere;
    case 'deploy-item':
      return f.itemThere;
    case 'approve':
      return f.approved || opened;
    case 'open':
      return opened;
    case 'hand-over':
    case 'take-back':
      return f.sale !== null && !f.sale.open;
  }
}

/** Null when the chain is not at this step. */
export function callFor(id: ActionId, f: Facts, n: number, open: { terms: Terms; recipient: Address } | null): Call | null {
  if (stageOf(f) !== id) return null;
  if (id === 'deploy-sale') return deploySale();
  if (id === 'deploy-item') return deployItem(f.seller, n);
  if (id === 'approve') return approveItem(f.item);
  if (id === 'open') return open && openSale(f.item, open.recipient, open.terms);
  if (!f.sale) return null;
  return id === 'hand-over' ? handOver(f.sale.id) : takeBack(f.sale.id);
}

export interface Cost {
  gas: bigint;
  gasPrice: bigint;
  /** At the gas price of now, and at 1 gwei, which a wallet may propose. */
  bnb: string;
  bnbAtOneGwei: string;
  enough: boolean;
}

/** Runs the transaction at the node without sending it. Throws with the reason when it would fail: then no wallet is opened. */
export async function costOf(client: PublicClient, account: Address, call: Call): Promise<Cost> {
  try {
    if (call.to === SALE) {
      const { functionName, args } = decodeFunctionData({ abi: saleAbi, data: call.data });
      await client.simulateContract({ account, address: SALE, abi: saleAbi, functionName, args } as Parameters<PublicClient['simulateContract']>[0]);
    }
    const [gas, gasPrice, balance] = await Promise.all([client.estimateGas({ account, ...call }), client.getGasPrice(), client.getBalance({ address: account })]);
    return { gas, gasPrice, bnb: formatEther(gas * gasPrice), bnbAtOneGwei: formatEther(gas * 1_000_000_000n), enough: balance >= gas * gasPrice };
  } catch (e) {
    const why = revertReason(e);
    throw why ? new Refused(`${why}; nothing was sent`) : e;
  }
}
/** The words of this error are ours. */
export class Refused extends Error {}
