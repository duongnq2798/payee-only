// src/rules.ts: the rules every session shares. The texts of Noir Wallet 2.3.0 are written out here once more, on purpose:
// a change of a constant must fail a test (github.com/NoirWallet/noir-wallet, tag v2.3.0).
import { ASSET_ID_USDT_BNB, ASSET_ID_ZEC, QuoteValidationError, RouteError, TermsError, USDT_BNB, scriptToAddress, type QuoteRequest, type Terms } from '@zecpay/core';
import { BaseError, UserRejectedRequestError, type Hex } from 'viem';
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../src/config.js';
import * as rules from '../src/rules.js';

const MINUTE = 60_000;
const NOW = Date.UTC(2027, 0, 5, 9, 0, 0);
const T1 = scriptToAddress(Uint8Array.from([0x76, 0xa9, 20, ...new Uint8Array(20).fill(1), 0x88, 0xac])) as string;
const TXID = 'ab'.repeat(32);
const HASH = `0x${'cd'.repeat(32)}` as Hex;
const coded = (message: string, code: number, name = 'Error'): Error => Object.assign(new Error(message), { name, providerCode: code });
const caused = (message: string, code: unknown): Error => new Error(message, { cause: { code } });

test('isRecent: not longer ago than the limit, and not in the future', () => {
  expect([100, 90, 89, 101].map((at) => rules.isRecent(at, 100, 10))).toEqual([true, true, false, false]);
});

describe('errorText', () => {
  test('shows an error of the app or the library whole', () => {
    const long = 'word '.repeat(60);
    expect(rules.errorText(new rules.AppError(long))).toBe(long);
    expect(rules.errorText(new RouteError('HTTP', long, 500))).toBe(`HTTP 500: ${long}`);
    expect(rules.errorText(new TermsError('BAD_AMOUNT' as never, long))).toBe(`BAD_AMOUNT: ${long}`);
    expect(rules.errorText(new QuoteValidationError([]))).toBe('quote rejected: ');
    expect(rules.errorText(new rules.TxFailed(long, true))).toBe(long);
  });
  test('cuts every other error to its first line, writes hidden characters out, and shortens it', () => {
    expect(rules.errorText(new Error('first\nsecond'))).toBe('first');
    expect(rules.errorText(new Error('a\u202Eb'))).toBe('a\\u202Eb');
    expect(rules.errorText(new Error('x'.repeat(500))).length).toBeLessThan(120);
    // The name of a class proves nothing.
    expect(rules.errorText(Object.assign(new Error('x'.repeat(500)), { name: 'AppError' })).length).toBeLessThan(120);
  });
  test('never throws', () => {
    const trap = Object.defineProperty({}, 'message', { get: () => { throw new Error('trap'); } });
    expect(rules.errorText(trap)).toBe('an error whose text cannot be read');
    for (const e of [undefined, null, 5, 'text', {}, [], { message: 7 }, { message: null }, Symbol('s'), Object.create(null)]) expect(rules.errorText(e)).toBeTypeOf('string');
    expect(rules.errorText('text')).toBe('text');
  });
});

