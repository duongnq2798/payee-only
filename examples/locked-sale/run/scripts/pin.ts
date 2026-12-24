// Writes run/contracts.json, the code that the local page deploys, from the build of Foundry. Run `forge build` first.
// The file is committed, so the page needs no Foundry. test/Run.t.sol compares it with the sources.
import { readFileSync, writeFileSync } from 'node:fs';
import { CREATE2_DEPLOYER, USDT_BNB } from '@zecpay/core';
import { concat, encodeAbiParameters, getCreate2Address, keccak256, toBytes, type Address, type Hex } from 'viem';

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
interface Artifact {
  bytecode: { object: Hex };
  metadata: { compiler: { version: string }; settings: { evmVersion: string; optimizer: { runs: number } } };
}
const built = (name: string): Artifact => read(`../../out/${name}.sol/${name}.json`) as Artifact;

const { factory } = read('../../../../contracts/deployments/predicted.json') as { factory: Address };
const sale = built('LockedSale');
const initCode = concat([sale.bytecode.object, encodeAbiParameters([{ type: 'address' }, { type: 'address' }], [factory, USDT_BNB])]);
const saltText = 'locked-sale.v1';
const salt = keccak256(toBytes(saltText));
const { compiler, settings } = sale.metadata;
const out = {
  compiler: { solc: compiler.version, evmVersion: settings.evmVersion, optimizerRuns: settings.optimizer.runs },
  deployer: CREATE2_DEPLOYER,
  sale: { address: getCreate2Address({ from: CREATE2_DEPLOYER, salt, bytecode: initCode }), saltText, salt, factory, token: USDT_BNB, initCode },
  item: { creationCode: built('OneItem').bytecode.object },
};
writeFileSync(new URL('../contracts.json', import.meta.url), `${JSON.stringify(out, null, 2)}\n`);
console.log(`run/contracts.json: sale at ${out.sale.address}`);
