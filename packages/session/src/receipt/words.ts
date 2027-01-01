// The result of a check in words for a person (docs/SESSION.md section 8). The library decides, and its own words stay
// next to these, in `exact`. The amounts, times and addresses come from the answers that the check itself was given.
// A sentence never says more than its check: what cannot be read is left out of it.
import {
  ASSET_ID_ZEC, BNB_NODES_DIFFER, FIRST_PAYMENT_BY_ONE_SOURCE, MAX_ZATOSHI, NOT_FINAL_YET, ROUTE_LISTS_NO_ZCASH_TX, ROUTE_LISTS_SEVERAL_ZCASH_TX, parseStatusResponse, readRouteHashes, routeAssetIdOf, sameTxFacts,
  type Check, type CheckId, type RouteState, type StatusResponse, type Terms, type VerdictCode, type VerdictFlag, type VerifyResult, type ZcashTxInfo,
} from '@zecpay/core';
import { isAddress, type Address } from 'viem';
import { inUsdt, inZec, moment, shortHex } from '../format.js';
import type { CheckWords, ReceiptWords } from '../types.js';

/** What the sources of one check answered. */
export interface Answers {
  /** The record of the route as it came; null without an answer. `none`: the route says that it has no record. */
  route: unknown;
  none: boolean;
  /** By the name of the source. Null: it does not know the transaction. No entry: no answer that can be used. */
  zcash: ReadonlyMap<string, ZcashTxInfo | null>;
  /** The Zcash sources, by their names on the screen, that said that with this transaction the payments to the deposit address reached the amount. */
  first: readonly string[];
}
/** A check that came to its end, and what it was about. */
export interface Checked {
  terms: Terms;
  depositAddress: string;
  zcashTxid: string;
  /** The address of the request, computed from the terms. */
  address: Address;
  result: VerifyResult;
  answers: Answers;
}

/** What each check asks, in the order of the checks. */
export const CHECK_TITLES: Record<CheckId, string> = {
  terms: 'The terms, ids and address are recomputed on this device',
  route: "The route's record names this deposit, this address and this amount",
  'zcash-a': 'First Zcash source: mined, no transparent input, pays the deposit address',
  'zcash-b': 'A second, independent Zcash source reports the same',
  'bnb-transfer': 'The USDT reached the address of the request, in full and before the expiry',
  settlement: "The money was moved to the payee, and the contract's record says so",
};

type Found = Pick<CheckWords, 'expected' | 'found'>;

/** "a, b and c"; with a comma before the "and" when an entry has one itself. */
const listOf = (xs: readonly string[]): string => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')}${xs.some((x) => x.includes(',')) ? ',' : ''} and ${xs.at(-1)}`);
const statusOf = (r: VerifyResult, id: CheckId): Check => r.checks.find((c) => c.id === id) as Check;

/** The record of the route, when the library could read it too. */
export function recordOf(route: unknown): StatusResponse | null {
  try {
    return route === null ? null : parseStatusResponse(route);
  } catch {
    return null;
  }
}
/** Base units as the route writes them; null for anything else. */
const units = (v: unknown): bigint | null => (typeof v === 'string' && /^\d{1,78}$/.test(v) ? BigInt(v) : null);
/** The amount of ZEC that the route asked for, when it is one. */
function quotedZat(r: StatusResponse | null): bigint | null {
  const zat = units(r?.quoteResponse?.quote?.amountIn);
  return zat !== null && zat > 0n && zat <= MAX_ZATOSHI ? zat : null;
}
/** What a transaction pays to an address with its largest output: the check goes by that one. */
const largestTo = (tx: ZcashTxInfo, address: string): bigint => tx.outputs.reduce((most, o) => (o.address === address && o.valueZat > most ? o.valueZat : most), 0n);

// ---- One function for each check ----

function termsWords({ address }: Checked, { status }: Check): Found {
  return {
    expected: 'Complete terms, a deposit address and a transaction id',
    found: status === 'pass' ? `They give the address ${shortHex(address)}` : 'Something in this receipt is not valid, so nothing else was checked.',
  };
}

const ROUTE_WAITS: Record<Exclude<RouteState, 'REFUNDED' | 'FAILED'>, string> = {
  PENDING_DEPOSIT: 'The route has not seen the ZEC yet.',
  KNOWN_DEPOSIT_TX: 'The route knows of the ZEC and waits for it.',
  INCOMPLETE_DEPOSIT: 'The route got less ZEC than it asked for.',
  PROCESSING: 'The route is converting the ZEC.',
  SUCCESS: 'The route is done, and names no transaction on BNB Chain yet.',
};

