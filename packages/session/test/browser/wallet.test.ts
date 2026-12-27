import { NoirZcashWalletAdapter, type NoirZcashProvider } from '@rhea-finance/zcash-wallet-adapter/noir-wallet';
import { describe, expect, it, test } from 'vitest';
import { payerPorts } from '../../src/browser/payer.js';
import { noirWallet } from '../../src/browser/wallet.js';
import { askToSend, type SendAnswer } from '../../src/pay/wallet-answers.js';
import { NOIR_DECLINED, releasesSendLock } from '../../src/rules.js';
import { settled } from '../clock.js';
import { TXID, deposit } from '../pay/world.js';
import { fakeWindow } from './fakes.js';

const ACCOUNT = { transparent: 't1-of-the-payer', shielded: 'u1ofthepayer' };
type Asked = { method: string; params?: readonly unknown[] };

function setUp(answers: Record<string, () => unknown>) {
  const asked: Asked[] = [];
  const handlers = new Map<string, (...a: unknown[]) => void>();
  const provider = {
    async request(a: Asked) {
      asked.push(a);
      return answers[a.method]?.();
    },
    on: (e: string, h: (...a: unknown[]) => void) => void handlers.set(e, h),
  };
  const wallet = noirWallet(new NoirZcashWalletAdapter({ provider: provider as unknown as NoirZcashProvider }));
  return { wallet, asked, methods: () => asked.map((a) => a.method), tell: (e: string, p: unknown) => handlers.get(e)?.(p) };
}

describe('the account', () => {
  it('M8 is asked from the wallet each time, with the question that opens no window', async () => {
    let now = ACCOUNT;
    const { wallet, methods } = setUp({ zcash_getAccounts: () => now });
    expect(await wallet.account()).toEqual({ chainId: 'zcash:mainnet', ...ACCOUNT });
    now = { ...ACCOUNT, transparent: 't1-another' };
    expect((await wallet.account())?.transparent).toBe('t1-another');
    expect(methods()).toEqual(['zcash_getAccounts', 'zcash_getAccounts']);
  });
  it('M8 is null when the wallet is locked or the site is not connected, and any other error is thrown', async () => {
    expect(await setUp({ zcash_getAccounts: () => null }).wallet.account()).toBeNull();
    const broken = setUp({ zcash_getAccounts: () => { throw Object.assign(new Error('busy'), { code: -32603 }); } });
    await expect(broken.wallet.account()).rejects.toThrow('busy');
  });
  it('is not lost when it is asked while the connect window is open', async () => {
    let approve = (_: unknown): void => {};
    const { wallet } = setUp({ zcash_requestAccounts: () => new Promise((r) => (approve = r)), zcash_getAccounts: () => ACCOUNT });
    const connecting = wallet.connect();
    const account = wallet.account();
    await settled();
    approve(ACCOUNT);
    expect(await connecting).toMatchObject(ACCOUNT);
    expect(await account).toMatchObject(ACCOUNT);
  });
  it('is asked once more when a change of the account overtakes the question', async () => {
    const waiting: Array<(v: unknown) => void> = [];
    let hold = false;
    const { wallet, tell } = setUp({ zcash_getAccounts: () => (hold ? new Promise((r) => waiting.push(r)) : ACCOUNT) });
    await wallet.account();
    hold = true;
    const account = wallet.account();
    await settled();
    hold = false;
    tell('accountsChanged', ACCOUNT);
    await settled();
    for (const w of waiting) w(ACCOUNT);
    expect(await account).toMatchObject(ACCOUNT);
  });
  it('an approved connection counts although the wallet said null meanwhile (2.3.1: unlocked with another account selected)', async () => {
    let approve = (_: unknown): void => {};
    let now: unknown = ACCOUNT;
    const { wallet, methods, tell } = setUp({ zcash_requestAccounts: () => new Promise((r) => (approve = r)), zcash_getAccounts: () => now });
    await wallet.account();
    for (const [after, connected] of [[ACCOUNT, true], [null, false]] as const) {
      const connecting = wallet.connect().then(() => true, () => false);
      await settled();
      tell('accountsChanged', null);
      now = after;
      approve(ACCOUNT);
      expect(await connecting).toBe(connected);
    }
    expect(methods()).toEqual(['zcash_getAccounts', 'zcash_requestAccounts', 'zcash_getAccounts', 'zcash_requestAccounts', 'zcash_getAccounts']);
  });
  it('connect opens the window every time, and a decline is thrown', async () => {
    const { wallet, methods } = setUp({ zcash_requestAccounts: () => ACCOUNT });
    await wallet.connect();
    await wallet.connect();
    expect(methods()).toEqual(['zcash_requestAccounts', 'zcash_requestAccounts']);
    const declined = setUp({ zcash_requestAccounts: () => { throw Object.assign(new Error('declined'), { code: 4001 }); } });
    await expect(declined.wallet.connect()).rejects.toThrow('declined');
  });
});

