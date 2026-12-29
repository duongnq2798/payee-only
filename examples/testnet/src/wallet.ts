// Three throwaway wallets for BNB Smart Chain testnet. The keys stay in the home folder, outside the repository, and are never
// printed. Never send real money to these addresses.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';

/** payer: pays the bills and deploys. stranger: calls `settle` for bills that are not its own. payee: only receives. */
export type Role = 'payer' | 'stranger' | 'payee';
export type Wallets = Record<Role, PrivateKeyAccount>;

export const KEY_FILE = process.env['TESTNET_KEYS'] ?? join(homedir(), '.payeeonly-testnet', 'keys.json');

export function openWallets(create = false): Wallets {
  if (!existsSync(KEY_FILE)) {
    if (!create) throw new Error('No testnet wallets yet. Run "pnpm run wallet" first.');
    mkdirSync(dirname(KEY_FILE), { recursive: true });
    const keys = { chainId: 97, payer: generatePrivateKey(), stranger: generatePrivateKey(), payee: generatePrivateKey() };
    writeFileSync(KEY_FILE, `${JSON.stringify(keys, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  }
  const keys = JSON.parse(readFileSync(KEY_FILE, 'utf8')) as Record<Role, Hex>;
  return { payer: privateKeyToAccount(keys.payer), stranger: privateKeyToAccount(keys.stranger), payee: privateKeyToAccount(keys.payee) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const w = openWallets(true);
  console.log(`BNB Smart Chain TESTNET only (chain id 97)\n  payer    ${w.payer.address}   <- send test BNB here\n  stranger ${w.stranger.address}\n  payee    ${w.payee.address}`);
}
