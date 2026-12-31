// Every text of the payer's side, keyed by the code of its note (docs/SESSION.md section 10): what happened first, then
// what to do. "Nothing was sent" stands only where it is certain. A remote value reaches a text cut and written out.
import { MAX_REFERENCE_BYTES, type TermsErrorCode } from '@zecpay/core';
import { LIMITS } from './config.js';
import { inUsdt, shortHex, withoutStop } from './format.js';
import type { Note, PayView, RefusalKind } from './types.js';

const min = (ms: number): string => (ms === 60_000 ? '1 minute' : `${ms / 60_000} minutes`);
const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
/** Rounded down: a stand-still must not look longer than it is. It is one from LIMITS.bridgeQuietMs on. */
export function forAtLeast(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const parts = [minutes >= 60 ? count(Math.floor(minutes / 60), 'hour') : '', minutes % 60 > 0 ? count(minutes % 60, 'minute') : ''];
  return `for at least ${parts.filter((p) => p !== '').join(' and ')}`;
}
const most = inUsdt(LIMITS.maxRequest);

export const TEXTS = {
  // ---- Storage ----
  STORAGE_UNREADABLE: () =>
    'What this browser stored about this payment cannot be read, so nothing can be paid from here. Look in your wallet whether you already paid. If you did not, open the link in another browser.',
  STORAGE_OFF: () => 'This browser does not keep data for this site, so nothing can be paid from here. Allow this site to store data, then try again.',
  TABS_OFF: () =>
    'This browser cannot keep two tabs from paying the same request twice, so nothing can be paid from here. Use an up-to-date browser, and open this page at an address that begins with https.',
  STORAGE_WRITE: () => 'This browser could not store the payment, so the wallet was not asked. Nothing was sent. Allow this site to store data, then try again.',
  STORAGE_COPY: () => 'The transaction id of this payment is known, but this browser could not store it. Copy the receipt link now and keep it.',
  STORAGE_CHANGE: () => 'This browser could not store the last change of this payment. Allow this site to store data, then try again.',

  // ---- Why Pay is off ----
  LINK: () => 'This link cannot be used, so there is nothing to pay. Ask the payee for a new link.',
  CHAIN_CHECKING: () => 'This request is being checked on BNB Chain. That takes a few seconds.',
  CHAIN_UNREAD: () => 'BNB Chain could not be read, so it is not known whether this request is already paid. Try again.',
  NO_FACTORY: () => 'The contract of this app was not found on BNB Chain, so this request cannot be paid. Send nothing to its address, and tell the payee.',
  PAYEE_FLAGGED: () => 'The address of the payee is on a sanctions list, so this app does not pay it. Send nothing to this request.',
  ALREADY_PAID: () => 'The full amount of this request has already arrived. There is nothing left to pay.',
  /** The node that this page shows says "not paid", and a node of another operator says "paid". */
  NODES_DIFFER: () =>
    'Two nodes of BNB Chain say different things about this request: one says that the full amount has arrived, the other one that it has not. Nothing was sent. Try again in a minute, or ask the payee.',
  ABOVE_LIMIT: () => `This request asks for more than ${most}, the most that can be paid here. Ask the payee for smaller requests.`,
  SIMULATED_REQUEST: () => 'This request was made in a simulation, so there is nothing to pay. Ask the payee for a real one.',
  EXPIRED: () => 'This request has expired. Ask the payee for a new one.',
  TIME_SHORT: () => `Less than ${min(LIMITS.minSendMarginMs)} are left before this request expires, and a payment could arrive too late. Ask the payee for a new one.`,
  TERMS: () => 'Accept the terms of use first. The exact amount in ZEC is asked for after that.',
  WALLET_LOOKING: () => 'Noir Wallet is being looked for in this browser.',
  WALLET_ABSENT: () => 'Noir Wallet was not found in this browser. Install it, then try again.',
  WALLET_CONNECT: () => 'Noir Wallet is locked or not connected to this page. Unlock it, then connect it.',
  WALLET_NETWORK: () => 'Noir Wallet is not on Zcash mainnet. Change its network, then connect it again.',
  REFUND_OWN: () => 'A refund would go to the address you typed. Confirm that this address is your own.',
  HISTORY_ASKING: () => 'The public history of the refund address is being looked up.',
  HISTORY_ACCEPT: (known: boolean) =>
    known
      ? 'The refund address already has a public history, and this payment will be linked to it. Accept that, or use another address of your own.'
      : 'The public history of the refund address could not be checked. Accept that it may have one, or use another address of your own.',
  QUOTE_ASKING: () => 'The amount in ZEC is being asked for.',
  QUOTE_REFUSED: (why: string) => why,
  QUOTE_NONE: () => 'There is no amount in ZEC yet. It appears when the steps before it are done.',
  CLOCK: () => `The clock of this computer is off by more than ${min(LIMITS.clockBlockMs)}, so no deadline can be trusted. Set the clock, then ask for the amount again.`,
  CLOCK_WARN: () => `The clock of this computer is off by more than ${min(LIMITS.clockWarnMs)}. Set it before you pay.`,
  BRIDGE_STILL: (since: string) =>
    `The bridge that credits ZEC has recorded nothing ${since}. It is not known when, or whether, a payment made now would arrive. Wait until the bridge moves again, or confirm that you want to pay all the same.`,
  /** `earlier`: a transaction id is known for a payment that was given up. */
  OTHER_TAB: (earlier: boolean) =>
    earlier
      ? 'Another tab of this browser is at the wallet for this request, although a payment you gave up before has a transaction id. Decline the new payment there.'
      : 'Another tab of this browser is at the wallet for this request. Finish the payment there.',
  NOT_NOW: (endedUnpaid: boolean, earlier: boolean) =>
    !endedUnpaid ? 'Your wallet was already asked to pay this request. Follow that payment first.'
    : earlier ? 'This payment came to its end without reaching the payee. Remove it here: the payment you gave up before is followed after that.'
    : 'This payment came to its end without reaching the payee. Remove it here, then you can pay again.',
  /** M16. `said`: the payer said that the other wallet has sent it. */
  OTHER_WALLET: (said: boolean) =>
    said
      ? 'You said that you paid this request from another wallet, so Noir Wallet is not asked for it. If you sent nothing from there, take that back first.'
      : 'This page shows how to pay from another wallet. Close that part to go back to Noir Wallet.',
  // ---- Why another wallet is not offered (5.11), besides the reasons above ----
  OTHER_DECIMALS: () =>
    'The amount of this request has more than two decimals, and another wallet may round it without showing that. Pay with Noir Wallet, or ask the payee for a request with at most two decimals.',
  OTHER_PART: () =>
    'A part of this amount has already arrived. Another wallet would send the full amount on top of it, and what is too much does not come back by itself. Ask the payee what to do.',
  OTHER_PREPARING: () => 'This page is preparing a payment with Noir Wallet. Finish that first.',
  WALLET_BUSY: () => 'Your wallet still has an earlier request of this page. Answer or decline it there, then try again.',

  // ---- How a press ended without a payment ----
  DEPOSIT_USED: () => 'The route offered a deposit address that this browser already used for a payment. Nothing was sent. Try again in a minute.',
  QUOTE_UNUSABLE: () => 'The offer of the route no longer fits this request. Nothing was sent. Press Pay again for a new one.',
  QUOTE_TIME: () => `The offer of the route ends in less than ${min(LIMITS.minSendMarginMs)}. Nothing was sent. Press Pay again for a new one.`,
  /** `tooOld`: the browser has no Ed25519 (Chrome has it from version 137 on). */
  QUOTE_SIGNATURE: (tooOld: boolean) =>
    `The signature of the route could not be checked, so nothing was sent. ${tooOld ? 'This browser is too old for this check. Update it, then press Pay again.' : 'Something between this page and the route may have changed its answer. Try again in a minute, or use another internet connection.'}`,
  PRICE_MOVED: () => 'The price moved by more than 10 percent. Nothing was sent. Look at the new amount, then press Pay again.',
  NOT_ENOUGH: () => 'The wallet cannot send this amount from shielded funds now. Nothing was sent. Add or shield ZEC, or wait until the wallet has finished syncing.',
  ROUTE_UNREAD: () =>
    'It is not known whether the payment you gave up went out, because that could not be checked now. So the wallet was not asked again. Try again in a minute. Before you pay a new request of this payee, make sure in your wallet that the first payment did not go out, or the payee is paid twice.',
  WALLET_LOCKED: () => 'Noir Wallet is locked or no longer connected to this page. Nothing was sent. Unlock it, connect it, then press Pay again.',
  ACCOUNT_CHANGED: () => 'The wallet now uses another account. Nothing was sent. Look at the refund address, then press Pay again.',
  DECLINED: () => 'The wallet says that the payment was declined, or that its window closed without an answer. Nothing was sent. You can press Pay again.',
  GAVE_UP: () =>
    'You gave up the first payment. A new payment goes to a new deposit address. Do not send the first one again from your wallet: if it still goes out, the payee is paid twice.',
  UNEXPECTED: () => 'Something went wrong before the wallet was asked. Nothing was sent. Reload the page, then try again.',

  // ---- A payment from another wallet ----
  OTHER_UNSAVED: () => 'This browser could not store that you paid from another wallet. Keep this page open, and do not pay with Noir Wallet as well. The page goes on trying to store it.',
  OTHER_LOCK: () =>
    'Another tab of this browser is working on this request, so it is not stored yet that you paid from another wallet. Keep this page open, and do not pay with Noir Wallet as well. It is stored as soon as that tab is done.',
  /** The record holds a payment of Noir Wallet that did not end. */
  OTHER_PAYMENT: () => 'Noir Wallet was already asked to pay this request, so what you said is not stored yet. Keep this page open, and follow that payment first. If both payments arrive, the payee is paid twice.',
  OTHER_UNREADABLE: () => 'What this browser stored about a payment from another wallet cannot be read, so it counts as sent. If you sent nothing from there, you can take it back.',
  OTHER_ARRIVED: () => 'The full amount of this request has arrived, so nothing was taken back. Do not pay again.',
  OTHER_UNCHECKED: () => 'BNB Chain could not be read, so it is not known whether the amount has arrived. Nothing was taken back. Try again in a minute.',
  /** A node of another operator says "arrived", and the one that this page shows does not. */
  OTHER_NODES: () =>
    'Two nodes of BNB Chain say different things about this request: one says that the full amount has arrived, the other one that it has not. Nothing was taken back. Try again in a minute, or ask the payee.',
  OTHER_KEPT: () => 'This browser could not store that you sent nothing from another wallet. Allow this site to store data, then try again.',
  /** While the page looks again and again. What it has seen before stays on the screen. */
  OTHER_UNREAD: () => 'BNB Chain could not be read just now. It is read again in a moment.',
  /** `unread`: the last look had no answer. */
  OTHER_LIMIT: (unread: boolean) => `This page has stopped looking at BNB Chain${unread ? ', which could not be read the last time' : ''}. Press Check again for what is known now.`,

  // ---- Wallet and refund address ----
  CONNECT_DECLINED: () => 'The connection was declined in the wallet. Connect again when you are ready.',
  CONNECT_FAILED: (words: string) => `The wallet did not connect (${words}). If you declined, connect again when you are ready. If it is locked, unlock it first. If it was just updated, reload this page.`,
  WALLET_SILENT: (words: string) => `The wallet did not name its account (${words}). Unlock it, then connect it.`,
  REFUND_ADDRESS: () => 'This is not a Zcash address that starts with t1 or t3. The address of your wallet is used instead.',

  // ---- Shielding from this page ----
  SHIELD_DECLINED: () => 'You did not shield, so nothing moved. You can ask again.',
  SHIELD_FAILED: (words: string) => `The wallet did not shield (${words}). Look at its Activity, then try again.`,
  SHIELD_UNKNOWN: () => 'It is not known whether the wallet shielded your ZEC. Look at its Activity before you try again.',

  // ---- After an unclear outcome ----
  TXID_FORM: () => 'This is not a transaction id. It has 64 characters, digits and the letters a to f. Copy it from the Activity of your wallet.',
  TXID_OTHER: () => 'This transaction does not pay the deposit address shown here. Look for the entry with this address in the Activity of your wallet.',
  TXID_EARLIER: () => 'This transaction belongs to a payment of this request that you gave up before. That payment now stands next to this one. What became of this one is still not known.',
  TXID_UNSEEN: () => 'This transaction id is already known for this request, but public Zcash data does not show the transaction. Look in the Activity of your wallet for a newer one.',
  TXID_UNREAD: () => 'This transaction id is already known for this request, and public Zcash data could not be read now. Try again in a minute, or look in the Activity of your wallet for a newer one.',
  TXID_KNOWN: () => 'A transaction id is already known for this payment. It was not changed.',
  TXID_NOT_NOW: () => 'No payment is waiting for a transaction id.',
  LOCK_BUSY: () => 'Another tab of this browser is working on this payment. Try again in a moment.',
  GIVE_UP_NOT_NOW: () => 'There is no payment to give up now.',
  GIVE_UP_ANSWERS: () => 'Check all three points in your wallet and confirm them first.',
  /** The screen says until when (`giveUp.notBefore`): the time starts anew when something becomes known. */
  GIVE_UP_WAIT: () => 'A payment can still go out for some time after your wallet was asked. You can give it up when that time is over, or now if you declined it yourself.',
  GIVE_UP_ROUTE_ASKING: () => 'The route is being asked about this payment. Wait for its answer.',
  GIVE_UP_ROUTE_SEEN: (readable: boolean) =>
    readable
      ? 'Something was already seen for this payment, so it cannot be given up. Do not pay again.'
      : 'The route has a record for this payment that this page cannot read. The payment may have been sent, so it cannot be given up. Do not pay again.',
  GIVE_UP_ROUTE_UNREAD: () => 'It could not be checked whether this payment went out, so it cannot be given up now. Try again in a minute.',

  // ---- The payer signs the receipt ----
  PROOF_NOTE: (problem: 'BAD_TEXT' | 'HIDDEN_CHARACTER' | 'TOO_LONG') =>
    problem === 'TOO_LONG' ? `This note is too long: ${MAX_REFERENCE_BYTES} bytes are the most. Shorten it. A letter with an accent takes 2 or 3 bytes.` : 'This note contains a character that a reader cannot see. Remove it. Some emoji contain one.',
  PROOF_ROUTE_UNREAD: () => 'The refund address of this payment could not be read, so there is nothing to sign with yet. Try again in a minute.',
  PROOF_NO_WALLET: () => 'Noir Wallet was not found in this browser. Open this page where you paid, then try again.',
  PROOF_LOCKED: () => 'Noir Wallet is locked or not connected to this page. Unlock it, then try again.',
  PROOF_CANNOT: () => 'The refund address of this payment starts with t3, and such an address cannot sign a receipt.',
  PROOF_OTHER_ACCOUNT: (refundTo: string) => `Only ${shortHex(refundTo)} can sign, the refund address of this payment. Your wallet uses another account now. Select the one with this address, then try again.`,
  PROOF_DECLINED: () => 'You did not sign. Your payment is not changed by that, and you can ask again.',
  PROOF_FAILED: (words: string) => `The wallet did not sign (${words}). Your payment is not changed by that. Try again.`,
  PROOF_UNCHECKED: () => 'The signature could not be checked here, so it is not used. Look at your connection, then try again.',
  PROOF_UNUSABLE: () => 'The signature does not fit the refund address of this payment, so it is not used. Try again.',

  // ---- After the payment was sent ----
  PAID_LESS: (sent: string, asked: string) => `This transaction pays ${sent}, the route asked for ${asked}. The route may send it back. If it does, ask the payee for a new request.`,
  /** Before it is settled the money waits at the address of the request. */
  PAID_MORE: (got: string, asked: string, isSettled: boolean) =>
    `${isSettled ? `The payee got ${got}, the request asked for ${asked}.` : `This request received ${got}, and it asked for ${asked}.`} Ask the payee about the difference.`,
  TRACK_LIMIT: () => `The payment was followed for at least ${min(LIMITS.trackLimitMs)}. Press Check again for what is known now.`,
  TRACK_DONE: () => 'This payment has reached its end. Nothing more is read for it.',
} as const;