/** In what the record of the route differs from this receipt. */
function differences(r: StatusResponse, { terms, depositAddress, zcashTxid, address }: Checked): string[] {
  const { quote, quoteRequest } = (r.quoteResponse ?? {}) as { quote?: Record<string, unknown>; quoteRequest?: Record<string, unknown> };
  const { recipient, amount, swapType, originAsset, destinationAsset } = quoteRequest ?? {};
  const isAnother = typeof recipient !== 'string' || recipient.toLowerCase() !== address.toLowerCase();
  const named = units(amount);
  const origin: unknown = r.swapDetails.originChainTxHashes;
  const { hashes } = readRouteHashes(origin, 'origin');
  const isListed = hashes.some((h) => h.toLowerCase().replace(/^0x/, '') === zcashTxid);
  // A list without an entry is no difference: the payment is tied to such a record in another way (untiedWords).
  const isEmpty = Array.isArray(origin) && origin.length === 0;
  return [
    quote?.depositAddress !== depositAddress ? 'another deposit address' : '',
    isAnother ? `another address${isAddress(recipient as string, { strict: false }) ? `, ${shortHex(recipient as string)}` : ''}` : '',
    amount !== terms.amount.toString() ? `another amount${named === null ? '' : `, ${inUsdt(named)}`}` : '',
    swapType !== 'EXACT_OUTPUT' || originAsset !== ASSET_ID_ZEC || destinationAsset !== routeAssetIdOf(terms.token) ? 'another kind of exchange' : '',
    quotedZat(r) === null ? 'no amount of ZEC that can be read' : '',
    r.status === 'SUCCESS' && !isListed && !isEmpty ? (hashes.length > 0 ? 'another Zcash transaction' : 'no Zcash transaction') : '',
  ].filter((d) => d !== '');
}

/** A finished record that does not say which Zcash transaction it is about, by the words of the library for it. */
const UNCLEAR = [[ROUTE_LISTS_NO_ZCASH_TX, 'The route lists no Zcash transaction'], [ROUTE_LISTS_SEVERAL_ZCASH_TX, 'The route lists several Zcash transactions']] as const;
/** Why such a record is not tied to this transaction; null when the library says nothing of the kind. */
function untiedWords({ status, actual }: Check): string | null {
  const lists = UNCLEAR.find(([said]) => actual.includes(`${said}, and `))?.[1];
  if (lists === undefined) return null;
  if (status === 'pending') return `${lists}, and the Zcash sources have not confirmed this one yet.`;
  if (status === 'fail') return `${lists}, and the amount was reached at the deposit address with another one.`;
  return `${lists}, and the Zcash sources could not show that this one is the payment.`;
}

function routeWords(x: Checked, check: Check): Found {
  const { status, actual } = check;
  const expected = `${inUsdt(x.terms.amount)} to ${shortHex(x.address)}, for this deposit and this Zcash transaction`;
  const say = (found: string): Found => ({ expected, found });
  const record = recordOf(x.answers.route);
  if (x.answers.none) return say('The route has no record of this payment. It may keep its records for a limited time only.');
  if (record === null) return say('The route gave no answer that can be used.');
  const untied = untiedWords(check);
  if (untied !== null) return say(untied);
  if (status === 'unavailable') return say('The record of the route cannot be read in full, so nothing is concluded from it.');
  const lists = UNCLEAR.find(([said]) => actual.includes(said))?.[1];
  if (status === 'pass' && lists !== undefined) return say(`Done, with this address and this amount. ${lists}; this one is tied to it by the deposit address: according to ${listOf(x.answers.first)} the payments there reached the amount with it`);
  if (status === 'pass') return say('Done, with this address, this amount and this transaction');
  if (actual.includes('no destination transaction hash was read')) return say('The route is done, and what it names on BNB Chain cannot be read.');
  if (status === 'pending') return say(ROUTE_WAITS[record.status as keyof typeof ROUTE_WAITS] ?? 'The route is not done yet.');
  // The library ends the text there when the record fits this receipt and the route itself ended the payment.
  if (actual === 'status FAILED') return say('The route says that this payment failed.');
  if (actual === 'status REFUNDED') return say('The route sent the ZEC back to the refund address.');
  const differs = differences(record, x);
  if (differs.length > 0) return say(`The record names ${listOf(differs)}.`);
  return say(record.status === 'REFUNDED' ? 'The record tells of a refund, but not of this transaction.' : 'The record of the route does not fit this receipt.');
}