describe('amounts', () => {
  test('zatoshiFromString reads plain decimal ZEC with at most 8 places', () => {
    expect(['0', '1', '1.5', '0.00000001', '21000000', '0.10000000'].map(rules.zatoshiFromString)).toEqual([0n, 100_000_000n, 150_000_000n, 1n, 2_100_000_000_000_000n, 10_000_000n]);
    for (const s of ['', '.', '1.', '.5', '-1', '+1', '1e3', '1,5', ' 1', '1 ', '0x1', '1.000000001', '1234567890', 1, 1n, null, undefined, {}]) expect(rules.zatoshiFromString(s), String(s)).toBeNull();
  });
  test('readMaximum', () => {
    const zat = 5_000_000n;
    expect(rules.readMaximum({ maxAmount: '0.05' }, zat)).toBe('enough');
    expect(rules.readMaximum({ maxAmount: '99999' }, zat)).toBe('enough');
    expect(rules.readMaximum({ maxAmount: '100000.5' }, zat)).toBe('enough');
    expect(rules.readMaximum({ maxAmount: '0.04999999' }, zat)).toBe('too-little');
    expect(rules.readMaximum({ maxAmount: '0' }, zat)).toBe('too-little');
    // It could be zatoshi.
    expect(rules.readMaximum({ maxAmount: '100000' }, zat)).toBe('unread');
    expect(rules.readMaximum({ maxAmount: '000001' }, zat)).toBe('unread');
    for (const a of [null, undefined, '1', 1, {}, { maxAmount: 1 }, { maxAmount: 1n }, { maxAmount: '1e9' }, { max: '1' }]) expect(rules.readMaximum(a, zat)).toBe('unread');
  });
  test('readBalance takes the part ready to spend first', () => {
    expect(rules.readBalance({ available: '1', shielded: '0' }, 1n)).toBe('yes');
    expect(rules.readBalance({ available: '0', shielded: '0' }, 1n)).toBe('no');
    // It is shielded and waits for its confirmations: that is neither enough nor too little.
    expect(rules.readBalance({ available: '0', shielded: '5' }, 1n)).toBe('unknown');
    expect(rules.readBalance({ spendable: '0', shielded: '5' }, 1n)).toBe('unknown');
    expect(rules.readBalance({ shielded: '5' }, 1n)).toBe('yes');
    // The transparent part cannot pay from shielded funds.
    expect(rules.readBalance({ transparent: '5' }, 1n)).toBe('unknown');
    for (const a of [null, undefined, '1', {}, { available: 5 }, { available: 'all' }]) expect(rules.readBalance(a, 1n)).toBe('unknown');
  });
});

describe('time', () => {
  test('sendTimeLeft takes the earlier deadline, and nothing for one that cannot be read', () => {
    const at = (ms: number): string => new Date(NOW + ms).toISOString();
    expect(rules.sendTimeLeft(at(5 * MINUTE), at(3 * MINUTE), NOW)).toBe(3 * MINUTE);
    expect(rules.sendTimeLeft(at(2 * MINUTE), at(3 * MINUTE), NOW)).toBe(2 * MINUTE);
    expect(rules.sendTimeLeft(at(2 * MINUTE), null, NOW)).toBe(2 * MINUTE);
    expect(rules.sendTimeLeft(at(-MINUTE), null, NOW)).toBe(-MINUTE);
    expect(rules.sendTimeLeft(at(MINUTE), 'soon', NOW)).toBe(0);
    expect(rules.sendTimeLeft('soon', at(MINUTE), NOW)).toBe(0);
  });
  test('requestTime has its limits at the margin and at the expiry', () => {
    const at = (ms: number) => rules.requestTime(BigInt((NOW + ms) / 1000), NOW);
    expect([at(LIMITS.minSendMarginMs), at(LIMITS.minSendMarginMs - 1000), at(1000), at(0), at(-1000)]).toEqual(['ok', 'short', 'short', 'passed', 'passed']);
  });
  test('clockSkewMs', () => {
    expect(rules.clockSkewMs(new Date(NOW - 5000).toISOString(), NOW)).toBe(5000);
    expect(rules.clockSkewMs(new Date(NOW + 5000).toISOString(), NOW)).toBe(-5000);
    for (const t of ['soon', '', NOW, null, undefined, {}]) expect(rules.clockSkewMs(t, NOW)).toBeNull();
  });
});

