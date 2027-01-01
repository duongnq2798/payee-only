// Try it without money: pays one order on a LOCAL anvil fork of BNB Chain. Usage: node try-local.ts <order id>
import { BNB_CHAIN_ID, USDT_BNB, USDT_DECIMALS, decodePayLink, invoiceAddress } from '@zecpay/core';
import { createTestClient, encodeAbiParameters, erc20Abi, http, keccak256, parseUnits, publicActions, toHex, walletActions, type Hex } from 'viem';
import deployment from '../../contracts/deployments/56.json' with { type: 'json' };
import { anvilNode } from './local.ts';
import { payLink, readPayment, settleCall } from './payee-only.ts';
import { loadOrders, ordersFileFrom } from './shop.ts';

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
const { factory, vaultImplementation } = deployment as { factory: Hex; vaultImplementation: Hex };
if ((await node.getChainId()) !== BNB_CHAIN_ID || !(await node.getCode({ address: USDT_BNB })) || !(await node.getCode({ address: factory }))) {
  refuse('the node is not a fork of BNB Chain: start anvil with --fork-url');
}

const order = loadOrders(ordersFileFrom(process.env, true)).find((o) => o.id === process.argv[2]);
if (!order) refuse('no such order. Usage: node try-local.ts <order id>');
const { payment } = order;
say(`${version.split('/')[0]} on ${hostname}: ${payment.reference}, ${payment.amount} USDT`);

/** As the shop reads it. */
async function read() {
  const reading = await readPayment(payment, { freshFor: 0, nodes: anvilNode(rpc) });
  if (reading.reason) refuse(reading.reason);
  return reading.state;
}

// An account the development node has unlocked. No key is used here.
const [account] = await node.getAddresses();
if (!account) refuse('the node has no unlocked account');

const before = await read();
if (before === 'paid' || before === 'overpaid') {
  say(`the record already says ${before}: nothing to do`);
} else {
  const vault = invoiceAddress(decodePayLink(payLink(payment), { factory, vaultImplementation }), { factory, vaultImplementation });
  const amount = parseUnits(payment.amount, USDT_DECIMALS);
  // USDT on BNB Chain keeps its balances in the mapping at storage slot 1.
  const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [vault, 1n]));
  await node.setStorageAt({ address: USDT_BNB, index: slot, value: toHex(amount, { size: 32 }) });
  const balance = await node.readContract({ address: USDT_BNB, abi: erc20Abi, functionName: 'balanceOf', args: [vault] });
  if (balance !== amount) refuse('the storage write did not give the request address its USDT');
  say(`gave the request address ${vault} the USDT by a storage write`);
  say(`the shop now reads: ${await read()}`);

  const { to, data } = settleCall(payment);
  const hash = await node.sendTransaction({ account, chain: null, to, data });
  const receipt = await node.waitForTransactionReceipt({ hash, timeout: 30_000 }); // a stale fork may never mine it
  if (receipt.status !== 'success') refuse(`transaction ${hash} reverted`);
  say(`settle mined in local block ${receipt.blockNumber}`);
  const after = await read();
  say(`the shop now reads: ${after}. Reload the order page.`);
  if (after !== 'paid') process.exit(1);
}
