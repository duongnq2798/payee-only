// Where the receipt of a paid request is looked for: the public index of ZecBlock, and all that a receipt asks. In a file of
// its own: the list of the payee loads it, and the page of the payer after a press (P5).
import { ZECBLOCK_API_URL, isMainnetTransparentAddress } from '@zecpay/core';
import { LIMITS } from '../config.js';
import type { FinderPorts, ReceiptHint } from '../ports.js';
import { askFrom } from './ask.js';
import type { BrowserWindow } from './page.js';
import { receiptPorts } from './receipt.js';

/** The fields of an answer that are read. Each of them is a remote value. */
type Page = { swaps?: unknown; firstFunding?: unknown; transactions?: unknown } | null | undefined;
/** This field of every entry of a list that is read. */
const each = (list: unknown, field: string): unknown[] => (Array.isArray(list) ? list.map((x: Record<string, unknown> | null) => x?.[field]) : []);
const isTxid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

export function finderPorts(win: BrowserWindow = window): FinderPorts {
  const ask = askFrom(win);
  async function read(path: string): Promise<Page> {
    const answer = await ask(`${ZECBLOCK_API_URL}/${path}`);
    if (!answer.ok) throw new Error(`the index answered with HTTP ${answer.status}`);
    return ((await answer.json()) as { data?: Page } | null)?.data;
  }
  return {
    ...receiptPorts(win),
    async hints(invoiceAddress) {
      // Only this spelling is found: the one that the wallet of the payer sent. The search asks for each (src/receipt/find.ts).
      const found = await read(`crosschain/swaps?limit=${LIMITS.findCandidates}&period=all&status=SUCCESS&search=${invoiceAddress}`);
      if (!Array.isArray(found?.swaps)) throw new Error('the index answered with something else');
      const addresses = new Set(each(found.swaps, 'depositAddress').filter((a): a is string => typeof a === 'string' && isMainnetTransparentAddress(a)));
      const first: ReceiptHint[] = [];
      const more: ReceiptHint[] = [];
      for (const depositAddress of [...addresses].slice(0, LIMITS.findCandidates)) {
        const page = await read(`addresses/${depositAddress}`);
        // The first payment to an address is nearly always the one. The others hold dust and what the bridge took away, so they
        // come after the first ones of all: the swap of a stranger with much dust behind it must not take every place.
        const ids = [...each([page?.firstFunding], 'txid'), ...each(page?.transactions, 'txid')].filter(isTxid);
        [...new Set(ids)].forEach((zcashTxid, i) => (i === 0 ? first : more).push({ depositAddress, zcashTxid }));
      }
      return [...first, ...more].slice(0, LIMITS.findCandidates);
    },
  };
}