export type NoteCode = keyof typeof TEXTS;

/** For a wallet that cannot confirm a payment in its side panel (`ownWindowOnly` in the snapshot). */
export const OWN_WINDOW = {
  before: 'Close the side panel of Noir Wallet before you pay. Version 2.3.0 can confirm this payment only in a window of its own.',
  stuck: 'If the wallet offers only Retry, close its side panel. That declines the payment, and nothing is sent. Then press Pay again: the wallet asks in a window of its own.',
} as const;

export function note<C extends NoteCode>(code: C, ...args: Parameters<(typeof TEXTS)[C]>): Note {
  return { code, text: (TEXTS[code] as (...a: unknown[]) => string)(...args) };
}

/** Beside the refund address and the button to shield (docs/SESSION.md sections 5.2 and 5.9). What is true of every address, whatever its history says. */
export const LINKED = {
  /** For the outcome NO_HISTORY_SEEN: the index looks at Zcash, and the address of an earlier payment can stand elsewhere. */
  noHistory: 'No history seen on Zcash',
  sameAddress: 'Payments that name the same address can be linked to each other.',
  shielding:
    'If you pay with this same address as refund address, the two are linked anyway. With another one, shield more than you need and wait some hours, else time and amount can link them.',
} as const;

const CUT_LINK = 'This link is not complete. Copy the whole link again, or ask for a new one.';
const WRONG_ADDRESS = 'An address in this link is not written correctly, so a character may be missing or changed. Copy the whole link again, or ask for a new one.';
const WRONG_PAYEE = 'The payee address in this link cannot receive the money. Ask for a new link.';
const WRONG_AMOUNT = 'The amount in this link cannot be used. Ask for a new link.';
const WRONG_PAYMENT = 'The payment named in this receipt link is not written correctly. Copy the whole link again, or ask for a new one.';
const WRONG_SITE = 'This copy of the app is not set up to read links. Open the link on the site it names.';

