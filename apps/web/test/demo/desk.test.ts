import { createPaySession, createSettleSession, type Ports } from '@payeeonly/session';
import { describe, expect, test } from 'vitest';
import { deskFor, type Desk } from '../../src/demo/desk.ts';
import { makeRequest } from '../../src/example/example.ts';
import type { SimulatedWorld } from '../../src/ground/simulated.ts';
import { soon, world } from './world.ts';

/** A payer in front of a request, whose wallet asks at a desk. */
async function payer() {
  const at = world();
  const { ports, desk } = deskFor(at);
  const facts = await makeRequest(at);
  const session = createPaySession({ link: facts.payLink, deployment: at.deployment, ports });
  session.start();
  session.acceptTerms(true);
  await soon(() => session.getSnapshot().wallet.at === 'found');
  return { at, ports, desk, facts, session };
}
const asked = (desk: Desk, ask: string): Promise<void> => soon(() => desk.question()?.ask === ask);

describe('the simulated wallets ask a person', () => {
  test('connect and pay: declined, the page says so, and it can be asked again; approved, it goes on', async () => {
    const { at, desk, session } = await payer();
    const { getSnapshot: now } = session;
    const heard: Array<string | undefined> = [];
    desk.subscribe(() => heard.push(desk.question()?.ask));

    void session.connect();
    await asked(desk, 'connect');
    expect(now().wallet.at).toBe('connecting');
    desk.answer(false);
    await soon(() => now().wallet.at === 'found');
    // Noir Wallet names no reason, so the app cannot say more than that it did not connect.
    expect(now().wallet).toMatchObject({ notice: { code: 'CONNECT_FAILED', text: expect.stringContaining('If you declined, connect again') } });

    void session.connect();
    await asked(desk, 'connect');
    desk.answer(true);
    await soon(() => now().blockers.length === 0);

    void session.pay();
    await asked(desk, 'pay');
    const { pay } = now();
    // What the wallet shows is what the page tells the person to compare.
    expect(desk.question()).toEqual({ ask: 'pay', to: pay.at === 'wallet' && pay.depositAddress, amount: pay.at === 'wallet' && pay.zec, fee: '0.0002' });
    desk.answer(false);
    await soon(() => now().pay.at === 'idle');
    expect(now().pay).toMatchObject({ notice: { code: 'DECLINED' } });
    expect(at.control.faults()).toEqual([]);

    void session.pay();
    await asked(desk, 'pay');
    desk.answer(true);
    await soon(() => now().pay.at === 'sent');
    session.stop();
    expect(heard).toEqual(['connect', undefined, 'connect', undefined, 'pay', undefined, 'pay', undefined]);
  });

  test('settle: the page says that the wallet has it for as long as the question lies there', async () => {
    const { at, ports, desk, facts, session } = await payer();
    void session.connect();
    await asked(desk, 'connect');
    desk.answer(true);
    await soon(() => session.getSnapshot().blockers.length === 0);
    void session.pay();
    await asked(desk, 'pay');
    desk.answer(true);
    await soon(() => session.getSnapshot().pay.at === 'sent');
    at.control.advance(9 * 60_000);
    session.stop();

    const settle = createSettleSession({ deployment: at.deployment, ports });
    settle.start();
    void settle.settle([facts]);
    await asked(desk, 'settle');
    expect(settle.getSnapshot().settle.at).toBe('wallet');
    desk.answer(false);
    await soon(() => settle.getSnapshot().settle.at === 'idle');
    void settle.settle([facts]);
    await asked(desk, 'settle');
    desk.answer(true);
    await soon(() => settle.getSnapshot().settle.at === 'done');
    settle.stop();
    expect(at.control.faults()).toEqual([]);
  });

  test('shield, then sign: declined first, approved after it, and the page goes on each time', async () => {
    const { at, desk, session } = await payer();
    const { getSnapshot: now } = session;
    at.control.set('wallet-transparent-only');
    void session.connect();
    await asked(desk, 'connect');
    desk.answer(true);
    const enough = (): unknown => { const { wallet } = now(); return wallet.at === 'connected' && wallet.enough; };
    // Transparent funds on the address are a history, whatever an index says (docs/SESSION.md P6).
    await soon(() => now().blockers.some((b) => b.code === 'HISTORY_ACCEPT'));
    session.acceptHistory(true);
    await soon(() => now().blockers.length === 0 && enough() === 'after-shielding');

    void session.shield();
    await asked(desk, 'shield');
    expect(now().shield.at).toBe('wallet');
    desk.answer(false);
    await soon(() => now().shield.at === 'idle');
    expect(now().shield).toMatchObject({ notice: { code: 'SHIELD_DECLINED' } });
    void session.shield();
    await asked(desk, 'shield');
    desk.answer(true);
    await soon(() => now().shield.at === 'moving');
    at.control.advance(75_000);
    await soon(() => enough() === 'yes' && now().shield.at === 'idle' && now().blockers.length === 0);

    void session.pay();
    await asked(desk, 'pay');
    desk.answer(true);
    await soon(() => now().pay.at === 'sent');
    at.control.advance(9 * 60_000);
    await session.checkNow();
    await soon(() => now().proof.at === 'ready');
    void session.signReceipt('Order 4711');
    await asked(desk, 'sign');
    // The whole of what is signed can be read before it is.
    expect(desk.question()).toMatchObject({ ask: 'sign', text: expect.stringMatching(/this payment was mine[\s\S]*Order 4711/) });
    desk.answer(false);
    await soon(() => now().proof.at === 'ready');
    expect(now().proof).toMatchObject({ notice: { code: 'PROOF_DECLINED' } });
    void session.signReceipt('Order 4711');
    await asked(desk, 'sign');
    desk.answer(true);
    await soon(() => now().proof.at === 'signed');
    session.stop();
    expect(at.control.faults()).toEqual(['wallet-transparent-only']);
  });

  test('a newer question ends an open one as declined, and a switch that was on stays on', async () => {
    const at: SimulatedWorld = world();
    const { ports, desk }: { ports: Ports; desk: Desk } = deskFor(at);
    at.control.set('wallet-connect-declined');
    const first = ports.wallet.connect();
    const second = ports.wallet.connect();
    await expect(first).rejects.toThrow();
    desk.answer(true);
    await expect(second).rejects.toThrow();
    expect(at.control.faults()).toEqual(['wallet-connect-declined']);
    expect(desk.question()).toBeNull();
  });
});
