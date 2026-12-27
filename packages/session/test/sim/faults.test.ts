import { MULTICALL3, QuoteValidationError, invoiceFactoryAbi, invoiceId, zcashMessageSigner, type VerdictCode } from '@zecpay/core';
import { encodeFunctionData, multicall3Abi, parseUnits, zeroHash } from 'viem';
import { describe, expect, it } from 'vitest';
import { checkPayee, readInvoice } from '../../src/invoices.js';
import { errorText, evmWalletCode, mainnetAccount, openOutcome, paysInOwnWindowOnly, readBalance, readMaximum, releasesSendLock, saysNotSent, txidFrom } from '../../src/rules.js';
import { saysDeclined } from '../../src/pay/wallet-answers.js';
import type { SimulatedFault } from '../../src/sim/index.js';
import { PAYERS } from '../../src/sim/world.js';
import { settled } from '../clock.js';
import { DEPLOYMENT, MINUTE, pay, quoteFor, requestFor, sendEvm, setUp, settleData, vaultOf, verify, type Setup } from './setup.js';

const { factory } = DEPLOYMENT;
const thrown = (p: Promise<unknown>): Promise<unknown> => p.then(() => { throw new Error('expected an error'); }, (e: unknown) => e);
async function connected(...faults: SimulatedFault[]) {
  const s = setUp();
  const me = (await s.ports.wallet.connect()).transparent as string;
  for (const f of faults) s.control.set(f);
  return { ...s, me };
}
/** A payment through a wallet that does something else than answer with the id. */
async function payFails(s: Setup & { me: string }) {
  const shown = await quoteFor(s.ports, s.terms(), s.me);
  const terms = s.terms();
  const real = await quoteFor(s.ports, terms, s.me, shown.amountInZat);
  const to = real.depositAddress as string;
  const outcome = await s.ports.wallet.send({ to, amount: real.amountInFormatted }).then((answer) => ({ answer }), (error: unknown) => ({ error }));
  await s.clock.advance(MINUTE);
  return { ...outcome, seen: (await s.ports.route.status(to)).status };
}

