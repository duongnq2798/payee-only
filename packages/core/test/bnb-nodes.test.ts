// The BNB Chain facts of a receipt from nodes of different operators, and only what lies in a final block (SPEC section 7).
// Everything here is SIMULATED: each node is a chain model of its own (./fake-chain.ts), no network.
import { createPublicClient } from 'viem';
import { describe, expect, it, vi } from 'vitest';
import { BNB_NODES, bnbTransport, openBnb, type BnbNode } from '../src/bnb-nodes.js';
import type { BnbReader } from '../src/bnb.js';
import { verifyReceipt, type VerifyResult } from '../src/verify.js';
import { FINAL_BLOCK, blockHashOf } from './fake-chain.js';
import { DEPOSIT, TXID } from './helpers.js';
import { DEST, EXPIRY, fakeBnb, line, sources, st, terms, type BnbOver } from './review/harness.js';

type Reader = Required<BnbReader>;
const reader = (o: BnbOver = {}, over: Partial<Record<keyof Reader, unknown>> = {}): BnbReader => ({ ...fakeBnb(o), ...over }) as BnbReader;
const nodes = (...reads: BnbReader[]): BnbNode[] => reads.map((read, i) => ({ operator: `node-${'abcd'[i]}`, read }));
const waits: number[] = [];
const run = (bnb: BnbReader | readonly BnbNode[]): Promise<VerifyResult> => {
  waits.length = 0;
  return verifyReceipt({ terms, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sources(), bnb, wait: async (ms) => void waits.push(ms) });
};
const actual = (r: VerifyResult, id: string): string => r.checks.find((c) => c.id === id)!.actual;
const fail = async (): Promise<never> => { throw new Error('rpc down'); };
const down = (): BnbReader => Object.fromEntries(Object.keys(fakeBnb()).map((k) => [k, fail])) as unknown as BnbReader;
const asked = (read: BnbReader): { read: BnbReader; calls: string[] } => {
  const calls: string[] = [];
  return { calls, read: Object.fromEntries(Object.entries(read).map(([k, f]) => [k, (a: unknown) => { calls.push(k); return (f as (a: unknown) => unknown)(a); }])) as unknown as BnbReader };
};
const PAID = 'PAID_ON_TIME_SHIELDED [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass]';

