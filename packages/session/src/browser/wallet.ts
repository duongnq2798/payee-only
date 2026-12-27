// Noir Wallet through its adapter (0.2.13). What each answer means is decided in src/rules.ts, not here.
import { WalletNotConnectedError, type ZcashConnection } from '@rhea-finance/zcash-wallet-adapter/core';
import type { NoirZcashWalletAdapter } from '@rhea-finance/zcash-wallet-adapter/noir-wallet';
import type { ZcashAccount, ZcashWallet } from '../ports.js';

/**
 * Noir Wallet tells the page its account after every unlock, and the adapter then asks it for the account and the public
 * key by itself. While the wallet has a question of this page before the payer, it is asked nothing else (M12): the
 * adapter's own questions wait here until that one is answered. The method is private to the adapter, so a test holds it to version 0.2.13.
 */
function askNothingWhile(deciding: () => Promise<unknown>, adapter: NoirZcashWalletAdapter): void {
  const own = adapter as unknown as { refreshConnection(revision: number): Promise<void> };
  const refresh = own.refreshConnection.bind(adapter);
  own.refreshConnection = async (revision) => {
    await deciding();
    await refresh(revision);
  };
}

export function noirWallet(adapter: NoirZcashWalletAdapter, version: () => unknown = () => null): ZcashWallet {
  let deciding: Promise<unknown> = Promise.resolve();
  askNothingWhile(() => deciding, adapter);
  const inWindow = (answer: Promise<unknown>): Promise<unknown> => {
    deciding = Promise.allSettled([deciding, answer]);
    return answer;
  };
  // The adapter answers the older of two overlapping connect calls with "not connected", also after the payer approved.
  // So they run one after the other.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(ask: () => Promise<T>): Promise<T> => {
    const next = last.then(ask);
    last = next.catch(() => undefined);
    return next;
  };
  const accountOf = (c: ZcashConnection): ZcashAccount => ({ chainId: adapter.chainId, transparent: c.transparent, shielded: c.shielded });
  const askSilently = async (triesLeft: number): Promise<ZcashAccount | null> => {
    try {
      return accountOf(await adapter.connect({ silent: true }));
    } catch (e) {
      if (!(e instanceof WalletNotConnectedError)) throw e;
      // After a real "no" of the wallet the adapter drops its connection. Still connected means that a change of the
      // account overtook this question: it is asked once more.
      return adapter.isConnected && triesLeft > 0 ? askSilently(triesLeft - 1) : null;
    }
  };
  return {
    detect: () => adapter.detect(),
    version,
    connect: () =>
      inTurn(async () => {
        try {
          return accountOf(await adapter.connect());
        } catch (e) {
          // An event of the wallet can overtake its own approval (2.3.1: unlocked with another account selected). The
          // adapter then says "not connected", so the wallet is asked once more, with the question that opens no window.
          const account = e instanceof WalletNotConnectedError ? await askSilently(1) : null;
          if (account) return account;
          throw e;
        }
      }),
    account: () => inTurn(() => askSilently(1)),
    balance: () => adapter.getBalance(),
    maximum: (to) => adapter.getMaxTransfer({ to, fundingSource: 'shielded' }),
    send: ({ to, amount }) => inWindow(adapter.signAndSendTransaction({ to, amount, fundingSource: 'shielded' })),
    // `current`: the key of the transparent address that `account()` names.
    sign: (message) => inWindow(adapter.signMessage(message, { signingMode: 'current' })),
    shield: () => inWindow(adapter.shieldFunds()),
    onChange(listener) {
      const l = (): void => listener();
      const events = ['accountChanged', 'chainChanged', 'disconnect'] as const;
      for (const e of events) adapter.on(e, l);
      return () => {
        for (const e of events) adapter.off(e, l);
      };
    },
  };
}