describe('the payment', () => {
  it('M4 maximum and send name shielded funds, and send carries no memo', async () => {
    const { wallet, asked } = setUp({ zcash_sendTransaction: () => 'raw answer', zcash_getMaxTransfer: () => ({ maxAmount: '1' }) });
    expect(await wallet.send({ to: 't1x', amount: '0.5' })).toBe('raw answer');
    expect(await wallet.maximum('t1x')).toEqual({ maxAmount: '1' });
    expect(asked).toEqual([
      { method: 'zcash_sendTransaction', params: [{ to: 't1x', amount: '0.5', fundingSource: 'shielded' }] },
      { method: 'zcash_getMaxTransfer', params: [{ to: 't1x', fundingSource: 'shielded' }] },
    ]);
  });
  it('M2 a decline of Noir Wallet 2.3.0 comes through the adapter with its code and its text', async () => {
    const { wallet } = setUp({ zcash_sendTransaction: () => { throw Object.assign(new Error(NOIR_DECLINED), { code: -32603 }); } });
    const e: unknown = await wallet.send({ to: 't1x', amount: '0.5' }).catch((x: unknown) => x);
    expect(releasesSendLock(e)).toBe(true);
  });
});

it('tells about a changed account, a changed network and a disconnect, until it is stopped', async () => {
  const { wallet, tell } = setUp({ zcash_getAccounts: () => ACCOUNT });
  let told = 0;
  const stop = wallet.onChange(() => told++);
  await wallet.account();
  tell('accountsChanged', ACCOUNT);
  await settled();
  expect(told).toBe(1);
  tell('chainChanged', { network: 'testnet' });
  expect(told).toBe(2);
  expect((await wallet.account())?.chainId).toBe('zcash:testnet');
  tell('disconnect', undefined);
  expect(told).toBe(3);
  stop();
  tell('chainChanged', { network: 'mainnet' });
  expect(told).toBe(3);
});

it('finds the wallet when it arrives late, and says so when there is none', async () => {
  const win = fakeWindow();
  const late = noirWallet(new NoirZcashWalletAdapter({ window: win })).detect();
  Object.assign(win, { noirwallet: { isNoirWallet: true, zcash: { request: async () => null, on: () => {} } } });
  win.fire('noirwallet#initialized');
  expect(await late).toBe(true);
  const empty = fakeWindow();
  const none = noirWallet(new NoirZcashWalletAdapter({ window: empty })).detect();
  empty.fire('noirwallet#initialized');
  expect(await none).toBe(false);
});

it('tells its version once it is there, and asks the wallet nothing for it', async () => {
  const win = fakeWindow();
  const { wallet } = payerPorts(win);
  expect(wallet.version()).toBeUndefined();
  let asked = 0;
  Object.assign(win, { noirwallet: { isNoirWallet: true, version: '2.3.0', zcash: { request: async () => (asked++, null), on: () => {} } } });
  expect(await wallet.detect()).toBe(true);
  expect([wallet.version(), asked]).toEqual(['2.3.0', 0]);
});

// ---- Whatever the wallet answers, one press is one request ----

const fails = (code: number, message: string) => () => {
  throw Object.assign(new Error(message), { code });
};

/** What the wallet answers, and what that means. Null: only that it is no decline. */
const ANSWERS: ReadonlyArray<readonly [string, () => unknown, SendAnswer['at'] | null]> = [
  ['an id', () => TXID, 'txid'],
  ['the decline of Noir Wallet 2.3.0', fails(-32603, 'User rejected the transaction'), 'declined'],
  ['the standard decline', fails(4001, 'no'), 'declined'],
  ['a decline inside a longer text', fails(-32603, 'Broadcast failed after: User rejected the transaction'), 'open'],
  ['the end of the five minutes', fails(4900, 'Request timed out'), 'open'],
  ['not connected', fails(4100, 'Unauthorized'), 'open'],
  ['a method it does not know', fails(-32601, 'Unknown method'), 'open'],
  ['nothing', () => undefined, 'open'],
  ['an object around an id', () => ({ txid: TXID }), null],
  ['a text that is no id', () => 'ok', 'open'],
];

