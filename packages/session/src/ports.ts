// Everything the app touches outside itself, behind interfaces. `src/browser/` implements them with the real services,
// `src/sim/` with a labelled simulation, a test with whatever it needs. The logic never reaches past them: no
// `window`, `localStorage`, `Date.now`, `setTimeout`, `fetch` or `crypto` in the files outside those two folders.
import type { BnbNode, BnbReader, QuoteRequest, QuoteResponse, QuoteSignature, RefundAddressAssessment, RouteToken, StatusResponse, ZcashSource } from '@zecpay/core';
import type { Address, Hex, PublicClient } from 'viem';

/** Stops what was started. Calling it twice does nothing more. */
export type Stop = () => void;

/** What the wallet says about itself. The values are the wallet's own words: `unknown` until a rule has read them. */
export interface ZcashAccount {
  chainId: unknown;
  transparent: unknown;
  shielded: unknown;
}

/**
 * Noir Wallet, as far as the app uses it. Every call must end by itself, with an answer or an error: a session sets a time
 * limit for `send` only. The page interface of Noir Wallet 2.3.0 gives up after 5 minutes.
 */
export interface ZcashWallet {
  detect(): Promise<boolean>;
  /** What the wallet says its version is, once it was detected. The wallet is asked nothing for it. */
  version(): unknown;
  /** Opens the wallet's connect window, every time. Throws when the payer declines or closes it. */
  connect(): Promise<ZcashAccount>;
  /**
   * Asks the wallet for its account NOW, without a window and without a cached value. Null: the wallet is locked, or this
   * site is not connected to it.
   */
  account(): Promise<ZcashAccount | null>;
  /** The raw answer of the balance question. It is never shown, stored or logged (docs/SESSION.md, rule P1). */
  balance(): Promise<unknown>;
  /** The raw answer for the most that can be sent to `to` from shielded funds. */
  maximum(to: string): Promise<unknown>;
  /**
   * Asks the wallet to send. The implementation passes `fundingSource: 'shielded'` itself, always, and no memo.
   * Returns the wallet's raw answer.
   */
  send(a: { to: string; amount: string }): Promise<unknown>;
  /**
   * Asks the wallet to sign a text with the key of the transparent address of its account, in a window. Nothing is sent.
   * Returns the wallet's raw answer: `signature` holds 65 bytes in hex.
   */
  sign(message: string): Promise<unknown>;
  /**
   * Asks the wallet to move all transparent funds of its account into the shielded funds of the same account, in a window.
   * Returns the wallet's raw answer: the transaction id.
   */
  shield(): Promise<unknown>;
  /** The wallet changed its account or its network, or it disconnected. The listener asks `account()` again. */
  onChange(listener: () => void): Stop;
}

/** The cross-chain route. `RouteClient` of the library has this shape. */
export interface Route {
  tokens(): Promise<RouteToken[]>;
  quote(req: QuoteRequest): Promise<QuoteResponse>;
  status(depositAddress: string): Promise<StatusResponse>;
  submitDeposit(a: { txHash: string; depositAddress: string }): Promise<StatusResponse>;
}

/** Reads of BNB Chain. A public client of viem has this shape. */
export type Bnb = BnbReader & Pick<PublicClient, 'waitForTransactionReceipt'>;

/** What the page of the payer reads of BNB Chain: calls of contracts. */
export type BnbCalls = Pick<Bnb, 'getChainId' | 'getCode' | 'readContract'>;

/** With the terms, all that a receipt link holds. */
export interface ReceiptHint {
  depositAddress: string;
  zcashTxid: string;
}

/** Whether the bridge that credits ZEC records anything. `quietMs`: for how long it has not, at least, never more than the truth. */
export type BridgeLook = { moving: true } | { moving: false; quietMs: number };

export interface EvmWalletInfo {
  id: string;
  /** Name and reverse domain name as the wallet announced them, already cut and written out by `remoteText`. */
  label: string;
}

export interface EvmTx {
  to: Address;
  data: Hex;
}

/** The wallet that signs `settle` on BNB Chain. The payer needs none. */
export interface EvmWallets {
  /** The wallets announced by EIP-6963, or the one injected provider when none announced itself. */
  list(): EvmWalletInfo[];
  onChange(listener: () => void): Stop;
  /** Connects the wallet and puts it on chain id 56. Sends nothing. */
  prepare(id: string): Promise<Address>;
  /**
   * Opens the wallet for exactly this transaction with value 0, after checking the chain id and the account again.
   * `asked` is called at the moment the transaction is handed over: an error before it means that nothing was sent.
   * Returns a checked transaction hash; any other answer of the wallet throws.
   */
  send(a: { id: string; account: Address; tx: EvmTx; asked: () => void }): Promise<Hex>;
}