/** Why a link is refused, for a pay link and for a receipt link. */
export const LINK_REFUSED: Record<TermsErrorCode | 'UNREADABLE', string> = {
  UNREADABLE: 'This link cannot be read. Copy the whole link again, or ask for a new one.',
  BAD_LINK: 'This is not a link of this kind, or a part of it is missing. Copy the whole link again, or ask for a new one.',
  BAD_ENCODING: CUT_LINK,
  BAD_JSON: CUT_LINK,
  MISSING_FIELD: CUT_LINK,
  BAD_SALT: CUT_LINK,
  UNKNOWN_VERSION: 'This link was made by another version of this app. Ask for a new link.',
  NON_CANONICAL: 'This link is not written the way this app writes its links, so it may have been changed. Ask for a new link.',
  BAD_ORIGIN: WRONG_SITE,
  NO_PINNED_DEPLOYMENT: WRONG_SITE,
  BAD_CHAIN: 'This link is for another network than BNB Chain, so it cannot be used here. Ask for a new link.',
  BAD_ADDRESS: WRONG_ADDRESS,
  BAD_CHECKSUM: WRONG_ADDRESS,
  ZERO_PAYEE: WRONG_PAYEE,
  BAD_PAYEE: WRONG_PAYEE,
  ZERO_AMOUNT: WRONG_AMOUNT,
  BAD_AMOUNT: WRONG_AMOUNT,
  BAD_EXPIRY: 'The expiry in this link cannot be used. Ask for a new link.',
  TOKEN_NOT_ALLOWED: 'This link asks for another token than USDT, so it cannot be used here. Ask for a new link.',
  REFERENCE_TOO_LONG: 'The reference in this link is longer than this app allows. Ask for a new link.',
  BAD_REFERENCE: 'The reference in this link cannot be read. Ask for a new link.',
  REFERENCE_HIDDEN_CHARACTER: 'The reference in this link contains a character that a reader cannot see, so the link is not used. Ask for a new link.',
  BAD_DEPOSIT_ADDRESS: WRONG_PAYMENT,
  BAD_TXID: WRONG_PAYMENT,
  BAD_PROOF: 'The signature in this receipt link is not written correctly. Copy the whole link again, or ask for a new one.',
};

