// Which EVM wallet signs: discovery by EIP-6963 and the rule for choosing. The page never picks among several.
import { remoteText } from '@zecpay/core';

export interface Eip1193 {
  request(a: { method: string; params?: unknown }): Promise<unknown>;
}
export interface Announced {
  uuid: string;
  name: string;
  rdns: string;
  provider: Eip1193;
}
export interface WalletChoice {
  state: 'one' | 'picked' | 'choose' | 'fallback' | 'none';
  /** Null while several are announced and none is picked, and when there is no wallet at all. */
  provider: Eip1193 | null;
  /** Shown next to every EVM preview. */
  label: string;
}

/** The name of an announced wallet as the page shows it. Both parts are the wallet's own words: cut and written out. */
export const walletLabel = (w: Pick<Announced, 'name' | 'rdns'>): string => `${remoteText(w.name)} (${remoteText(w.rdns)})`;

export function chooseWallet(announced: Announced[], picked: string | null, injected: Eip1193 | undefined): WalletChoice {
  if (announced.length === 0) {
    return injected
      ? { state: 'fallback', provider: injected, label: 'window.ethereum (no wallet announced itself by EIP-6963)' }
      : { state: 'none', provider: null, label: 'no EVM wallet found' };
  }
  const w = announced.length === 1 ? announced[0] : announced.find((a) => a.uuid === picked);
  if (!w) return { state: 'choose', provider: null, label: `${announced.length} wallets announced; none picked` };
  return { state: announced.length === 1 ? 'one' : 'picked', provider: w.provider, label: walletLabel(w) };
}

/** Collect announced wallets; returns the function that stops listening. */
export function watchWallets(onList: (list: Announced[]) => void): () => void {
  const found = new Map<string, Announced>();
  const onAnnounce = (e: Event) => {
    const d = (e as CustomEvent<{ info?: { uuid?: unknown; name?: unknown; rdns?: unknown }; provider?: Eip1193 }>).detail;
    const { uuid, name, rdns } = d?.info ?? {};
    if (typeof uuid !== 'string' || typeof name !== 'string' || typeof rdns !== 'string' || typeof d?.provider?.request !== 'function') return;
    found.set(uuid, { uuid, name, rdns, provider: d.provider });
    onList([...found.values()]);
  };
  window.addEventListener('eip6963:announceProvider', onAnnounce);
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  return () => window.removeEventListener('eip6963:announceProvider', onAnnounce);
}
