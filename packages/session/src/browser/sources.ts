// What can say how a payment went. The page of the payer asks it, and a receipt.
import { RouteClient, browserZcashSources } from '@zecpay/core';
import type { SourcePorts } from '../ports.js';
import { askFrom } from './ask.js';
import type { BrowserWindow } from './page.js';

export function sourcePorts(win: BrowserWindow = window): SourcePorts {
  const ask = askFrom(win);
  return { route: new RouteClient({ fetch: ask }), zcash: browserZcashSources(ask) };
}
