import type { Address, Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { announcedProviders, evmWallets, type Eip1193 } from '../../src/browser/evm.js';
import { evmWalletCode } from '../../src/rules.js';
import { fakeWindow, type FakeWindow } from './fakes.js';

const ACCOUNT = '0x5151515151515151515151515151515151515151' as Address;
const OTHER = '0x5252525252525252525252525252525252525252' as Address;
const TX = { to: OTHER, data: '0x1234' as Hex };
const HASH: Hex = `0x${'ab'.repeat(32)}`;
const failure = (code: number, message = 'simulated') => () => { throw Object.assign(new Error(message), { code }); };

function provider(answers: Record<string, () => unknown> = {}) {
  const asked: Array<{ method: string; params?: unknown }> = [];
  const usual: Record<string, () => unknown> = {
    eth_chainId: () => '0x38', eth_accounts: () => [ACCOUNT], eth_requestAccounts: () => [ACCOUNT], wallet_switchEthereumChain: () => null, eth_sendTransaction: () => HASH, ...answers,
  };
  const p: Eip1193 = {
    async request(a) {
      asked.push(a);
      return usual[a.method]?.();
    },
  };
  return { p, asked, times: (method: string) => asked.filter((a) => a.method === method).length };
}
const announce = (win: FakeWindow, uuid: string, p: unknown, name = `Wallet ${uuid}`) => win.fire('eip6963:announceProvider', { detail: { info: { uuid, name, rdns: 'org.example' }, provider: p } });

function one(answers: Record<string, () => unknown> = {}) {
  const w = provider(answers);
  const evm = evmWallets(announcedProviders(fakeWindow({ ethereum: w.p })));
  let asked = 0;
  const send = () => evm.send({ id: 'injected', account: ACCOUNT, tx: TX, asked: () => asked++ });
  return { ...w, evm, send, handedOver: () => asked };
}

describe('discovery', () => {
  it('asks the wallets to announce themselves, and lists each once with its name written out', () => {
    const win = fakeWindow();
    win.addEventListener('eip6963:requestProvider', () => announce(win, 'a', provider().p, 'Wal\u202Elet'));
    const evm = evmWallets(announcedProviders(win));
    expect(evm.list()).toEqual([{ id: 'a', label: 'Wal\\u202Elet (org.example)' }]);
  });
  it('tells about a late wallet, keeps the first provider of an id, and drops what is no announcement', async () => {
    const win = fakeWindow({ ethereum: provider().p });
    const evm = evmWallets(announcedProviders(win));
    let told = 0;
    const stop = evm.onChange(() => told++);
    expect(evm.list().map((w) => w.id)).toEqual(['injected']);
    const first = provider();
    const second = provider();
    announce(win, 'a', first.p);
    announce(win, 'a', second.p);
    announce(win, 'b', {});
    win.fire('eip6963:announceProvider', { detail: null });
    expect(told).toBe(1);
    expect(evm.list().map((w) => w.id)).toEqual(['a']);
    await evm.prepare('a');
    expect(second.asked).toEqual([]);
    stop();
    announce(win, 'c', first.p);
    expect(told).toBe(1);
  });
  it('is empty without any wallet, and an unknown id opens nothing', async () => {
    const evm = evmWallets(announcedProviders(fakeWindow()));
    expect(evm.list()).toEqual([]);
    await expect(evm.prepare('gone')).rejects.toThrow('nothing was sent');
  });
});

describe('one transaction', () => {
  it('goes out with value 0 and gives its checked hash', async () => {
    const w = one({ eth_sendTransaction: () => HASH.toUpperCase().replace('0X', '0x') });
    expect(await w.evm.prepare('injected')).toBe(ACCOUNT);
    expect(await w.send()).toBe(HASH);
    expect(w.handedOver()).toBe(1);
    const sent = w.asked.find((a) => a.method === 'eth_sendTransaction');
    expect(sent?.params).toMatchObject([{ from: ACCOUNT, to: OTHER, data: '0x1234', value: '0x0' }]);
  });
  it('is not handed over on another chain or for another account', async () => {
    const chain = one({ eth_chainId: () => '0x1' });
    await expect(chain.send()).rejects.toThrow('nothing was sent');
    await expect(chain.evm.prepare('injected')).rejects.toThrow('chain id 1');
    const account = one({ eth_accounts: () => [OTHER] });
    await expect(account.send()).rejects.toThrow('nothing was sent');
    for (const w of [chain, account]) expect([w.handedOver(), w.times('eth_sendTransaction')]).toEqual([0, 0]);
  });
  it.each([-32603, -32601, -32602, -32000, 4001])('opens one window only when the wallet fails with %i', async (code) => {
    const w = one({ eth_sendTransaction: failure(code) });
    const e: unknown = await w.send().catch((x: unknown) => x);
    expect(evmWalletCode(e)).toBe(code);
    expect([w.times('eth_sendTransaction'), w.times('wallet_sendTransaction'), w.handedOver()]).toEqual([1, 0, 1]);
  });
  it('T1 throws for an answer that is no hash, after the hand-over', async () => {
    const w = one({ eth_sendTransaction: () => 'done' });
    await expect(w.send()).rejects.toThrow('not a transaction hash');
    expect(w.handedOver()).toBe(1);
  });
  it.each(['eth_requestAccounts', 'wallet_switchEthereumChain'])('does not repeat a failed %s: each can be a window', async (method) => {
    const w = one({ [method]: failure(-32603) });
    await expect(w.evm.prepare('injected')).rejects.toThrow();
    expect([w.times(method), w.times('eth_sendTransaction')]).toEqual([1, 0]);
  });
  it('adds BNB Chain to a wallet that does not know it', async () => {
    let known = false;
    const w = one({
      wallet_switchEthereumChain: () => (known ? null : failure(4902)()),
      wallet_addEthereumChain: () => ((known = true), null),
    });
    expect(await w.evm.prepare('injected')).toBe(ACCOUNT);
    expect(w.times('wallet_switchEthereumChain')).toBe(2);
  });
});
