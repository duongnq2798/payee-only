// Orders and rules, without HTTP.
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createPayment, payLink, type Payment, type PaymentReading } from './payee-only.ts';

/** The only source of a price. A browser sends the key of a product and nothing else. */
export const PRODUCTS: Record<string, { name: string; about: string; price: string }> = {
  stickers: { name: 'Example: sticker sheet', about: 'Nine small herons on one sheet.', price: '5' },
  shirt: { name: 'Example: T-shirt', about: 'One large heron, printed in two colours.', price: '20' },
};

export interface Order {
  id: string;
  product: string;
  payment: Payment;
  shippedAt?: string;
}

/** Orders of a local test chain are kept in a file of their own: "paid" there is no real payment. */
export const ordersFileFrom = (env: NodeJS.ProcessEnv, local: boolean): string =>
  (env.ORDERS_FILE || fileURLToPath(new URL('orders.json', import.meta.url))) + (local ? '.local' : '');

export function loadOrders(file: string): Order[] {
  if (!existsSync(file)) return [];
  const orders = JSON.parse(readFileSync(file, 'utf8')) as Order[];
  for (const o of orders) payLink(o.payment); // it throws for a payment that is not one, at the start and not at a sale
  return orders;
}

const DAY = 24 * 60 * 60;
/** The contract takes money at any time. Without this, an old link would buy at an old price for ever. */
const isTooLate = ({ payment }: Order, time: number): boolean => time > (payment.expiry + DAY) * 1000;

export function openShop(options: {
  payee: string;
  payOrigin: string;
  ordersFile: string;
  /** Reads a payment from the contract: `readPayment` of the button's server file. */
  read: (payment: Payment) => Promise<PaymentReading>;
  now?: () => number;
}) {
  const { payee, payOrigin, ordersFile, read, now = Date.now } = options;
  const orders = new Map(loadOrders(ordersFile).map((o) => [o.id, o]));

  const paymentFor = (price: string, number: number): Payment => createPayment({ payee, amount: price, reference: `Order ${number}`, payOrigin, now }).payment;
  // Refuse to start with a payee or a pay page origin that no pay link can hold.
  paymentFor('1', 1007);

  // Written beside the file, down to the disk, and then renamed: a crash leaves the old file or the new one, never half of one.
  function save(): void {
    const file = openSync(`${ordersFile}.tmp`, 'w');
    try {
      writeFileSync(file, JSON.stringify([...orders.values()], null, 1));
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
    renameSync(`${ordersFile}.tmp`, ordersFile);
  }

  const shop = {
    payLink: (order: Order): string => payLink(order.payment, { payOrigin }),

    /** Null for a product that is not in the list. When it returns, the order is stored: only then may its link be shown. */
    create(product: string): Order | null {
      if (!Object.hasOwn(PRODUCTS, product)) return null;
      // 128 random bits: the id is all that protects an order page.
      const order: Order = { id: randomBytes(16).toString('hex'), product, payment: paymentFor(PRODUCTS[product]!.price, 1007 + orders.size) };
      orders.set(order.id, order);
      try {
        save();
      } catch (e) {
        orders.delete(order.id);
        throw e;
      }
      return order;
    },

    /** Asks the contract, and marks the order as shipped when its record covers the price. */
    async check(id: string) {
      const order = orders.get(id);
      if (!order) return null;
      const reading = await read(order.payment);
      if (reading.reason) console.error(`could not read BNB Chain: ${reading.reason}`);
      const time = now();
      // No await between this test and the write: parallel requests mark an order once.
      if ((reading.state === 'paid' || reading.state === 'overpaid') && !order.shippedAt && !isTooLate(order, time)) {
        order.shippedAt = new Date(time).toISOString();
        try {
          save();
        } catch (e) {
          delete order.shippedAt;
          throw e;
        }
        // A real shop hands the goods over here.
      }
      return { order, reading };
    },

    /** Looks at every order that it can still ship, one after the other: a buyer can pay and close the page. */
    async checkAll(): Promise<void> {
      for (const order of [...orders.values()]) {
        if (order.shippedAt || isTooLate(order, now())) continue;
        const state = await shop.check(order.id).then((found) => found?.reading.state, (e) => void console.error(e));
        if (state === 'arrived') console.log(`${order.payment.reference}: the money has arrived and waits for somebody who settles it`);
      }
    },
  };
  return shop;
}

export type Shop = ReturnType<typeof openShop>;
export type Checked = NonNullable<Awaited<ReturnType<Shop['check']>>>;
