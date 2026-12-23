// The hardened Zcash sources. No network: the ZecBlock and ChainSafe answers are the ones recorded by spike 05
// (test/fixtures/spike05-*.json, public data); the Blockchair answers are SIMULATED.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHAINSAFE_LIGHTWALLETD_URL, ZECBLOCK_API_URL } from '../src/constants.js';
import {
  blockchairSource, browserZcashSources, chainsafeLightwalletdSource, SourceError, txInfoFromRaw, txInfoProblem, zecblockSource, type ZcashTxInfo,
} from '../src/zcash/sources.js';
import { computeV4Txid, parseTransparentPrefix, UnsupportedTxVersion } from '../src/zcash/tx.js';
import { DEPOSIT } from './helpers.js';

const read = (n: string): any => JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/${n}`, import.meta.url)), 'utf8'));
interface TxFixture { label: string; txid: string; height: number; version: number; rawHex: string; compact: { transparentInputs: number; outputCount: number } }
const txs = read('zcash-tx.json') as TxFixture[];
const byLabel = (l: string): TxFixture => txs.find((t) => t.label === l)!;
const V = { 4: byLabel('v4 shielded to transparent'), 5: byLabel('v5 shielded to transparent'), 6: byLabel('v6 shielded to transparent') } as const;
const jsonFetch = (status: number, body: unknown, seen?: string[]): typeof fetch =>
  (async (url: string) => {
    seen?.push(String(url));
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
const b64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

describe('computeV4Txid: the id of a version 4 transaction is recomputed from its bytes', () => {
  it('equals the recorded id for both v4 fixtures', () => {
    for (const f of txs.filter((t) => t.version === 4)) expect(computeV4Txid(f.rawHex)).toBe(f.txid);
    expect(txs.filter((t) => t.version === 4)).toHaveLength(2);
  });
  it('changes when any byte changes, including bytes after the transparent bundle', () => {
    const f = V[4];
    const flip = (at: number): string => {
      const i = at * 2;
      return f.rawHex.slice(0, i) + (f.rawHex[i] === '0' ? '1' : '0') + f.rawHex.slice(i + 1);
    };
    for (const at of [50, 100, 300, f.rawHex.length / 2 - 1]) {
      const changed = flip(at);
      // the transparent part parses the same when the change is behind it; only the hash notices
      expect(computeV4Txid(changed)).not.toBe(f.txid);
    }
    expect(parseTransparentPrefix(flip(300)).outputs).toEqual(parseTransparentPrefix(f.rawHex).outputs);
  });
  it('refuses v5 and v6, whose id is not a hash of the bytes', () => {
    expect(() => computeV4Txid(V[5].rawHex)).toThrow(UnsupportedTxVersion);
    expect(() => computeV4Txid(V[6].rawHex)).toThrow(UnsupportedTxVersion);
  });
});

describe('txInfoFromRaw and txInfoProblem', () => {
  it('v4: the bytes must hash to the requested id', () => {
    const f = V[4];
    const info = txInfoFromRaw({ source: 't', txid: f.txid, rawHex: f.rawHex, height: f.height, blockTime: null });
    expect(info).toMatchObject({ txid: f.txid, version: 4, height: f.height, transparentInputs: 0, idCheckedFromBytes: true });
    // the bytes of another v4 transaction under this id
    const other = byLabel('v4 transparent only');
    expect(() => txInfoFromRaw({ source: 't', txid: f.txid, rawHex: other.rawHex, height: f.height, blockTime: null })).toThrow(/do not hash to the requested transaction id/);
    // one changed byte behind the transparent bundle
    const i = 600;
    const changed = f.rawHex.slice(0, i) + (f.rawHex[i] === '0' ? '1' : '0') + f.rawHex.slice(i + 1);
    expect(() => txInfoFromRaw({ source: 't', txid: f.txid, rawHex: changed, height: f.height, blockTime: null })).toThrow(SourceError);
  });
  it('v5 and v6: the id cannot be recomputed, and the result says so', () => {
    for (const v of [5, 6] as const) {
      const info = txInfoFromRaw({ source: 't', txid: V[v].txid, rawHex: V[v].rawHex, height: V[v].height, blockTime: 1_797_692_710 });
      expect(info.idCheckedFromBytes).toBe(false);
      expect(info.version).toBe(v);
      // nothing ties these bytes to another id either: this is the trust the verifier names
      expect(txInfoFromRaw({ source: 't', txid: 'ee'.repeat(32), rawHex: V[v].rawHex, height: 1, blockTime: null }).txid).toBe('ee'.repeat(32));
    }
  });
  it('bytes that do not parse, and heights or times out of range, are SourceError', () => {
    expect(() => txInfoFromRaw({ source: 't', txid: V[5].txid, rawHex: V[5].rawHex.slice(0, 60), height: 1, blockTime: null })).toThrow(SourceError);
    expect(() => txInfoFromRaw({ source: 't', txid: V[5].txid, rawHex: 'zz', height: 1, blockTime: null })).toThrow(SourceError);
    for (const height of [0, -1, 1.5]) expect(() => txInfoFromRaw({ source: 't', txid: V[5].txid, rawHex: V[5].rawHex, height, blockTime: null })).toThrow(SourceError);
    for (const blockTime of [0, -1, 1.5]) expect(() => txInfoFromRaw({ source: 't', txid: V[5].txid, rawHex: V[5].rawHex, height: 5, blockTime })).toThrow(SourceError);
  });
  it('txInfoProblem names what is wrong', () => {
    const ok: ZcashTxInfo = { txid: V[5].txid, version: 5, height: 10, blockTime: 20, transparentInputs: 0, outputs: [{ address: null, valueZat: 1n }] };
    expect(txInfoProblem(ok, V[5].txid)).toBeNull();
    expect(txInfoProblem({ ...ok, height: null, blockTime: null }, V[5].txid)).toBeNull();
    expect(txInfoProblem(ok, 'ee'.repeat(32))).toMatch(/another transaction id/);
    expect(txInfoProblem({ ...ok, transparentInputs: -1 }, ok.txid)).toMatch(/input count/);
    expect(txInfoProblem({ ...ok, transparentInputs: 0.5 }, ok.txid)).toMatch(/input count/);
    expect(txInfoProblem({ ...ok, outputs: [{ address: null, valueZat: -1n }] }, ok.txid)).toMatch(/out of range/);
    expect(txInfoProblem({ ...ok, outputs: [{ address: null, valueZat: 2_100_000_000_000_001n }] }, ok.txid)).toMatch(/out of range/);
    expect(txInfoProblem({ ...ok, outputs: [{ address: null, valueZat: 5 }] }, ok.txid)).toMatch(/out of range/);
    expect(txInfoProblem(null, ok.txid)).toMatch(/not an object/);
  });
});

describe('zecblockSource on the answers recorded by spike 05', () => {
  const fx = { 4: read('spike05-cipherscan-tx-v4.json'), 5: read('spike05-cipherscan-tx-v5.json'), 6: read('spike05-cipherscan-tx-v6.json') } as const;
  it('the fixtures are the recorded answers for the v4, v5 and v6 fixture ids', () => {
    for (const v of [4, 5, 6] as const) {
      expect(fx[v].status).toBe(200);
      expect(fx[v].url).toBe(`${ZECBLOCK_API_URL}/transactions/${V[v].txid}/verbose`);
      expect(fx[v].body.data.hex).toBe(V[v].rawHex); // the same bytes that lightwalletd gave on another day
    }
  });
  it.each([4, 5, 6] as const)('reads the v%i answer: bytes parsed locally, height, block time, main chain', async (v) => {
    const seen: string[] = [];
    const src = zecblockSource(jsonFetch(200, fx[v].body, seen));
    const info = await src.getTx(V[v].txid);
    expect(seen).toEqual([`${ZECBLOCK_API_URL}/transactions/${V[v].txid}/verbose`]);
    const local = parseTransparentPrefix(V[v].rawHex);
    expect(info).toEqual({
      txid: V[v].txid, version: v, height: V[v].height, blockTime: fx[v].body.data.decoded.blocktime, transparentInputs: 0,
      outputs: local.outputs.map((o) => ({ address: o.address, valueZat: o.valueZat })), idCheckedFromBytes: v === 4,
    });
    expect(info!.outputs.length).toBe(V[v].compact.outputCount);
    expect(txInfoProblem(info, V[v].txid)).toBeNull();
  });
  it('source name, operator and link', () => {
    const src = zecblockSource(jsonFetch(200, {}));
    expect(src.name).toBe('zecblock');
    expect(src.operator).toBe('zecblock');
    expect(src.url!(V[5].txid)).toContain(V[5].txid);
  });
  const tampered = async (f: (b: any) => void, v: 4 | 5 | 6 = 5, txid: string = V[v].txid): Promise<unknown> => {
    const b = structuredClone(fx[v].body);
    f(b);
    try {
      return await zecblockSource(jsonFetch(200, b)).getTx(txid);
    } catch (e) {
      return e;
    }
  };
  it('an answer for another transaction, another network or a side chain is not used', async () => {
    expect(await tampered((b) => (b.data.decoded.txid = 'ee'.repeat(32)))).toBeInstanceOf(SourceError);
    expect(await tampered((b) => (b.data.txid = 'ee'.repeat(32)))).toBeInstanceOf(SourceError);
    expect(await tampered(() => undefined, 5, V[6].txid)).toBeInstanceOf(SourceError); // asked for v6, got the v5 answer
    expect(await tampered((b) => (b.meta.network = 'testnet'))).toBeInstanceOf(SourceError);
    expect(await tampered((b) => delete b.data.decoded.in_active_chain)).toBeInstanceOf(SourceError);
    // a transaction in a block that is not in the main chain counts as not mined
    expect(await tampered((b) => (b.data.decoded.in_active_chain = false))).toMatchObject({ height: null, blockTime: null });
    // a transaction that is in no block yet
    expect(await tampered((b) => { delete b.data.decoded.height; delete b.data.decoded.blockhash; delete b.data.decoded.in_active_chain; })).toMatchObject({ height: null });
  });
  it('fields out of range, or decoded fields that contradict the bytes, are refused', async () => {
    for (const height of [0, -5, 1.5, '3693577']) expect(await tampered((b) => (b.data.decoded.height = height)), String(height)).toBeInstanceOf(SourceError);
    for (const blocktime of [0, -5, 1.5, 'x', null]) expect(await tampered((b) => (b.data.decoded.blocktime = blocktime)), String(blocktime)).toBeInstanceOf(SourceError);
    expect(await tampered((b) => (b.data.decoded.version = 4))).toBeInstanceOf(SourceError);
    expect(await tampered((b) => b.data.decoded.vout.pop())).toBeInstanceOf(SourceError);
    expect(await tampered((b) => b.data.decoded.vin.push({}))).toBeInstanceOf(SourceError);
    expect(await tampered((b) => (b.data.hex = b.data.hex.slice(0, 80)))).toBeInstanceOf(SourceError);
    expect(await tampered((b) => (b.data.hex = 5))).toBeInstanceOf(SourceError);
    expect(await tampered((b) => delete b.data.decoded)).toBeInstanceOf(SourceError);
    // v4: the bytes of another transaction, or one changed byte, do not hash to the id
    expect(await tampered((b) => (b.data.hex = byLabel('v4 transparent only').rawHex), 4)).toBeInstanceOf(SourceError);
    expect(await tampered((b) => (b.data.hex = `${b.data.hex.slice(0, -2)}00`), 4)).toBeInstanceOf(SourceError);
  });
  it('404 is "unknown"; other statuses and broken bodies are errors', async () => {
    expect(await zecblockSource(jsonFetch(404, { error: 'not found' })).getTx(V[5].txid)).toBeNull();
    for (const status of [400, 429, 500, 503]) await expect(zecblockSource(jsonFetch(status, {})).getTx(V[5].txid)).rejects.toBeInstanceOf(SourceError);
    for (const body of ['not json', {}, { data: null }, { data: [] }, []]) await expect(zecblockSource(jsonFetch(200, body)).getTx(V[5].txid)).rejects.toBeInstanceOf(SourceError);
    await expect(zecblockSource((async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch).getTx(V[5].txid)).rejects.toBeInstanceOf(SourceError);
    await expect(zecblockSource(jsonFetch(200, fx[5].body)).getTx(V[5].txid.toUpperCase())).rejects.toBeInstanceOf(SourceError);
  });
});

describe('chainsafeLightwalletdSource on the answers recorded by spike 05 (gRPC-web)', () => {
  const fx = { 4: read('spike05-chainsafe-tx-v4.json'), 5: read('spike05-chainsafe-tx-v5.json'), 6: read('spike05-chainsafe-tx-v6.json') } as const;
  interface Call { url: string; method?: string; headers: Record<string, string>; body: Uint8Array }
  const grpcFetch = (body: Uint8Array, calls: Call[] = [], init: { status?: number; headers?: Record<string, string> } = {}): typeof fetch =>
    (async (url: string, req: RequestInit) => {
      calls.push({ url: String(url), method: req.method, headers: req.headers as Record<string, string>, body: req.body as Uint8Array });
      // the proxy answers with this content type; an answer under another one is refused (SPEC section 7, draft 3)
      return new Response(body as never, { status: init.status ?? 200, headers: { 'content-type': 'application/grpc-web+proto', ...init.headers } });
    }) as unknown as typeof fetch;
  const frame = (flag: number, payload: Uint8Array): Uint8Array => {
    const f = new Uint8Array(5 + payload.length);
    f[0] = flag;
    new DataView(f.buffer).setUint32(1, payload.length, false);
    f.set(payload, 5);
    return f;
  };
  const cat = (...p: Uint8Array[]): Uint8Array => Uint8Array.from(p.flatMap((x) => [...x]));
  const trailer = (s: string): Uint8Array => frame(0x80, new TextEncoder().encode(s));

  it.each([4, 5, 6] as const)('v%i: sends the recorded request and reads the recorded answer', async (v) => {
    const calls: Call[] = [];
    const src = chainsafeLightwalletdSource(grpcFetch(b64(fx[v].bodyBase64), calls));
    const info = await src.getTx(V[v].txid);
    // Draft 3 (R3-F1): a second call asks GetBlock for the time of the block at the reported height. The fake fetch
    // answers it with the same recorded RawTransaction bytes, which carry no block time, so blockTime stays null here;
    // the GetBlock path has its own tests in test/review3/r3-resolved.test.ts.
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url).toBe(`${CHAINSAFE_LIGHTWALLETD_URL}/cash.z.wallet.sdk.rpc.CompactTxStreamer/GetBlock`);
    expect(calls[0]!.url).toBe(`${CHAINSAFE_LIGHTWALLETD_URL}/cash.z.wallet.sdk.rpc.CompactTxStreamer/GetTransaction`);
    expect(calls[0]!.url).toBe(fx[v].url);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.headers['content-type']).toBe('application/grpc-web+proto');
    expect(calls[0]!.headers['x-grpc-web']).toBe('1');
    expect([...calls[0]!.body]).toEqual([...b64(fx[v].requestBase64)]); // byte for byte the request the spike sent
    const local = parseTransparentPrefix(V[v].rawHex);
    expect(info).toEqual({
      txid: V[v].txid, version: v, height: V[v].height, blockTime: null, transparentInputs: 0,
      outputs: local.outputs.map((o) => ({ address: o.address, valueZat: o.valueZat })), idCheckedFromBytes: v === 4,
    });
  });
  it('is labelled with the operator it forwards to, so it never counts as a second source next to lightwalletd', () => {
    const src = chainsafeLightwalletdSource(grpcFetch(new Uint8Array()));
    expect(src.name).toBe('chainsafe-lightwalletd');
    expect(src.operator).toBe('zec.rocks');
  });
  it('v4: an answer whose bytes do not hash to the requested id is refused', async () => {
    // the recorded v4 answer, asked for under the id of the other v4 fixture
    await expect(chainsafeLightwalletdSource(grpcFetch(b64(fx[4].bodyBase64))).getTx(byLabel('v4 transparent only').txid)).rejects.toThrow(/do not hash/);
  });
  it('gRPC status: 5 is "unknown"; anything else, or no status at all, is an error', async () => {
    const tx = '00'.repeat(31) + '01';
    expect(await chainsafeLightwalletdSource(grpcFetch(trailer('grpc-status: 5\r\ngrpc-message: not found\r\n'))).getTx(tx)).toBeNull();
    expect(await chainsafeLightwalletdSource(grpcFetch(new Uint8Array(), [], { headers: { 'grpc-status': '5' } })).getTx(tx)).toBeNull();
    for (const code of ['2', '13', '14', '16']) await expect(chainsafeLightwalletdSource(grpcFetch(trailer(`grpc-status: ${code}\r\n`))).getTx(tx)).rejects.toThrow(/gRPC status/);
    await expect(chainsafeLightwalletdSource(grpcFetch(new Uint8Array())).getTx(tx)).rejects.toThrow(/no gRPC status/);
    await expect(chainsafeLightwalletdSource(grpcFetch(new Uint8Array(), [], { status: 502 })).getTx(tx)).rejects.toThrow(/HTTP 502/);
  });
  it('height 0 and the side-chain marker mean "not mined"; a body cut short is an error', async () => {
    const full = b64(fx[5].bodyBase64);
    // a RawTransaction message built here: field 1 (bytes) the recorded transaction, field 2 (height) as given
    const raw = Uint8Array.from(V[5].rawHex.match(/../g)!, (x) => parseInt(x, 16));
    const varint = (n: bigint): number[] => {
      const out: number[] = [];
      let x = n;
      do {
        const b = Number(x & 0x7fn);
        x >>= 7n;
        out.push(x > 0n ? b | 0x80 : b);
      } while (x > 0n);
      return out;
    };
    const message = (height: bigint | null): Uint8Array => Uint8Array.from([0x0a, ...varint(BigInt(raw.length)), ...raw, ...(height === null ? [] : [0x10, ...varint(height)])]);
    const ok = trailer('grpc-status: 0\r\n');
    const get = (m: Uint8Array) => chainsafeLightwalletdSource(grpcFetch(cat(frame(0, m), ok))).getTx(V[5].txid);
    expect((await get(message(3693577n)))!.height).toBe(3693577);
    expect((await get(message(0n)))!.height).toBeNull();
    expect((await get(message(null)))!.height).toBeNull();
    expect((await get(message((1n << 64n) - 1n)))!.height).toBeNull();
    await expect(get(message(1n << 40n))).rejects.toThrow(/out of range/);
    await expect(get(Uint8Array.from([0x10, 0x05]))).rejects.toThrow(/no transaction bytes/);
    await expect(get(message(5n).subarray(0, 40))).rejects.toBeInstanceOf(SourceError);
    for (const cut of [1, 4, 5, 100, full.length - 30]) await expect(chainsafeLightwalletdSource(grpcFetch(full.subarray(0, cut))).getTx(V[5].txid), `cut ${cut}`).rejects.toBeInstanceOf(SourceError);
    await expect(chainsafeLightwalletdSource(grpcFetch(cat(frame(0, message(5n)), frame(0, message(5n)), ok))).getTx(V[5].txid)).rejects.toThrow(/expected one message/);
    await expect(chainsafeLightwalletdSource(grpcFetch(cat(frame(1, message(5n)), ok))).getTx(V[5].txid)).rejects.toThrow(/unsupported frame flag/);
  });
});

describe('blockchairSource (SIMULATED answers): further range checks', () => {
  const TX = V[5].txid;
  const body = (tx: Record<string, unknown> = {}, outputs: unknown[] = [{ recipient: DEPOSIT, value: 5 }]): unknown => ({
    data: { [TX]: { transaction: { hash: TX, version: 5, block_id: 3_693_577, time: '2026-12-19 15:05:10', input_count: 0, ...tx }, inputs: [], outputs } },
    context: { code: 200 }, // round 3 (R4-F5): an answer is read only with the service's own status code 200
  });
  it('time is read as UTC and only for a mined transaction', async () => {
    expect((await blockchairSource(jsonFetch(200, body())).getTx(TX))!.blockTime).toBe(Date.UTC(2026, 11, 19, 15, 5, 10) / 1000);
    expect((await blockchairSource(jsonFetch(200, body({ block_id: -1 }))).getTx(TX))!.blockTime).toBeNull();
    expect((await blockchairSource(jsonFetch(200, body({ time: 'soon' }))).getTx(TX))!.blockTime).toBeNull();
  });
  it('outputs that are not objects are refused', async () => {
    for (const outputs of [[null], ['x'], [5], [[]]]) await expect(blockchairSource(jsonFetch(200, body({}, outputs))).getTx(TX)).rejects.toBeInstanceOf(SourceError);
  });
});

describe('browserZcashSources', () => {
  it('lists the three browser sources in the order to ask them, with distinct names', () => {
    const list = browserZcashSources(jsonFetch(200, {}));
    expect(list.map((s) => s.name)).toEqual(['zecblock', 'blockchair', 'chainsafe-lightwalletd']);
    expect(list.map((s) => s.operator)).toEqual(['zecblock', 'blockchair', 'zec.rocks']);
    expect(new Set(list.map((s) => s.operator)).size).toBe(3);
  });
});
