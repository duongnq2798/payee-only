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
   * The smallest request the app creates, in USDT base units. The smallest amount the route takes moves with the price of
   * ZEC and lay well below this one. A link with a smaller amount is still paid when the route quotes it.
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

  /** Nothing is sent when less than this is left before the deadline: our own payments took one to three minutes, and a payer should allow 15. */
  minSendMarginMs: 30 * MINUTE,
  /** Another wallet is offered only for amounts in whole steps of this, in USDT base units: an older public source of one rounds the rest away without showing it. */
  otherAmountStep: parseUnits('0.01', USDT_DECIMALS),
  /** A payment goes on without a second question when the real quote asks at most this share of the amount on the screen. */
  priceMovePercent: 102n,
  /** "More has arrived than was asked for" is said from this difference on, in USDT base units: anybody can send dust to the address of a request. */
  differenceShown: parseUnits('0.01', USDT_DECIMALS),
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
  /**
   * After an unclear outcome: how long after the wallet was asked, or a transaction id was named, the payer may conclude,
   * with the wallet's Activity, that nothing was sent. By then a transaction that nobody has seen cannot be mined any more:
   * Noir Wallet 2.3.0 lets one expire at most 40 blocks after it was built (5, and up to 35 by which the wallet lags),
   * which is about 17 minutes.
   */
  unclearWaitMs: 30 * MINUTE,
  /** The same for a wallet of any other version or without one: the makers of Noir Wallet have proposed 120 blocks, so up to 155, about 65 minutes. */
  unclearWaitOtherMs: 90 * MINUTE,
  /** The same after the wallet itself said that it did not send: time for public data to show a payment that went out all the same. */
  notSentWaitMs: 5 * MINUTE,
  /** A source that has shown a transaction and then does not know it changes nothing on the screen for this long: its servers do not all know the same. */
  zcashMissMs: 3 * MINUTE,

  /** How often the route and BNB Chain are read while a payment is under way, and for how long without a new press. Time that the computer slept does not count. */
  pollMs: 15_000,
  trackLimitMs: HOUR,
  /** How often another tab's payment is looked at, and how long a late answer of the wallet waits before it tries the tab lock again. */
  otherTabMs: 2000,
  /** A service that accepts a question and never answers must not hold a payment for ever: after this time it counts as silent. */
  answerWithinMs: 20_000,
  /** What only adds to a decision (the price outside the route, the second node of BNB Chain) holds up a press for this long at most. */
  sideAnswerMs: 5_000,
  /** An answer that no public history of the refund address was seen counts for this long. After that the address is looked up again before the wallet is asked. */
  historyMaxAgeMs: 10 * MINUTE,
  /** The search for the receipt of a paid request: so often, for so long, and so many candidates in each round, for both spellings of the address together. The index knew our four payments 4 to 8 minutes after the quote. */
  findAgainMs: MINUTE,
  findForMs: 10 * MINUTE,
  findCandidates: 5,

  /**
   * The bridge counts as standing still when it recorded nothing for this long. In 26 hours of public data its longest
   * pause without a known trouble was 8 minutes (spikes/08-bridge-pulse).
   */
  bridgeQuietMs: 15 * MINUTE,
  /** The wallet is asked only when the last look at the bridge is at most this old, or was made during the press (M13). */
  bridgeMaxAgeMs: 2 * MINUTE,
  /** A look that found the bridge standing still, or got no answer, is made again after this time. */
  bridgeAgainMs: MINUTE,
  /** The same while the bridge stands still and the payer only waits, for longer than quoteIdleMs: the page tells when it moves again. */
  bridgeWaitMs: 5 * MINUTE,
  /** A look that takes longer than this has no answer: the first answer took 2 to 7 seconds, and a press waits for it. */
  bridgeAnswerMs: 10_000,
  /** From this long after the wallet was asked, the bridge matters to the payment: deposits were recorded within about 4 minutes of their block. */
  bridgeTrackAfterMs: 5 * MINUTE,

  /** Shielded funds can be spent after a few blocks: how often the wallet is asked for its balance until then, and for
   *  how long. A transaction of the wallet that is in no block after about 2 minutes never will be, so a longer wait helps nobody. */
  shieldAgainMs: 10_000,
  shieldWaitMs: 10 * MINUTE,

  /** How often the payee's list is read again while it is on the screen. */
  bookRefreshMs: 20_000,
  /** A request that expired longer ago than this is no longer read by itself: the route ends every payment well before. */
  bookAfterExpiryMs: 24 * HOUR,
  /** The most invoices of one settle transaction. BNB Chain allows 2^24 = 16,777,216 gas for one transaction (BEP-652, since
   *  2026-04-28); 50 first settles of USDT need about 6.75 million (contracts/test/ForkBnb.t.sol). */
  settleBatchMax: 50,
  /** A receipt whose verdict can still change is checked again after this time; after the longer one when a service gave no answer. */
  receiptRepeatMs: 30_000,
  receiptRepeatUnavailableMs: 60_000,
  /** A block of BNB Chain is final about a second after it was made (1 to 3 blocks of 0.45 s on 2026-12-31): a receipt that waits only for that is checked again soon. */
  receiptRepeatFinalMs: 3_000,
  /** A node can stay behind for minutes: after three such pauses comes this one, and then receiptRepeatMs each time. */
  receiptRepeatFinalLaterMs: 10_000,
} as const;