describe('what an answer of Noir Wallet means', () => {
  test('the texts are those of its version 2.3.0', () => {
    expect(rules.NOIR_DECLINED).toBe('User rejected the transaction');
    expect(rules.NOIR_TIMED_OUT).toBe('Noir Wallet request timed out.');
    expect(rules.NOIR_STATUS_UNKNOWN).toBe('Transaction status is not available yet. Check Activity before trying again.');
  });
  test('providerCode is read at the error, then at its cause', () => {
    expect(rules.providerCode(coded('x', 4001))).toBe(4001);
    expect(rules.providerCode(caused('x', -32603))).toBe(-32603);
    expect(rules.providerCode(Object.assign(caused('x', 1), { providerCode: 2 }))).toBe(2);
    expect(rules.providerCode(Object.assign(new Error('x'), { code: 4001 }))).toBeNull();
    for (const e of [undefined, null, 'x', {}, caused('x', '4001'), { cause: null }]) expect(rules.providerCode(e)).toBeNull();
  });
  test('M2 releasesSendLock: the two answers that say it was declined', () => {
    expect(rules.releasesSendLock(coded('User rejected the transaction', -32603))).toBe(true);
    expect(rules.releasesSendLock(caused('User rejected the transaction', -32603))).toBe(true);
    expect(rules.releasesSendLock(coded('any text', 4001, 'UserRejectedError'))).toBe(true);
  });
  test('M2 releasesSendLock: every near miss keeps the lock', () => {
    const near: unknown[] = [
      coded('User cancelled the transaction', -32603),
      coded('User rejected the transaction.', -32603),
      coded('user rejected the transaction', -32603),
      coded(' User rejected the transaction', -32603),
      coded('User rejected the transaction', 5000, 'UserRejectedError'),
      coded('User rejected the transaction', 4900),
      coded('User rejected the transaction', 4001),
      coded('Noir Wallet request timed out.', 4900),
      new Error('User rejected the transaction'),
      Object.assign(new Error('x'), { name: 'UserRejectedError' }),
      { message: 'User rejected the transaction', providerCode: -32603 },
      'User rejected the transaction',
      null,
      undefined,
    ];
    for (const e of near) expect(rules.releasesSendLock(e), String(e)).toBe(false);
  });
  test('M2 saysNotSent: the three answers with which the wallet ends a payment that it did not send. None releases the lock', () => {
    for (const text of [rules.NOIR_NOT_SYNCED, rules.NOIR_FEE_CHANGED, rules.NOIR_EXPIRED]) {
      for (const e of [coded(text, -32603), caused(text, -32603)]) expect([rules.saysNotSent(e), rules.releasesSendLock(e)], text).toEqual([true, false]);
      for (const e of [coded(text, 4900), new Error(text), coded(`${text} `, -32603), coded(`x ${text}`, -32603), { message: text, providerCode: -32603 }, text]) expect(rules.saysNotSent(e), String(e)).toBe(false);
    }
    for (const text of ['Wallet is temporarily busy. Please try again in a moment.', rules.NOIR_STATUS_UNKNOWN, rules.NOIR_DECLINED, 'x']) expect(rules.saysNotSent(coded(text, -32603)), text).toBe(false);
    for (const e of [undefined, null, 5, {}]) expect(rules.saysNotSent(e)).toBe(false);
  });
  test('M2 canBeMinedFor: the shorter time for the one version whose source was read', () => {
    expect(rules.canBeMinedFor('2.3.0')).toBe(LIMITS.unclearWaitMs);
    for (const other of ['2.3.1', '2.2.1', '2.3.0 ', '', null, undefined, 2.3, {}]) expect(rules.canBeMinedFor(other), String(other)).toBe(LIMITS.unclearWaitOtherMs);
    expect(LIMITS.unclearWaitOtherMs).toBeGreaterThan(LIMITS.unclearWaitMs);
  });
  test('openOutcome tells no answer, unknown status and other errors apart, and finds a transaction id', () => {
    expect(rules.openOutcome(coded('Noir Wallet request timed out.', -32603))).toEqual({ kind: 'no-answer', txid: null });
    expect(rules.openOutcome(coded('x', 4900)).kind).toBe('no-answer');
    expect(rules.openOutcome(coded(rules.NOIR_STATUS_UNKNOWN, -32603)).kind).toBe('status-unknown');
    // P1: the outcome holds no text of the wallet.
    expect(rules.openOutcome(new Error(`${'x'.repeat(200)} ${TXID.toUpperCase()}`))).toEqual({ kind: 'error', txid: TXID });
    expect(rules.openOutcome(new Error(`a${TXID}`)).txid).toBeNull();
    for (const e of [undefined, null, 'x', 5, {}]) expect(rules.openOutcome(e)).toMatchObject({ kind: 'error', txid: null });
  });
  test('txidFrom', () => {
    for (const v of [TXID, TXID.toUpperCase(), ` 0x${TXID} `, { txid: TXID }]) expect(rules.txidFrom(v)).toBe(TXID);
    for (const v of [TXID.slice(1), `${TXID}a`, `g${TXID.slice(1)}`, `${TXID} ${TXID}`, '', null, undefined, 5, {}, { txid: 5 }, { hash: TXID }, [TXID]]) expect(rules.txidFrom(v)).toBeNull();
  });
  test('mainnetAccount needs the chain and both addresses, and hands on the transparent one only', () => {
    const good = { chainId: 'zcash:mainnet', transparent: T1, shielded: 'u1synthetic0address' };
    expect(rules.mainnetAccount(good)).toEqual({ transparent: T1 });
    expect(rules.mainnetAccount({ ...good, shielded: 'zs1synthetic' })).toEqual({ transparent: T1 });
    for (const wrong of [{ chainId: 'zcash:testnet' }, { chainId: null }, { transparent: `${T1}a` }, { transparent: 'tmSynthetic' }, { transparent: null }, { shielded: 'utest1abc' }, { shielded: 'U1ABC' }, { shielded: '' }, { shielded: 5 }]) {
      expect(rules.mainnetAccount({ ...good, ...wrong }), JSON.stringify(wrong)).toBeNull();
    }
  });
});