const ofInputs = (n: number): string => (n === 0 ? 'no transparent input' : `${n} transparent input${n === 1 ? '' : 's'}`);
const NO_QUOTE = 'Without the record of the route it is not known how much was asked for.';

function firstZcashWords(x: Checked, { status }: Check, tx: ZcashTxInfo | null | undefined): Found {
  const quoted = quotedZat(recordOf(x.answers.route));
  const expected = `${quoted === null ? 'ZEC' : `At least ${inZec(quoted)}`} to the deposit address, with no transparent input`;
  const say = (found: string): Found => ({ expected, found });
  if (tx === undefined) return say('No Zcash source gave an answer that can be used.');
  if (tx === null) return say('No Zcash source that answered knows this transaction.');
  if (tx.height === null) return say('The transaction waits for a block.');
  const paid = largestTo(tx, x.depositAddress);
  const facts = `${inZec(paid)}, ${ofInputs(tx.transparentInputs)}, in block ${tx.height}`;
  if (status === 'pass') return say(facts);
  if (status === 'unavailable' && paid > 0n) return say(`${facts}. ${NO_QUOTE}`);
  const wrong = [
    paid === 0n ? 'It pays nothing to the deposit address.' : quoted !== null && paid < quoted ? `It pays only ${inZec(paid)} to the deposit address.` : '',
    tx.transparentInputs > 0 ? `It has ${ofInputs(tx.transparentInputs)}, so an address of the payer is public.` : '',
  ].filter((w) => w !== '');
  return say(wrong.join(' ') || 'It does not fit this receipt.');
}

function secondZcashWords(x: Checked, { status, actual }: Check, tx: ZcashTxInfo | null | undefined, first: ZcashTxInfo | null | undefined): Found {
  const say = (found: string): Found => ({ expected: 'The same block, inputs and amounts as the first source', found });
  if (tx === undefined) return say('No second source gave an answer that can be used.');
  if (tx === null) return say('This source does not know the transaction.');
  if (tx.height === null) return say('For this source the transaction still waits for a block.');
  if (first && !sameTxFacts(tx, first)) return say(`This source reports ${listOf(differencesOf(tx, first, x.depositAddress))}.`);
  if (status === 'pass') return say('The same');
  if (status === 'unavailable' && actual.includes(FIRST_PAYMENT_BY_ONE_SOURCE)) return say(`It reports the same. But only ${listOf(x.answers.first)} says that the amount was reached at the deposit address with this transaction.`);
  return say(status === 'fail' ? 'The same, so it fails for the same reason.' : `The same. ${NO_QUOTE}`);
}
/** In what a second answer about a transaction differs from the first. */
function differencesOf(tx: ZcashTxInfo, first: ZcashTxInfo, to: string): string[] {
  const paid = largestTo(tx, to);
  const named = [
    tx.height !== first.height ? `another block, ${tx.height}` : '',
    tx.transparentInputs !== first.transparentInputs ? ofInputs(tx.transparentInputs) : '',
    paid !== largestTo(first, to) ? `${paid === 0n ? 'nothing' : inZec(paid)} to the deposit address` : '',
  ].filter((d) => d !== '');
  return named.length > 0 ? named : ['other outputs'];
}

/** What reached the address of the request by this check: the library writes it at the start of its text. */
export function arrivalOf({ actual }: Check): { amount: bigint; reachedAt: number | null } | null {
  const came = /^received (\d+) in \d+ transaction\(s\); (?:amount reached at (\d+) )?/.exec(actual) ?? /^received (\d+), less than \d+$/.exec(actual);
  return came ? { amount: BigInt(came[1] as string), reachedAt: came[2] === undefined ? null : Number(came[2]) } : null;
}

const NODES_DIFFER = 'The BNB Chain nodes contradict each other, so nothing is concluded from their answers.';

