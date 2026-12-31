// Review 5, attacks on the rules of SPEC draft 4 that read BNB Chain: R4-F8 (the order inside one block), R4-F6 (the
// block returned is the block asked for) and R4-F7 (the first settlement at the 25-block bound).
// EVERYTHING HERE IS SIMULATED: the route record and the Zcash answers are those of test/review4/sim.ts (served to the
// library's RouteClient and Zcash sources), and BNB Chain is the block model of ./r5-chain.ts. No network.
// A test here passes while the rule holds. The same four cases of R4-F8 on the real factory bytecode are in
// ./r5-anvil.integration.test.ts.
import type { Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { readDestinationTx, readSettlementHistory, readSettlementRecord, type HistoryArgs } from '../../src/bnb.js';
import { ASSET_ID_BNB, MAX_HISTORY_HOPS, NATIVE_TOKEN, TOKENS_WITH_NATIVE } from '../../src/constants.js';
import { invoiceAddress } from '../../src/invoice.js';
import type { Terms } from '../../src/terms.js';
import { verifyReceipt, type VerifyResult } from '../two-nodes.js';
import { DEPOSIT, FACTORY, ID, PAYEE, PIN, RH, TERMS, TXID, T_TRANSFER, USDT, VAULT, actualOf, honestWorld, line, routeBody, sourcesOf, statusOf } from '../review4/sim.js';
import { N, block, chainOf, r5Reader, seeded, settle, transfer, tx, verifyOn, type R5Block, type R5Chain, type R5Log, type R5Tx } from './r5-chain.js';

const A = TERMS.amount;
const OTHER_EMITTER = '0x00000000000000000000000000000000000fa4e0' as const;
const OTHER_ID: Hex = `0x${'9c'.repeat(32)}`;
/** An earlier payer filled the record 50 blocks before: totalPaid = amount, one settlement. */
const earlierPayer = (): R5Block => block(N - 50n, [tx(0x701, [transfer(A)]), tx(0x702, [settle(A)])]);
const h = (n: number): Hex => tx(n, []).hash;
const PAID = 'PAID_ON_TIME_SHIELDED';
const AWAITING = 'AWAITING_SETTLEMENT';

describe('review 5, R4-F8: the order of the last settle and the last transfer inside ONE block (SIMULATED block model)', () => {
  it('two transactions in one block: the transfer and then the settle is settled, with a complete history and no flag', async () => {
    const r = await verifyOn(chainOf([block(N, [tx(1, [transfer(A)]), tx(2, [settle(A)])])]), [h(1)]);
    expect(line(r)).toBe(`${PAID} [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass] {}`);
    expect(r.verdict.reason).toBeNull();
    expect(actualOf(r, 'settlement')).toContain('the same block, the settle after the transfer (log index 1 of the last settle, 0 of the transfer)');
    expect(r.settlement.history).toMatchObject({ status: 'complete', reason: null });
  });
  it('two transactions in one block: the settle and then the transfer is NOT settled, although the record already covers the amount', async () => {
    const c = chainOf([earlierPayer(), block(N, [tx(2, [settle(1n)]), tx(1, [transfer(A)])])], { pending: A });
    const r = await verifyOn(c, [h(1)]);
    expect(line(r)).toBe(`${AWAITING} [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pending] {OVERPAID} reason: the last settle of block ${N} ran BEFORE the transfer of this receipt in the same block (log index 0 of the last settle, 1 of the transfer)`);
    expect(actualOf(r, 'settlement')).toContain(`${A} waiting at the invoice address`);
    // the record alone would have said "paid": the total covers the amount and the last settle is in the block of the transfer
    expect(r.settlement.record).toMatchObject({ totalPaid: A + 1n, lastSettledBlock: N, settlements: 2n });
  });
  it('ONE transaction holds both: transfer then settle is settled; settle then transfer is not', async () => {
    const after = await verifyOn(chainOf([block(N, [tx(1, [transfer(A), settle(A)])])]), [h(1)]);
    expect(after.verdict, line(after)).toMatchObject({ code: PAID, reason: null, flags: [] });
    const before = await verifyOn(chainOf([earlierPayer(), block(N, [tx(1, [settle(1n), transfer(A)])])], { pending: A }), [h(1)]);
    expect(before.verdict.code, line(before)).toBe(AWAITING);
    expect(before.verdict.reason).toMatch(/ran BEFORE the transfer of this receipt in the same block \(log index 0 of the last settle, 1 of the transfer\)/);
    expect(statusOf(before, 'settlement')).toBe('pending');
  });
  it('ONE transaction: transfer, settle, and a SECOND transfer above zero behind the settle is not settled (the second transfer waits)', async () => {
    const r = await verifyOn(chainOf([block(N, [tx(1, [transfer(A), settle(A), transfer(1n)])])], { pending: 1n }), [h(1)]);
    expect(r.verdict.code, line(r)).toBe(AWAITING);
    expect(r.verdict.reason).toMatch(/log index 1 of the last settle, 2 of the transfer/);
  });
  it('a Transfer log of value zero behind the settle is not an arrival: the receipt stays settled', async () => {
    const r = await verifyOn(chainOf([block(N, [tx(1, [transfer(A), settle(A), transfer(0n)])])]), [h(1)]);
    expect(r.verdict, line(r)).toMatchObject({ code: PAID, flags: [] });
  });
  it('two destination transactions of the receipt in one block: the settle between them is not settled, the settle behind both is', async () => {
    const between = chainOf([earlierPayer(), block(N, [tx(1, [transfer(A / 2n)]), tx(3, [settle(A / 2n)]), tx(2, [transfer(A / 2n)])])], { pending: A / 2n });
    const r = await verifyOn(between, [h(1), h(2)]);
    expect(r.verdict.code, line(r)).toBe(AWAITING);
    expect(r.verdict.reason).toMatch(/log index 1 of the last settle, 2 of the transfer/);
    // the order of the route's list does not matter
    expect((await verifyOn(between, [h(2), h(1)])).verdict.code).toBe(AWAITING);
    const behind = chainOf([block(N, [tx(1, [transfer(A / 2n)]), tx(2, [transfer(A / 2n)]), tx(3, [settle(A)])])]);
    const ok = await verifyOn(behind, [h(1), h(2)]);
    expect(ok.verdict, line(ok)).toMatchObject({ code: PAID, flags: [] });
  });
  it('destination transactions in two blocks: only the block of the LAST transfer is compared', async () => {
    // block N - 1: the first half, with a settle AFTER it; block N: a settle and then the second half
    const c = chainOf([block(N - 1n, [tx(1, [transfer(A / 2n)]), tx(4, [settle(A / 2n)])]), block(N, [tx(5, [settle(1n)]), tx(2, [transfer(A / 2n)])])], { pending: A / 2n });
    // (the record: A/2 + 1, below the amount: not covered, so AWAITING whatever the order)
    const notCovered = await verifyOn(c, [h(1), h(2)]);
    expect(notCovered.verdict, line(notCovered)).toMatchObject({ code: AWAITING, reason: null });
    // with an earlier payer the record is covered, and the order inside block N decides
    const covered = chainOf([earlierPayer(), ...c.blocks], { pending: A / 2n });
    const r = await verifyOn(covered, [h(1), h(2)]);
    expect(r.verdict.code, line(r)).toBe(AWAITING);
    expect(r.verdict.reason).toMatch(/ran BEFORE the transfer of this receipt in the same block/);
    // the mirror: in block N the transfer first, then the settle
    const mirror = chainOf([earlierPayer(), block(N - 1n, [tx(1, [transfer(A / 2n)])]), block(N, [tx(2, [transfer(A / 2n)]), tx(5, [settle(A)])])]);
    const m = await verifyOn(mirror, [h(1), h(2)]);
    expect(m.verdict.code, line(m)).toBe(PAID);
  });
  it.each([
    ['from another contract', settle(A, { emitter: OTHER_EMITTER })],
    ['marked removed', settle(A, { removed: true })],
    ['of another invoice', settle(A, { otherInvoice: OTHER_ID })],
  ])('an InvoiceSettled log %s behind the transfer does not make the receipt settled', async (_name, fake) => {
    const c = chainOf([earlierPayer(), block(N, [tx(2, [settle(1n)]), tx(1, [transfer(A)]), tx(3, [fake])])], { pending: A });
    const r = await verifyOn(c, [h(1)]);
    expect(r.verdict.code, line(r)).toBe(AWAITING);
    expect(r.verdict.reason).toMatch(/log index 0 of the last settle, 1 of the transfer/);
  });
  it('a settle in a LATER block is settled, whatever the positions say and even when no position can be read', async () => {
    const blocks = [block(N, [tx(9, [transfer(1n, { to: PAYEE })]), tx(1, [transfer(A)])]), block(N + 1n, [tx(2, [settle(A)])])];
    const r = await verifyOn(chainOf(blocks), [h(1)]);
    expect(r.verdict, line(r)).toMatchObject({ code: PAID, reason: null, flags: [] });
    const blind = await verifyOn(chainOf(blocks, { mutateLog: (l) => ({ ...l, logIndex: undefined, transactionIndex: undefined }), mutateReceipt: (x) => ({ ...x, transactionIndex: undefined }) }), [h(1)]);
    expect(blind.verdict, line(blind)).toMatchObject({ code: PAID, reason: null });
    // and a settle in an EARLIER block is "before", with no reason about positions
    const earlier = await verifyOn(chainOf([block(N - 1n, [tx(7, [transfer(A)]), tx(2, [settle(A)])]), block(N, [tx(1, [transfer(A)])])], { pending: A }), [h(1)]);
    expect(earlier.verdict, line(earlier)).toMatchObject({ code: AWAITING, reason: null });
  });

  const sameBlockAfter = (over: Partial<R5Chain>): R5Chain => chainOf([block(N, [tx(1, [transfer(A)]), tx(2, [settle(A)])])], over);
  it.each([
    ['a bigint', 5n],
    ['a hex text', '0x5'],
    ['a decimal text', '5'],
    ['negative', -1],
    ['fractional', 1.5],
    ['above 2^53', 2 ** 53],
    ['NaN', Number.NaN],
    ['null', null],
    ['absent', undefined],
  ])('a log index that is %s is not a position: the order cannot be read, and the receipt is not settled', async (_name, value) => {
    // in the InvoiceSettled log (block receipts)
    const s = await verifyOn(sameBlockAfter({ mutateLog: (l, w) => (w.kind === 'settle' ? { ...l, logIndex: value } : l) }), [h(1)]);
    expect(s.verdict.code, line(s)).toBe(AWAITING);
    expect(s.verdict.reason).toMatch(new RegExp(`both in block ${N}, and the order inside the block could not be read: an InvoiceSettled event of block ${N} carries no log index`));
    // in the Transfer log (transaction receipt)
    const t = await verifyOn(sameBlockAfter({ mutateLog: (l, w) => (w.kind === 'transfer' && w.via === 'receipt' ? { ...l, logIndex: value } : l) }), [h(1)]);
    expect(t.verdict.code, line(t)).toBe(AWAITING);
    expect(t.verdict.reason).toMatch(/the order inside the block could not be read: the transfer of this receipt carries no log index/);
    expect(statusOf(t, 'settlement')).toBe('pending');
  });
  it('the node serves eth_getLogs only: the same order is read; it serves neither: the order cannot be read', async () => {
    const after = await verifyOn(sameBlockAfter({ history: 'getLogs' }), [h(1)]);
    expect(after.verdict, line(after)).toMatchObject({ code: PAID, flags: [] });
    const before = await verifyOn(chainOf([earlierPayer(), block(N, [tx(2, [settle(1n)]), tx(1, [transfer(A)])])], { pending: A, history: 'getLogs' }), [h(1)]);
    expect(before.verdict.code, line(before)).toBe(AWAITING);
    expect(before.verdict.reason).toMatch(/ran BEFORE/);
    const none = await verifyOn(sameBlockAfter({ history: 'none' }), [h(1)]);
    expect(none.verdict.code, line(none)).toBe(AWAITING);
    expect(none.verdict.reason).toMatch(new RegExp(`the InvoiceSettled events of block ${N} were not read`));
    expect(none.verdict.flags).toEqual(['HISTORY_INCOMPLETE']);
  });
  it('the log index of the destination transaction is the one of its receipt: a transaction index alone is no order for a token', async () => {
    // the settle log carries no transaction index and the receipt of the transfer none either: log indexes are enough
    const c = sameBlockAfter({ mutateLog: (l) => ({ ...l, transactionIndex: undefined }), mutateReceipt: (x) => ({ ...x, transactionIndex: undefined }) });
    expect((await verifyOn(c, [h(1)])).verdict.code).toBe(PAID);
    // readDestinationTx on this model: the LAST transfer above zero to the invoice address
    const two = chainOf([block(N, [tx(8, [transfer(1n, { to: PAYEE })]), tx(1, [transfer(1n), transfer(5n, { token: PAYEE }), transfer(2n), transfer(0n), transfer(7n, { to: PAYEE })])])]);
    expect(await readDestinationTx(r5Reader(two), { txHash: h(1), token: USDT, invoiceAddress: VAULT })).toMatchObject({ state: 'success', amount: 3n, logIndex: 3, transactionIndex: 1 });
  });

  it('500 seeded layouts of one block: the verdict equals a reading of the rule written here from the SPEC text', async () => {
    const rnd = seeded(0x5eed05);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
    const different: string[] = [];
    let settledSeen = 0;
    let beforeSeen = 0;
    let noSettleSeen = 0;
    for (let world = 0; world < 500; world++) {
      const txs: R5Tx[] = [];
      const count = 1 + Math.floor(rnd() * 4);
      for (let i = 0; i < count; i++) {
        const logs: R5Log[] = [];
        const n = 1 + Math.floor(rnd() * 3);
        for (let k = 0; k < n; k++) logs.push(pick<() => R5Log>([() => transfer(A), () => transfer(A), () => settle(1n), () => settle(1n), () => settle(1n, { emitter: OTHER_EMITTER }), () => transfer(0n), () => transfer(A, { to: PAYEE }), () => settle(1n, { otherInvoice: OTHER_ID })])());
        txs.push(tx(1 + i, logs));
      }
      // the receipt lists a non-empty choice of the transactions that pay the invoice address
      const paying = txs.filter((t) => t.logs.some((l) => l.kind === 'transfer' && l.value > 0n && l.to === undefined));
      if (paying.length === 0) continue;
      const listed = paying.filter(() => rnd() < 0.7);
      const dest = listed.length > 0 ? listed : [paying[0] as R5Tx];
      // the reading: log indexes counted over the block; the last real settle against the last arrival of the receipt
      let index = 0;
      let lastSettle = -1;
      let lastArrival = -1;
      for (const t of txs) {
        for (const l of t.logs) {
          if (l.kind === 'settle' && l.emitter === undefined && l.otherInvoice === undefined) lastSettle = index;
          if (l.kind === 'transfer' && l.value > 0n && l.to === undefined && dest.includes(t)) lastArrival = index;
          index++;
        }
      }
      const want = lastSettle === -1 ? { code: AWAITING, reason: 'none' } : lastSettle > lastArrival ? { code: PAID, reason: 'none' } : { code: AWAITING, reason: 'before' };
      if (lastSettle === -1) noSettleSeen++;
      else if (lastSettle > lastArrival) settledSeen++;
      else beforeSeen++;
      const r = await verifyOn(chainOf([earlierPayer(), block(N, txs)], { pending: 1n }), dest.map((t) => t.hash));
      const got = { code: r.verdict.code, reason: r.verdict.reason === null ? 'none' : /ran BEFORE the transfer of this receipt in the same block/.test(r.verdict.reason) ? 'before' : r.verdict.reason };
      if (got.code !== want.code || got.reason !== want.reason) different.push(`world ${world}: ${JSON.stringify(txs.map((t) => t.logs.map((l) => (l.kind === 'transfer' ? `T${l.value > 0n ? '' : '0'}${l.to ? 'x' : ''}` : `S${l.emitter || l.otherInvoice ? 'x' : ''}`))))} dest ${dest.map((t) => txs.indexOf(t))} want ${JSON.stringify(want)} got ${line(r)}`);
    }
    expect(different.slice(0, 5), `${different.length} differences`).toEqual([]);
    // the draw reaches the three outcomes
    expect(Math.min(settledSeen, beforeSeen, noSettleSeen)).toBeGreaterThan(20);
  }, 180_000);
});

describe('review 5, R4-F8 for native BNB: a plain transfer has no log, so the transaction indexes are compared (SIMULATED block model)', () => {
  // The SPEC says "log positions". A plain native transfer produces no log, so the library compares the place of the
  // transaction in the block instead. This describe pins that reading (the engineer reported it as a deviation).
  const NT: Terms = { ...TERMS, token: NATIVE_TOKEN };
  const NV = invoiceAddress(NT, PIN);
  const verifyNative = (c: R5Chain, dest: Hex[]): Promise<VerifyResult> => {
    const w = honestWorld();
    w.terms = NT;
    w.route.body = routeBody({ dest: dest.map((hash) => ({ hash })), request: { recipient: NV, destinationAsset: ASSET_ID_BNB } });
    return verifyReceipt({ terms: NT, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(w), bnb: r5Reader(c, NT), allowedTokens: TOKENS_WITH_NATIVE });
  };
  const pay = (n: number, value: bigint = A): R5Tx => tx(n, [], { value, to: NV });
  const earlier = (): R5Block => block(N - 50n, [pay(0x701), tx(0x702, [settle(A)])]);
  it('the honest native payment, settled in a later block, is paid', async () => {
    const r = await verifyNative(chainOf([block(N, [pay(1)]), block(N + 5n, [tx(2, [settle(A)])])]), [h(1)]);
    expect(line(r)).toBe(`${PAID} [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass] {}`);
  });
  it('one block: the transfer and then the settle is settled; the settle and then the transfer is not', async () => {
    const after = await verifyNative(chainOf([block(N, [tx(9, [transfer(1n, { to: PAYEE })]), pay(1), tx(2, [settle(A)])])]), [h(1)]);
    expect(after.verdict, line(after)).toMatchObject({ code: PAID, reason: null, flags: [] });
    expect(actualOf(after, 'settlement')).toContain('the same block, the settle after the transfer (transaction index 2 of the last settle, 1 of the transfer)');
    const before = await verifyNative(chainOf([earlier(), block(N, [tx(2, [settle(1n)]), pay(1)])], { pending: A }), [h(1)]);
    expect(before.verdict.code, line(before)).toBe(AWAITING);
    expect(before.verdict.reason).toBe(`the last settle of block ${N} ran BEFORE the transfer of this receipt in the same block (transaction index 0 of the last settle, 1 of the transfer)`);
  });
  it('one block, two transfers of the receipt with the settle between them: not settled', async () => {
    const c = chainOf([earlier(), block(N, [pay(1, A / 2n), tx(3, [settle(A / 2n)]), pay(2, A / 2n)])], { pending: A / 2n });
    const r = await verifyNative(c, [h(1), h(2)]);
    expect(r.verdict.code, line(r)).toBe(AWAITING);
    expect(r.verdict.reason).toMatch(/transaction index 1 of the last settle, 2 of the transfer/);
  });
  it('a transaction index that cannot be read, on either side, is an order that cannot be read', async () => {
    const blocks = [block(N, [pay(1), tx(2, [settle(A)])])];
    const noReceiptIndex = await verifyNative(chainOf(blocks, { mutateReceipt: (x) => ({ ...x, transactionIndex: '0x0' }) }), [h(1)]);
    expect(noReceiptIndex.verdict.code, line(noReceiptIndex)).toBe(AWAITING);
    expect(noReceiptIndex.verdict.reason).toMatch(/the order inside the block could not be read: the transfer of this receipt carries no transaction index/);
    const noLogIndex = await verifyNative(chainOf(blocks, { mutateLog: (l) => ({ ...l, transactionIndex: undefined }) }), [h(1)]);
    expect(noLogIndex.verdict.code, line(noLogIndex)).toBe(AWAITING);
    expect(noLogIndex.verdict.reason).toMatch(new RegExp(`an InvoiceSettled event of block ${N} carries no transaction index`));
    // the log index of the settle alone is no order for a transfer that has no log
    const onlyLogIndex = await verifyNative(chainOf(blocks, { mutateLog: (l) => ({ ...l, transactionIndex: null, logIndex: 7 }) }), [h(1)]);
    expect(onlyLogIndex.verdict.code).toBe(AWAITING);
  });
  it('a token receipt is never rescued by a transaction index: its log index must be readable', async () => {
    const c = chainOf([block(N, [tx(1, [transfer(A)]), tx(2, [settle(A)])])], { mutateLog: (l, w) => (w.kind === 'transfer' ? { ...l, logIndex: undefined } : l) });
    const r = await verifyOn(c, [h(1)]);
    expect(r.verdict.code, line(r)).toBe(AWAITING);
    expect(r.verdict.reason).toMatch(/the transfer of this receipt carries no log index/);
  });
});

describe('review 5, R4-F6: the block returned must be the block asked for (SIMULATED block model)', () => {
  const honest = (): R5Block[] => [block(N, [tx(1, [transfer(A)])]), block(N + 5n, [tx(2, [settle(A)])])];
  it('the honest answer, and the same number as a JavaScript number, are read', async () => {
    expect((await verifyOn(chainOf(honest()), [h(1)])).verdict.code).toBe(PAID);
    expect((await verifyOn(chainOf(honest(), { mutateBlock: (b) => ({ ...b, number: Number(b.number as bigint) }) }), [h(1)])).verdict.code).toBe(PAID);
  });
  it.each([
    ['a hex text', (n: bigint) => `0x${n.toString(16)}`],
    ['a decimal text', (n: bigint) => n.toString()],
    ['one lower', (n: bigint) => n - 1n],
    ['one higher, as a number', (n: bigint) => Number(n) + 1],
    ['minus one', () => -1],
    ['NaN', () => Number.NaN],
    ['a truth value', () => true],
    ['an object', (n: bigint) => ({ value: n })],
    ['a list holding the number', (n: bigint) => [n]],
    ['null (a pending block)', () => null],
    ['absent', () => undefined],
  ])('a block answer whose number is %s: the transfer read fails, bnb-transfer is unavailable and nothing is stated', async (_name, number) => {
    const c = chainOf(honest(), { mutateBlock: (b, asked) => ({ ...b, number: number(asked) }) });
    await expect(readDestinationTx(r5Reader(c), { txHash: h(1), token: USDT, invoiceAddress: VAULT })).rejects.toThrow(/the block returned is not the block asked for/);
    const r = await verifyOn(c, [h(1)]);
    expect(statusOf(r, 'bnb-transfer'), line(r)).toBe('unavailable');
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(actualOf(r, 'bnb-transfer')).toMatch(/a BNB Chain read failed \(.*the block returned is not the block asked for\)/);
  });
  it('two destination transactions in two blocks and a node that swaps the two block answers: nothing is stated', async () => {
    // the second half arrives after the expiry; with the swapped answers its block would carry the earlier time
    const late = N + 2000n; // 6000 s later: after the expiry (the transfer block is one hour before it)
    const blocks = [block(N, [tx(1, [transfer(A / 2n)])]), block(late, [tx(2, [transfer(A / 2n)])]), block(late + 5n, [tx(3, [settle(A)])])];
    const truth = await verifyOn(chainOf(blocks), [h(1), h(2)]);
    expect(truth.verdict.code, line(truth)).toBe('PAID_LATE');
    const swapped = chainOf(blocks, { mutateBlock: (b, asked) => (asked === late ? { number: N, timestamp: BigInt(blocks[0]!.time) } : asked === N ? { number: late, timestamp: BigInt(blocks[1]!.time) } : b) });
    const r = await verifyOn(swapped, [h(1), h(2)]);
    expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
    expect(statusOf(r, 'bnb-transfer')).toBe('unavailable');
    // the hash of the block is compared as well; a wrong time under the right number and hash is that node's word, and a
    // second node contradicts it (bnb-nodes.test.ts)
    const lying = chainOf(blocks, { mutateBlock: (b, asked) => (asked === late ? { ...b, timestamp: BigInt(blocks[0]!.time) } : b) });
    expect((await verifyOn(lying, [h(1), h(2)])).verdict.code).toBe(PAID);
  });
});

describe(`review 5, R4-F7: at the ${MAX_HISTORY_HOPS}-block bound the first settlement is claimed only when it was found (SIMULATED block model)`, () => {
  const expectTerms: HistoryArgs['expect'] = { payee: PAYEE, token: USDT, amountDue: A, expiry: TERMS.expiry, refHash: RH, vault: VAULT };
  /** 30 settles of one base unit in 30 blocks, 10 blocks apart; the first is in block 1000. */
  const thirty = (firstBlockTxs?: R5Tx[], baseTime = 1_700_000_000): R5Block[] =>
    Array.from({ length: 30 }, (_x, i) => block(1000n + BigInt(i) * 10n, i === 0 && firstBlockTxs ? firstBlockTxs : [tx(0x900 + i, [transfer(1n, { to: PAYEE }), settle(1n)])], baseTime + i));
  const historyOf = async (c: R5Chain, first?: bigint | null) => {
    const reader = r5Reader(c);
    const record = await readSettlementRecord(reader, { factory: FACTORY, terms: TERMS });
    const given = first === undefined ? record : first === null ? { totalPaid: record.totalPaid, lastSettledBlock: record.lastSettledBlock, settlements: record.settlements } : { ...record, firstSettledBlock: first };
    return { record, h: await readSettlementHistory(reader, { factory: FACTORY, invoiceId: ID, record: given, expect: expectTerms }) };
  };
  const CLAIM = /the block of the first settlement \((\d+)\) was read as well/;

  it('the consistent chain: the first settlement is in the block the record names, and the reason says it was read', async () => {
    const { record, h: hist } = await historyOf(chainOf(thirty()));
    expect(record).toMatchObject({ settlements: 30n, firstSettledBlock: 1000n, lastSettledBlock: 1290n });
    expect(hist).toMatchObject({ status: 'partial', blocksRead: 26 });
    expect(hist.reason).toBe('stopped after 25 blocks; older settlements were not read; the block of the first settlement (1000) was read as well');
    expect(hist.events[0]).toMatchObject({ blockNumber: 1000n, previousSettledBlock: 0n, logIndex: 1, transactionIndex: 0 });
    expect(hist.events).toHaveLength(26);
  });
  it('the first block holds the first AND the second settle: both are shown and the first settlement is claimed', async () => {
    const { h: hist } = await historyOf(chainOf(thirty([tx(0x900, [settle(1n)]), tx(0x9ff, [settle(1n)])])));
    expect(hist.reason).toMatch(CLAIM);
    expect(hist.events.slice(0, 2).map((e) => [e.blockNumber, e.previousSettledBlock])).toEqual([[1000n, 0n], [1000n, 1000n]]);
  });
  it.each([
    ['handed out as a log of another contract', (l: Record<string, unknown>) => ({ ...l, address: OTHER_EMITTER })],
    ['handed out as removed', (l: Record<string, unknown>) => ({ ...l, removed: true })],
    ['left out of the block answer', () => null],
  ])('the first settlement is %s: the reason claims nothing', async (_name, change) => {
    const c = chainOf(thirty(), { mutateLog: (l, w) => (w.kind === 'settle' && l.blockNumber === 1000n ? change(l) : l) });
    const { h: hist } = await historyOf(c);
    expect(hist.reason).not.toMatch(CLAIM);
    expect(hist.reason).toMatch(/the block named as first \(1000\) holds no first settlement: no InvoiceSettled event of this invoice there passes the checks$/);
    expect(hist.events.some((e) => e.previousSettledBlock === 0n)).toBe(false);
    expect(hist.status).toBe('partial');
  });
  it('whatever block the record names as first, the first settlement is claimed exactly when an event with previousSettledBlock 0 was read there', async () => {
    const c = chainOf(thirty());
    const seen: string[] = [];
    // every block from 990 to 1045 as "first" (the walk stops with block 1040 as the next one to read)
    for (let first = 990n; first <= 1045n; first++) {
      const { h: hist } = await historyOf(c, first);
      const claimed = CLAIM.exec(hist.reason ?? '');
      const found = hist.events.some((e) => e.blockNumber === first && e.previousSettledBlock === 0n);
      expect(claimed !== null, `first ${first}: ${hist.reason}`).toBe(found);
      if (claimed) seen.push(claimed[1] as string);
      // a block above the next one to read is not read at all
      if (first > 1040n) expect(hist.blocksRead, `first ${first}`).toBe(25);
    }
    expect(seen).toEqual(['1000']);
    // a record that names no first block claims nothing
    const { h: none } = await historyOf(c, null);
    expect(none.reason).toBe('stopped after 25 blocks; older settlements were not read');
    // a block named as first that holds a LATER settlement of this invoice
    const { h: later } = await historyOf(c, 1020n);
    expect(later.reason).toMatch(/the block named as first \(1020\) holds no first settlement: no event of this invoice there has previousSettledBlock 0$/);
    expect(later.events[0]).toMatchObject({ blockNumber: 1020n, previousSettledBlock: 1010n });
  }, 120_000);
  it('the verdict does not depend on it: a receipt paid before 30 settles stays paid, with HISTORY_INCOMPLETE and the first settlement shown', async () => {
    // the receipt's transfer of the whole amount in block 995; the first of the 30 settles sweeps it, 29 dust settles follow
    const blocks = [block(995n, [tx(1, [transfer(A)])], T_TRANSFER), ...thirty([tx(0x900, [settle(A)])], T_TRANSFER + 10)];
    const r = await verifyOn(chainOf(blocks), [h(1)]);
    expect(line(r)).toBe(`${PAID} [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass] {OVERPAID,HISTORY_INCOMPLETE}`);
    expect(actualOf(r, 'settlement')).toMatch(/history partial: 26 of 30 event\(s\) read \(stopped after 25 blocks; older settlements were not read; the block of the first settlement \(1000\) was read as well\)/);
    expect(r.settlement.history!.events[0]).toMatchObject({ blockNumber: 1000n, previousSettledBlock: 0n, amountSwept: A });
  });
});
