// Zcash data sources. getTx resolves null when the source does not know the transaction and throws SourceError when it
// cannot answer or answers with something unexpected. Every answer is range-checked before it is returned. Browser-safe.
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import {
  BLOCKCHAIR_ZCASH_ADDRESS_URL,
  BLOCKCHAIR_ZCASH_TX_URL,
  CHAINSAFE_LIGHTWALLETD_URL,
  MAX_ZATOSHI,
  ZEC_ROCKS_OPERATOR,
  ZECBLOCK_API_URL,
} from '../constants.js';
import { errorText, own, remoteText } from '../errors.js';
import { isMainnetTransparentAddress } from './address.js';
import { coveringPayment, coveringPaymentIn, type MinedTx } from './first.js';
import { glanceTx, parseTx, type TxOutput } from './tx.js';

export interface ZcashTxOutput {
  /** Mainnet t1/t3 address, or null for non-standard scripts. */
  address: string | null;
  valueZat: bigint;
}

export interface ZcashTxInfo {
  txid: string;
  version: number;
  /** Null while the transaction is not mined in the main chain. */
  height: number | null;
  /** Unix seconds of the block, null when unknown or not mined. */
  blockTime: number | null;
  transparentInputs: number;
  outputs: ZcashTxOutput[];
  /** The hash of its block, when the source names one. For the block proof (zcash/block.ts); no verdict rests on it. */
  blockHash?: string;
  /** True when the source had the bytes and the id recomputed from them is the requested one. */
  idCheckedFromBytes?: boolean;
}

export interface ZcashSource {
  readonly name: string;
  /**
   * Who runs the service the data comes from. Two sources with the same operator count as one source in
   * verifyReceipt. Defaults to the name.
   */
  readonly operator?: string;
  /** How to name the source in a sentence shown to a reader. Defaults to the name. */
  readonly label?: string;
  getTx(txid: string): Promise<ZcashTxInfo | null>;
  /** Public page for a transaction, when the source has one. */
  url?(txid: string): string;
  /**
   * The id of the transaction in a block with which the running total of the payments to a transparent address first
   * reached `amountZat`. Payments that are too small, dust from a stranger for example, do not change the answer, and
   * neither does what comes later. Null is no answer: the total is not reached, or the source cannot tell which one it
   * was, as with two payments in one block whose order it does not say. Throws when the source cannot be read.
   * verifyReceipt asks it only for a finished route record that lists no Zcash transaction, or several (SPEC section 7).
   */
  coveringPaymentTo?(address: string, amountZat: bigint): Promise<string | null>;
}

export class SourceError extends Error {
  constructor(source: string, detail: string) {
    super(`${source}: ${detail}`);
    this.name = 'SourceError';
  }
}

type FetchFn = typeof fetch;
const TXID_RE = /^[0-9a-f]{64}$/;
const defaultFetch: FetchFn = (...a) => globalThis.fetch(...a);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/**
 * A SourceError written by this library. Its detail holds the library's own words; every value of a remote answer in
 * it went through remoteText (SPEC section 7), so verifyReceipt shows the message whole. A SourceError made elsewhere
 * is shown through remoteText like any other foreign error.
 */
const sourceError = (source: string, detail: string): SourceError => own(new SourceError(source, detail));
/** The text of an error of a transport (fetch): a remote value. */
const errText = (e: unknown): string => errorText(e);
/** The text of an error of this library's own byte parser (zcash/tx.ts): the library's words and numbers read from the bytes. */
const parserText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** NU7 (ZIP 259): from this block on a transaction of version 4 or lower is invalid, so no block can hold one. */
const NU7_HEIGHT = 3_543_405;

/**
 * Range check of a source's answer (SPEC section 7). Returns null when the answer is usable, otherwise what is wrong.
 * verifyReceipt runs it on every answer, so a source written elsewhere gets the same checks.
 */
