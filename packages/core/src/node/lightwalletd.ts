// Node-only: lightwalletd gRPC source. Not callable from a browser (no CORS).
import { fileURLToPath } from 'node:url';
import { credentials, loadPackageDefinition, status, type ServiceError } from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import { LIGHTWALLETD_DEFAULT_HOST, ZEC_ROCKS_OPERATOR } from '../constants.js';
import { errorText, own } from '../errors.js';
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
/** The two calls the source makes. A test can pass its own object instead of a network client. */
export interface LightwalletdClient {
  GetTransaction(req: { hash: Uint8Array }, opts: { deadline: number }, cb: (e: ServiceError | null, r: LightwalletdRawTx) => void): void;
  GetBlock(req: { height: string }, opts: { deadline: number }, cb: (e: ServiceError | null, r: LightwalletdBlock) => void): void;
  close(): void;
}

export interface LightwalletdOptions {
  /** host:port, TLS. Default zec.rocks:443. */
  host?: string;
  timeoutMs?: number;
  /** Replaces the gRPC client (tests). */
  client?: LightwalletdClient;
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

  return {
    name,
    operator: host === LIGHTWALLETD_DEFAULT_HOST ? ZEC_ROCKS_OPERATOR : host,
    label: `lightwalletd at ${host}`,
    close() {
      client?.close();
      client = undefined;
    },
    async getTx(txid: string): Promise<ZcashTxInfo | null> {
      if (!TXID_RE.test(txid)) throw sourceError(name, 'invalid transaction id');
      const c = get();
      // lightwalletd takes the hash in internal byte order (reversed display order).
      const hash = Buffer.from(txid, 'hex').reverse();
      let raw: LightwalletdRawTx;
      try {
        raw = await call<LightwalletdRawTx>((cb) => c.GetTransaction({ hash }, deadline(), cb));
      } catch (e) {
        const se = e as ServiceError;
        if (se.code === status.NOT_FOUND) return null;
        // The text of a gRPC error comes from the server: a remote value, shown through remoteText (SPEC section 7).
        throw sourceError(name, errorText(e));
      }
      if (!raw || !(raw.data instanceof Uint8Array) || raw.data.length === 0 || typeof raw.height !== 'string' || !/^[0-9]{1,20}$/.test(raw.height)) {
        throw sourceError(name, 'unexpected answer shape');
      }
      // Height 0: not mined. Height 2^64-1: mined in a block that is not in the main chain.
      const mined = raw.height !== '0' && raw.height !== FORK_HEIGHT;
      if (mined && raw.height.length > 9) throw sourceError(name, 'height is out of range');
      const height = mined ? Number(raw.height) : null;
      // Parse and, for version 4, check the id against the bytes before anything else is asked.
      const info = txInfoFromRaw({ source: name, txid, rawHex: Buffer.from(raw.data).toString('hex'), height, blockTime: null });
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
  };
}
