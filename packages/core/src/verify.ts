// Receipt verification (SPEC section 7). Pure and deterministic: every read goes through an injected source,
// the clock is never read. Once the terms check has passed it never throws: a source that fails or answers with an
// unexpected shape makes its check "unavailable". Browser-safe.
import type { Address, Hex } from 'viem';
import { invoiceFactoryAbi, readDestinationTx, readSettlementHistory, readSettlementRecord, type BnbReader, type DestinationTx, type SettlementHistory, type SettlementRecord } from './bnb.js';
import { openBnb, type BnbNode } from './bnb-nodes.js';
import { ASSET_ID_ZEC, MAX_DESTINATION_TRANSACTIONS, MAX_ZATOSHI, NATIVE_TOKEN, ROUTE_BASE_URL, ZCASH_AFTER_BNB_MAX_SECONDS, routeAssetIdOf } from './constants.js';
import { invoiceAddress as deriveInvoiceAddress, invoiceId as deriveInvoiceId } from './invoice.js';
import { checkRecordSignature, type QuoteSignature } from './quote-signature.js';
import { RouteError, parseStatusResponse, readRouteHashes, type StatusResponse } from './route.js';
import { refHash, validateTerms, type Terms } from './terms.js';
import { errorText, remoteText, shownEntries } from './errors.js';
import { isMainnetTransparentAddress } from './zcash/address.js';
import { sameTxFacts, txInfoProblem, type ZcashSource, type ZcashTxInfo } from './zcash/sources.js';

export type CheckId = 'terms' | 'route' | 'zcash-a' | 'zcash-b' | 'bnb-transfer' | 'settlement';
export type CheckStatus = 'pass' | 'fail' | 'pending' | 'unavailable';

export interface Check {
  id: CheckId;
  status: CheckStatus;
  expected: string;
  actual: string;
  source: string;
  url: string | null;
}

/** The verdict codes in the order of the table in SPEC section 7 (first match wins). */
export const VERDICT_CODES = [
  'NOT_VERIFIABLE',
  'REFUNDED',
  'IN_PROGRESS',
  'PARTIALLY_PAID',
  'AWAITING_SETTLEMENT',
  'PAID_LATE',
  'PAID_FROM_TRANSPARENT',
  'PAID_ON_TIME_SHIELDED_ONE_SOURCE',
  'PAID_ON_TIME_SHIELDED',
] as const;
export type VerdictCode = (typeof VERDICT_CODES)[number];

/** The flags, in the order they are reported. A flag is set whenever its fact holds, whatever the headline says. */
export const VERDICT_FLAGS = ['LATE', 'FUNDED_FROM_TRANSPARENT', 'SINGLE_ZCASH_SOURCE', 'SINGLE_BNB_NODE', 'OVERPAID', 'HISTORY_INCOMPLETE'] as const;
export type VerdictFlag = (typeof VERDICT_FLAGS)[number];

export const VERDICT_HEADLINES: Record<VerdictCode, string> = {
  NOT_VERIFIABLE: 'Not verifiable',
  REFUNDED: 'Refunded by the route',
  IN_PROGRESS: 'Payment in progress',
  PARTIALLY_PAID: 'Partially paid',
  AWAITING_SETTLEMENT: 'Delivered to the invoice address, not yet settled to the payee',
  PAID_LATE: 'Paid after the expiry',
  PAID_FROM_TRANSPARENT: "Paid from transparent funds (the payer's address is visible)",
  PAID_ON_TIME_SHIELDED_ONE_SOURCE: 'Paid on time; shielded funding seen by one Zcash source only',
  PAID_ON_TIME_SHIELDED: 'Paid on time from shielded funds',
};

export interface Verdict {
  code: VerdictCode;
  /** The headline of the code. */
  label: string;
  /**
   * Always set for NOT_VERIFIABLE and IN_PROGRESS. Also set for AWAITING_SETTLEMENT when a settle is in a block that is not
   * final yet, and when the last settle and the last transfer of the receipt are in one block and the settle does not come
   * after the transfer, or the order could not be read.
   */
  reason: string | null;
  flags: VerdictFlag[];
}

export interface ReceiptInput {
  terms: Terms;
  depositAddress: string;
  zcashTxid: string;
}

export interface VerifySources {
  route: { status(depositAddress: string): Promise<StatusResponse> };
  /**
   * One or more Zcash sources, asked in this order. The same object twice, two sources with the same name, or two
   * sources with the same operator count as one source. Names and operators are compared after trimming and lowercasing.
   */
  zcash: ZcashSource[];
  /**
   * Nodes of BNB Chain in the order they are asked: two operators are compared, a further one stands in for one that gives
   * no answer. A plain reader is one node, and the result then says that these facts rest on one (SINGLE_BNB_NODE).
   */
  bnb: BnbReader | readonly BnbNode[];
  /** The keys that the route signs its quotes with. Default: ROUTE_QUOTE_KEYS. */
  routeKeys?: readonly string[];
  /** From the app's pinned deployment file, never from a link. */
  factory: Address;
  vaultImplementation: Address;
  /** Tokens the terms may name. Default: USDT only. */
  allowedTokens?: readonly Address[];
  /** Replaces the pause before a node is asked again for a block that it does not know yet (tests). */
  wait?: (ms: number) => Promise<void>;
}

export interface VerifyResult {
  checks: Check[];
  verdict: Verdict;
  /**
   * True when the verdict waits for nothing but this: a block of BNB Chain that holds the transfer or the settle is not
   * final yet. That takes about a second, so it is worth asking again after a few.
   */
  notFinal: boolean;
  /** Which sources the facts rest on. */
  trust: {
    /** Sources whose answers were used for the mapping from transaction id to content (the first one and those that agree). */
    zcashTxMapping: string[];
    /** Of those, the sources that handed over the bytes, from which the id was recomputed. */
    idRecomputedBy: string[];
    /** The operators of the BNB Chain nodes whose answers were used. Empty for a plain reader, which has no name. */
    bnbNodes: string[];
    /** A sentence for the receipt page. */
    statement: string;
    note: string;
  };
  /** The settlement record and the event history, when they were read. The history never decides the verdict. */
  settlement: { record: SettlementRecord | null; history: SettlementHistory | null };
}

const TXID_RE = /^[0-9a-f]{64}$/;
/** The text of an error about the receipt data itself (the terms, the deposit address, the transaction id): local input, the library's own words. */
const localMsg = (e: unknown): string => (e instanceof Error ? e.message.split('\n')[0] ?? e.message : String(e));
/**
 * The text of an error of a source (the route, a Zcash source, a BNB Chain node). An error this library wrote is shown
 * whole; any other error text is a remote value and goes through remoteText (SPEC section 7).
 */
const msg = (e: unknown): string => errorText(e);
const bscTx = (h: string): string => `https://bscscan.com/tx/${h}`;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const TRUST_NOTE =
  'The id of a transaction is recomputed from its bytes where a source hands them over: then what it pays, and that it has no transparent input, follow from the id. Where a source hands over fields only, this rests on that source. The block of the transaction, its time and the order of payments always rest on the sources.';

/** Part of the text of a check when a transfer or a settle is there, in a block that can still be replaced. */
export const NOT_FINAL_YET = 'not final yet';
/** Only the route knows which ZEC paid for which USDT; everything else on a receipt can be checked against a chain. */
const ROUTE_ALONE_LINKS = 'That this ZEC paid for this USDT is said by the route alone.';