export function txInfoProblem(info: unknown, txid: string): string | null {
  if (!isRecord(info)) return 'the answer is not an object';
  if (info.txid !== txid) return 'the answer is for another transaction id';
  if (!isCount(info.version)) return 'version is not a non-negative integer';
  if (info.height !== null && !(isCount(info.height) && info.height > 0)) return 'height is not a positive integer';
  if (info.height !== null && info.height >= NU7_HEIGHT && info.version < 5) return `a transaction of version ${info.version} cannot be in a block at or above height ${NU7_HEIGHT}`;
  if (info.blockTime !== null && !(isCount(info.blockTime) && info.blockTime > 0)) return 'block time is not a positive integer';
  if (info.blockHash !== undefined && !(typeof info.blockHash === 'string' && TXID_RE.test(info.blockHash))) return 'block hash is not 64 hexadecimal digits';
  if (!isCount(info.transparentInputs)) return 'transparent input count is not a non-negative integer';
  if (!Array.isArray(info.outputs)) return 'outputs are not a list';
  for (const o of info.outputs as unknown[]) {
    if (!isRecord(o)) return 'an output is not an object';
    if (typeof o.valueZat !== 'bigint' || o.valueZat < 0n || o.valueZat > MAX_ZATOSHI) return 'an output value is out of range';
    if (o.address !== null && !(typeof o.address === 'string' && isMainnetTransparentAddress(o.address))) return 'an output address is neither absent nor a mainnet t1/t3 address';
  }
  return null;
}

/**
 * Whether two answers report the same facts about a transaction: the same height, the same number of transparent
 * inputs and the same outputs. The comparison is structural (SPEC section 7): the outputs are put in order and compared
 * pair by pair, address with address and value with value. Nothing is joined into a string, so no choice of address
 * text can make two different lists look alike. The block time is not part of it: verifyReceipt uses the latest one.
 */
export function sameTxFacts(a: ZcashTxInfo, b: ZcashTxInfo): boolean {
  if (a.height !== b.height || a.transparentInputs !== b.transparentInputs || a.outputs.length !== b.outputs.length) return false;
  const order = (x: ZcashTxOutput, y: ZcashTxOutput): number => {
    if (x.address !== y.address) {
      if (x.address === null) return -1;
      if (y.address === null) return 1;
      return x.address < y.address ? -1 : 1;
    }
    return x.valueZat < y.valueZat ? -1 : x.valueZat > y.valueZat ? 1 : 0;
  };
  const as = [...a.outputs].sort(order);
  const bs = [...b.outputs].sort(order);
  return as.every((o, i) => o.address === (bs[i] as ZcashTxOutput).address && o.valueZat === (bs[i] as ZcashTxOutput).valueZat);
}

/** What a source makes of raw bytes. `txid` is null when the reader does not recompute it. */
interface BytesReader {
  read(rawHex: string): { txid: string | null; version: number; transparentInputs: number; outputs: TxOutput[] };
  /** For a list of raw transactions, whose ids only the whole reader knows. */
  covering?: typeof coveringPaymentIn;
}
/**
 * The whole reader is 5 kB of a page, and only a receipt rests on what a transaction pays. So a source is handed its reader,
 * and a page that takes payerZcashSources does not bring the whole one along.
 */
const WHOLE: BytesReader = { read: parseTx, covering: coveringPaymentIn };
const GLANCE: BytesReader = { read: glanceTx };

interface RawAnswer { source: string; txid: string; rawHex: string; height: number | null; blockTime: number | null }

function infoFrom({ read }: BytesReader, { source, txid, rawHex, height, blockTime }: RawAnswer): ZcashTxInfo {
  let tx;
  try {
    tx = read(rawHex);
  } catch (e) {
    throw sourceError(source, `transaction bytes not usable: ${parserText(e)}`);
  }
  if (tx.txid !== null && tx.txid !== txid) throw sourceError(source, 'the bytes do not hash to the requested transaction id');
  const info: ZcashTxInfo = {
    txid,
    version: tx.version,
    height,
    blockTime,
    transparentInputs: tx.transparentInputs,
    outputs: tx.outputs.map((o) => ({ address: o.address, valueZat: o.valueZat })),
    idCheckedFromBytes: tx.txid !== null,
  };
  const problem = txInfoProblem(info, txid);
  if (problem) throw sourceError(source, problem);
  return info;
}

/**
 * Builds a ZcashTxInfo from raw transaction bytes. The bytes prove themselves: they must be one whole transaction whose
 * id, recomputed from them, is the requested one. Only the block and its time rest on the word of the source.
 */
export const txInfoFromRaw = (answer: RawAnswer): ZcashTxInfo => infoFrom(WHOLE, answer);

/** The pause before a question is put once more, and how soon the first try must have failed for that. */
const AGAIN_AFTER_MS = 1_000;
const FAILED_SOON_MS = 5_000;
/** Answers of a server or a gateway in trouble. "Too many questions" (429, 430) is not one: asking again makes that worse. */
const PASSING_TROUBLE: readonly number[] = [500, 502, 503, 504];

/**
 * One question, put a second time after a pause when the connection failed or the server was in trouble, and only when
 * that came soon. After a slow failure (a time limit, whoever set it) the reader has waited long enough, and other
 * sources are asked as well.
 */