/**
 * Text storage of this browser. Every call throws when the browser refuses its storage, and `set` also when it is full. A
 * session treats that as unreadable (rule M11), never as empty.
 */
export interface Store {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
  keys(): string[];
  /** A change made by ANOTHER tab. Null: everything may have changed. */
  onChange(listener: (key: string | null) => void): Stop;
}

/** One tab of this browser at a time. */
export interface TabLocks {
  /** Whether this browser can do it at all. Without it nothing is paid (rule M10). */
  available: boolean;
  /** Runs `work` while holding the lock; `held: false` at once when another tab holds it. */
  run<T>(name: string, work: () => Promise<T>): Promise<{ held: true; value: T } | { held: false }>;
  isHeld(name: string): Promise<boolean>;
}

export interface Clock {
  /** Milliseconds since the epoch. */
  now(): number;
  /** Calls `fn` once after `ms`. Returns the cancel function. */
  after(ms: number, fn: () => void): Stop;
}

export interface Page {
  visible(): boolean;
  /** The page became visible again. */
  onVisible(listener: () => void): Stop;
  /** Where the app is served, for links: an https origin, or http on a loopback host. A path may follow it (`/demo`). */
  origin: string;
}

export interface Ports {
  /** True when nothing real is behind these ports. Every screen then carries the simulation label. */
  simulated: boolean;
  wallet: ZcashWallet;
  route: Route;
  /** Whether the route signed this answer to a quote request. The real ports know the keys of the route and no others. */
  quoteSignature(answer: unknown): Promise<QuoteSignature>;
  bnb: Bnb;
  /** A node of another operator than the first one of `bnb`, asked once in each press whether the request is paid. It hears its id and its address only. */
  secondNode?: Pick<Bnb, 'getChainId' | 'readContract'>;
  /**
   * What a public index of the route's swaps names for an invoice address in this spelling, the most likely first: it tells capital letters apart. A hint and no fact: anybody
   * can send dust to a deposit address, and the index can be wrong. Only the list of the payee and the page of the payer have it, for a press after money has arrived (P5). Throws when it does not answer.
   */
  hints?(invoiceAddress: Address): Promise<ReceiptHint[]>;
  /** Nodes of BNB Chain by their operators, in the order they are asked. A receipt compares the answers of two. Without them it asks `bnb`, and says that one node stands behind the facts. */
  bnbNodes?: readonly BnbNode[];
  evm: EvmWallets;
  /** Zcash sources in the order they are asked. */
  zcash: ZcashSource[];
  /**
   * Public history of a transparent address. Never throws: a failure is the outcome COULD_NOT_CHECK. With `upTo`, a time,
   * NO_HISTORY_SEEN comes only from an index that has reached the blocks of about that time.
   */
  history(address: string, upTo?: number): Promise<RefundAddressAssessment>;
  /** A look at the bridge now. Throws when there is no answer that can be used. The question holds nothing about the payer. */
  bridge(): Promise<BridgeLook>;
  store: Store;
  tabs: TabLocks;
  clock: Clock;
  page: Page;
  /** 32 random bytes as 0x and 64 lowercase hexadecimal digits. */
  salt(): Hex;
}

/** What only the page of the payer asks. */
export type PayerPorts = Pick<Ports, 'wallet' | 'history' | 'bridge' | 'quoteSignature' | 'secondNode'>;
/** What can say how a payment went: for the page of the payer and for a receipt, which brings the nodes as well. */
export type SourcePorts = Pick<Ports, 'route' | 'zcash' | 'bnbNodes'>;
/** What every page needs: this browser, and BNB Chain with the wallet for it. Enough to create, list and settle requests. */
export type BasePorts = Omit<Ports, keyof PayerPorts | keyof SourcePorts>;
/** What the search for a receipt asks, next to BNB Chain (src/browser/find.ts). */
export type FinderPorts = Required<SourcePorts & Pick<Ports, 'hints'>>;
/** All that a session of the payer needs. */
export type PayPorts = Omit<Ports, 'bnb' | 'bnbNodes' | 'evm' | 'salt'> & { bnb: BnbCalls };
