// Receipt verification (SPEC section 7). Pure and deterministic: every read goes through an injected source,
// the clock is never read. Once the terms check has passed it never throws: a source that fails or answers with an
// unexpected shape makes its check "unavailable". Browser-safe.
import type { Address, Hex } from 'viem';
import { chainIdProblem, readDestinationTx, readSettlementHistory, readSettlementRecord, type BnbReader, type DestinationTx, type SettlementHistory, type SettlementRecord } from './bnb.js';
import { ASSET_ID_ZEC, MAX_ZATOSHI, NATIVE_TOKEN, ROUTE_BASE_URL, ZCASH_AFTER_BNB_MAX_SECONDS, routeAssetIdOf } from './constants.js';
import { invoiceAddress as deriveInvoiceAddress, invoiceId as deriveInvoiceId } from './invoice.js';
import { RouteError, parseStatusResponse, type StatusResponse } from './route.js';
import { refHash, validateTerms, type Terms } from './terms.js';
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
export const VERDICT_FLAGS = ['LATE', 'FUNDED_FROM_TRANSPARENT', 'SINGLE_ZCASH_SOURCE', 'OVERPAID', 'HISTORY_INCOMPLETE'] as const;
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
  /** Always set for NOT_VERIFIABLE and IN_PROGRESS. */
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
  bnb: BnbReader;
  /** From the app's pinned deployment file, never from a link. */
  factory: Address;
  vaultImplementation: Address;
  /** Tokens the terms may name. Default: USDT only. */
  allowedTokens?: readonly Address[];
}

export interface VerifyResult {
  checks: Check[];
  verdict: Verdict;
  /** Which sources the Zcash facts rest on. */
  trust: {
    /** Sources whose answers were used for the mapping from transaction id to content (the first one and those that agree). */
    zcashTxMapping: string[];
    /** Of those, the sources that recomputed a version 4 id from the bytes. */
    idRecomputedBy: string[];
    /** A sentence for the receipt page. */
    statement: string;
    note: string;
  };
  /** The settlement record and the event history, when they were read. The history never decides the verdict. */
  settlement: { record: SettlementRecord | null; history: SettlementHistory | null };
}

const TXID_RE = /^[0-9a-f]{64}$/;
const msg = (e: unknown): string => (e instanceof Error ? e.message.split('\n')[0] ?? e.message : String(e));
const bscTx = (h: string): string => `https://bscscan.com/tx/${h}`;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const TRUST_NOTE =
  'The id of a version 4 transaction is recomputed from its bytes where a source provides them. The id of a version 5 or 6 transaction cannot be recomputed from the transparent part, so for those the mapping from id to content rests on the named sources.';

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
 * The destination entries of a route record (SPEC section 7, row bnb-transfer): each hash is trimmed and lowercased,
 * then the list is deduplicated. A hash written without the 0x prefix is the same hash and gets the prefix.
 * An entry that is still not 0x + 64 hex is returned in `unreadable`, as text that is safe to show: the caller makes
 * the transfer check unavailable, because no verdict is stated from a record that was only partly read.
 */
function destinationHashes(rawList: unknown): { hashes: Hex[]; unreadable: string[] } {
  const hashes = new Set<Hex>();
  const unreadable: string[] = [];
  const show = (v: unknown): string => (JSON.stringify(v) ?? String(v)).slice(0, 90);
  if (rawList === undefined || rawList === null) return { hashes: [], unreadable };
  if (!Array.isArray(rawList)) return { hashes: [], unreadable: [`the list itself (${show(rawList)})`] };
  rawList.forEach((x: unknown, i) => {
    const h: unknown = isRecord(x) ? x.hash : undefined;
    const m = typeof h === 'string' ? /^(?:0x)?([0-9a-f]{64})$/.exec(h.trim().toLowerCase()) : null;
    if (m) hashes.add(`0x${m[1] as string}`);
    else unreadable.push(`entry ${i + 1}: ${show(typeof h === 'string' ? h : x)}`);
  });
  return { hashes: [...hashes], unreadable };
}

