// The Node lightwalletd source with a SIMULATED gRPC client (no network): the id of a version 4 transaction is
// recomputed from the bytes the server returns. Fixture bytes are public mainnet transactions.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { lightwalletdSource, type LightwalletdClient } from '../src/node/index.js';
import { SourceError } from '../src/zcash/sources.js';

interface TxFixture { label: string; txid: string; height: number; version: number; rawHex: string; compact: { transparentInputs: number; outputCount: number } }
const txs = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/zcash-tx.json', import.meta.url)), 'utf8')) as TxFixture[];
const byLabel = (l: string): TxFixture => txs.find((t) => t.label === l)!;
const v4 = byLabel('v4 shielded to transparent');
const v4other = byLabel('v4 transparent only');
const v5 = byLabel('v5 shielded to transparent');
const v6 = byLabel('v6 shielded to transparent');
const bytes = (hex: string): Uint8Array => Buffer.from(hex, 'hex');

interface Fake { client: LightwalletdClient; asked: string[]; blocks: string[]; closed: number }
/** A client that answers GetTransaction from a table keyed by the display-order id it was asked for. */
function fake(answers: Record<string, { data: unknown; height: unknown } | { error: { code: number; message: string } }>, block: { time: unknown } | 'throw' = { time: 1_700_000_000 }): Fake {
  const f: Fake = { asked: [], blocks: [], closed: 0, client: undefined as never };
  f.client = {
    GetTransaction(req, _opts, cb) {
      const id = Buffer.from(req.hash).reverse().toString('hex');
      f.asked.push(id);
      const a = answers[id];
      if (!a) return cb({ code: 5, message: 'not found' } as never, undefined as never);
      if ('error' in a) return cb(a.error as never, undefined as never);
      cb(null, a as never);
    },
    GetBlock(req, _opts, cb) {
      f.blocks.push(req.height);
      if (block === 'throw') return cb({ code: 14, message: 'unavailable' } as never, undefined as never);
      cb(null, block as never);
    },
    GetTaddressTxids() {
      throw new Error('the address is not asked about here');
    },
    close() {
      f.closed++;
    },
  };
  return f;
}

