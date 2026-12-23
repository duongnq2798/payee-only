// The simulation against the library alone: no session of the app is involved.
import { MULTICALL3, SETTLEMENT_STATUS, invoiceFactoryAbi, invoiceId, isMainnetTransparentAddress, toContractTerms } from '@zecpay/core';
import { encodeFunctionData, multicall3Abi, parseUnits } from 'viem';
import { describe, expect, it } from 'vitest';
import { checkPayee, readInvoices } from '../../src/invoices.js';
import { confirmTx, mainnetAccount } from '../../src/rules.js';
import { testClock } from '../clock.js';
import { DEPLOYMENT, MINUTE, memoryStore, pay, quoteFor, sendEvm, setUp, settleData, vaultOf, verify } from './setup.js';

const { factory } = DEPLOYMENT;
const batch = (calls: Array<{ callData: `0x${string}` }>) =>
  encodeFunctionData({ abi: multicall3Abi, functionName: 'aggregate3', args: [calls.map((c) => ({ target: factory, allowFailure: true, ...c }))] });

describe('a complete simulated payment', () => {
  it('passes the route states and ends in the verdict "Paid on time from shielded funds"', async () => {
    const s = setUp();
    const paid = await pay(s, s.terms());
    const seen: string[] = [(await s.ports.route.status(paid.depositAddress)).status];
    for (let i = 0; i < 18; i++) {
      await s.clock.advance(MINUTE / 2);
      const { status } = await s.ports.route.status(paid.depositAddress);
      if (seen.at(-1) !== status) seen.push(status);
    }
    expect(seen).toEqual(['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'PROCESSING', 'SUCCESS']);
    expect((await verify(s, paid)).verdict.code).toBe('AWAITING_SETTLEMENT');

    const hash = await sendEvm(s, { to: factory, data: settleData(paid.terms) });
    const receipt = await confirmTx((a) => s.ports.bnb.waitForTransactionReceipt(a as never) as never, hash);
    expect(receipt.transactionHash).toBe(hash);
    const result = await verify(s, paid);
    expect(result.verdict).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: [] });
    expect(result.checks.map((c) => c.status)).toEqual(Array(6).fill('pass'));
    expect(result.settlement.history).toMatchObject({ status: 'complete', ignoredLogs: 0 });
  });

  it('a changed receipt does not pass: other terms, another transaction, another deposit address', async () => {
    const s = setUp();
    const paid = await pay(s, s.terms());
    const other = await pay(s, s.terms());
    await s.clock.advance(9 * MINUTE);
    for (const p of [paid, other]) await sendEvm(s, { to: factory, data: settleData(p.terms) });
    expect((await verify(s, paid)).verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    const forged = [
      { ...paid, terms: { ...paid.terms, amount: paid.terms.amount + 1n } },
      { ...paid, terms: { ...paid.terms, reference: 'another' } },
      { ...paid, zcashTxid: other.zcashTxid },
      { ...paid, depositAddress: other.depositAddress },
      { ...paid, zcashTxid: 'ff'.repeat(32) },
    ];
    for (const f of forged) expect((await verify(s, f)).verdict.code).toBe('NOT_VERIFIABLE');
  });

  it('counts a settle in the very block of the delivery, because it comes after it', async () => {
    const s = setUp();
    const paid = await pay(s, s.terms());
    await s.clock.advance(470_000);
    await sendEvm(s, { to: factory, data: settleData(paid.terms) });
    await s.clock.advance(10_000);
    const { verdict, settlement } = await verify(s, paid);
    expect(verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    expect(settlement.history?.events[0]?.logIndex).toBe(1);
  });

  it('arrives after the expiry when it was paid too late', async () => {
    const s = setUp();
    const terms = s.terms({ expiry: BigInt(Math.floor(s.clock.now() / 1000) + 300) });
    const paid = await pay(s, terms);
    await s.clock.advance(9 * MINUTE);
    await sendEvm(s, { to: factory, data: settleData(terms) });
    expect((await verify(s, paid)).verdict.code).toBe('PAID_LATE');
  });
});

describe('the invoice contract', () => {
  it('identifies an invoice exactly as the library does', async () => {
    const { ports, terms } = setUp();
    const t = terms();
    const args = [toContractTerms(t)] as const;
    expect(await ports.bnb.readContract({ address: factory, abi: invoiceFactoryAbi, functionName: 'invoiceId', args })).toBe(invoiceId(t, factory));
    expect(await ports.bnb.readContract({ address: factory, abi: invoiceFactoryAbi, functionName: 'vaultOf', args })).toBe(vaultOf(t));
  });

  it('settles many with one Multicall3 call; an empty one does not stop the others', async () => {
    const s = setUp();
    const terms = [s.terms(), s.terms(), s.terms()];
    await pay(s, terms[0]!);
    await pay(s, terms[2]!);
    await s.clock.advance(9 * MINUTE);
    const states = async () => (await readInvoices(s.ports, DEPLOYMENT, terms)).map((r) => r.state?.status);
    expect(await states()).toEqual(['arrived', 'open', 'arrived']);
    const hash = await sendEvm(s, { to: MULTICALL3, data: batch(terms.map((t) => ({ callData: settleData(t) }))) });
    expect(await states()).toEqual(['paid', 'open', 'paid']);
    const { status, logs } = await s.ports.bnb.getTransactionReceipt({ hash });
    expect([status, logs.filter((l) => l.address === factory).length]).toEqual(['success', 2]);
  });

  it('counts every settle of one invoice, and its history is complete', async () => {
    const s = setUp();
    const terms = s.terms();
    const states: unknown[] = [];
    for (const part of ['10', '15', '1']) {
      s.control.transfer(vaultOf(terms), parseUnits(part, 18));
      await sendEvm(s, { to: factory, data: settleData(terms) });
      const [status] = await s.ports.bnb.readContract({ address: factory, abi: invoiceFactoryAbi, functionName: 'statusOf', args: [toContractTerms(terms)] });
      states.push(SETTLEMENT_STATUS[status]);
    }
    expect(states).toEqual(['Partial', 'Paid', 'Overpaid']);
    const paid = await pay(s, terms);
    await s.clock.advance(9 * MINUTE);
    await sendEvm(s, { to: factory, data: settleData(terms) });
    const { verdict, settlement } = await verify(s, paid);
    expect(verdict).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: ['OVERPAID'] });
    expect(settlement.history).toMatchObject({ status: 'complete' });
    expect(settlement.record?.settlements).toBe(4n);
  });

  it('reverts a settle of nothing', async () => {
    const s = setUp();
    const hash = await sendEvm(s, { to: factory, data: settleData(s.terms()) });
    expect((await s.ports.bnb.getTransactionReceipt({ hash })).status).toBe('reverted');
  });

  it('is in place for a payee, and an unknown transaction is not found', async () => {
    const s = setUp();
    expect(await checkPayee(s.ports, DEPLOYMENT, s.terms().payee)).toEqual({ at: 'ok' });
    await expect(s.ports.bnb.getTransactionReceipt({ hash: `0x${'00'.repeat(32)}` })).rejects.toMatchObject({ name: 'TransactionReceiptNotFoundError' });
  });
});

