// Review 3, opt-in: the settlement path against the REAL compiled contracts on a LOCAL anvil chain (chain id 56, no fork,
// no real network). Skipped unless ANVIL_RPC is set, for example ANVIL_RPC=http://127.0.0.1:8599.
// Nothing here holds a key: transactions are signed by anvil for its own built-in dev accounts (eth_sendTransaction).
// The route record and the Zcash sources are SIMULATED; the BNB Chain side is the real factory bytecode.
import { readFileSync } from 'node:fs';
import { concat, createPublicClient, createTestClient, createWalletClient, encodeFunctionData, http, parseAbi, type Address, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { invoiceFactoryAbi, readSettlementHistory, readSettlementRecord, toContractTerms, type BnbReader } from '../../src/bnb.js';
import { ASSET_ID_BNB, CREATE2_DEPLOYER, NATIVE_TOKEN, TOKENS_WITH_NATIVE, USDT_BNB } from '../../src/constants.js';
import { invoiceAddress, invoiceId } from '../../src/invoice.js';
import { refHash, type Terms } from '../../src/terms.js';
import { verifyReceipt, type VerifyResult } from '../../src/verify.js';
import { DEPOSIT, FACTORY, PAYEE, REPO_ROOT, TXID, VAULT_IMPL, sampleTerms } from '../helpers.js';
import { line, routeRec, zinfo, zsrc } from '../review/harness.js';

const RPC = process.env.ANVIL_RPC;
const artifact = (p: string): { bytecode: { object: Hex }; deployedBytecode: { object: Hex } } => JSON.parse(readFileSync(`${REPO_ROOT}contracts/out/${p}`, 'utf8'));
const predicted = JSON.parse(readFileSync(`${REPO_ROOT}contracts/deployments/predicted.json`, 'utf8')) as { salt: Hex };
const erc20 = parseAbi(['function mint(address to, uint256 amount)', 'function transfer(address to, uint256 amount) returns (bool)', 'function balanceOf(address who) view returns (uint256)']);

describe.skipIf(!RPC)('review 3: verifyReceipt against the real factory on a local anvil chain', () => {
  // the body of a skipped describe still runs while tests are collected: give http() a URL it never uses
  const transport = http(RPC ?? 'http://127.0.0.1:1');
  const pub = createPublicClient({ transport });
  const test = createTestClient({ mode: 'anvil', transport });
  let dev: Address;
  const send = async (tx: { to: Address; data?: Hex; value?: bigint }): Promise<Hex> => {
    const wallet = createWalletClient({ account: dev, transport });
    const hash = await wallet.sendTransaction({ ...tx, chain: null, gas: 6_000_000n });
    return hash;
  };
  const mined = async (hash: Hex) => pub.waitForTransactionReceipt({ hash });
  const settle = (t: Terms): Promise<Hex> => send({ to: FACTORY, data: encodeFunctionData({ abi: invoiceFactoryAbi, functionName: 'settle', args: [toContractTerms(t)] }) });
  const nowOnChain = async (): Promise<number> => Number((await pub.getBlock()).timestamp);
  const verify = async (t: Terms, dest: Hex[], allowedTokens?: readonly Address[]): Promise<VerifyResult> => {
    const vault = invoiceAddress(t, { factory: FACTORY, vaultImplementation: VAULT_IMPL });
    const time = await nowOnChain();
    const z = zinfo({ blockTime: time - 600 });
    const route = routeRec({ recipient: vault, amount: t.amount.toString(), dest, ...(t.token === NATIVE_TOKEN ? { asset: ASSET_ID_BNB } : {}) });
    return verifyReceipt(
      { terms: t, depositAddress: DEPOSIT, zcashTxid: TXID },
      { route: { status: async () => route }, zcash: [zsrc('source-a', z), zsrc('source-b', z)], bnb: pub as unknown as BnbReader, factory: FACTORY, vaultImplementation: VAULT_IMPL, allowedTokens },
    );
  };

  it('deploys the factory through the CREATE2 deployer at the pinned address', async () => {
    expect(await pub.getChainId()).toBe(56);
    dev = ((await pub.request({ method: 'eth_accounts' } as never)) as Address[])[0]!;
    expect((await pub.getCode({ address: CREATE2_DEPLOYER })) ?? '0x').not.toBe('0x');
    if (((await pub.getCode({ address: FACTORY })) ?? '0x') === '0x') {
      await mined(await send({ to: CREATE2_DEPLOYER, data: concat([predicted.salt, artifact('InvoiceFactory.sol/InvoiceFactory.json').bytecode.object]) }));
    }
    expect((await pub.getCode({ address: FACTORY })) ?? '0x').not.toBe('0x');
    expect(await pub.readContract({ address: FACTORY, abi: invoiceFactoryAbi, functionName: 'vaultImplementation' })).toBe(VAULT_IMPL);
    // a mock ERC-20 at the USDT address of this local chain
    await test.setCode({ address: USDT_BNB, bytecode: artifact('Mocks.sol/MockToken.json').deployedBytecode.object });
  }, 60_000);

  it('USDT terms: the contract agrees with the library on id and address; partial, awaiting, paid; history complete', async () => {
    const t = sampleTerms({ salt: `0x${Date.now().toString(16).padStart(64, '0')}` as Hex, expiry: BigInt((await nowOnChain()) + 86_400) });
    const vault = invoiceAddress(t, { factory: FACTORY, vaultImplementation: VAULT_IMPL });
    const id = invoiceId(t, FACTORY);
    expect(await pub.readContract({ address: FACTORY, abi: invoiceFactoryAbi, functionName: 'invoiceId', args: [toContractTerms(t)] })).toBe(id);
    expect(await pub.readContract({ address: FACTORY, abi: invoiceFactoryAbi, functionName: 'vaultOf', args: [toContractTerms(t)] })).toBe(vault);
    await mined(await send({ to: USDT_BNB, data: encodeFunctionData({ abi: erc20, functionName: 'mint', args: [dev, t.amount * 3n] }) }));

    // nothing delivered: the route claims a destination transaction that pays someone else
    const stray = await send({ to: USDT_BNB, data: encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [PAYEE, 1n] }) });
    await mined(stray);
    const r0 = await verify(t, [stray]);
    console.log('R3-ANVIL stray     ', line(r0), '|', r0.verdict.reason);
    expect(r0.verdict.code).toBe('NOT_VERIFIABLE');

    // half delivered
    const half = t.amount / 2n;
    const tx1 = await send({ to: USDT_BNB, data: encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [vault, half] }) });
    await mined(tx1);
    const r1 = await verify(t, [tx1]);
    console.log('R3-ANVIL half      ', line(r1));
    expect(r1.verdict.code).toBe('PARTIALLY_PAID');
    expect(r1.settlement.record).toMatchObject({ totalPaid: 0n, settlements: 0n, pending: half });

    // the rest delivered, nothing settled
    const tx2 = await send({ to: USDT_BNB, data: encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [vault, t.amount - half] }) });
    await mined(tx2);
    const r2 = await verify(t, [tx1, tx2]);
    console.log('R3-ANVIL delivered ', line(r2));
    expect(r2.verdict.code).toBe('AWAITING_SETTLEMENT');
    expect(r2.settlement.record).toMatchObject({ totalPaid: 0n, pending: t.amount });

    // settle
    const s1 = await mined(await settle(t));
    expect(s1.status).toBe('success');
    const r3 = await verify(t, [tx1, tx2]);
    console.log('R3-ANVIL settled   ', line(r3), '|', r3.checks[5]!.actual);
    expect(line(r3)).toBe('PAID_ON_TIME_SHIELDED [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass]');
    expect(r3.settlement.record).toMatchObject({ totalPaid: t.amount, settlements: 1n, pending: 0n, firstSettledBlock: s1.blockNumber, lastSettledBlock: s1.blockNumber });
    expect(r3.settlement.history).toMatchObject({ status: 'complete', reason: null, ignoredLogs: 0 });
    expect(r3.settlement.history!.events[0]).toMatchObject({ invoiceId: id, payee: PAYEE, token: USDT_BNB, amountDue: t.amount, amountSwept: t.amount, totalPaid: t.amount, status: 'Paid', expiry: t.expiry, refHash: refHash(t), vault, previousSettledBlock: 0n, blockNumber: s1.blockNumber, txHash: s1.transactionHash });
    expect(await pub.readContract({ address: USDT_BNB, abi: erc20, functionName: 'balanceOf', args: [PAYEE] })).toBeGreaterThanOrEqual(t.amount);

    // two more settles inside ONE block: the second names its own block as the previous one (SPEC 5, rule 9)
    await test.setAutomine(false);
    try {
      const a = await send({ to: USDT_BNB, data: encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [vault, 5n] }) });
      const b = await settle(t);
      const c = await send({ to: USDT_BNB, data: encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [vault, 7n] }) });
      const d = await settle(t);
      await test.mine({ blocks: 1 });
      const rs = await Promise.all([a, b, c, d].map((h) => mined(h)));
      expect(rs.map((x) => x.status)).toEqual(['success', 'success', 'success', 'success']);
      expect(new Set(rs.map((x) => x.blockNumber)).size).toBe(1);
      const record = await readSettlementRecord(pub as unknown as BnbReader, { factory: FACTORY, terms: t });
      expect(record).toMatchObject({ totalPaid: t.amount + 12n, settlements: 3n, firstSettledBlock: s1.blockNumber, lastSettledBlock: rs[0]!.blockNumber });
      const h = await readSettlementHistory(pub as unknown as BnbReader, { factory: FACTORY, invoiceId: id, record });
      console.log('R3-ANVIL same-block', h.status, h.events.map((e) => `${e.blockNumber}:${e.amountSwept}:prev${e.previousSettledBlock}:${e.status}`).join(' '), '| blocks read', h.blocksRead);
      expect(h.status).toBe('complete');
      expect(h.events.map((e) => [e.amountSwept, e.previousSettledBlock, e.status])).toEqual([[t.amount, 0n, 'Paid'], [5n, s1.blockNumber, 'Overpaid'], [7n, rs[0]!.blockNumber, 'Overpaid']]);
      expect(h.blocksRead).toBe(2);
    } finally {
      await test.setAutomine(true);
    }
    const r4 = await verify(t, [tx1, tx2]);
    console.log('R3-ANVIL overpaid  ', line(r4));
    expect(r4.verdict).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: ['OVERPAID'] });
  }, 120_000);

  it('native BNB terms (allow list given): a plain transfer is seen, before and after the invoice address has code', async () => {
    const t = sampleTerms({ token: NATIVE_TOKEN, amount: 10n ** 15n, salt: `0x${(Date.now() + 1).toString(16).padStart(64, '0')}` as Hex, expiry: BigInt((await nowOnChain()) + 86_400) });
    const vault = invoiceAddress(t, { factory: FACTORY, vaultImplementation: VAULT_IMPL });
    const tx1 = await send({ to: vault, value: t.amount / 2n });
    await mined(tx1);
    const r1 = await verify(t, [tx1], TOKENS_WITH_NATIVE);
    console.log('R3-ANVIL native half', line(r1));
    expect(r1.verdict.code).toBe('PARTIALLY_PAID');
    await mined(await settle(t)); // the invoice address now has code
    expect((await pub.getCode({ address: vault })) ?? '0x').not.toBe('0x');
    const tx2 = await send({ to: vault, value: t.amount / 2n });
    expect((await mined(tx2)).status).toBe('success');
    const r2 = await verify(t, [tx1, tx2], TOKENS_WITH_NATIVE);
    console.log('R3-ANVIL native awaiting', line(r2), '|', r2.checks[5]!.actual);
    expect(r2.verdict.code).toBe('AWAITING_SETTLEMENT');
    await mined(await settle(t));
    const r3 = await verify(t, [tx1, tx2], TOKENS_WITH_NATIVE);
    console.log('R3-ANVIL native paid', line(r3), '|', r3.checks[5]!.actual);
    expect(line(r3)).toBe('PAID_ON_TIME_SHIELDED [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass]');
    expect(r3.settlement.history).toMatchObject({ status: 'complete' });
    // default allow list: native terms are refused
    const r4 = await verify(t, [tx1, tx2]);
    expect(r4.verdict.code).toBe('NOT_VERIFIABLE');
  }, 120_000);

  it('a factory address without code: the record is unreadable and the verdict is NOT_VERIFIABLE', async () => {
    const t = sampleTerms({ expiry: BigInt((await nowOnChain()) + 86_400) });
    const noCode: Address = '0x00000000000000000000000000000000000000aa';
    const vault = invoiceAddress(t, { factory: noCode, vaultImplementation: VAULT_IMPL });
    const tx = await send({ to: USDT_BNB, data: encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [vault, t.amount] }) });
    await mined(tx);
    const time = await nowOnChain();
    const z = zinfo({ blockTime: time - 600 });
    const r = await verifyReceipt(
      { terms: t, depositAddress: DEPOSIT, zcashTxid: TXID },
      { route: { status: async () => routeRec({ recipient: vault, dest: [tx] }) }, zcash: [zsrc('source-a', z), zsrc('source-b', z)], bnb: pub as unknown as BnbReader, factory: noCode, vaultImplementation: VAULT_IMPL },
    );
    console.log('R3-ANVIL no factory code', line(r), '|', r.verdict.reason);
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(r.checks[5]!.status).toBe('unavailable');
  }, 60_000);
});