describe('two operators are asked, and their answers compared', () => {
  it('two that agree: the full verdict, both named, and nobody else is asked', async () => {
    const third = asked(reader());
    const r = await run(nodes(reader(), reader(), third.read));
    expect(line(r)).toBe(PAID);
    expect(r.trust.bnbNodes).toEqual(['node-a', 'node-b']);
    expect(r.trust.statement).toContain('The BNB Chain details come from nodes of node-a and node-b; the page compared their answers.');
    expect(third.calls).toEqual([]);
    expect(waits).toEqual([]);
    expect(r.notFinal).toBe(false);
  });

  // VER-1: one lying node was enough for each of these.
  const lateTx: BnbOver = { tx: { time: EXPIRY + 3600 } };
  const LIES: Array<[string, BnbOver, BnbOver]> = [
    ['the time of the block', lateTx, {}],
    ['the amount that arrived', { tx: { logs: [{ value: terms.amount / 2n }] }, settle: [{ totalPaid: terms.amount / 2n }] }, {}],
    ['the settlement record', { settle: [] }, {}],
    ['a transfer that was reverted', { tx: { status: 'reverted' } }, {}],
    ['the block of the transfer', { tx: { block: 4_999n } }, {}],
    ['who the money went to', { tx: { logs: [{ to: '0x1111111111111111111111111111111111111111' }] } }, {}],
    ['the events of a settle', {}, { settle: [{ payee: '0x1111111111111111111111111111111111111111' }] }],
  ];
  it.each(LIES)('one of two lies about %s: not verifiable, whichever comes first, and the reason names both', async (_, truth, lie) => {
    for (const pair of [[truth, lie], [lie, truth]] as const) {
      const r = await run(nodes(reader(pair[0]), reader(pair[1]), reader(truth)));
      expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
      expect(r.verdict.reason).toMatch(/node-a and node-b answer differently about /);
      expect(st(r, 'settlement') === 'unavailable' || st(r, 'bnb-transfer') === 'unavailable').toBe(true);
    }
  });
  it('the same facts in another form are no difference: order of fields, letter case, fields without a meaning here', async () => {
    const b = fakeBnb();
    const upper = (h: string): string => `0x${h.slice(2).toUpperCase()}`;
    const other = reader({}, {
      getTransactionReceipt: async (a: never) => {
        const { logs, blockHash, ...rest } = (await b.getTransactionReceipt(a)) as unknown as { blockHash: string; logs: Array<{ address: string }> };
        return { gasUsed: 5n, logs: logs.map((l) => ({ ...l, address: l.address.toLowerCase() })), blockHash: upper(blockHash), ...rest };
      },
      getBlock: async (a: never) => ({ ...(await b.getBlock(a)), miner: '0x' }),
    });
    expect(line(await run(nodes(reader(), other)))).toBe(PAID);
  });
  it('one that is down, on another chain, or without a final block is replaced by the next: still two', async () => {
    const wrong = [down(), reader({}, { getChainId: async () => 97 }), reader({}, { getBlock: fail }), reader({}, { getBlock: async () => ({ number: null }) })];
    for (const w of wrong) {
      for (const list of [[w, reader(), reader()], [reader(), w, reader()]]) {
        const r = await run(nodes(...list));
        expect(line(r)).toBe(PAID);
        expect(r.trust.bnbNodes).toEqual(list[0] === w ? ['node-b', 'node-c'] : ['node-a', 'node-c']);
      }
    }
  });
  it('one that serves no old receipt is replaced for this question only', async () => {
    const young = reader({}, { getTransactionReceipt: async () => { throw new Error('Archive requests require a personal token'); }, getBlockReceipts: fail });
    const third = asked(reader());
    const r = await run(nodes(reader(), young, third.read));
    expect(line(r)).toBe(PAID);
    expect(r.trust.bnbNodes).toEqual(['node-a', 'node-b', 'node-c']);
    expect(third.calls).not.toContain('readContract');
  });
  it('nobody else answers: the verdict stays, with the flag and a sentence that names the one', async () => {
    const r = await run(nodes(down(), reader(), down(), down()));
    expect(r.verdict).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: ['SINGLE_BNB_NODE'] });
    expect(r.trust.bnbNodes).toEqual(['node-b']);
    expect(r.trust.statement).toContain('The BNB Chain details come from one node only (node-b).');
  });
  it('one fact alone from one node is enough for the flag; events that only describe the settle are not', async () => {
    const noRecord = await run(nodes(reader(), reader({}, { readContract: fail })));
    expect(noRecord.verdict.flags).toEqual(['SINGLE_BNB_NODE']);
    const noEvents = await run(nodes(reader(), reader({}, { getBlockReceipts: fail, getLogs: fail })));
    expect([noEvents.verdict.flags, noEvents.settlement.history!.status]).toEqual([[], 'complete']);
    // settle and transfer in one block: now the events decide
    const oneBlock: BnbOver = { settle: [{ block: 5000n }] };
    const order = await run(nodes(reader(oneBlock), reader(oneBlock, { getBlockReceipts: fail, getLogs: fail })));
    expect(order.verdict).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: ['SINGLE_BNB_NODE'] });
  });
  it('a plain reader is one node; two nodes of one operator are one; so is one reader under two names', async () => {
    const same = reader();
    for (const bnb of [reader(), [{ operator: 'X.org', read: reader() }, { operator: ' x.ORG ', read: reader({ settle: [] }) }], nodes(same, same)] as Array<BnbReader | BnbNode[]>) {
      const r = await run(bnb);
      expect(r.verdict).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: ['SINGLE_BNB_NODE'] });
      expect(r.trust.statement).toContain('The BNB Chain details come from one node only');
    }
  });
  it('no node that can be used: unavailable, and one reason when it is the same everywhere', async () => {
    const r = await run(nodes(down(), down()));
    expect([r.verdict.code, st(r, 'bnb-transfer'), st(r, 'settlement'), r.trust.bnbNodes]).toEqual(['NOT_VERIFIABLE', 'unavailable', 'unavailable', []]);
    expect(actual(r, 'bnb-transfer').match(/rpc down/g)).toHaveLength(1);
    const two = await run(nodes(down(), reader({}, { getChainId: async () => 97 })));
    expect(actual(two, 'bnb-transfer')).toMatch(/node-a: .*rpc down; node-b: .*97/);
    expect(st(await run([]), 'bnb-transfer')).toBe('unavailable');
  });
  it('a node that says "too many questions, come back in half a minute" is asked once more after a second and then left', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url);
      return new Response('{"error":"rate limit"}', { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '30' } });
    });
    try {
      const began = Date.now();
      await expect(createPublicClient({ transport: bnbTransport(['https://node.example']) }).getChainId()).rejects.toThrow(/429/);
      expect(asked).toHaveLength(2);
      expect(Date.now() - began).toBeLessThan(3_000);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('the list of public nodes: every operator once, https, and more than two', () => {
    expect(BNB_NODES.length).toBeGreaterThan(2);
    expect(new Set(BNB_NODES.map((n) => n.operator)).size).toBe(BNB_NODES.length);
    for (const u of BNB_NODES.flatMap((n) => n.urls)) expect(new URL(u).protocol).toBe('https:');
  });
});