async function ask(fetchFn: FetchFn, url: string, init: RequestInit): Promise<Response> {
  const since = performance.now();
  const isSoon = (): boolean => performance.now() - since < FAILED_SOON_MS;
  try {
    const res = await fetchFn(url, init);
    if (!PASSING_TROUBLE.includes(res.status) || !isSoon()) return res;
  } catch (e) {
    if (!isSoon() || (isRecord(e) && (e.name === 'TimeoutError' || e.name === 'AbortError'))) throw e;
  }
  await new Promise((done) => setTimeout(done, AGAIN_AFTER_MS));
  return fetchFn(url, init);
}

async function getJson(name: string, fetchFn: FetchFn, url: string): Promise<{ status: number; json: unknown }> {
  let res: Response;
  try {
    res = await ask(fetchFn, url, { headers: { accept: 'application/json' } });
  } catch (e) {
    throw sourceError(name, errText(e));
  }
  if (res.status === 404) return { status: 404, json: null };
  if (!res.ok) throw sourceError(name, `HTTP ${res.status}`);
  try {
    return { status: res.status, json: await res.json() };
  } catch {
    throw sourceError(name, 'response is not JSON');
  }
}

/**
 * What a Blockchair answer holds. The service's own status code (SPEC section 7): the answer is read only when it
 * carries context.code 200. Anything else (another code, no code, no context object) is "the source could not answer",
 * also when data is null or empty. It is never read as "the transaction is unknown".
 */
function blockchairData(name: string, json: unknown): unknown {
  const context = isRecord(json) ? json.context : undefined;
  if (!isRecord(context)) throw sourceError(name, 'the answer carries no context object with the status code of the service');
  if (context.code !== 200) throw sourceError(name, context.code === undefined ? 'the answer carries no status code of the service' : `the service reports its own status code ${remoteText(context.code)}`);
  return (json as Record<string, unknown>).data;
}
/** The most transactions of an address that one Blockchair answer lists. A deposit address has two or three. */
const BLOCKCHAIR_LISTED = 100;

/**
 * Blockchair: CORS open, about 30 requests a minute per address, then HTTP 430. It returns parsed fields, not bytes.
 * An answer is read only with the service's own status code 200 (context.code); a coinbase transaction (is_coinbase
 * true) counts as one transparent input. The live service marks a coinbase with is_coinbase true, an input_count of 0
 * or 1 and no input listed (seen on 2026-12-22: input_count 1 with an empty list); both forms are accepted.
 */
