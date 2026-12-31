// The simulated world: what a real route and two real chains would remember. It lives in the store of the page as one
// value, so that every page and every session over that store sees the same payments.
import { scriptToAddress, type QuoteResponse } from '@zecpay/core';
import { getAddress, type Address, type Hex } from 'viem';
import type { Deployment } from '../config.js';
import type { Store } from '../ports.js';
import type { SimulatedCalls, SimulatedFault } from './control.js';

/** Not under the prefix of the app's own records: the world is no record of the app. */
export const WORLD_KEY = 'payeeonly.simulated-world.v1';

export interface Deposit {
  address: string;
  quote: QuoteResponse;
  end: 'delivered' | 'refunded' | 'failed';
}
/** A simulated Zcash transaction. Its times are fixed when it is sent, for as long as the bridge moves; the state of everything follows from the clock. */
export interface Payment {
  txid: string;
  to: string;
  zat: string;
  at: number;
  knownAt: number;
  minedAt: number;
  processingAt: number;
  deliveredAt: number;
  doneAt: number;
  deliveryHash: Hex;
}
/** Simulated tokens that reached an address on the simulated BNB Chain. */
export interface Transfer {
  hash: Hex;
  to: Address;
  amount: string;
  at: number;
}
/** One settled invoice, with the fields of the InvoiceSettled event. */
export interface Settled {
  invoiceId: Hex;
  payee: Address;
  token: Address;
  amountDue: string;
  amountSwept: string;
  totalPaid: string;
  status: number;
  expiry: string;
  refHash: Hex;
  vault: Address;
  previousSettledBlock: string;
}
export interface SettleTx {
  hash: Hex;
  at: number;
  reverted: boolean;
  settled: Settled[];
}
export interface World {
  v: 1;
  /** Counts everything that needs a value of its own. It survives a reset, so that no address or hash comes back. */
  seq: number;
  /** Added to the clock of the page. */
  offsetMs: number;
  connected: boolean;
  account: 0 | 1;
  /** When funds that were transparent can be spent as shielded ones. Null: nothing was shielded. Only with 'wallet-transparent-only'. */
  shieldedFrom: number | null;
  /** Since when the bridge stands still. Null: it moves. */
  bridgeStoppedAt: number | null;
  deposits: Deposit[];
  payments: Payment[];
  transfers: Transfer[];
  settles: SettleTx[];
}

export const emptyWorld = (seq = 0): World => ({ v: 1, seq, offsetMs: 0, connected: false, account: 0, shieldedFrom: null, bridgeStoppedAt: null, deposits: [], payments: [], transfers: [], settles: [] });

/** Always a fresh copy: a reader may change it without changing the world. */
export function readWorld(store: Store): World {
  try {
    const text = store.get(WORLD_KEY) ?? 'null';
    const w = JSON.parse(EARLIER_PAYERS.reduce((t, old, i) => t.replaceAll(old, PAYERS[i]?.address ?? old), text)) as World | null;
    // A world that an earlier version of the app left knows no bridge: it moves.
    return w?.v === 1 ? { ...emptyWorld(), ...w } : emptyWorld();
  } catch {
    return emptyWorld();
  }
}

/** What every simulated service works with. */
export interface Sim {
  deployment: Deployment;
  now(): number;
  world(): World;
  /** Read, change, write. */
  change<T>(f: (w: World) => T): T;
  has(fault: SimulatedFault): boolean;
  count(call: keyof SimulatedCalls): void;
  /** What ZEC costs now, in the route and in the pools of BNB Chain. */
  usdPerZec(): number;
  /** The request whose state this page has read last. A wallet outside the page pays that one. */
  open: { address: Address; amount: bigint } | null;
}

// ---- Values that look artificial and are valid for the library ----

export const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/**
 * A mainnet t1 address that spells `name`: the text is read as an address, and the library puts the right checksum
 * behind it. `n` makes it one of a series. Nobody holds a key for such an address.
 */
export function namedAddress(name: string, n = 0): string {
  const tail = 8;
  let v = 0n;
  for (const c of name.padEnd(35 - tail, '1').padEnd(35, '5')) {
    const digit = BASE58.indexOf(c);
    if (digit < 0) throw new Error(`${name}: ${c} does not occur in an address`);
    v = v * 58n + BigInt(digit);
  }
  v += BigInt(n) * 58n ** BigInt(tail);
  // 26 bytes: a prefix of 2, the hash of 20, a checksum of 4.
  const hash = ((v >> 32n) & ((1n << 160n) - 1n)).toString(16).padStart(40, '0');
  return scriptToAddress(`76a914${hash}88ac`) as string;
}

/**
 * The two accounts of the simulated Noir Wallet. Their keys are public, so that it signs like the real one: the SHA-256 of
 * `Payee Only simulated payer <n>`. The numbers were searched for addresses that begin with t1Sim.
 */
export const PAYERS = [
  { key: 'Payee Only simulated payer 19372', address: 't1SimMz9NMg3seGDkKkNGGvS9TPyJf5PnwP' },
  { key: 'Payee Only simulated payer 174818', address: 't1SimrhK7K5PghDAFR25qGQZ2ccwsTeVR2h' },
] as const;

/** The refund addresses of the simulation until 2026-12-27. Nobody had a key for them, and a payment from then can be signed for as well. */
const EARLIER_PAYERS = [namedAddress('t1SimuLatedPayerA'), namedAddress('t1SimuLatedPayerB')];

/** 64 hexadecimal digits: one pair repeated, then a running number. */
const patterned = (pair: string, n: number): string => pair.repeat(28) + n.toString(16).padStart(8, '0');
export const zcashTxid = (n: number): string => patterned('2c', n);
export const bnbHash = (kind: 'delivery' | 'transfer' | 'settle' | 'settle-by-other', n: number): Hex =>
  `0x${patterned({ delivery: 'de', transfer: 'dd', settle: '5e', 'settle-by-other': '50' }[kind], n)}`;
export const patternedAccount = (pair: string): Address => getAddress(`0x${pair.repeat(20)}`);