const listOf = (xs: string[]): string => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/**
 * The sentence for the receipt page (wording of spike 05). It tells three cases apart: one source answered; two or
 * more agree; sources answered and differ. `labels` are the display names of the sources in `names`; `differing` and
 * `notConfirming` are the display names of sources that answered with other details, or that answered without knowing
 * the transaction as mined.
 */
function trustOf(names: string[], recomputed: string[], labels: string[] = names, differing: string[] = [], notConfirming: string[] = []): VerifyResult['trust'] {
  let statement: string;
  if (labels.length === 0) statement = 'No Zcash source confirmed the transaction.';
  else if (differing.length > 0) statement = `${listOf(labels)} and ${listOf(differing)} answered and report different details of this transaction, so the Zcash payment is not confirmed.`;
  else if (notConfirming.length > 0) statement = `${listOf(labels)} reports the transaction as mined; ${listOf(notConfirming)} answered and does not, so the Zcash payment is not confirmed by a second source.`;
  else if (labels.length === 1) statement = `Only ${labels[0]} answered, so the Zcash payment is not confirmed by a second source.`;
  else statement = `Zcash details on this page come from ${listOf(labels)}, public services run by others; the page compared their answers and did not check the Zcash chain itself.`;
  return { zcashTxMapping: names, idRecomputedBy: recomputed, statement, note: TRUST_NOTE };
}

const unavailableChecks = (ids: CheckId[], why: string): Check[] => ids.map((id) => ({ id, status: 'unavailable', expected: '-', actual: why, source: '-', url: null }));