export function blockchairSource(fetchFn: FetchFn = defaultFetch): ZcashSource {
  const name = 'blockchair';
  /** The transactions of an address that are in a block, with what each one added to its balance. */
  const minedOf = async (address: string): Promise<Array<{ block: number; hash: string; change: number }>> => {
    if (!isMainnetTransparentAddress(address)) throw sourceError(name, 'not a mainnet transparent address');
    const { status, json } = await getJson(name, fetchFn, `${BLOCKCHAIR_ZCASH_ADDRESS_URL}${address}?transaction_details=true&limit=${BLOCKCHAIR_LISTED},0`);
    if (status === 404) return [];
    const data = blockchairData(name, json);
    if (data === undefined || data === null) return [];
    const entry = isRecord(data) ? data[address] : undefined;
    if (!isRecord(entry) || !isRecord(entry.address) || !Array.isArray(entry.transactions)) throw sourceError(name, 'unexpected response shape');
    const count = entry.address.transaction_count;
    if (!isCount(count)) throw sourceError(name, 'transaction_count is not a non-negative integer');
    // The newest come first, so a list that is cut lacks the one asked for.
    if (count > entry.transactions.length) throw sourceError(name, `the answer lists ${entry.transactions.length} of the ${count} transactions of the address`);
    const mined: Array<{ block: number; hash: string; change: number }> = [];
    for (const t of entry.transactions as unknown[]) {
      if (!isRecord(t) || typeof t.hash !== 'string' || !TXID_RE.test(t.hash) || !Number.isSafeInteger(t.balance_change)) throw sourceError(name, 'a transaction of the address is not readable');
      if (t.block_id === -1 || t.block_id === null) continue; // in the mempool
      if (!isCount(t.block_id) || t.block_id === 0) throw sourceError(name, 'block_id is not a block height');
      mined.push({ block: t.block_id, hash: t.hash, change: t.balance_change as number });
    }
    return mined;
  };
  return {
    name,
    operator: 'blockchair',
    label: 'Blockchair',
    url: (txid: string) => `https://blockchair.com/zcash/transaction/${txid}`,
    async coveringPaymentTo(address: string, amountZat: bigint): Promise<string | null> {
      return coveringPayment((await minedOf(address)).map((t) => ({ txid: t.hash, height: t.block, valueZat: BigInt(t.change) })), amountZat);
    },
    async getTx(txid: string): Promise<ZcashTxInfo | null> {
      if (!TXID_RE.test(txid)) throw sourceError(name, 'invalid transaction id');
      const { status, json } = await getJson(name, fetchFn, `${BLOCKCHAIR_ZCASH_TX_URL}${txid}`);
      if (status === 404) return null;
      const data = blockchairData(name, json);
      const entry = isRecord(data) ? data[txid] : undefined;
      if (entry === undefined || entry === null) return null;
      if (!isRecord(entry) || !isRecord(entry.transaction) || !Array.isArray(entry.inputs) || !Array.isArray(entry.outputs)) throw sourceError(name, 'unexpected response shape');
      const t = entry.transaction;
      if (t.hash !== txid) throw sourceError(name, 'the answer is for another transaction id');
      if (!isCount(t.version)) throw sourceError(name, 'version is not a non-negative integer');
      if (!isCount(t.input_count)) throw sourceError(name, 'input_count is not a non-negative integer');
      if (t.is_coinbase !== undefined && t.is_coinbase !== null && typeof t.is_coinbase !== 'boolean') throw sourceError(name, 'is_coinbase is neither true nor false');
      // A coinbase answer in one of the two forms of the live service (SPEC section 7): is_coinbase true, input_count 0
      // or 1, and NO input listed (the coinbase input spends no earlier output, so the service lists none).
      const coinbaseForm = t.is_coinbase === true && entry.inputs.length === 0 && (t.input_count === 0 || t.input_count === 1);
      // For every other transaction the fields of one answer must agree with each other: "no transparent inputs" may
      // not rest on one number.
      if (!coinbaseForm && entry.inputs.length !== t.input_count) throw sourceError(name, `input_count ${t.input_count} differs from the ${entry.inputs.length} input(s) listed`);
      if (t.output_count !== undefined && t.output_count !== null && t.output_count !== entry.outputs.length) {
        throw sourceError(name, `output_count ${remoteText(t.output_count)} differs from the ${entry.outputs.length} output(s) listed`);
      }
      // block_id is -1 (or null) while the transaction is in the mempool.
      let height: number | null = null;
      if (t.block_id !== null && t.block_id !== undefined && t.block_id !== -1) {
        if (!isCount(t.block_id) || t.block_id === 0) throw sourceError(name, 'block_id is not a block height');
        height = t.block_id;
      }
      let blockTime: number | null = null;
      if (height !== null && typeof t.time === 'string') {
        const ms = Date.parse(`${t.time.replace(' ', 'T')}Z`);
        if (Number.isFinite(ms) && ms > 0) blockTime = Math.floor(ms / 1000);
      }
      const outputs: ZcashTxOutput[] = [];
      for (const o of entry.outputs as unknown[]) {
        if (!isRecord(o)) throw sourceError(name, 'an output is not an object');
        if (o.transaction_hash !== undefined && o.transaction_hash !== null && o.transaction_hash !== txid) throw sourceError(name, 'an output listed in the answer belongs to another transaction');
        let valueZat: bigint;
        if (isCount(o.value)) valueZat = BigInt(o.value);
        else if (typeof o.value === 'string' && /^[0-9]{1,16}$/.test(o.value)) valueZat = BigInt(o.value);
        else throw sourceError(name, 'an output value is not a non-negative integer');
        if (valueZat > MAX_ZATOSHI) throw sourceError(name, 'an output value is above the 21 million ZEC supply');
        const address = typeof o.recipient === 'string' && isMainnetTransparentAddress(o.recipient) ? o.recipient : null;
        outputs.push({ address, valueZat });
      }
      // A coinbase transaction counts as one transparent input, as in the byte parser: its funds do not come from a
      // shielded pool, so "no input listed" must not read as "no transparent input".
      const transparentInputs = coinbaseForm ? 1 : t.input_count;
      const info: ZcashTxInfo = { txid, version: t.version, height, blockTime, transparentInputs, outputs, idCheckedFromBytes: false };
      const problem = txInfoProblem(info, txid);
      if (problem) throw sourceError(name, problem);
      return info;
    },
  };
}

/**
 * ZecBlock (formerly CipherScan), the second browser source chosen by spike 05: CORS open, no key, 600 requests per
 * 60 s. It returns the raw bytes, which this source parses itself; the decoded fields are only used as a cross-check.
 */
