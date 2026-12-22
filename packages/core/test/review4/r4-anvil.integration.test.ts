// Review 4, opt-in: decision O-1 and the rule 9 addition against the REAL compiled factory on a LOCAL anvil chain
// (chain id 56, no fork, no real network). Skipped unless R4_ANVIL_RPC is set; the review used http://127.0.0.1:8571.
// No key anywhere: anvil signs for its own built-in dev account (eth_sendTransaction).
// The route record and the Zcash answers are SIMULATED (./sim.ts) and go through the library's RouteClient and its
// ZecBlock and Blockchair sources; the BNB Chain side is the real bytecode of contracts/out.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { concat, createPublicClient, createTestClient, createWalletClient, encodeFunctionData, http, parseAbi, type Address, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { invoiceFactoryAbi, readSettlementHistory, readSettlementRecord, toContractTerms, type BnbReader } from '../../src/bnb.js';
import { CREATE2_DEPLOYER } from '../../src/constants.js';
import { invoiceAddress, invoiceId } from '../../src/invoice.js';
import type { Terms } from '../../src/terms.js';
import { verifyReceipt, type VerifyResult } from '../../src/verify.js';
import { DEPOSIT, FACTORY, PIN, TERMS, TXID, USDT, VAULT_IMPL, actualOf, honestFacts, honestWorld, line, routeBody, setZcash, sourcesOf, statusOf } from './sim.js';

const RPC = process.env.R4_ANVIL_RPC;
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const artifact = (p: string): { bytecode: { object: Hex }; deployedBytecode: { object: Hex } } => JSON.parse(readFileSync(`${root}contracts/out/${p}`, 'utf8'));
const predicted = JSON.parse(readFileSync(`${root}contracts/deployments/predicted.json`, 'utf8')) as { salt: Hex };
const erc20 = parseAbi(['function mint(address to, uint256 amount)', 'function transfer(address to, uint256 amount) returns (bool)', 'function balanceOf(address who) view returns (uint256)']);

