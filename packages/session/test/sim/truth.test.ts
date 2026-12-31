// Is everything simulated recognisable, and does the simulation tell the truth about its own world?
import { encodeReceiptLink } from '@zecpay/core';
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../../src/config.js';
import { factsOf } from '../../src/links.js';
import { createPaySession } from '../../src/pay/session.js';
import { createBook } from '../../src/payee/book.js';
import { createRequest } from '../../src/payee/draft.js';
import { createSettleSession } from '../../src/payee/settle.js';
import { createReceiptSession } from '../../src/receipt/session.js';
import { namedAddress } from '../../src/sim/world.js';
import { settled } from '../clock.js';
import { DEPLOYMENT, MINUTE, PAYEE, pay, setUp } from './setup.js';

const plain = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (typeof x === 'bigint' ? `${x}` : x));

async function whole() {
  const s = setUp();
  const { ports } = s;
  const book = createBook({ deployment: DEPLOYMENT, ports });
  const made = await createRequest({ payee: PAYEE, amount: '25', expiry: Math.floor(s.clock.now() / 1000) + 86_400, reference: '' }, { deployment: DEPLOYMENT, ports, book });
  if (!('facts' in made)) throw new Error(plain(made));
  const session = createPaySession({ link: made.facts.payLink, deployment: DEPLOYMENT, ports });
  return { ...s, book, session, facts: made.facts };
}
async function paid() {
  const w = await whole();
  w.session.start();
  await settled();
  w.session.acceptTerms(true);
  await w.session.connect();
  await settled();
  await w.session.pay();
  await settled();
  const p = w.session.getSnapshot().pay;
  if (p.at !== 'sent') throw new Error(plain(p));
  return { ...w, receiptLink: p.receiptLink };
}

describe('T3 every snapshot says that it is simulated', () => {
  test('T3 the payer, the settle and the receipt', async () => {
    const w = await paid();
    expect(w.session.getSnapshot().simulated).toBe(true);
    expect(createSettleSession({ deployment: DEPLOYMENT, ports: w.ports }).getSnapshot().simulated).toBe(true);
    expect(createReceiptSession({ link: w.receiptLink, deployment: DEPLOYMENT, ports: w.ports }).getSnapshot().simulated).toBe(true);
    expect(createPaySession({ link: 'nonsense', deployment: DEPLOYMENT, ports: w.ports }).getSnapshot().simulated).toBe(true);
  });
  test('T3 the list of the payee', async () => {
    const w = await whole();
    expect(w.book.getSnapshot()).toMatchObject({ simulated: true });
  });
});

describe('T3 storage and names', () => {
  test('T3 no key of a simulation is a key of the app, and nothing real is in it', async () => {
    const w = await paid();
    const keys = w.store.keys();
    expect(keys.filter((k) => !k.startsWith('payeeonly.sim.v1.') && k !== 'payeeonly.simulated-world.v1')).toEqual([]);
    expect(keys.length).toBeGreaterThanOrEqual(4);
    expect(keys.map((k) => w.store.get(k)).join()).not.toMatch(/u1simulated|24\.9/);
    w.session.stop();
  });
  test('T3 the table of a simulated list says so in every row', async () => {
    const w = await whole();
    const rows = w.book.csv().trim().split('\r\n').slice(1);
    expect(rows.length).toBe(1);
    expect(rows.every((r) => r.includes('[simulation]'))).toBe(true);
  });
  test('T3 the receipt names no service as if it were real, and gives no link', async () => {
    const w = await paid();
    w.session.stop();
    await w.clock.advance(9 * MINUTE);
    const r = createReceiptSession({ link: w.receiptLink, deployment: DEPLOYMENT, ports: w.ports });
    await r.check();
    const { check } = r.getSnapshot();
    if (check.at !== 'done') throw new Error(plain(check));
    expect(check.result.checks.map((c) => c.url)).toEqual([null, null, null, null, null, null]);
    expect(check.asked.every((a) => a.source.includes('simulated'))).toBe(true);
    expect(check.result.checks.slice(1).every((c) => c.source.includes('simulated'))).toBe(true);
  });
  test('T3 the sentence about the sources does not call the simulated ones public services run by others', async () => {
    const w = await paid();
    w.session.stop();
    await w.clock.advance(9 * MINUTE);
    const r = createReceiptSession({ link: w.receiptLink, deployment: DEPLOYMENT, ports: w.ports });
    await r.check();
    const { check } = r.getSnapshot();
    if (check.at !== 'done') throw new Error(plain(check));
    expect(check.result.trust.statement).toContain('simulated source A');
    expect(check.result.trust.statement).not.toContain('public services run by others');
  });
});