/** For a press that ended before the wallet was asked. */
export const notSent = (text: string): string => `${text} Nothing was sent.`;

export const REFUSALS: Record<RefusalKind, (detail: string | null) => string> = {
  paused: () => 'The route does not exchange ZEC for this request at the moment. Try again later.',
  'too-small': (smallest) => `This amount is below the smallest one the route takes now${smallest ? `, which is ${smallest}\u00a0USDT` : ''}. Ask the payee for a larger request.`,
  busy: () => 'The route has too many questions to answer at the moment. Try again in a minute.',
  unreachable: () => 'The route could not be reached. Check your internet connection, then try again.',
  unsafe: (codes) => `The answer of the route does not fit this request (${codes}), so it is not used. Try again later.`,
  other: (detail) => `The route gave no amount (${detail}). Try again later.`,
};

/** The signature on an amount for the screen is wrong. One that is missing stops only a payment. */
export const UNSIGNED = 'The signature of the route does not fit its answer, so the amount is not used. Something between this page and the route may have changed it. Try again later, or use another internet connection.';
/** This browser has no Ed25519 (Chrome has it from version 137 on), so no payment can start here. Said before the payer connects or shields anything for it. */
export const TOO_OLD = 'This browser is too old to check the signature of the route, so nothing can be paid from here. Update the browser, then open this page again.';

