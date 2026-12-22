// Live: reads public transactions from lightwalletd (zec.rocks:443). Skipped unless LIVE=1. Node only.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { lightwalletdSource } from '../src/node/index.js';

const fixtures = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/zcash-tx.json', import.meta.url)), 'utf8')) as Array<{ label: string; txid: string; version: number; height: number; compact: { transparentInputs: number; outputCount: number } }>;

describe.skipIf(process.env.LIVE !== '1')('lightwalletd live (LIVE=1)', () => {
  it('reads one v4, one v5 and one v6 fixture transaction and agrees with the recorded data', async () => {
    const src = lightwalletdSource();
    try {
      for (const label of ['v4 shielded to transparent', 'v5 shielded to transparent', 'v6 shielded to transparent']) {
        const f = fixtures.find((x) => x.label === label)!;
        const tx = await src.getTx(f.txid);
        console.log('LIVE lightwalletd:', label, tx && { height: tx.height, blockTime: tx.blockTime, inputs: tx.transparentInputs, outputs: tx.outputs.length, idCheckedFromBytes: tx.idCheckedFromBytes });
        expect(tx).not.toBeNull();
        expect(tx!.version).toBe(f.version);
        expect(tx!.height).toBe(f.height);
        expect(tx!.blockTime).toBeGreaterThan(1_500_000_000);
        expect(tx!.transparentInputs).toBe(f.compact.transparentInputs);
        expect(tx!.outputs.length).toBe(f.compact.outputCount);
        expect(tx!.idCheckedFromBytes).toBe(f.version === 4); // the id of the v4 transaction was recomputed from the bytes
      }
      expect(await src.getTx('00'.repeat(31) + '01')).toBeNull();
    } finally {
      src.close();
    }
  }, 60_000);
});
