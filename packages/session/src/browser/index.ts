// The real ports. Nothing here runs when the module loads: only `browserPorts()` touches the browser.
import { NoirZcashWalletAdapter } from '@rhea-finance/zcash-wallet-adapter/noir-wallet';
import { BNB_RPC_ALTERNATES, BNB_RPC_URL, RouteClient, assessRefundAddress, browserZcashSources, type AssessOptions, type RefundAddressAssessment } from '@zecpay/core';
import { bytesToHex, createPublicClient, fallback, http } from 'viem';
import { bsc } from 'viem/chains';
import { LIMITS } from '../config.js';
import type { Bnb, Ports } from '../ports.js';
import { announcedProviders, evmWallets } from './evm.js';
import { browserClock, browserPage, browserStore, browserTabs, type BrowserWindow } from './page.js';
import { noirWallet } from './wallet.js';

export type { BrowserWindow } from './page.js';

/** The port promises an outcome for every text; the library throws for one that is no address. */
export async function addressHistory(address: string, options: AssessOptions): Promise<RefundAddressAssessment> {
  try {
    return await assessRefundAddress(address, options);
  } catch {
    return { outcome: 'COULD_NOT_CHECK', hasHistory: null, txCount: null, source: null, answers: [] };
  }
}

export interface BrowserOptions {
  /** Default: the window of this page. */
  window?: BrowserWindow;
}

export function browserPorts(options: BrowserOptions = {}): Ports {
  const win = options.window ?? window;
  const ask: typeof fetch = (input, init) => win.fetch(input, { ...init, signal: AbortSignal.timeout(LIMITS.answerWithinMs) });
  // The default endpoint, then the alternates, in that order and without ranking: a read that fails on one goes to the next.
  const transport = fallback([BNB_RPC_URL, ...BNB_RPC_ALTERNATES].map((url) => http(url)), { rank: false });
  return {
    simulated: false,
    wallet: noirWallet(new NoirZcashWalletAdapter({ network: 'mainnet', window: win })),
    route: new RouteClient({ fetch: ask }),
    bnb: createPublicClient({ chain: bsc, transport }) as unknown as Bnb,
    evm: evmWallets(announcedProviders(win)),
    zcash: browserZcashSources(ask),
    history: (address) => addressHistory(address, { fetch: ask }),
    store: browserStore(win),
    tabs: browserTabs(win),
    clock: browserClock(win),
    page: browserPage(win),
    salt: () => bytesToHex(win.crypto.getRandomValues(new Uint8Array(32))),
  };
}
