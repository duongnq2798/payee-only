// The linkability check (SPEC section 2): has history, no history seen, could not check. No network: the ZecBlock
// answers are the ones recorded by spike 05, the Blockchair answer is the one recorded by the review; the rest is SIMULATED.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BLOCKCHAIR_ZCASH_ADDRESS_URL, ZECBLOCK_API_URL } from '../src/constants.js';
import { assessRefundAddress, blockchairAddressSource, zecblockAddressSource, ZCASH_INDEX_HEIGHT_FLOOR, type AddressHistorySource } from '../src/linkability.js';

const read = (p: string): any => JSON.parse(readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8'));
const usedFx = read('./fixtures/spike05-cipherscan-address-used.json');
const unusedFx = read('./fixtures/spike05-cipherscan-address-unused.json');
const blockchairFx = read('./review/fixtures/blockchair-address-real.json');
const USED = usedFx.body.data.address as string;
const UNUSED = unusedFx.body.data.address as string;

type Reply = { status: number; body: unknown } | Error;
/** A fetch that answers per host: 'zecblock' or 'blockchair'. Records every URL asked. */
const net = (replies: { zecblock?: Reply; blockchair?: Reply }, seen: string[] = []): typeof fetch =>
  (async (url: string) => {
    seen.push(String(url));
    const r = String(url).startsWith(ZECBLOCK_API_URL) ? replies.zecblock : String(url).startsWith(BLOCKCHAIR_ZCASH_ADDRESS_URL) ? replies.blockchair : undefined;
    if (r === undefined) throw new Error(`unexpected request to ${url}`);
    if (r instanceof Error) throw r;
    return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), { status: r.status });
  }) as unknown as typeof fetch;
const down: Reply = { status: 503, body: {} };
const bcEmpty = (address: string, over: Record<string, unknown> = {}, state: unknown = 3_702_527): unknown => ({
  data: { [address]: { address: { type: null, balance: 0, received: 0, spent: 0, output_count: 0, unspent_output_count: 0, first_seen_receiving: null, last_seen_receiving: null, first_seen_spending: null, last_seen_spending: null, transaction_count: 0, ...over }, transactions: [], utxo: [] } },
  context: { code: 200, state },
});

