// What the tests of the simulation share: a store in memory, a deployment, and one complete payment by hand.
import {
  USDT_BNB, buildQuoteRequest, implementationAddress, invoiceAddress, invoiceFactoryAbi, toContractTerms, validateQuoteResponse, verifyReceipt,
  type QuoteRequest, type Terms, type ValidatedQuote, type VerifyResult,
} from '@zecpay/core';
import { encodeFunctionData, getAddress, parseUnits, type Hex } from 'viem';
import { SIMULATED_ROUTE_KEY, type Deployment } from '../../src/config.js';
import type { Ports, Store } from '../../src/ports.js';
import { createSimulation, type Simulation } from '../../src/sim/index.js';
import { testClock, type TestClock } from '../clock.js';

const FACTORY = getAddress(`0x${'fa'.repeat(20)}`);
export const DEPLOYMENT: Deployment = { factory: FACTORY, vaultImplementation: implementationAddress(FACTORY) };
export const PAYEE = getAddress(`0x${'aa'.repeat(20)}`);
export const MINUTE = 60_000;

export function memoryStore(): Store {
  const map = new Map<string, string>();
  return {
    get: (k) => map.get(k) ?? null,
    set: (k, v) => void map.set(k, v),
    remove: (k) => void map.delete(k),
    keys: () => [...map.keys()],
    onChange: () => () => {},
  };
}

export interface Setup extends Simulation {
  clock: TestClock;
  store: Store;
  terms(over?: Partial<Terms>): Terms;
}
export function setUp(o: { clock?: TestClock; store?: Store; speed?: number } = {}): Setup {
  const clock = o.clock ?? testClock();
  const store = o.store ?? memoryStore();
  const sim = createSimulation({ deployment: DEPLOYMENT, clock, store, page: { visible: () => true, onVisible: () => () => {}, origin: 'https://pay.example' }, speed: o.speed });
  const terms = (over: Partial<Terms> = {}): Terms => ({
    chainId: 56, token: USDT_BNB, payee: PAYEE, amount: parseUnits('25', 18), expiry: BigInt(Math.floor(clock.now() / 1000) + 86_400), reference: 'simulated invoice', salt: sim.ports.salt(), ...over,
  });
  return { ...sim, clock, store, terms };
}

export const requestFor = (ports: Ports, terms: Terms, refundTo: string, dry: boolean): QuoteRequest => buildQuoteRequest({ terms, ...DEPLOYMENT, refundTo, dry, now: ports.clock.now() });

export async function quoteFor(ports: Ports, terms: Terms, refundTo: string, indicativeAmountIn?: bigint): Promise<ValidatedQuote> {
  const req = requestFor(ports, terms, refundTo, indicativeAmountIn === undefined);
  return validateQuoteResponse(req, await ports.route.quote(req), { terms, ...DEPLOYMENT, now: ports.clock.now(), indicativeAmountIn });
}

export interface Paid {
  terms: Terms;
  depositAddress: string;
  zcashTxid: string;
  zat: bigint;
}
/** Connects, takes both quotes and sends. */
export async function pay({ ports }: Pick<Simulation, 'ports'>, terms: Terms): Promise<Paid> {
  const { transparent } = await ports.wallet.connect();
  const shown = await quoteFor(ports, terms, transparent as string);
  const real = await quoteFor(ports, terms, transparent as string, shown.amountInZat);
  const depositAddress = real.depositAddress as string;
  const zcashTxid = (await ports.wallet.send({ to: depositAddress, amount: real.amountInFormatted })) as string;
  return { terms, depositAddress, zcashTxid, zat: real.amountInZat };
}

export const settleData = (terms: Terms): Hex => encodeFunctionData({ abi: invoiceFactoryAbi, functionName: 'settle', args: [toContractTerms(terms)] });
export async function sendEvm({ ports }: Pick<Simulation, 'ports'>, tx: { to: Hex; data: Hex }, asked: () => void = () => {}): Promise<Hex> {
  const id = ports.evm.list()[0]?.id ?? '';
  return ports.evm.send({ id, account: await ports.evm.prepare(id), tx, asked });
}
export const verify = ({ ports }: Pick<Simulation, 'ports'>, r: Omit<Paid, 'zat'>): Promise<VerifyResult> =>
  verifyReceipt(r, { route: ports.route, zcash: ports.zcash, bnb: ['node A', 'node B'].map((operator) => ({ operator, read: { ...ports.bnb } })), ...DEPLOYMENT, routeKeys: [SIMULATED_ROUTE_KEY] });
export const vaultOf = (terms: Terms): Hex => invoiceAddress(terms, DEPLOYMENT);
