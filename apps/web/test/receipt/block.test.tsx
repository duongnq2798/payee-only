// The block of the Zcash transaction, checked after the verdict. The block is a real one (packages/core/test/fixtures); no
// network. What it says stands beside the first Zcash check, and changes no verdict.
import { readFileSync } from 'node:fs';
import type { ReceiptSnapshot } from '@payeeonly/session';
import { proveMined } from '@zecpay/core/zcash-block';
import { afterEach, expect, test, vi } from 'vitest';
import { blockOf, blockWords, overheard, type BlockView, type Heard } from '../../src/receipt/block.ts';
import { BLOCKS, RECEIPTS } from '../../src/receipt/states.tsx';
import { checksOf } from '../../src/shared/SixChecks.tsx';
import { stagedWorld } from '../../src/shared/stages.ts';

const real = JSON.parse(readFileSync(new URL('../../../../packages/core/test/fixtures/zcash-block-3715748.json', import.meta.url), 'utf8')) as { height: number; hash: string; txid: string; raw: string };
const raw_block = Buffer.from(real.raw, 'base64').toString('hex');
const answers = (body: unknown, status = 200): void => {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(body), { status }));
};
const theBlock = { context: { code: 200 }, data: { [real.height]: { raw_block } } };
const heard = (hash: string | null, height = real.height): Heard => new Map([[real.txid, new Map([['zecblock', { label: 'ZecBlock', height, hash }], ['blockchair', { label: 'Blockchair', height, hash: null }]])]]);
const load = async () => proveMined;
afterEach(() => {
  vi.unstubAllGlobals();
});

test('a real block: it holds the payment, and the hash that another source names is compared', async () => {
  answers(theBlock);
  const proven = { at: 'proven', height: real.height, sameHash: ['ZecBlock'], otherHash: [] };
  expect(await blockOf(real.txid, 'zecblock', heard(real.hash), load)).toEqual(proven);
  expect(await blockOf(real.txid, 'zecblock', heard('0'.repeat(64)), load)).toEqual({ ...proven, sameHash: [], otherHash: ['ZecBlock'] });
  expect(await blockOf(real.txid, 'zecblock', heard(null), load)).toEqual({ ...proven, sameHash: [] });
});

test('a block that does not hold it is no proof, and says so', async () => {
  answers(theBlock);
  const id = '0'.repeat(64);
  const other: Heard = new Map([[id, new Map([['zecblock', { label: 'ZecBlock', height: real.height, hash: real.hash }]])]]);
  expect(await blockOf(id, 'zecblock', other, load)).toEqual({ at: 'refused' });
});

test('whatever goes wrong on the way: not checked here', async () => {
  answers({}, 430);
  expect(await blockOf(real.txid, 'zecblock', heard(real.hash), load)).toEqual({ at: 'unread' });
  expect(await blockOf(real.txid, 'zecblock', heard(real.hash), () => Promise.reject(new Error('the file did not load')))).toEqual({ at: 'unread' });
  expect(await blockOf(real.txid, 'zecblock', new Map(), load)).toEqual({ at: 'unread' });
});

test('the sources are asked as before, and what they say about the block is kept', async () => {
  const world = stagedWorld();
  const [first] = world.ports.zcash;
  if (!first) throw new Error('no source');
  const tx = { txid: real.txid, version: 5, height: real.height, blockTime: 1, transparentInputs: 0, outputs: [], blockHash: real.hash };
  const kept: Heard = new Map();
  const { ports } = overheard({ ...world, ports: { ...world.ports, zcash: [{ ...first, name: 'zecblock', label: 'ZecBlock', getTx: async () => tx }, { ...first, name: 'silent', getTx: async () => null }] } }, kept);
  expect(await Promise.all(ports.zcash.map((z) => z.getTx(real.txid)))).toEqual([tx, null]);
  expect(kept).toEqual(new Map([[real.txid, new Map([['zecblock', { label: 'ZecBlock', height: real.height, hash: real.hash }]])]]));
});

const receipt = (await RECEIPTS.real()).at(-1) as ReceiptSnapshot;
const views: Array<[string, BlockView]> = Object.entries(BLOCKS);
test.each(views)('%s: one sentence beside the first Zcash check, and nothing else moves', (_, block) => {
  const without = checksOf(receipt);
  const withIt = checksOf(receipt, blockWords(block));
  expect(withIt.map((c) => ({ ...c, computed: null }))).toEqual(without.map((c) => ({ ...c, computed: null })));
  const added = withIt.flatMap((c, i) => (c.computed ?? []).filter((text) => !without[i]?.computed?.includes(text)));
  expect(added).toEqual([blockWords(block)]);
  // No full node, and no word that sounds like one.
  expect(added[0]).not.toMatch(/full node|the chain|verified|main chain/i);
});
test('the words', () => {
  expect(blockWords(BLOCKS['real-block-unread'] as BlockView)).toContain('not checked here');
  expect(blockWords(BLOCKS['real-block'] as BlockView)).toMatch(/^One block, checked in this browser: .*merkle root.*proof of work.*solution.*ZecBlock names the same hash/);
  expect(blockWords({ at: 'proven', height: 1, sameHash: ['a proxy', 'b'], otherHash: [] })).toContain('. A proxy and b name the same hash for it.');
});
test('the id from the bytes stands at both sources that handed them over', () => {
  expect(checksOf(receipt).map((c) => c.computed?.length ?? 0)).toEqual(checksOf(receipt).map((c) => (/Zcash source/.test(c.what) ? 1 : 0)));
});
