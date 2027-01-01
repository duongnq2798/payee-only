// BNB Chain as the pages ask it.
import { BNB_RPC_ALTERNATES, BNB_RPC_URL } from '@zecpay/core';
import { createClient, fallback, http, type Client } from 'viem';
import { bsc } from 'viem/chains';
import { LIMITS } from '../config.js';

// Without `ccipRead: false` a contract call could make the page ask an address that the node names.

/** The default endpoint, then the alternates, in that order and without ranking: a read that fails on one goes to the next. */
export const bnbClient = (): Client => createClient({ chain: bsc, transport: fallback([BNB_RPC_URL, ...BNB_RPC_ALTERNATES].map((url) => http(url)), { rank: false }), ccipRead: false });

/**
 * One node of another operator than the default endpoint: publicnode.com, the last of the alternates (test/browser/bnb.test.ts).
 * It is asked once and in time, or not heard.
 */
export const secondClient = (): Client =>
  createClient({ chain: bsc, transport: http(BNB_RPC_ALTERNATES.at(-1), { timeout: LIMITS.sideAnswerMs, retryCount: 0 }), ccipRead: false });
