// Fakes for the tests of the payer's session. Every value is made up: nobody holds a key for an address of this file.
import { ASSET_ID_USDT_BNB, ASSET_ID_ZEC, USDT_BNB, formatZatoshi, invoiceFactoryAbi, scriptToAddress, type QuoteRequest, type QuoteSignature, type RouteToken, type Terms, type ZcashTxInfo } from '@zecpay/core';
import { encodeFunctionResult, parseUnits, type Address, type Hex } from 'viem';
import { LIMITS, MARKET } from '../../src/config.js';
import { factsOf } from '../../src/links.js';
import { createPaySession } from '../../src/pay/session.js';
import { countingId, type Attempt, type KnownTxid, type PayRecord, type TxidSource } from '../../src/pay/record.js';
import type { Bnb, Ports, Route, ZcashAccount } from '../../src/ports.js';
import type { PaySession, PaySnapshot, PayView } from '../../src/types.js';
import { settled, testClock, type TestClock } from '../clock.js';

export const DEPLOYMENT = { factory: '0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97', vaultImplementation: '0x9A2aBf43351Ef70c130A7a73EDa0a242dA5E69E4' } as const;
export const ORIGIN = 'https://pay.example';
export const MINUTE = 60_000;

/** A mainnet t1 address with a valid checksum whose hash is one byte repeated. */
export const tAddress = (byte: number): string => scriptToAddress(Uint8Array.from([0x76, 0xa9, 20, ...new Uint8Array(20).fill(byte), 0x88, 0xac])) as string;
export const MINE = tAddress(1);
export const OTHER = tAddress(2);
/** The deposit address of the n-th real quote, from 1. */
export const deposit = (n: number): string => tAddress(100 + n);
export const SHIELDED = `u1${'synthetic0shielded0address0'.repeat(4)}`;
export const TXID = 'ab'.repeat(32);
export const TXID_2 = 'cd'.repeat(32);

export function later<T>(): { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void } {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}

/** An error as the adapter hands it on: the wallet's text and the provider's code. */
export const walletError = (message: string, providerCode: number, name = 'Error'): Error => Object.assign(new Error(message), { name, providerCode });
export const DECLINE = (): Error => walletError('User rejected the transaction', -32603);

/** The answer of a pool whose average over the time asked for is this price. */
export function observed(price: number | null): unknown {
  if (price === null) throw new Error('synthetic: the pool does not answer');
  const tick = Math.round(Math.log(price) / Math.log(1.0001));
  return [[-1000n, -1000n + BigInt(tick * MARKET.seconds)], [0n, 0n]];
}

/** A full answer of the route about a payment of `world`: the record holds the quote it is about. */
export const recordOf = (w: { facts: { terms: Terms; invoiceAddress: string } }, depositAddress: string, more: Record<string, unknown> = {}, quoteRequest: Record<string, unknown> = {}) => ({
  status: 'PENDING_DEPOSIT',
  swapDetails: {},
  quoteResponse: { quote: { depositAddress }, quoteRequest: { dry: false, recipient: w.facts.invoiceAddress, amount: w.facts.terms.amount.toString(), refundTo: MINE, ...quoteRequest } },
  ...more,
});

/** What all tabs of one browser share. */
export interface Browser {
  data: Map<string, string>;
  held: Set<string>;
  tabs: Array<(key: string | null) => void>;
}
export const browser = (): Browser => ({ data: new Map(), held: new Set(), tabs: [] });

/** An attempt of a seeded record. `source` and `sentAt` are those of its `txid`; `expired`: an id of the wallet that does not count any more. */
export interface Seed extends Partial<Omit<Attempt, 'ids'>> {
  source?: TxidSource;
  sentAt?: number | null;
  expired?: string | null;
}

export type World = ReturnType<typeof world>;