describe('the simulated Noir Wallet', () => {
  it('is absent, or there', async () => {
    const { ports, control } = setUp();
    expect(await ports.wallet.detect()).toBe(true);
    control.set('wallet-absent');
    expect(await ports.wallet.detect()).toBe(false);
  });
  it('is the version that needs a window of its own only when it is told to be', async () => {
    const { ports, control } = setUp();
    expect(paysInOwnWindowOnly(ports.wallet.version())).toBe(false);
    control.set('wallet-own-window-only');
    expect(paysInOwnWindowOnly(ports.wallet.version())).toBe(true);
  });
  it('answers null before it is connected and while it is locked, and gives no balance then', async () => {
    const s = setUp();
    expect(await s.ports.wallet.account()).toBeNull();
    await s.ports.wallet.connect();
    expect(readBalance(await s.ports.wallet.balance(), 1n)).toBe('yes');
    s.control.set('wallet-locked');
    expect(await s.ports.wallet.account()).toBeNull();
    expect(errorText(await thrown(s.ports.wallet.balance()))).toContain('Not authorized');
    s.control.clear('wallet-locked');
    expect(await s.ports.wallet.account()).not.toBeNull();
  });
  it('a declined connection leaves it unconnected', async () => {
    const s = setUp();
    s.control.set('wallet-connect-declined');
    await thrown(s.ports.wallet.connect());
    expect(await s.ports.wallet.account()).toBeNull();
  });
  it('shows no mainnet account on another network, and tells the page of the change', async () => {
    const s = await connected();
    let told = 0;
    s.ports.wallet.onChange(() => told++);
    s.control.set('wallet-wrong-network');
    expect(told).toBe(1);
    expect(mainnetAccount((await s.ports.wallet.account())!)).toBeNull();
    s.control.clear();
    expect(mainnetAccount((await s.ports.wallet.account())!)).not.toBeNull();
  });
  it('changes the account with a word to the page, or without one', async () => {
    const s = await connected();
    let told = 0;
    s.ports.wallet.onChange(() => told++);
    s.control.set('wallet-other-account');
    await settled();
    expect(told).toBe(0);
    const other = (await s.ports.wallet.account())?.transparent;
    expect(other).not.toBe(s.me);
    s.control.clear();
    s.control.switchAccount();
    await settled();
    expect(told).toBe(1);
    expect((await s.ports.wallet.account())?.transparent).toBe(other);
  });
  it('states a maximum that is enough, too low or unreadable', async () => {
    const s = await connected();
    const read = async () => readMaximum(await s.ports.wallet.maximum(s.me), 100_000_000n);
    expect(await read()).toBe('enough');
    s.control.set('maximum-too-low');
    expect(await read()).toBe('too-little');
    s.control.set('maximum-unreadable');
    expect(await read()).toBe('unread');
  });
  it('signs with the key of the account, which is public, and its address looks simulated', async () => {
    const s = await connected();
    for (const { address } of PAYERS) {
      const { signature } = (await s.ports.wallet.sign('a simulated text')) as { signature: string };
      expect(await zcashMessageSigner('a simulated text', signature)).toBe(address);
      expect((await s.ports.wallet.account())?.transparent).toBe(address);
      expect(address).toMatch(/^t1Sim/);
      s.control.switchAccount();
      await settled();
    }
    s.control.set('wallet-declined');
    expect(saysDeclined(await thrown(s.ports.wallet.sign('a simulated text')), 'sign')).toBe(true);
    expect(s.control.calls().walletSign).toBe(3);
  });
  it('holds transparent funds only, until they are shielded and three blocks have passed', async () => {
    const s = await connected('wallet-transparent-only');
    const zat = 100_000_000n;
    const read = async () => [readBalance(await s.ports.wallet.balance(), zat), readMaximum(await s.ports.wallet.maximum(s.me), zat)];
    expect(await read()).toEqual(['after-shielding', 'too-little']);
    s.control.set('wallet-declined');
    expect(saysDeclined(await thrown(s.ports.wallet.shield()), 'shield')).toBe(true);
    s.control.clear('wallet-declined');
    expect(await read()).toEqual(['after-shielding', 'too-little']);
    expect(txidFrom(await s.ports.wallet.shield())).toMatch(/^2c/);
    expect(await read()).toEqual(['unknown', 'too-little']);
    expect(await thrown(s.ports.wallet.shield())).toMatchObject({ message: expect.stringContaining('At least') });
    await s.clock.advance(75_000);
    expect(await read()).toEqual(['yes', 'enough']);
    expect(s.control.calls().walletShield).toBe(3);
    s.control.clear('wallet-transparent-only');
    s.control.set('wallet-transparent-only');
    expect(await read()).toEqual(['after-shielding', 'too-little']);
  });
  it('M2 declines as Noir Wallet 2.3.0 does, and nothing is sent', async () => {
    const r = await payFails(await connected('wallet-declined'));
    expect(releasesSendLock((r as { error: unknown }).error)).toBe(true);
    expect(r.seen).toBe('PENDING_DEPOSIT');
  });
  it('M2 says in the words of 2.3.0 that it has not finished syncing, and nothing is sent', async () => {
    const r = await payFails(await connected('wallet-not-synced'));
    const { error } = r as { error: unknown };
    expect([saysNotSent(error), releasesSendLock(error), r.seen]).toEqual([true, false, 'PENDING_DEPOSIT']);
  });
  it('M2 names the id of a payment that no block takes and no source knows', async () => {
    const s = await connected('wallet-expires');
    const r = await payFails(s);
    const txid = txidFrom((r as { answer: unknown }).answer);
    expect(txid).not.toBeNull();
    s.control.clear();
    expect([r.seen, ...(await Promise.all(s.ports.zcash.map((z) => z.getTx(txid as string))))]).toEqual(['PENDING_DEPOSIT', null, null]);
  });
  it('M2 an unknown error keeps the lock, and its text is cut and written out', async () => {
    const r = await payFails(await connected('wallet-error'));
    const { error } = r as { error: unknown };
    expect([releasesSendLock(error), openOutcome(error).kind, r.seen]).toEqual([false, 'error', 'PENDING_DEPOSIT']);
    expect(errorText(error)).toContain('\\u202E');
  });
  it('M2 the payment goes out although the answer is lost or is no transaction id', async () => {
    const lost = await payFails(await connected('wallet-answer-lost'));
    expect(openOutcome((lost as { error: unknown }).error).kind).toBe('no-answer');
    const noId = await payFails(await connected('wallet-no-txid'));
    expect(txidFrom((noId as { answer: unknown }).answer)).toBeNull();
    expect([lost.seen, noId.seen]).toEqual(['KNOWN_DEPOSIT_TX', 'KNOWN_DEPOSIT_TX']);
  });
  it.each(['holdWallet', 'wallet-no-answer'] as const)('gives no answer until it is released (%s)', async (how) => {
    const s = await connected();
    if (how === 'holdWallet') s.control.holdWallet();
    else s.control.set(how);
    let done = false;
    const paying = pay({ ports: { ...s.ports, wallet: { ...s.ports.wallet, connect: async () => (await s.ports.wallet.account())! } } }, s.terms()).then(() => (done = true));
    await settled();
    expect([done, s.control.openWindows()]).toEqual([false, 1]);
    s.control.releaseWallet();
    await paying;
    expect([done, s.control.openWindows(), s.control.faults()]).toEqual([true, 0, []]);
  });
  it('a reset closes an open window: declined, nothing sent', async () => {
    const s = await connected();
    s.control.holdWallet();
    const sending = thrown(s.ports.wallet.send({ to: s.me, amount: '1' }));
    await settled();
    s.control.reset();
    expect(releasesSendLock(await sending)).toBe(true);
  });
});