describe('the world', () => {
  it('is the same for every simulation over one store, also after a reload', async () => {
    const clock = testClock();
    const store = memoryStore();
    const [payer, payee] = [setUp({ clock, store }), setUp({ clock, store })];
    const paid = await pay(payer, payer.terms());
    await clock.advance(9 * MINUTE);
    await sendEvm(payee, { to: factory, data: settleData(paid.terms) });
    expect((await verify(setUp({ clock, store }), paid)).verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    expect(await setUp({ clock, store }).ports.wallet.account()).not.toBeNull();
  });
  it('runs on the given clock, "speed" shortens the phases, and advance moves the time of every page', async () => {
    const fast = setUp({ speed: 60 });
    const paid = await pay(fast, fast.terms());
    await fast.clock.advance(7_900);
    expect((await fast.ports.route.status(paid.depositAddress)).status).toBe('PROCESSING');
    await fast.clock.advance(100);
    expect((await fast.ports.route.status(paid.depositAddress)).status).toBe('SUCCESS');
    const other = setUp({ clock: fast.clock, store: fast.store });
    const before = other.ports.clock.now();
    fast.control.advance(MINUTE);
    expect(other.ports.clock.now() - before).toBe(MINUTE);
  });
  it('a reset empties it, and no address or hash comes back', async () => {
    const s = setUp();
    const first = await pay(s, s.terms());
    s.control.set('route-paused');
    s.control.reset();
    expect(s.control.faults()).toEqual([]);
    expect(await s.ports.wallet.account()).toBeNull();
    await expect(s.ports.route.status(first.depositAddress)).rejects.toMatchObject({ httpStatus: 404 });
    const second = await pay(s, s.terms());
    expect(second.depositAddress).not.toBe(first.depositAddress);
    expect(second.zcashTxid).not.toBe(first.zcashTxid);
  });
  it('M10 one lock per name for all simulations over a store', async () => {
    const store = memoryStore();
    const [a, b] = [setUp({ store }), setUp({ store })];
    const run = await a.ports.tabs.run('pay', async () => [await b.ports.tabs.isHeld('pay'), await b.ports.tabs.run('pay', async () => 1)]);
    expect(run).toEqual({ held: true, value: [true, { held: false }] });
    await expect(a.ports.tabs.run('pay', async () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    expect(await b.ports.tabs.isHeld('pay')).toBe(false);
  });
});

it('T3 everything artificial looks artificial and is valid for the library', async () => {
  const s = setUp();
  expect(s.ports.simulated).toBe(true);
  const account = await s.ports.wallet.connect();
  expect(mainnetAccount(account)).not.toBeNull();
  const q = await quoteFor(s.ports, s.terms(), account.transparent as string, 60_000_000n);
  const paid = await pay(s, s.terms());
  for (const a of [account.transparent as string, q.depositAddress as string, paid.depositAddress]) {
    expect(a).toMatch(/^t1SimuLated/);
    expect(isMainnetTransparentAddress(a)).toBe(true);
  }
  expect(paid.zcashTxid).toMatch(/^(2c){28}[0-9a-f]{8}$/);
  expect(s.ports.salt()).toMatch(/^0x(51){24}[0-9a-f]{16}$/);
  expect([...s.ports.zcash.map((z) => z.name), s.ports.evm.list()[0]?.label].join()).toMatch(/^simulated.*,simulated.*,Simulated/);
  expect((await s.ports.history(account.transparent as string)).source).toContain('simulated');
  expect((await s.ports.route.tokens()).map((t) => t.symbol)).toEqual(['ZEC', 'USDT']);
});
