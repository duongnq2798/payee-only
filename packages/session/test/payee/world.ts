// SIMULATED BNB Chain for the tests of the payee's side: a small model of the invoice factory, USDT and Multicall3.
// It decodes the call data the app builds, so a wrong call does not settle anything. No network.
import { createHash } from 'node:crypto';
import { MULTICALL3, USDT_BNB, invoiceAddress, invoiceFactoryAbi, invoiceId, invoiceSettledEvent, refHash, scriptToAddress, type Terms } from '@zecpay/core';
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionResult, getAddress, multicall3Abi, parseAbiItem, parseUnits, type Address, type Hex } from 'viem';
import type { Deployment } from '../../src/config.js';
import type { Bnb, EvmTx, EvmWallets, Page, Store } from '../../src/ports.js';
import type { ReceiptLike } from '../../src/rules.js';

export const DEPLOYMENT: Deployment = {
  factory: getAddress('0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97'),
  vaultImplementation: getAddress('0x9A2aBf43351Ef70c130A7a73EDa0a242dA5E69E4'),
};
export const ORIGIN = 'https://pay.example';
export const PAYEE: Address = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
export const OTHER_PAYEE: Address = getAddress(`0x${'22'.repeat(20)}`);
export const usdt = (text: string): bigint => parseUnits(text, 18);
export const hashOf = (n: number): Hex => `0x${n.toString(16).padStart(64, '0')}`;
/** A mainnet t1 address made from a label: SYNTHETIC, no key is known for it. */
export const syntheticAddress = (label: string): string => scriptToAddress(`76a914${createHash('sha256').update(label).digest('hex').slice(0, 40)}88ac`) as string;

/** 2027-01-06T09:00:00Z: one day after the start of the test clock. */
export const EXPIRY = Date.UTC(2027, 0, 6, 9) / 1000;
export const terms = (over: Partial<Terms> = {}): Terms => ({
  chainId: 56, token: USDT_BNB, payee: PAYEE, amount: usdt('25'), expiry: BigInt(EXPIRY), reference: 'Invoice 7', salt: hashOf(7), ...over,
});

export interface Fault {
  /** Every read fails with this text. */
  down?: string;
  chainId?: number;
  noCode?: boolean;
  /** The last final block; the newest one without it. */
  finalBlock?: bigint;
}

interface Log {
  address: Address;
  topics: Hex[];
  data: Hex;
  blockNumber: bigint;
  transactionHash: Hex;
  logIndex: number;
  transactionIndex: number;
  removed: boolean;
}

const transferEvent = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');

