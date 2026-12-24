// The deployment the app is built for (docs/SPEC.md section 4): never from a link, never from the network.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAddress, isAddressEqual, isHash, type Address, type Hash } from 'viem';

export interface Pinned {
  factory: Address;
  vaultImplementation: Address;
  /** The deployment transaction. Null as long as the contract is only predicted. */
  transactionHash: Hash | null;
}

const DEPLOYMENTS = resolve(dirname(fileURLToPath(import.meta.url)), '../../../contracts/deployments');

function read(folder: string, file: string): Pinned {
  const d = JSON.parse(readFileSync(resolve(folder, file), 'utf8')) as Pinned & { chainId: unknown };
  if (d.chainId !== 56 || !isAddress(d.factory) || !isAddress(d.vaultImplementation)) throw new Error(`contracts/deployments/${file} is not a deployment for chain id 56`);
  return d;
}

/**
 * The address of every request is computed from these two. A wrong one would send money to an address that nobody can
 * settle, and nothing in the app would notice: so what was deployed has to be what was predicted.
 */
export function pinned(folder = DEPLOYMENTS): Pinned {
  const { factory, vaultImplementation } = read(folder, 'predicted.json');
  if (!existsSync(resolve(folder, '56.json'))) return { factory, vaultImplementation, transactionHash: null };
  const deployed = read(folder, '56.json');
  if (!isAddressEqual(deployed.factory, factory)) throw new Error(`contracts/deployments/56.json names the factory ${deployed.factory}, predicted.json ${factory}`);
  if (!isAddressEqual(deployed.vaultImplementation, vaultImplementation)) throw new Error(`contracts/deployments/56.json names the vault implementation ${deployed.vaultImplementation}, predicted.json ${vaultImplementation}`);
  if (!isHash(deployed.transactionHash as Hash)) throw new Error('contracts/deployments/56.json names no transaction');
  return { factory, vaultImplementation, transactionHash: deployed.transactionHash };
}