describe('lightwalletdSource with an injected client', () => {
  it('v4: recomputes the id from the bytes and reports that it did', async () => {
    const f = fake({ [v4.txid]: { data: bytes(v4.rawHex), height: String(v4.height) } });
    const src = lightwalletdSource({ client: f.client });
    const info = await src.getTx(v4.txid);
    expect(info).toMatchObject({ txid: v4.txid, version: 4, height: v4.height, blockTime: 1_700_000_000, transparentInputs: 0, idCheckedFromBytes: true });
    expect(info!.outputs.length).toBe(v4.compact.outputCount);
    expect(f.asked).toEqual([v4.txid]); // the hash went out in internal byte order and came back as the same id
    expect(f.blocks).toEqual([String(v4.height)]);
  });
  it('R3-F1: a block answer that names another height than the one asked for gives no block time', async () => {
    const tx = { [v4.txid]: { data: bytes(v4.rawHex), height: String(v4.height) } };
    const other = fake(tx, { time: 1_700_000_000, height: String(v4.height + 1) } as never);
    expect(await lightwalletdSource({ client: other.client }).getTx(v4.txid)).toMatchObject({ height: v4.height, blockTime: null });
    const same = fake(tx, { time: 1_700_000_000, height: String(v4.height) } as never);
    expect(await lightwalletdSource({ client: same.client }).getTx(v4.txid)).toMatchObject({ height: v4.height, blockTime: 1_700_000_000 });
  });
  it('v4: a server that returns the bytes of another transaction is caught before anything else is asked', async () => {
    const f = fake({ [v4.txid]: { data: bytes(v4other.rawHex), height: String(v4.height) } });
    await expect(lightwalletdSource({ client: f.client }).getTx(v4.txid)).rejects.toThrow(/do not hash to the requested transaction id/);
    expect(f.blocks).toEqual([]);
  });
  it('v4: one changed byte behind the transparent bundle is caught', async () => {
    const changed = bytes(v4.rawHex);
    changed[changed.length - 10]! ^= 1;
    const f = fake({ [v4.txid]: { data: changed, height: String(v4.height) } });
    await expect(lightwalletdSource({ client: f.client }).getTx(v4.txid)).rejects.toBeInstanceOf(SourceError);
  });
  it('v5 and v6: the id is not recomputed and the result says so', async () => {
    const f = fake({ [v5.txid]: { data: bytes(v5.rawHex), height: String(v5.height) }, [v6.txid]: { data: bytes(v6.rawHex), height: String(v6.height) } });
    const src = lightwalletdSource({ client: f.client });
    expect(await src.getTx(v5.txid)).toMatchObject({ version: 5, height: v5.height, idCheckedFromBytes: false });
    expect(await src.getTx(v6.txid)).toMatchObject({ version: 6, height: v6.height, idCheckedFromBytes: false });
  });
  it('unknown transaction, unmined transaction, side-chain block', async () => {
    const f = fake({ [v5.txid]: { data: bytes(v5.rawHex), height: '0' }, [v6.txid]: { data: bytes(v6.rawHex), height: '18446744073709551615' } });
    const src = lightwalletdSource({ client: f.client });
    expect(await src.getTx(v4.txid)).toBeNull();
    expect(await src.getTx(v5.txid)).toMatchObject({ height: null, blockTime: null });
    expect(await src.getTx(v6.txid)).toMatchObject({ height: null, blockTime: null });
    expect(f.blocks).toEqual([]); // no block is asked for a transaction that is in none
  });
  it('errors and malformed answers are SourceError; a failing GetBlock only leaves the block time unknown', async () => {
    const bad: Array<{ data: unknown; height: unknown }> = [
      { data: new Uint8Array(), height: '5' }, { data: 'abcd', height: '5' }, { data: bytes(v5.rawHex), height: 5 }, { data: bytes(v5.rawHex), height: '-1' },
      { data: bytes(v5.rawHex), height: '5.5' }, { data: bytes(v5.rawHex), height: '99999999999' }, { data: bytes(v5.rawHex).subarray(0, 30), height: '5' },
    ];
    for (const a of bad) await expect(lightwalletdSource({ client: fake({ [v5.txid]: a }).client }).getTx(v5.txid), JSON.stringify(a.height)).rejects.toBeInstanceOf(SourceError);
    await expect(lightwalletdSource({ client: fake({ [v5.txid]: { error: { code: 14, message: 'unavailable' } } }).client }).getTx(v5.txid)).rejects.toThrow(/unavailable/);
    await expect(lightwalletdSource({ client: fake({}).client }).getTx('nope')).rejects.toBeInstanceOf(SourceError);
    const noBlock = await lightwalletdSource({ client: fake({ [v5.txid]: { data: bytes(v5.rawHex), height: String(v5.height) } }, 'throw').client }).getTx(v5.txid);
    expect(noBlock).toMatchObject({ height: v5.height, blockTime: null });
    for (const time of [0, -1, 1.5, 'x']) {
      const r = await lightwalletdSource({ client: fake({ [v5.txid]: { data: bytes(v5.rawHex), height: String(v5.height) } }, { time }).client }).getTx(v5.txid);
      expect(r!.blockTime).toBeNull();
    }
  });
  it('operator label and close', () => {
    const f = fake({});
    const src = lightwalletdSource({ client: f.client });
    expect(src.name).toBe('lightwalletd');
    expect(src.operator).toBe('zec.rocks');
    expect(lightwalletdSource({ client: f.client, host: 'lwd.example:443' }).operator).toBe('lwd.example:443');
    src.close();
    expect(f.closed).toBe(1);
  });
  it('Round 3b (SPEC draft 5): the text of a gRPC error is a remote value: cut to 80 characters and written out', async () => {
    const text = `server says\u202E\u200B\r${'Q'.repeat(300)}TAIL-NEVER-SHOWN`;
    const message = await lightwalletdSource({ client: fake({ [v5.txid]: { error: { code: 14, message: text } } }).client })
      .getTx(v5.txid)
      .then(() => 'no error', (e: unknown) => (e as Error).message);
    expect(message).toBe(`lightwalletd: server says\\u202E\\u200B\\u000D${'Q'.repeat(66)}… (${text.length} characters)`);
  });
});
