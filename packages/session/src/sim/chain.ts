// The simulated BNB Chain: a node in memory with the invoice contract, the token, Multicall3 and the sanctions oracle.
// viem and the library talk to it as to a real node. One block per second; the number of a block is its unix time.
import { BNB_CHAIN_ID, MULTICALL3, SANCTIONS_ORACLE, USDT_BNB, USDT_DECIMALS, eip1167InitCode, invoiceFactoryAbi, invoiceSettledEvent } from '@zecpay/core';
import {
  createClient, custom, decodeFunctionData, encodeAbiParameters, encodeErrorResult, encodeEventTopics, encodeFunctionResult, getContractAddress, isAddressEqual, keccak256,
  multicall3Abi, numberToHex, parseAbi, type Address, type Hex,
} from 'viem';
import { bsc } from 'viem/chains';
import { MARKET } from '../config.js';
import type { Bnb } from '../ports.js';
import { readerOf } from '../reader.js';
import { fundingOf } from './route.js';
import { bnbHash, patternedAccount, type Settled, type SettleTx, type Sim, type Transfer, type World } from './world.js';

const tokenAbi = parseAbi(['function balanceOf(address owner) view returns (uint256)', 'function decimals() view returns (uint8)', 'event Transfer(address indexed from, address indexed to, uint256 value)']);
const oracleAbi = parseAbi(['function isSanctioned(address addr) view returns (bool)']);
const BRIDGE = patternedAccount('b5');

interface ContractTerms { token: Address; payee: Address; amount: bigint; expiry: bigint; refHash: Hex }
const blockOf = (at: number): bigint => BigInt(Math.floor(at / 1000));

// ---- The invoice contract ----

/** As the contract computes it, from the struct it is given (the library computes it from the terms of a link). */
function identify(t: ContractTerms, sim: Sim): { id: Hex; vault: Address } {
  const { factory, vaultImplementation } = sim.deployment;
  const types = [{ type: 'uint256' }, { type: 'address' }, { type: 'address' }, { type: 'address' }, { type: 'uint256' }, { type: 'uint64' }, { type: 'bytes32' }] as const;
  const id = keccak256(encodeAbiParameters(types, [BigInt(BNB_CHAIN_ID), factory, t.token, t.payee, t.amount, t.expiry, t.refHash]));
  return { id, vault: getContractAddress({ opcode: 'CREATE2', from: factory, salt: id, bytecode: eip1167InitCode(vaultImplementation) }) };
}

function arrivals(w: World, now: number): Transfer[] {
  const delivered = w.deposits.flatMap((d): Transfer[] => {
    const p = d.end === 'delivered' ? fundingOf(w, d) : null;
    return p ? [{ hash: p.deliveryHash, to: d.quote.quoteRequest.recipient as Address, amount: d.quote.quote.amountOut, at: p.deliveredAt }] : [];
  });
  return [...delivered, ...w.transfers].filter((t) => t.at <= now);
}
const settledOf = (w: World): Settled[] => w.settles.flatMap((x) => x.settled);

function balanceOf(w: World, now: number, owner: Address): bigint {
  const came = arrivals(w, now).reduce((n, t) => (isAddressEqual(t.to, owner) ? n + BigInt(t.amount) : n), 0n);
  return settledOf(w).reduce((n, s) => n + (isAddressEqual(s.payee, owner) ? BigInt(s.amountSwept) : 0n) - (isAddressEqual(s.vault, owner) ? BigInt(s.amountSwept) : 0n), came);
}

function recordOf(w: World, id: Hex): { totalPaid: bigint; first: bigint; last: bigint; count: bigint } {
  const r = { totalPaid: 0n, first: 0n, last: 0n, count: 0n };
  for (const x of w.settles) {
    for (const s of x.settled) {
      if (s.invoiceId !== id) continue;
      r.totalPaid = BigInt(s.totalPaid);
      r.last = blockOf(x.at);
      if (r.count++ === 0n) r.first = r.last;
    }
  }
  return r;
}
const statusOf = (totalPaid: bigint, amount: bigint): number => (totalPaid === 0n ? 0 : totalPaid < amount ? 1 : totalPaid === amount ? 2 : 3);

