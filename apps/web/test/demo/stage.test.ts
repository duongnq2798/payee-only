import { createPaySession, createReceiptFinder, createReceiptSession, readPayLink, type PaySnapshot } from '@payeeonly/session';
import { afterEach, describe, expect, test } from 'vitest';
import { payer, staged } from '../../src/demo/stages.ts';
import type { TroubleId } from '../../src/demo/troubles.ts';
import { sideOf } from '../../src/demo/view.ts';
import { makeRequest } from '../../src/example/example.ts';
import { counterFor } from '../../src/shop/counter.ts';
import { eyes, soon, world } from './world.ts';

const ends: Array<() => void> = [];
afterEach(() => {
  for (const end of ends.splice(0)) end();
});
const page = (...a: Parameters<typeof staged>): ReturnType<typeof staged> => {
  const s = staged(...a);
  ends.push(s.stage.stop);
  return s;
};
/** A payer whose wallet is connected, with these switches on. */
async function paying(...troubles: TroubleId[]) {
  const p = await payer(world(), troubles);
  ends.push(p.end);
  await p.connect();
  return p;
}
async function send(p: Awaited<ReturnType<typeof payer>>): Promise<void> {
  await p.press();
  p.stage.desk.answer(true);
}
const track = (s: PaySnapshot): string | undefined => (s.pay.at === 'sent' ? s.pay.track.stage : undefined);

test('the newest request and the newest receipt are those of the sessions, and time runs until the money is there', async () => {
  const p = await paying();
  expect(p.now()).toMatchObject({ request: p.facts.payLink, receipt: null, requests: 1, time: 'off', wait: null });
  await send(p);
  await soon(() => p.now().time === 'running');
  const { pay } = p.pays();
  expect(p.now().receipt).toBe(pay.at === 'sent' && pay.receiptLink);
  const before = p.at.ports.clock.now();
  await soon(() => p.now().time === 'off');
  expect(track(p.pays())).toBe('delivered');
  expect(p.now()).toMatchObject({ ended: true, arrived: true });
  // Eight minutes for the payment and a few steps for the page to hear of it.
  const minutes = (p.at.ports.clock.now() - before) / 60_000;
  expect(minutes).toBeGreaterThan(7.5);
  expect(minutes).toBeLessThan(10);
});

test('the time can be stopped and goes on, and the next payment starts it again', async () => {
  const p = await paying();
  await send(p);
  await soon(() => p.now().time === 'running');
  p.stage.holdTime(true);
  await soon(() => p.now().time === 'stopped');
  const held = p.at.ports.clock.now();
  await new Promise((done) => setTimeout(done, 100));
  expect(p.at.ports.clock.now() - held).toBeLessThan(1_000);
  p.stage.holdTime(false);
  await soon(() => p.now().time === 'off' && track(p.pays()) === 'delivered');
});

test('time rests while the page is hidden, and goes on when it is seen again', async () => {
  const page = eyes();
  const p = await payer(world(page), []);
  ends.push(p.end);
  await p.connect();
  await send(p);
  await soon(() => p.now().time === 'running');
  page.show(false);
  await new Promise((done) => setTimeout(done, 50));
  const hidden = p.at.ports.clock.now();
  await new Promise((done) => setTimeout(done, 200));
  expect(p.at.ports.clock.now() - hidden).toBeLessThan(1_000);
  expect(track(p.pays())).not.toBe('delivered');
  page.show(true);
  await soon(() => track(p.pays()) === 'delivered');
});

test('another page of the same browser, or the same one after a reload, lets the time go on', async () => {
  const p = await paying();
  await send(p);
  await soon(() => p.now().time === 'running');
  p.stage.stop();
  p.session.stop();
  const again = page('demo/requests', p.at);
  await soon(() => again.now().time === 'running');
  await soon(() => again.now().time === 'off');
  // A page that comes later finds the payment at its end and lets no time pass.
  again.stage.stop();
  const later = page('demo/r', p.at);
  const before = p.at.ports.clock.now();
  await new Promise((done) => setTimeout(done, 100));
  expect(later.now()).toMatchObject({ time: 'off', wait: null });
  expect(p.at.ports.clock.now() - before).toBeLessThan(1_000);
});