describe('the simulated route', () => {
  const quoteError = async (s: Awaited<ReturnType<typeof connected>>) => thrown(quoteFor(s.ports, s.terms(), s.me));
  it.each<[SimulatedFault, object]>([
    ['route-paused', { code: 'HTTP', httpStatus: 400, message: expect.stringContaining('Quoting for this pair is not available') }],
    ['route-busy', { code: 'HTTP', httpStatus: 429 }],
    ['route-unreachable', { code: 'NETWORK' }],
  ])('refuses with the error of the library: %s', async (fault, error) => {
    expect(await quoteError(await connected(fault))).toMatchObject(error);
  });
  it('names its smallest amount', async () => {
    const s = await connected();
    s.control.setSmallestAmount(parseUnits('30', 18));
    expect(await quoteError(s)).toMatchObject({ httpStatus: 400, message: expect.stringMatching(/Amount is too low for bridge.*try at least 30000000000000000000$/) });
    s.control.clear();
    expect((await quoteFor(s.ports, s.terms(), s.me)).amountInZat).toBe(3_367_000n);
  });
  it('T3 its unsafe answers are refused by the library', async () => {
    for (const [fault, code] of [['quote-other-recipient', 'RECIPIENT'], ['quote-dry-deposit', 'DRY_DEPOSIT_ADDRESS']] as const) {
      const e = await quoteError(await connected(fault));
      expect(e).toBeInstanceOf(QuoteValidationError);
      expect((e as QuoteValidationError).problems.map((p) => p.code)).toEqual([code]);
    }
  });
  it('M5 moves the price by a percentage; above 110 percent the library refuses', async () => {
    const s = await connected();
    const terms = s.terms();
    const shown = await quoteFor(s.ports, terms, s.me);
    s.control.movePrice(5);
    const now = await quoteFor(s.ports, terms, s.me, shown.amountInZat);
    expect([shown.amountInZat, now.amountInZat]).toEqual([3_367_000n, 3_535_000n]);
    s.control.movePrice(11);
    const e = await thrown(quoteFor(s.ports, terms, s.me, shown.amountInZat));
    expect((e as QuoteValidationError).problems.map((p) => p.code)).toEqual(['AMOUNT_IN_TOO_HIGH']);
  });
  it('M9 states a time that is behind the clock of this computer by the given difference', async () => {
    const s = await connected();
    s.control.setClockSkew(6 * MINUTE);
    const { timestamp } = await s.ports.route.quote(requestFor(s.ports, s.terms(), s.me, true));
    expect(s.ports.clock.now() - Date.parse(timestamp as string)).toBe(6 * MINUTE);
  });
  it('lists both assets, or leaves one out', async () => {
    const s = await connected('route-pair-missing');
    expect((await s.ports.route.tokens()).length).toBe(1);
  });
  it.each<[SimulatedFault, string, VerdictCode]>([
    ['route-refund', 'REFUNDED', 'REFUNDED'],
    ['route-failure', 'FAILED', 'NOT_VERIFIABLE'],
    ['route-short', 'INCOMPLETE_DEPOSIT', 'IN_PROGRESS'],
  ])('ends another way: %s', async (fault, state, verdict) => {
    const s = await connected(fault);
    const paid = await pay(s, s.terms());
    await s.clock.advance(9 * MINUTE);
    expect((await s.ports.route.status(paid.depositAddress)).status).toBe(state);
    expect((await verify(s, paid)).verdict.code).toBe(verdict);
    expect((await readInvoice(s.ports, DEPLOYMENT, paid.terms)).state?.status).toBe('open');
  });
  it('a refund that is switched on during a payment holds for it, not for a delivered one', async () => {
    const s = await connected();
    const first = await pay(s, s.terms());
    await s.clock.advance(9 * MINUTE);
    const second = await pay(s, s.terms());
    s.control.set('route-refund');
    s.control.clear();
    await s.clock.advance(9 * MINUTE);
    expect([(await s.ports.route.status(first.depositAddress)).status, (await s.ports.route.status(second.depositAddress)).status]).toEqual(['SUCCESS', 'REFUNDED']);
  });
  it('gives a status that cannot be read, in whole or in its hashes', async () => {
    const s = await connected();
    const paid = await pay(s, s.terms());
    s.control.set('status-unreadable');
    expect(await thrown(s.ports.route.status(paid.depositAddress))).toMatchObject({ code: 'BAD_RESPONSE' });
    s.control.clear();
    s.control.set('status-bad-hashes');
    await s.clock.advance(9 * MINUTE);
    expect((await verify(s, paid)).verdict.code).toBe('NOT_VERIFIABLE');
  });
});

