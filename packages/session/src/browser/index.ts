// The real ports that every page needs. What only some pages ask lies in files of its own, so that no other page brings
// that code along: the route and the Zcash sources in sources.ts, the wallet of the payer and what goes with it in
// payer.ts; pay.ts puts together what /pay needs. Nothing runs when one of them loads: only their functions touch the browser.
import { bytesToHex } from 'viem';
import { waitForTransactionReceipt } from 'viem/actions';
import type { BasePorts } from '../ports.js';
import { readerOf } from '../reader.js';
import { bnbClient } from './bnb.js';
import { announcedProviders, evmWallets } from './evm.js';
import { browserClock, browserPage, browserStore, browserTabs, type BrowserWindow } from './page.js';

export type { BrowserWindow } from './page.js';

export function browserPorts(win: BrowserWindow = window): BasePorts {
  const client = bnbClient();
  return {
    simulated: false,
    bnb: { ...readerOf(client), waitForTransactionReceipt: (a) => waitForTransactionReceipt(client, a) },
    evm: evmWallets(announcedProviders(win)),
    store: browserStore(win),
    tabs: browserTabs(win),
    clock: browserClock(win),
    page: browserPage(win),
    salt: () => bytesToHex(win.crypto.getRandomValues(new Uint8Array(32))),
  };
}