/** Part of the text of the route check when a finished record has an origin list without an entry, so that a page can tell. */
export const ROUTE_LISTS_NO_ZCASH_TX = 'the route lists no Zcash transaction';
/** The same when the list names this transaction and others. */
export const ROUTE_LISTS_SEVERAL_ZCASH_TX = 'the route lists several Zcash transactions';
/** Part of the text of the check zcash-b when the second source reports the same transaction, and one source alone says that the payments to the deposit address reached the quoted amount with it. */
export const FIRST_PAYMENT_BY_ONE_SOURCE = 'this transaction completed the quoted amount at the deposit address is said by';
/** What the route check says about the signature of the route on the quote in its record. `invalid` is a contradiction and stands among the problems. */
const SIGNATURE_TEXT: Record<Exclude<QuoteSignature, 'invalid'>, string> = {
  valid: 'the quote in the record carries a valid signature of the route',
  missing: 'the quote in the record carries no signature of the route',
  malformed: 'the signature of the quote in the record cannot be read',
  unsupported: 'the signature of the quote in the record cannot be checked here',
};
/** An amount of ZEC as the route writes it in swapDetails: a text of digits, above zero, at most the supply. Null for anything else. */
const zatoshiOf = (v: unknown): bigint | null => (typeof v === 'string' && /^[1-9][0-9]{0,15}$/.test(v) && BigInt(v) <= MAX_ZATOSHI ? BigInt(v) : null);
/** What a transaction pays to an address, over all its outputs. */
const paidTo = (i: ZcashTxInfo, address: string): bigint => i.outputs.reduce((sum, o) => (o.address === address ? sum + o.valueZat : sum), 0n);

type ZRead = { res: 'error'; message: string } | { res: 'none' } | { res: 'tx'; info: ZcashTxInfo };

async function readZcash(src: ZcashSource, txid: string): Promise<ZRead> {
  try {
    const info: unknown = await src.getTx(txid);
    if (info === null || info === undefined) return { res: 'none' };
    const problem = txInfoProblem(info, txid);
    if (problem) return { res: 'error', message: `answer not used: ${problem}` };
    return { res: 'tx', info: info as ZcashTxInfo };
  } catch (e) {
    return { res: 'error', message: msg(e) };
  }
}

/**
 * The destination entries of a route record (SPEC section 7, rows route and bnb-transfer). The list is read by
 * readRouteHashes, the one reader of a route hash list: an entry can be read only when it is an object whose `hash`,
 * after trimming, is a text of 64 hexadecimal digits, with or without 0x. Each hash is lowercased and gets the 0x
 * prefix, then the list is deduplicated.
 * - `problems`: what readRouteHashes could not read (the list is no list, an entry is no object with a text hash, a
 *   text hash is not a transaction hash). Each names the position and the kind of value, never the value.
 * With any problem the caller makes the transfer check unavailable and the verdict NOT_VERIFIABLE, in every route
 * state: no verdict is stated from a record that was only partly read.
 */
function destinationHashes(rawList: unknown): { hashes: Hex[]; problems: string[] } {
  const hashes = new Set<Hex>();
  const read = readRouteHashes(rawList, 'destination');
  for (const h of read.hashes) hashes.add(`0x${h.toLowerCase().replace(/^0x/, '')}`);
  return { hashes: [...hashes], problems: read.problems };
}

const listOf = (xs: string[]): string => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/**
 * The sentence for the receipt page (wording of spike 05). It follows the facts in use (SPEC section 7):
 * - sources that report the transaction differ: the sentence says they differ;
 * - ONE independent source reports it: the sentence says so, and says the payment is not confirmed by a second source
 *   when another source answered and does not report it;
 * - TWO OR MORE independent sources agree: the sentence names them and adds any source that answered and does not
 *   report the transaction. It never calls the payment unconfirmed: two agreeing sources are the two-source facts.
 * `labels` are the display names of the sources in `names` (the sources in use); `differing` and `notConfirming` are the
 * display names of sources that answered with other details, or that answered without knowing the transaction as mined.
 */
function trustOf(names: string[], recomputed: string[], labels: string[] = names, differing: string[] = [], notConfirming: string[] = []): VerifyResult['trust'] {
  const doNot = notConfirming.length === 1 ? 'does not' : 'do not';
  let statement: string;
  if (labels.length === 0) statement = 'No Zcash source confirmed the transaction.';
  else if (differing.length > 0) statement = `${listOf(labels)} and ${listOf(differing)} answered and report different details of this transaction, so the Zcash payment is not confirmed.`;
  else if (labels.length === 1 && notConfirming.length > 0) statement = `${labels[0]} reports the transaction as mined; ${listOf(notConfirming)} answered and ${doNot}, so the Zcash payment is not confirmed by a second source.`;
  else if (labels.length === 1) statement = `Only ${labels[0]} answered, so the Zcash payment is not confirmed by a second source.`;
  else {
    statement = `Zcash details on this page come from ${listOf(labels)}, public services run by others; the page compared their answers and did not check the Zcash chain itself.`;
    if (notConfirming.length > 0) statement += ` ${listOf(notConfirming)} answered and ${doNot} report the transaction as mined.`;
  }
  return { zcashTxMapping: names, idRecomputedBy: recomputed, bnbNodes: [], statement, note: TRUST_NOTE };
}

const unavailableChecks = (ids: CheckId[], why: string): Check[] => ids.map((id) => ({ id, status: 'unavailable', expected: '-', actual: why, source: '-', url: null }));

export async function verifyReceipt(input: ReceiptInput, s: VerifySources): Promise<VerifyResult> {
  const rest: CheckId[] = ['route', 'zcash-a', 'zcash-b', 'bnb-transfer', 'settlement'];
  const notVerifiable = (checks: Check[], reason: string): VerifyResult => ({
    checks,
    verdict: { code: 'NOT_VERIFIABLE', label: VERDICT_HEADLINES.NOT_VERIFIABLE, reason, flags: [] },
    notFinal: false,
    trust: trustOf([], []),
    settlement: { record: null, history: null },
  });

  // 1. terms
  let terms: Terms;
  let depositAddress: string;
  let zcashTxid: string;
  let id: Hex;
  let vault: Address;
  let rh: Hex;
  try {
    ({ terms, depositAddress, zcashTxid } = input);
    validateTerms(terms, { allowedTokens: s.allowedTokens, factory: s.factory, vaultImplementation: s.vaultImplementation });
    if (!isMainnetTransparentAddress(depositAddress)) throw new Error('deposit address is not a mainnet transparent address');
    if (typeof zcashTxid !== 'string' || !TXID_RE.test(zcashTxid)) throw new Error('Zcash transaction id is not 64 lowercase hex characters');
    rh = refHash(terms);
    id = deriveInvoiceId(terms, s.factory);
    vault = deriveInvoiceAddress(terms, { factory: s.factory, vaultImplementation: s.vaultImplementation });
  } catch (e) {
    const checks: Check[] = [
      { id: 'terms', status: 'fail', expected: 'valid terms, deposit address and transaction id', actual: localMsg(e), source: 'local', url: null },
      ...unavailableChecks(rest, 'terms are invalid'),
    ];
    return notVerifiable(checks, `invalid receipt data: ${localMsg(e)}`);
  }
  const termsCheck: Check = {
    id: 'terms',
    status: 'pass',
    expected: 'terms, deposit address and transaction id are well formed; the identifiers are recomputed from the pinned factory',
    actual: `refHash ${rh}, invoiceId ${id}, invoice address ${vault}`,
    source: 'local',
    url: null,
  };
  try {
    return await verifyWithSources({ terms, depositAddress, zcashTxid, id, vault, rh, termsCheck }, s);
  } catch (e) {
    return notVerifiable([termsCheck, ...unavailableChecks(rest, 'verification stopped on unexpected data')], `verification stopped on unexpected data: ${msg(e)}`);
  }
}

