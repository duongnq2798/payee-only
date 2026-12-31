// Every text of the payee's side, of settling and of the receipt page. The rules for them: docs/SESSION.md section 10.
// A remote value inside a text has gone through `errorText` or `remoteText` before it comes here (rule T1).
import { MAX_REFERENCE_BYTES } from '@zecpay/core';
import type { Hex } from 'viem';
import { LIMITS } from '../config.js';
import { inUsdt, withoutStop } from '../format.js';
import type { DraftProblem, Note } from '../types.js';

const note = (code: string, text: string): Note => ({ code, text });
const on = (field: DraftProblem['field'], code: string, text: string): DraftProblem => ({ field, code, text });
const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
const details = (why: string): string => `Details: ${withoutStop(why)}.`;

export const DRAFT = {
  payeeEmpty: on('payee', 'PAYEE_EMPTY', 'Enter the BNB Chain address that receives the money.'),
  payeeForm: on('payee', 'PAYEE_FORM', 'This is not a BNB Chain address. An address is 0x followed by 40 characters, each 0 to 9 or a to f.'),
  payeeChecksum: on('payee', 'PAYEE_CHECKSUM', 'The capital and small letters of this address do not fit together, so one character may be wrong. Copy the address from your wallet again.'),
  payeeZero: on('payee', 'PAYEE_ZERO', 'This is the zero address, and nobody can use money sent there. Enter the address of your wallet.'),
  payeeToken: on('payee', 'PAYEE_TOKEN', 'This is the address of the USDT contract. Enter the address of your wallet.'),
  payeeContract: on('payee', 'PAYEE_CONTRACT', 'This address belongs to the contracts of this app. Enter the address of your wallet.'),
  amountEmpty: on('amount', 'AMOUNT_EMPTY', 'Enter the amount in USDT.'),
  amountComma: on('amount', 'AMOUNT_COMMA', 'The amount contains a comma. Use a point for decimals, for example 25.50, and nothing between thousands.'),
  amountForm: on('amount', 'AMOUNT_FORM', 'This amount cannot be read. Use digits and a point with at most 6 decimals, for example 25.50.'),
  amountSmall: on('amount', 'AMOUNT_SMALL', `The smallest request is ${inUsdt(LIMITS.minRequest)}. The cross-chain route does not take much less.`),
  amountLarge: on('amount', 'AMOUNT_LARGE', `The largest request is ${inUsdt(LIMITS.maxRequest)}. The contracts are tested but not audited, so the app keeps amounts low.`),
  expiryForm: on('expiry', 'EXPIRY_FORM', 'Choose when the request expires.'),
  expiryShort: on('expiry', 'EXPIRY_SHORT', `Choose a later expiry, at least ${count(LIMITS.minExpirySeconds / 3600, 'hour')} from now. A payment needs time to arrive.`),
  expiryLong: on('expiry', 'EXPIRY_LONG', `Choose an earlier expiry, at most ${count(LIMITS.maxExpirySeconds / 86_400, 'day')} from now.`),
  referenceHidden: (codePoint: string) =>
    on('reference', 'REFERENCE_HIDDEN', `The reference contains a character that a reader cannot see (${codePoint}). Remove it. Some emoji contain one.`),
  referenceSimulation: on('reference', 'REFERENCE_SIMULATION', 'The reference starts with the mark of a simulated request, and a request with this mark cannot be paid. Choose another one.'),
  referenceLong: (bytes: number) =>
    on('reference', 'REFERENCE_LONG', `The reference takes ${bytes} bytes, and ${MAX_REFERENCE_BYTES} is the most. Shorten it. A letter with an accent takes 2 or 3 bytes.`),
};

export const CREATE = {
  noFactory: note('NO_FACTORY', 'The contract of this app was not found on BNB Chain, so no request was created.'),
  payeeFlagged: note('PAYEE_FLAGGED', 'This payee address is on a public sanctions list. The app creates no request for it.'),
  chainUnread: (why: string) => note('CHAIN_UNREAD', `BNB Chain could not be read, so no request was created. Try again in a moment. ${details(why)}`),
  linkFailed: note('LINK_FAILED', 'The link could not be made, so no request was created. Try again.'),
};

