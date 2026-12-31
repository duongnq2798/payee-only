// What only the page of the payer asks: Noir Wallet, the public history of an address, the bridge that credits ZEC, the
// signature of the route and a second node of BNB Chain.
import { NoirZcashWalletAdapter } from '@rhea-finance/zcash-wallet-adapter/noir-wallet';
import { checkQuoteSignature } from '@zecpay/core';
import type { PayerPorts } from '../ports.js';
import { callsOf } from '../reader.js';
import { askFrom } from './ask.js';
import { secondClient } from './bnb.js';
import { bridgePulse } from './bridge.js';
import { addressHistory } from './history.js';
import type { BrowserWindow } from './page.js';
import { noirWallet } from './wallet.js';

export function payerPorts(win: BrowserWindow = window): PayerPorts {
  const ask = askFrom(win);
  const adapter = new NoirZcashWalletAdapter({ network: 'mainnet', window: win });
  return {
    wallet: noirWallet(adapter, () => (win as { noirwallet?: { version?: unknown } }).noirwallet?.version),
    history: (address, upTo) => addressHistory(address, { fetch: ask }, upTo),
    bridge: bridgePulse(ask, () => Date.now()),
    // Without a list of keys: only those of the route count here (M14).
    quoteSignature: (answer) => checkQuoteSignature(answer),
    secondNode: callsOf(secondClient()),
  };
}