describe('what goes wrong on purpose, and the rule that the session then shows', () => {
  test('the price moves: the payer is asked again, once, and the next press pays the new price', async () => {
    const p = await paying('price');
    await soon(() => p.pays().blockers.length === 0);
    void p.session.pay();
    await soon(() => p.pays().pay.at === 'ask-price');
    expect(p.now().on).toEqual([]);
    const { pay } = p.pays();
    // The question of this switch is the one about the screen, not the one about the price outside the route.
    expect(pay).toMatchObject({ market: null });
    void p.session.pay(pay.at === 'ask-price' ? { acceptZat: pay.nowZat } : {});
    await p.asks('pay');
    p.stage.desk.answer(true);
    await soon(() => p.pays().pay.at === 'sent');
  });

  test('the payer declines: the question is seen, then nothing is sent, and the next one waits for a person', async () => {
    const p = await paying('declines');
    await soon(() => p.pays().blockers.length === 0);
    void p.session.pay();
    await p.asks('pay');
    await soon(() => p.pays().pay.at === 'idle');
    expect(p.pays().pay).toMatchObject({ notice: { code: 'DECLINED' } });
    expect(p.now()).toMatchObject({ on: [], wait: null });
    await send(p);
    await soon(() => p.pays().pay.at === 'sent');
  });

  test('the answer gets lost: no second payment; a person lets the time run, and the payment is found', async () => {
    const p = await paying('lost');
    await send(p);
    await soon(() => p.pays().pay.at === 'unclear');
    await soon(() => p.now().wait !== null);
    expect(p.now()).toMatchObject({ time: 'off', wait: { run: true }, receipt: null });
    p.stage.goOn();
    await soon(() => p.pays().pay.at === 'sent' && track(p.pays()) === 'delivered');
    await soon(() => p.now().time === 'off');
    expect(p.now().wait).toBeNull();
  });

  test('no block takes it: time runs for six minutes, then one press leads to the moment from which it can be given up', async () => {
    const p = await paying('unmined');
    await send(p);
    await soon(() => p.now().time === 'running');
    await soon(() => p.now().time === 'off');
    const { wait } = p.now();
    expect(wait).toEqual({ until: expect.any(Number) });
    p.stage.goOn();
    await soon(() => p.now().wait === null);
    await soon(() => p.pays().pay.at !== 'sent');
    const { pay } = p.pays();
    expect(pay).toMatchObject({ at: 'unclear' });
    expect(pay.at === 'unclear' && p.at.ports.clock.now() > pay.giveUp.notBefore).toBe(true);
  });

  test('the bridge stands still: the page says so before the wallet is asked, and when it moves again', async () => {
    const p = await paying();
    await soon(() => p.pays().blockers.length === 0);
    p.stage.trouble('bridge', true);
    await soon(() => p.pays().bridge.at === 'still');
    expect(p.pays().blockers).not.toEqual([]);
    p.stage.trouble('bridge', false);
    await soon(() => p.pays().bridge.at !== 'still' && p.pays().blockers.length === 0);
  });

  test('the bridge stops under a payment: time stops by itself, and goes on when the bridge moves', async () => {
    const p = await paying();
    await send(p);
    p.stage.trouble('bridge', true);
    await soon(() => p.now().time === 'off' && p.now().wait !== null);
    expect(p.now().wait).toEqual({ run: true });
    p.stage.trouble('bridge', false);
    p.stage.goOn();
    await soon(() => track(p.pays()) === 'delivered');
  });

  test('the route sends the money back', async () => {
    const p = await paying('refund');
    await send(p);
    await soon(() => track(p.pays()) === 'refunded');
    await soon(() => p.now().ended);
    expect(p.now().arrived).toBe(false);
  });

  test('somebody pays a part: of the request on the page, and the page is loaded again', async () => {
    const p = await paying();
    p.stage.trouble('part', true);
    await soon(() => p.went.length === 1);
    expect(p.went).toEqual(['reload']);
    const session = createPaySession({ link: p.facts.payLink, deployment: p.at.deployment, ports: p.at.ports });
    session.start();
    await soon(() => session.getSnapshot().chain.at === 'ok');
    session.stop();
    expect(session.getSnapshot().chain).toMatchObject({ at: 'ok', invoice: { status: 'part', pending: 16n * 10n ** 18n } });
  });

  test('the payee is on a sanctions list: also on the next page, until it is switched off', async () => {
    const p = await payer(world(), ['sanctions']);
    ends.push(p.end);
    await soon(() => p.went.length === 1);
    p.stage.stop();
    p.at.control.clear();
    const next = page('demo/pay', p.at);
    expect(next.now().on).toEqual(['sanctions']);
    expect(p.at.control.faults()).toEqual(['payee-flagged']);
    next.stage.trouble('sanctions', false);
    expect(p.at.control.faults()).toEqual([]);
  });
});

test('start over in the middle of a payment: nothing is left, and the page that is still open writes nothing back', async () => {
  const p = await paying('source');
  await soon(() => p.pays().blockers.length === 0);
  void p.session.pay();
  await p.asks('pay');
  p.stage.startOver();
  await soon(() => p.went.length === 1);
  expect(p.went).toEqual(['/demo/new']);
  const left = (): string[] => p.at.ports.store.keys().filter((k) => k !== 'payeeonly.simulated-world.v1');
  expect(left()).toEqual([]);
  p.session.acceptTerms(true);
  await new Promise((done) => setTimeout(done, 50));
  expect(left()).toEqual([]);
});

test('the examples: a list that ends with a new load, and a receipt that is opened', async () => {
  const list = page('demo/requests');
  await list.stage.example();
  expect(list.went).toEqual(['reload']);
  expect(page('demo/requests', list.at).now()).toMatchObject({ requests: 7, filled: true });
  expect(page('demo/requests', list.at).now()).toMatchObject({ requests: 7, filled: false });
  const receipt = page('demo/r');
  await receipt.stage.example();
  expect(receipt.went).toEqual([new URL(receipt.now().receipt ?? '').hash]);
  expect(receipt.now()).toMatchObject({ making: false, failed: false, requests: 1 });
});

