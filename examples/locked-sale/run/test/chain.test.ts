import { refHash, invoiceId } from '@zecpay/core';
import { decodeFunctionData, getAddress, type Address } from 'viem';
import { describe, expect, it } from 'vitest';
import { ACTIONS, callFor, isDone } from '../src/actions.ts';
import { FACTORY, GRACE, PRICE, SALE, itemAddress, nextExpiry, openSale, plannedTerms, recipientProblem, saleAbi, stageOf, termsFor, type Facts, type SaleFacts } from '../src/chain.ts';
import { payProblem } from '../src/run.ts';

const SELLER = getAddress('0x70997970c51812dc3a010c7d01b50e0d17dc79c8'); // a public test address
const BUYER = getAddress('0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc');
const NOW = 1_798_000_000;
const item = itemAddress(SELLER, 1);
const terms = termsFor({ seller: SELLER, item, expiry: nextExpiry(NOW), simulated: false });
const sale: SaleFacts = { id: invoiceId(terms, FACTORY), terms, open: true, recipient: BUYER, totalPaid: 0n, pending: 0n };
const facts = (x: Partial<Facts> = {}): Facts => ({ seller: SELLER, item, block: 100n, now: NOW, finalized: 98n, factoryThere: true, saleThere: true, itemThere: true, holder: SELLER, approved: false, sale: null, ...x });
const locked = (x: Partial<SaleFacts> = {}, y: Partial<Facts> = {}): Facts => facts({ holder: SALE, sale: { ...sale, ...x }, ...y });

describe('where the run stands', () => {
  it.each([
    ['no-factory', facts({ factoryThere: false })],
    ['deploy-sale', facts({ saleThere: false })],
    ['deploy-item', facts({ itemThere: false, holder: null })],
    ['approve', facts()],
    ['open', facts({ approved: true })],
    ['pay', locked()],
    ['pay', locked({ pending: PRICE - 1n })],
    ['hand-over', locked({ pending: PRICE })],
    ['hand-over', locked({ totalPaid: PRICE })],
    // Money that is there wins over every deadline.
    ['hand-over', locked({ totalPaid: PRICE }, { now: Number(terms.expiry) + GRACE + 1 })],
    ['expired', locked({}, { now: Number(terms.expiry) })],
    ['expired', locked({}, { now: Number(terms.expiry) + GRACE })],
    ['take-back', locked({}, { now: Number(terms.expiry) + GRACE + 1 })],
    ['done', facts({ holder: BUYER, sale: { ...sale, open: false, totalPaid: PRICE } })],
    // The buyer may pass the item on. The sale is still over.
    ['done', facts({ holder: FACTORY as Address, sale: { ...sale, open: false, totalPaid: PRICE } })],
    ['approve', facts({ sale: { ...sale, open: false } })],
    ['lost', facts({ holder: BUYER })],
  ] as const)('%s', (stage, f) => expect(stageOf(f)).toBe(stage));
});

describe('the terms', () => {
  it('expire at a midnight that is 24 to 48 hours away', () => {
    for (let t = NOW; t < NOW + 86_400; t += 997) {
      const e = nextExpiry(t);
      expect(e % 86_400).toBe(0);
      expect(e - t).toBeGreaterThanOrEqual(86_400);
      expect(e - t).toBeLessThanOrEqual(2 * 86_400);
    }
  });
  it('keep the request of the open sale, whatever day it is, and make a new one after a sale was taken back', () => {
    expect(plannedTerms(locked({}, { now: NOW + 86_400 }), false)).toEqual(terms);
    expect(plannedTerms(facts({ now: NOW + 5 * 86_400, sale: { ...sale, open: false } }), false).expiry).toBe(BigInt(nextExpiry(NOW + 5 * 86_400)));
  });
  it('give a rehearsal another request than a real sale', () => {
    const simulated = termsFor({ seller: SELLER, item, expiry: nextExpiry(NOW), simulated: true });
    expect(simulated.reference.startsWith('[simulation] ')).toBe(true);
    expect(refHash(simulated)).not.toBe(refHash(terms));
  });
  it('are exactly what the sale is opened with', () => {
    const { functionName, args } = decodeFunctionData({ abi: saleAbi, data: openSale(item, BUYER, terms).data });
    expect([functionName, args]).toEqual(['open', [item, 1n, BUYER, PRICE, terms.expiry, refHash(terms)]]);
  });
});

it('no transaction exists for a step the chain is not at', () => {
  expect(callFor('hand-over', locked(), 1, null)).toBeNull();
  expect(callFor('deploy-sale', facts(), 1, null)).toBeNull();
  expect(callFor('open', facts({ approved: true }), 1, null)).toBeNull();
  expect(callFor('hand-over', locked({ pending: PRICE }), 1, null)?.to).toBe(SALE);
});

it('a step counts as done only by what the chain shows, never by an answer of a node that lags', () => {
  const at = (f: Facts): string[] => ACTIONS.filter((a) => isDone(a, f));
  expect(at(facts({ saleThere: false, itemThere: false }))).toEqual([]);
  expect(at(facts())).toEqual(['deploy-sale', 'deploy-item']);
  expect(at(facts({ approved: true }))).toEqual(['deploy-sale', 'deploy-item', 'approve']);
  expect(at(locked())).toEqual(['deploy-sale', 'deploy-item', 'approve', 'open']);
  expect(at(facts({ holder: BUYER, sale: { ...sale, open: false } }))).toEqual([...ACTIONS]);
});

describe('the buyer', () => {
  const problem = (a: string, code?: `0x${string}`): string | null => recipientProblem(a, { seller: SELLER, item }, code);
  it('is an account with a checksummed address', () => {
    expect(problem(BUYER)).toBeNull();
    expect(problem(BUYER, '0x')).toBeNull();
    expect(problem(BUYER, `0xef0100${'11'.repeat(20)}`)).toBeNull();
  });
  it('is not the seller, no contract, and not a text that looks like an address', () => {
    for (const a of [SELLER, SALE, item, FACTORY, BUYER.toLowerCase(), `${BUYER} `, '', '0x0000000000000000000000000000000000000000']) expect(problem(a), a).not.toBeNull();
    expect(problem(BUYER, '0x6001')).not.toBeNull();
  });
});

describe('the payment', () => {
  it('is possible only for the open sale, once its block is final', () => {
    expect(payProblem(locked({}, { finalized: 100n }), sale.id, 100n)).toBeNull();
    expect(payProblem(locked({}, { finalized: 99n }), sale.id, 100n)).toContain('final');
    expect(payProblem(locked(), sale.id, undefined)).toContain('final');
  });
  it.each([
    ['before the item is locked', facts({ approved: true })],
    ['when the price is there', locked({ pending: PRICE })],
    ['after the expiry', locked({}, { now: Number(terms.expiry) })],
    ['after the sale', facts({ holder: BUYER, sale: { ...sale, open: false } })],
  ])('is off %s', (_t, f) => expect(payProblem({ ...f, finalized: 1000n }, sale.id, 1n)).not.toBeNull());
  it('is off for another request', () => expect(payProblem(locked({}, { finalized: 100n }), `0x${'00'.repeat(32)}`, 1n)).toContain('another request'));
});
