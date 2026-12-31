// All real ports of the page of the payer, and nothing that only other pages ask: `browserPorts` brings along the wallet and
// the readings of BNB Chain for the payee and for a receipt.
import { RouteClient, payerZcashSources } from '@zecpay/core';
import type { PayPorts } from '../ports.js';
import { callsOf } from '../reader.js';
import { askFrom } from './ask.js';
import { bnbClient } from './bnb.js';
import { browserClock, browserPage, browserStore, browserTabs, type BrowserWindow } from './page.js';
import { payerPorts } from './payer.js';

export function payPorts(win: BrowserWindow = window): PayPorts {
  const ask = askFrom(win);
  return {
    simulated: false,
    ...payerPorts(win),
    route: new RouteClient({ fetch: ask }),
    // This page asks whether and when its transaction is seen. What proves a payment from its bytes is for a receipt.
    zcash: payerZcashSources(ask),
    bnb: callsOf(bnbClient()),
    store: browserStore(win),
    tabs: browserTabs(win),
    clock: browserClock(win),
    page: browserPage(win),
  };
}
