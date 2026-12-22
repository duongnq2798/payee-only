// Round 3, opt-in: the order rule of SPEC draft 4 (R4-F8) against the REAL compiled factory on a LOCAL anvil chain
// (chain id 56, no fork, no real network), with the log indexes a real node returns. Skipped unless ROUND3_ANVIL_RPC is
// set, for example ROUND3_ANVIL_RPC=http://127.0.0.1:8563 with `anvil --port 8563 --chain-id 56 --silent`.
// No key anywhere: anvil signs for its own built-in dev account (eth_sendTransaction).
// The route record and the Zcash answers are SIMULATED (./review4/sim.ts); the BNB Chain side is the real bytecode of
// contracts/out. The mirror case (the settle BEFORE the transfer in one block) is in
// ./review4/r4-anvil.integration.test.ts.
import { readFileSync } from 'node:fs';
import { concat, createPublicClient, createTestClient, createWalletClient, encodeFunctionData, http, parseAbi, type Address, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { invoiceFactoryAbi, readDestinationTx, readSettlementRecord, toContractTerms, type BnbReader } from '../src/bnb.js';
import { CREATE2_DEPLOYER } from '../src/constants.js';
import { invoiceAddress } from '../src/invoice.js';
import type { Terms } from '../src/terms.js';
import { verifyReceipt, type VerifyResult } from '../src/verify.js';
import { REPO_ROOT } from './helpers.js';
import { DEPOSIT, FACTORY, PIN, TERMS, TXID, USDT, VAULT_IMPL, actualOf, honestFacts, honestWorld, line, routeBody, setZcash, sourcesOf, statusOf } from './review4/sim.js';

const RPC = process.env.ROUND3_ANVIL_RPC;
const artifact = (p: string): { bytecode: { object: Hex }; deployedBytecode: { object: Hex } } => JSON.parse(readFileSync(`${REPO_ROOT}contracts/out/${p}`, 'utf8'));
const predicted = JSON.parse(readFileSync(`${REPO_ROOT}contracts/deployments/predicted.json`, 'utf8')) as { salt: Hex };
const erc20 = parseAbi(['function mint(address to, uint256 amount)', 'function transfer(address to, uint256 amount) returns (bool)', 'function balanceOf(address who) view returns (uint256)']);

describe.skipIf(!RPC)('round 3 (R4-F8): the order inside one block against the real factory on a local anvil chain (route and Zcash answers SIMULATED)', () => {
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
  const freshTerms = async (): Promise<Terms> => ({ ...TERMS, salt: `0x${(BigInt(Date.now()) * 1000n + 500n + BigInt(n++)).toString(16).padStart(64, '0')}`, expiry: BigInt((await chainTime()) + 86_400) });
  const verify = async (t: Terms, dest: Hex[], bnb: BnbReader = pub as unknown as BnbReader): Promise<VerifyResult> => {
    const w = honestWorld();
    w.terms = t;
    setZcash(w, { ...honestFacts(), blockTime: (await chainTime()) - 600 });
    w.route.body = routeBody({ dest: dest.map((hash) => ({ hash })), request: { recipient: invoiceAddress(t, PIN), amount: t.amount.toString() } });
    return verifyReceipt({ terms: t, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(w), bnb });
  };
  /** Sends the transactions into ONE block, in the order given. */
  const oneBlock = async (txs: Array<{ to: Address; data?: Hex }>) => {
    await test.setAutomine(false);
    const hashes: Hex[] = [];
    try {
      for (const tx of txs) hashes.push(await send(tx));
      await test.mine({ blocks: 1 });
    } finally {
      await test.setAutomine(true);
    }
    const rs = await Promise.all(hashes.map((h) => receiptOf(h)));
    expect(rs.map((r) => r.status)).toEqual(txs.map(() => 'success'));
    expect(new Set(rs.map((r) => r.blockNumber)).size).toBe(1);
    return rs;
  };

  it('setup: the factory at the pinned address through the CREATE2 deployer, a mock token at the USDT address', async () => {
    expect(await pub.getChainId()).toBe(56);
    dev = ((await pub.request({ method: 'eth_accounts' } as never)) as Address[])[0]!;
    expect((await pub.getCode({ address: CREATE2_DEPLOYER })) ?? '0x').not.toBe('0x');
    if (((await pub.getCode({ address: FACTORY })) ?? '0x') === '0x') await run({ to: CREATE2_DEPLOYER, data: concat([predicted.salt, artifact('InvoiceFactory.sol/InvoiceFactory.json').bytecode.object]) });
    expect(await pub.readContract({ address: FACTORY, abi: invoiceFactoryAbi, functionName: 'vaultImplementation' })).toBe(VAULT_IMPL);
    await test.setCode({ address: USDT, bytecode: artifact('Mocks.sol/MockToken.json').deployedBytecode.object });
    await run({ to: USDT, data: encodeFunctionData({ abi: erc20, functionName: 'mint', args: [dev, A * 100n] }) });
  }, 60_000);

  it('the transfer and then the settle in ONE block: settled, read from the real log indexes', async () => {
    const t = await freshTerms();
    const vault = invoiceAddress(t, PIN);
    const [pay, settle] = await oneBlock([{ to: USDT, data: transferData(vault, A) }, { to: FACTORY, data: settleData(t) }]);
    const record = await readSettlementRecord(pub as unknown as BnbReader, { factory: FACTORY, terms: t });
    expect(record).toMatchObject({ totalPaid: A, settlements: 1n, lastSettledBlock: pay!.blockNumber, pending: 0n });
    // what the reader takes from the real receipt
    const read = await readDestinationTx(pub as unknown as BnbReader, { txHash: pay!.transactionHash, token: USDT, invoiceAddress: vault });
    expect(read).toMatchObject({ state: 'success', amount: A, blockNumber: pay!.blockNumber, logIndex: pay!.logs[0]!.logIndex, transactionIndex: pay!.transactionIndex });
    // the settle transaction emits the InvoiceSettled log (from the factory) and the token Transfer of the sweep
    const settledLogIndex = settle!.logs.find((l) => l.address.toLowerCase() === FACTORY.toLowerCase())!.logIndex;
    expect(settledLogIndex).toBeGreaterThan(pay!.logs[0]!.logIndex);

    const r = await verify(t, [pay!.transactionHash]);
    console.log('ROUND3-ANVIL same block, settle after  ', line(r), '|', actualOf(r, 'settlement'));
    expect(r.verdict, line(r)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', reason: null, flags: [] });
    expect(r.checks.map((c) => c.status)).toEqual(['pass', 'pass', 'pass', 'pass', 'pass', 'pass']);
    expect(actualOf(r, 'settlement')).toContain(`the same block, the settle after the transfer (log index ${settledLogIndex} of the last settle, ${pay!.logs[0]!.logIndex} of the transfer)`);
    expect(r.settlement.history).toMatchObject({ status: 'complete', reason: null, blocksRead: 1 });

    // the same chain through a reader that serves neither block receipts nor logs: the order cannot be read
    const blind = { ...pub, getBlockReceipts: async () => { throw new Error('SIMULATED: the method is not available'); }, getLogs: async () => { throw new Error('SIMULATED: the method is not available'); } } as unknown as BnbReader;
    const u = await verify(t, [pay!.transactionHash], blind);
    console.log('ROUND3-ANVIL same block, order unreadable', line(u), '|', u.verdict.reason);
    expect(u.verdict.code, line(u)).toBe('AWAITING_SETTLEMENT');
    expect(statusOf(u, 'settlement')).toBe('pending');
    expect(u.verdict.reason).toMatch(/the order inside the block could not be read: the InvoiceSettled events of block \d+ were not read/);
  }, 120_000);

  it('a settle in a later block: settled as before', async () => {
    const t = await freshTerms();
    const vault = invoiceAddress(t, PIN);
    const pay = await run({ to: USDT, data: transferData(vault, A) });
    const before = await verify(t, [pay.transactionHash]);
    expect(before.verdict, line(before)).toMatchObject({ code: 'AWAITING_SETTLEMENT', reason: null, flags: [] });
    const settle = await run({ to: FACTORY, data: settleData(t) });
    expect(settle.blockNumber).toBeGreaterThan(pay.blockNumber);
    const r = await verify(t, [pay.transactionHash]);
    console.log('ROUND3-ANVIL later block               ', line(r));
    expect(r.verdict, line(r)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', reason: null, flags: [] });
    expect(actualOf(r, 'settlement')).toContain(`last settle in block ${settle.blockNumber}, at or after the last transfer of this receipt (block ${pay.blockNumber});`);
  }, 120_000);
});
