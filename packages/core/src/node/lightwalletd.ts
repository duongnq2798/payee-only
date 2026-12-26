// Node-only: lightwalletd gRPC source. Not callable from a browser (no CORS).
import { fileURLToPath } from 'node:url';
import { credentials, loadPackageDefinition, status, type ServiceError } from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import { CHAINSAFE_LIGHTWALLETD_URL, LIGHTWALLETD_DEFAULT_HOST, ZEC_ROCKS_OPERATOR } from '../constants.js';
import { errorText, own } from '../errors.js';
import { isMainnetTransparentAddress } from '../zcash/address.js';
import { LISTED_MAX, isFirstToPay, type MinedTx } from '../zcash/first.js';
import { SourceError, txInfoFromRaw, type ZcashSource, type ZcashTxInfo } from '../zcash/sources.js';

const PROTO = fileURLToPath(new URL('../../proto/lightwalletd.proto', import.meta.url));
const TXID_RE = /^[0-9a-f]{64}$/;
const FORK_HEIGHT = '18446744073709551615';
/** A SourceError written by this library (see zcash/sources.ts): verifyReceipt shows its message whole. */
const sourceError = (source: string, detail: string): SourceError => own(new SourceError(source, detail));

/** RawTransaction as the proto loader returns it: bytes and the height as a decimal string. */
export interface LightwalletdRawTx {
  data: Uint8Array;
  height: string;
}
export interface LightwalletdBlock {
  time: number;
  /** The height of the block, as a decimal string. When present it must be the height asked for. */
  height?: string;
}
/** What a call that streams its answer hands back; a Node readable stream. */
export interface LightwalletdStream {
  on(event: 'data', then: (tx: LightwalletdRawTx) => void): unknown;
  on(event: 'error', then: (e: unknown) => void): unknown;
  on(event: 'end', then: () => void): unknown;
  cancel(): void;
}
/** The calls the source makes. A test can pass its own object instead of a network client. */
export interface LightwalletdClient {
  GetTransaction(req: { hash: Uint8Array }, opts: { deadline: number }, cb: (e: ServiceError | null, r: LightwalletdRawTx) => void): void;
  GetBlock(req: { height: string }, opts: { deadline: number }, cb: (e: ServiceError | null, r: LightwalletdBlock) => void): void;
  /** Every transaction of a transparent address in a range of blocks. */
  GetTaddressTxids(req: { address: string; range: { start: { height: string }; end: { height: string } } }, opts: { deadline: number }): LightwalletdStream;
  close(): void;
}

export interface LightwalletdOptions {
  /** host:port, TLS. Default zec.rocks:443. */
  host?: string;
  timeoutMs?: number;
  /** Replaces the gRPC client (tests). */
  client?: LightwalletdClient;
}

/** Who runs the node behind a host: every host of zec.rocks, and the proxy of ChainSafe that appears to forward to it, is one operator. */
function operatorOf(host: string): string {
  const bare = host.trim().toLowerCase().replace(/:\d+$/, '');
  return bare === 'zec.rocks' || bare.endsWith('.zec.rocks') || bare === new URL(CHAINSAFE_LIGHTWALLETD_URL).hostname ? ZEC_ROCKS_OPERATOR : host;
}

/**
 * Reads a transaction from lightwalletd and parses the bytes locally. For a version 4 transaction the id is recomputed
 * from the bytes (double SHA-256) and must equal the requested id, so the server is not trusted for that mapping.
 */
