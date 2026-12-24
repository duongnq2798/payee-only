// The deployment this build is for. scripts/pinned.ts reads it from contracts/deployments, vite.config.ts writes it in here.
import type { Deployment } from '@payeeonly/session';
import type { Pinned } from '../../scripts/pinned.ts';

declare const __PINNED__: Pinned;

export const DEPLOYMENT: Deployment = { factory: __PINNED__.factory, vaultImplementation: __PINNED__.vaultImplementation };

/** The transaction that put the factory on BNB Chain. Null: it is not there yet, and its address is only predicted. */
export const DEPLOYED = __PINNED__.transactionHash;