/** `percent`: above what the amount costs elsewhere. */
export const aboveMarket = (now: string, market: string, percent: number): string =>
  `The route asks for ${now}. By the average price of the last half hour on BNB Chain this request costs about ${market}, so you would pay ${percent} percent more. Usually it is about 2 percent.`;

export const chainUnread = (detail: string): string => `It is not known yet whether this request can be paid: ${withoutStop(detail)}. Try again.`;

type Seen = Pick<Extract<PayView, { at: 'unclear' }>['seen'], 'at' | 'readable'>;
/** What public data has shown for the payment (`pay.seen`), and whether a transaction id is known for one that was given up before it. */
export interface Known {
  seen: Seen;
  earlier: boolean;
}
/** Words about an open outcome. Those that lead to a second payment, or say that there was none, change with what is known. */
export type Words = string | ((known: Known) => string);

const butSeen = (s: Seen): string => (s.readable ? 'but something was seen for it' : 'but the route has a record for it that this page cannot read');
/** The payer can pay again as soon as this payment is given up. Not when one given up before went out: that one is the payment then. */
const leadsToPay = ({ seen, earlier }: Known): boolean => seen.at === 'nothing-yet' && !earlier;

/** What is known when the wallet was asked and the outcome is open. */
export const UNCLEAR = {
  stored: () => 'Your wallet was asked for this payment, and its answer is not known here. The payment may have been sent. Look at the Activity of your wallet.',
  overdue: () =>
    `The wallet has not answered for ${min(LIMITS.walletOverdueMs)}. It may still send this payment. If its window is still open, or opens now, decline it, then look at its Activity.`,
  noAnswer: () => 'The wallet gave no answer in time. It may still send this payment. If its window is still open, or opens now, decline it, then look at its Activity.',
  statusUnknown: () => 'The wallet says that the payment may have been sent and that its status is not known yet. Look at the Activity of your wallet.',
  noId: () => 'The wallet answered with something that is no transaction id. The payment may have been sent. Look at the Activity of your wallet.',
  /** The wallet says so itself (`saysNotSent`). */
  notSent:
    (words: string): Words =>
    (known) =>
      known.seen.at === 'something'
        ? `The wallet says that this payment did not go through (${words}), ${butSeen(known.seen)}. Do not pay again. Look at the Activity of your wallet.`
        : `The wallet says that this payment did not go through (${words}). Look at its Activity to make sure${leadsToPay(known) ? ', before you pay again' : ''}.`,
  /** An id is known, no source knows a transaction with it, and the time in which it could be mined is over. */
  neverMined:
    (txid: string): Words =>
    (known) =>
      known.seen.at === 'something'
        ? `Public Zcash data does not know the transaction ${txid} that was named for this payment, ${butSeen(known.seen)}. Do not pay again. Look at the Activity of your wallet: it may have sent another transaction.`
        : `Public Zcash data does not know the transaction ${txid} of this payment, and its time to be mined should be over. Look at the Activity of your wallet. If it says Cancelled there, do not press Speed Up, because the offer of the route may have ended${leadsToPay(known) ? ': give the payment up here, then pay again' : ''}.`,
  /** An id was named, and its transaction pays somebody else. */
  otherPayee: (txid: string) =>
    `The transaction ${txid} that was named for this payment pays another address, so it is not this payment. Look in the Activity of your wallet for the entry with the deposit address shown here.`,
  error: (words: string, txid: string | null) =>
    `The wallet reported an error (${words}). The payment may have been sent. ${txid ? `The wallet named the transaction id ${txid}: compare it with its Activity.` : 'Look at the Activity of your wallet.'}`,
  /** Something was seen for a payment that was given up, so it is open again. */
  earlier: (): Words => ({ seen }) =>
    seen.at !== 'something' ? 'You gave this payment up before. It is open again because the route had a record for it that this page could not read. Nothing is seen for it now.'
    : seen.readable ? 'Something was seen for a payment you gave up before. That payment counts, so the wallet was not asked again.'
    : 'The route has a record for a payment you gave up before, and this page cannot read it. That payment may have been sent, so the wallet was not asked again.',
  /** The wallet says that it was declined, and something was seen for it, or the payer has named a transaction that nobody could show. */
  declined: (): Words => (known) =>
    known.seen.at === 'something' ? `The wallet says that this payment was declined, ${butSeen(known.seen)}. Do not pay again. Look at the Activity of your wallet.`
    : known.seen.at !== 'nothing-yet' ? 'The wallet says that this payment was declined, but that is not certain. Look at the Activity of your wallet.'
    : `The wallet says that this payment was declined, and nothing is seen for it now. If you declined it yourself, give it up here${leadsToPay(known) ? ', then you can pay again' : ''}.`,
};

