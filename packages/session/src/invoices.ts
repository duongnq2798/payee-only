// The state of invoices on BNB Chain, for every page that shows one: contract storage and the balance waiting at the
// invoice address, read in one call (Multicall3). A receipt is not judged here: that is verifyReceipt of the library.
import { MULTICALL3, SETTLEMENT_STATUS, USDT_BNB, chainIdProblem, invoiceFactoryAbi, invoiceId, isSanctioned, remoteText, toContractTerms, type Terms } from '@zecpay/core';
import { decodeFunctionResult, encodeFunctionData, multicall3Abi, parseAbi, type Address, type Hex } from 'viem';
import type { Deployment } from './config.js';
import type { BnbCalls, Clock, Ports } from './ports.js';
import { errorText } from './rules.js';
import type { InvoiceState, RequestFacts } from './types.js';

export type InvoiceRead = { state: InvoiceState; error: null } | { state: null; error: string };

/** Invoices per call. One statusOf costs about 15000 gas; the public nodes allow far more than 100 of them. */
const PER_CALL = 100;

export function invoiceStatus(amount: bigint, totalPaid: bigint, pending: bigint): InvoiceState['status'] {
  const came = totalPaid + pending;
  if (came === 0n) return 'open';
  if (came < amount) return 'part';
  if (totalPaid < amount) return 'arrived';
  return came === amount ? 'paid' : 'overpaid';
}

const statusIndex = (totalPaid: bigint, amount: bigint): number => (totalPaid === 0n ? 0 : totalPaid < amount ? 1 : totalPaid === amount ? 2 : 3);

function stateFrom(answer: { success?: unknown; returnData?: unknown } | undefined, terms: Terms, deployment: Deployment, readAt: number): InvoiceRead {
  if (answer?.success !== true) return { state: null, error: 'the contract of this app refused the question' };
  try {
    const [status, totalPaid, pending] = decodeFunctionResult({ abi: invoiceFactoryAbi, functionName: 'statusOf', data: answer.returnData as Hex });
    const expected = statusIndex(totalPaid, terms.amount);
    if (status !== expected) return { state: null, error: `the contract of this app reports status ${remoteText(status)}, which does not fit its total (${SETTLEMENT_STATUS[expected]} expected)` };
    return {
      state: {
        invoiceId: invoiceId(terms, deployment.factory),
        amount: terms.amount,
        totalPaid,
        pending,
        status: invoiceStatus(terms.amount, totalPaid, pending),
        covered: totalPaid + pending >= terms.amount,
        readAt,
      },
      error: null,
    };
  } catch {
    return { state: null, error: 'the contract of this app answered with something that is no state of a request' };
  }
}

/** One result per request, in the same order. Never throws. */
export async function readInvoices(ports: { bnb: Pick<BnbCalls, 'getChainId' | 'readContract'>; clock: Clock }, deployment: Deployment, terms: readonly Terms[]): Promise<InvoiceRead[]> {
  if (terms.length === 0) return [];
  const all = (error: string): InvoiceRead[] => terms.map(() => ({ state: null, error }));
  const wrongChain = await chainIdProblem(ports.bnb);
  if (wrongChain) return all(wrongChain);
  const out: InvoiceRead[] = [];
  for (let i = 0; i < terms.length; i += PER_CALL) {
    const part = terms.slice(i, i + PER_CALL);
    try {
      const calls = part.map((t) => ({
        target: deployment.factory,
        allowFailure: true,
        callData: encodeFunctionData({ abi: invoiceFactoryAbi, functionName: 'statusOf', args: [toContractTerms(t)] }),
      }));
      const answers: unknown = await ports.bnb.readContract({ address: MULTICALL3, abi: multicall3Abi, functionName: 'aggregate3', args: [calls] });
      if (!Array.isArray(answers) || answers.length !== part.length) throw new Error('unexpected shape');
      const now = ports.clock.now();
      part.forEach((t, k) => out.push(stateFrom(answers[k] as { success?: unknown; returnData?: unknown }, t, deployment, now)));
    } catch (e) {
      const error = `BNB Chain could not be read (${errorText(e)})`;
      part.forEach(() => out.push({ state: null, error }));
    }
  }
  return out;
}

export async function readInvoice(ports: { bnb: Pick<BnbCalls, 'getChainId' | 'readContract'>; clock: Clock }, deployment: Deployment, terms: Terms): Promise<InvoiceRead> {
  return (await readInvoices(ports, deployment, [terms]))[0] as InvoiceRead;
}

/**
 * Whether a second node says that the amount has arrived. It hears the id and the address of the request and no other part of
 * the terms (P4), so the request must be one for USDT, as every request of this app is. Throws when it does not answer.
 */
export async function isCoveredAt(node: NonNullable<Ports['secondNode']>, deployment: Deployment, { terms, invoiceId: id, invoiceAddress }: RequestFacts): Promise<boolean> {
  const wrongChain = await chainIdProblem(node);
  if (wrongChain) throw new Error(wrongChain);
  const [[totalPaid], pending] = await Promise.all([
    node.readContract({ address: deployment.factory, abi: invoiceFactoryAbi, functionName: 'invoices', args: [id] }),
    node.readContract({ address: USDT_BNB, abi: parseAbi(['function balanceOf(address) view returns (uint256)']), functionName: 'balanceOf', args: [invoiceAddress] }),
  ]);
  return totalPaid + pending >= terms.amount;
}

/**
 * Whether requests to this payee can be made and paid at all: the right chain, the invoice contract in place, the payee
 * not on the sanctions list. Never throws; `unread` when a question had no answer.
 */
export async function checkPayee(
  ports: { bnb: BnbCalls },
  deployment: Deployment,
  payee: Address,
): Promise<{ at: 'ok' } | { at: 'no-factory' } | { at: 'flagged' } | { at: 'unread'; text: string }> {
  const wrongChain = await chainIdProblem(ports.bnb);
  if (wrongChain) return { at: 'unread', text: wrongChain };
  try {
    const [code, flagged]: [unknown, unknown] = await Promise.all([ports.bnb.getCode({ address: deployment.factory }), isSanctioned(ports.bnb, payee)]);
    if (code === undefined || code === '0x') return { at: 'no-factory' };
    // An answer of another shape says neither that the contract is there nor that the payee is not on the list.
    if (typeof code !== 'string' || !/^0x[0-9a-f]+$/i.test(code) || typeof flagged !== 'boolean') return { at: 'unread', text: 'BNB Chain gave an answer that cannot be read' };
    return flagged ? { at: 'flagged' } : { at: 'ok' };
  } catch (e) {
    return { at: 'unread', text: errorText(e) };
  }
}
