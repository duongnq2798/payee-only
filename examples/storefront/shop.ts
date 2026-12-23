// Orders and rules, without HTTP.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  BNB_CHAIN_ID, USDT_BNB, USDT_DECIMALS, chainIdProblem, encodePayLink, readSettlementRecord, remoteText, validateTerms,
  type BnbReader, type Terms,
} from '@zecpay/core';
import { parseUnits, toHex, type Address } from 'viem';

/** The only source of a price. A browser sends the key of a product and nothing else. */
export const PRODUCTS: Record<string, { name: string; price: bigint }> = {
  stickers: { name: 'Example: sticker sheet', price: parseUnits('5', USDT_DECIMALS) },
  shirt: { name: 'Example: T-shirt', price: parseUnits('20', USDT_DECIMALS) },
};

export interface Deployment {
  factory: Address;
  vaultImplementation: Address;
  /** False for a prediction: nothing has been deployed at these addresses on BNB Chain. */
  deployed: boolean;
}

/** The pinned addresses. They never come from a link or from a browser. */
export function loadDeployment(path?: string): Deployment {
  const dir = new URL('../../contracts/deployments/', import.meta.url);
  const pinned = new URL('56.json', dir);
  const d = JSON.parse(readFileSync(path || (existsSync(pinned) ? pinned : new URL('predicted.json', dir)), 'utf8'));
  if (d.chainId !== BNB_CHAIN_ID) throw new Error(`the deployment file is not for chain ${BNB_CHAIN_ID}`);
  // 56.json is written after the deployment and names its transaction; predicted.json does not.
  return { factory: d.factory, vaultImplementation: d.vaultImplementation, deployed: d.transactionHash !== undefined };
}

export interface Order {
  id: string;
  product: string;
  terms: Terms;
  shippedAt?: string;
}

/** Orders of a local test chain are kept in a file of their own: "Paid" there is no real payment. */
export const ordersFileFrom = (env: NodeJS.ProcessEnv, local: boolean): string =>
  (env.ORDERS_FILE || fileURLToPath(new URL('orders.json', import.meta.url))) + (local ? '.local' : '');

export function loadOrders(file: string): Order[] {
  if (!existsSync(file)) return [];
  return (JSON.parse(readFileSync(file, 'utf8')) as Order[]).map((o) => {
    const terms = { ...o.terms, amount: BigInt(o.terms.amount), expiry: BigInt(o.terms.expiry) };
    validateTerms(terms); // an amount of "" would be 0, and an empty record would pay it
    return { ...o, terms };
  });
}

export type State = 'Open' | 'Part of it came' | 'Arrived (waiting for settle)' | 'Paid' | 'Overpaid' | 'Could not read BNB Chain';

/** The state of a request, from the record of the pinned factory on chain 56. A failed read is its own state. */
export async function readState(chain: BnbReader, factory: Address, terms: Terms): Promise<{ state: State; arrived: bigint }> {
  try {
    const problem = await chainIdProblem(chain);
    if (problem) throw new Error(problem);
    const { totalPaid, pending, pendingNote } = await readSettlementRecord(chain, { factory, terms });
    // Null when the two reads contradict each other or the second one failed. Any answer would be a guess.
    if (pending === null) throw new Error(pendingNote ?? 'the waiting balance is unknown');
    const arrived = totalPaid + pending;
    if (totalPaid >= terms.amount) return { state: totalPaid > terms.amount ? 'Overpaid' : 'Paid', arrived };
    if (arrived >= terms.amount) return { state: 'Arrived (waiting for settle)', arrived };
    return { state: arrived > 0n ? 'Part of it came' : 'Open', arrived };
  } catch (e) {
    // The first line is enough for the console: the rest of a viem error is detail.
    console.error(`could not read BNB Chain: ${remoteText(String(e instanceof Error ? e.message : e).split('\n')[0])}`);
    return { state: 'Could not read BNB Chain', arrived: 0n };
  }
}

const DAY = 24 * 60 * 60;

export function openShop(options: {
  payee: Address;
  payOrigin: string;
  ordersFile: string;
  deployment: Deployment;
  chain: BnbReader;
  now?: () => number;
}) {
  const { payee, payOrigin, ordersFile, deployment, chain, now = Date.now } = options;
  const orders = new Map(loadOrders(ordersFile).map((o) => [o.id, o]));

  const termsFor = (price: bigint, number: number): Terms => ({
    chainId: BNB_CHAIN_ID,
    token: USDT_BNB,
    payee,
    amount: price,
    expiry: BigInt(Math.floor(now() / 1000) + DAY),
    reference: `Order ${number}`,
    salt: toHex(randomBytes(32)),
  });
  const payLink = (terms: Terms): string => encodePayLink(payOrigin, terms, deployment);
  // Refuse to start with a payee or a pay page origin that no pay link can hold.
  payLink(termsFor(1n, 1007));

  // Written beside the file and renamed, so that a crash leaves the old file or the new one, never half of one.
  function save(): void {
    const json = JSON.stringify([...orders.values()], (_key, v) => (typeof v === 'bigint' ? v.toString() : v), 1);
    writeFileSync(`${ordersFile}.tmp`, json);
    renameSync(`${ordersFile}.tmp`, ordersFile);
  }

  return {
    payLink,

    /** Null for a product that is not in the list. */
    create(product: string): Order | null {
      if (!Object.hasOwn(PRODUCTS, product)) return null;
      const terms = termsFor(PRODUCTS[product]!.price, 1007 + orders.size);
      validateTerms(terms, deployment);
      // 128 random bits: the id is all that protects an order page.
      const order: Order = { id: randomBytes(16).toString('hex'), product, terms };
      orders.set(order.id, order);
      save();
      return order;
    },

    /** Reads the chain now, and marks the order as shipped when the contract's record covers the price. */
    async check(id: string) {
      const order = orders.get(id);
      if (!order) return null;
      const { state, arrived } = await readState(chain, deployment.factory, order.terms);
      const time = now();
      const expired = time > Number(order.terms.expiry) * 1000;
      // The contract takes money at any time. Without this, an old link would buy at an old price for ever.
      const tooLate = time > (Number(order.terms.expiry) + DAY) * 1000;
      // No await between this test and the write: parallel requests mark an order once.
      if ((state === 'Paid' || state === 'Overpaid') && !order.shippedAt && !tooLate) {
        order.shippedAt = new Date(time).toISOString();
        try {
          save();
        } catch (e) {
          delete order.shippedAt;
          throw e;
        }
        // A real shop hands the goods over here.
      }
      return { order, state, arrived, expired };
    },
  };
}

export type Shop = ReturnType<typeof openShop>;
export type Checked = NonNullable<Awaited<ReturnType<Shop['check']>>>;
