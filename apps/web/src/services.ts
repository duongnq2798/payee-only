// The outside services of the app: the content security policy of every page and the table on the terms page are made
// from this one list. The words of the table are those of docs/TERMS.md section 8.
import { BLOCKCHAIR_ZCASH_TX_URL, BNB_NODES, BNB_RPC_ALTERNATES, BNB_RPC_URL, CHAINSAFE_LIGHTWALLETD_URL, ROUTE_BASE_URL, ZECBLOCK_API_URL } from '@zecpay/core';
import { BRIDGE } from '@payeeonly/session';
import type { ServiceName } from './pages.ts';

const origin = (url: string): string => new URL(url).origin;
const bnb = [BNB_RPC_URL, ...BNB_RPC_ALTERNATES].map(origin);

export const SERVICES: Record<ServiceName, readonly string[]> = {
  bnb,
  // A receipt compares the answers of two operators. These are the nodes that no other page asks.
  nodes: BNB_NODES.flatMap((n) => n.urls.map(origin)).filter((o) => !bnb.includes(o)),
  route: [origin(ROUTE_BASE_URL)],
  zecblock: [origin(ZECBLOCK_API_URL)],
  blockchair: [origin(BLOCKCHAIR_ZCASH_TX_URL)],
  chainsafe: [origin(CHAINSAFE_LIGHTWALLETD_URL)],
  near: [origin(BRIDGE.rpc)],
};