export const BOOK = {
  damaged: 'The list of requests stored in this browser cannot be read. It was left as it is, and you can copy it.',
  blocked: 'This browser does not let the app read its storage. Allow site data for this page, then load it again.',
  simulated: note('SIMULATED_REQUEST', 'This request was made in a simulation, so it was not added to the list.'),
  notAdded: note('NOT_ADDED', 'The request was not added, because the list in this browser could not be changed.'),
  leftOut: (n: number) => `${count(n, 'stored request')} cannot be used with this version of the app. ${n === 1 ? 'It stays' : 'They stay'} stored and ${n === 1 ? 'is' : 'are'} not in the list.`,
};

const HARMLESS = 'Settling again does no harm, because the money can only move to the payee.';

export const SETTLE = {
  noWallet: note('WALLET_NONE', 'No wallet for BNB Chain was found in this browser. Install one or switch it on, then try again.'),
  pickWallet: note('WALLET_PICK', 'More than one wallet was found. Choose the one that settles.'),
  tooMany: (max: number) => note('TOO_MANY', `One transaction settles at most ${max} requests. Choose fewer.`),
  nothingWaiting: note('NOTHING_WAITING', 'No money waits, so there is nothing to settle.'),
  chainUnread: (why: string) => note('CHAIN_UNREAD', `BNB Chain could not be read, so nothing was sent. Try again in a moment. ${details(why)}`),
  declined: note('DECLINED', 'You declined in the wallet. Nothing was sent.'),
  notSent: (why: string) => note('NOT_SENT', `The wallet could not be used. Nothing was sent. ${details(why)}`),
  silent: `The wallet has not answered for ${LIMITS.walletOverdueMs / 60_000} minutes, so it may have sent or not. Look at its activity. ${HARMLESS}`,
  noHash: (why: string) => `The wallet gave no transaction hash, so it may have sent or not. Look at its activity. ${HARMLESS} ${details(why)}`,
  unconfirmed: (hash: Hex) => `The transaction ${hash} was sent, but its result is not known yet. Look it up on BNB Chain. ${HARMLESS}`,
  /** After a transaction that did not settle: what became of it, then what BNB Chain says about the money now. */
  settledBefore: (reverted: boolean) => note('ALREADY_SETTLED', `${ended(reverted)} Nothing waits any more, because another transaction settled it.`),
  stillWaiting: (reverted: boolean) => note('STILL_WAITING', `${ended(reverted)} The money still waits. You can settle again.`),
  stateUnread: (reverted: boolean) => note('STATE_UNREAD', `${ended(reverted)} BNB Chain could not be read afterwards. ${HARMLESS}`),
};

function ended(reverted: boolean): string {
  return reverted ? 'The transaction failed on BNB Chain and moved nothing.' : 'The transaction was cancelled or replaced in the wallet.';
}

/** The search for the receipt of a paid request. */
export const FIND = {
  nothing: note('FIND_NOTHING', 'No receipt was found. The index of ZecBlock names no payment through the route that fits this request. Ask the payer for the receipt link.'),
  unread: note('FIND_UNREAD', 'No receipt was found, because the public index or BNB Chain did not answer. Try again later, or ask the payer for the receipt link.'),
  unpaid: note('FIND_UNPAID', 'Nothing has arrived for this request yet, so there is no receipt.'),
};

export const RECEIPT = {
  stopped: (why: string) => `The check stopped, and nothing was concluded. Try again in a moment. ${details(why)}`,
  /** The sources, by the names on the screen. A Zcash source brings its own. */
  here: 'This device',
  route: 'The route, NEAR Intents',
  bnb: 'BNB Chain',
  simulated: (service: string) => `${service} (simulated)`,
  /** In place of the library's words about its sources, which speak of public services and of the Zcash chain. */
  simulatedTrust: (sources: readonly string[]) =>
    sources.length === 0
      ? 'No Zcash source of this simulation confirmed the transaction.'
      : `The Zcash details on this page come from ${sources.join(' and ')}. They belong to a simulation, and no real service was asked.`,
  simulatedNote: 'The transaction ids of a simulation are made up, so no transaction on the Zcash chain belongs to them.',
};
