// Review 5, opt-in: the order rule of SPEC draft 4 (section 7, row settlement; R4-F8) against the REAL compiled factory
// of contracts/out on a LOCAL anvil chain (chain id 56, no fork, no real network). Skipped unless R5_ANVIL_RPC is set,
// for example R5_ANVIL_RPC=http://127.0.0.1:8575 with `anvil --port 8575 --chain-id 56 --silent`.
// No key anywhere: anvil signs for its own built-in dev account (eth_sendTransaction).
// The route record and the Zcash answers are SIMULATED (../review4/sim.ts); BNB Chain is the real bytecode, and the
// positions (log indexes) are the ones the local node reports.
//
// The four cases of the review:
//   1. a settle BEFORE the transfer in one block (two transactions);
//   2. a settle AFTER the transfer in one block (two transactions, and three with the settle between two transfers);
//   3. the settle and the transfer inside ONE transaction, in both orders. The transaction is made with a contract of
//      contracts/out (Mocks.sol, ReentrantPayee): it runs a planned list of calls when it receives 1 wei. Here it is
//      used as a plain batch caller: [mint to the invoice address, settle] or [settle, mint to the invoice address];
//   4. an order that cannot be read (the node serves no events; the events carry no log index; the receipt carries none).
import { readFileSync } from 'node:fs';
import { concat, createPublicClient, createTestClient, createWalletClient, encodeFunctionData, http, parseAbi, type Address, type Hex, type TransactionReceipt } from 'viem';
import { describe, expect, it } from 'vitest';
import { invoiceFactoryAbi, readDestinationTx, readSettlementRecord, toContractTerms, type BnbReader } from '../../src/bnb.js';
import { CREATE2_DEPLOYER } from '../../src/constants.js';
import { invoiceAddress } from '../../src/invoice.js';
import type { Terms } from '../../src/terms.js';
import { finalAtHead, verifyReceipt, type VerifyResult } from '../two-nodes.js';
import { REPO_ROOT } from '../helpers.js';
import { DEPOSIT, FACTORY, PIN, TERMS, TXID, USDT, VAULT_IMPL, actualOf, honestFacts, honestWorld, line, routeBody, setZcash, sourcesOf, statusOf } from '../review4/sim.js';

const RPC = process.env.R5_ANVIL_RPC;
const artifact = (p: string): { bytecode: { object: Hex }; deployedBytecode: { object: Hex } } => JSON.parse(readFileSync(`${REPO_ROOT}contracts/out/${p}`, 'utf8'));
const predicted = JSON.parse(readFileSync(`${REPO_ROOT}contracts/deployments/predicted.json`, 'utf8')) as { salt: Hex };
const erc20 = parseAbi(['function mint(address to, uint256 amount)', 'function transfer(address to, uint256 amount) returns (bool)', 'function balanceOf(address who) view returns (uint256)']);
const batcherAbi = parseAbi(['function plan(address target, bytes data)', 'function ran() view returns (bool)', 'function succeeded(uint256 i) view returns (bool)', 'function attempts() view returns (uint256)']);
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

