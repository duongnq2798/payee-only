// The pinned deployment (contracts/deployments). Never taken from a link: a link that brought its own factory could
// point the checks at a contract of its sender. A test compares these with the deployment file.
import type { Address } from 'viem';

export const DEPLOYMENT: { factory: Address; vaultImplementation: Address } = {
  factory: '0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97',
  vaultImplementation: '0x9A2aBf43351Ef70c130A7a73EDa0a242dA5E69E4',
};