describe('assessRefundAddress: the three outcomes', () => {
  it('has history: the recorded ZecBlock answer for a used address', async () => {
    const seen: string[] = [];
    const a = await assessRefundAddress(USED, net({ zecblock: { status: 200, body: usedFx.body } }, seen));
    expect(a).toMatchObject({ outcome: 'HAS_HISTORY', hasHistory: true, txCount: 4, source: 'zecblock' });
    // only one service learned the address
    expect(seen).toEqual([`${ZECBLOCK_API_URL}/addresses/${USED}`]);
    expect(a.answers).toHaveLength(1);
  });
  it('no history seen: the recorded ZecBlock answer for an unused address', async () => {
    const a = await assessRefundAddress(UNUSED, net({ zecblock: { status: 200, body: unusedFx.body } }));
    expect(a).toMatchObject({ outcome: 'NO_HISTORY_SEEN', hasHistory: false, txCount: 0, source: 'zecblock' });
    expect(a.answers[0]!.detail).toContain(String(unusedFx.body.meta.indexedHeight));
  });
  it('could not check: every source fails; this is never reported as "no history"', async () => {
    const cases: Array<{ zecblock: Reply; blockchair: Reply }> = [
      { zecblock: down, blockchair: down },
      { zecblock: new TypeError('Failed to fetch'), blockchair: new TypeError('Failed to fetch') },
      { zecblock: { status: 430, body: {} }, blockchair: { status: 430, body: { data: null } } },
      { zecblock: { status: 200, body: 'not json' }, blockchair: { status: 200, body: 'not json' } },
      { zecblock: { status: 200, body: {} }, blockchair: { status: 200, body: { data: [] } } },
      { zecblock: { status: 200, body: { data: null } }, blockchair: { status: 200, body: { data: { [UNUSED]: null } } } },
      { zecblock: { status: 404, body: {} }, blockchair: { status: 404, body: {} } },
    ];
    for (const c of cases) {
      const seen: string[] = [];
      const a = await assessRefundAddress(UNUSED, net(c, seen));
      expect(a).toMatchObject({ outcome: 'COULD_NOT_CHECK', hasHistory: null, txCount: null, source: null });
      expect(a.hasHistory).not.toBe(false);
      expect(a.answers.map((x) => x.source)).toEqual(['zecblock', 'blockchair']);
      expect(a.answers.every((x) => x.outcome === 'COULD_NOT_CHECK' && x.detail.length > 0)).toBe(true);
      expect(seen).toHaveLength(2);
    }
  });
  it('the second source steps in when the first cannot check', async () => {
    const a = await assessRefundAddress(USED, net({ zecblock: down, blockchair: { status: 200, body: blockchairFx.response } }));
    expect(a).toMatchObject({ outcome: 'HAS_HISTORY', hasHistory: true, source: 'blockchair' });
    expect(a.answers.map((x) => x.outcome)).toEqual(['COULD_NOT_CHECK', 'HAS_HISTORY']);
    const none = await assessRefundAddress(UNUSED, net({ zecblock: down, blockchair: { status: 200, body: bcEmpty(UNUSED) } }));
    expect(none).toMatchObject({ outcome: 'NO_HISTORY_SEEN', hasHistory: false, source: 'blockchair' });
  });
  it('accepts a fetch function or options; refuses anything that is not a mainnet t1/t3 address', async () => {
    const f = net({ zecblock: { status: 200, body: usedFx.body } });
    expect((await assessRefundAddress(USED, { fetch: f })).outcome).toBe('HAS_HISTORY');
    const only: AddressHistorySource = { name: 'mine', lookup: async () => ({ outcome: 'NO_HISTORY_SEEN', txCount: 0, source: 'mine', detail: 'x' }) };
    expect(await assessRefundAddress(USED, { sources: [only] })).toMatchObject({ outcome: 'NO_HISTORY_SEEN', source: 'mine' });
    // a source that throws or answers nonsense cannot check
    const broken: AddressHistorySource[] = [{ name: 'a', lookup: async () => { throw new Error('boom'); } }, { name: 'b', lookup: async () => ({ outcome: 'MAYBE' }) as never }, { name: 'c', lookup: async () => null as never }];
    expect(await assessRefundAddress(USED, { sources: broken })).toMatchObject({ outcome: 'COULD_NOT_CHECK', hasHistory: null });
    expect((await assessRefundAddress(USED, { sources: [] })).outcome).toBe('COULD_NOT_CHECK');
    for (const bad of ['', 'tmHxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', `${USED}x`]) await expect(assessRefundAddress(bad, f)).rejects.toThrow(/not a mainnet transparent address/);
  });
});

describe('zecblockAddressSource: "no history" needs a complete, current, consistent answer', () => {
  const ask = async (f: (b: any) => void, base: any = unusedFx.body, opts: { minIndexedHeight?: number } = {}) => {
    const b = structuredClone(base);
    f(b);
    return zecblockAddressSource(net({ zecblock: { status: 200, body: b } }), opts).lookup(b?.data?.address === UNUSED || b?.data?.address === USED ? b.data.address : UNUSED);
  };
  it('the untouched recorded answers', async () => {
    expect((await ask(() => undefined)).outcome).toBe('NO_HISTORY_SEEN');
    expect((await ask(() => undefined, usedFx.body)).outcome).toBe('HAS_HISTORY');
  });
  it('any sign of activity is history, whatever the count says', async () => {
    const signs: Array<(b: any) => void> = [
      (b) => (b.data.txCount = 1), (b) => (b.data.transactions = [{ txid: 'x' }]), (b) => (b.data.totalReceived = '5'), (b) => (b.data.totalReceivedZat = '5'),
      (b) => (b.data.totalSent = '5'), (b) => (b.data.balance = '1'), (b) => (b.data.firstSeen = '1794719969'),
    ];
    for (const s of signs) expect((await ask(s)).outcome).toBe('HAS_HISTORY');
    // the used answer with its count removed still shows history through the other fields
    expect((await ask((b) => delete b.data.txCount, usedFx.body)).outcome).toBe('HAS_HISTORY');
    expect((await ask((b) => (b.data.txCount = null), usedFx.body)).outcome).toBe('HAS_HISTORY');
  });
  it('an answer that is incomplete, for another address, for another network or from a stale index cannot say "no history"', async () => {
    const gaps: Array<(b: any) => void> = [
      (b) => delete b.data.txCount, (b) => (b.data.txCount = null), (b) => (b.data.txCount = '0'), (b) => (b.data.txCount = -1), (b) => (b.data.txCount = 0.5),
      (b) => delete b.data.transactions, (b) => (b.data.transactions = null), (b) => delete b.data.totalReceived, (b) => delete b.data.balance, (b) => (b.data.totalReceived = 'x'),
      (b) => (b.data.address = USED.replace('t1S', 't1T')), (b) => delete b.data.address,
      (b) => (b.meta.network = 'testnet'), (b) => delete b.meta.network, (b) => delete b.meta,
      (b) => delete b.meta.indexedHeight, (b) => (b.meta.indexedHeight = null), (b) => (b.meta.indexedHeight = 1000), (b) => (b.meta.indexedHeight = ZCASH_INDEX_HEIGHT_FLOOR - 1), (b) => (b.meta.indexedHeight = '3702722'),
    ];
    for (const g of gaps) {
      const b = structuredClone(unusedFx.body);
      g(b);
      const r = await zecblockAddressSource(net({ zecblock: { status: 200, body: b } })).lookup(UNUSED);
      expect(r.outcome, JSON.stringify(b).slice(0, 200)).toBe('COULD_NOT_CHECK');
    }
    // the floor can be raised by the caller: the recorded index height is then too old
    expect((await ask(() => undefined, unusedFx.body, { minIndexedHeight: 3_702_723 })).outcome).toBe('COULD_NOT_CHECK');
    expect((await ask(() => undefined, unusedFx.body, { minIndexedHeight: 3_702_722 })).outcome).toBe('NO_HISTORY_SEEN');
    expect((await ask((b) => (b.meta.indexedHeight = ZCASH_INDEX_HEIGHT_FLOOR))).outcome).toBe('NO_HISTORY_SEEN');
  });
});