function transferWords(x: Checked, check: Check): Found {
  const { terms, answers } = x;
  const say = (found: string): Found => ({ expected: `${inUsdt(terms.amount)} by ${moment(Number(terms.expiry) * 1000)}`, found });
  const { status, actual } = check;
  const came = arrivalOf(check);
  if (came?.reachedAt) {
    const what = `${inUsdt(came.amount)} on ${moment(came.reachedAt * 1000)}`;
    if (status === 'pass') return say(what);
    const late = BigInt(came.reachedAt) > terms.expiry;
    const early = actual.includes(' is more than two hours later') ? ' The ZEC was sent more than two hours after that, so it did not pay for this.' : '';
    // The money came, and the list of the route holds something that nobody can explain yet.
    const isOne = actual.includes('not accounted for yet: 1 more');
    const open = status !== 'pending' ? '' : isOne ? ' The route lists one more transaction, and it is not known yet what that one did.' : ' The route lists more transactions, and it is not known yet what they did.';
    return say(`${what}${late ? ', after the expiry' : ''}.${early}${open}`);
  }
  if (came && status === 'fail') return say(`Only ${inUsdt(came.amount)} came.`);
  if (came) return say(`${inUsdt(came.amount)} came. No Zcash source gave a time, so it is not known which came first, the ZEC or the USDT.`);
  if (status === 'fail') return say('The transaction that the route names brought nothing to the address of this request.');
  if (status === 'pending') {
    if (actual.includes(NOT_FINAL_YET)) return say('The transaction is in a block that is not final yet. That takes a few seconds.');
    if (actual.startsWith('the route has not')) return say('The route names no transaction on BNB Chain yet.');
    const { hashes } = readRouteHashes(recordOf(answers.route)?.swapDetails.destinationChainTxHashes, 'destination');
    return say(new Set(hashes.map((h) => h.toLowerCase().replace(/^0x/, ''))).size > 1 ? 'Not every transaction that the route names is visible on BNB Chain yet.' : 'The transaction is not visible on BNB Chain yet.');
  }
  if (actual.includes(BNB_NODES_DIFFER)) return say(NODES_DIFFER);
  if (recordOf(answers.route) === null) return say('Without the record of the route the transaction on BNB Chain is not known.');
  return say(actual.startsWith('the route record lists') ? "The route's list of transactions cannot be used, so nothing is concluded from it." : 'BNB Chain gave no answer that can be used.');
}

function settlementWords({ terms, result }: Checked, { status, actual }: Check): Found {
  const say = (found: string): Found => ({ expected: `${inUsdt(terms.amount)} to the payee's wallet, ${shortHex(terms.payee)}`, found });
  if (status === 'unavailable' && actual.includes(BNB_NODES_DIFFER)) return say(NODES_DIFFER);
  const { record } = result.settlement;
  if (record === null) return say('The record of the contract could not be read.');
  const { totalPaid, pending } = record;
  const moved = `${inUsdt(totalPaid)} moved to the payee's wallet`;
  if (status === 'pass') return say(totalPaid > terms.amount ? `${moved}, more than was asked for` : moved);
  if (status === 'unavailable') return say(`${moved}. It could not be checked whether that was this payment.`);
  if (status === 'fail') return say(`Only ${moved}.`);
  if (actual.includes(NOT_FINAL_YET)) return say('The money was settled in a block that is not final yet. That takes a few seconds.');
  if (totalPaid >= terms.amount) {
    const unordered = actual.includes('the order inside the block could not be read');
    return say(unordered ? `${moved} in the same block. It could not be read whether this payment came before that.` : 'An earlier payment was settled. This one waits at the address of this request.');
  }
  const isWaiting = pending !== null && pending > 0n;
  const waits = isWaiting ? `${inUsdt(pending)} waits at the address of this request, and anyone can settle it.` : '';
  if (totalPaid === 0n) return say(waits || 'Nothing was settled yet.');
  return say(`Only ${moved}. ${waits || (pending === null ? 'What waits at the address of this request could not be read.' : 'Nothing waits at the address of this request.')}`);
}

// ---- The verdict ----

/** As long as the headline of a receipt that passes: it comes seconds after the page, and nothing may move then. What the library's
 *  words say besides stands under it. */
const HEADLINES: Partial<Record<VerdictCode, string>> = {
  AWAITING_SETTLEMENT: 'Arrived, not settled',
  PAID_ON_TIME_SHIELDED_ONE_SOURCE: 'Paid on time, one Zcash source',
  PAID_FROM_TRANSPARENT: 'Paid from transparent funds',
};

const FLAGS: Record<VerdictFlag, string> = {
  LATE: 'The full amount was there only after the expiry.',
  FUNDED_FROM_TRANSPARENT: 'A Zcash source reports a transparent input, which makes an address of the payer public.',
  SINGLE_ZCASH_SOURCE: 'One source alone stands behind the facts about Zcash.',
  SINGLE_BNB_NODE: 'One node alone stands behind the facts about BNB Chain.',
  OVERPAID: 'More came than this request asks for.',
  HISTORY_INCOMPLETE: "Not every event of the contract could be read. The verdict does not need them: it rests on the contract's record.",
};

