// Reads of BNB Chain over a client of viem, with the actions that the app and the library ask for and no others. A public
// client brings every action of viem into the page. One that is missing here is an error of the types: `Required` also
// asks for the two that the library can do without.
import type { BnbReader } from '@zecpay/core';
import type { Client } from 'viem';
import type { BnbCalls } from './ports.js';
import { getBlock, getBlockReceipts, getChainId, getCode, getLogs, getTransaction, getTransactionReceipt, readContract } from 'viem/actions';

/** For a page that only calls contracts: the actions of `readerOf` are a good part of what /pay may load. */
export const callsOf = (client: Client): BnbCalls => ({
  getChainId: () => getChainId(client),
  getCode: (a) => getCode(client, a),
  readContract: (a) => readContract(client, a),
});

export const readerOf = (client: Client): Required<BnbReader> => ({
  ...callsOf(client),
  getBlock: (a) => getBlock(client, a),
  getTransaction: (a) => getTransaction(client, a),
  getTransactionReceipt: (a) => getTransactionReceipt(client, a),
  getBlockReceipts: (a) => getBlockReceipts(client, a),
  // The types of its argument are too deep to be matched. The public client of viem has the same cast.
  getLogs: (a) => getLogs(client, a as any),
});