export const zecblockSource = (fetchFn: FetchFn = defaultFetch): ZcashSource => zecblockWith(WHOLE, fetchFn);
function zecblockWith(bytes: BytesReader, fetchFn: FetchFn): ZcashSource {
  const name = 'zecblock';
  const firstFunding = async (address: string): Promise<string | null> => {
    if (!isMainnetTransparentAddress(address)) throw sourceError(name, 'not a mainnet transparent address');
    const { status, json } = await getJson(name, fetchFn, `${ZECBLOCK_API_URL}/addresses/${address}`);
    if (status === 404) return null;
    if (!isRecord(json) || !isRecord(json.data)) throw sourceError(name, 'unexpected response shape');
    if (json.data.address !== address) throw sourceError(name, 'the answer is for another address');
    if (!isRecord(json.meta) || json.meta.network !== 'mainnet') throw sourceError(name, 'the answer does not say it is for mainnet');
    const first = json.data.firstFunding;
    if (first === null) return null;
    if (!isRecord(first) || typeof first.txid !== 'string' || !TXID_RE.test(first.txid)) throw sourceError(name, 'the answer does not name the first payment');
    return first.txid;
  };
  const source: ZcashSource = {
    name,
    operator: 'zecblock',
    label: 'ZecBlock',
    url: (txid: string) => `https://zecblock.com/tx/${txid}`,
    // The service names the first payment only: that is the answer when this one alone reaches the amount.
    async coveringPaymentTo(address: string, amountZat: bigint): Promise<string | null> {
      const txid = await firstFunding(address);
      const tx = txid === null ? null : await source.getTx(txid);
      if (tx === null || tx.height === null) return null;
      const valueZat = tx.outputs.reduce((n, o) => (o.address === address ? n + o.valueZat : n), 0n);
      return coveringPayment([{ txid: tx.txid, height: tx.height, valueZat }], amountZat);
    },
    async getTx(txid: string): Promise<ZcashTxInfo | null> {
      if (!TXID_RE.test(txid)) throw sourceError(name, 'invalid transaction id');
      const { status, json } = await getJson(name, fetchFn, `${ZECBLOCK_API_URL}/transactions/${txid}/verbose`);
      if (status === 404) return null;
      if (!isRecord(json) || !isRecord(json.data)) throw sourceError(name, 'unexpected response shape');
      const data = json.data;
      const d = data.decoded;
      if (!isRecord(d) || typeof data.hex !== 'string') throw sourceError(name, 'unexpected response shape');
      if (d.txid !== txid || (data.txid !== undefined && data.txid !== txid)) throw sourceError(name, 'the answer is for another transaction id');
      if (isRecord(json.meta) && json.meta.network !== undefined && json.meta.network !== 'mainnet') throw sourceError(name, 'the answer is not for mainnet');
      // A transaction that is not in a block has no height and no block hash. One in a side chain has in_active_chain false.
      let height: number | null = null;
      const noBlock = (d.height === undefined || d.height === null) && (d.blockhash === undefined || d.blockhash === null);
      if (!noBlock && d.in_active_chain !== false) {
        if (d.in_active_chain !== true) throw sourceError(name, 'the answer does not say whether the block is in the main chain');
        if (!isCount(d.height) || d.height === 0) throw sourceError(name, 'height is not a block height');
        height = d.height;
      }
      let blockTime: number | null = null;
      if (height !== null) {
        if (!isCount(d.blocktime) || d.blocktime === 0) throw sourceError(name, 'block time is not a positive integer');
        blockTime = d.blocktime;
      }
      const info = infoFrom(bytes, { source: name, txid, rawHex: data.hex, height, blockTime });
      if (height !== null && typeof d.blockhash === 'string' && TXID_RE.test(d.blockhash)) info.blockHash = d.blockhash;
      // The service's own decoding must agree with what the bytes say.
      if (d.hex !== undefined && (typeof d.hex !== 'string' || d.hex.toLowerCase() !== data.hex.trim().toLowerCase())) throw sourceError(name, 'the decoded part carries other bytes than the answer');
      if (d.version !== undefined && d.version !== info.version) throw sourceError(name, 'decoded version differs from the bytes');
      if (d.vin !== undefined && (!Array.isArray(d.vin) || d.vin.length !== info.transparentInputs)) throw sourceError(name, 'decoded inputs differ from the bytes');
      if (d.vout !== undefined) {
        // Output by output: the value and the address the service decoded are the ones the bytes hold.
        const parsed = bytes.read(data.hex).outputs;
        if (!Array.isArray(d.vout) || d.vout.length !== parsed.length) throw sourceError(name, 'decoded outputs differ from the bytes');
        (d.vout as unknown[]).forEach((v, i) => {
          const want = parsed[i] as (typeof parsed)[number];
          if (!isRecord(v) || !isRecord(v.scriptPubKey)) throw sourceError(name, `decoded output ${i} is not readable`);
          const zat = isCount(v.valueZat) ? BigInt(v.valueZat) : typeof v.valueZat === 'string' && /^[0-9]{1,16}$/.test(v.valueZat) ? BigInt(v.valueZat) : null;
          if (zat === null || zat !== want.valueZat) throw sourceError(name, `decoded output ${i} carries another value than the bytes`);
          const sp = v.scriptPubKey;
          if (sp.hex !== undefined && (typeof sp.hex !== 'string' || sp.hex.toLowerCase() !== want.scriptHex)) throw sourceError(name, `decoded output ${i} carries another script than the bytes`);
          if (sp.addresses !== undefined && sp.addresses !== null && !Array.isArray(sp.addresses)) throw sourceError(name, `decoded output ${i} is not readable`);
          const list = Array.isArray(sp.addresses) ? (sp.addresses as unknown[]) : [];
          const decoded = list.length === 1 && typeof list[0] === 'string' ? list[0] : null;
          // A script that is not a standard P2PKH or P2SH has no single address here; the service may list none or several.
          if (want.address !== null ? decoded !== want.address : list.length === 1) throw sourceError(name, `decoded output ${i} names another address than the bytes`);
        });
      }
      return info;
    },
  };
  return source;
}