describe('blockchairAddressSource: history from the fields a real answer carries', () => {
  const ask = (body: unknown, address = USED) => blockchairAddressSource(net({ blockchair: { status: 200, body } })).lookup(address);
  it('the recorded real answer (transaction_count null, output_count 4, received above zero) is history', async () => {
    expect(blockchairFx.response.data[USED].address.transaction_count).toBeNull();
    const r = await ask(blockchairFx.response);
    expect(r).toMatchObject({ outcome: 'HAS_HISTORY', txCount: null, source: 'blockchair' });
    expect(r.detail).toMatch(/output_count 4/);
  });
  it('each activity field alone is enough', async () => {
    for (const over of [{ transaction_count: 2 }, { output_count: 1 }, { received: 5 }, { received: '5' }, { spent: 5 }, { balance: 5 }, { first_seen_receiving: '2026-11-15 05:19:29' }, { first_seen_spending: '2026-11-15 05:19:29' }]) {
      expect((await ask(bcEmpty(USED, over))).outcome, JSON.stringify(over)).toBe('HAS_HISTORY');
    }
    const withTx = bcEmpty(USED) as any;
    withTx.data[USED].transactions = ['ab'.repeat(32)];
    expect((await ask(withTx)).outcome).toBe('HAS_HISTORY');
  });
  it('all zero at a current index height is "no history seen"; anything missing is "could not check"', async () => {
    expect(await ask(bcEmpty(USED))).toMatchObject({ outcome: 'NO_HISTORY_SEEN', txCount: 0 });
    expect((await ask(bcEmpty(USED, { transaction_count: null }))).outcome).toBe('NO_HISTORY_SEEN');
    for (const over of [{ output_count: null }, { output_count: undefined }, { received: null }, { received: undefined }, { output_count: '0' }, { received: '0' }]) {
      expect((await ask(bcEmpty(USED, over))).outcome, JSON.stringify(over)).toBe('COULD_NOT_CHECK');
    }
    for (const state of [null, 1000, ZCASH_INDEX_HEIGHT_FLOOR - 1, '3702527']) expect((await ask(bcEmpty(USED, {}, state))).outcome, String(state)).toBe('COULD_NOT_CHECK');
    const noContext = bcEmpty(USED) as any;
    delete noContext.context;
    expect((await ask(noContext)).outcome).toBe('COULD_NOT_CHECK');
    // an answer keyed by another address, or without the address object
    expect((await ask(bcEmpty(UNUSED))).outcome).toBe('COULD_NOT_CHECK');
    expect((await ask({ data: { [USED]: { transactions: [] } } })).outcome).toBe('COULD_NOT_CHECK');
    expect((await ask({ data: [] })).outcome).toBe('COULD_NOT_CHECK');
  });
});
