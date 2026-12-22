// Read endpoints of BNB Chain (SPEC section 3): the default, then the alternates, in that order, without ranking.
import { BNB_RPC_ALTERNATES, BNB_RPC_URL } from '@zecpay/core';
import { fallback, http } from 'viem';

export const RPC_URLS: readonly string[] = [BNB_RPC_URL, ...BNB_RPC_ALTERNATES];

/** A read that fails on one endpoint is retried on the next. */
export const readTransport = (urls: readonly string[] = RPC_URLS) => fallback(urls.map((u) => http(u)), { rank: false });
