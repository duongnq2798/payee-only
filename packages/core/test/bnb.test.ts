// BNB Chain helpers: ABI fragments against the contract build, the storage-based settlement record, the block-by-block
// history reader and the destination transaction reader. SIMULATED chain (./fake-chain.ts), no network.
import { readFileSync } from 'node:fs';
import { toEventSelector, toFunctionSelector, type Abi, type AbiParameter, type Address, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import {
  findTransferToInvoice, INVOICE_SETTLED_TOPIC, invoiceFactoryAbi, invoiceSettledEvent, readDestinationTx, readSettlementHistory, readSettlementRecord,
  SETTLEMENT_STATUS, toContractTerms, type HistoryArgs,
} from '../src/bnb.js';
import { MAX_HISTORY_HOPS, NATIVE_TOKEN } from '../src/constants.js';
import { invoiceAddress, invoiceId } from '../src/invoice.js';
import { refHash } from '../src/terms.js';
import { fakeChain, newCalls, type FakeChainOptions, type FakeSettlement } from './fake-chain.js';
import { FACTORY, PAYEE, REPO_ROOT, sampleTerms, VAULT_IMPL } from './helpers.js';

const terms = sampleTerms();
const ID = invoiceId(terms, FACTORY);
const VAULT = invoiceAddress(terms, { factory: FACTORY, vaultImplementation: VAULT_IMPL });
const RH = refHash(terms);
const OTHER: Address = '0x1111111111111111111111111111111111111111';
const OTHER_ID: Hex = `0x${'77'.repeat(32)}`;
const TIME = 1_798_000_000;
const A = terms.amount;
const chain = (o: Partial<FakeChainOptions> = {}) =>
  fakeChain({ factory: FACTORY, invoiceId: ID, vault: VAULT, token: terms.token, payee: PAYEE, amountDue: A, expiry: terms.expiry, refHash: RH, defaultTime: TIME, ...o });
const expectTerms: HistoryArgs['expect'] = { payee: PAYEE, token: terms.token, amountDue: A, expiry: terms.expiry, refHash: RH, vault: VAULT };

describe('ABI fragments of the library against contracts/abi/*.json', () => {
  const built = JSON.parse(readFileSync(`${REPO_ROOT}contracts/abi/InvoiceFactory.json`, 'utf8')) as Abi;
  // Name, type and (for events) the indexed flag of every parameter, tuples included. internalType is a compiler detail.
  // A parameter without an indexed flag is not indexed (the human-readable form leaves the flag out, the build writes false).
  const shape = (ps: readonly AbiParameter[] | undefined): unknown =>
    (ps ?? []).map((p) => ({ name: p.name ?? '', type: p.type, indexed: (p as { indexed?: boolean }).indexed === true, ...('components' in p ? { components: shape(p.components) } : {}) }));
  const item = (abi: Abi, type: string, name: string): any => {
    const found = abi.filter((e) => e.type === type && 'name' in e && e.name === name);
    expect(found, `${type} ${name}`).toHaveLength(1);
    return found[0];
  };
  const mine = invoiceFactoryAbi as Abi;
  it.each(mine.filter((e) => e.type === 'function').map((e) => (e as { name: string }).name))('function %s', (name) => {
    const a = item(mine, 'function', name);
    const b = item(built, 'function', name);
    expect(shape(a.inputs)).toEqual(shape(b.inputs));
    expect(shape(a.outputs)).toEqual(shape(b.outputs));
    expect(a.stateMutability).toBe(b.stateMutability);
    expect(toFunctionSelector(a)).toBe(toFunctionSelector(b));
  });
  it.each(mine.filter((e) => e.type === 'event').map((e) => (e as { name: string }).name))('event %s', (name) => {
    const a = item(mine, 'event', name);
    const b = item(built, 'event', name);
    expect(shape(a.inputs)).toEqual(shape(b.inputs));
    expect(toEventSelector(a)).toBe(toEventSelector(b));
  });
  it.each(mine.filter((e) => e.type === 'error').map((e) => (e as { name: string }).name))('error %s', (name) => {
    expect(shape(item(mine, 'error', name).inputs)).toEqual(shape(item(built, 'error', name).inputs));
  });
  it('the library declares every function and event of the factory, and the event it decodes is the built one', () => {
    const names = (abi: Abi, type: string): string[] => abi.filter((e) => e.type === type).map((e) => (e as { name: string }).name).sort();
    expect(names(mine, 'function')).toEqual(names(built, 'function'));
    expect(names(mine, 'event')).toEqual(names(built, 'event'));
    expect(names(mine, 'function')).toEqual(['invoiceId', 'invoices', 'recover', 'settle', 'statusOf', 'vaultImplementation', 'vaultOf']);
    expect(shape(invoiceSettledEvent.inputs)).toEqual(shape(item(built, 'event', 'InvoiceSettled').inputs));
    expect(INVOICE_SETTLED_TOPIC).toBe(toEventSelector(item(built, 'event', 'InvoiceSettled')));
    expect(SETTLEMENT_STATUS).toEqual(['None', 'Partial', 'Paid', 'Overpaid']);
  });
  it('the vault ABI is the one of the spec (the library calls none of it)', () => {
    const vault = JSON.parse(readFileSync(`${REPO_ROOT}contracts/abi/InvoiceVault.json`, 'utf8')) as Abi;
    expect(vault.filter((e) => e.type === 'function').map((e) => (e as { name: string }).name).sort()).toEqual(['factory', 'sweep']);
  });
  it('toContractTerms gives the struct of the contract', () => {
    expect(toContractTerms(terms)).toEqual({ token: terms.token, payee: PAYEE, amount: A, expiry: terms.expiry, refHash: RH });
  });
});

describe('readSettlementRecord: the record comes from contract storage (eth_call), never from logs', () => {
  it('nothing settled', async () => {
    const calls = newCalls();
    const r = await readSettlementRecord(chain({ calls, pending: A }), { factory: FACTORY, terms });
    expect(r).toEqual({ totalPaid: 0n, firstSettledBlock: 0n, lastSettledBlock: 0n, settlements: 0n, pending: A, pendingNote: null });
    expect(calls).toEqual({ contract: ['invoices', 'statusOf'], blockReceipts: [], getLogs: [] });
  });
  it('asks the pinned factory for invoices(invoiceId) and statusOf(terms)', async () => {
    const asked: Array<{ address: unknown; functionName: unknown; args: unknown }> = [];
    const base = chain({ settlements: [{}] });
    const spy = { ...base, readContract: async (a: { address: unknown; functionName: unknown; args: unknown }) => { asked.push(a); return (base.readContract as (x: unknown) => Promise<unknown>)(a); } } as typeof base;
    await readSettlementRecord(spy, { factory: FACTORY, terms });
    expect(asked.map((a) => [a.address, a.functionName])).toEqual([[FACTORY, 'invoices'], [FACTORY, 'statusOf']]);
    expect(asked[0]!.args).toEqual([ID]);
    expect(asked[1]!.args).toEqual([toContractTerms(terms)]);
  });
  it('one settle, several settles, overpayment', async () => {
    expect(await readSettlementRecord(chain({ settlements: [{}] }), { factory: FACTORY, terms })).toMatchObject({ totalPaid: A, firstSettledBlock: 5001n, lastSettledBlock: 5001n, settlements: 1n, pending: 0n });
    const three: FakeSettlement[] = [{ block: 10n, swept: 1n }, { block: 20n, swept: 2n }, { block: 20n, swept: A }];
    expect(await readSettlementRecord(chain({ settlements: three }), { factory: FACTORY, terms })).toMatchObject({ totalPaid: A + 3n, firstSettledBlock: 10n, lastSettledBlock: 20n, settlements: 3n });
  });
  it('an unreadable or implausible record throws; a failing statusOf only leaves pending unknown', async () => {
    await expect(readSettlementRecord(chain({ record: 'throw' }), { factory: FACTORY, terms })).rejects.toThrow();
    for (const record of [null, 5n, [], [1n, 1n, 1n], [1n, 1n, 1n, 1n, 1n], [1, 1, 1, 1], [-1n, 0n, 0n, 0n], [5n, 0n, 0n, 0n], [0n, 0n, 0n, 1n], [5n, 0n, 7n, 1n], [5n, 9n, 7n, 1n], [0n, 7n, 7n, 1n]]) {
      await expect(readSettlementRecord(chain({ record }), { factory: FACTORY, terms }), String(record)).rejects.toThrow(/invoices\(id\)/);
    }
    const noStatus = await readSettlementRecord(chain({ settlements: [{}], statusOf: 'throw' }), { factory: FACTORY, terms });
    expect(noStatus).toMatchObject({ totalPaid: A, pending: null });
    expect(noStatus.pendingNote).toMatch(/statusOf failed/);
    for (const statusOf of [null, [2, A], [2, A, -1n], 'x']) expect((await readSettlementRecord(chain({ settlements: [{}], statusOf }), { factory: FACTORY, terms })).pending).toBeNull();
    // statusOf reporting another total than invoices(id): the record changed between the reads; pending is not used
    const moved = await readSettlementRecord(chain({ settlements: [{}], statusOf: [2, A + 1n, 0n] }), { factory: FACTORY, terms });
    expect(moved.pending).toBeNull();
    expect(moved.pendingNote).toMatch(/different totals/);
  });
});

describe('readSettlementHistory: block by block along previousSettledBlock (SPEC section 5, rule 9)', () => {
  const history = async (o: Partial<FakeChainOptions>, args: Partial<HistoryArgs> = {}) => {
    const calls = newCalls();
    const c = chain({ ...o, calls });
    const record = await readSettlementRecord(c, { factory: FACTORY, terms });
    const h = await readSettlementHistory(c, { factory: FACTORY, invoiceId: ID, record, expect: expectTerms, ...args });
    return { h, calls, record };
  };
  const total = (h: { events: Array<{ amountSwept: bigint }> }): bigint => h.events.reduce((n, e) => n + e.amountSwept, 0n);

  it('nothing settled: complete, and no block is read', async () => {
    const { h, calls } = await history({ settlements: [] });
    expect(h).toEqual({ status: 'complete', events: [], reason: null, blocksRead: 0, ignoredLogs: 0 });
    expect(calls.blockReceipts).toEqual([]);
  });
  it('several blocks: follows previousSettledBlock from the last block to the first, oldest first in the result', async () => {
    const { h, calls, record } = await history({ settlements: [{ block: 100n, swept: 1n }, { block: 250n, swept: 2n }, { block: 9000n, swept: A }] });
    expect(calls.blockReceipts).toEqual([9000n, 250n, 100n]);
    expect(calls.getLogs).toEqual([]);
    expect(h.status).toBe('complete');
    expect(h.reason).toBeNull();
    expect(h.blocksRead).toBe(3);
    expect(h.events.map((e) => [e.blockNumber, e.amountSwept, e.totalPaid, e.previousSettledBlock, e.status])).toEqual([
      [100n, 1n, 1n, 0n, 'Partial'], [250n, 2n, 3n, 100n, 'Partial'], [9000n, A, A + 3n, 250n, 'Overpaid'],
    ]);
    expect(BigInt(h.events.length)).toBe(record.settlements);
    expect(total(h)).toBe(record.totalPaid);
    expect(h.events[0]).toMatchObject({ invoiceId: ID, payee: PAYEE, token: terms.token, amountDue: A, expiry: terms.expiry, refHash: RH, vault: VAULT });
    expect(h.events[0]!.txHash).toMatch(/^0x[0-9a-f]{64}$/);
  });
  it('two settles in one block: both are found, in order, and the chain continues to the earlier block', async () => {
    const { h, calls } = await history({ settlements: [{ block: 100n, swept: 5n }, { block: 200n, swept: 7n }, { block: 200n, swept: 11n }] });
    expect(calls.blockReceipts).toEqual([200n, 100n]);
    expect(h.status).toBe('complete');
    // the second settle of block 200 names block 200 itself as its previous block
    expect(h.events.map((e) => [e.blockNumber, e.amountSwept, e.previousSettledBlock])).toEqual([[100n, 5n, 0n], [200n, 7n, 100n], [200n, 11n, 200n]]);
    // and when both settles of the invoice are in its very first block
    const same = await history({ settlements: [{ block: 300n, swept: 5n }, { block: 300n, swept: 6n }] });
    expect(same.h.status).toBe('complete');
    expect(same.calls.blockReceipts).toEqual([300n]);
    expect(same.h.events.map((e) => e.previousSettledBlock)).toEqual([0n, 300n]);
  });
  it('a missing block answer: the history is partial and says where it stopped', async () => {
    const { h, calls } = await history({ settlements: [{ block: 100n, swept: 1n }, { block: 250n, swept: 2n }, { block: 9000n, swept: 3n }], missingBlocks: [250n] });
    expect(h.status).toBe('partial');
    expect(h.events.map((e) => e.blockNumber)).toEqual([9000n]);
    expect(h.reason).toMatch(/block 250 could not be read/);
    expect(h.reason).toMatch(/eth_getBlockReceipts returned no block/);
    expect(calls.blockReceipts).toEqual([9000n, 250n]);
    expect(calls.getLogs).toEqual([{ address: FACTORY, fromBlock: 250n, toBlock: 250n }]); // the fallback was tried, for that one block
    // the last block itself missing: nothing at all
    const none = await history({ settlements: [{ block: 100n }], missingBlocks: [100n] });
    expect(none.h.status).toBe('unavailable');
    expect(none.h.events).toEqual([]);
  });
  it('eth_getBlockReceipts unsupported: falls back to eth_getLogs, one block per call', async () => {
    for (const blockReceipts of ['unsupported', 'throw', 'null'] as const) {
      const { h, calls } = await history({ settlements: [{ block: 100n, swept: 1n }, { block: 250n, swept: 2n }, { block: 250n, swept: 4n }], blockReceipts });
      expect(h.status, blockReceipts).toBe('complete');
      expect(h.events.map((e) => [e.blockNumber, e.amountSwept])).toEqual([[100n, 1n], [250n, 2n], [250n, 4n]]);
      expect(calls.getLogs).toEqual([{ address: FACTORY, fromBlock: 250n, toBlock: 250n }, { address: FACTORY, fromBlock: 100n, toBlock: 100n }]);
      for (const c of calls.getLogs) expect(c.fromBlock).toBe(c.toBlock);
      expect(calls.blockReceipts).toEqual(blockReceipts === 'unsupported' ? [] : [250n, 100n]);
    }
  });
  it('neither method available: unavailable, with both errors in the reason; it does not throw', async () => {
    const { h } = await history({ settlements: [{}], blockReceipts: 'throw', getLogs: 'throw' });
    expect(h).toMatchObject({ status: 'unavailable', events: [], blocksRead: 1 });
    expect(h.reason).toMatch(/eth_getBlockReceipts/);
    expect(h.reason).toMatch(/eth_getLogs: limit exceeded/);
    const neither = await history({ settlements: [{}], blockReceipts: 'unsupported', getLogs: 'unsupported' });
    expect(neither.h.status).toBe('unavailable');
    expect(neither.h.reason).toMatch(/neither block receipts nor logs/);
  });
  it('a log from another emitter is ignored', async () => {
    // the real settle is there; next to it a log with the same invoice id from another contract
    const { h } = await history({ settlements: [{ block: 100n }], extraLogs: [{ block: 100n, emitter: OTHER, amountSwept: 999n, totalPaid: 999n }] });
    expect(h.status).toBe('complete');
    expect(h.events).toHaveLength(1);
    expect(h.events[0]!.amountSwept).toBe(A);
    expect(h.ignoredLogs).toBe(1);
    // the only log of the block comes from another contract: nothing is listed
    const only = await history({ settlements: [{ block: 100n, log: { emitter: OTHER } }] });
    expect(only.h).toMatchObject({ status: 'unavailable', events: [], ignoredLogs: 1 });
    expect(only.h.reason).toMatch(/holds no InvoiceSettled event of this invoice/);
    // also through eth_getLogs when the RPC does not apply the address filter
    const unfiltered = await history({ settlements: [{ block: 100n, log: { emitter: OTHER } }], blockReceipts: 'unsupported', getLogs: 'unfiltered' });
    expect(unfiltered.h).toMatchObject({ status: 'unavailable', events: [], ignoredLogs: 1 });
  });
  it('a log with another invoice id is ignored', async () => {
    const { h } = await history({ settlements: [{ block: 100n }], extraLogs: [{ block: 100n, invoiceId: OTHER_ID, amountSwept: 999n, totalPaid: 999n }] });
    expect(h.status).toBe('complete');
    expect(h.events.map((e) => e.invoiceId)).toEqual([ID]);
    const only = await history({ settlements: [{ block: 100n, log: { invoiceId: OTHER_ID } }] });
    expect(only.h).toMatchObject({ status: 'unavailable', events: [] });
    const unfiltered = await history({ settlements: [{ block: 100n, log: { invoiceId: OTHER_ID } }], blockReceipts: 'unsupported', getLogs: 'unfiltered' });
    expect(unfiltered.h).toMatchObject({ status: 'unavailable', events: [] });
  });
  it('a log whose fields differ from the terms, a removed log, or a log that points forward is ignored', async () => {
    const bad: Array<FakeSettlement['log']> = [
      { payee: OTHER }, { token: OTHER }, { amountDue: A + 1n }, { expiry: terms.expiry + 1n }, { refHash: OTHER_ID }, { vault: OTHER }, { removed: true }, { status: 9 }, { previousSettledBlock: 101n },
    ];
    for (const log of bad) {
      const { h } = await history({ settlements: [{ block: 100n, log }] });
      expect(h, JSON.stringify(log, (_k, v) => (typeof v === 'bigint' ? `${v}` : v))).toMatchObject({ status: 'unavailable', events: [], ignoredLogs: 1 });
    }
    // without expectations the fields are not compared with terms, but emitter and id still are
    const loose = await history({ settlements: [{ block: 100n, log: { payee: OTHER } }] }, { expect: undefined });
    expect(loose.h.status).toBe('complete');
    expect((await history({ settlements: [{ block: 100n, log: { emitter: OTHER } }] }, { expect: undefined })).h.status).toBe('unavailable');
  });
  it('events that do not add up to the record are reported as partial, never as complete', async () => {
    // the RPC hides one settle of a block with two
    const hidden = await history({ settlements: [{ block: 100n, swept: 5n }, { block: 200n, swept: 7n, log: null }, { block: 200n, swept: 11n }] });
    expect(hidden.h.status).toBe('partial');
    expect(hidden.h.reason).toMatch(/breaks at block 200|found 1 of 3/);
    // a log reporting another swept amount than the record implies
    const wrong = await history({ settlements: [{ block: 100n, swept: 5n, log: { amountSwept: 6n } }] });
    expect(wrong.h.status).toBe('partial');
    expect(wrong.h.reason).toMatch(/found 1 of 1 events, sweeping 6 of 5/);
    // a chain that never reaches zero: the log of the first settle points at an earlier block that holds nothing
    const dangling = await history({ settlements: [{ block: 100n, swept: 5n, log: { previousSettledBlock: 50n } }] });
    expect(dangling.h.status).toBe('partial');
    expect(dangling.h.reason).toMatch(/block 50 holds no InvoiceSettled event/);
    // a log that points at its own block although it is the only one there
    const loop = await history({ settlements: [{ block: 100n, swept: 5n, log: { previousSettledBlock: 100n } }] });
    expect(loop.h.status).toBe('partial');
    expect(loop.h.reason).toMatch(/breaks at block 100/);
  });
  it(`more than ${MAX_HISTORY_HOPS} hops: stops after ${MAX_HISTORY_HOPS} blocks, reads the block of the first settlement as well, and reports partial`, async () => {
    const many: FakeSettlement[] = Array.from({ length: 30 }, (_, i) => ({ block: 1000n + BigInt(i) * 10n, swept: 1n }));
    const { h, calls, record } = await history({ settlements: many });
    expect(record.settlements).toBe(30n);
    expect(MAX_HISTORY_HOPS).toBe(25);
    // 25 blocks along the chain, then (SPEC section 5, rule 9, draft 3) the block of record.firstSettledBlock
    expect(calls.blockReceipts).toHaveLength(26);
    expect(calls.blockReceipts[0]).toBe(1290n);
    expect(calls.blockReceipts[24]).toBe(1050n);
    expect(calls.blockReceipts[25]).toBe(1000n);
    expect(record.firstSettledBlock).toBe(1000n);
    expect(h.status).toBe('partial');
    expect(h.blocksRead).toBe(26);
    expect(h.events).toHaveLength(26);
    expect(h.events[0]!.blockNumber).toBe(1000n);
    expect(h.events[0]!.previousSettledBlock).toBe(0n);
    expect(h.events[1]!.blockNumber).toBe(1050n);
    expect(h.reason).toMatch(/stopped after 25 blocks/);
    expect(h.reason).toMatch(/first settlement \(1000\) was read as well/);
    // exactly 25 blocks is complete
    const exact = await history({ settlements: many.slice(0, 25) });
    expect(exact.h.status).toBe('complete');
    expect(exact.calls.blockReceipts).toHaveLength(25);
    // 30 settles in 3 blocks are 3 hops
    const dense = await history({ settlements: Array.from({ length: 30 }, (_, i) => ({ block: 1000n + BigInt(Math.floor(i / 10)), swept: 1n })) });
    expect(dense.h.status).toBe('complete');
    expect(dense.calls.blockReceipts).toHaveLength(3);
    // the limit is a parameter
    const short = await history({ settlements: many }, { maxHops: 2 });
    expect(short.h).toMatchObject({ status: 'partial', blocksRead: 3 }); // two along the chain, then the block of the first settlement
    expect(short.h.events.map((e) => e.blockNumber)).toEqual([1000n, 1280n, 1290n]);
  });
  it('never asks for logs over a range of blocks (the fake chain throws if it does)', async () => {
    const { h, calls } = await history({ settlements: [{ block: 100n, swept: 1n }, { block: 90000n, swept: 2n }], blockReceipts: 'unsupported' });
    expect(h.status).toBe('complete');
    expect(calls.getLogs.map((c) => [c.fromBlock, c.toBlock])).toEqual([[90000n, 90000n], [100n, 100n]]);
  });
  it('answers of an unexpected shape never throw', async () => {
    const base = chain({ settlements: [{ block: 100n }] });
    const record = { totalPaid: A, lastSettledBlock: 100n, settlements: 1n };
    for (const getBlockReceipts of [async () => 'x', async () => [null, 5, {}, { logs: 'x' }, { logs: [null, {}, { topics: 'x' }, { address: FACTORY, topics: [INVOICE_SETTLED_TOPIC, ID], data: '0x12' }] }], async () => { throw 'string error'; }]) {
      const h = await readSettlementHistory({ ...base, getBlockReceipts, getLogs: undefined } as never, { factory: FACTORY, invoiceId: ID, record, expect: expectTerms });
      expect(h.status).toBe('unavailable');
      expect(h.reason).toBeTruthy();
    }
  });
});

describe('readDestinationTx and findTransferToInvoice', () => {
  const HASH: Hex = `0x${'11'.repeat(32)}`;
  const args = { txHash: HASH, token: terms.token, invoiceAddress: VAULT };
  it('sums the transfers of the token to the invoice address inside one transaction', async () => {
    const c = chain({ tx: { block: 7n, time: 123456, logs: [{ value: 5n }, { value: 7n }, { to: OTHER, value: 100n }, { token: OTHER, value: 100n }] } });
    // round 3 (R4-F8): the position of the last transfer to the invoice address (log index 1) and of the transaction
    expect(await readDestinationTx(c, args)).toEqual({ state: 'success', kind: 'erc20', amount: 12n, blockNumber: 7n, blockTime: 123456, logIndex: 1, transactionIndex: 0 });
    expect(await findTransferToInvoice(c, args)).toEqual({ kind: 'erc20', amount: 12n, blockNumber: 7n, blockTime: 123456, logIndex: 1, transactionIndex: 0 });
  });
  it('tells apart: unknown transaction, reverted transaction, a transaction that moved nothing there', async () => {
    expect(await readDestinationTx(chain({ tx: { missing: true } }), args)).toEqual({ state: 'not-found' });
    expect(await readDestinationTx(chain({ tx: { status: 'reverted', block: 9n } }), args)).toEqual({ state: 'reverted', blockNumber: 9n });
    expect(await readDestinationTx(chain({ tx: { logs: [{ to: OTHER }] } }), args)).toMatchObject({ state: 'success', amount: 0n });
    for (const tx of [{ missing: true }, { status: 'reverted' as const }, { logs: [] }]) expect(await findTransferToInvoice(chain({ tx }), args)).toBeNull();
    await expect(readDestinationTx(chain({ tx: { throwReceipt: true } }), args)).rejects.toThrow(/rpc down/);
    await expect(readDestinationTx(chain({ throwBlock: true }), args)).rejects.toThrow(/rpc down/);
  });
  it('native BNB: the transaction value when it is sent straight to the invoice address', async () => {
    const native = { txHash: HASH, token: NATIVE_TOKEN, invoiceAddress: VAULT };
    expect(await readDestinationTx(chain({ tx: { nativeValue: 5n, logs: [] } }), native)).toMatchObject({ state: 'success', kind: 'native', amount: 5n });
    // sent to a contract that forwards it: not visible here, the amount is zero
    expect(await readDestinationTx(chain({ tx: { nativeTo: OTHER, nativeValue: 5n, logs: [] } }), native)).toMatchObject({ state: 'success', kind: 'native', amount: 0n });
  });
});
