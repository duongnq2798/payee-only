// Mock mode (?mock=1): fakes for the wallet adapter, the route, the chain and the Zcash sources.
// Nothing here talks to a network. Every value is fictional and the page labels every step as a simulation.
import { UserRejectedError } from '@rhea-finance/zcash-wallet-adapter/core';
import type { QuoteRequest, QuoteResponse, StatusResponse, Terms, ZcashSource } from '@zecpay/core';
import { CREATE2_DEPLOYER, USDT_BNB, formatZatoshi, invoiceSettledEvent, parseStatusResponse, routeAssetIdOf, scriptToAddress } from '@zecpay/core';
import {
  encodeAbiParameters,
  encodeEventTopics,
  parseAbiItem,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import type { ChainLike, EvmLike, GateEnv, RouteLike, WalletLike } from './env';
import { evmHashFromAnswer } from './guards';
import { RPC_URLS } from './rpc';

export const SIM_LABEL = 'SIMULATION: no real transaction';
// Made from the labels "simulated gate wallet: account 1" and "... account 2": valid checksums, nobody holds a key.
const MOCK_T_ADDR = 't1Jw86jw3LnYi49i7qW1f1zCuem7tZX1BEJ';
/** For the simulated account switch, and in scripts/synthetic-link.ts. */
const MOCK_T_ADDR_2 = 't1QB647tKsHkF5Y3L4eJyYuNz3TrSFmxPsM';
const BACKEND_KEY = 'gate.mockbackend.v1';
/** Present with the value "absent" while the SIMULATED chain has no code at the factory address. */
const FACTORY_KEY = 'gate.mockfactory.v1';
export const MOCK_ZEC_TXID = 'a1'.repeat(32);
const MOCK_BSC_TX = `0x${'b2'.repeat(32)}` as Hex;
export const MOCK_SETTLE_TX = `0x${'c3'.repeat(32)}` as Hex;
/** SIMULATED deployment transaction, and the one "mined instead" when it is replaced or cancelled. */
export const MOCK_DEPLOY_TX = `0x${'d4'.repeat(32)}` as Hex;
const MOCK_DEPLOY_OTHER_TX = `0x${'e5'.repeat(32)}` as Hex;
/** Text that only the SIMULATED route chose: it must never reach an evidence file. */
export const MOCK_ROUTE_TEXT = 'TEXT-CHOSEN-BY-THE-SIMULATED-ROUTE';
/**
 * Text of an error that only the SIMULATED wallet chose: longer than a remote value may be shown, with a character
 * that turns the direction of the text and a control character (U+202E, U+0007). The page must cut it and write those out.
 */
export const MOCK_WALLET_TEXT = `simulated: \u202E${'wallet-text '.repeat(20)}\u0007`;
export const MOCK_BLOCK = 50_000_000n;
const ASSET_ID_USDT_BNB = routeAssetIdOf(USDT_BNB) as string;
const transferEvent = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');

export interface MockBind {
  terms: Terms;
  factory: Address;
  implementation: Address;
  invoice: Address;
  refHash: Hex;
  invoiceId: Hex;
}

/** Faults the headless driver can switch on. */
export type MockFault =
  | 'wallet-unknown'
  | 'wallet-reject'
  | 'wallet-reject-5000'
  | 'wallet-object'
  /** The wallet fails with a long text that holds direction and control characters. */
  | 'wallet-hostile'
  | 'account-silent'
  | 'quote-over-cap'
  | 'quote-over-bound'
  | 'preflight-garbage'
  | 'preflight-low'
  | 'clock-skew'
  | 'linkability'
  /** The route answers a dry request with a deposit address. */
  | 'dry-with-deposit'
  /** The route's hash lists hold entries that cannot be read. */
  | 'route-bad-lists'
  /** The route's record carries a `swapDetails` that is no object (a text). */
  | 'route-bad-details'
  /** A sent deployment transaction: no receipt in time, cancelled, replaced, reverted. */
  | 'deploy-pending'
  | 'deploy-cancelled'
  | 'deploy-replaced'
  | 'deploy-reverted'
  /** The code at the factory address cannot be read. */
  | 'code-unread'
  /** The EVM wallet answers with MOCK_WALLET_TEXT instead of a transaction hash. */
  | 'evm-no-hash';

export interface MockEnv extends GateEnv {
  /** The pinned implementation address, known before any request exists. */
  setImplementation(impl: Address): void;
  bind(b: MockBind): void;
  setFault(f: MockFault | null): void;
  advanceMinutes(n: number): void;
  walletCalls(): number;
  /** Transactions the SIMULATED EVM wallet was handed (deployment and settle). */
  evmCalls(): number;
  /** Quote requests the SIMULATED route received. */
  quoteCalls(): { dry: number; real: number };
  /** The simulated wallet changes its account. */
  switchAccount(): void;
  /** The prompt of both simulated wallets stays open (no answer) from the next send until releaseWallet. */
  holdWallet(): void;
  releaseWallet(): void;
  /** The SIMULATED chain has, or has not, code at the factory address. Kept across a reload. */
  setFactoryAbsent(absent: boolean): void;
}

/** What a real route and chain would remember across a reload of the page. */
interface Backend {
  invoice: string;
  deposit: string;
  amountInZat: string;
  quote: QuoteResponse | null;
  settled: boolean;
  polls: number;
}
const emptyBackend = (): Backend => ({ invoice: '', deposit: '', amountInZat: '204321', quote: null, settled: false, polls: 0 });

/** A new, checksum-valid transparent address from random bytes. Nobody holds a key for it. */
const randomTAddr = () => scriptToAddress(Uint8Array.from([0x76, 0xa9, 20, ...crypto.getRandomValues(new Uint8Array(20)), 0x88, 0xac])) as string;

export function mockEnv(): MockEnv {
  let b: MockBind | null = null;
  let implAddr: Address = zeroAddress;
  let fault: MockFault | null = null;
  let offsetMs = 0;
  let calls = 0;
  let evmSends = 0;
  const quoteCount = { dry: 0, real: 0 };
  const store = (): Backend => ({ ...emptyBackend(), ...(JSON.parse(localStorage.getItem(BACKEND_KEY) ?? '{}') as Partial<Backend>) });
  const put = (p: Partial<Backend>) => localStorage.setItem(BACKEND_KEY, JSON.stringify({ ...store(), ...p }));
  const routeDone = () => store().polls >= 4;
  const t0 = Math.floor(Date.now() / 1000);
  const listeners = new Map<string, Array<() => void>>();
  let account = MOCK_T_ADDR;
  let held: Promise<void> | null = null;
  let release: () => void = () => {};
  const factoryAbsent = () => localStorage.getItem(FACTORY_KEY) === 'absent';

  const wallet: WalletLike = {
    chainId: 'zcash:mainnet',
    transparentAddress: null,
    shieldedAddress: null,
    extensionVersion: 'simulated-0.0',
    detect: async () => true,
    async connect() {
      (wallet as { transparentAddress: string | null }).transparentAddress = account;
      (wallet as { shieldedAddress: string | null }).shieldedAddress = 'u1SIMULATIONSIMULATIONSIMULATIONSIMULATION';
      return {};
    },
    getBalance: async () => ({ transparent: '0', shielded: '0.05', total: '0.05', spendable: '0.05', available: '0.05' }),
    getMaxTransfer: async () => ({ maxAmount: fault === 'preflight-garbage' ? 'not a number' : fault === 'preflight-low' ? '0.001' : '0.0499', fee: '0.0001' }),
    getAccounts: async () => ({ transparent: fault === 'account-silent' ? MOCK_T_ADDR_2 : account }),
    on(event, cb) {
      listeners.set(event, [...(listeners.get(event) ?? []), cb]);
    },
    async signAndSendTransaction() {
      calls++;
      await new Promise((r) => setTimeout(r, 200));
      if (held) await held;
      if (fault === 'wallet-reject') throw new UserRejectedError('simulated: declined in the wallet', { code: 4001 });
      if (fault === 'wallet-reject-5000') throw new UserRejectedError('simulated: a rejection with code 5000', { code: 5000 });
      if (fault === 'wallet-object') return { txid: MOCK_ZEC_TXID } as unknown as string;
      if (fault === 'wallet-unknown') throw new Error('simulated: the wallet window closed without an answer');
      if (fault === 'wallet-hostile') throw new Error(MOCK_WALLET_TEXT);
      return MOCK_ZEC_TXID;
    },
  };

  const route: RouteLike = {
    async quote(req: QuoteRequest) {
      const dry = req.dry;
      quoteCount[dry ? 'dry' : 'real']++;
      const amountIn = fault === 'quote-over-cap' ? '1000001' : fault === 'quote-over-bound' && !dry ? '224754' : '204321';
      const deposit = dry && fault !== 'dry-with-deposit' ? null : randomTAddr();
      const res: QuoteResponse = {
        quote: {
          amountIn,
          amountInFormatted: formatZatoshi(BigInt(amountIn)),
          amountOut: req.amount,
          minAmountOut: req.amount,
          ...(deposit ? { depositAddress: deposit } : {}),
          deadline: req.deadline,
          timeEstimate: 460,
        },
        quoteRequest: { ...req },
        timestamp: new Date(Date.now() + offsetMs - (fault === 'clock-skew' ? 10 * 60_000 : 0)).toISOString(),
      };
      if (deposit && !dry) put({ deposit, amountInZat: amountIn, quote: res, polls: 0, settled: false });
      return res;
    },
    async status(addr: string): Promise<StatusResponse> {
      const st = store();
      const n = st.polls;
      put({ polls: n + 1 });
      const states = ['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'PROCESSING', 'SUCCESS'] as const;
      const status = states[Math.min(n, 3)] ?? 'SUCCESS';
      // A page that was never given the quote (resume from a receipt link) still gets a record for the bound invoice.
      if (st.deposit !== addr) put({ deposit: addr });
      const quoteResponse: QuoteResponse | null =
        st.quote && st.deposit === addr
          ? st.quote
          : b
            ? {
                quote: { amountIn: st.amountInZat, amountInFormatted: formatZatoshi(BigInt(st.amountInZat)), amountOut: b.terms.amount.toString(), depositAddress: addr },
                quoteRequest: { swapType: 'EXACT_OUTPUT', originAsset: 'nep141:zec.omft.near', destinationAsset: ASSET_ID_USDT_BNB, amount: b.terms.amount.toString(), recipient: b.invoice },
              }
            : null;
      // The SIMULATED record goes through the library's own reader of a status record, as an answer of the real route
      // does in RouteClient.status: a record that the real client refuses (a swapDetails that is no object) is refused
      // here with the same error. Hashes in a record are 64 hexadecimal digits, as the library requires.
      return parseStatusResponse({
        status,
        updatedAt: new Date().toISOString(),
        swapDetails:
          fault === 'route-bad-details'
            ? MOCK_ROUTE_TEXT
            : fault === 'route-bad-lists'
              ? { originChainTxHashes: [{ hash: MOCK_ZEC_TXID, explorerUrl: '' }, 7, { hash: MOCK_ROUTE_TEXT }], destinationChainTxHashes: MOCK_ROUTE_TEXT }
              : {
                  originChainTxHashes: n >= 1 ? [{ hash: MOCK_ZEC_TXID, explorerUrl: '' }] : [],
                  destinationChainTxHashes: status === 'SUCCESS' ? [{ hash: MOCK_BSC_TX, explorerUrl: '' }] : [],
                },
        ...(quoteResponse ? { quoteResponse } : {}),
      });
    },
    async submitDeposit(a) {
      return this.status(a.depositAddress);
    },
  };

  const transferLog = () => {
    const bb = b as MockBind;
    return {
      address: bb.terms.token,
      topics: encodeEventTopics({ abi: [transferEvent], eventName: 'Transfer', args: { from: zeroAddress, to: bb.invoice } }),
      data: encodeAbiParameters([{ type: 'uint256' }], [bb.terms.amount]),
      blockNumber: MOCK_BLOCK,
      transactionHash: MOCK_BSC_TX,
      logIndex: 0,
      transactionIndex: 0,
      blockHash: `0x${'00'.repeat(32)}` as Hex,
      removed: false,
    };
  };
  const settledLog = () => {
    const bb = b as MockBind;
    return {
      address: bb.factory,
      topics: encodeEventTopics({
        abi: [invoiceSettledEvent],
        eventName: 'InvoiceSettled',
        args: { invoiceId: bb.invoiceId, payee: bb.terms.payee, token: bb.terms.token },
      }),
      data: encodeAbiParameters(
        [{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint8' }, { type: 'uint64' }, { type: 'bytes32' }, { type: 'address' }, { type: 'uint64' }],
        [bb.terms.amount, bb.terms.amount, bb.terms.amount, 2, bb.terms.expiry, bb.refHash, bb.invoice, 0n],
      ),
      blockNumber: MOCK_BLOCK + 10n,
      transactionHash: MOCK_SETTLE_TX,
      logIndex: 0,
      transactionIndex: 0,
      blockHash: `0x${'00'.repeat(32)}` as Hex,
      removed: false,
    };
  };

  const chain = {
    getChainId: async () => 56,
    async getCode() {
      if (fault === 'code-unread') throw new Error('simulated: no endpoint answered');
      return (factoryAbsent() ? '0x' : '0x6080604052') as Hex;
    },
    getBlockNumber: async () => MOCK_BLOCK + 20n,
    async readContract(a: { functionName: string }) {
      const settled = store().settled;
      const amount = b?.terms.amount ?? 0n;
      const held = routeDone() && !settled ? amount : 0n;
      if (a.functionName === 'vaultImplementation') return implAddr;
      if (a.functionName === 'isSanctioned') return false;
      if (a.functionName === 'balanceOf') return held;
      if (a.functionName === 'invoices') return settled ? [amount, MOCK_BLOCK + 10n, MOCK_BLOCK + 10n, 1n] : [0n, 0n, 0n, 0n];
      if (a.functionName === 'statusOf') return [settled ? 2 : 0, settled ? amount : 0n, held];
      throw new Error(`mock chain: unexpected read ${a.functionName}`);
    },
    async getTransactionReceipt(a: { hash: Hex }) {
      if (a.hash === MOCK_SETTLE_TX) {
        return { status: 'success', blockNumber: MOCK_BLOCK + 10n, logs: [settledLog()], transactionHash: MOCK_SETTLE_TX };
      }
      if (a.hash === MOCK_DEPLOY_TX || a.hash === MOCK_DEPLOY_OTHER_TX) {
        return { status: fault === 'deploy-reverted' ? 'reverted' : 'success', blockNumber: MOCK_BLOCK - 100n, logs: [], transactionHash: a.hash };
      }
      return { status: 'success', blockNumber: MOCK_BLOCK, logs: [transferLog()], transactionHash: a.hash };
    },
    getTransaction: async () => ({ to: null, value: 0n }),
    // The transfer arrives one minute after the page loads, well before the expiry. The block answered is the block asked for.
    getBlock: async (a: { blockNumber?: bigint }) => ({ number: a.blockNumber ?? MOCK_BLOCK, timestamp: BigInt(t0 + 60) }),
    async getBlockReceipts(a: { blockNumber: bigint }) {
      const logs = store().settled && a.blockNumber === MOCK_BLOCK + 10n ? [settledLog()] : [];
      return [{ blockNumber: a.blockNumber, logs }];
    },
    async waitForTransactionReceipt(a: { hash: Hex; onReplaced?: (r: { reason: string }) => void }) {
      if (a.hash === MOCK_DEPLOY_TX) {
        if (fault === 'deploy-pending') throw new Error('simulated: timed out while waiting for the transaction');
        if (fault === 'deploy-cancelled' || fault === 'deploy-replaced') {
          a.onReplaced?.({ reason: fault === 'deploy-cancelled' ? 'cancelled' : 'replaced' });
          return chain.getTransactionReceipt({ hash: MOCK_DEPLOY_OTHER_TX });
        }
      }
      return chain.getTransactionReceipt(a);
    },
  } as unknown as ChainLike;

  /** What the SIMULATED EVM wallet answers. As with a real one, it is no transaction hash until it was checked. */
  const evmAnswer = async (to: Address): Promise<unknown> => {
    evmSends++;
    if (held) await held;
    if (fault === 'evm-no-hash') return MOCK_WALLET_TEXT;
    if (to.toLowerCase() === CREATE2_DEPLOYER.toLowerCase()) {
      // SIMULATED deployment: the factory gets code only when nothing goes wrong with the transaction.
      if (fault === null || !fault.startsWith('deploy-')) localStorage.removeItem(FACTORY_KEY);
      return MOCK_DEPLOY_TX;
    }
    put({ settled: true });
    return MOCK_SETTLE_TX;
  };
  const evm: EvmLike = {
    simulated: true,
    prepare: async () => '0x000000000000000000000000000000000000dEaD',
    // The same check of the answer as in the send function of the real adapter (src/env.ts).
    send: async (tx, _provider, asked) => {
      asked();
      return evmHashFromAnswer(await evmAnswer(tx.to));
    },
  };

  const zsrc = (name: string): ZcashSource => ({
    name,
    url: () => 'https://example.invalid/simulation',
    async getTx(txid: string) {
      if (txid !== MOCK_ZEC_TXID) return null;
      const st = store();
      return {
        txid,
        version: 6,
        height: 3_700_000,
        blockTime: t0 + 30,
        transparentInputs: 0,
        outputs: [{ address: st.deposit, valueZat: BigInt(st.amountInZat) }],
      };
    },
  });

  return {
    mock: true,
    wallet,
    route,
    chain,
    evm,
    zcash: [zsrc('simulated-A'), zsrc('simulated-B')],
    rpcUrls: RPC_URLS,
    linkability: async () =>
      fault === 'linkability'
        ? { outcome: 'COULD_NOT_CHECK', hasHistory: null, txCount: null, source: null, answers: [{ outcome: 'COULD_NOT_CHECK', txCount: null, source: 'simulated', detail: 'simulated failure' }] }
        : { outcome: 'NO_HISTORY_SEEN', hasHistory: false, txCount: 0, source: 'simulated', answers: [{ outcome: 'NO_HISTORY_SEEN', txCount: 0, source: 'simulated', detail: 'simulated' }] },
    now: () => Date.now() + offsetMs,
    pollMs: 1500,
    setImplementation(impl) {
      implAddr = impl;
    },
    bind(x) {
      if (store().invoice !== x.invoice) localStorage.setItem(BACKEND_KEY, JSON.stringify({ ...emptyBackend(), invoice: x.invoice }));
      b = x;
    },
    setFault(f) {
      fault = f;
    },
    advanceMinutes(n) {
      offsetMs += n * 60_000;
    },
    walletCalls: () => calls,
    evmCalls: () => evmSends,
    quoteCalls: () => ({ ...quoteCount }),
    switchAccount() {
      account = account === MOCK_T_ADDR ? MOCK_T_ADDR_2 : MOCK_T_ADDR;
      (wallet as { transparentAddress: string | null }).transparentAddress = account;
      for (const cb of listeners.get('accountChanged') ?? []) cb();
    },
    holdWallet() {
      held = new Promise((r) => (release = r));
    },
    releaseWallet() {
      held = null;
      release();
    },
    setFactoryAbsent(absent) {
      if (absent) localStorage.setItem(FACTORY_KEY, 'absent');
      else localStorage.removeItem(FACTORY_KEY);
    },
  };
}