/** Shown next to the payment that decides, when a transaction id is known for one the payer gave up. */
export const EARLIER_SENT = {
  sent: () => 'A transaction id is also known for a payment of this request that you gave up before. If both payments arrive, the payee is paid twice: show the payee both receipts and ask for one payment back.',
  open: () => 'A transaction id became known for a payment of this request that you gave up before. If your wallet still asks you about another one, decline it: if both are sent, the payee is paid twice.',
};

/** What public data knows about the deposit address of an unclear payment, and who says so. */
export const ROUTE_SAYS = {
  asking: () => 'The route is being asked about this payment.',
  'nothing-yet': () => 'The route has seen no deposit yet. This does not show that nothing was sent.',
  something: (readable: boolean) =>
    readable
      ? 'The route has seen something for this payment. Do not pay again.'
      : 'The route has a record for this payment that this page cannot read, so it may have been sent. Do not pay again.',
  /** The route has seen nothing, and so its answer depends on the bridge: the public history of the address on Zcash was looked up too. */
  'nothing-on-zcash': () => 'The route has seen no deposit yet, and public Zcash data shows none either. This does not show that nothing was sent.',
  'something-on-zcash': () => 'Public Zcash data shows that something was sent to the deposit address of this payment. The route has not seen it yet. Do not pay again.',
  /** The three that follow: Zcash could not be checked, so the bridge decides what the silence of the route is worth. */
  'bridge-moving': () =>
    'The route has seen no deposit yet, although the bridge it hears from has recorded something in the last quarter of an hour. Public Zcash data could not be checked. This does not show that nothing was sent.',
  'bridge-still': () =>
    'The route has seen no deposit, but the bridge it hears from has recorded nothing for a while, and public Zcash data could not be checked. It is not known whether this payment was sent. Do not pay again now.',
  'bridge-unread': () => 'The route has seen no deposit, but neither the bridge it hears from nor public Zcash data could be checked. It is not known whether this payment was sent. Do not pay again now.',
  /** For the id the wallet named: it is kept, and the difference is said. */
  otherId: () => 'The route lists another transaction for this payment than the one shown here. Compare the transaction id with the Activity of your wallet.',
  unreadPart: (detail: string) => `The route's record of this payment has a part that this page cannot read (${detail}).`,
  unread: (detail: string) => `The route could not be read (${detail}). Nothing is known from this.`,
};

/** What the look at the bridge says, besides BRIDGE_STILL. */
export const BRIDGE_SAYS = {
  unreadBefore: () => 'It could not be checked whether the bridge that credits ZEC is working. This does not stop a payment. The bridge is checked again when you press Pay.',
  /** After the wallet was asked. The bridge may have recorded this payment before it stopped: that is not known here. */
  held: (since: string, sent: boolean) =>
    `The bridge that credits ZEC has recorded nothing ${since}. ${sent ? 'If it has not recorded this payment yet, it is not known when, or whether, it will. Do not pay again.' : 'If this payment was sent, it is not known when, or whether, the bridge will record it.'}`,
  unreadAfter: () => 'It could not be checked whether the bridge that credits ZEC is working. Nothing is known from this about your payment.',
};