interface Ctx {
  terms: Terms;
  depositAddress: string;
  zcashTxid: string;
  id: Hex;
  vault: Address;
  rh: Hex;
  termsCheck: Check;
}

type DestRead = { hash: Hex; tx: DestinationTx } | { hash: Hex; error: string };

interface ReadTransfer { hash: Hex; amount: bigint; blockNumber: bigint; blockTime: number; logIndex: number | null; transactionIndex: number | null }

/**
 * SPEC section 7, row settlement, for the case that the last settle and the last destination transfer of the receipt
 * are in ONE block: the last InvoiceSettled event of this invoice in that block must come after that transfer. Token
 * transfers are compared by log index (the last Transfer log to the invoice address against the last InvoiceSettled
 * log). A plain native transfer has no log, so it is compared by transaction index. `unreadable` says why the order
 * could not be read; the caller then counts the payment as not yet settled.
 */
function orderInBlock(native: boolean, block: bigint, transfers: ReadTransfer[], history: SettlementHistory): { after: boolean; text: string } | { unreadable: string } {
  const what = native ? 'transaction index' : 'log index';
  const settles = history.events.filter((e) => e.blockNumber === block).map((e) => (native ? e.transactionIndex : e.logIndex));
  const arrivals = transfers.filter((x) => x.blockNumber === block).map((x) => (native ? x.transactionIndex : x.logIndex));
  if (settles.length === 0) return { unreadable: `the InvoiceSettled events of block ${block} were not read${history.reason ? ` (${history.reason})` : ''}` };
  if (settles.some((p) => p === null)) return { unreadable: `an InvoiceSettled event of block ${block} carries no ${what}` };
  if (arrivals.length === 0 || arrivals.some((p) => p === null)) return { unreadable: `the transfer of this receipt carries no ${what}` };
  const lastSettle = Math.max(...(settles as number[]));
  const lastArrival = Math.max(...(arrivals as number[]));
  const after = lastSettle > lastArrival;
  return { after, text: `${what} ${lastSettle} of the last settle, ${lastArrival} of the transfer` };
}

/**
 * A settle above the last final block, in words; null when there is none. One node is asked, for this text and for when to
 * look again: nothing is stated from it.
 */
async function newerSettle(bnb: BnbReader, factory: Address, id: Hex, lastFinal: bigint): Promise<string | null> {
  try {
    const newest: unknown = await bnb.readContract({ address: factory, abi: invoiceFactoryAbi, functionName: 'invoices', args: [id], blockTag: 'latest' });
    const last: unknown = Array.isArray(newest) ? newest[2] : null;
    return typeof last === 'bigint' && last > lastFinal ? `a settle in block ${last} is ${NOT_FINAL_YET}` : null;
  } catch {
    return null;
  }
}

