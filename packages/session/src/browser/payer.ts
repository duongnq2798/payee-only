// What only the page of the payer asks: Noir Wallet, the public history of an address, and the bridge that credits ZEC.
import { NoirZcashWalletAdapter } from '@rhea-finance/zcash-wallet-adapter/noir-wallet';
import type { PayerPorts } from '../ports.js';
import { askFrom } from './ask.js';
import { bridgePulse } from './bridge.js';
import { addressHistory } from './history.js';
import type { BrowserWindow } from './page.js';
import { noirWallet } from './wallet.js';

export function payerPorts(win: BrowserWindow = window): PayerPorts {
  const ask = askFrom(win);
  return {
    wallet: noirWallet(new NoirZcashWalletAdapter({ network: 'mainnet', window: win })),
    history: (address, upTo) => addressHistory(address, { fetch: ask }, upTo),
    bridge: bridgePulse(ask, () => Date.now()),
  };
}
