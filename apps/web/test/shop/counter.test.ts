import { createBook, readPayLink } from '@payeeonly/session';
import { afterEach, describe, expect, test } from 'vitest';
import { memoryStore, worldOver, type SimulatedWorld } from '../../src/ground/simulated.ts';
import { ORDER, counterFor, type Counter } from '../../src/shop/counter.ts';
import { soon } from '../demo/world.ts';

/** Two tabs of one browser: what one of them writes, the other one hears. */
function browser(): () => SimulatedWorld {
  const store = memoryStore();
  const tabs = new Map<object, (key: string | null) => void>();
  return () => {
    const me = {};
    return worldOver({
      clock: { now: () => Date.now(), after: (ms, fn) => ((t) => () => clearTimeout(t))(setTimeout(fn, ms)) },
      store: {
        ...store,
        set: (key, value) => (store.set(key, value), tabs.forEach((hear, tab) => tab !== me && hear(key))),
        onChange: (hear) => (tabs.set(me, hear), () => void tabs.delete(me)),
      },
      page: { visible: () => true, onVisible: () => () => {}, origin: 'http://localhost:5175/demo' },
    });
  };
}

const ends: Array<() => void> = [];
afterEach(() => {
  for (const end of ends.splice(0)) end();
});
const quick = (_: number, fn: () => void) => ((t) => () => clearTimeout(t))(setTimeout(fn, 5));
/** The shop in one tab, and the buyer in another one. */
function opened(tab = browser(), at = tab()) {
  const counter: Counter = counterFor({ at, own: tab, after: quick });
  ends.push(counter.start());
  return { tab, at, counter, buyer: tab(), now: counter.getSnapshot };
}
const requestOf = ({ at, now }: ReturnType<typeof opened>) => {
  const read = readPayLink(now().order?.link ?? '', at.deployment, 'http://localhost:5175/demo');
  if (read.at !== 'ok') throw new Error(read.text);
  return read;
};

describe('the order', () => {
  test('is a request of the simulation with the price of the shop, for a day, and stands in the list of the payee', async () => {
    const shop = opened();
    expect(shop.now()).toEqual({ order: null, answer: null, making: false, failed: false });
    await shop.counter.order();
    expect(shop.now()).toMatchObject({ order: { number: 1007, shippedAt: null }, making: false, failed: false });
    const { terms, payLink } = requestOf(shop);
    expect(new URL(payLink).pathname).toBe('/demo/pay');
    expect(terms).toMatchObject({ amount: 48_500000000000000000n, reference: '[simulation] Order 1007' });
    expect(Number(terms.expiry) - Date.now() / 1000).toBeGreaterThan(86_300);
    expect(Number(terms.expiry) - Date.now() / 1000).toBeLessThan(86_500);
    expect(createBook(shop.at).getSnapshot().entries.map((e) => e.payLink)).toEqual([payLink]);
  });
  test('two presses make one', async () => {
    const shop = opened();
    await Promise.all([shop.counter.order(), shop.counter.order()]);
    expect(createBook(shop.at).getSnapshot().entries).toHaveLength(1);
  });
  test('stays after the page was loaded again, and the next one has the next number', async () => {
    const shop = opened();
    await shop.counter.order();
    const again = opened(shop.tab);
    expect(again.now().order).toEqual(shop.now().order);
    await again.counter.order();
    expect(again.now().order?.number).toBe(1008);
  });
  test('says so when this browser keeps nothing', async () => {
    const at = browser()();
    const full = { ...at, ports: { ...at.ports, store: { ...at.ports.store, set: () => { throw new Error('full'); } } } };
    const counter = counterFor({ at: full, own: () => full, after: quick });
    await counter.order();
    expect(counter.getSnapshot()).toMatchObject({ order: null, making: false, failed: true });
  });
  test('a record that is no order is none', () => {
    const tab = browser();
    for (const kept of ['{', 'null', '{"number":"7"}', '{"number":1007,"link":5,"shippedAt":null}', '{"number":1007,"link":"https://elsewhere.example/pay#v1.x","shippedAt":null}']) {
      tab().ports.store.set('payeeonly.sim.v1.shop', kept);
      expect(opened(tab).now().order, kept).toBeNull();
    }
  });
});

describe('what the button hears', () => {
  test('open, and expired once the time is over', async () => {
    const shop = opened();
    await shop.counter.order();
    expect(await shop.counter.check()).toEqual({ state: 'open', expired: false });
    shop.at.control.advance(25 * 3_600_000);
    expect(await shop.counter.check()).toEqual({ state: 'open', expired: true });
  });
  test('a part, and nothing is settled or shipped for it', async () => {
    const shop = opened();
    await shop.counter.order();
    shop.buyer.control.transfer(requestOf(shop).invoiceAddress, 16n * 10n ** 18n);
    expect(await shop.counter.check()).toEqual({ state: 'part', expired: false });
    await new Promise((done) => setTimeout(done, 50));
    expect(await shop.counter.check()).toEqual({ state: 'part', expired: false });
    expect(shop.now().order?.shippedAt).toBeNull();
  });
  test('unread when the nodes do not answer: never "not paid"', async () => {
    const shop = opened();
    await shop.counter.order();
    shop.at.control.set('chain-unreadable');
    expect(await shop.counter.check()).toEqual({ state: 'unread', expired: false });
    expect(shop.now().order?.shippedAt).toBeNull();
  });
  test('no answer at all without an order', async () => await expect(opened().counter.check()).rejects.toThrow());
});

describe('the money', () => {
  test('arrives while nobody looks at the shop: it is settled, and then the order is shipped, once', async () => {
    const shop = opened();
    await shop.counter.order();
    const { invoiceAddress, terms } = requestOf(shop);
    shop.buyer.control.transfer(invoiceAddress, terms.amount);
    await soon(() => shop.now().order?.shippedAt !== null);
    const { order } = shop.now();
    expect(await shop.counter.check()).toEqual({ state: 'paid', expired: false });
    expect(shop.now().order).toEqual(order);
    expect(shop.at.control.calls().evmSend).toBe(0); // the wallet of this page was not asked
  });
  test('is never shipped before it is settled', async () => {
    const tab = browser();
    const shop = opened(tab);
    await shop.counter.order();
    const { invoiceAddress, terms } = requestOf(shop);
    const seen: Array<[string | undefined, boolean]> = [];
    shop.counter.subscribe(() => seen.push([shop.now().answer?.state, shop.now().order?.shippedAt !== null]));
    shop.buyer.control.transfer(invoiceAddress, terms.amount);
    await soon(() => shop.now().order?.shippedAt !== null);
    expect(seen.map(([state]) => state)).toContain('arrived');
    for (const [state, shipped] of seen) if (shipped) expect(state).toBe('paid');
  });
  test('that came while the shop was closed is settled when it opens', async () => {
    const shop = opened();
    await shop.counter.order();
    for (const end of ends.splice(0)) end();
    const { invoiceAddress, terms } = requestOf(shop);
    shop.buyer.control.transfer(invoiceAddress, terms.amount + 10n ** 18n);
    const again = opened(shop.tab);
    await soon(() => again.now().order?.shippedAt !== null);
    expect(again.now().answer).toEqual({ state: 'overpaid', expired: false });
  });
});

test('the order of the example is the one of the document for shops', () => expect(ORDER).toMatchObject({ amount: '48.50', first: 1007 }));