// ---- From another wallet ----

test('a visitor walks the whole way: the other wallet sends, the money arrives, and the receipt is found', async () => {
  const p = await payer(world(), []);
  ends.push(p.end);
  await soon(() => p.pays().wallet.at === 'found');
  p.session.openOther();
  expect(p.pays().other.at).toBe('open');
  expect(await p.world.control?.payElsewhere()).toBe(true);
  // Before the word of the payer nothing hurries: the money would arrive while the steps are being read.
  await new Promise((done) => setTimeout(done, 100));
  expect(p.now().time).toBe('off');
  await p.session.saidOther();
  expect(p.pays().other.at).toBe('said');
  await soon(() => p.now().time === 'running');
  await soon(() => p.pays().chain.at === 'blocked');
  expect(p.at.control.calls().index ?? 0).toBe(0);
  await soon(() => p.now().time === 'off');
  const finder = createReceiptFinder({ request: p.facts, deployment: p.at.deployment, arrived: true, ports: { ...p.at.ports, hints: p.at.ports.hints! } });
  finder.start();
  void finder.look();
  await soon(() => finder.getSnapshot().find.at === 'found');
  const { find } = finder.getSnapshot();
  finder.stop();
  const receipt = createReceiptSession({ link: find.at === 'found' ? find.receiptLink : '', deployment: p.at.deployment, ports: p.at.ports });
  receipt.start();
  await soon(() => receipt.getSnapshot().check.at === 'done');
  receipt.stop();
  expect(receipt.getSnapshot().link).toMatchObject({ at: 'ok', invoiceId: p.facts.invoiceId });
});

test('taken back, time stops at once, and the next payment from there clears an old stop', async () => {
  const p = await payer(world(), []);
  ends.push(p.end);
  await soon(() => p.pays().wallet.at === 'found');
  p.stage.holdTime(true);
  p.session.openOther();
  await p.world.control?.payElsewhere();
  await p.session.saidOther();
  await soon(() => p.now().time === 'running');
  await p.session.takeBackOther();
  expect(p.pays().other.at).toBe('closed');
  await soon(() => p.now().time === 'off');
});

// ---- The example shop ----

describe('on the page of the shop', () => {
  const ordered = async () => {
    const at = world();
    const counter = counterFor({ at, own: () => at, after: () => () => {} });
    await counter.order();
    return { at, counter };
  };
  test('a part goes to the order, also when the payee has made another request since', async () => {
    const { at, counter } = await ordered();
    await makeRequest(at, { reference: 'Something else' });
    const shop = page('demo/shop', at);
    shop.stage.trouble('part', true);
    await soon(() => shop.went.includes('reload'));
    expect((await counter.check()).state).toBe('part');
  });
  test('the stage knows the order there, and on the page of the payer when its request is that order', async () => {
    const at = world();
    const shop = page('demo/shop', at);
    expect(shop.now().shop).toBeNull();
    const counter = counterFor({ at: shop.world, own: () => at, after: (_, fn) => (setTimeout(fn, 5), () => {}) });
    await counter.order();
    expect(shop.now().shop).toBe('waits');
    const { link } = counter.getSnapshot().order!;
    expect(page('demo/pay', at, new URL(link).hash).now().shop).toBe('waits');
    const other = await makeRequest(at, { reference: 'Something else' });
    expect(page('demo/pay', at, new URL(other.payLink).hash).now().shop).toBeNull();
    const read = readPayLink(link, at.deployment, 'http://localhost:5175/demo');
    if (read.at !== 'ok') throw new Error(read.text);
    at.control.transfer(read.invoiceAddress, read.terms.amount);
    await counter.check();
    await soon(() => shop.now().shop === 'shipped');
    expect(page('demo/pay', at, new URL(link).hash).now().shop).toBe('shipped');
  });
  test('nodes that do not answer stand in the way of no other page', async () => {
    const at = world();
    page('demo/shop', at).stage.trouble('nodes', true);
    expect(at.control.faults()).toEqual(['chain-unreadable']);
    at.control.clear();
    page('demo/pay', at);
    expect(at.control.faults()).toEqual([]);
    expect(sideOf('demo/pay', page('demo/pay', at).now()).on).toEqual([]);
    expect(sideOf('demo/shop', page('demo/shop', at).now()).on).toEqual(['the shop cannot read BNB Chain']);
  });
  test('starting over takes the order away and stays at the shop', async () => {
    const { at } = await ordered();
    const shop = page('demo/shop', at);
    shop.stage.startOver();
    await soon(() => shop.went.length > 0);
    expect(shop.went).toEqual(['/demo/shop']);
    expect(at.ports.store.keys()).toEqual(['payeeonly.simulated-world.v1']);
  });
});