export async function verifyReceipt(input: ReceiptInput, s: VerifySources): Promise<VerifyResult> {
  const rest: CheckId[] = ['route', 'zcash-a', 'zcash-b', 'bnb-transfer', 'settlement'];
  const notVerifiable = (checks: Check[], reason: string): VerifyResult => ({
    checks,
    verdict: { code: 'NOT_VERIFIABLE', label: VERDICT_HEADLINES.NOT_VERIFIABLE, reason, flags: [] },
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
      { id: 'terms', status: 'fail', expected: 'valid terms, deposit address and transaction id', actual: msg(e), source: 'local', url: null },
      ...unavailableChecks(rest, 'terms are invalid'),
    ];
    return notVerifiable(checks, `invalid receipt data: ${msg(e)}`);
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

  // The BNB Chain reader must be a reader of chain 56. It is asked once, before anything is read from it; a reader of
  // another chain is never read, and every BNB Chain check is then unavailable.
  const chainProblem = await chainIdProblem(s.bnb);

  // The first reads run concurrently; results are assembled in a fixed order.
  const [routeRes, zreads, recordRes] = await Promise.all([
    (async () => {
      try {
        const raw: unknown = await s.route.status(depositAddress);
        const rawDetails: unknown = isRecord(raw) ? raw.swapDetails : undefined;
        return { ok: true as const, r: parseStatusResponse(raw), rawDest: isRecord(rawDetails) ? rawDetails.destinationChainTxHashes : undefined };
      } catch (e) {
        return { ok: false as const, e };
      }
    })(),
    Promise.all(zsources.map((z) => readZcash(z, zcashTxid))),
    (async () => {
      if (chainProblem !== null) return { ok: false as const, error: chainProblem };
      try {
        return { ok: true as const, record: await readSettlementRecord(s.bnb, { factory: s.factory, terms }) };
      } catch (e) {
        return { ok: false as const, error: msg(e) };
      }
    })(),
  ]);

  // 2. route
  const routeUrl = `${ROUTE_BASE_URL}/v0/status?depositAddress=${encodeURIComponent(depositAddress)}`;
  const routeExpected =
    'the record of this deposit address; swap type EXACT_OUTPUT from ZEC; recipient = invoice address; destination asset and amount = terms; quoted amountIn a positive integer; status SUCCESS; origin hashes contain the Zcash txid (also required for REFUNDED); a destination hash exists';
  let route: StatusResponse | null = null;
  let routeCheck: Check;
  let routeMismatch: string | null = null;
  /** The record is of this deposit address and these terms, but does not list the receipt's Zcash transaction. */
  let originMissing = false;
  let quotedZat: bigint | null = null;
  let destHashes: Hex[] = [];
  let destUnreadable: string[] = [];
  if (!routeRes.ok) {
    const e = routeRes.e;
    const why = e instanceof RouteError && e.httpStatus === 404 ? 'the route has no record of this deposit address (records may expire)' : msg(e);
    routeCheck = { id: 'route', status: 'unavailable', expected: routeExpected, actual: why, source: 'route status', url: routeUrl };
  } else {
    route = routeRes.r;
    const st = route.status;
    const qr: unknown = route.quoteResponse?.quoteRequest;
    const q: unknown = route.quoteResponse?.quote;
    ({ hashes: destHashes, unreadable: destUnreadable } = destinationHashes(routeRes.rawDest));
    const destListed = destHashes.length + destUnreadable.length;
    const problems: string[] = [];
    if (!isRecord(qr) || !isRecord(q)) {
      routeCheck = { id: 'route', status: 'unavailable', expected: routeExpected, actual: `status ${st}; the record carries no quote to compare with the terms`, source: 'route status', url: routeUrl };
    } else {
      if (q.depositAddress !== depositAddress) problems.push(`the record is for deposit address ${String(q.depositAddress)}, not for this one`);
      if (qr.swapType !== 'EXACT_OUTPUT') problems.push(`swap type ${String(qr.swapType)} is not EXACT_OUTPUT`);
      if (qr.originAsset !== ASSET_ID_ZEC) problems.push(`origin asset ${String(qr.originAsset)} is not ZEC`);
      if (typeof qr.recipient !== 'string' || qr.recipient.toLowerCase() !== vault.toLowerCase()) problems.push(`recipient ${String(qr.recipient)} is not the invoice address`);
      const wantAsset = routeAssetIdOf(terms.token);
      if (wantAsset === undefined || qr.destinationAsset !== wantAsset) problems.push(`destination asset ${String(qr.destinationAsset)} differs from the terms`);
      if (qr.amount !== terms.amount.toString()) problems.push(`amount ${String(qr.amount)} differs from the terms`);
      if (typeof q.amountIn === 'string' && /^[0-9]{1,16}$/.test(q.amountIn) && BigInt(q.amountIn) > 0n && BigInt(q.amountIn) <= MAX_ZATOSHI) quotedZat = BigInt(q.amountIn);
      else problems.push(`quoted amountIn ${String(q.amountIn)} is not a positive integer`);
      // SUCCESS and REFUNDED are statements about a transaction: the record must list the one of this receipt.
      if (st === 'SUCCESS' || st === 'REFUNDED') {
        const origin = route.swapDetails.originChainTxHashes.map((h) => h.hash.toLowerCase().replace(/^0x/, ''));
        if (!origin.includes(zcashTxid)) {
          if (st === 'SUCCESS') problems.push('origin hashes do not contain the Zcash transaction id');
          else originMissing = true;
        }
      }
      let status: CheckStatus;
      let actual = `status ${st}`;
      if (problems.length > 0) {
        status = 'fail';
        routeMismatch = problems.join('; ');
        actual = `status ${st}; ${routeMismatch}`;
      } else if (st === 'SUCCESS') {
        status = destListed > 0 ? 'pass' : 'pending';
        if (destListed === 0) actual = 'status SUCCESS; no destination transaction hash yet';
        else if (destUnreadable.length > 0) actual = `status SUCCESS; ${destUnreadable.length} of ${destListed} destination entries cannot be read as a transaction hash`;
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
  const expectB = 'an independent second source (another name and another operator) reports the same height, the same number of transparent inputs and the same outputs';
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

  // 5. BNB Chain transfer
  const nativeToken = terms.token === NATIVE_TOKEN;
  const bnbSource = 'BNB Chain RPC';
  const bnbExpected = `the reader reports chain id 56; each destination transaction succeeded and transfers token ${terms.token} to ${vault}; the transfers sum to at least ${terms.amount}; the amount is reached at or before expiry ${terms.expiry}; the latest Zcash block time reported is not more than two hours later`;
  // Nothing is read from a reader of another chain, and nothing from a record that lists an entry that cannot be read.
  const readable = chainProblem === null && destUnreadable.length === 0 ? destHashes : [];
  const destReads: DestRead[] = await Promise.all(
    readable.map(async (hash): Promise<DestRead> => {
      try {
        return { hash, tx: await readDestinationTx(s.bnb, { txHash: hash, token: terms.token, invoiceAddress: vault }) };
      } catch (e) {
        return { hash, error: msg(e) };
      }
    }),
  );
  const transfers: Array<{ hash: Hex; amount: bigint; blockNumber: bigint; blockTime: number }> = [];
  const readErrors: string[] = [];
  const notVisible: Hex[] = [];
  const notPaying: string[] = [];
  const hiddenNative: Hex[] = [];
  for (const d of destReads) {
    if ('error' in d) readErrors.push(`${d.hash}: ${d.error}`);
    else if (d.tx.state === 'not-found') notVisible.push(d.hash);
    else if (d.tx.state === 'reverted') notPaying.push(`${d.hash} reverted`);
    else if (d.tx.amount === 0n) {
      if (nativeToken) hiddenNative.push(d.hash);
      else notPaying.push(`${d.hash} carries no transfer of the token to the invoice address`);
    } else transfers.push({ hash: d.hash, amount: d.tx.amount, blockNumber: d.tx.blockNumber, blockTime: d.tx.blockTime });
  }
  transfers.sort((x, y) => (x.blockNumber < y.blockNumber ? -1 : x.blockNumber > y.blockNumber ? 1 : x.hash < y.hash ? -1 : 1));
  let received = 0n;
  let reachedAt: number | null = null;
  for (const x of transfers) {
    received += x.amount;
    if (reachedAt === null && received >= terms.amount) reachedAt = x.blockTime;
  }
  const allRead = readable.length > 0 && transfers.length === readable.length;
  /** The block of the last destination transfer of this receipt; null unless every listed transaction was read. */
  const lastTransferBlock = allRead ? (transfers[transfers.length - 1] as { blockNumber: bigint }).blockNumber : null;
  const late = reachedAt !== null && BigInt(reachedAt) > terms.expiry;
  const orderBad = reachedAt !== null && zcashTime !== null && zcashTime > reachedAt + ZCASH_AFTER_BNB_MAX_SECONDS;
  const bnbUrl = destHashes[0] ? bscTx(destHashes[0]) : null;
  let bnbStatus: CheckStatus;
  let bnbActual: string;
  let bnbBad: string | null = null;
  /** Every transfer was read, and the order rule could not be applied for want of a Zcash block time. */
  let noBlockTime = false;
  if (chainProblem !== null) {
    bnbStatus = 'unavailable';
    bnbActual = chainProblem;
  } else if (destHashes.length === 0 && destUnreadable.length === 0) {
    bnbStatus = route ? 'pending' : 'unavailable';
    bnbActual = route ? 'the route has not reported a destination transaction' : 'no route record to find the destination transaction';
  } else if (destUnreadable.length > 0) {
    bnbStatus = 'unavailable';
    bnbActual = `the route record lists ${destUnreadable.length} destination ${destUnreadable.length === 1 ? 'entry' : 'entries'} that cannot be read as a transaction hash (${destUnreadable.join('; ')}); nothing is stated from a record that was only partly read`;
  } else if (readErrors.length > 0) {
    bnbStatus = 'unavailable';
    bnbActual = `a BNB Chain read failed (${readErrors.join('; ')})`;
  } else if (notPaying.length > 0) {
    bnbStatus = 'fail';
    bnbBad = `destination transaction ${notPaying.join('; ')}`;
    bnbActual = bnbBad;
  } else if (hiddenNative.length > 0) {
    bnbStatus = 'unavailable';
    bnbActual = `no direct native transfer to the invoice address in ${hiddenNative.join(', ')}; transfers made inside a contract call are not visible without traces`;
  } else if (notVisible.length > 0) {
    bnbStatus = 'pending';
    bnbActual = `destination transaction ${notVisible.join(', ')} is not visible on BNB Chain yet`;
  } else if (zcashTime === null) {
    // The two-hour rule is never skipped: without a Zcash block time this check cannot say pass or fail.
    noBlockTime = true;
    bnbStatus = 'unavailable';
    bnbActual = `received ${received} in ${transfers.length} transaction(s); no Zcash source gave a block time: order not checked`;
  } else if (reachedAt === null) {
    bnbStatus = 'fail';
    bnbActual = `received ${received}, less than ${terms.amount}`;
  } else {
    const timing = late ? `late by ${BigInt(reachedAt) - terms.expiry} s` : 'on time';
    const order = orderBad ? `the latest Zcash block time reported (${zcashTime}) is more than two hours later` : `Zcash block time ${zcashTime} in order`;
    bnbStatus = late || orderBad ? 'fail' : 'pass';
    bnbActual = `received ${received} in ${transfers.length} transaction(s); amount reached at ${reachedAt} (${timing}); ${order}`;
  }
  const bnbCheck: Check = { id: 'bnb-transfer', status: bnbStatus, expected: bnbExpected, actual: bnbActual, source: bnbSource, url: bnbUrl };

  // 6. settlement: the record in contract storage decides; the events are detail.
  const settlementExpected = `invoices(${id}) on the pinned factory ${s.factory}: totalPaid >= ${terms.amount}, and lastSettledBlock not lower than the block of the last destination transfer of this receipt; the InvoiceSettled events are detail`;
  const settlementSource = 'BNB Chain RPC (eth_call on the pinned factory)';
  const factoryUrl = `https://bscscan.com/address/${s.factory}`;
  let record: SettlementRecord | null = null;
  let history: SettlementHistory | null = null;
  let settleCheck: Check;
  /** Settled for THIS receipt: the record covers the amount and the last settle is not older than the receipt's last transfer. */
  let settled = false;
  if (!recordRes.ok) {
    settleCheck = { id: 'settlement', status: 'unavailable', expected: settlementExpected, actual: `the settlement record could not be read: ${recordRes.error}`, source: settlementSource, url: factoryUrl };
  } else {
    record = recordRes.record;
    history = await readSettlementHistory(s.bnb, {
      factory: s.factory,
      invoiceId: id,
      record, // carries firstSettledBlock: a walk that stops at the bound still shows the first settlement
      expect: { payee: terms.payee, token: terms.token, amountDue: terms.amount, expiry: terms.expiry, refHash: rh, vault },
    });
    const covered = record.totalPaid >= terms.amount;
    settled = covered && lastTransferBlock !== null && record.lastSettledBlock >= lastTransferBlock;
    // Covered by the record, but not yet for this receipt: either its last transfer came after the last settle (the
    // funds wait at the invoice address: pending), or no transfer of this receipt was read (not comparable: unavailable).
    const status: CheckStatus = settled ? 'pass' : covered ? (lastTransferBlock !== null ? 'pending' : 'unavailable') : reachedAt !== null || record.totalPaid === 0n ? 'pending' : 'fail';
    const coverText = !covered
      ? ''
      : lastTransferBlock === null
        ? '; no destination transfer of this receipt was read, so it cannot be told whether the record covers this payment'
        : settled
          ? `; last settle in block ${record.lastSettledBlock}, at or after the last transfer of this receipt (block ${lastTransferBlock})`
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
      actual: `totalPaid ${record.totalPaid} of ${terms.amount} in ${record.settlements} settlement(s)${coverText}${pendingText}; ${historyText}`,
      source: settlementSource,
      url: last && last.txHash ? bscTx(last.txHash) : factoryUrl,
    };
  }

  const checks = [termsCheck, routeCheck, aCheck, bCheck, bnbCheck, settleCheck];
  const facts: Record<VerdictFlag, boolean> = {
    LATE: late,
    FUNDED_FROM_TRANSPARENT: transparentSeen,
    // Exactly when the Zcash facts in use rest on one independent source: counted, never read off the status of zcash-b.
    SINGLE_ZCASH_SOURCE: usedIdx.length === 1,
    OVERPAID: (record !== null && record.totalPaid > terms.amount) || (allRead && received > terms.amount),
    HISTORY_INCOMPLETE: record !== null && history !== null && record.settlements > 0n && history.status !== 'complete',
  };
  const flags = VERDICT_FLAGS.filter((f) => facts[f]);
  const done = (code: VerdictCode, reason: string | null = null): VerifyResult => ({
    checks,
    verdict: { code, label: VERDICT_HEADLINES[code], reason, flags },
    trust: trustOf(trustNames, recomputedBy, trustLabels, minedA ? differing.map(labelAt) : [], minedA ? notConfirming.map(labelAt) : []),
    settlement: { record, history },
  });

  // Verdict, first match wins. A verdict that states a fact is never derived from a check that is unavailable.
  if (routeCheck.status === 'unavailable' || route === null) return done('NOT_VERIFIABLE', `route record unavailable: ${routeCheck.actual}`);
  if (routeMismatch) return done('NOT_VERIFIABLE', `route record does not match the terms or the deposit address: ${routeMismatch}`);
  if (route.status === 'FAILED') return done('NOT_VERIFIABLE', 'the route reports FAILED');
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
  if (evalA.underpaid) return done('NOT_VERIFIABLE', 'the Zcash transaction does not pay the deposit address the quoted amount');
  if (noBlockTime) return done('NOT_VERIFIABLE', 'no Zcash source gave a block time, so the rule that the Zcash block is at most two hours later than the BNB Chain transfer could not be applied');
  if (bnbCheck.status === 'unavailable') return done('NOT_VERIFIABLE', `BNB Chain transfer not checkable: ${bnbCheck.actual}`);
  if (bnbBad) return done('NOT_VERIFIABLE', bnbBad);
  if (bnbCheck.status === 'pending') return done('IN_PROGRESS', `the route reports SUCCESS and the destination transfer is not visible yet: ${bnbCheck.actual}`);
  if (orderBad) return done('NOT_VERIFIABLE', 'the Zcash transaction was mined more than two hours after the BNB Chain transfer it is said to fund');
  if (record === null) return done('NOT_VERIFIABLE', settleCheck.actual);
  if (reachedAt === null) return done('PARTIALLY_PAID');
  // Settled only when the record covers the amount AND the last settle is not older than this receipt's last transfer.
  if (!settled) return done('AWAITING_SETTLEMENT');
  if (late) return done('PAID_LATE');
  if (evalA.transparentFunded) return done('PAID_FROM_TRANSPARENT');
  if (bCheck.status === 'unavailable') return done('PAID_ON_TIME_SHIELDED_ONE_SOURCE');
  if (checks.every((k) => k.status === 'pass')) return done('PAID_ON_TIME_SHIELDED');
  return done('NOT_VERIFIABLE', `the checks do not support a verdict: ${checks.filter((k) => k.status !== 'pass').map((k) => `${k.id} ${k.status}`).join(', ')}`);
}
