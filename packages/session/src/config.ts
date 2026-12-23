// Every number the app decides by, in one place, each with its reason. A screen shows these values, never a copy of them.
import { parseUnits, type Address } from 'viem';
import { USDT_DECIMALS } from '@zecpay/core';

/** The pinned deployment. It comes from the app's own files, never from a link (docs/SPEC.md section 4). */
export interface Deployment {
  factory: Address;
  vaultImplementation: Address;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const LIMITS = {
  /**
   * The smallest request the app creates, in USDT base units. The smallest amount the route takes moves: on 2026-12-22 it
   * named a little more than 1 USDT. A link with a smaller amount is still paid when the route quotes it.
   */
  minRequest: parseUnits('1.5', USDT_DECIMALS),
  /**
   * The largest request the app creates or pays. The contracts are tested but not audited, and the route can hold a
   * payment for review: nobody should put more than this at risk through this app today.
   */
  maxRequest: parseUnits('500', USDT_DECIMALS),
  /** Expiry of a new request, from now: the shortest, the default and the longest the form offers, in seconds. */
  minExpirySeconds: 60 * 60,
  defaultExpirySeconds: 24 * 60 * 60,
  maxExpirySeconds: 90 * 24 * 60 * 60,

  /** Nothing is sent when less than this is left before the deadline: the route needs about 8 to 15 minutes. */
  minSendMarginMs: 30 * MINUTE,
  /** A payment goes on without a second question when the real quote asks at most this share of the amount on the screen. */
  priceMovePercent: 102n,
  /** The indicative quote on the screen is renewed at this age while the page is visible and the payer is active. */
  quoteRefreshMs: MINUTE,
  /** Without any act of the payer for this long, the quote is no longer renewed by itself. */
  quoteIdleMs: 10 * MINUTE,
  /** A real quote of this page load may be used again (after a decline) up to this age. */
  realQuoteMaxAgeMs: 10 * MINUTE,
  /** Clock of this computer against the time in the route's answer: a warning above, no payment above. */
  clockWarnMs: MINUTE,
  clockBlockMs: 5 * MINUTE,

  /** The approval window of Noir Wallet 2.3.0 closes by itself after this time (read from its source). */
  walletWindowMs: 2 * MINUTE,
  /** The wallet's page interface stops answering after 5 minutes; from here on the page says that the answer is overdue. */
  walletOverdueMs: 6 * MINUTE,
  /** After an unclear outcome: how long before the payer may conclude, with the wallet's Activity, that nothing was sent. */
  unclearWaitMs: 30 * MINUTE,

  /** How often the route and BNB Chain are read while a payment is under way, and for how long without a new press. */
  pollMs: 15_000,
  trackLimitMs: HOUR,
  /** How often another tab's payment is looked at, and how long a late answer of the wallet waits before it tries the tab lock again. */
  otherTabMs: 2000,
  /** A service that accepts a question and never answers must not hold a payment for ever: after this time it counts as silent. */
  answerWithinMs: 20_000,

  /** How often the payee's list is read again while it is on the screen. */
  bookRefreshMs: 20_000,
  /** A request that expired longer ago than this is no longer read by itself: the route ends every payment well before. */
  bookAfterExpiryMs: 24 * HOUR,
  /** The most invoices of one settle transaction, so that it stays far below the gas limit of a block. */
  settleBatchMax: 50,
  /** A receipt whose verdict can still change is checked again after this time; after the longer one when a service gave no answer. */
  receiptRepeatMs: 30_000,
  receiptRepeatUnavailableMs: 60_000,
} as const;

/**
 * Stands in front of the reference of every request made with simulated ports, and so in its terms and its invoice
 * address. Over real ports such a request is refused: a link copied out of a demonstration must not take real money (T5).
 */
export const SIMULATION_PREFIX = '[simulation] ';

/** What the keys of this browser's storage start with. A simulation keeps its data apart (T3). */
export const keyPrefix = (simulated: boolean): string => (simulated ? 'payeeonly.sim.v1.' : 'payeeonly.v1.');

/** The version of the terms of use the payer accepts before any quote is asked for (docs/SPEC.md section 8). */
export const TERMS_VERSION = '2026-12-23';

/** The route operator's own page for incidents and maintenance. Linked, never read by the page: it sends no CORS header. */
export const ROUTE_STATUS_PAGE = 'https://partners.near-intents.org/shield/status';

/** The wallet's own page in the Chrome Web Store. */
export const NOIR_INSTALL_PAGE = 'https://chromewebstore.google.com/detail/noir-wallet/mfoghjbpfanobmnoemoepenjjcmfpmdn';