type Result = { success: boolean; returnData: Hex };
const reverted = (errorName: 'InvalidTerms' | 'NothingToSettle' | 'NotRecoverable'): Result => ({ success: false, returnData: encodeErrorResult({ abi: invoiceFactoryAbi, errorName }) });

/** `tx` takes what is settled; a read passes one that is thrown away. */
function settle(sim: Sim, w: World, tx: SettleTx, t: ContractTerms): Result {
  if (t.amount === 0n) return reverted('InvalidTerms');
  const { id, vault } = identify(t, sim);
  const swept = isAddressEqual(t.token, USDT_BNB) ? balanceOf(w, tx.at, vault) : 0n;
  if (swept === 0n) return reverted('NothingToSettle');
  const before = recordOf(w, id);
  const totalPaid = before.totalPaid + swept;
  tx.settled.push({
    invoiceId: id, payee: t.payee, token: t.token, amountDue: t.amount.toString(), amountSwept: swept.toString(), totalPaid: totalPaid.toString(), status: statusOf(totalPaid, t.amount),
    expiry: t.expiry.toString(), refHash: t.refHash, vault, previousSettledBlock: before.last.toString(),
  });
  return { success: true, returnData: encodeFunctionResult({ abi: invoiceFactoryAbi, functionName: 'settle', result: swept }) };
}

function callFactory(sim: Sim, w: World, tx: SettleTx, data: Hex): Result {
  const abi = invoiceFactoryAbi;
  const c = decodeFunctionData({ abi, data });
  const ok = (returnData: Hex): Result => ({ success: true, returnData });
  switch (c.functionName) {
    case 'vaultImplementation':
      return ok(encodeFunctionResult({ abi, functionName: c.functionName, result: sim.deployment.vaultImplementation }));
    case 'invoiceId':
      return ok(encodeFunctionResult({ abi, functionName: c.functionName, result: identify(c.args[0], sim).id }));
    case 'vaultOf':
      return ok(encodeFunctionResult({ abi, functionName: c.functionName, result: identify(c.args[0], sim).vault }));
    case 'invoices': {
      const r = recordOf(w, c.args[0]);
      return ok(encodeFunctionResult({ abi, functionName: c.functionName, result: [r.totalPaid, r.first, r.last, r.count] }));
    }
    case 'statusOf': {
      const { id, vault } = identify(c.args[0], sim);
      sim.open = { address: vault, amount: c.args[0].amount };
      const { totalPaid } = recordOf(w, id);
      return ok(encodeFunctionResult({ abi, functionName: c.functionName, result: [statusOf(totalPaid, c.args[0].amount), totalPaid, balanceOf(w, tx.at, vault)] }));
    }
    case 'settle':
      return settle(sim, w, tx, c.args[0]);
    case 'recover':
      return reverted('NotRecoverable');
  }
}

// ---- Calls ----

/** What a pool answers to `observe` for now and MARKET.seconds ago, when ZEC has cost this many USDT in all that time. */
function observed(price: number): Hex {
  const tick = BigInt(Math.round(Math.log(price) / Math.log(1.0001)));
  return encodeAbiParameters([{ type: 'int56[]' }, { type: 'uint160[]' }], [[0n, tick * BigInt(MARKET.seconds)], [0n, 0n]]);
}