// ---- gRPC-web (lightwalletd through a proxy) ----

interface PbField {
  no: bigint;
  /** Wire type 0. */
  varint?: bigint;
  /** Wire type 2. */
  bytes?: Uint8Array;
}

/** Minimal protobuf reader: varint and length-delimited fields are returned, fixed-width fields are skipped. */
function readProtobuf(b: Uint8Array): PbField[] {
  const out: PbField[] = [];
  let o = 0;
  const varint = (): bigint => {
    let v = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      if (o >= b.length) throw new Error('message cut short');
      const byte = b[o++] as number;
      v |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return v;
    }
    throw new Error('varint too long');
  };
  while (o < b.length) {
    const tag = varint();
    const no = tag >> 3n;
    const wire = tag & 7n;
    if (no < 1n || no > 536870911n) throw new Error('bad field number');
    if (wire === 0n) out.push({ no, varint: varint() });
    else if (wire === 2n) {
      const big = varint(); // a byte length, bounded by the data on the next line
      if (big > BigInt(b.length - o)) throw new Error('message cut short');
      const end = o + Number(big);
      out.push({ no, bytes: b.subarray(o, end) });
      o = end;
    } else if (wire === 1n || wire === 5n) {
      o += wire === 1n ? 8 : 4;
      if (o > b.length) throw new Error('message cut short');
    } else throw new Error('unsupported wire type');
  }
  return out;
}

/** Splits a gRPC-web body into frames. Flag 0x00 is a message, flag 0x80 is the trailer block. */
function readGrpcWebFrames(body: Uint8Array): { messages: Uint8Array[]; trailers: string | null } {
  const messages: Uint8Array[] = [];
  let trailers: string | null = null;
  const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
  let o = 0;
  while (o < body.length) {
    if (o + 5 > body.length) throw new Error('frame header cut short');
    const flag = body[o] as number;
    const len = dv.getUint32(o + 1, false);
    o += 5;
    if (len > body.length - o) throw new Error('frame cut short');
    const payload = body.subarray(o, o + len);
    o += len;
    if (flag === 0x00) messages.push(payload);
    else if (flag === 0x80) trailers = new TextDecoder().decode(payload);
    else throw new Error('unsupported frame flag');
  }
  return { messages, trailers };
}

const MAX_UINT64 = (1n << 64n) - 1n;

/** Protobuf varint of a non-negative safe integer (a block height). */
function pbVarint(n: number): number[] {
  const out: number[] = [];
  let x = n;
  do {
    const b = x % 128;
    x = (x - b) / 128;
    out.push(x > 0 ? b + 128 : b);
  } while (x > 0);
  return out;
}
/** A protobuf varint that was range-checked by the caller (a height, a block time), as a number. */
const varintAsInt = (big: bigint): number => Number(big);