const ONLY_FIRST = 'One Zcash source alone says that the amount was reached at the deposit address with this transaction.';

/** Which check a verdict other than the best one rests on. For the first two codes the library's reason says it, by how it begins. */
const REASONS: ReadonlyArray<readonly [CheckId, RegExp]> = [
  ['terms', /^invalid receipt data/],
  ['route', /^(route record |the route reports (FAILED|REFUNDED)|the route is in state )/],
  ['zcash-b', /^(Zcash sources disagree|only )/],
  ['zcash-a', /^(no Zcash source could be read|the Zcash transaction (is not confirmed|does not pay))/],
  ['bnb-transfer', /^(the destination hash list|no Zcash source gave a block time|BNB Chain transfer not|destination transaction |the route reports SUCCESS|the Zcash transaction was mined more than)/],
  ['settlement', /^the settlement record /],
];
const DECIDED_BY: Record<Exclude<VerdictCode, 'NOT_VERIFIABLE' | 'IN_PROGRESS' | 'PAID_ON_TIME_SHIELDED'>, CheckId> = {
  REFUNDED: 'route',
  PARTIALLY_PAID: 'bnb-transfer',
  AWAITING_SETTLEMENT: 'settlement',
  PAID_LATE: 'bnb-transfer',
  PAID_FROM_TRANSPARENT: 'zcash-a',
  PAID_ON_TIME_SHIELDED_ONE_SOURCE: 'zcash-b',
};
function decidedBy({ verdict, checks }: VerifyResult): CheckId | null {
  if (verdict.code === 'PAID_ON_TIME_SHIELDED') return null;
  if (verdict.code !== 'NOT_VERIFIABLE' && verdict.code !== 'IN_PROGRESS') return DECIDED_BY[verdict.code];
  const named = REASONS.find(([, begins]) => begins.test(verdict.reason ?? ''))?.[0];
  return named ?? checks.find((c) => c.status !== 'pass')?.id ?? null;
}

/** The flags that the headline has already said. */
const SAID: Partial<Record<VerdictCode, VerdictFlag>> = {
  PAID_LATE: 'LATE',
  PAID_FROM_TRANSPARENT: 'FUNDED_FROM_TRANSPARENT',
  PAID_ON_TIME_SHIELDED_ONE_SOURCE: 'SINGLE_ZCASH_SOURCE',
};

// ---- All of it ----

/**
 * `sources`: who was asked for a check, by the names that the library knows the Zcash sources by, with the name for the
 * screen and the time that the answer took.
 */
export function receiptWords(x: Checked, sources: (c: Check) => CheckWords['sources']): ReceiptWords {
  const { result, answers } = x;
  const first = answers.zcash.get(statusOf(result, 'zcash-a').source);
  const words: Record<CheckId, (c: Check) => Found> = {
    terms: (c) => termsWords(x, c),
    route: (c) => routeWords(x, c),
    'zcash-a': (c) => firstZcashWords(x, c, first),
    'zcash-b': (c) => secondZcashWords(x, c, answers.zcash.get(c.source), first),
    'bnb-transfer': (c) => transferWords(x, c),
    settlement: (c) => settlementWords(x, c),
  };
  // The library writes this in every place of a check that it did not come to.
  const wasReached = (c: Check): boolean => c.expected !== '-';
  const checks = result.checks.map((c): CheckWords => {
    const { expected, found } = words[c.id](c);
    return {
      id: c.id,
      status: c.status,
      title: CHECK_TITLES[c.id],
      expected,
      found: wasReached(c) ? found : 'Not checked, because the check ended before this point.',
      sources: wasReached(c) ? sources(c) : [],
      exact: { expected: c.expected, actual: c.actual },
    };
  });
  const { verdict } = result;
  // Two sources report the transaction, and one alone says that the amount was reached with it.
  const isSoleForFirst = statusOf(result, 'zcash-b').actual.includes(FIRST_PAYMENT_BY_ONE_SOURCE);
  const decided = checks.find((c) => c.id === decidedBy(result));
  return {
    headline: HEADLINES[verdict.code] ?? verdict.label,
    why: decided ? { check: decided.id, text: decided.found } : null,
    also: verdict.flags.filter((flag) => flag !== SAID[verdict.code]).map((flag) => ({ flag, text: flag === 'SINGLE_ZCASH_SOURCE' && isSoleForFirst ? ONLY_FIRST : FLAGS[flag] })),
    checks,
  };
}