describe('the simulated BNB Chain and its wallet', () => {
  it('T2 cannot be read, has no contract, or flags the payee', async () => {
    const s = setUp();
    const payee = async (f: SimulatedFault) => {
      s.control.clear();
      s.control.set(f);
      return (await checkPayee(s.ports, DEPLOYMENT, s.terms().payee)).at;
    };
    expect([await payee('chain-unreadable'), await payee('no-factory'), await payee('payee-flagged')]).toEqual(['unread', 'no-factory', 'flagged']);
    s.control.set('no-factory');
    expect((await readInvoice(s.ports, DEPLOYMENT, s.terms())).state).toBeNull();
  });
  it('someone else settles first: one settle reverts, a batch goes on with the others', async () => {
    const s = setUp();
    const [a, b, c] = [s.terms(), s.terms(), s.terms()];
    for (const t of [a, b, c]) s.control.transfer(vaultOf(t), t.amount);
    s.control.set('settled-by-other');
    const one = await sendEvm(s, { to: factory, data: settleData(a) });
    expect((await s.ports.bnb.getTransactionReceipt({ hash: one })).status).toBe('reverted');
    expect((await readInvoice(s.ports, DEPLOYMENT, a)).state?.status).toBe('paid');
    const calls = [b, c].map((t) => ({ target: factory, allowFailure: true, callData: settleData(t) }));
    const many = await sendEvm(s, { to: MULTICALL3, data: encodeFunctionData({ abi: multicall3Abi, functionName: 'aggregate3', args: [calls] }) });
    const logs = (await s.ports.bnb.getTransactionReceipt({ hash: many })).logs.filter((l) => l.address === factory);
    expect(logs.map((l) => l.topics[1])).toEqual([invoiceId(c, factory)]);
  });
  it('the wallet is absent, declines, or gives no hash', async () => {
    const s = setUp();
    const terms = s.terms();
    s.control.transfer(vaultOf(terms), terms.amount);
    let told = 0;
    s.ports.evm.onChange(() => told++);
    s.control.set('evm-absent');
    expect([s.ports.evm.list(), told]).toEqual([[], 1]);
    s.control.clear();
    let asked = 0;
    const settle = () => thrown(sendEvm(s, { to: factory, data: settleData(terms) }, () => asked++));
    s.control.set('evm-declined');
    expect(evmWalletCode(await settle())).toBe(4001);
    expect((await readInvoice(s.ports, DEPLOYMENT, terms)).state?.status).toBe('arrived');
    s.control.clear();
    s.control.set('evm-no-hash');
    expect(errorText(await settle())).toContain('not a transaction hash');
    expect(asked).toBe(2);
    expect((await readInvoice(s.ports, DEPLOYMENT, terms)).state?.status).toBe('paid');
  });
  it('a failed read settles without a timer of the system', async () => {
    const s = setUp();
    s.control.set('chain-unreadable');
    let failed = false;
    s.ports.bnb.readContract({ address: factory, abi: invoiceFactoryAbi, functionName: 'invoices', args: [zeroHash] }).catch(() => (failed = true));
    await settled();
    expect(failed).toBe(true);
  });
});

describe('the simulated public sources', () => {
  it('T2 both down: not verifiable. One down: one source only', async () => {
    const s = await connected();
    const paid = await pay(s, s.terms());
    await s.clock.advance(9 * MINUTE);
    await sendEvm(s, { to: factory, data: settleData(paid.terms) });
    s.control.set('zcash-second-down');
    expect((await verify(s, paid)).verdict.code).toBe('PAID_ON_TIME_SHIELDED_ONE_SOURCE');
    s.control.set('zcash-down');
    expect((await verify(s, paid)).verdict.code).toBe('NOT_VERIFIABLE');
  });
  it('T2 the history is none, found or unreadable, and an unreadable one is never "no history"', async () => {
    const s = await connected();
    const outcome = async () => (await s.ports.history(s.me)).outcome;
    expect(await outcome()).toBe('NO_HISTORY_SEEN');
    s.control.set('history-found');
    expect(await outcome()).toBe('HAS_HISTORY');
    s.control.set('history-unreadable');
    expect(await outcome()).toBe('COULD_NOT_CHECK');
  });
});

it('counts what each service was asked', async () => {
  const s = setUp();
  const paid = await pay(s, s.terms());
  await s.ports.route.submitDeposit({ txHash: paid.zcashTxid, depositAddress: paid.depositAddress });
  expect(s.control.calls()).toMatchObject({ walletConnect: 1, walletSend: 1, routeQuoteDry: 1, routeQuoteReal: 1, routeSubmit: 1, routeStatus: 0, bnb: 0, evmSend: 0 });
});