describe.skipIf(!RPC)('review 4: O-1 and rule 9 against the real factory on a local anvil chain (route and Zcash answers SIMULATED)', () => {
  // the body of a skipped describe still runs while tests are collected: give http() a URL it never uses
  const transport = http(RPC ?? 'http://127.0.0.1:1');
  const pub = createPublicClient({ transport });
  const test = createTestClient({ mode: 'anvil', transport });
  const A = TERMS.amount;
  let dev: Address;
  let n = 0;
  const send = (tx: { to: Address; data?: Hex }): Promise<Hex> => createWalletClient({ account: dev, transport }).sendTransaction({ ...tx, chain: null, gas: 6_000_000n });
  const receiptOf = async (hash: Hex) => {
    for (let i = 0; i < 200; i++) {
      try {
        return await pub.getTransactionReceipt({ hash });
      } catch {
        await new Promise((r) => setTimeout(r, 25));
      }
    }
    throw new Error(`no receipt for ${hash}`);
  };
  const run = async (tx: { to: Address; data?: Hex }) => {
    const r = await receiptOf(await send(tx));
    expect(r.status).toBe('success');
    return r;
  };
  const transferData = (to: Address, value: bigint): Hex => encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [to, value] });
  const settleData = (t: Terms): Hex => encodeFunctionData({ abi: invoiceFactoryAbi, functionName: 'settle', args: [toContractTerms(t)] });
  const chainTime = async (): Promise<number> => Number((await pub.getBlock()).timestamp);
  const freshTerms = async (): Promise<Terms> => ({ ...TERMS, salt: `0x${(BigInt(Date.now()) * 1000n + BigInt(n++)).toString(16).padStart(64, '0')}`, expiry: BigInt((await chainTime()) + 86_400) });
  /** verifyReceipt for a receipt whose destination transactions are `dest`: SIMULATED route and Zcash answers, the anvil chain. */
  const verify = async (t: Terms, dest: Hex[]): Promise<VerifyResult> => {
    const w = honestWorld();
    w.terms = t;
    setZcash(w, { ...honestFacts(), blockTime: (await chainTime()) - 600 });
    w.route.body = routeBody({ dest: dest.map((hash) => ({ hash })), request: { recipient: invoiceAddress(t, PIN), amount: t.amount.toString() } });
    return verifyReceipt({ terms: t, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(w), bnb: pub as unknown as BnbReader });
  };

  it('setup: the factory at the pinned address through the CREATE2 deployer, a mock token at the USDT address', async () => {
    expect(await pub.getChainId()).toBe(56);
    dev = ((await pub.request({ method: 'eth_accounts' } as never)) as Address[])[0]!;
    expect((await pub.getCode({ address: CREATE2_DEPLOYER })) ?? '0x').not.toBe('0x');
    if (((await pub.getCode({ address: FACTORY })) ?? '0x') === '0x') await run({ to: CREATE2_DEPLOYER, data: concat([predicted.salt, artifact('InvoiceFactory.sol/InvoiceFactory.json').bytecode.object]) });
    expect((await pub.getCode({ address: FACTORY })) ?? '0x').not.toBe('0x');
    expect(await pub.readContract({ address: FACTORY, abi: invoiceFactoryAbi, functionName: 'vaultImplementation' })).toBe(VAULT_IMPL);
    await test.setCode({ address: USDT, bytecode: artifact('Mocks.sol/MockToken.json').deployedBytecode.object });
    await run({ to: USDT, data: encodeFunctionData({ abi: erc20, functionName: 'mint', args: [dev, A * 100n] }) });
  }, 60_000);

  it('O-1: two payers pay the same invoice; the receipt of the second waits until a settle at or after its transfer', async () => {
    const t = await freshTerms();
    const vault = invoiceAddress(t, PIN);
    expect(await pub.readContract({ address: FACTORY, abi: invoiceFactoryAbi, functionName: 'vaultOf', args: [toContractTerms(t)] })).toBe(vault);
    expect(await pub.readContract({ address: FACTORY, abi: invoiceFactoryAbi, functionName: 'invoiceId', args: [toContractTerms(t)] })).toBe(invoiceId(t, FACTORY));

    const p1 = await run({ to: USDT, data: transferData(vault, A) });
    const a1 = await verify(t, [p1.transactionHash]);
    console.log('R4-ANVIL payer 1 delivered ', line(a1));
    expect(a1.verdict, line(a1)).toMatchObject({ code: 'AWAITING_SETTLEMENT', flags: [] });

    const s1 = await run({ to: FACTORY, data: settleData(t) });
    const b1 = await verify(t, [p1.transactionHash]);
    console.log('R4-ANVIL payer 1 settled   ', line(b1));
    expect(b1.verdict, line(b1)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: [] });
    expect(b1.checks.map((c) => c.status)).toEqual(['pass', 'pass', 'pass', 'pass', 'pass', 'pass']);
    expect(b1.settlement.history).toMatchObject({ status: 'complete', reason: null });

    // the second payer: the record already covers the amount, from the first payer
    const p2 = await run({ to: USDT, data: transferData(vault, A) });
    const a2 = await verify(t, [p2.transactionHash]);
    console.log('R4-ANVIL payer 2 delivered ', line(a2), '|', actualOf(a2, 'settlement'));
    expect(a2.verdict, line(a2)).toMatchObject({ code: 'AWAITING_SETTLEMENT', flags: [] });
    expect(statusOf(a2, 'settlement')).toBe('pending');
    expect(a2.settlement.record).toMatchObject({ totalPaid: A, settlements: 1n, lastSettledBlock: s1.blockNumber, pending: A });
    expect(p2.blockNumber).toBeGreaterThan(s1.blockNumber);
    expect(actualOf(a2, 'settlement')).toContain('BEFORE the last transfer of this receipt');
    // the receipt of the first payer is unchanged by the second payment
    const c1 = await verify(t, [p1.transactionHash]);
    expect(c1.verdict, line(c1)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: [] });

    const s2 = await run({ to: FACTORY, data: settleData(t) });
    const b2 = await verify(t, [p2.transactionHash]);
    console.log('R4-ANVIL payer 2 settled   ', line(b2));
    expect(b2.verdict, line(b2)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: ['OVERPAID'] });
    expect(b2.settlement.record).toMatchObject({ totalPaid: 2n * A, settlements: 2n, firstSettledBlock: s1.blockNumber, lastSettledBlock: s2.blockNumber, pending: 0n });
    expect(b2.settlement.history).toMatchObject({ status: 'complete', reason: null, blocksRead: 2 });
    expect(b2.settlement.history!.events.map((e) => [e.amountSwept, e.totalPaid, e.previousSettledBlock, e.status])).toEqual([[A, A, 0n, 'Paid'], [A, 2n * A, s1.blockNumber, 'Overpaid']]);
  }, 120_000);

  // Draft 4 (R4-F8): this test was "O-1 CHARACTERISATION (the SPEC compares blocks): a settle that ran before the
  // transfer INSIDE the same block counts as settled while the funds of this receipt are still at the invoice address",
  // and it expected PAID_ON_TIME_SHIELDED. SPEC draft 4, section 7, row settlement: inside one block the last
  // InvoiceSettled event must come after the transfer of the receipt (log positions). Rewritten by the fix round: the
  // same block now reads AWAITING_SETTLEMENT, and a paid verdict follows only after a settle that sweeps this payment.
  it('Draft 4 (R4-F8), was O-1 CHARACTERISATION (the SPEC compares blocks): a settle that ran before the transfer INSIDE the same block does not count as settled; the next settle does', async () => {
    const t = await freshTerms();
    const vault = invoiceAddress(t, PIN);
    await run({ to: USDT, data: transferData(vault, A) }); // an earlier payer
    await run({ to: FACTORY, data: settleData(t) });
    await test.setAutomine(false);
    let hashes: Hex[];
    try {
      // one block, in this order: one base unit to the invoice address, a settle, the transfer of this receipt
      hashes = [await send({ to: USDT, data: transferData(vault, 1n) }), await send({ to: FACTORY, data: settleData(t) }), await send({ to: USDT, data: transferData(vault, A) })];
      await test.mine({ blocks: 1 });
    } finally {
      await test.setAutomine(true);
    }
    const rs = await Promise.all(hashes.map((h) => receiptOf(h)));
    expect(rs.map((r) => r.status)).toEqual(['success', 'success', 'success']);
    expect(new Set(rs.map((r) => r.blockNumber)).size).toBe(1);
    expect(rs[1]!.transactionIndex).toBeLessThan(rs[2]!.transactionIndex);
    const record = await readSettlementRecord(pub as unknown as BnbReader, { factory: FACTORY, terms: t });
    expect(record).toMatchObject({ totalPaid: A + 1n, settlements: 2n, lastSettledBlock: rs[2]!.blockNumber, pending: A });
    expect(await pub.readContract({ address: USDT, abi: erc20, functionName: 'balanceOf', args: [vault] })).toBe(A);
    const r = await verify(t, [rs[2]!.transactionHash]);
    console.log('R4-ANVIL same block        ', line(r), '|', actualOf(r, 'settlement'));
    // Draft 4 (R4-F8): the settle of this block ran before the transfer (real log indexes of the local node)
    expect(rs[1]!.logs[rs[1]!.logs.length - 1]!.logIndex).toBeLessThan(rs[2]!.logs[0]!.logIndex);
    expect(r.verdict, line(r)).toMatchObject({ code: 'AWAITING_SETTLEMENT', flags: ['OVERPAID'] });
    expect(statusOf(r, 'settlement')).toBe('pending');
    expect(r.verdict.reason).toMatch(/ran BEFORE the transfer of this receipt in the same block/);
    expect(actualOf(r, 'settlement')).toContain(`${A} waiting at the invoice address`);
    // anyone settles again: the funds of this receipt move to the payee, and the receipt is paid
    await run({ to: FACTORY, data: settleData(t) });
    expect(await pub.readContract({ address: USDT, abi: erc20, functionName: 'balanceOf', args: [vault] })).toBe(0n);
    const later = await verify(t, [rs[2]!.transactionHash]);
    console.log('R4-ANVIL same block, settled', line(later));
    expect(later.verdict, line(later)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: ['OVERPAID'] });
  }, 120_000);

  it('rule 9: 28 settles in 28 blocks; the reader stops at 25 blocks, reads the block of the first settlement as well, and the verdict is unchanged', async () => {
    const t = await freshTerms();
    const vault = invoiceAddress(t, PIN);
    let first = 0n;
    for (let i = 0; i < 27; i++) {
      await run({ to: USDT, data: transferData(vault, 1n) });
      const s = await run({ to: FACTORY, data: settleData(t) });
      if (i === 0) first = s.blockNumber;
    }
    const p = await run({ to: USDT, data: transferData(vault, A) });
    const last = await run({ to: FACTORY, data: settleData(t) });
    const record = await readSettlementRecord(pub as unknown as BnbReader, { factory: FACTORY, terms: t });
    expect(record).toMatchObject({ totalPaid: A + 27n, settlements: 28n, firstSettledBlock: first, lastSettledBlock: last.blockNumber, pending: 0n });
    const h = await readSettlementHistory(pub as unknown as BnbReader, { factory: FACTORY, invoiceId: invoiceId(t, FACTORY), record });
    console.log('R4-ANVIL rule 9            ', h.status, '|', h.reason, '| events', h.events.length, '| blocks read', h.blocksRead);
    expect(h.status).toBe('partial');
    expect(h.blocksRead).toBe(26);
    expect(h.events).toHaveLength(26);
    expect(h.events[0]).toMatchObject({ previousSettledBlock: 0n, blockNumber: first, amountSwept: 1n, totalPaid: 1n, status: 'Partial' });
    expect(h.events[25]).toMatchObject({ blockNumber: last.blockNumber, amountSwept: A, totalPaid: A + 27n, status: 'Overpaid' });
    expect(h.reason).toMatch(/stopped after 25 blocks; older settlements were not read; the block of the first settlement \(\d+\) was read as well/);
    const r = await verify(t, [p.transactionHash]);
    console.log('R4-ANVIL rule 9 verdict    ', line(r));
    expect(r.verdict, line(r)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: ['OVERPAID', 'HISTORY_INCOMPLETE'] });
  }, 180_000);
});
