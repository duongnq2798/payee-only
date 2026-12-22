// Shared helpers for the spike 05 probes. Node 24, no dependencies.
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CORE = join(ROOT, '..', '..', 'packages', 'core');
export const ORIGIN = 'https://example.org';

export const TXS = {
  v4: 'e6b83438ed34b6541ef93b6e399c1c3ab43e85313d61bbc1df0f5f4d991dc3cb',
  v5: '607dfdb0cad75a764d4bc1e9d1f166fbfc2b5a07ff53790228e61bd44072fb55',
  v6: 'e41fc117f24f9bf693c82fe00e2f60295d491b5f152a7844ac3658f5349fd49e',
  v6in: '4bd2a9d373a03a89555d00029e947c46ea70af2a3063f9c23a705201600280e3',
};
export const ADDRESS_USED = 't1SmWZNNQBAAKCz45GwLbwhboGYNrHVpVJv';

/** Random P2PKH address: valid checksum, nobody holds a key for the hash. */
export function unusedAddress() {
  const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const sha = (b) => createHash('sha256').update(b).digest();
  const body = Buffer.concat([Buffer.from([0x1c, 0xb8]), randomBytes(20)]);
  let n = BigInt('0x' + Buffer.concat([body, sha(sha(body)).subarray(0, 4)]).toString('hex'));
  let s = '';
  while (n) { s = A[Number(n % 58n)] + s; n /= 58n; }
  return s;
}

export const readJson = (rel) => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
export function writeJson(rel, value) {
  const path = join(ROOT, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
}

/** Remove anything that could echo this machine's address. */
export const redact = (s) =>
  String(s)
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[ip removed]')
    .replace(/\b(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{0,4}\b/gi, '[ip removed]');

const KEEP = /^(access-control-|content-type$|server$|x-ratelimit-|ratelimit-|retry-after$|grpc-)/;
export const keptHeaders = (headers) =>
  Object.fromEntries([...headers].filter(([k]) => KEEP.test(k)).map(([k, v]) => [k, redact(v)]));

/** One HTTP request with the test Origin. Never throws; a network failure is recorded. */
export async function http(url, { method = 'GET', headers = {}, body } = {}) {
  const at = new Date().toISOString();
  try {
    const r = await fetch(url, { method, headers: { Origin: ORIGIN, ...headers }, body, signal: AbortSignal.timeout(20000) });
    const bytes = Buffer.from(await r.arrayBuffer());
    return { at, url, method, status: r.status, headers: keptHeaders(r.headers), bytes };
  } catch (e) {
    return { at, url, method, status: 0, headers: {}, bytes: Buffer.alloc(0), error: redact(e.cause?.code ?? e.message) };
  }
}

export function preflight(url, requestHeaders, requestMethod = 'POST') {
  return http(url, {
    method: 'OPTIONS',
    headers: { 'access-control-request-method': requestMethod, 'access-control-request-headers': requestHeaders },
  });
}

export const allowsOrigin = (res, origin = ORIGIN) => ['*', origin].includes(res.headers['access-control-allow-origin']);

/** Evidence form of a response: JSON kept (trimmed if large), other text cut to 300 characters. */
export function record(res, { binary = false } = {}) {
  const { bytes, ...rest } = res;
  const out = { ...rest, bodyLength: bytes.length };
  if (binary) out.bodyBase64 = bytes.toString('base64');
  else {
    const text = bytes.toString('utf8');
    try {
      const json = JSON.parse(text);
      if (text.length > 20000) out.bodyTrimmed = redact(text).slice(0, 4000);
      else out.body = json;
    } catch {
      out.bodyText = redact(text.replace(/\s+/g, ' ')).slice(0, 300);
    }
  }
  return out;
}

export const json = (res) => {
  try { return JSON.parse(res.bytes.toString('utf8')); } catch { return null; }
};

// --- protobuf and gRPC-web, only what these probes need ---
const varint = (n) => {
  const out = [];
  let v = BigInt(n);
  do { let b = Number(v & 127n); v >>= 7n; if (v) b |= 128; out.push(b); } while (v);
  return Buffer.from(out);
};
export const pbBytes = (field, value) => Buffer.concat([varint(field * 8 + 2), varint(value.length), value]);
export const pbInt = (field, value) => Buffer.concat([varint(field * 8), varint(value)]);

export function pbDecode(buf) {
  const fields = {};
  let i = 0;
  const read = () => {
    let shift = 0n, v = 0n, b;
    do { b = buf[i++]; v |= BigInt(b & 127) << shift; shift += 7n; } while (b & 128);
    return v;
  };
  while (i < buf.length) {
    const tag = Number(read());
    if ((tag & 7) === 0) fields[tag >> 3] = read().toString();
    else if ((tag & 7) === 2) { const len = Number(read()); fields[tag >> 3] = buf.subarray(i, i + len); i += len; }
    else throw new Error('unexpected wire type');
  }
  return fields;
}

export function grpcFrame(message) {
  const head = Buffer.alloc(5);
  head.writeUInt32BE(message.length, 1);
  return Buffer.concat([head, message]);
}

export function grpcParse(bytes) {
  const messages = [];
  let trailer = '';
  for (let i = 0; i + 5 <= bytes.length;) {
    const len = bytes.readUInt32BE(i + 1);
    const part = bytes.subarray(i + 5, i + 5 + len);
    if (bytes[i] & 0x80) trailer += part.toString('utf8');
    else messages.push(part);
    i += 5 + len;
  }
  const status = /grpc-status:\s*(\d+)/.exec(trailer)?.[1] ?? null;
  return { messages, status };
}

export const GRPC_HEADERS = { 'content-type': 'application/grpc-web+proto', 'x-grpc-web': '1' };
export const grpcUrl = (host, method) => `${host}/cash.z.wallet.sdk.rpc.CompactTxStreamer/${method}`;
export const txFilter = (txid) => pbBytes(3, Buffer.from(txid, 'hex').reverse());
export const addressFilter = (address, endHeight) =>
  Buffer.concat([
    pbBytes(1, Buffer.from(address)),
    pbBytes(2, Buffer.concat([pbBytes(1, pbInt(1, 1)), pbBytes(2, pbInt(1, endHeight))])),
  ]);
