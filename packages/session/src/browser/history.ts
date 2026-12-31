// The public history of a transparent address, as the port promises it.
import { ZCASH_INDEX_HEIGHT_FLOOR, assessRefundAddress, type AssessOptions, type RefundAddressAssessment } from '@zecpay/core';
import { ZCASH_CHAIN } from '../config.js';

/** The height that an index of the Zcash chain which is up to date has reached at this time, at least. */
export function zcashHeightAt(time: number): number {
  const { height, time: then, blockMs, drift, slack } = ZCASH_CHAIN;
  return Math.max(ZCASH_INDEX_HEIGHT_FLOOR, height + Math.floor(((time - then) / blockMs) * (1 - drift)) - slack);
}

/** The port promises an outcome for every text; the library throws for one that is no address. `upTo` as in the port. */
export async function addressHistory(address: string, options: AssessOptions, upTo?: number): Promise<RefundAddressAssessment> {
  return orCouldNotCheck(assessRefundAddress(address, upTo === undefined ? options : { ...options, minIndexedHeight: zcashHeightAt(upTo) }));
}
export const orCouldNotCheck = (asked: Promise<RefundAddressAssessment>): Promise<RefundAddressAssessment> =>
  asked.catch(() => ({ outcome: 'COULD_NOT_CHECK', hasHistory: null, txCount: null, source: null, answers: [] }));
