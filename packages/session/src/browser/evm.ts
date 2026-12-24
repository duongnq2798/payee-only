// The wallet that signs `settle` on BNB Chain: discovery by EIP-6963, and one checked transaction per press.
import { BNB_CHAIN_ID, remoteText } from '@zecpay/core';
import { createClient, custom, isAddressEqual } from 'viem';
import { addChain, getAddresses, getChainId, requestAddresses, sendTransaction, switchChain } from 'viem/actions';
import { bsc } from 'viem/chains';
import type { EvmWalletInfo, EvmWallets, Stop } from '../ports.js';
import { AppError, ensureChain, evmHashFromAnswer } from '../rules.js';

export interface Eip1193 {
  request(a: { method: string; params?: unknown }): Promise<unknown>;
}
/** Where the providers come from: the window of a browser, or the simulation. */
export interface EvmProviders {
  list(): EvmWalletInfo[];
  onChange(listener: () => void): Stop;
  find(id: string): Eip1193 | null;
}

const INJECTED = 'injected';
const isProvider = (v: unknown): v is Eip1193 => typeof (v as { request?: unknown } | null | undefined)?.request === 'function';

/** Listens from the first question on, for as long as the page lives: a wallet may announce itself late. */
export function announcedProviders(win: Window): EvmProviders {
  const found = new Map<string, EvmWalletInfo & { provider: Eip1193 }>();
  const listeners = new Set<() => void>();
  let listening = false;
  const onAnnounce = (e: Event): void => {
    const d = (e as CustomEvent<{ info?: { uuid?: unknown; name?: unknown; rdns?: unknown }; provider?: unknown } | null>).detail;
    const { uuid, name, rdns } = d?.info ?? {};
    // The first announcement of an id stays: the provider behind a picked id never changes under the user.
    if (typeof uuid !== 'string' || typeof name !== 'string' || typeof rdns !== 'string' || !isProvider(d?.provider) || found.has(uuid)) return;
    found.set(uuid, { id: uuid, label: `${remoteText(name)} (${remoteText(rdns)})`, provider: d.provider });
    for (const l of [...listeners]) l();
  };
  const listen = (): void => {
    if (listening) return;
    listening = true;
    win.addEventListener('eip6963:announceProvider', onAnnounce);
    win.dispatchEvent(new Event('eip6963:requestProvider'));
  };
  const injected = (): Eip1193 | null => {
    const p: unknown = (win as { ethereum?: unknown }).ethereum;
    return isProvider(p) ? p : null;
  };
  return {
    list() {
      listen();
      if (found.size > 0) return [...found.values()].map(({ id, label }) => ({ id, label }));
      return injected() ? [{ id: INJECTED, label: 'The wallet of this browser' }] : [];
    },
    onChange(listener) {
      listen();
      const l = (): void => listener();
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    find(id) {
      listen();
      return found.get(id)?.provider ?? (id === INJECTED ? injected() : null);
    },
  };
}

export function evmWallets(providers: EvmProviders): EvmWallets {
  const providerOf = (id: string): Eip1193 => {
    const p = providers.find(id);
    if (!p) throw new AppError('the chosen wallet is not there any more; nothing was sent');
    return p;
  };
  // No retry of anything a wallet is asked: viem repeats failed requests by default.
  const clientOf = (provider: Eip1193) => createClient({ chain: bsc, transport: custom(provider, { retryCount: 0 }) });
  const assertChain = async (provider: Eip1193): Promise<void> => {
    const id = await getChainId(clientOf(provider));
    if (id !== BNB_CHAIN_ID) throw new AppError(`the wallet is on chain id ${remoteText(id)}, not ${BNB_CHAIN_ID} (BNB Chain); nothing was sent`);
  };
  return {
    list: () => providers.list(),
    onChange: (listener) => providers.onChange(listener),
    async prepare(id) {
      const provider = providerOf(id);
      const c = clientOf(provider);
      const [account] = await requestAddresses(c);
      if (!account) throw new AppError('the wallet returned no account; nothing was sent');
      await ensureChain({ switchChain: () => switchChain(c, { id: BNB_CHAIN_ID }), addChain: () => addChain(c, { chain: bsc }) });
      await assertChain(provider);
      return account;
    },
    async send({ id, account, tx, asked }) {
      const provider = providerOf(id);
      await assertChain(provider);
      const [now] = await getAddresses(clientOf(provider));
      if (!now || !isAddressEqual(now, account)) throw new AppError('the wallet is on another account now; nothing was sent');
      // viem asks for the chain id once more by itself, so the hand-over is seen at the provider. After some errors of
      // eth_sendTransaction viem asks again with wallet_sendTransaction: a second window for one press, whose answer
      // would hide that the first request may have gone out. It is refused here; viem then throws the first error.
      const watched: Eip1193 = {
        async request(a) {
          if (a.method === 'wallet_sendTransaction') throw Object.assign(new Error('not asked: one wallet window for one press'), { code: -32601 });
          if (a.method === 'eth_sendTransaction') asked();
          return provider.request(a);
        },
      };
      return evmHashFromAnswer(await sendTransaction(clientOf(watched), { account, chain: bsc, to: tx.to, data: tx.data, value: 0n }));
    },
  };
}
