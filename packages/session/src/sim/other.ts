// A simulated Zcash wallet that no page can reach, such as one on a phone: it takes a quote of its own and pays.
import { ASSET_ID_USDT_BNB, ASSET_ID_ZEC, QUOTE_SLIPPAGE_BPS } from '@zecpay/core';
import { sendZec, simulatedRoute, type RouteSettings } from './route.js';
import { namedAddress, type Sim } from './world.js';

const REFUND_TO = namedAddress('t1SimuLatedotherWaLLet');
const DEADLINE_MS = 2 * 60 * 60_000;

export function otherWallet(sim: Sim, settings: RouteSettings): (request?: { usdt?: bigint }) => Promise<boolean> {
  // It has a connection of its own: what it asks is no question of the page, and who changes the quotes of the page does not reach it.
  const route = simulatedRoute({ ...sim, count: () => {}, has: (f) => !f.startsWith('quote-') && sim.has(f) }, settings);
  return async ({ usdt } = {}) => {
    const amount = usdt ?? sim.open?.amount ?? 0n;
    if (!sim.open || amount <= 0n) return false;
    try {
      const { quote } = await route.quote({
        dry: false,
        swapType: 'EXACT_OUTPUT',
        slippageTolerance: QUOTE_SLIPPAGE_BPS,
        originAsset: ASSET_ID_ZEC,
        depositType: 'ORIGIN_CHAIN',
        destinationAsset: ASSET_ID_USDT_BNB,
        amount: amount.toString(),
        refundTo: REFUND_TO,
        refundType: 'ORIGIN_CHAIN',
        recipient: sim.open.address,
        recipientType: 'DESTINATION_CHAIN',
        deadline: new Date(sim.now() + DEADLINE_MS).toISOString(),
        depositMode: 'SIMPLE',
      });
      sendZec(sim, quote.depositAddress as string, BigInt(quote.amountIn), settings.speed);
      return true;
    } catch {
      return false;
    }
  };
}