async function verifyWithSources(c: Ctx, s: VerifySources): Promise<VerifyResult> {
  const { terms, depositAddress, zcashTxid, id, vault, rh, termsCheck } = c;

  // Distinct Zcash sources: the same object, the same name or the same operator counts once. One service under two
  // spellings is one service: names and operators are compared after trimming and lowercasing.
  const norm = (x: string): string => x.trim().toLowerCase();
  const nameKey = (z: ZcashSource): string => norm(z.name);
  const operatorKey = (z: ZcashSource): string => (typeof z.operator === 'string' && norm(z.operator) !== '' ? norm(z.operator) : norm(z.name));
  const zsources: ZcashSource[] = [];
  const repeated: string[] = [];
  for (const z of Array.isArray(s.zcash) ? s.zcash : []) {
    if (!z || typeof z.name !== 'string' || typeof z.getTx !== 'function') continue;
    if (zsources.some((d) => d === z || nameKey(d) === nameKey(z) || operatorKey(d) === operatorKey(z))) repeated.push(z.name);
    else zsources.push(z);
  }

  // A node must be a node of chain 56 and name its last final block. It is asked that once, before anything is read from
  // it. Without a node that can be used every BNB Chain check is unavailable.
  const opening = openBnb(s.bnb, s.wait);

  // The first reads run concurrently; results are assembled in a fixed order.
  const [routeRes, zreads, recordRes] = await Promise.all([
    (async () => {
      try {
        // parseStatusResponse keeps both hash lists exactly as the route source handed them over.
        return { ok: true as const, r: parseStatusResponse(await s.route.status(depositAddress)) };
      } catch (e) {
        return { ok: false as const, e };
      }
    })(),
    Promise.all(zsources.map((z) => readZcash(z, zcashTxid))),
    (async () => {
      const opened = await opening;
      if ('problem' in opened) return { ok: false as const, error: opened.problem };
      try {
        return { ok: true as const, record: await readSettlementRecord(opened.read, { factory: s.factory, terms }) };
      } catch (e) {
        return { ok: false as const, error: msg(e) };
      }
    })(),
  ]);

  const opened = await opening;
  const bnb = 'problem' in opened ? null : opened;
  const chainProblem = 'problem' in opened ? opened.problem : null;

  // 2. route
  const routeUrl = `${ROUTE_BASE_URL}/v0/status?depositAddress=${encodeURIComponent(depositAddress)}`;
  const routeExpected =
    'the record of this deposit address; swap type EXACT_OUTPUT from ZEC; recipient = invoice address; destination asset and amount = terms; quoted amountIn a positive integer; status SUCCESS; origin hashes contain the Zcash txid (also required for REFUNDED; when that list is empty or names several transactions under SUCCESS: the payments to the deposit address first reach the quoted amountIn with this one); a destination hash exists; a signature on the quote is the route\'s';
  let route: StatusResponse | null = null;
  let routeCheck: Check;
  let routeMismatch: string | null = null;
  /** The record is of this deposit address and these terms, but does not list the receipt's Zcash transaction. */
  let originMissing = false;
  /** SUCCESS on a record that fits, whose origin list does not single out one transaction: what it does instead. See tieByDeposit below. */
  let unclearOrigin: string | null = null;
  let signature: QuoteSignature | null = null;
  let quotedZat: bigint | null = null;
  let destHashes: Hex[] = [];
  /** What could not be read of the destination list: it is no list, or holds an entry that cannot be read. Stated in bnb-transfer only. */
  let destProblems: string[] = [];
  if (!routeRes.ok) {
    const e = routeRes.e;
    const why = e instanceof RouteError && e.httpStatus === 404 ? 'the route has no record of this deposit address (records may expire)' : msg(e);
    routeCheck = { id: 'route', status: 'unavailable', expected: routeExpected, actual: why, source: 'route status', url: routeUrl };
  } else {
    route = routeRes.r;
    const st = route.status;
    const qr: unknown = route.quoteResponse?.quoteRequest;
    const q: unknown = route.quoteResponse?.quote;
    ({ hashes: destHashes, problems: destProblems } = destinationHashes(route.swapDetails.destinationChainTxHashes));
    // The origin list goes through the same reader. A problem in it makes this check unavailable.
    const rawOrigin: unknown = route.swapDetails.originChainTxHashes;
    const originRead = readRouteHashes(rawOrigin, 'origin');
    // "Lists the transaction of this receipt" is decided on the hash text AS THE ROUTE SENT IT, in any case and with or
    // without 0x, as before draft 5: an entry that only becomes the id after trimming can be read (it is no problem of
    // the list) but is not the id of this receipt.
    const originListed = originRead.positions.some((p) => {
      const sent: unknown = ((rawOrigin as unknown[])[p - 1] as { hash?: unknown } | null)?.hash;
      return typeof sent === 'string' && sent.toLowerCase().replace(/^0x/, '') === zcashTxid;
    });
    const problems: string[] = [];
    if (!isRecord(qr) || !isRecord(q)) {
      routeCheck = { id: 'route', status: 'unavailable', expected: routeExpected, actual: `status ${st}; the record carries no quote to compare with the terms`, source: 'route status', url: routeUrl };
    } else {
      // The fields of the record are values of a remote answer: each goes through remoteText (SPEC section 7).
      if (q.depositAddress !== depositAddress) problems.push(`the record is for deposit address ${remoteText(q.depositAddress)}, not for this one`);
      if (qr.swapType !== 'EXACT_OUTPUT') problems.push(`swap type ${remoteText(qr.swapType)} is not EXACT_OUTPUT`);
      if (qr.originAsset !== ASSET_ID_ZEC) problems.push(`origin asset ${remoteText(qr.originAsset)} is not ZEC`);
      if (typeof qr.recipient !== 'string' || qr.recipient.toLowerCase() !== vault.toLowerCase()) problems.push(`recipient ${remoteText(qr.recipient)} is not the invoice address`);
      const wantAsset = routeAssetIdOf(terms.token);
      if (wantAsset === undefined || qr.destinationAsset !== wantAsset) problems.push(`destination asset ${remoteText(qr.destinationAsset)} differs from the terms`);
      if (qr.amount !== terms.amount.toString()) problems.push(`amount ${remoteText(qr.amount)} differs from the terms`);
      if (typeof q.amountIn === 'string' && /^[0-9]{1,16}$/.test(q.amountIn) && BigInt(q.amountIn) > 0n && BigInt(q.amountIn) <= MAX_ZATOSHI) quotedZat = BigInt(q.amountIn);
      else problems.push(`quoted amountIn ${remoteText(q.amountIn)} is not a positive integer`);
      signature = await checkRecordSignature(route.quoteResponse, s.routeKeys);
      if (signature === 'invalid') problems.push('the signature on the quote in the record is not one of the route: the quote was changed after it was signed, somebody else signed it, or the route has a new key that this version does not know, or left out of the record what it had signed');
      // SUCCESS and REFUNDED are statements about a transaction: the record must list the one of this receipt.
      const listedIds = new Set(originRead.hashes.map((h) => h.toLowerCase().replace(/^0x/, '')));
      if (st === 'SUCCESS' && originListed && listedIds.size > 1) unclearOrigin = ROUTE_LISTS_SEVERAL_ZCASH_TX;
      if ((st === 'SUCCESS' || st === 'REFUNDED') && !originListed) {
        if (st === 'SUCCESS' && Array.isArray(rawOrigin) && rawOrigin.length === 0) unclearOrigin = ROUTE_LISTS_NO_ZCASH_TX;
        else if (st === 'SUCCESS') problems.push('origin hashes do not contain the Zcash transaction id');
        else originMissing = true;
      }
      let status: CheckStatus;
      let actual = `status ${st}`;
      if (originRead.problems.length > 0) {
        // Nothing is stated from a record whose origin list was only partly read: not SUCCESS, not REFUNDED, not a state.
        status = 'unavailable';
        const notListed = (st === 'SUCCESS' || st === 'REFUNDED') && !originListed ? ', and the record does not list this transaction among the entries that can be read' : '';
        const also = problems.length > 0 ? `; also: ${problems.join('; ')}` : '';
        actual = `status ${st}; the origin hash list cannot be read in full (${shownEntries(originRead.problems)})${notListed}; nothing is stated from a record that was only partly read${also}`;
      } else if (problems.length > 0) {
        status = 'fail';
        routeMismatch = problems.join('; ');
        actual = `status ${st}; ${routeMismatch}`;
      } else if (st === 'SUCCESS') {
        // "A destination hash exists" passes on a hash that was READ. What could not be read of the destination list
        // is a matter of bnb-transfer and is stated there only (SPEC section 7): this check says nothing about it.
        status = destHashes.length > 0 ? 'pass' : 'pending';
        if (destHashes.length === 0) actual = destProblems.length === 0 ? 'status SUCCESS; no destination transaction hash yet' : 'status SUCCESS; no destination transaction hash was read';
      } else if (st === 'REFUNDED') {
        status = 'fail';
        if (originMissing) actual = 'status REFUNDED; the record does not list this Zcash transaction among its origin hashes';
      } else if (st === 'FAILED') status = 'fail';
      else status = 'pending';
      routeCheck = { id: 'route', status, expected: routeExpected, actual, source: 'route status', url: routeUrl };
    }
  }

  // 3 and 4. Zcash
  const expectZ =
    quotedZat === null
      ? 'the transaction asked for; mined; no transparent inputs; an output to the deposit address of at least the quoted amount'
      : `the transaction asked for; mined; no transparent inputs; one output pays ${depositAddress} at least ${quotedZat} zatoshi`;
  const expectB = 'an independent second source (another name and another operator) reports the same height, the same number of transparent inputs and the same outputs' + (unclearOrigin !== null ? `; and, as ${unclearOrigin}, says that the payments to the deposit address first reached the quoted amount with it` : '');
  const urlOf = (z: ZcashSource): string | null => {
    try {
      return typeof z.url === 'function' ? z.url(zcashTxid) : null;
    } catch {
      return null;
    }
  };
  interface Eval { status: CheckStatus; actual: string; transparentFunded: boolean; underpaid: boolean }
  const evaluate = (i: ZcashTxInfo): Eval => {
    if (i.height === null) return { status: 'pending', actual: 'the transaction is not mined yet', transparentFunded: false, underpaid: false };
    const paying = i.outputs.filter((o) => o.address === depositAddress);
    const best = paying.reduce((m, o) => (o.valueZat > m ? o.valueZat : m), 0n);
    const transparentFunded = i.transparentInputs > 0;
    const underpaid = paying.length === 0 || (quotedZat !== null && best < quotedZat);
    const actual = `height ${i.height}; ${i.transparentInputs} transparent input(s); ${paying.length} output(s) to the deposit address, largest ${best} zatoshi`;
    if (quotedZat === null) return { status: 'unavailable', actual: `${actual}; the quoted amount is unknown`, transparentFunded, underpaid };
    return { status: !transparentFunded && !underpaid ? 'pass' : 'fail', actual, transparentFunded, underpaid };
  };
  const txAt = (k: number): ZcashTxInfo | null => {
    const r = zreads[k];
    return r && r.res === 'tx' ? r.info : null;
  };
  const errorsOf = (ks: number[]): string => ks.map((k) => `${(zsources[k] as ZcashSource).name}: ${(zreads[k] as { message: string }).message}`).join('; ');
  const all = zsources.map((_, k) => k);
  // Source A: the first source with the transaction in a block; else the first that knows it; else the first that answered.
  let ia = all.find((k) => (txAt(k)?.height ?? null) !== null);
  if (ia === undefined) ia = all.find((k) => txAt(k) !== null);
  if (ia === undefined) ia = all.find((k) => zreads[k]?.res === 'none');
  const infoA = ia === undefined ? null : txAt(ia);
  const minedA = infoA !== null && infoA.height !== null ? infoA : null;
  let aCheck: Check;
  let evalA: Eval | null = null;
  if (zsources.length === 0) {
    aCheck = { id: 'zcash-a', status: 'unavailable', expected: expectZ, actual: 'no Zcash source was given', source: '-', url: null };
  } else if (ia === undefined) {
    aCheck = { id: 'zcash-a', status: 'unavailable', expected: expectZ, actual: `no Zcash source answered (${errorsOf(all)})`, source: zsources.map((z) => z.name).join(', '), url: null };
  } else {
    const z = zsources[ia] as ZcashSource;
    if (infoA === null) aCheck = { id: 'zcash-a', status: 'pending', expected: expectZ, actual: 'transaction not found by this source', source: z.name, url: urlOf(z) };
    else {
      evalA = evaluate(infoA);
      aCheck = { id: 'zcash-a', status: evalA.status, expected: expectZ, actual: evalA.actual, source: z.name, url: urlOf(z) };
    }
  }
  // Source B: an independent source that reports the same. A source that reports something else makes the check fail.
  const others = all.filter((k) => k !== ia);
  const agreeing: number[] = [];
  const differing: number[] = [];
  const notConfirming: number[] = [];
  const failing: number[] = [];
  for (const k of others) {
    const r = zreads[k] as ZRead;
    if (r.res === 'error') failing.push(k);
    else if (r.res === 'none' || r.info.height === null) notConfirming.push(k);
    else if (minedA && sameTxFacts(r.info, minedA)) agreeing.push(k);
    else differing.push(k);
  }
  let bCheck: Check;
  let disagree: string | null = null;
  let unconfirmedBy: string | null = null;
  const nameAt = (k: number): string => (zsources[k] as ZcashSource).name;
  const bOf = (k: number, status: CheckStatus, actual: string): Check => ({ id: 'zcash-b', status, expected: expectB, actual, source: nameAt(k), url: urlOf(zsources[k] as ZcashSource) });
  if (differing.length > 0 && minedA) {
    const k = differing[0] as number;
    const i = txAt(k) as ZcashTxInfo;
    disagree = `${nameAt(ia as number)} and ${nameAt(k)} report different heights, transparent inputs or outputs`;
    bCheck = bOf(k, 'fail', `height ${i.height}; ${i.transparentInputs} transparent input(s); ${i.outputs.length} output(s); DISAGREES with ${nameAt(ia as number)}`);
  } else if (agreeing.length > 0 && evalA) {
    const k = agreeing[0] as number;
    bCheck = bOf(k, evalA.status, `${evalA.actual}; the same as ${nameAt(ia as number)}`);
  } else if (notConfirming.length > 0) {
    const k = notConfirming[0] as number;
    unconfirmedBy = nameAt(k);
    bCheck = bOf(k, 'pending', txAt(k) ? 'the transaction is not mined yet according to this source' : 'transaction not found by this source');
  } else if (failing.length > 0) {
    bCheck = { id: 'zcash-b', status: 'unavailable', expected: expectB, actual: `no independent second source answered (${errorsOf(failing)})`, source: failing.map(nameAt).join(', '), url: null };
  } else {
    const why = repeated.length > 0 ? `no independent second source: ${repeated.join(', ')} is the same source as one already asked` : 'no independent second source was given';
    bCheck = { id: 'zcash-b', status: 'unavailable', expected: expectB, actual: why, source: '-', url: null };
  }
  // The sources in use: the first one that reports the transaction as mined, and every independent source that agrees.
  const usedIdx = minedA ? [ia as number, ...agreeing] : [];
  const trustNames = usedIdx.map(nameAt);
  const labelAt = (k: number): string => {
    const z = zsources[k] as ZcashSource;
    return typeof z.label === 'string' && z.label !== '' ? z.label : z.name;
  };
  const trustLabels = usedIdx.map(labelAt);
  const recomputedBy = usedIdx.filter((k) => txAt(k)?.idCheckedFromBytes === true).map(nameAt);
  // The Zcash block time is the LATEST one reported by the sources in use: when they give different times the order
  // rule is applied to the one that is hardest to satisfy. Null when none of them reports a time.
  const blockTimes = usedIdx.map((k) => txAt(k)?.blockTime ?? null).filter((t): t is number => t !== null);
  const zcashTime = blockTimes.length === 0 ? null : blockTimes.reduce((m, t) => (t > m ? t : m));
  const transparentSeen = all.some((k) => {
    const i = txAt(k);
    return i !== null && i.height !== null && i.transparentInputs > 0;
  });

  // 2, continued: a finished record can list no Zcash transaction for good (seen on the live route), or several, and only
  // one of them paid for the swap. The deposit address is made for one quote, so that is the transaction with which the
  // payments to it first reached the quoted amount. Dust of a stranger before it does not count, and neither does what came
  // later. The amount that the record names as deposited is not compared: how the route counts a second payment in it is
  // not known, and it adds nothing to this. `untied`: why that is not shown, without a contradiction.
  let untied: string | null = null;
  /** The sources that named this transaction; empty while the record is not tied this way. */
  let completedSaidBy: string[] = [];
  /** Why the others did not say which one it was. */
  let completedNotSaid = '';
  const tieByDeposit = async (amount: bigint): Promise<{ status: CheckStatus; text: string }> => {
    const not = (status: CheckStatus, text: string): { status: CheckStatus; text: string } => ({ status, text: `${unclearOrigin}, and ${text}` });
    if (minedA === null) return aCheck.status === 'unavailable' ? not('unavailable', 'no Zcash source shows what this transaction pays') : not('pending', 'no Zcash source shows this transaction in a block');
    if (disagree !== null) return not('unavailable', 'the Zcash sources report different details of this transaction');
    if (agreeing.length === 0 && notConfirming.length > 0) return not('pending', `only ${nameAt(ia as number)} shows this transaction in a block`);
    const same: string[] = [];
    const other: string[] = [];
    const mute: string[] = [];
    await Promise.all(
      zsources.map(async (z) => {
        if (typeof z.coveringPaymentTo !== 'function') return;
        try {
          const completing: unknown = await z.coveringPaymentTo(depositAddress, amount);
          if (typeof completing !== 'string' || !TXID_RE.test(completing)) mute.push(`${z.name}: names no transaction`);
          else (completing === zcashTxid ? same : other).push(z.name);
        } catch (e) {
          mute.push(`${z.name}: ${msg(e)}`);
        }
      }),
    );
    if (other.length > 0) return not('fail', `${listOf(other.sort())} ${other.length === 1 ? 'names' : 'name'} another transaction as the one that completed the quoted amount at the deposit address`);
    if (same.length === 0) return not('unavailable', `no Zcash source could say which transaction completed the quoted amount at the deposit address${mute.length > 0 ? ` (${shownEntries(mute.sort())})` : ''}`);
    completedSaidBy = same;
    if (mute.length > 0) completedNotSaid = ` (${shownEntries(mute.sort())})`;
    return {
      status: 'pass',
      text: `${unclearOrigin}; this one is tied to the record by the one-time deposit address: with it the payments to that address first reached the quoted ${amount} zatoshi (${listOf(same.sort())})`,
    };
  };
  if (unclearOrigin !== null && quotedZat !== null && (routeCheck.status === 'pass' || routeCheck.status === 'pending')) {
    const tie = await tieByDeposit(quotedZat);
    if (tie.status === 'fail') routeMismatch = tie.text;
    else if (tie.status !== 'pass') untied = tie.text;
    routeCheck = { ...routeCheck, status: tie.status === 'pass' ? routeCheck.status : tie.status, actual: `${routeCheck.actual}; ${tie.text}` };
  }
  // Which payment completed the amount is a Zcash fact like the others: when one source alone states it, no second source
  // reports the same facts, although it may report the same transaction.
  const soleWitness = completedSaidBy.length === 1 ? zsources.findIndex((z) => z.name === completedSaidBy[0]) : -1;
  if (soleWitness >= 0 && agreeing.length > 0) bCheck = { ...bCheck, status: bCheck.status === 'pass' ? 'unavailable' : bCheck.status, actual: `${bCheck.actual}; that ${FIRST_PAYMENT_BY_ONE_SOURCE} ${nameAt(soleWitness)} alone${completedNotSaid}` };

  // 5. BNB Chain transfer
  const nativeToken = terms.token === NATIVE_TOKEN;
  const bnbSource = 'BNB Chain RPC';
  const bnbExpected = `chain id 56; the same facts from two nodes of different operators, in blocks that are final; each destination transaction succeeded and transfers token ${terms.token} to ${vault} (one entry may be the Zcash refund of a surplus); the transfers sum to at least ${terms.amount}; the amount is reached at or before expiry ${terms.expiry}; the latest Zcash block time reported is not more than two hours later`;
  /** Why the destination list is not read, in words; null when it is read in full. */
  const destListProblem =
    destProblems.length > 0
      ? `the route record lists ${destProblems.length} destination ${destProblems.length === 1 ? 'entry' : 'entries'} that cannot be read as a transaction hash (${shownEntries(destProblems)}); nothing is stated from a record that was only partly read`
      : destHashes.length > MAX_DESTINATION_TRANSACTIONS
        ? `the route record lists ${destHashes.length} different destination transactions; more than ${MAX_DESTINATION_TRANSACTIONS} are not read, and nothing is stated from a part of them`
        : null;
  // Nothing is read from a reader of another chain, and nothing from a record whose list is not read in full.
  const readable = bnb !== null && destListProblem === null ? destHashes : [];
  const destReads: DestRead[] = await Promise.all(
    readable.map(async (hash): Promise<DestRead> => {
      try {
        // `readable` is empty without a node that can be used.
        return { hash, tx: await readDestinationTx((bnb as NonNullable<typeof bnb>).read, { txHash: hash, token: terms.token, invoiceAddress: vault, finalBlock: bnb?.finalBlock }) };
      } catch (e) {
        return { hash, error: msg(e) };
      }
    }),
  );
  const transfers: ReadTransfer[] = [];
  const readErrors: string[] = [];
  const notVisible: Hex[] = [];
  const notFinalYet: string[] = [];
  const notPaying: string[] = [];
  const hiddenNative: Hex[] = [];
  for (const d of destReads) {
    if ('error' in d) readErrors.push(`${d.hash}: ${d.error}`);
    else if (d.tx.state === 'not-found') notVisible.push(d.hash);
    else if (d.tx.state === 'not-final') notFinalYet.push(`${d.hash} is in block ${d.tx.blockNumber}`);
    else if (d.tx.state === 'reverted') notPaying.push(`${d.hash} reverted`);
    else if (d.tx.amount === 0n) {
      if (nativeToken) hiddenNative.push(d.hash);
      else notPaying.push(`${d.hash} carries no transfer of the token to the invoice address`);
    } else transfers.push({ hash: d.hash, amount: d.tx.amount, blockNumber: d.tx.blockNumber, blockTime: d.tx.blockTime, logIndex: d.tx.logIndex, transactionIndex: d.tx.transactionIndex });
  }
  transfers.sort((x, y) => (x.blockNumber < y.blockNumber ? -1 : x.blockNumber > y.blockNumber ? 1 : x.hash < y.hash ? -1 : 1));
  let received = 0n;
  let reachedAt: number | null = null;
  for (const x of transfers) {
    received += x.amount;
    if (reachedAt === null && received >= terms.amount) reachedAt = x.blockTime;
  }
  // When a surplus is paid back, the route lists the Zcash id of that refund among the destination hashes (seen on the
  // live route). One entry is taken for it, and only on evidence: BNB Chain does not know it; everything else on the
  // list was read and covers the terms; the record names a refunded amount; every Zcash source that answers has it in a
  // block, not below the deposit, and reports the same; and it pays the refund address of the record, unless that is a
  // shielded one, which nobody can read. The most it may pay there is what was deposited and not used: refundedAmount is
  // an estimate after an expected fee, and the real refund seen paid more than that, because the fee was lower.
  let refund: { hash: Hex; text: string } | null = null;
  const refunded = zatoshiOf(route?.swapDetails.refundedAmount);
  const [deposited, used] = [zatoshiOf(route?.swapDetails.depositedAmount), zatoshiOf(route?.swapDetails.amountIn)];
  const unused = deposited !== null && used !== null ? deposited - used : 0n;
  const odd = notVisible.length === 1 && transfers.length === readable.length - 1 && reachedAt !== null ? (notVisible[0] as Hex) : null;
  if (odd !== null && odd.slice(2) !== zcashTxid && route?.status === 'SUCCESS' && refunded !== null && minedA !== null) {
    const refundTo: unknown = route.quoteResponse?.quoteRequest?.refundTo;
    const isOpen = isMainnetTransparentAddress(refundTo as string);
    const reads = await Promise.all(zsources.map((z) => readZcash(z, odd.slice(2))));
    const answered = all.filter((k) => reads[k]?.res !== 'error');
    const infos = answered.flatMap((k) => { const x = reads[k] as ZRead; return x.res === 'tx' ? [x.info] : []; });
    const [back] = infos;
    if (
      back !== undefined && infos.length === answered.length && infos.every((i) => sameTxFacts(i, back))
      && back.height !== null && back.height >= (minedA.height as number)
      && (isOpen ? paidTo(back, refundTo as string) > 0n && paidTo(back, refundTo as string) <= unused : typeof refundTo === 'string' && /^(u1|zs1)[0-9a-z]+$/.test(refundTo))
    ) {
      const what = isOpen
        ? 'the refund of the surplus that the record names'
        : 'taken for the refund of the surplus that the record names; its refund address is shielded, so the amount and the receiver cannot be read';
      refund = { hash: odd, text: `the Zcash transaction ${odd.slice(2)} (${listOf(answered.map(nameAt))}): ${what}` };
    }
  }
  /** A link is given only for a list that was read in full. */
  const linked = destListProblem === null ? destHashes.find((h) => h !== refund?.hash) : undefined;
  const bnbUrl = linked ? bscTx(linked) : null;
  const allRead = readable.length > 0 && transfers.length === readable.length - (refund === null ? 0 : 1);
  /** The block of the last destination transfer of this receipt; null unless every listed transaction was read. */
  const lastTransferBlock = allRead ? (transfers[transfers.length - 1] as { blockNumber: bigint }).blockNumber : null;
  const late = reachedAt !== null && BigInt(reachedAt) > terms.expiry;
  const orderBad = reachedAt !== null && zcashTime !== null && zcashTime > reachedAt + ZCASH_AFTER_BNB_MAX_SECONDS;
  const cameText = `received ${received} in ${transfers.length} transaction(s); amount reached at ${reachedAt} (${late ? `late by ${BigInt(reachedAt as number) - terms.expiry} s` : 'on time'})`;
  /** The transfers that were read cover the terms, and BNB Chain does not know another entry of the list. */
  const isOpenEntry = reachedAt !== null && notVisible.length > 0 && refund === null;
  let bnbStatus: CheckStatus;
  let bnbActual: string;
  let bnbBad: string | null = null;
  /** Every transfer was read, and the order rule could not be applied for want of a Zcash block time. */
  let noBlockTime = false;
  if (destListProblem !== null) {
    // An entry that cannot be read is named before any other problem (SPEC section 7, row bnb-transfer); a reader of
    // another chain is a second statement behind it.
    bnbStatus = 'unavailable';
    bnbActual = chainProblem === null ? destListProblem : `${destListProblem}. Separately: ${chainProblem}`;
  } else if (chainProblem !== null) {
    bnbStatus = 'unavailable';
    bnbActual = chainProblem;
  } else if (destHashes.length === 0) {
    bnbStatus = route ? 'pending' : 'unavailable';
    bnbActual = route ? 'the route has not reported a destination transaction' : 'no route record to find the destination transaction';
  } else if (readErrors.length > 0) {
    bnbStatus = 'unavailable';
    bnbActual = `a BNB Chain read failed (${shownEntries(readErrors)})`;
  } else if (notPaying.length > 0) {
    bnbStatus = 'fail';
    bnbBad = `destination transaction ${shownEntries(notPaying)}`;
    bnbActual = bnbBad;
  } else if (notFinalYet.length > 0) {
    bnbStatus = 'pending';
    bnbActual = `destination transaction ${shownEntries(notFinalYet)}, which is ${NOT_FINAL_YET}`;
  } else if (hiddenNative.length > 0) {
    bnbStatus = 'unavailable';
    bnbActual = `no direct native transfer to the invoice address in ${shownEntries(hiddenNative, ', ')}; transfers made inside a contract call are not visible without traces`;
  } else if (isOpenEntry) {
    // The money came. What is open is the rest of the list, and the text says that and no more.
    const n = notVisible.length;
    bnbStatus = 'pending';
    bnbActual = `${cameText}; not accounted for yet: ${n} more ${n === 1 ? 'entry' : 'entries'} of the list (${shownEntries(notVisible.map((h) => h.slice(2)), ', ')}): BNB Chain does not know ${n === 1 ? 'it, and it is' : 'them, and they are'} not shown to be the Zcash refund of a surplus`;
  } else if (notVisible.length > 0 && refund === null) {
    bnbStatus = 'pending';
    bnbActual = `destination transaction ${shownEntries(notVisible, ', ')} is not visible on BNB Chain yet`;
  } else if (zcashTime === null) {
    // The two-hour rule is never skipped: without a Zcash block time this check cannot say pass or fail.
    noBlockTime = true;
    bnbStatus = 'unavailable';
    bnbActual = `received ${received} in ${transfers.length} transaction(s); no Zcash source gave a block time: order not checked`;
  } else if (reachedAt === null) {
    bnbStatus = 'fail';
    bnbActual = `received ${received}, less than ${terms.amount}`;
  } else {
    const order = orderBad ? `the latest Zcash block time reported (${zcashTime}) is more than two hours later` : `Zcash block time ${zcashTime} in order`;
    bnbStatus = late || orderBad ? 'fail' : 'pass';
    bnbActual = `${cameText}; ${order}`;
    if (refund !== null) bnbActual += `; one more entry of the list is ${refund.text}`;
  }
  const bnbCheck: Check = { id: 'bnb-transfer', status: bnbStatus, expected: bnbExpected, actual: bnbActual, source: bnbSource, url: bnbUrl };

  // 6. settlement: the record in contract storage decides; the events are detail.
  const settlementExpected = `invoices(${id}) on the pinned factory ${s.factory}: totalPaid >= ${terms.amount}, and lastSettledBlock not lower than the block of the last destination transfer of this receipt; when both are one block, the last InvoiceSettled event of that block after that transfer; apart from that order the InvoiceSettled events are detail`;
  const settlementSource = 'BNB Chain RPC (eth_call on the pinned factory)';
  const factoryUrl = `https://bscscan.com/address/${s.factory}`;
  let record: SettlementRecord | null = null;
  let history: SettlementHistory | null = null;
  let settleCheck: Check;
  /**
   * Settled for THIS receipt: the record covers the amount and the last settle is not older than the receipt's last
   * transfer. In one block, "not older" is read off the positions inside the block.
   */
  let settled = false;
  let orderRead = false;
  /** Why the receipt counts as not yet settled although the last settle is in the block of its last transfer. */
  let sameBlockReason: string | null = null;
  /** A settle that is there, in a block that is not final yet. */
  let settleNotFinal: string | null = null;
  if (!recordRes.ok || bnb === null) {
    const error = recordRes.ok ? chainProblem : recordRes.error;
    settleCheck = { id: 'settlement', status: 'unavailable', expected: settlementExpected, actual: `the settlement record could not be read: ${error}`, source: settlementSource, url: factoryUrl };
  } else {
    record = recordRes.record;
    history = await readSettlementHistory(bnb.read, {
      factory: s.factory,
      invoiceId: id,
      record, // carries firstSettledBlock: a walk that stops at the bound still shows the first settlement
      expect: { payee: terms.payee, token: terms.token, amountDue: terms.amount, expiry: terms.expiry, refHash: rh, vault },
    });
    const covered = record.totalPaid >= terms.amount;
    // Draft 4 (R4-F8): a settle in the block of the transfer counts only when it comes after the transfer.
    const sameBlock = covered && lastTransferBlock !== null && record.lastSettledBlock === lastTransferBlock;
    orderRead = sameBlock;
    const order = sameBlock ? orderInBlock(nativeToken, lastTransferBlock as bigint, transfers, history) : null;
    settled = covered && lastTransferBlock !== null && (record.lastSettledBlock > lastTransferBlock || (order !== null && 'after' in order && order.after));
    if (order !== null && !settled) {
      sameBlockReason =
        'unreadable' in order
          ? `the last settle and the last transfer of this receipt are both in block ${lastTransferBlock}, and the order inside the block could not be read: ${order.unreadable}`
          : `the last settle of block ${lastTransferBlock} ran BEFORE the transfer of this receipt in the same block (${order.text})`;
    }
    if (!settled && lastTransferBlock !== null) settleNotFinal = await newerSettle(bnb.read, s.factory, id, record.lastSettledBlock);
    // Covered by the record, but not yet for this receipt: either its last transfer came after the last settle (the
    // funds wait at the invoice address: pending), or no transfer of this receipt was read (not comparable: unavailable).
    const status: CheckStatus = settled ? 'pass' : covered ? (lastTransferBlock !== null ? 'pending' : 'unavailable') : reachedAt !== null || record.totalPaid === 0n ? 'pending' : 'fail';
    const coverText = !covered
      ? ''
      : lastTransferBlock === null
        ? `; ${transfers.length === 0 ? 'no destination transfer of this receipt was read' : 'not every destination entry of this receipt is accounted for'}, so it cannot be told whether the record covers this payment`
        : settled
          ? `; last settle in block ${record.lastSettledBlock}, at or after the last transfer of this receipt (block ${lastTransferBlock})${order !== null && 'after' in order ? `: the same block, the settle after the transfer (${order.text})` : ''}`
          : sameBlockReason !== null
            ? `; ${sameBlockReason}: this payment counts as not yet settled`
            : `; last settle in block ${record.lastSettledBlock}, BEFORE the last transfer of this receipt (block ${lastTransferBlock}): this payment waits at the invoice address`;
    const historyText =
      record.settlements === 0n
        ? 'no settle yet; anyone can call settle'
        : `history ${history.status}: ${history.events.length} of ${record.settlements} event(s) read${history.reason ? ` (${history.reason})` : ''}${history.ignoredLogs > 0 ? `; ${history.ignoredLogs} log(s) ignored` : ''}`;
    const pendingText = record.pending === null ? '' : `; ${record.pending} waiting at the invoice address`;
    const last = history.events[history.events.length - 1];
    settleCheck = {
      id: 'settlement',
      status,
      expected: settlementExpected,
      actual: `totalPaid ${record.totalPaid} of ${terms.amount} in ${record.settlements} settlement(s)${coverText}${pendingText}; ${historyText}${settleNotFinal === null ? '' : `; ${settleNotFinal}`}`,
      source: settlementSource,
      url: last && last.txHash ? bscTx(last.txHash) : factoryUrl,
    };
  }

  // Answers that contradict each other: the record may still be the same, but nothing is stated on such ground.
  const bnbDiffers = bnb?.difference() ?? null;
  if (bnbDiffers !== null && settleCheck.status !== 'unavailable') settleCheck = { ...settleCheck, status: 'unavailable', actual: `${settleCheck.actual}; ${bnbDiffers}` };

  // What the signature says stands behind everything else in this check; the reasons below do not repeat it. It says
  // nothing about a record that is not used.
  const signatureText = signature === null || signature === 'invalid' || (routeCheck.status !== 'pass' && routeCheck.status !== 'pending') ? '' : `; ${SIGNATURE_TEXT[signature]}`;
  const checks = [termsCheck, { ...routeCheck, actual: `${routeCheck.actual}${signatureText}` }, aCheck, bCheck, bnbCheck, settleCheck];
  /** The order inside a block is read from the events; elsewhere they are detail, and one node is enough for them. */
  const oneNode = bnb === null ? null : (bnb.aloneFor('transfer') ?? bnb.aloneFor('record') ?? (orderRead ? bnb.aloneFor('history') : null));
  const facts: Record<VerdictFlag, boolean> = {
    LATE: late,
    FUNDED_FROM_TRANSPARENT: transparentSeen,
    // Exactly when the Zcash facts in use rest on one independent source: counted, never read off the status of zcash-b.
    // Which payment completed the amount is one of these facts when the record is tied by it.
    SINGLE_ZCASH_SOURCE: usedIdx.length === 1 || soleWitness >= 0,
    SINGLE_BNB_NODE: oneNode !== null,
    OVERPAID: (record !== null && record.totalPaid > terms.amount) || (allRead && received > terms.amount),
    HISTORY_INCOMPLETE: record !== null && history !== null && record.settlements > 0n && history.status !== 'complete',
  };
  const flags = VERDICT_FLAGS.filter((f) => facts[f]);
  const trust = trustOf(trustNames, recomputedBy, trustLabels, minedA ? differing.map(labelAt) : [], minedA ? notConfirming.map(labelAt) : []);
  if (soleWitness >= 0) trust.statement += ` That ${FIRST_PAYMENT_BY_ONE_SOURCE} ${labelAt(soleWitness)} alone.`;
  trust.bnbNodes = bnb === null ? [] : bnb.operators().filter((o) => o !== '');
  if (minedA && recomputedBy.length > 0) trust.statement += ` What the transaction pays, and from what, follows from its id, which was recomputed from the bytes that ${listOf(usedIdx.filter((k) => txAt(k)?.idCheckedFromBytes === true).map(labelAt))} handed over. Its block, its time and the order of payments rest on the services.`;
  if (oneNode !== null) trust.statement += ` The BNB Chain details come from one node only${oneNode === '' ? '' : ` (${oneNode})`}.`;
  else if (trust.bnbNodes.length > 0) trust.statement += ` The BNB Chain details come from nodes of ${listOf(trust.bnbNodes)}; the page compared their answers.`;
  if (minedA && route?.status === 'SUCCESS') trust.statement += ` ${ROUTE_ALONE_LINKS}`;
  const done = (code: VerdictCode, reason: string | null = null): VerifyResult => ({
    checks,
    verdict: { code, label: VERDICT_HEADLINES[code], reason, flags },
    notFinal: (code === 'IN_PROGRESS' && notFinalYet.length > 0 && notVisible.length === 0) || (code === 'AWAITING_SETTLEMENT' && settleNotFinal !== null),
    trust,
    settlement: { record, history },
  });

  // Verdict, first match wins. A verdict that states a fact is never derived from a check that is unavailable.
  if ((routeCheck.status === 'unavailable' && untied === null) || route === null) return done('NOT_VERIFIABLE', `route record unavailable: ${routeCheck.actual}`);
  if (routeMismatch) return done('NOT_VERIFIABLE', `route record does not match the terms or the deposit address: ${routeMismatch}`);
  if (route.status === 'FAILED') return done('NOT_VERIFIABLE', 'the route reports FAILED');
  // A destination list that is no list, or an entry that cannot be read (no object with a text hash, or a text that is
  // not a transaction hash): whatever state the route reports, no verdict (not "in progress", not "refunded", not a
  // paid one) is stated from a record that was only partly read. The list problem is named first; a reader of another
  // chain is a second statement (bnbCheck.actual carries both, in that order).
  if (destListProblem !== null) return done('NOT_VERIFIABLE', `the destination hash list of the route record cannot be read in full: ${bnbCheck.actual}`);
  if (route.status === 'REFUNDED') {
    // REFUNDED is a statement about this transaction, not about the deposit address.
    if (originMissing) return done('NOT_VERIFIABLE', 'the route reports REFUNDED, but its record does not list this transaction among its origin hashes');
    return done('REFUNDED');
  }
  if (route.status !== 'SUCCESS') return done('IN_PROGRESS', `the route is in state ${route.status}`);
  if (disagree) return done('NOT_VERIFIABLE', `Zcash sources disagree: ${disagree}`);
  if (minedA === null || evalA === null) {
    if (aCheck.status === 'unavailable') return done('NOT_VERIFIABLE', `no Zcash source could be read: ${aCheck.actual}`);
    return done('NOT_VERIFIABLE', `the Zcash transaction is not confirmed by any source: ${aCheck.actual}`);
  }
  if (quotedZat === null) return done('NOT_VERIFIABLE', 'the quoted amount is unknown');
  if (bCheck.status === 'pending') return done('NOT_VERIFIABLE', `only ${trustNames.join(', ')} confirms the Zcash transaction; ${unconfirmedBy ?? 'the second source'} does not`);
  if (untied !== null) return done('NOT_VERIFIABLE', `route record not tied to this transaction: ${untied}`);
  if (evalA.underpaid) return done('NOT_VERIFIABLE', 'the Zcash transaction does not pay the deposit address the quoted amount');
  if (noBlockTime) return done('NOT_VERIFIABLE', 'no Zcash source gave a block time, so the rule that the Zcash block is at most two hours later than the BNB Chain transfer could not be applied');
  if (bnbCheck.status === 'unavailable') return done('NOT_VERIFIABLE', `BNB Chain transfer not checkable: ${bnbCheck.actual}`);
  if (bnbBad) return done('NOT_VERIFIABLE', bnbBad);
  if (bnbDiffers !== null) return done('NOT_VERIFIABLE', `the BNB Chain nodes contradict each other: ${bnbDiffers}`);
  if (notFinalYet.length > 0) return done('IN_PROGRESS', `the route reports SUCCESS and the transfer is there, but not for good yet: ${bnbCheck.actual}`);
  if (isOpenEntry) return done('IN_PROGRESS', `the route reports SUCCESS and its destination list is not accounted for in full yet: ${bnbCheck.actual}`);
  if (bnbCheck.status === 'pending') return done('IN_PROGRESS', `the route reports SUCCESS and the destination transfer is not visible yet: ${bnbCheck.actual}`);
  if (orderBad) return done('NOT_VERIFIABLE', 'the Zcash transaction was mined more than two hours after the BNB Chain transfer it is said to fund');
  if (record === null) return done('NOT_VERIFIABLE', settleCheck.actual);
  if (reachedAt === null) return done('PARTIALLY_PAID');
  // Settled only when the record covers the amount AND the last settle is not older than this receipt's last transfer
  // (inside one block: the settle after the transfer, and an order that cannot be read counts as not yet settled).
  if (!settled) return done('AWAITING_SETTLEMENT', settleNotFinal ?? sameBlockReason);
  if (late) return done('PAID_LATE');
  if (evalA.transparentFunded) return done('PAID_FROM_TRANSPARENT');
  if (bCheck.status === 'unavailable') return done('PAID_ON_TIME_SHIELDED_ONE_SOURCE');
  if (checks.every((k) => k.status === 'pass')) return done('PAID_ON_TIME_SHIELDED');
  return done('NOT_VERIFIABLE', `the checks do not support a verdict: ${checks.filter((k) => k.status !== 'pass').map((k) => `${k.id} ${k.status}`).join(', ')}`);
}
