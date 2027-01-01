// What a receipt asks: the sources of sources.ts, and BNB Chain at nodes of several operators, of which the library
// compares two. In a file of its own, so that the page of the payer does not bring it along.
import { BNB_NODES, bnbTransport } from '@zecpay/core';
import { createClient } from 'viem';
import { bsc } from 'viem/chains';
import type { SourcePorts } from '../ports.js';
import { readerOf } from '../reader.js';
import type { BrowserWindow } from './page.js';
import { sourcePorts } from './sources.js';

export function receiptPorts(win: BrowserWindow = window): Required<SourcePorts> {
  const bnbNodes = BNB_NODES.map(({ operator, urls }) => ({ operator, read: readerOf(createClient({ chain: bsc, transport: bnbTransport(urls), ccipRead: false })) }));
  return { ...sourcePorts(win), bnbNodes };
}