export function world(o: { clock?: TestClock; browser?: Browser; amount?: bigint; expiresInMs?: number; simulated?: boolean; reference?: string } = {}) {
  const clock = o.clock ?? testClock();
  const b = o.browser ?? browser();
  const terms: Terms = {
    chainId: 56,
    token: USDT_BNB,
    payee: '0x1111111111111111111111111111111111111111',
    amount: o.amount ?? parseUnits('25', 18),
    expiry: BigInt(Math.floor((clock.now() + (o.expiresInMs ?? 24 * 60 * MINUTE)) / 1000)),
    reference: o.reference ?? 'Invoice 2027-001',
    salt: `0x${'07'.repeat(32)}`,
  };
  const facts = factsOf(terms, DEPLOYMENT, ORIGIN);
  const key = `payeeonly.${o.simulated ? 'sim.' : ''}v1.pay.${facts.invoiceId}`;

  /** Everything that left the page, in order. */
  const calls: string[] = [];
  const count = (what: string): number => calls.filter((c) => c === what || c.startsWith(`${what} `)).length;

  const w = {
    clock,
    browser: b,
    terms,
    facts,
    key,
    calls,
    count,
    // ---- What the fakes answer. A test changes it. ----
    walletThere: true as unknown,
    version: (): unknown => 'another',
    account: null as unknown,
    connectAnswer: null as null | (() => Promise<unknown>),
    accountAnswer: null as null | (() => Promise<unknown>),
    balance: async (): Promise<unknown> => ({ available: '1.5', shielded: '1.6' }),
    maximum: async (): Promise<unknown> => ({ maxAmount: '1.4', fee: '0.0001' }),
    send: async (_a: { to: string; amount: string }): Promise<unknown> => TXID,
    sign: async (_message: string): Promise<unknown> => ({ signature: '1f'.repeat(65) }),
    shield: async (): Promise<unknown> => TXID_2,
    walletListeners: [] as Array<() => void>,
    /** Zatoshi the route asks, for a dry and for a real quote. */
    price: { dry: 5_000_000n, real: 5_000_000n },
    quoteChange: (answer: Record<string, any>, _req: QuoteRequest): unknown => answer,
    quoteFails: null as null | (() => unknown),
    /** What the check of the route's signature on an answer says. */
    signature: async (_answer: unknown): Promise<unknown> => 'valid',
    realQuotes: 0,
    tokens: async (): Promise<unknown> => [
      { assetId: ASSET_ID_ZEC, decimals: 8, blockchain: 'zec', symbol: 'ZEC', price: 500 },
      { assetId: ASSET_ID_USDT_BNB, decimals: 18, blockchain: 'bsc', symbol: 'USDT', price: 1 },
    ] satisfies RouteToken[],
    status: async (_depositAddress: string): Promise<unknown> => ({ status: 'PENDING_DEPOSIT', swapDetails: {} }),
    submit: async (): Promise<unknown> => ({ status: 'KNOWN_DEPOSIT_TX', swapDetails: {} }),
    chain: { id: 56 as unknown, code: '0x60' as Hex, flagged: false, paid: 0n, pending: 0n, fails: false },
    /** What the second operator says of the same request. */
    second: { id: 56 as unknown, paid: 0n, pending: 0n, fails: false, args: [] as unknown[] },
    /** The price of ZEC in USDT that each pool gives; null for one without an answer. */
    pools: [null, null, null] as Array<number | null>,
    zcashTx: async (_txid: string): Promise<unknown> => null,
    history: async (_address: string, _upTo?: number): Promise<unknown> => ({ outcome: 'NO_HISTORY_SEEN', hasHistory: false, txCount: 0, source: 'fake', answers: [] }),
    /** What the look at the bridge finds. */
    bridge: async (): Promise<unknown> => ({ moving: true }),
    visible: true,
    visibleListeners: [] as Array<() => void>,
    /** Faults of the store, for the keys of payments. */
    storeSet: null as null | ((key: string, value: string) => void),
    storeGet: null as null | ((key: string, value: string | null) => string | null),
    /** Record writes made while nobody held the tab lock. */
    unlockedWrites: 0,
  };
  type W = typeof w;

  const say = async (what: string, answer: () => Promise<unknown>): Promise<any> => {
    calls.push(what);
    return answer();
  };
  const account = (): ZcashAccount | null => (w.account === null ? null : typeof w.account === 'string' ? { chainId: 'zcash:mainnet', transparent: w.account, shielded: SHIELDED } : (w.account as ZcashAccount));
  const route: Route = {
    tokens: () => say('route.tokens', w.tokens),
    quote: (req) =>
      say(`route.quote ${req.dry ? 'dry' : 'real'} ${req.refundTo}`, async () => {
        if (w.quoteFails) throw w.quoteFails();
        const zat = req.dry ? w.price.dry : w.price.real;
        const depositAddress = req.dry ? {} : { depositAddress: deposit(++w.realQuotes) };
        const answer = {
          quote: { amountIn: `${zat}`, amountInFormatted: formatZatoshi(zat), amountInUsd: '25.30', amountOutUsd: '24.98', amountOut: req.amount, minAmountOut: req.amount, deadline: req.deadline, timeEstimate: 480, ...depositAddress },
          quoteRequest: { ...req },
          timestamp: new Date(clock.now()).toISOString(),
        };
        return w.quoteChange(answer, req);
      }),
    status: (a) => say(`route.status ${a}`, () => w.status(a)),
    submitDeposit: (a) => say(`route.submit ${a.txHash} ${a.depositAddress}`, w.submit),
  };
  const bnb = {
    getChainId: async () => w.chain.id,
    getCode: async () => w.chain.code,
    async readContract(a: { address: Address; functionName: string; args: unknown[] }) {
      calls.push(`bnb.${a.functionName}`);
      if (w.chain.fails) throw new Error('synthetic: no node answered');
      if (a.functionName === 'isSanctioned') return w.chain.flagged;
      if (a.functionName === 'observe') return observed(w.pools[(MARKET.pools as readonly Address[]).indexOf(a.address)] ?? null);
      const { paid, pending } = w.chain;
      const status = paid === 0n ? 0 : paid < terms.amount ? 1 : paid === terms.amount ? 2 : 3;
      return (a.args[0] as unknown[]).map(() => ({ success: true, returnData: encodeFunctionResult({ abi: invoiceFactoryAbi, functionName: 'statusOf', result: [status, paid, pending] }) }));
    },
  } as unknown as Bnb;

  const secondNode = {
    getChainId: async () => w.second.id,
    async readContract(a: { address: string; functionName: string; args: unknown[] }) {
      calls.push(`second.${a.functionName}`);
      w.second.args.push([a.address, a.functionName, ...a.args]);
      if (w.second.fails) throw new Error('synthetic: the second node does not answer');
      return a.functionName === 'invoices' ? [w.second.paid, 0n, 0n, 0n] : w.second.pending;
    },
  } as unknown as Ports['secondNode'];

  /** A payment record, a late transaction id next to one, or the word of the payer about another wallet. */
  const ofPayment = (k: string): boolean => /\.(pay|late|other)\./.test(k);
  const listener = (l: (key: string | null) => void): void => void b.tabs.push(l);
  let own: ((key: string | null) => void) | null = null;
  const tell = (k: string): void => b.tabs.filter((l) => l !== own).forEach((l) => l(k));
  const wrote = (k: string): void => {
    if (/\.(pay|other)\./.test(k) && !b.held.has(k.replace('.other.', '.pay.'))) w.unlockedWrites++;
  };

  const ports: Ports = {
    simulated: o.simulated ?? false,
    wallet: {
      detect: () => say('wallet.detect', async () => w.walletThere),
      version: () => w.version(),
      connect: () => say('wallet.connect', w.connectAnswer ?? (async () => ((w.account ??= MINE), account()))),
      account: () => say('wallet.account', w.accountAnswer ?? (async () => account())),
      balance: () => say('wallet.balance', () => w.balance()),
      maximum: (to) => say(`wallet.maximum ${to}`, () => w.maximum()),
      send: (a) => say(`wallet.send ${a.to} ${a.amount}`, () => w.send(a)),
      sign: (message) => say('wallet.sign', () => w.sign(message)),
      shield: () => say('wallet.shield', () => w.shield()),
      onChange(l) {
        w.walletListeners.push(l);
        return () => void (w.walletListeners = w.walletListeners.filter((x) => x !== l));
      },
    },
    route,
    quoteSignature: (answer) => w.signature(answer) as Promise<QuoteSignature>,
    bnb,
    secondNode,
    evm: null as unknown as Ports['evm'],
    zcash: [{ name: 'fake zcash', getTx: (txid) => say(`zcash.tx ${txid}`, () => w.zcashTx(txid)) as Promise<ZcashTxInfo | null> }],
    history: (a, upTo) => say(`history ${a}`, () => w.history(a, upTo)),
    bridge: () => say('bridge', () => w.bridge()),
    store: {
      get(k) {
        const v = b.data.get(k) ?? null;
        return w.storeGet && ofPayment(k) ? w.storeGet(k, v) : v;
      },
      set(k, v) {
        wrote(k);
        if (w.storeSet && ofPayment(k)) w.storeSet(k, v);
        else b.data.set(k, v);
        tell(k);
      },
      remove(k) {
        wrote(k);
        b.data.delete(k);
        tell(k);
      },
      keys: () => [...b.data.keys()],
      onChange(l) {
        own = l;
        listener(l);
        return () => void (b.tabs = b.tabs.filter((x) => x !== l));
      },
    },
    tabs: {
      available: true,
      async run(name, work) {
        if (b.held.has(name)) return { held: false };
        b.held.add(name);
        try {
          return { held: true, value: await work() };
        } finally {
          b.held.delete(name);
        }
      },
      isHeld: async (name) => b.held.has(name),
    },
    clock,
    page: {
      origin: ORIGIN,
      visible: () => w.visible,
      onVisible(l) {
        w.visibleListeners.push(l);
        return () => void (w.visibleListeners = w.visibleListeners.filter((x) => x !== l));
      },
    },
    salt: () => `0x${'00'.repeat(32)}`,
  };

  const session: PaySession = createPaySession({ link: facts.payLink, deployment: DEPLOYMENT, ports });
  const extra = {
    ports,
    session,
    snap: (): PaySnapshot => session.getSnapshot(),
    codes: (): string[] => session.getSnapshot().blockers.map((n) => n.code),
    /** The view of the payment, when it is at this point; fails otherwise. */
    pay<A extends PayView['at']>(at: A): Extract<PayView, { at: A }> {
      const p = session.getSnapshot().pay;
      if (p.at !== at) throw new Error(`the payment is at ${p.at} (${JSON.stringify(p, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v))}), not at ${at}`);
      return p as Extract<PayView, { at: A }>;
    },
    notice(): string | null {
      const p = session.getSnapshot().pay;
      return p.at === 'idle' ? (p.notice?.code ?? null) : `at ${p.at}`;
    },
    record: (): PayRecord | null => (b.data.has(key) ? (JSON.parse(b.data.get(key) as string) as PayRecord) : null),
    /** The stored attempts, each with who named the id that counts and when, and with the ids that do not count. */
    attempts: () =>
      (extra.record()?.attempts ?? []).map((a) => {
        const id = countingId(a);
        return { ...a, source: id?.source ?? null, sentAt: id?.sentAt ?? null, others: a.ids.filter((x) => x !== id).map((x) => x.txid) };
      }),
    /** Puts a record in place as an earlier page load would have left it. */
    seed: (attempts: Seed[], final: PayRecord['final'] = null): void => {
      const full = attempts.map(({ source = 'typed', sentAt = null, expired = null, ...a }): Attempt => {
        const askedAt = a.askedAt ?? clock.now() - MINUTE;
        const ids: KnownTxid[] = [
          ...(expired ? [{ txid: expired, source: 'wallet' as const, sentAt: askedAt, zcash: null }] : []),
          ...(a.txid ? [{ txid: a.txid, source, sentAt, zcash: null }] : []),
        ];
        return { depositAddress: deposit(1), zat: '5000000', askedAt, openUntil: askedAt + LIMITS.unclearWaitMs, ended: null, ids, txid: null, ...a };
      });
      b.data.set(key, JSON.stringify({ v: 1, payLink: facts.payLink, factory: DEPLOYMENT.factory, attempts: full, final }));
    },
    /** From the link to a session that may be paid: terms accepted, wallet connected, amount on the screen. */
    async ready(): Promise<void> {
      session.start();
      await settled();
      session.acceptTerms(true);
      await session.connect();
      await settled();
    },
  };
  return Object.assign(w as W, extra);
}