describe('the simulated world does not contradict itself', () => {
  test('a refund that reached the refund address is part of its public history', async () => {
    const s = setUp();
    s.control.set('route-refund');
    const t = s.terms();
    const p = await pay(s, t);
    await s.clock.advance(20 * MINUTE);
    const record = await s.ports.route.status(p.depositAddress);
    expect(record.status).toBe('REFUNDED');
    const refundTo = (await s.ports.wallet.account())?.transparent as string;
    // SPEC section 2: the refund is a public Zcash transaction to this address.
    expect(await s.ports.history(refundTo)).toMatchObject({ outcome: 'HAS_HISTORY', txCount: 1 });
    // And so is the payment to the deposit address (docs/SESSION.md section 9).
    expect((await s.ports.history(p.depositAddress)).outcome).toBe('HAS_HISTORY');
    s.control.set('history-unreadable');
    expect((await s.ports.history(refundTo)).outcome).toBe('COULD_NOT_CHECK');
  });
  test('a payer who declines to connect is told that, and not to unlock the wallet', async () => {
    const w = await whole();
    w.control.set('wallet-connect-declined');
    w.session.start();
    await settled();
    await w.session.connect();
    const { wallet } = w.session.getSnapshot();
    if (wallet.at !== 'found') throw new Error(wallet.at);
    // Noir Wallet 2.3.0 gives every zcash error the code -32603, so the page never gets 4001 (wallet facts).
    expect(wallet.notice?.text).toContain('declined');
    expect(wallet.notice?.text).not.toContain('Unlock it');
  });
  test('the duration is the one the documents name, and the route is asked before anything is delivered', async () => {
    const w = await paid();
    await w.clock.advance(7 * MINUTE);
    const before = w.session.getSnapshot().pay;
    expect(before.at === 'sent' && before.track.stage).toBe('converting');
    await w.clock.advance(2 * MINUTE);
    const after = w.session.getSnapshot().pay;
    expect(after.at === 'sent' && after.track.stage).toBe('delivered');
    expect(LIMITS.pollMs).toBeLessThan(MINUTE);
    w.session.stop();
  });
  test('a simulated receipt opened over a changed link is not verified', async () => {
    const w = await paid();
    w.session.stop();
    await w.clock.advance(9 * MINUTE);
    const forged = { ...w.facts.terms, amount: w.facts.terms.amount + 1n };
    const txid = w.receiptLink.split('.').at(-1) as string;
    const deposit = w.receiptLink.split('.').at(-2) as string;
    const r = createReceiptSession({ link: encodeReceiptLink('https://pay.example', { terms: forged, depositAddress: deposit, zcashTxid: txid }, DEPLOYMENT), deployment: DEPLOYMENT, ports: w.ports });
    await r.check();
    const { check } = r.getSnapshot();
    expect(check.at === 'done' && check.result.verdict.code).toBe('NOT_VERIFIABLE');
    expect(factsOf(forged, DEPLOYMENT, 'https://pay.example').invoiceAddress).not.toBe(w.facts.invoiceAddress);
  });
});

test('a simulated address spells its name, and a name that an address cannot hold is refused', () => {
  expect(namedAddress('t1SimuLatedDeposit', 1)).toMatch(/^t1SimuLatedDeposit/);
  // A capital O, a zero, a capital I and a small L do not occur in an address.
  for (const c of 'O0Il') expect(() => namedAddress(`t1Simu${c}`)).toThrow(c);
});