export function lightwalletdSource(opts: LightwalletdOptions = {}): ZcashSource & { close(): void } {
  const name = 'lightwalletd';
  const host = opts.host ?? LIGHTWALLETD_DEFAULT_HOST;
  const timeoutMs = opts.timeoutMs ?? 20000;
  let client: LightwalletdClient | undefined = opts.client;
  const get = (): LightwalletdClient => {
    if (client) return client;
    const def = loadSync(PROTO, { keepCase: true, longs: String, bytes: Buffer, defaults: true });
    const pkg = loadPackageDefinition(def) as unknown as { cash: { z: { wallet: { sdk: { rpc: { CompactTxStreamer: new (h: string, c: unknown) => LightwalletdClient } } } } } };
    client = new pkg.cash.z.wallet.sdk.rpc.CompactTxStreamer(host, credentials.createSsl());
    return client;
  };
  const call = <T>(fn: (cb: (e: ServiceError | null, r: T) => void) => void): Promise<T> =>
    new Promise((resolve, reject) => fn((e, r) => (e ? reject(e) : resolve(r))));
  const deadline = (): { deadline: number } => ({ deadline: Date.now() + timeoutMs });

  const hexOf = (raw: LightwalletdRawTx): string => Buffer.from(raw.data).toString('hex');
  /** The height of an answer that was checked; null for a transaction that is not in a block of the main chain. */
  const heightOf = (raw: LightwalletdRawTx): number | null => {
    if (!raw || !(raw.data instanceof Uint8Array) || raw.data.length === 0 || typeof raw.height !== 'string' || !/^[0-9]{1,20}$/.test(raw.height)) {
      throw sourceError(name, 'unexpected answer shape');
    }
    // Height 0: not mined. Height 2^64-1: mined in a block that is not in the main chain.
    if (raw.height === '0' || raw.height === FORK_HEIGHT) return null;
    if (raw.height.length > 9) throw sourceError(name, 'height is out of range');
    return Number(raw.height);
  };
  const rawTx = async (c: LightwalletdClient, txid: string): Promise<LightwalletdRawTx | null> => {
    // lightwalletd takes the hash in internal byte order (reversed display order).
    const hash = Buffer.from(txid, 'hex').reverse();
    try {
      return await call<LightwalletdRawTx>((cb) => c.GetTransaction({ hash }, deadline(), cb));
    } catch (e) {
      if ((e as ServiceError).code === status.NOT_FOUND) return null;
      // The text of a gRPC error comes from the server: a remote value, shown through remoteText (SPEC section 7).
      throw sourceError(name, errorText(e));
    }
  };
  /** The transactions of the address up to a block. One more than LISTED_MAX is enough to know that there are too many. */
  const listUpTo = (c: LightwalletdClient, address: string, height: number): Promise<LightwalletdRawTx[]> =>
    new Promise((resolve, reject) => {
      const got: LightwalletdRawTx[] = [];
      const stream = c.GetTaddressTxids({ address, range: { start: { height: '1' }, end: { height: String(height) } } }, deadline());
      stream.on('error', (e) => reject(sourceError(name, errorText(e))));
      stream.on('end', () => resolve(got));
      stream.on('data', (tx) => {
        got.push(tx);
        if (got.length !== LISTED_MAX + 1) return;
        resolve(got);
        stream.cancel();
      });
    });

  return {
    name,
    operator: operatorOf(host),
    label: `lightwalletd at ${host}`,
    close() {
      client?.close();
      client = undefined;
    },
    async getTx(txid: string): Promise<ZcashTxInfo | null> {
      if (!TXID_RE.test(txid)) throw sourceError(name, 'invalid transaction id');
      const c = get();
      const raw = await rawTx(c, txid);
      if (raw === null) return null;
      const height = heightOf(raw);
      // Parse and, for version 4, check the id against the bytes before anything else is asked.
      const info = txInfoFromRaw({ source: name, txid, rawHex: hexOf(raw), height, blockTime: null });
      if (height !== null) {
        try {
          const b = await call<LightwalletdBlock>((cb) => c.GetBlock({ height: String(height) }, deadline(), cb));
          const sameBlock = b?.height === undefined || b.height === String(height);
          if (sameBlock && Number.isSafeInteger(b?.time) && b.time > 0) info.blockTime = b.time;
        } catch {
          info.blockTime = null;
        }
      }
      return info;
    },
    async isFirstPaymentTo(address: string, txid: string): Promise<boolean | null> {
      if (!isMainnetTransparentAddress(address)) throw sourceError(name, 'not a mainnet transparent address');
      if (!TXID_RE.test(txid)) throw sourceError(name, 'invalid transaction id');
      const c = get();
      const raw = await rawTx(c, txid);
      const height = raw === null ? null : heightOf(raw);
      if (raw === null || height === null) return null;
      const rawHex = hexOf(raw);
      txInfoFromRaw({ source: name, txid, rawHex, height, blockTime: null }); // the bytes are those of this id, as far as that can be told
      const listed = (await listUpTo(c, address, height)).map((t): MinedTx => ({ height: heightOf(t) ?? 0, rawHex: hexOf(t) }));
      return isFirstToPay(address, { rawHex, height }, listed, (detail) => sourceError(name, detail));
    },
  };
}
