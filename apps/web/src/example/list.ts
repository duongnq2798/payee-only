// The examples that the simulation offers where a page would be empty: a list with a request of every kind, and one paid
// request with its receipt. Made by the sessions, like everything else. The landing page needs none of it.
import { keyPrefix } from '@payeeonly/session';
import { parseUnits } from 'viem';
import type { SimulatedWorld } from '../ground/simulated.ts';
import { makeRequest, payRequest, settleRequests } from './example.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const usdt = (amount: string): bigint => parseUnits(amount, 18);

/**
 * Lets `work` happen in the past, and comes back to the present. Nothing of it stays but what was made: the terms are not
 * accepted in the name of a person who has not read them, and a bridge that stands still does so again.
 */
async function inThePast<T>(at: SimulatedWorld, before: number, work: () => Promise<T>): Promise<T> {
  const { ports, control } = at;
  const key = `${keyPrefix(true)}terms`;
  const accepted = ports.store.get(key);
  const still = control.faults().includes('bridge-still');
  const ahead = (): number => ports.clock.now() - Date.now();
  const present = ahead();
  control.clear('bridge-still');
  control.advance(-before);
  try {
    return await work();
  } finally {
    control.advance(present - ahead());
    if (still) control.set('bridge-still');
    if (accepted === null) ports.store.remove(key);
  }
}

/** A request, its payment, the settlement and the receipt link, all of a quarter of an hour ago. */
export const makeReceipt = (at: SimulatedWorld): Promise<string> => inThePast(at, 15 * MINUTE, async () => payRequest(at, await makeRequest(at)));

/** Seven requests as a payee would have them after a day: the newest is open, the oldest has expired. */
export const fillList = (at: SimulatedWorld): Promise<void> =>
  inThePast(at, 26 * HOUR, async () => {
    const { ports, control } = at;
    // On a full hour, as a person would set it.
    const expiry = (Math.floor(ports.clock.now() / HOUR) + 3) * (HOUR / 1000);
    await makeRequest(at, { reference: 'Translation, three pages', amount: '36', expiry });
    control.advance(2 * HOUR);
    const paid = await makeRequest(at, { reference: 'Logo, second draft', amount: '180' });
    await payRequest(at, paid, false);
    const over = await makeRequest(at, { reference: 'Domain for a year', amount: '14.90' });
    await payRequest(at, over, false);
    control.transfer(over.invoiceAddress, usdt('5.10'));
    await settleRequests(at, [paid, over]);
    control.advance(8 * HOUR);
    await makeRequest(at, { reference: '', amount: '25' });
    const part = await makeRequest(at, { reference: 'Workshop, two seats', amount: '120' });
    control.transfer(part.invoiceAddress, usdt('60'));
    await payRequest(at, await makeRequest(at, { reference: 'Hosting, fourth quarter', amount: '62.40' }), false);
    control.advance(12 * HOUR);
    await makeRequest(at);
  });