describe('realQuoteProblem', () => {
  const invoice = '0x2222222222222222222222222222222222222222' as const;
  const terms: Terms = { chainId: 56, token: USDT_BNB, payee: '0x1111111111111111111111111111111111111111', amount: 25n * 10n ** 18n, expiry: BigInt(NOW / 1000 + 7200), reference: 'x', salt: `0x${'07'.repeat(32)}` };
  const req = {
    dry: false,
    swapType: 'EXACT_OUTPUT',
    originAsset: ASSET_ID_ZEC,
    destinationAsset: ASSET_ID_USDT_BNB,
    amount: terms.amount.toString(),
    recipient: invoice,
    refundTo: T1,
    deadline: new Date(NOW + MINUTE).toISOString(),
  } as unknown as QuoteRequest;
  const check = (over: object, depositAddress: string | null = T1) => rules.realQuoteProblem({ req: { ...req, ...over }, depositAddress }, { invoiceAddress: invoice, terms });
  test('is null for a quote that fits, and up to a deadline at the expiry', () => {
    expect(check({})).toBeNull();
    expect(check({ deadline: new Date(NOW + 7_200_000).toISOString() })).toBeNull();
  });
  test.each<[string, object, (string | null)?]>([
    ['no deposit address', {}, null],
    ['a shielded deposit address', {}, 'u1synthetic'],
    ['a dry quote', { dry: true }],
    ['another recipient', { recipient: terms.payee }],
    ['another amount', { amount: '1' }],
    ['another swap type', { swapType: 'EXACT_INPUT' }],
    ['another origin', { originAsset: 'nep141:x' }],
    ['another destination', { destinationAsset: 'nep141:x' }],
    ['a deadline after the expiry', { deadline: new Date(NOW + 7_201_000).toISOString() }],
    ['a deadline that cannot be read', { deadline: 'soon' }],
  ])('names %s', (_name, over, depositAddress = T1) => {
    expect(check(over, depositAddress)).toBeTypeOf('string');
  });
});