function call(sim: Sim, w: World, tx: SettleTx, to: Address, data: Hex): Result {
  const ok = (returnData: Hex): Result => ({ success: true, returnData });
  if (isAddressEqual(to, sim.deployment.factory) && !sim.has('no-factory')) return callFactory(sim, w, tx, data);
  if (isAddressEqual(to, SANCTIONS_ORACLE)) return ok(encodeFunctionResult({ abi: oracleAbi, functionName: 'isSanctioned', result: sim.has('payee-flagged') }));
  if (isAddressEqual(to, USDT_BNB)) {
    const c = decodeFunctionData({ abi: tokenAbi, data });
    return ok(encodeFunctionResult({ abi: tokenAbi, functionName: c.functionName, result: c.functionName === 'decimals' ? USDT_DECIMALS : balanceOf(w, tx.at, c.args[0]) }));
  }
  if (isAddressEqual(to, MULTICALL3)) {
    const c = decodeFunctionData({ abi: multicall3Abi, data });
    if (c.functionName !== 'aggregate3') return { success: false, returnData: '0x' };
    const results = c.args[0].map((x) => ({ ...call(sim, w, tx, x.target, x.callData), allowFailure: x.allowFailure }));
    if (results.some((r) => !r.success && !r.allowFailure)) return { success: false, returnData: '0x' };
    return ok(encodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', result: results.map(({ success, returnData }) => ({ success, returnData })) }));
  }
  if (MARKET.pools.some((p) => isAddressEqual(p, to))) return ok(observed(sim.usdPerZec() * (sim.has('market-apart') ? 1.1 : 1)));
  return ok('0x'); // an address without code answers every call with nothing
}

/** A transaction of the simulated EVM wallet, mined at once. */
export function sendToChain(sim: Sim, to: Address, data: Hex): Hex {
  return sim.change((w) => {
    if (sim.has('settled-by-other')) settleFirstAsOther(sim, w, to, data);
    const tx: SettleTx = { hash: bnbHash('settle', ++w.seq), at: sim.now(), reverted: false, settled: [] };
    // Pushed first: the invoices of one batch see what the batch has settled before them.
    w.settles.push(tx);
    if (!call(sim, w, tx, to, data).success) Object.assign(tx, { reverted: true, settled: [] });
    return tx.hash;
  });
}
function settleFirstAsOther(sim: Sim, w: World, to: Address, data: Hex): void {
  let inner = data;
  if (isAddressEqual(to, MULTICALL3)) {
    const c = decodeFunctionData({ abi: multicall3Abi, data });
    inner = (c.functionName === 'aggregate3' && c.args[0][0]?.callData) || data;
  }
  const tx: SettleTx = { hash: bnbHash('settle-by-other', ++w.seq), at: sim.now(), reverted: false, settled: [] };
  if (callFactory(sim, w, tx, inner).success) w.settles.push(tx);
}

// ---- The node ----

interface RpcLog { address: Address; topics: unknown; data: Hex }
interface MinedTx { hash: Hex; at: number; reverted: boolean; logs: RpcLog[] }

const transferLog = (t: Pick<Transfer, 'to' | 'amount'>, from: Address): RpcLog => ({
  address: USDT_BNB,
  topics: encodeEventTopics({ abi: tokenAbi, eventName: 'Transfer', args: { from, to: t.to } }),
  data: encodeAbiParameters([{ type: 'uint256' }], [BigInt(t.amount)]),
});
const settledLog = (s: Settled, factory: Address): RpcLog => ({
  address: factory,
  topics: encodeEventTopics({ abi: [invoiceSettledEvent], eventName: 'InvoiceSettled', args: { invoiceId: s.invoiceId, payee: s.payee, token: s.token } }),
  data: encodeAbiParameters(
    [{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint8' }, { type: 'uint64' }, { type: 'bytes32' }, { type: 'address' }, { type: 'uint64' }],
    [BigInt(s.amountDue), BigInt(s.amountSwept), BigInt(s.totalPaid), s.status, BigInt(s.expiry), s.refHash, s.vault, BigInt(s.previousSettledBlock)],
  ),
});

function minedTxs(sim: Sim, w: World): MinedTx[] {
  const came = arrivals(w, sim.now()).map((t): MinedTx => ({ hash: t.hash, at: t.at, reverted: false, logs: [transferLog(t, BRIDGE)] }));
  const settles = w.settles.map((x): MinedTx => ({
    hash: x.hash, at: x.at, reverted: x.reverted,
    logs: x.settled.flatMap((s) => [settledLog(s, sim.deployment.factory), transferLog({ to: s.payee, amount: s.amountSwept }, s.vault)]),
  }));
  // By time. The sort is stable: in the same millisecond an arrival stays before the settle that moved it on.
  return [...came, ...settles].sort((a, b) => a.at - b.at);
}

/** The receipts of one block, with the positions that follow from the order of its transactions. */
function receiptsOfBlock(all: MinedTx[], block: bigint): Array<{ transactionHash: Hex }> {
  const place = { blockNumber: numberToHex(block), blockHash: numberToHex(block, { size: 32 }) };
  let logIndex = 0;
  return all
    .filter((x) => blockOf(x.at) === block)
    .map((x, i) => {
      const inTx = { ...place, transactionHash: x.hash, transactionIndex: numberToHex(i) };
      const logs = x.logs.map((l) => ({ ...l, ...inTx, logIndex: numberToHex(logIndex++), removed: false }));
      return { ...inTx, status: x.reverted ? '0x0' : '0x1', logs, contractAddress: null, type: '0x0' };
    });
}

const rpcError = (code: number, message: string, data?: Hex): Error => Object.assign(new Error(message), { code, data });

function answerRpc(sim: Sim, method: string, params: readonly unknown[]): unknown {
  const w = sim.world();
  switch (method) {
    case 'eth_chainId':
      return numberToHex(BNB_CHAIN_ID);
    case 'eth_blockNumber':
      return numberToHex(blockOf(sim.now()));
    case 'eth_getCode': {
      const { factory } = sim.deployment;
      const contracts = [MULTICALL3, SANCTIONS_ORACLE, USDT_BNB, ...(sim.has('no-factory') ? [] : [factory]), ...settledOf(w).map((s) => s.vault)];
      return contracts.some((c) => isAddressEqual(c, params[0] as Address)) ? '0x5151' : '0x';
    }
    case 'eth_call': {
      const { to, data } = params[0] as { to: Address; data: Hex };
      const r = call(sim, w, { hash: '0x', at: sim.now(), reverted: false, settled: [] }, to, data);
      if (!r.success) throw rpcError(3, 'execution reverted', r.returnData);
      return r.returnData;
    }
    case 'eth_getBlockByNumber': {
      const n = params[0] === 'latest' || params[0] === 'finalized' ? numberToHex(blockOf(sim.now())) : (params[0] as Hex);
      return BigInt(n) > blockOf(sim.now()) ? null : { number: n, timestamp: n, hash: numberToHex(BigInt(n), { size: 32 }), transactions: [] };
    }
    case 'eth_getBlockReceipts':
      return receiptsOfBlock(minedTxs(sim, w), BigInt(params[0] as Hex));
    case 'eth_getTransactionReceipt': {
      const all = minedTxs(sim, w);
      const tx = all.find((x) => x.hash === params[0]);
      return tx ? receiptsOfBlock(all, blockOf(tx.at)).find((r) => r.transactionHash === tx.hash) : null;
    }
    default:
      throw rpcError(-32601, `simulated: ${method} is not part of the simulation`);
  }
}

export function simulatedChain(sim: Sim): Bnb {
  const request = async ({ method, params }: { method: string; params?: unknown }): Promise<unknown> => {
    sim.count('bnb');
    if (sim.has('chain-unreadable')) throw rpcError(-32000, 'simulated: BNB Chain does not answer');
    return answerRpc(sim, method, (params ?? []) as readonly unknown[]);
  };
  // No retry and no waiting inside viem: both would run on a timer of the system instead of the given clock.
  const reader = readerOf(createClient({ chain: bsc, transport: custom({ request }, { retryCount: 0 }) }));
  return { ...reader, waitForTransactionReceipt: ({ hash }) => reader.getTransactionReceipt({ hash }) };
}