describe('a node that does not know something yet', () => {
  const unknown = (): never => { throw Object.assign(new Error('Block not found.'), { name: 'BlockNotFoundError' }); };
  const noReceipt = (): never => { throw Object.assign(new Error('could not be found'), { name: 'TransactionReceiptNotFoundError' }); };
  /** Fails so often, then answers. */
  const after = (n: number, no: () => unknown, yes: (a: never) => unknown) => async (a: never): Promise<unknown> => (n-- > 0 ? no() : yes(a));

  it('a block: asked again shortly, never a contradiction', async () => {
    const b = fakeBnb();
    for (const no of [unknown, () => null]) {
      let left = 2;
      const slow = reader({}, { getBlock: async (a: { blockTag?: string }) => (a.blockTag === undefined && left-- > 0 ? no() : b.getBlock(a as never)) });
      expect(line(await run(nodes(reader(), slow)))).toBe(PAID);
      expect(waits).toHaveLength(2);
      expect(Math.max(...waits)).toBeLessThan(2_000);
    }
  });
  it('a block that it never comes to know: the next node answers; without one, one node is left', async () => {
    const b = fakeBnb();
    const stuck = reader({}, { getBlock: async (a: { blockTag?: string }) => (a.blockTag === undefined ? unknown() : b.getBlock(a as never)) });
    expect(line(await run(nodes(reader(), stuck, reader())))).toBe(PAID);
    expect((await run(nodes(reader(), stuck))).verdict.flags).toEqual(['SINGLE_BNB_NODE']);
    expect(waits.reduce((a, x) => a + x, 0)).toBeLessThan(4_000);
  });
  it('a receipt: asked again; then its block says whether the transaction is there', async () => {
    const b = fakeBnb();
    const full = (await b.getTransactionReceipt({ hash: DEST })) as unknown as object;
    expect(line(await run(nodes(reader(), reader({}, { getTransactionReceipt: after(2, noReceipt, (a) => b.getTransactionReceipt(a)) }))))).toBe(PAID);
    const blocks = (inBlock: unknown[]) => async (a: { blockNumber: bigint }) => (a.blockNumber === 5000n ? inBlock : b.getBlockReceipts!(a as never));
    // It keeps no index of old transactions, and its block has this one.
    expect(line(await run(nodes(reader(), reader({}, { getTransactionReceipt: noReceipt, getBlockReceipts: blocks([full]) }))))).toBe(PAID);
    // Its block does not have it: that is another chain than the first node shows.
    for (const list of [[reader(), 1], [reader(), 0]] as const) {
      const other = reader({}, { getTransactionReceipt: noReceipt, getBlockReceipts: blocks([{ transactionHash: `0x${'99'.repeat(32)}`, logs: [] }]) });
      const r = await run(nodes(...(list[1] === 1 ? [list[0], other] : [other, list[0]])));
      expect([r.verdict.code, r.verdict.reason]).toEqual(['NOT_VERIFIABLE', expect.stringMatching(/answer differently about the receipt/)]);
    }
    // It cannot serve the block: no answer, so the next node is asked.
    const mute = reader({}, { getTransactionReceipt: noReceipt, getBlockReceipts: blocks([]) });
    expect(line(await run(nodes(reader(), mute, reader())))).toBe(PAID);
    expect((await run(nodes(reader(), mute))).verdict.flags).toEqual(['SINGLE_BNB_NODE']);
  });
  it('a transaction that no node knows: in progress, and nobody waits for it', async () => {
    const r = await run(nodes(...Array.from({ length: 4 }, () => reader({ tx: { missing: true } }))));
    expect([r.verdict.code, r.notFinal, waits]).toEqual(['IN_PROGRESS', false, []]);
  });
  it('an old receipt that the first two no longer have in their index: the others are asked before it is called unknown', async () => {
    // The block still has it at the first two, so two operators stand behind it.
    const b = fakeBnb();
    const full = await b.getTransactionReceipt({ hash: DEST });
    const forgot = (inBlock: unknown[]): BnbReader => reader({}, { getTransactionReceipt: noReceipt, getBlockReceipts: async (a: { blockNumber: bigint }) => (a.blockNumber === 5000n ? inBlock : b.getBlockReceipts!(a as never)) });
    expect(line(await run(nodes(forgot([full]), forgot([full]), reader(), reader())))).toBe(PAID);
    // They cannot serve the block either: the fourth confirms the third, and without a fourth it stands alone.
    const four = await run(nodes(forgot([]), forgot([]), reader(), reader()));
    expect([line(four), four.verdict.flags]).toEqual([PAID, []]);
    const three = await run(nodes(forgot([]), forgot([]), reader()));
    expect([three.verdict.code, three.verdict.flags]).toEqual(['PAID_ON_TIME_SHIELDED', ['SINGLE_BNB_NODE']]);
    // Nor does a third one alone make a payment of nothing: the block of the others does not have it.
    const invented = await run(nodes(forgot([{ transactionHash: `0x${'99'.repeat(32)}`, logs: [] }]), forgot([]), reader()));
    expect(invented.verdict.code).toBe('NOT_VERIFIABLE');
  });
});