describe('the EVM wallet that settles', () => {
  test('its own error and code are found behind the wrappers of viem', () => {
    const inner = Object.assign(new Error('no'), { code: 5000 });
    const wrapped = new BaseError('outer', { cause: new UserRejectedRequestError(inner) });
    expect(rules.evmWalletError(wrapped)).toBe(inner);
    expect(rules.evmWalletCode(wrapped)).toBe(5000);
    expect(rules.evmWalletCode(Object.assign(new Error('no'), { code: 4001 }))).toBe(4001);
    expect(rules.evmWalletCode(new BaseError('its own words'))).toBeNull();
    const trap = Object.defineProperty({}, 'code', { get: () => { throw new Error('trap'); } });
    for (const e of [undefined, null, 'x', {}, { code: '4001' }, trap]) expect(rules.evmWalletCode(e)).toBeNull();
  });
  test('P1 no text of it holds a balance or an address, wherever it comes from', async () => {
    const told = 'insufficient funds: have 271828182845904, use u1synthetic0address';
    const inner = Object.assign(new Error(told), { code: -32000 });
    const texts = [rules.evmWalletReason(inner), rules.evmWalletReason(new BaseError('outer', { cause: inner }))];
    for (const switchChain of [async () => { throw inner; }, async () => { throw { code: 4902, message: told }; }]) {
      texts.push(await rules.ensureChain({ switchChain, addChain: async () => { throw inner; } }).then(() => '', (e: Error) => e.message));
    }
    try { rules.evmHashFromAnswer(told); } catch (e) { texts.push((e as Error).message); }
    expect(texts).toHaveLength(5);
    for (const t of texts) expect(t).not.toMatch(/271828|synthetic/);
    expect(texts[0]).toContain('insufficient funds: have');
    expect(rules.evmWalletReason(new rules.AppError('the chain id is 97'))).toBe('the chain id is 97');
  });
  test('evmHashFromAnswer takes a hash and nothing else', () => {
    expect(rules.evmHashFromAnswer(`0x${'CD'.repeat(32)}`)).toBe(HASH);
    for (const v of ['cd'.repeat(32), `${HASH}0`, ` ${HASH}`, `0X${'cd'.repeat(32)}`, null, undefined, {}, { hash: HASH }]) expect(() => rules.evmHashFromAnswer(v)).toThrow(rules.AppError);
  });

  const receipt = (over: object = {}): rules.ReceiptLike => ({ status: 'success', transactionHash: HASH, blockNumber: 1n, logs: [], ...over });
  const failure = async (wait: Parameters<typeof rules.confirmTx>[0]): Promise<rules.TxFailed> => {
    const e: unknown = await rules.confirmTx(wait, HASH).catch((x: unknown) => x);
    if (!(e instanceof rules.TxFailed)) throw new Error('it did not fail');
    return e;
  };
  test('confirmTx follows a new price and returns what was mined', async () => {
    const mined = `0x${'ef'.repeat(32)}` as Hex;
    await expect(rules.confirmTx(async (a) => (a.onReplaced({ reason: 'repriced' }), receipt({ transactionHash: mined })), HASH)).resolves.toMatchObject({ transactionHash: mined });
  });
  test.each(['cancelled', 'replaced'])('confirmTx: %s in the wallet is over', async (reason) => {
    const e = await failure(async (a) => (a.onReplaced({ reason: 'repriced' }), a.onReplaced({ reason }), receipt()));
    expect([e.over, e.message.includes(reason)]).toEqual([true, true]);
  });
  test('confirmTx: a revert is over, a timeout is not and names the hash', async () => {
    expect((await failure(async () => receipt({ status: 'reverted' }))).over).toBe(true);
    const late = await failure(async () => { throw new Error('timed out'); });
    expect(late.over).toBe(false);
    expect(late.message).toContain(HASH);
  });

  test('isUnknownChain finds 4902 at any depth, and ends in a circle', () => {
    expect(rules.isUnknownChain({ code: 4902 })).toBe(true);
    expect(rules.isUnknownChain({ code: -32603, data: { originalError: { code: 4902 } } })).toBe(true);
    expect(rules.isUnknownChain(new BaseError('x', { cause: Object.assign(new Error('y'), { cause: { code: 4902 } }) }))).toBe(true);
    const circle: { cause?: unknown } = {};
    circle.cause = circle;
    for (const e of [undefined, null, circle, { code: 4001 }, new Error('4902')]) expect(rules.isUnknownChain(e)).toBe(false);
  });
  test('ensureChain adds the chain only when the wallet does not know it, and tries once more', async () => {
    const run = async (answers: Array<unknown>, add: unknown = null) => {
      const did: string[] = [];
      const ops = {
        switchChain: async () => { did.push('switch'); const a = answers.shift(); if (a) throw a; },
        addChain: async () => { did.push('add'); if (add) throw add; },
      };
      const error = await rules.ensureChain(ops).then(() => null, (e: unknown) => e as Error);
      return { did, error };
    };
    expect(await run([null])).toEqual({ did: ['switch'], error: null });
    expect(await run([{ code: 4902 }, null])).toEqual({ did: ['switch', 'add', 'switch'], error: null });
    const refused = await run([{ code: 4001, message: 'no' }]);
    expect(refused.did).toEqual(['switch']);
    expect(refused.error).toBeInstanceOf(rules.AppError);
    expect(refused.error?.message).toContain('chain id 56');
    expect((await run([{ code: 4902 }], new Error('no'))).did).toEqual(['switch', 'add']);
    expect((await run([{ code: 4902 }, new Error('no')])).error).toBeInstanceOf(rules.AppError);
  });
});