export function fakeChain(deployment: Deployment = DEPLOYMENT) {
  const { factory } = deployment;
  const fault: Fault = {};
  const flagged = new Set<string>();
  const balances = new Map<string, bigint>();
  const records = new Map<Hex, { total: bigint; first: bigint; last: bigint; n: bigint }>();
  const receipts = new Map<Hex, ReceiptLike & { blockHash?: Hex; logs: Log[] }>();
  /** Every multicall, by its number of calls. */
  const multicalls: number[] = [];
  let block = 1000n;
  let hashes = 0;
  const time = (b: bigint): bigint => BigInt(Date.UTC(2027, 0, 5, 9) / 1000) + b - 1000n;

  type ContractTerms = { token: Address; payee: Address; amount: bigint; expiry: bigint; refHash: Hex };
  /** Which terms a call names: the contract computes the id from them, the test finds it by the hash of the reference. */
  const byRef = new Map<Hex, Terms>();
  const known = (t: ContractTerms): Terms => {
    const found = byRef.get(t.refHash);
    return { ...(found ?? terms()), payee: t.payee, amount: t.amount, expiry: t.expiry };
  };
  const recordOf = (id: Hex) => records.get(id) ?? { total: 0n, first: 0n, last: 0n, n: 0n };
  const learn = (t: Terms): Terms => {
    byRef.set(refHash(t), t);
    return t;
  };
  const statusOf = (t: Terms): [number, bigint, bigint] => {
    const { total } = recordOf(invoiceId(t, factory));
    return [total === 0n ? 0 : total < t.amount ? 1 : total === t.amount ? 2 : 3, total, balances.get(invoiceAddress(t, deployment)) ?? 0n];
  };
  const mine = (logs: Array<Pick<Log, 'address' | 'topics' | 'data'>>, status = 'success', hash = hashOf(0xa000 + ++hashes)): Hex => {
    block++;
    const blockNumber = block;
    receipts.set(hash, {
      status, transactionHash: hash, blockNumber, blockHash: hashOf(Number(blockNumber)),
      logs: logs.map((l, logIndex) => ({ ...l, blockNumber, transactionHash: hash, logIndex, transactionIndex: 0, removed: false })),
    });
    return hash;
  };
  const transferLog = (to: Address, value: bigint) => ({
    address: USDT_BNB,
    topics: encodeEventTopics({ abi: [transferEvent], eventName: 'Transfer', args: { from: OTHER_PAYEE, to } }) as Hex[],
    data: encodeAbiParameters([{ type: 'uint256' }], [value]),
  });

  /** InvoiceFactory.settle; null when it reverts. */
  function settleOne(callData: Hex) {
    const call = decodeFunctionData({ abi: invoiceFactoryAbi, data: callData });
    if (call.functionName !== 'settle') throw new Error('the model settles only');
    const t = known(call.args[0]);
    const id = invoiceId(t, factory);
    const vault = invoiceAddress(t, deployment);
    const swept = balances.get(vault) ?? 0n;
    if (swept === 0n) return null;
    const before = recordOf(id);
    const total = before.total + swept;
    const at = block + 1n;
    records.set(id, { total, first: before.first === 0n ? at : before.first, last: at, n: before.n + 1n });
    balances.set(vault, 0n);
    balances.set(t.payee, (balances.get(t.payee) ?? 0n) + swept);
    return {
      address: factory,
      topics: encodeEventTopics({ abi: [invoiceSettledEvent], eventName: 'InvoiceSettled', args: { invoiceId: id, payee: t.payee, token: t.token } }) as Hex[],
      data: encodeAbiParameters(
        [{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint8' }, { type: 'uint64' }, { type: 'bytes32' }, { type: 'address' }, { type: 'uint64' }],
        [t.amount, swept, total, statusOf(t)[0], t.expiry, refHash(t), vault, before.last],
      ),
    };
  }

  /** What BNB Chain does with a transaction of the app. */
  function execute(tx: EvmTx): Hex {
    if (tx.to === factory) {
      const log = settleOne(tx.data);
      return log ? mine([log]) : mine([], 'reverted');
    }
    if (tx.to !== MULTICALL3) throw new Error(`the model has no contract at ${tx.to}`);
    const call = decodeFunctionData({ abi: multicall3Abi, data: tx.data });
    const logs = (call.args[0] as ReadonlyArray<{ target: Address; allowFailure: boolean; callData: Hex }>).map((c) => {
      if (c.target !== factory || !c.allowFailure) throw new Error('a settle in a batch goes to the factory and may fail');
      return settleOne(c.callData);
    });
    return mine(logs.filter((l) => l !== null));
  }

  const guard = async <T>(answer: () => T): Promise<T> => {
    if (fault.down !== undefined) throw new Error(fault.down);
    return answer();
  };
  const bnb = {
    getChainId: () => guard(() => fault.chainId ?? 56),
    getCode: () => guard(() => (fault.noCode ? undefined : '0x6001')),
    readContract: (a: { functionName: string; args: readonly unknown[]; blockNumber?: bigint }) =>
      guard(() => {
        /** The model keeps one state: before the last settle of an invoice nothing was settled. */
        const isBefore = (id: Hex): boolean => a.blockNumber !== undefined && recordOf(id).last > a.blockNumber;
        if (a.functionName === 'isSanctioned') return flagged.has(a.args[0] as string);
        if (a.functionName === 'invoices') {
          const r = recordOf(a.args[0] as Hex);
          if (isBefore(a.args[0] as Hex)) return [0n, 0n, 0n, 0n];
          return [r.total, r.first, r.last, r.n];
        }
        if (a.functionName === 'statusOf') {
          const t = known(a.args[0] as ContractTerms);
          return isBefore(invoiceId(t, factory)) ? [0, 0n, recordOf(invoiceId(t, factory)).total] : statusOf(t);
        }
        const calls = a.args[0] as Array<{ callData: Hex }>;
        multicalls.push(calls.length);
        return calls.map((c) => {
          const call = decodeFunctionData({ abi: invoiceFactoryAbi, data: c.callData });
          return { success: true, returnData: encodeFunctionResult({ abi: invoiceFactoryAbi, functionName: 'statusOf', result: statusOf(known(call.args?.[0] as ContractTerms)) }) };
        });
      }),
    getTransactionReceipt: ({ hash }: { hash: Hex }) =>
      guard(() => {
        const r = receipts.get(hash);
        if (!r) throw Object.assign(new Error('not found'), { name: 'TransactionReceiptNotFoundError' });
        return { ...r, transactionIndex: 0 };
      }),
    // Every block of the model is final, unless a test says otherwise.
    getBlock: ({ blockNumber, blockTag }: { blockNumber?: bigint; blockTag?: string }) =>
      guard(() => (blockTag === 'finalized' ? { number: fault.finalBlock ?? block } : { number: blockNumber, hash: hashOf(Number(blockNumber)), timestamp: time(blockNumber as bigint) })),
    getBlockReceipts: ({ blockNumber }: { blockNumber: bigint }) => guard(() => [...receipts.values()].filter((r) => r.blockNumber === blockNumber)),
    waitForTransactionReceipt: ({ hash }: { hash: Hex; onReplaced?: (r: { reason: string }) => void }) =>
      guard(() => {
        const r = receipts.get(hash);
        if (!r) throw new Error('timed out');
        return r;
      }),
  };
  return {
    bnb: bnb as unknown as Bnb,
    /** The same object with its loose types, for a test that replaces one answer. */
    raw: bnb as unknown as Record<string, (a: never) => Promise<unknown>>,
    fault, flagged, multicalls, receipts, execute, learn, time,
    balance: (a: Address): bigint => balances.get(a) ?? 0n,
    /** The route pays the invoice address. */
    deliver(t: Terms, amount: bigint = t.amount): Hex {
      const to = invoiceAddress(learn(t), deployment);
      balances.set(to, (balances.get(to) ?? 0n) + amount);
      return mine([transferLog(to, amount)]);
    },
  };
}
export type FakeChain = ReturnType<typeof fakeChain>;

/** Storage in memory. `external` changes it as another tab does. */
export function fakeStore() {
  const data = new Map<string, string>();
  const listeners = new Set<(key: string | null) => void>();
  const fault: { get?: boolean; set?: boolean; lost?: boolean } = {};
  let writes = 0;
  const store: Store = {
    get(key) {
      if (fault.get) throw new Error('denied');
      return data.get(key) ?? null;
    },
    set(key, value) {
      if (fault.set) throw new Error('quota');
      writes++;
      if (!fault.lost) data.set(key, value);
    },
    remove: (key) => void data.delete(key),
    keys: () => [...data.keys()],
    onChange(l) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
  return {
    store, data, fault, listeners,
    writes: () => writes,
    external(key: string, value: string) {
      data.set(key, value);
      for (const l of [...listeners]) l(key);
    },
  };
}

export function fakePage() {
  let visible = true;
  const listeners = new Set<() => void>();
  const page: Page = {
    visible: () => visible,
    onVisible(l) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    origin: ORIGIN,
  };
  return {
    page, listeners,
    show(v: boolean) {
      visible = v;
      if (v) for (const l of [...listeners]) l();
    },
  };
}

/** One EVM wallet that signs what it gets and hands it to the chain. `on` replaces a step. */
export function fakeEvm(chain: FakeChain, ids: string[] = ['w1']) {
  const listeners = new Set<() => void>();
  const sent: EvmTx[] = [];
  const on: { prepare?: () => Promise<Address>; beforeAsked?: () => Promise<void>; answer?: (tx: EvmTx) => Promise<Hex> } = {};
  let list = ids.map((id) => ({ id, label: `Wallet ${id}` }));
  const evm: EvmWallets = {
    list: () => list,
    onChange(l) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    prepare: async () => (on.prepare ? on.prepare() : OTHER_PAYEE),
    async send({ tx, asked }) {
      await on.beforeAsked?.();
      asked();
      sent.push(tx);
      return on.answer ? on.answer(tx) : chain.execute(tx);
    },
  };
  return {
    evm, sent, on, listeners,
    announce(now: string[]) {
      list = now.map((id) => ({ id, label: `Wallet ${id}` }));
      for (const l of [...listeners]) l();
    },
  };
}
