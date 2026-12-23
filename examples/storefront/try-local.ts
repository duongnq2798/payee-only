// Try it without money: pays one order on a LOCAL anvil fork of BNB Chain. Usage: node try-local.ts <order id>
import { readFileSync } from 'node:fs';
import { BNB_CHAIN_ID, CREATE2_DEPLOYER, FACTORY_DEPLOY_SALT, USDT_BNB, USDT_DECIMALS, invoiceAddress, invoiceFactoryAbi, toContractTerms } from '@zecpay/core';
import { concat, createTestClient, encodeAbiParameters, erc20Abi, formatUnits, getContractAddress, http, keccak256, publicActions, toHex, walletActions, type Hex } from 'viem';
import { loadDeployment, loadOrders, ordersFileFrom, readState } from './shop.ts';

const say = (text: string): void => console.log(`[local chain, no real money] ${text}`);
function refuse(reason: string): never {
  console.error(`refused: ${reason}`);
  process.exit(1);
}

const rpc = process.env.RPC_URL || 'http://127.0.0.1:8545';
const { hostname } = new URL(rpc);
// Checked before anything is sent: this script writes to the chain it talks to.
if (hostname !== '127.0.0.1' && hostname !== 'localhost') refuse('RPC_URL must be on 127.0.0.1 or localhost');
const node = createTestClient({ mode: 'anvil', transport: http(rpc) }).extend(publicActions).extend(walletActions);
const version = String(await node.request({ method: 'web3_clientVersion' } as never));
if (!version.startsWith('anvil/')) refuse('the node is not anvil, a development node');
if ((await node.getChainId()) !== BNB_CHAIN_ID || !(await node.getCode({ address: USDT_BNB }))) {
  refuse('the node is not a fork of BNB Chain: start anvil with --fork-url');
}

const order = loadOrders(ordersFileFrom(process.env, true)).find((o) => o.id === process.argv[2]);
if (!order) refuse('no such order. Usage: node try-local.ts <order id>');
const { factory, vaultImplementation } = loadDeployment(process.env.DEPLOYMENT);
say(`${version.split('/')[0]} on ${hostname}: ${order.terms.reference}, ${formatUnits(order.terms.amount, USDT_DECIMALS)} USDT`);

// Accounts the development node has unlocked. No key is used here.
const [account] = await node.getAddresses();
if (!account) refuse('the node has no unlocked account');
async function mined(hash: Hex): Promise<bigint> {
  const receipt = await node.waitForTransactionReceipt({ hash, timeout: 30_000 }); // a stale fork may never mine it
  if (receipt.status !== 'success') refuse(`transaction ${hash} reverted`);
  return receipt.blockNumber;
}

if (await node.getCode({ address: factory })) {
  say(`factory already at ${factory}`);
} else {
  const artifact = new URL('../../contracts/out/InvoiceFactory.sol/InvoiceFactory.json', import.meta.url);
  const bytecode: Hex = JSON.parse(readFileSync(artifact, 'utf8')).bytecode.object; // made by `forge build` in contracts/
  const address = getContractAddress({ opcode: 'CREATE2', from: CREATE2_DEPLOYER, salt: FACTORY_DEPLOY_SALT, bytecode });
  if (address.toLowerCase() !== factory.toLowerCase()) refuse('this build of the factory does not have the pinned address');
  await mined(await node.sendTransaction({ account, chain: null, to: CREATE2_DEPLOYER, data: concat([FACTORY_DEPLOY_SALT, bytecode]) }));
  say(`factory deployed at its predicted address ${factory}`);
}

const { state } = await readState(node, factory, order.terms);
if (state === 'Paid' || state === 'Overpaid') {
  say(`the record already says ${state}: nothing to do`);
} else {
  const vault = invoiceAddress(order.terms, { factory, vaultImplementation });
  // USDT on BNB Chain keeps its balances in the mapping at storage slot 1.
  const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [vault, 1n]));
  await node.setStorageAt({ address: USDT_BNB, index: slot, value: toHex(order.terms.amount, { size: 32 }) });
  const balance = await node.readContract({ address: USDT_BNB, abi: erc20Abi, functionName: 'balanceOf', args: [vault] });
  if (balance !== order.terms.amount) refuse('the storage write did not give the request address its USDT');
  say(`gave the request address ${vault} the USDT by a storage write`);

  const hash = await node.writeContract({
    account, chain: null, address: factory, abi: invoiceFactoryAbi, functionName: 'settle', args: [toContractTerms(order.terms)],
  });
  say(`settle mined in local block ${await mined(hash)}`);
  const { state: after } = await readState(node, factory, order.terms);
  say(`the contract record now says: ${after}. Reload the order page.`);
  if (after !== 'Paid') process.exit(1);
}