describe('only what is in a final block counts', () => {
  const H = 5_000n;
  const final = (n: bigint, over: BnbOver = {}): BnbReader => reader({ ...over, chain: { ...over.chain, finalBlock: n } as never });
  /** The record as a node keeps it: at each height what was settled up to there. */
  const recordAt = (settledIn: bigint, head: bigint, o: BnbOver = {}, finalBlock = H + 5n): BnbReader => {
    const [full, none] = [fakeBnb({ ...o, settle: [{ block: settledIn }] }), fakeBnb({ ...o, settle: [] })];
    return reader({ ...o, settle: [{ block: settledIn }] }, {
      getBlock: async (a: { blockTag?: string }) => (a.blockTag === 'finalized' ? { number: finalBlock } : full.getBlock(a as never)),
      readContract: async (a: { blockNumber?: bigint; blockTag?: string }) => ((a.blockTag === 'latest' ? head : a.blockNumber!) >= settledIn ? full : none).readContract(a as never),
    });
  };
  it('a transfer above the last final block: in progress, "not final yet", to be asked again soon; nothing is read of it', async () => {
    const r = await run(nodes(final(H - 1n), final(H - 1n)));
    expect([r.verdict.code, st(r, 'bnb-transfer'), r.notFinal]).toEqual(['IN_PROGRESS', 'pending', true]);
    expect(r.verdict.reason).toMatch(/is in block 5000, which is not final yet/);
    // a reverted transaction can still be replaced as well
    const reverted: BnbOver = { tx: { status: 'reverted' } };
    expect((await run(nodes(final(H - 1n, reverted), final(H - 1n, reverted)))).verdict.code).toBe('IN_PROGRESS');
    expect((await run(nodes(final(H, { settle: [{ block: H }] }), final(H, { settle: [{ block: H }] })))).verdict.code).toBe('PAID_ON_TIME_SHIELDED');
  });
  it('two nodes on two forks above the final block do not contradict each other: it is not final yet', async () => {
    const r = await run(nodes(final(H - 1n), final(H - 1n, { tx: { block: H + 1n } })));
    expect([r.verdict.code, r.notFinal]).toEqual(['IN_PROGRESS', true]);
  });
  it('the lower one of the two final blocks counts', async () => {
    expect((await run(nodes(final(H + 3n), final(H - 1n)))).notFinal).toBe(true);
    expect((await run(nodes(final(H - 1n), final(H + 3n)))).notFinal).toBe(true);
  });
  it('a node that stands still, or runs ahead, is not used for the comparison when there is another', async () => {
    const r = await run(nodes(final(H - 4_000n), final(H + 20n), final(H + 22n)));
    expect([line(r), r.trust.bnbNodes]).toEqual([PAID, ['node-b', 'node-c']]);
    const two = await run(nodes(final(H - 4_000n), final(H + 20n)));
    expect([two.verdict.code, actual(two, 'bnb-transfer')]).toEqual(['NOT_VERIFIABLE', expect.stringMatching(/too far apart \(node-a 1000, node-b 5020\)/)]);
  });
  it('a settle above the last final block: delivered, not yet settled, and said so', async () => {
    const read = (): BnbReader => recordAt(H + 7n, H + 8n);
    const r = await run(nodes(read(), read()));
    expect(r.verdict).toMatchObject({ code: 'AWAITING_SETTLEMENT', reason: 'a settle in block 5007 is not final yet' });
    expect([st(r, 'settlement'), r.notFinal]).toEqual(['pending', true]);
    expect(actual(r, 'settlement')).toMatch(/a settle in block 5007 is not final yet$/);
    // later the same block is final
    const later = (): BnbReader => recordAt(H + 7n, H + 12n, {}, H + 9n);
    expect(line(await run(nodes(later(), later())))).toBe(PAID);
  });
  it('without a newer settle there is nothing to wait for', async () => {
    const r = await run(nodes(reader({ settle: [] }), reader({ settle: [] })));
    expect([r.verdict.code, r.verdict.reason, r.notFinal]).toEqual(['AWAITING_SETTLEMENT', null, false]);
  });
  it('C-6: a block with another hash than the one of the receipt is no answer', async () => {
    const b = fakeBnb();
    const forked = (hash: unknown): BnbReader => reader({}, { getBlock: async (a: { blockTag?: string }) => ({ ...((await b.getBlock(a as never)) as object), ...(a.blockTag === undefined ? { hash } : {}) }) });
    for (const hash of [blockHashOf(77n), null, undefined, 5]) {
      const r = await run(forked(hash));
      expect([r.verdict.code, st(r, 'bnb-transfer')]).toEqual(['NOT_VERIFIABLE', 'unavailable']);
      expect(actual(r, 'bnb-transfer')).toMatch(/the block returned has another hash than the block of the receipt/);
    }
  });
  it('every read of the record names the block it is read at', async () => {
    const at: unknown[] = [];
    const b = fakeBnb();
    const seen = (): BnbReader => reader({}, { readContract: async (a: { blockNumber?: bigint }) => { at.push(a.blockNumber); return b.readContract(a as never); } });
    await run(nodes(seen(), seen()));
    expect(new Set(at)).toEqual(new Set([FINAL_BLOCK]));
    const opened = await openBnb(nodes(seen(), seen()));
    expect('finalBlock' in opened && opened.finalBlock).toBe(FINAL_BLOCK);
  });
});
