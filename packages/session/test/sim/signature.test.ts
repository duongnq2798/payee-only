// The signature of the simulated route, and what the real ports say of it (docs/SESSION.md rule M14).
import { ROUTE_QUOTE_KEYS, checkQuoteSignature, encodePayLink } from '@zecpay/core';
import { describe, expect, it, vi } from 'vitest';
import { payPorts } from '../../src/browser/pay.js';
import { payerPorts } from '../../src/browser/payer.js';
import { SIMULATED_ROUTE_KEY } from '../../src/config.js';
import { createPaySession } from '../../src/pay/session.js';
import type { SimulatedFault } from '../../src/sim/index.js';
import { fakeLocalStorage, fakeWindow } from '../browser/fakes.js';
import { settled } from '../clock.js';
import { DEPLOYMENT, requestFor, setUp, type Setup } from './setup.js';

/** A payer who is ready to press Pay over the simulated ports, or over them with a part changed. */
async function payer(change: Partial<Setup['ports']> = {}) {
  const s = setUp();
  const ports = { ...s.ports, ...change };
  const session = createPaySession({ link: encodePayLink('https://pay.example', s.terms({ reference: 'simulated' }), DEPLOYMENT), deployment: DEPLOYMENT, ports });
  session.start();
  session.acceptTerms(true);
  await settled();
  await session.connect();
  await settled();
  return { ...s, session };
}
const realWindow = () => fakeWindow({ localStorage: fakeLocalStorage(), navigator: {}, document: new EventTarget(), location: { origin: 'https://pay.example' } });
const quote = async (dry: boolean, ...faults: SimulatedFault[]) => {
  const s = setUp();
  faults.forEach(s.control.set);
  const me = (await s.ports.wallet.connect()).transparent as string;
  return { s, answer: await s.ports.route.quote(requestFor(s.ports, s.terms(), me, dry)) };
};

describe('M14 the simulated route signs with a key of its own', () => {
  it.each([true, false])('the simulated ports take its quote, dry: %s, and the real ones never do', async (dry) => {
    const { s, answer } = await quote(dry);
    expect(await s.ports.quoteSignature(answer)).toBe('valid');
    for (const real of [payerPorts(realWindow()), payPorts(realWindow())]) expect(await real.quoteSignature(answer)).toBe('invalid');
    expect(ROUTE_QUOTE_KEYS).not.toContain(SIMULATED_ROUTE_KEY);
    expect(await checkQuoteSignature(answer)).toBe('invalid');
  });
  it('a quote for a simulated key asks no wallet when the real check stands before it', async () => {
    const { session, control } = await payer({ quoteSignature: payerPorts(realWindow()).quoteSignature });
    // Even the amount for the screen is refused.
    expect(session.getSnapshot().quote).toMatchObject({ at: 'refused', why: 'unsafe' });
    await session.pay();
    expect(control.calls()).toMatchObject({ routeQuoteReal: 0, walletSend: 0 });
  });
  it('another deposit address on the way: nothing is sent, and the next press works', async () => {
    const { answer, s } = await quote(false, 'quote-swapped');
    expect(await s.ports.quoteSignature(answer)).toBe('invalid');
    const { session, control } = await payer();
    control.set('quote-swapped');
    await session.pay();
    expect(session.getSnapshot().pay).toMatchObject({ at: 'idle', notice: { code: 'QUOTE_SIGNATURE' } });
    expect(control.calls().walletSend).toBe(0);
    control.clear('quote-swapped');
    await session.pay();
    expect(session.getSnapshot().pay.at).toBe('sent');
  });
  it('the record of the deposit address holds the quote with its signature', async () => {
    const { answer, s } = await quote(false);
    const { quoteResponse } = await s.ports.route.status(answer.quote.depositAddress as string);
    expect(await s.ports.quoteSignature(quoteResponse)).toBe('valid');
  });
  it('a browser without Ed25519: the check says so, and so does the page', async () => {
    const old = vi.spyOn(Object.getPrototypeOf(crypto.subtle) as SubtleCrypto, 'importKey').mockRejectedValue(new Error('unknown algorithm'));
    try {
      const { session, control } = await payer();
      // Before the press, and before anything is shielded for a payment that cannot start here.
      expect(session.getSnapshot()).toMatchObject({ quote: { at: 'refused', why: 'unsafe', text: expect.stringContaining('too old') as string }, blockers: [{ code: 'QUOTE_REFUSED' }] });
      await session.pay();
      expect(control.calls().walletSend).toBe(0);
    } finally {
      old.mockRestore();
    }
  });
});

describe('M15 the simulated pools', () => {
  it('agree with the route, also when the price moves', async () => {
    const { session, control } = await payer();
    control.movePrice(8);
    await session.pay();
    expect(session.getSnapshot().pay).toMatchObject({ at: 'ask-price', market: null });
  });
  it('ZEC is worth more there: the payer is asked with both numbers', async () => {
    const { session, control } = await payer();
    control.set('market-apart');
    await session.pay();
    const { pay } = session.getSnapshot();
    expect(pay).toMatchObject({ at: 'ask-price', market: { percent: 11 } });
    await session.pay({ acceptZat: pay.at === 'ask-price' ? pay.nowZat : 0n });
    expect(session.getSnapshot().pay.at).toBe('sent');
  });
});
