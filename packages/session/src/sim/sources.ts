// The simulated public sources: two for Zcash transactions, and the history of an address.
import { SourceError, type AddressHistorySource, type HistoryOutcome, type RefundAddressAssessment, type ZcashSource } from '@zecpay/core';
import { addressHistory } from '../browser/index.js';
import type { SimulatedFault } from './control.js';
import { fundingOf } from './route.js';
import type { Sim } from './world.js';

/** The height of the simulated Zcash chain follows from the time: one block in 75 seconds. */
const heightAt = (at: number): number => Math.floor(at / 75_000);

export function simulatedZcash(sim: Sim): ZcashSource[] {
  const source = (letter: string, downWith: SimulatedFault[]): ZcashSource => {
    const name = `simulated source ${letter}`;
    return {
      name,
      operator: name,
      async getTx(txid) {
        sim.count('zcash');
        if (downWith.some((f) => sim.has(f))) throw new SourceError(name, 'does not answer');
        const p = sim.world().payments.find((x) => x.txid === txid);
        if (!p) return null;
        const mined = sim.now() >= p.minedAt;
        return {
          txid,
          version: 6,
          height: mined ? heightAt(p.minedAt) : null,
          blockTime: mined ? Math.floor(p.minedAt / 1000) : null,
          transparentInputs: 0,
          outputs: [{ address: p.to, valueZat: BigInt(p.zat) }],
        };
      },
    };
  };
  return [source('A', ['zcash-down']), source('B', ['zcash-down', 'zcash-second-down'])];
}

/** The refunds that have reached an address. They are public Zcash transactions, so an index knows them. */
const refundsTo = (sim: Sim, address: string): number => {
  const w = sim.world();
  return w.deposits.filter((d) => d.end === 'refunded' && d.quote.quoteRequest.refundTo === address && (fundingOf(w, d)?.doneAt ?? Infinity) <= sim.now()).length;
};

export function simulatedHistory(sim: Sim): (address: string) => Promise<RefundAddressAssessment> {
  const source: AddressHistorySource = {
    name: 'simulated address index',
    async lookup(address) {
      sim.count('history');
      const known = sim.has('history-found') ? 3 : refundsTo(sim, address);
      const outcome: HistoryOutcome = sim.has('history-unreadable') ? 'COULD_NOT_CHECK' : known > 0 ? 'HAS_HISTORY' : 'NO_HISTORY_SEEN';
      const txCount = outcome === 'COULD_NOT_CHECK' ? null : known;
      return { outcome, txCount, source: this.name, detail: 'simulated answer' };
    },
  };
  return (address) => addressHistory(address, { sources: [source] });
}