test.each(ANSWERS)('M1 M2 the wallet answers with %s: it was asked once, for the exact payment, and only a clear decline ends it', async (_name, answer, outcome) => {
  const { wallet, asked } = setUp({ zcash_getAccounts: () => ACCOUNT, zcash_sendTransaction: answer });
  await wallet.account();
  const got = await askToSend(() => wallet.send({ to: deposit(1), amount: '0.05' }));
  expect(asked.filter((a) => a.method !== 'zcash_getAccounts')).toEqual([{ method: 'zcash_sendTransaction', params: [{ to: deposit(1), amount: '0.05', fundingSource: 'shielded' }] }]);
  // An object around an id may be read or not. It must never count as a decline.
  if (outcome) expect(got.at).toBe(outcome);
  else expect(got.at).not.toBe('declined');
});

describe('M12 the adapter speaks to the wallet by itself', () => {
  // Noir Wallet 2.3.0 tells the page its account after every unlock (github.com/NoirWallet/noir-wallet, tag v2.3.0).
  test('nothing else reaches the wallet while it has the payment, and the question of the adapter follows the answer', async () => {
    let answer = (_: unknown): void => {};
    const { wallet, methods, tell } = setUp({ zcash_getAccounts: () => ACCOUNT, zcash_sendTransaction: () => new Promise((r) => (answer = r)) });
    let changes = 0;
    wallet.onChange(() => changes++);
    await wallet.account();
    const sending = wallet.send({ to: deposit(1), amount: '0.05' });
    await settled();
    tell('accountsChanged', ACCOUNT);
    await settled();
    expect(methods()).toEqual(['zcash_getAccounts', 'zcash_sendTransaction']);
    answer(TXID);
    expect(await sending).toBe(TXID);
    await settled();
    expect(methods()).toEqual(['zcash_getAccounts', 'zcash_sendTransaction', 'zcash_getAccounts', 'zcash_getPublicKey']);
    expect(changes).toBe(1);
  });
  test('the same after a payment that failed', async () => {
    const { wallet, methods, tell } = setUp({ zcash_getAccounts: () => ACCOUNT, zcash_sendTransaction: fails(-32603, 'no') });
    await wallet.account();
    await wallet.send({ to: deposit(1), amount: '0.05' }).catch(() => null);
    tell('accountsChanged', ACCOUNT);
    await settled();
    expect(methods().slice(2)).toEqual(['zcash_getAccounts', 'zcash_getPublicKey']);
  });
});

describe('to sign and to shield', () => {
  it('signs with the current transparent address, and shields with the method of the wallet', async () => {
    const { wallet, asked } = setUp({ zcash_signMessage: () => ({ signature: 'ab', pubkey: '02', address: 't1', signingMode: 'current' }), zcash_shieldFunds: () => TXID });
    expect(await wallet.sign('a text')).toMatchObject({ signature: 'ab' });
    expect(await wallet.shield()).toBe(TXID);
    expect(asked).toEqual([{ method: 'zcash_signMessage', params: ['a text', { signingMode: 'current' }] }, { method: 'zcash_shieldFunds' }]);
  });
  it('M12 the questions of the adapter itself wait until the window is answered', async () => {
    for (const [method, ask] of [['zcash_signMessage', 'sign'], ['zcash_shieldFunds', 'shield']] as const) {
      let answer = (_: unknown): void => {};
      const { wallet, methods, tell } = setUp({ zcash_getAccounts: () => ACCOUNT, [method]: () => new Promise((r) => (answer = r)) });
      await wallet.account();
      const asked = ask === 'sign' ? wallet.sign('a text') : wallet.shield();
      await settled();
      tell('accountsChanged', ACCOUNT);
      await settled();
      expect(methods()).toEqual(['zcash_getAccounts', method]);
      answer(ask === 'sign' ? { signature: 'ab' } : TXID);
      await asked;
      await settled();
      expect(methods().length).toBeGreaterThan(2);
    }
  });
});
