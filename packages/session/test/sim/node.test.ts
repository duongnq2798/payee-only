// What the simulated BNB Chain answers to every question the app and the library ask a reader, and how often it is asked
// for that. Recorded with a public client of viem that had all its actions.
import { invoiceFactoryAbi, invoiceId, invoiceSettledEvent, type BnbReader } from '@zecpay/core';
import { zeroHash, type Hex } from 'viem';
import { beforeAll, describe, expect, test } from 'vitest';
import type { Bnb } from '../../src/ports.js';
import { ended, errorLines, errorSeen } from '../browser/record.js';
import { DEPLOYMENT, MINUTE, pay, sendEvm, settleData, setUp, type Setup } from './setup.js';

type Reader = Required<BnbReader> & Pick<Bnb, 'waitForTransactionReceipt'>;
let s: Setup;
let reader: Reader;
let hash: Hex;
let id: Hex;
let block: bigint;
beforeAll(async () => {
  s = setUp();
  const terms = { ...s.terms(), salt: `0x${'5a'.repeat(32)}` as Hex };
  await pay(s, terms);
  await s.clock.advance(30 * MINUTE);
  hash = await sendEvm(s, { to: DEPLOYMENT.factory, data: settleData(terms) });
  id = invoiceId(terms, DEPLOYMENT.factory);
  reader = s.ports.bnb as Reader;
  block = (await reader.getTransactionReceipt({ hash })).blockNumber;
});

const QUESTIONS: Record<keyof Reader, (known: boolean) => Promise<unknown>> = {
  getChainId: () => reader.getChainId(),
  getCode: (known) => reader.getCode({ address: known ? DEPLOYMENT.factory : `0x${'99'.repeat(20)}` }),
  getBlock: (known) => reader.getBlock({ blockNumber: known ? block : block + 1_000_000n }),
  getTransaction: () => reader.getTransaction({ hash }),
  getTransactionReceipt: (known) => reader.getTransactionReceipt({ hash: known ? hash : zeroHash }),
  getBlockReceipts: (known) => reader.getBlockReceipts({ blockNumber: known ? block : 1n }),
  getLogs: () => reader.getLogs({ address: DEPLOYMENT.factory, event: invoiceSettledEvent, args: { invoiceId: id }, fromBlock: block, toBlock: block }),
  readContract: (known) => reader.readContract({ address: known ? DEPLOYMENT.factory : `0x${'99'.repeat(20)}`, abi: invoiceFactoryAbi, functionName: 'invoices', args: [id] }),
  waitForTransactionReceipt: (known) => reader.waitForTransactionReceipt({ hash: known ? hash : zeroHash }),
};
async function seen(name: keyof Reader, known: boolean) {
  const before = s.control.calls().bnb ?? 0;
  const end = await ended(QUESTIONS[name](known));
  return { questions: (s.control.calls().bnb ?? 0) - before, ...('error' in end ? { error: errorLines(end.error) } : end) };
}

describe.each(Object.keys(QUESTIONS) as Array<keyof Reader>)('%s', (name) => {
  test('what is there', async () => expect(await seen(name, true)).toMatchSnapshot());
  test('what is not there', async () => expect(await seen(name, false)).toMatchSnapshot());
  test('while the chain does not answer', async () => {
    s.control.set('chain-unreadable');
    const r = await seen(name, true);
    s.control.clear();
    // Asked once: nothing waits for a timer of the system.
    expect(r.questions).toBe(1);
    expect(r).toMatchSnapshot();
  });
});

test('a call that reverts keeps the name of its error', async () => {
  const e = await ended(reader.readContract({ address: DEPLOYMENT.factory, abi: invoiceFactoryAbi, functionName: 'settle' as 'invoices', args: [{ token: `0x${'00'.repeat(20)}`, payee: DEPLOYMENT.factory, amount: 0n, expiry: 1n, refHash: zeroHash }] as never }));
  expect('error' in e && errorSeen(e.error)).toMatchSnapshot();
});