/**
 * The price of ZEC outside the route: the average of the last 30 minutes in the three pools of ZEC (the Binance-Peg token)
 * against USDT on BNB Chain that held enough on 2026-12-31, in USDT: 1,132,000, 178,000 and 99,000 besides their ZEC. In each
 * of them ZEC is the first token. `least`: so many must answer, and their median counts. The route cost 1.56 to 2.22 percent
 * more than the market for 1.5 to 5,000 USDT when it was measured, so a payer is asked from `askPercent` on.
 */
export const MARKET = {
  /** Uniswap v3 with a fee of 0.3 percent, PancakeSwap v3 with 0.25 and with 0.05. */
  pools: ['0x4d1b90273d5B0Ea98101154D73A6C7D7A19884DB', '0x6fAE7301f1B7c0ab83d69A855447491F2B585876', '0x6701B287c8170D6c290C6f4Ef426782bD61Ae310'],
  seconds: 1800,
  least: 2,
  askPercent: 105,
} as const satisfies { pools: readonly Address[]; seconds: number; least: number; askPercent: number };

/**
 * Where the pulse of the bridge that credits ZEC is read: every deposit and every withdrawal changes the supply of its
 * token on NEAR. `blocks` lie between the two blocks that are compared: 1600 NEAR blocks were 15.3 minutes on 2026-12-23.
 */
export const BRIDGE = { rpc: 'https://near.api.pocket.network', token: 'zec.omft.near', blocks: 1600 } as const;

/**
 * A block of the Zcash chain and its time, and how the height goes on from there: a block every 25 seconds since the
 * network upgrade of 2026-11-05 (24.95 seconds were measured over 8,642 blocks up to this one). An index of addresses that has not
 * come this far says nothing about a payment of now. `drift` and `slack` (blocks) keep an index that is up to date from
 * being called old when blocks come a little slower. So the bound gets looser with time, by about a quarter of an hour a
 * day: set the block anew with a release.
 */
export const ZCASH_CHAIN = { height: 3_702_219, time: 1_797_908_358_000, blockMs: 25_000, drift: 0.01, slack: 100 } as const;

/**
 * Stands in front of the reference of every request made with simulated ports, and so in its terms and its invoice
 * address. Over real ports such a request is refused: a link copied out of a demonstration must not take real money (T5).
 */
export const SIMULATION_PREFIX = '[simulation] ';

/**
 * The key with which the simulated route signs its quotes. Its other half is public (src/sim/route.ts), so it shows nothing:
 * only the simulated ports take it, and over real ports a quote with such a signature is refused (M14).
 */
export const SIMULATED_ROUTE_KEY = 'ed25519:9qZs8vomHGktxi1c7HcjW5nqH1aRrrXWp76aiRysXZmR';

/** What the keys of this browser's storage start with. A simulation keeps its data apart (T3). */
export const keyPrefix = (simulated: boolean): string => (simulated ? 'payeeonly.sim.v1.' : 'payeeonly.v1.');

/** The version of the terms of use the payer accepts before any quote is asked for (docs/SPEC.md section 8). */
export const TERMS_VERSION = '2027-01-01';

/** The route operator's own page for incidents and maintenance. Linked, never read by the page: it sends no CORS header. */
export const ROUTE_STATUS_PAGE = 'https://partners.near-intents.org/shield/status';

/** The wallet's own page in the Chrome Web Store. */
export const NOIR_INSTALL_PAGE = 'https://chromewebstore.google.com/detail/noir-wallet/mfoghjbpfanobmnoemoepenjjcmfpmdn';
