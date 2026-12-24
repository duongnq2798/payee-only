import { describe, expect, test } from 'vitest';
import { pinned } from '../../scripts/pinned.ts';
import { inFolder } from './folder.ts';

const FACTORY = '0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97';
const VAULT = '0x9A2aBf43351Ef70c130A7a73EDa0a242dA5E69E4';
const OTHER = '0xb0Ea289C81Dd4037Fb63Fd89324d11491297829d';
const predicted = { chainId: 56, factory: FACTORY, vaultImplementation: VAULT };
const deployed = { ...predicted, transactionHash: `0x${'ab'.repeat(32)}`, blockNumber: 1 };

/** The answer for a folder with these files, or what is said instead. */
const from = (files: { 'predicted.json'?: object; '56.json'?: object }): Promise<unknown> =>
  inFolder(Object.fromEntries(Object.entries(files).map(([name, content]) => [name, JSON.stringify(content)])), (folder) => {
    try {
      return pinned(folder);
    } catch (e) {
      return (e as Error).message;
    }
  });

describe('the deployment that a build is for', () => {
  test('is the predicted one, without a transaction, until there is one', async () => {
    expect(await from({ 'predicted.json': predicted })).toEqual({ factory: FACTORY, vaultImplementation: VAULT, transactionHash: null });
  });
  test('is the real one after that, however its addresses are written', async () => {
    const expected = { factory: FACTORY, vaultImplementation: VAULT, transactionHash: deployed.transactionHash };
    expect(await from({ 'predicted.json': predicted, '56.json': deployed })).toEqual(expected);
    expect(await from({ 'predicted.json': predicted, '56.json': { ...deployed, factory: FACTORY.toLowerCase(), vaultImplementation: VAULT.toLowerCase() } })).toEqual(expected);
  });
  test.each([
    ['another factory', { ...deployed, factory: OTHER }, `names the factory ${OTHER}, predicted.json ${FACTORY}`],
    ['another vault implementation', { ...deployed, vaultImplementation: OTHER }, `names the vault implementation ${OTHER}, predicted.json ${VAULT}`],
    ['the two in each other\'s place', { ...deployed, factory: VAULT, vaultImplementation: FACTORY }, `names the factory ${VAULT}`],
    ['another chain', { ...deployed, chainId: 97 }, '56.json is not a deployment for chain id 56'],
    ['an address with a mistake in it', { ...deployed, vaultImplementation: VAULT.replace('9A2a', '9A2A') }, '56.json is not a deployment for chain id 56'],
    ['no transaction', { ...deployed, transactionHash: undefined }, 'names no transaction'],
  ])('is refused with %s', async (_, file, says) => expect(await from({ 'predicted.json': predicted, '56.json': file })).toContain(says));
});