describe.skipIf(!RPC)('review 5 (R4-F8): the order inside one block against the real factory on a local anvil chain (route and Zcash answers SIMULATED)', () => {
  // the body of a skipped describe still runs while tests are collected: give http() a URL it never uses
  const transport = http(RPC ?? 'http://127.0.0.1:1');
  const pub = createPublicClient({ transport });
  const test = createTestClient({ mode: 'anvil', transport });
  const A = TERMS.amount;
  let dev: Address;
  let n = 0;
  type Tx = { to?: Address; data?: Hex; value?: bigint };
  const send = (t: Tx): Promise<Hex> => createWalletClient({ account: dev, transport }).sendTransaction({ ...t, chain: null, gas: 6_000_000n } as never);
  const receiptOf = async (hash: Hex): Promise<TransactionReceipt> => {
    for (let i = 0; i < 400; i++) {
      try {
        return await pub.getTransactionReceipt({ hash });
      } catch {
        await new Promise((r) => setTimeout(r, 25));
      }
    }
    throw new Error(`no receipt for ${hash}`);
  };
  const run = async (t: Tx): Promise<TransactionReceipt> => {
    const r = await receiptOf(await send(t));
    expect(r.status).toBe('success');
    return r;
  };
  const mintData = (to: Address, value: bigint): Hex => encodeFunctionData({ abi: erc20, functionName: 'mint', args: [to, value] });
  const transferData = (to: Address, value: bigint): Hex => encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [to, value] });
  const settleData = (t: Terms): Hex => encodeFunctionData({ abi: invoiceFactoryAbi, functionName: 'settle', args: [toContractTerms(t)] });
  const balanceOf = (who: Address): Promise<bigint> => pub.readContract({ address: USDT, abi: erc20, functionName: 'balanceOf', args: [who] });
  const chainTime = async (): Promise<number> => Number((await pub.getBlock()).timestamp);
  const freshTerms = async (): Promise<Terms> => ({ ...TERMS, salt: `0x${(BigInt(Date.now()) * 100_000n + 55_000n + BigInt(n++)).toString(16).padStart(64, '0')}`, expiry: BigInt((await chainTime()) + 86_400) });
  const reader = (): BnbReader => finalAtHead(pub);
  const verify = async (t: Terms, dest: Hex[], bnb: BnbReader = reader()): Promise<VerifyResult> => {
    const w = honestWorld();
    w.terms = t;
    setZcash(w, { ...honestFacts(), blockTime: (await chainTime()) - 600 });
    w.route.body = routeBody({ dest: dest.map((hash) => ({ hash })), request: { recipient: invoiceAddress(t, PIN), amount: t.amount.toString() } });
    return verifyReceipt({ terms: t, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(w), bnb });
  };
  /** Sends the transactions into ONE block, in the order given (one sender: the nonces keep the order). */
  const oneBlock = async (txs: Tx[]): Promise<TransactionReceipt[]> => {
    await test.setAutomine(false);
    const hashes: Hex[] = [];
    try {
      for (const t of txs) hashes.push(await send(t));
      await test.mine({ blocks: 1 });
    } finally {
      await test.setAutomine(true);
    }
    const rs = await Promise.all(hashes.map((x) => receiptOf(x)));
    expect(rs.map((r) => r.status)).toEqual(txs.map(() => 'success'));
    expect(new Set(rs.map((r) => r.blockNumber)).size).toBe(1);
    expect(rs.map((r) => r.transactionIndex)).toEqual(txs.map((_t, i) => i));
    return rs;
  };
  /** The log index of the InvoiceSettled event in a receipt, and of the Transfer of the token INTO `vault`. */
  const settledAt = (r: TransactionReceipt): number => r.logs.find((l) => same(l.address, FACTORY))!.logIndex;
  const arrivalAt = (r: TransactionReceipt, vault: Address): number => r.logs.filter((l) => same(l.address, USDT) && same(`0x${l.topics[2]!.slice(26)}`, vault)).at(-1)!.logIndex;
  /** An earlier payer fills the record of `t`, and one base unit is left at the invoice address for a later dust settle. */
  const coveredWithDust = async (t: Terms): Promise<Address> => {
    const vault = invoiceAddress(t, PIN);
    await run({ to: USDT, data: transferData(vault, A) });
    await run({ to: FACTORY, data: settleData(t) });
    await run({ to: USDT, data: transferData(vault, 1n) });
    expect(await readSettlementRecord(reader(), { factory: FACTORY, terms: t })).toMatchObject({ totalPaid: A, settlements: 1n, pending: 1n });
    return vault;
  };
  /** A batch caller (contracts/out, ReentrantPayee) that runs `calls` in order inside ONE transaction when it receives 1 wei. */
  const batch = async (calls: Array<{ to: Address; data: Hex }>): Promise<TransactionReceipt> => {
    const deployed = await run({ data: artifact('Mocks.sol/ReentrantPayee.json').bytecode.object });
    const at = deployed.contractAddress as Address;
    for (const c of calls) await run({ to: at, data: encodeFunctionData({ abi: batcherAbi, functionName: 'plan', args: [c.to, c.data] }) });
    const r = await run({ to: at, value: 1n });
    expect(await pub.readContract({ address: at, abi: batcherAbi, functionName: 'attempts' })).toBe(BigInt(calls.length));
    for (let i = 0; i < calls.length; i++) expect(await pub.readContract({ address: at, abi: batcherAbi, functionName: 'succeeded', args: [BigInt(i)] }), `call ${i}`).toBe(true);
    return r;
  };

  it('setup: the factory at the pinned address through the CREATE2 deployer, a mock token at the USDT address', async () => {
    expect(await pub.getChainId()).toBe(56);
    dev = ((await pub.request({ method: 'eth_accounts' } as never)) as Address[])[0]!;
    expect((await pub.getCode({ address: CREATE2_DEPLOYER })) ?? '0x').not.toBe('0x');
    if (((await pub.getCode({ address: FACTORY })) ?? '0x') === '0x') await run({ to: CREATE2_DEPLOYER, data: concat([predicted.salt, artifact('InvoiceFactory.sol/InvoiceFactory.json').bytecode.object]) });
    expect(await pub.readContract({ address: FACTORY, abi: invoiceFactoryAbi, functionName: 'vaultImplementation' })).toBe(VAULT_IMPL);
    await test.setCode({ address: USDT, bytecode: artifact('Mocks.sol/MockToken.json').deployedBytecode.object });
    await run({ to: USDT, data: mintData(dev, A * 1000n) });
  }, 60_000);

  it('case 1, a settle BEFORE the transfer in one block: not settled, with the reason; the next settle makes it paid', async () => {
    const t = await freshTerms();
    const vault = await coveredWithDust(t);
    const [dust, pay] = await oneBlock([{ to: FACTORY, data: settleData(t) }, { to: USDT, data: transferData(vault, A) }]);
    expect(settledAt(dust!)).toBeLessThan(arrivalAt(pay!, vault));
    // the record alone reads as "settled in the block of the transfer"
    expect(await readSettlementRecord(reader(), { factory: FACTORY, terms: t })).toMatchObject({ totalPaid: A + 1n, settlements: 2n, lastSettledBlock: pay!.blockNumber, pending: A });
    expect(await balanceOf(vault)).toBe(A);
    const r = await verify(t, [pay!.transactionHash]);
    console.log('R5-ANVIL case 1, settle before        ', line(r));
    expect(r.verdict, line(r)).toMatchObject({ code: 'AWAITING_SETTLEMENT', flags: ['OVERPAID'] });
    expect(r.verdict.reason).toBe(`the last settle of block ${pay!.blockNumber} ran BEFORE the transfer of this receipt in the same block (log index ${settledAt(dust!)} of the last settle, ${arrivalAt(pay!, vault)} of the transfer)`);
    expect(statusOf(r, 'settlement')).toBe('pending');
    expect(r.settlement.history).toMatchObject({ status: 'complete' });
    await run({ to: FACTORY, data: settleData(t) });
    expect(await balanceOf(vault)).toBe(0n);
    const later = await verify(t, [pay!.transactionHash]);
    expect(later.verdict, line(later)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', reason: null, flags: ['OVERPAID'] });
  }, 120_000);

  it('case 2, a settle AFTER the transfer in one block: settled, read from the real log indexes of both RPC methods', async () => {
    const t = await freshTerms();
    const vault = invoiceAddress(t, PIN);
    // another transaction with a log sits in front, so that the positions are not 0 and 1
    const [, pay, settled] = await oneBlock([{ to: USDT, data: transferData(dev, 1n) }, { to: USDT, data: transferData(vault, A) }, { to: FACTORY, data: settleData(t) }]);
    expect(arrivalAt(pay!, vault)).toBe(1);
    expect(settledAt(settled!)).toBe(2);
    // the block receipts report the same positions as the transaction receipts (log indexes are counted over the block)
    const blockReceipts = (await reader().getBlockReceipts!({ blockNumber: pay!.blockNumber })) as TransactionReceipt[];
    expect(blockReceipts.flatMap((x) => x.logs.map((l) => l.logIndex))).toEqual([0, 1, 2, 3]);
    expect(blockReceipts.flatMap((x) => x.logs).find((l) => same(l.address, FACTORY))!.logIndex).toBe(settledAt(settled!));
    expect(await readDestinationTx(reader(), { txHash: pay!.transactionHash, token: USDT, invoiceAddress: vault })).toMatchObject({ state: 'success', amount: A, logIndex: 1, transactionIndex: 1 });
    const r = await verify(t, [pay!.transactionHash]);
    console.log('R5-ANVIL case 2, settle after         ', line(r), '|', actualOf(r, 'settlement'));
    expect(r.verdict, line(r)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', reason: null, flags: [] });
    expect(r.checks.map((c) => c.status)).toEqual(['pass', 'pass', 'pass', 'pass', 'pass', 'pass']);
    expect(actualOf(r, 'settlement')).toContain('the same block, the settle after the transfer (log index 2 of the last settle, 1 of the transfer)');
  }, 120_000);

  it('case 2b, two transfers of the receipt in one block with the settle BETWEEN them: not settled until the second half is swept', async () => {
    const t = await freshTerms();
    const vault = await coveredWithDust(t);
    const [first, mid, second] = await oneBlock([{ to: USDT, data: transferData(vault, A / 2n) }, { to: FACTORY, data: settleData(t) }, { to: USDT, data: transferData(vault, A / 2n) }]);
    expect(arrivalAt(first!, vault)).toBeLessThan(settledAt(mid!));
    expect(settledAt(mid!)).toBeLessThan(arrivalAt(second!, vault));
    expect(await balanceOf(vault)).toBe(A / 2n);
    const r = await verify(t, [first!.transactionHash, second!.transactionHash]);
    console.log('R5-ANVIL case 2b, settle between      ', line(r));
    expect(r.verdict.code, line(r)).toBe('AWAITING_SETTLEMENT');
    expect(r.verdict.reason).toMatch(/ran BEFORE the transfer of this receipt in the same block/);
    // a receipt that lists only the first half reads as a part payment (half the amount arrived for it)
    const half = await verify(t, [first!.transactionHash]);
    expect(half.verdict.code, line(half)).toBe('PARTIALLY_PAID');
    await run({ to: FACTORY, data: settleData(t) });
    const later = await verify(t, [first!.transactionHash, second!.transactionHash]);
    expect(later.verdict.code, line(later)).toBe('PAID_ON_TIME_SHIELDED');
  }, 120_000);

  it('case 3, ONE transaction holds the transfer and then the settle: settled', async () => {
    const t = await freshTerms();
    const vault = invoiceAddress(t, PIN);
    const both = await batch([{ to: USDT, data: mintData(vault, A) }, { to: FACTORY, data: settleData(t) }]);
    expect(arrivalAt(both, vault)).toBeLessThan(settledAt(both));
    expect(await balanceOf(vault)).toBe(0n);
    expect(await readSettlementRecord(reader(), { factory: FACTORY, terms: t })).toMatchObject({ totalPaid: A, settlements: 1n, lastSettledBlock: both.blockNumber, pending: 0n });
    const r = await verify(t, [both.transactionHash]);
    console.log('R5-ANVIL case 3, one tx: transfer, settle', line(r), '|', actualOf(r, 'settlement'));
    expect(r.verdict, line(r)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', reason: null, flags: [] });
    expect(actualOf(r, 'settlement')).toContain(`the same block, the settle after the transfer (log index ${settledAt(both)} of the last settle, ${arrivalAt(both, vault)} of the transfer)`);
  }, 120_000);

  it('case 3, ONE transaction holds the settle and then the transfer: not settled, although the record covers the amount', async () => {
    const t = await freshTerms();
    const vault = await coveredWithDust(t);
    const both = await batch([{ to: FACTORY, data: settleData(t) }, { to: USDT, data: mintData(vault, A) }]);
    expect(settledAt(both)).toBeLessThan(arrivalAt(both, vault));
    expect(await balanceOf(vault)).toBe(A);
    expect(await readSettlementRecord(reader(), { factory: FACTORY, terms: t })).toMatchObject({ totalPaid: A + 1n, settlements: 2n, lastSettledBlock: both.blockNumber, pending: A });
    const r = await verify(t, [both.transactionHash]);
    console.log('R5-ANVIL case 3, one tx: settle, transfer', line(r));
    expect(r.verdict, line(r)).toMatchObject({ code: 'AWAITING_SETTLEMENT', flags: ['OVERPAID'] });
    expect(r.verdict.reason).toBe(`the last settle of block ${both.blockNumber} ran BEFORE the transfer of this receipt in the same block (log index ${settledAt(both)} of the last settle, ${arrivalAt(both, vault)} of the transfer)`);
    await run({ to: FACTORY, data: settleData(t) });
    const later = await verify(t, [both.transactionHash]);
    expect(later.verdict, line(later)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: ['OVERPAID'] });
  }, 120_000);

  it('case 4, an order that cannot be read: never settled, and the reason says what could not be read; eth_getLogs alone is enough to read it', async () => {
    const t = await freshTerms();
    const vault = invoiceAddress(t, PIN);
    const [pay] = await oneBlock([{ to: USDT, data: transferData(vault, A) }, { to: FACTORY, data: settleData(t) }]);
    const dest = [pay!.transactionHash];
    expect((await verify(t, dest)).verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    const down = async (): Promise<never> => { throw new Error('SIMULATED: the method is not available'); };
    const strip = <T extends { logs: object[] }>(r: T): T => ({ ...r, logs: r.logs.map((l) => ({ ...l, logIndex: undefined })) });
    const readers: Array<[string, BnbReader, RegExp]> = [
      ['the node serves neither block receipts nor logs', { ...finalAtHead(pub), getBlockReceipts: down, getLogs: down } as unknown as BnbReader, /the InvoiceSettled events of block \d+ were not read/],
      ['the node has neither method', { ...finalAtHead(pub), getBlockReceipts: undefined, getLogs: undefined } as unknown as BnbReader, /the InvoiceSettled events of block \d+ were not read/],
      ['the events carry no log index', { ...finalAtHead(pub), getBlockReceipts: async (a: never) => ((await pub.getBlockReceipts(a)) as unknown as Array<{ logs: object[] }>).map(strip), getLogs: undefined } as unknown as BnbReader, /an InvoiceSettled event of block \d+ carries no log index/],
      ['the receipt of the transfer carries no log index', { ...finalAtHead(pub), getTransactionReceipt: async (a: never) => strip((await pub.getTransactionReceipt(a)) as unknown as { logs: object[] }) } as unknown as BnbReader, /the transfer of this receipt carries no log index/],
    ];
    for (const [name, bnb, why] of readers) {
      const r = await verify(t, dest, bnb);
      console.log('R5-ANVIL case 4,', name, '->', line(r));
      expect(r.verdict.code, `${name}: ${line(r)}`).toBe('AWAITING_SETTLEMENT');
      expect(statusOf(r, 'settlement'), name).toBe('pending');
      expect(r.verdict.reason, name).toMatch(/the order inside the block could not be read: /);
      expect(r.verdict.reason, name).toMatch(why);
    }
    // eth_getLogs for that one block, without eth_getBlockReceipts: the order is read
    const logsOnly = await verify(t, dest, { ...finalAtHead(pub), getBlockReceipts: undefined } as unknown as BnbReader);
    expect(logsOnly.verdict, line(logsOnly)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', reason: null, flags: [] });
    expect(logsOnly.settlement.history).toMatchObject({ status: 'complete' });
  }, 120_000);
});
