// How new an index of the Zcash chain has to be before its "nothing" counts (docs/SESSION.md section 5.5).
import { ZCASH_INDEX_HEIGHT_FLOOR } from '@zecpay/core';
import { describe, expect, test } from 'vitest';
import { browserPorts, zcashHeightAt } from '../../src/browser/index.js';
import { ZCASH_CHAIN } from '../../src/config.js';
import { tAddress } from '../pay/world.js';
import { fakeLocalStorage, fakeWindow } from './fakes.js';

const DAY = 24 * 60 * 60_000;
const address = tAddress(7);

/** The history port of the browser. The first index has nothing for the address and ends at this height, the second one is away. */
function portWith(indexedHeight: number) {
  const fetch = async (url: string): Promise<Response> => {
    if (!url.includes('zecblock')) throw new Error('synthetic: offline');
    const data = { address, type: 'transparent', txCount: 0, transactions: [], totalReceived: 0, balance: 0 };
    return new Response(JSON.stringify({ data, meta: { network: 'mainnet', indexedHeight } }));
  };
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  return browserPorts({ window: fakeWindow({ fetch, crypto: globalThis.crypto, localStorage: fakeLocalStorage(), navigator: {}, location: { origin: 'https://pay.example' }, document }) });
}

describe('T2 "nothing" out of an index that ends before the payment', () => {
  const at = ZCASH_CHAIN.time + 14 * DAY;
  test.each([[0, 'NO_HISTORY_SEEN'], [-1, 'COULD_NOT_CHECK']])('%i blocks away from what it must have reached: %s', async (more, outcome) => {
    expect((await portWith(zcashHeightAt(at) + more).history(address, at)).outcome).toBe(outcome);
  });
  test('without a time the floor of the library is enough, as for the address of the payer', async () => {
    expect((await portWith(ZCASH_INDEX_HEIGHT_FLOOR + 1).history(address)).outcome).toBe('NO_HISTORY_SEEN');
    expect((await portWith(ZCASH_INDEX_HEIGHT_FLOOR + 1).history(address, at)).outcome).toBe('COULD_NOT_CHECK');
  });
});

describe('the height that is asked for', () => {
  test('is never above the chain while the blocks come up to one percent slower than measured, and follows it closely', () => {
    for (const days of [0, 1, 14, 90, 365]) {
      const real = ZCASH_CHAIN.height + Math.floor((days * DAY) / (ZCASH_CHAIN.blockMs * 1.01));
      const asked = zcashHeightAt(ZCASH_CHAIN.time + days * DAY);
      expect(asked).toBeLessThanOrEqual(real);
      // How far the index may hang behind: less than an hour at first, and a quarter of an hour more with every day.
      expect((ZCASH_CHAIN.height + (days * DAY) / ZCASH_CHAIN.blockMs - asked) * ZCASH_CHAIN.blockMs).toBeLessThanOrEqual((60 + 15 * days) * 60_000);
    }
  });
  test('is the floor of the library at least, also for a clock that is wrong', () => {
    expect([0, ZCASH_CHAIN.time - 365 * DAY].map(zcashHeightAt)).toEqual([ZCASH_INDEX_HEIGHT_FLOOR, ZCASH_INDEX_HEIGHT_FLOOR]);
  });
});
