// Beside the route and not in it: a page that only shows an amount does not load the client of the route for it.
import { formatUnits } from 'viem';
import { ZEC_DECIMALS } from './constants.js';
import { RouteError } from './errors.js';

/**
 * The ZEC amount string for the wallet, made locally from the integer amount: up to 8 decimals, no trailing zeros,
 * no exponent ("4321005" zatoshi gives "0.04321005"). Never pass the route's own formatted string to a wallet.
 */
export function formatZatoshi(zatoshi: bigint): string {
  if (typeof zatoshi !== 'bigint' || zatoshi < 0n) throw new RouteError('BAD_INPUT', 'zatoshi must be a non-negative bigint');
  return formatUnits(zatoshi, ZEC_DECIMALS);
}