/**
 * lightwalletd over gRPC-web, through the proxy that ChainSafe hosts (spike 05): GetTransaction for the bytes and the
 * height, then GetBlock for the time of the block at that height (the `time` field of CompactBlock), so that the
 * two-hour order rule of SPEC section 7 can be applied. When GetBlock fails or answers for another height the answer
 * keeps blockTime null. GetTaddressTxids lists the transactions of an address without their ids, which
 * coveringPaymentTo computes. The proxy documents no limits and no terms, and it probably forwards to zec.rocks: its
 * operator label is the one of the Node lightwalletd source, so the two never count as two sources.
 */
export const chainsafeLightwalletdSource = (fetchFn: FetchFn = defaultFetch, baseUrl: string = CHAINSAFE_LIGHTWALLETD_URL): ZcashSource => chainsafeWith(WHOLE, fetchFn, baseUrl);
function chainsafeWith(bytes: BytesReader, fetchFn: FetchFn, baseUrl: string): ZcashSource {
  const name = 'chainsafe-lightwalletd';
  const service = `${baseUrl.replace(/\/+$/, '')}/cash.z.wallet.sdk.rpc.CompactTxStreamer`;

  /** One gRPC-web call. Resolves the fields of every answer message, or null for NOT_FOUND. */
  const callAll = async (method: 'GetTransaction' | 'GetBlock' | 'GetTaddressTxids', message: Uint8Array): Promise<PbField[][] | null> => {
    const body = new Uint8Array(5 + message.length);
    new DataView(body.buffer).setUint32(1, message.length, false); // flag 0x00: one uncompressed message
    body.set(message, 5);
    let res: Response;
    let bytes: Uint8Array;
    try {
      res = await ask(fetchFn, `${service}/${method}`, { method: 'POST', headers: { 'content-type': 'application/grpc-web+proto', 'x-grpc-web': '1', accept: 'application/grpc-web+proto' }, body });
      bytes = new Uint8Array(await res.arrayBuffer());
    } catch (e) {
      throw sourceError(name, errText(e));
    }
    if (!res.ok) throw sourceError(name, `HTTP ${res.status}`);
    // A gRPC-web answer says so. A body of the right shape under another content type (an error page, a cache) is not one.
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.trim().toLowerCase().startsWith('application/grpc-web')) throw sourceError(name, `the answer is not gRPC-web (content type "${remoteText(contentType)}")`);
    let frames;
    try {
      frames = readGrpcWebFrames(bytes);
    } catch (e) {
      throw sourceError(name, `unreadable gRPC-web body: ${errText(e)}`);
    }
    // The status is in the trailer frame, or in the response headers when there is no message at all.
    const fromTrailer = frames.trailers === null ? null : /(?:^|\n)grpc-status:\s*([0-9]+)/i.exec(frames.trailers);
    const grpcStatus = fromTrailer ? fromTrailer[1] : res.headers.get('grpc-status');
    if (grpcStatus === '5') return null; // NOT_FOUND
    if (grpcStatus !== '0') throw sourceError(name, grpcStatus === null || grpcStatus === undefined ? 'no gRPC status in the answer' : `gRPC status ${remoteText(grpcStatus)}`);
    try {
      return frames.messages.map(readProtobuf);
    } catch (e) {
      throw sourceError(name, `unreadable message: ${errText(e)}`);
    }
  };
  /** A call that is answered with one message. */
  const call = async (method: 'GetTransaction' | 'GetBlock', message: Uint8Array): Promise<PbField[] | null> => {
    const all = await callAll(method, message);
    if (all !== null && all.length !== 1) throw sourceError(name, `expected one message, got ${all.length}`);
    return all === null ? null : (all[0] as PbField[]);
  };

  /** RawTransaction { data = 1, height = 2 }. The height is null for a transaction that is not in a block of the main chain. */
  const rawTx = (fields: PbField[]): { rawHex: string; height: number | null } => {
    let raw: Uint8Array | undefined;
    let big = 0n;
    for (const f of fields) {
      if (f.no === 1n && f.bytes) raw = f.bytes;
      if (f.no === 2n && f.varint !== undefined) big = f.varint;
    }
    if (!raw || raw.length === 0) throw sourceError(name, 'the answer carries no transaction bytes');
    // Height 0: not mined. Height 2^64-1: mined in a block that is not in the main chain.
    if (big === 0n || big === MAX_UINT64) return { rawHex: bytesToHex(raw), height: null };
    if (big > 0x7fffffffn) throw sourceError(name, 'height is out of range');
    return { rawHex: bytesToHex(raw), height: Number(big) };
  };
  /** GetTransaction(TxFilter { hash = 3 }): the id in internal byte order (reversed). */
  const txAt = async (txid: string): Promise<{ rawHex: string; height: number | null } | null> => {
    const fields = await call('GetTransaction', Uint8Array.from([0x1a, 32, ...hexToBytes(txid).reverse()]));
    return fields === null ? null : rawTx(fields);
  };

  /**
   * GetTaddressTxids(TransparentAddressBlockFilter { address = 1, range = 2: BlockRange { start = 1: BlockID { height = 1 } } }).
   * Without an end the list goes up to the tip; an end far above it is refused by the proxy (seen on 2026-12-31).
   */
  const listOf = async (address: string): Promise<Array<{ rawHex: string; height: number | null }>> => {
    const field = (no: number, bytes: ArrayLike<number>): number[] => [no * 8 + 2, ...pbVarint(bytes.length), ...Array.from(bytes)];
    const all = await callAll('GetTaddressTxids', Uint8Array.from([...field(1, new TextEncoder().encode(address)), ...field(2, field(1, [0x08, 1]))]));
    if (all === null) throw sourceError(name, 'the address is not known');
    return all.map(rawTx);
  };

  /** GetBlock(BlockID { height = 1 }) -> CompactBlock { height = 2, hash = 3, time = 5 }. Null whenever the time cannot be had. */
  const blockAt = async (height: number): Promise<{ time: number; hash?: string } | null> => {
    try {
      const fields = await call('GetBlock', Uint8Array.from([0x08, ...pbVarint(height)]));
      if (fields === null) return null;
      let got: bigint | null = null;
      let time: bigint | null = null;
      let hash: Uint8Array | undefined;
      for (const f of fields) {
        if (f.no === 2n && f.varint !== undefined) got = f.varint;
        if (f.no === 3n) hash = f.bytes;
        if (f.no === 5n && f.varint !== undefined) time = f.varint;
      }
      // The block must be the one asked for, and its time a uint32 above zero.
      if (got !== BigInt(height) || time === null || time <= 0n || time > 0xffffffffn) return null;
      // The hash stands in the order of the bytes; explorers show it reversed.
      return { time: varintAsInt(time), ...(hash?.length === 32 ? { hash: bytesToHex(hash.slice().reverse()) } : {}) };
    } catch {
      return null;
    }
  };

  return {
    name,
    operator: ZEC_ROCKS_OPERATOR,
    label: 'a ChainSafe-hosted lightwalletd proxy',
    async getTx(txid: string): Promise<ZcashTxInfo | null> {
      if (!TXID_RE.test(txid)) throw sourceError(name, 'invalid transaction id');
      const tx = await txAt(txid);
      if (tx === null) return null;
      // Parse, and check the id against the bytes, before anything else is asked.
      const info = infoFrom(bytes, { source: name, txid, ...tx, blockTime: null });
      const block = tx.height === null ? null : await blockAt(tx.height);
      if (block !== null) {
        info.blockTime = block.time;
        if (block.hash !== undefined) info.blockHash = block.hash;
      }
      return info;
    },
    ...(bytes.covering && {
      async coveringPaymentTo(address: string, amountZat: bigint): Promise<string | null> {
        if (!isMainnetTransparentAddress(address)) throw sourceError(name, 'not a mainnet transparent address');
        const mined = (await listOf(address)).filter((t): t is MinedTx => t.height !== null);
        return (bytes.covering as typeof coveringPaymentIn)(address, amountZat, mined, (detail) => sourceError(name, detail));
      },
    }),
  };
}

/**
 * The Zcash sources a browser can call, in the order verifyReceipt should ask them: ZecBlock, Blockchair, then the
 * ChainSafe-hosted lightwalletd proxy. All are public services run by others.
 */
export function browserZcashSources(fetchFn: FetchFn = defaultFetch): ZcashSource[] {
  return [zecblockSource(fetchFn), blockchairSource(fetchFn), chainsafeLightwalletdSource(fetchFn)];
}

/**
 * The same sources for the page of the payer, which asks whether and when its own transaction is seen. They recompute the
 * id from the bytes only for version 4: for later versions the answer rests on the word of the service, and
 * idCheckedFromBytes says so. No receipt may rest on them.
 */
export function payerZcashSources(fetchFn: FetchFn = defaultFetch): ZcashSource[] {
  return [zecblockWith(GLANCE, fetchFn), blockchairSource(fetchFn), chainsafeWith(GLANCE, fetchFn, CHAINSAFE_LIGHTWALLETD_URL)];
}
