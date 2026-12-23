// The real ports that every page needs. What only some pages ask lies in files of its own, so that no other page brings
// that code along: the route and the Zcash sources in sources.ts, the wallet of the payer and what goes with it in
// payer.ts. Nothing runs when one of them loads: only their functions touch the browser.
import { BNB_RPC_ALTERNATES, BNB_RPC_URL } from '@zecpay/core';
import { bytesToHex, createPublicClient, fallback, http } from 'viem';
import { bsc } from 'viem/chains';
import type { BasePorts, Bnb } from '../ports.js';
import { announcedProviders, evmWallets } from './evm.js';
import { browserClock, browserPage, browserStore, browserTabs, type BrowserWindow } from './page.js';

export type { BrowserWindow } from './page.js';

export function browserPorts(win: BrowserWindow = window): BasePorts {
  // The default endpoint, then the alternates, in that order and without ranking: a read that fails on one goes to the next.
  const transport = fallback([BNB_RPC_URL, ...BNB_RPC_ALTERNATES].map((url) => http(url)), { rank: false });
  return {
    simulated: false,
    bnb: createPublicClient({ chain: bsc, transport }) as unknown as Bnb,
    evm: evmWallets(announcedProviders(win)),
    store: browserStore(win),
    tabs: browserTabs(win),
    clock: browserClock(win),
    page: browserPage(win),
    salt: () => bytesToHex(win.crypto.getRandomValues(new Uint8Array(32))),
  };
}
