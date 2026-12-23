// What a screen gets to see. A session hands out one immutable snapshot at a time; a screen renders it and calls actions.
// Nothing here holds a balance, a wallet's maximum or a shielded address (docs/SESSION.md, rule P1).
import type { HistoryOutcome, RouteState, SettlementHistory, Terms, TermsErrorCode, VerifyResult } from '@zecpay/core';
import type { Address, Hex } from 'viem';
import type { EvmWalletInfo } from './ports.js';

/** Something to tell a person: a stable code for the screen and the tests, and the English text of `src/texts.ts`. */
export interface Note {
  code: string;
  text: string;
}

/** The small contract every session keeps. It fits React's `useSyncExternalStore` as it is. */
export interface Session<S> {
  /** The same object until something changed. */
  getSnapshot(): S;
  subscribe(listener: () => void): () => void;
  /** Starts reading, listening and timers. Calling it again does nothing more. */
  start(): void;
  /** Stops all of it. A wallet request that is open stays open: its answer is still recorded. */
  stop(): void;
}

// ---- A request, as a link carries it ----

export interface RequestFacts {
  terms: Terms;
  refHash: Hex;
  invoiceId: Hex;
  invoiceAddress: Address;
  payLink: string;
}

export type LinkView = { at: 'refused'; code: TermsErrorCode | 'UNREADABLE'; text: string } | ({ at: 'ok' } & RequestFacts);

// ---- An invoice, as BNB Chain knows it ----

export interface InvoiceState {
  invoiceId: Hex;
  amount: bigint;
  /** What `settle` has moved to the payee so far (contract storage). */
  totalPaid: bigint;
  /** What waits at the invoice address now. */
  pending: bigint;
  /**
   * open: nothing came. part: something came, less than the amount. arrived: enough came, not all of the amount is
   * settled. paid: exactly the amount is settled, nothing waits. overpaid: the amount is settled and more came.
   */
  status: 'open' | 'part' | 'arrived' | 'paid' | 'overpaid';
  /** totalPaid + pending >= amount. */
  covered: boolean;
  /** Clock of this computer, ms. */
  readAt: number;
}

// ---- The payer ----

export type ChainView =
  | { at: 'checking' }
  | { at: 'ok'; invoice: InvoiceState }
  /** The request must not be paid. `invoice` is there when it was read. */
  | { at: 'blocked'; why: Note; invoice: InvoiceState | null }
  /** BNB Chain could not be read. Nothing is concluded; `retry()` asks again. */
  | { at: 'unread'; text: string };

export interface TimeView {
  expiresAt: number;
  /** ok: enough time. short: less than LIMITS.minSendMarginMs before the expiry. passed. */
  state: 'ok' | 'short' | 'passed';
}

/** Whether the route answers at all, from its public token list. This is no quote: the terms need not be accepted for it. */
export interface RouteHealth {
  state: 'asking' | 'answers' | 'silent' | 'pair-missing';
  /** The ZEC amount by the route's own price list, for a payer without a wallet. An estimate and labelled as one. */
  estimate: { zec: string; usdPerZec: number; at: number } | null;
}

export type WalletView =
  | { at: 'looking' }
  | { at: 'absent' }
  /** Installed, not connected to this site or locked. */
  | { at: 'found'; notice: Note | null }
  | { at: 'connecting' }
  | { at: 'wrong-network' }
  /** `enough`: whether the wallet's own balance covers the amount on the screen. A hint; the wallet's maximum decides. */
  | { at: 'connected'; transparent: string; enough: 'yes' | 'no' | 'unknown' };

/** What one public source said about an address. Its own words are left out: they can hold the balance (P1). */
export interface HistoryAnswer {
  source: string;
  outcome: HistoryOutcome;
  txCount: number | null;
}

/** The transparent address a refund goes to. It becomes publicly linked to this payment. */
export interface RefundView {
  address: string | null;
  source: 'wallet' | 'typed';
  /** Set when the typed text is no mainnet t1/t3 address. The address in use is then the wallet's. */
  problem: Note | null;
  /** The payer said that a typed address is their own. Always true for the wallet's address. */
  own: boolean;
  history:
    | { at: 'none' }
    | { at: 'asking' }
    | { at: 'known'; outcome: HistoryOutcome; txCount: number | null; source: string | null; answers: HistoryAnswer[] };
  /** The payer accepted the link to a public history, or that it could not be checked. For this address only. */
  accepted: boolean;
}

export type QuoteView =
  | { at: 'none' }
  | { at: 'asking'; previousZec: string | null }
  | {
      at: 'shown';
      /** The indicative amount, formatted by the library from the integer. */
      zec: string;
      zat: bigint;
      /** The most this payment can cost without a second question: LIMITS.priceMovePercent of `zat`. */
      mostZec: string;
      /** The route's own dollar values of both sides, for the cost line; null when it gave none that can be read. */
      usd: { in: string; out: string } | null;
      /** The route's own estimate, in seconds; null when it gave none that can be read. */
      estimateSeconds: number | null;
      askedAt: number;
      /** Difference between this computer's clock and the route's, when it is worth a word. */
      clock: Note | null;
    }
  /** The route gave no usable quote. Nothing was sent. */
  | { at: 'refused'; why: RefusalKind; text: string; smallest: string | null };

export type RefusalKind =
  /** The route is not quoting this pair now. */
  | 'paused'
  /** The amount is below what the route takes; `smallest` is the amount it named, in USDT, when it can be read. */
  | 'too-small'
  | 'unreachable'
  | 'busy'
  /** The answer does not match the request or the terms. */
  | 'unsafe'
  | 'other';

/**
 * Whether the bridge that credits ZEC moves (docs/SESSION.md section 5.7). The texts fit the payment on the screen. `none`:
 * nobody has looked yet, or it says nothing about the payment: while the wallet or another tab decides, once the route
 * works on the payment, and once the regular reading has ended.
 */
export type BridgeView =
  | { at: 'none' }
  | { at: 'asking' }
  | { at: 'moving'; readAt: number }
  /** At `readAt` it had recorded nothing for `quietMs`, at least. `accepted`: the payer wants to pay all the same. A later look without an answer leaves this in place. */
  | { at: 'still'; quietMs: number; text: string; readAt: number; accepted: boolean }
  /** The last look had no answer, and none before it found a stand-still that may go on. That stops nothing. */
  | { at: 'unread'; text: string; readAt: number };

/** What public data says about a payment that was sent. */
export interface TrackView {
  /**
   * sent: only the transaction id is known. seen: the route or a Zcash source has seen the transaction. converting: the
   * route works on it. delivered: the route is done AND BNB Chain shows the amount at the invoice address or settled.
   * settled: the amount is with the payee. refunded, failed, short: the route says so (short: it got less than quoted).
   */
  stage: 'sent' | 'seen' | 'converting' | 'delivered' | 'settled' | 'refunded' | 'failed' | 'short';
  route: { state: RouteState | null; readAt: number | null; problem: string | null };
  zcash: { at: 'unseen' | 'waiting' | 'mined'; height: number | null; transparentInputs: number | null; source: string } | null;
  invoice: InvoiceState | null;
  /** Further deposits the route lists for this deposit address, besides this one. Normally 0. */
  otherDeposits: number;
  polling: boolean;
  /** Why the reading stopped; null while it goes on. */
  stopped: Note | null;
  /** The last failed read; null again after the next good one. */
  error: string | null;
}

export type PayView =
  /** Nothing is under way. `notice` says how the last press ended, when it ended without a payment. */
  | { at: 'idle'; notice: Note | null }
  | { at: 'preparing'; doing: 'quote' | 'maximum' | 'last-check' }
  /**
   * The real quote asks more than LIMITS.priceMovePercent of the amount on the screen: `pay({ acceptZat })` goes on.
   * `refreshQuote()` leaves this question and the next one without paying, and asks for a new amount.
   */
  | { at: 'ask-price'; shownZec: string; nowZec: string; nowZat: bigint }
  /** The wallet's maximum cannot be read: `pay({ acceptUnreadMaximum: true })` goes on. */
  | { at: 'ask-maximum' }
  /** Another tab of this browser is at the wallet for this request. */
  | { at: 'other-tab' }
  /**
   * The wallet has the request. The screen shows amount and address, so that the payer can compare them in the wallet.
   * `overdue`: LIMITS.walletWindowMs have passed, so the approval window should have closed by itself. After
   * LIMITS.walletOverdueMs the outcome is `unclear`.
   */
  | { at: 'wallet'; askedAt: number; zec: string; depositAddress: string; overdue: boolean }
  /** The wallet was asked and nobody knows yet whether it sent. */
  | {
      at: 'unclear';
      text: string;
      askedAt: number;
      zec: string;
      depositAddress: string;
      /**
       * What public data knows about this deposit address: the route, read by itself every LIMITS.pollMs, and its public
       * history on Zcash. The text names who said it. `readable` is false when the route has a record that this page
       * cannot read: that counts as `something`. A deposit that was seen once is not taken back while the page is open.
       */
      seen: { at: 'asking' | 'nothing-yet' | 'something' | 'unread'; readable: boolean; text: string; readAt: number | null };
      /**
       * `notBefore`: from then on nothing of this payment can still be mined, so that the payer may give it up. It moves on
       * when an id is named or a source shows its transaction waiting for a block.
       */
      giveUp: { notBefore: number; possible: boolean; why: Note | null };
    }
  /**
   * A transaction id is known. It can become another one: Noir Wallet sends a payment that expired again as a new
   * transaction and tells the page nothing. And the view can go back to `unclear`: no block took the transaction in time,
   * or it pays another address. The five steps, the receipt link and the id change together.
   */
  | {
      at: 'sent';
      txid: string;
      source: 'wallet' | 'typed' | 'route';
      sentAt: number | null;
      zec: string;
      depositAddress: string;
      receiptLink: string;
      track: TrackView;
    };

/** Payments the payer gave up for which a transaction id is known, next to the payment on the screen. */
export interface EarlierSent {
  text: string;
  payments: Array<{ txid: string; zec: string; depositAddress: string; receiptLink: string }>;
}

export interface PaySnapshot {
  simulated: boolean;
  link: LinkView;
  chain: ChainView;
  time: TimeView | null;
  terms: { version: string; accepted: boolean };
  route: RouteHealth;
  wallet: WalletView;
  refund: RefundView;
  quote: QuoteView;
  bridge: BridgeView;
  pay: PayView;
  /** Null: none that this browser knows of. When nothing else is under way, such a payment is the one in `pay`. */
  earlier: EarlierSent | null;
  /** The wallet was asked to pay from this page and has not answered. It is asked nothing else until then (rule M12). */
  walletBusy: boolean;
  /**
   * The installed wallet cannot confirm a payment in its side panel, only in a window of its own. The words are
   * `OWN_WINDOW.before` next to the Pay button, and `OWN_WINDOW.stuck` while the wallet has the payment.
   */
  ownWindowOnly: boolean;
  /** Why `pay()` would refuse now, in the order a payer solves them. Empty: it may be pressed. */
  blockers: Note[];
  /** Set when this browser's storage cannot be read or written: nothing can be paid from here. */
  storage: Note | null;
}

/** What the payer confirms before a request with an unclear outcome may be paid again. The first three must be true. */
export interface GiveUpAnswers {
  walletSynced: boolean;
  noActivity: boolean;
  balanceUnchanged: boolean;
  /** The payer declined in the wallet and it gave an answer this app does not know: no wait is needed then. */
  declinedMyself?: boolean;
}

export interface PaySession extends Session<PaySnapshot> {
  /** Reads BNB Chain, the route and the wallet again, as after `start()`. */
  retry(): void;
  acceptTerms(accepted: boolean): void;
  /** Opens the wallet's connect window. */
  connect(): Promise<void>;
  /** Another transparent address of the payer for refunds; null goes back to the wallet's own. */
  useRefundAddress(address: string | null, own: boolean): void;
  acceptHistory(accepted: boolean): void;
  /** The payer wants to pay although the bridge stands still. Ends when it moves again and with the payment; does nothing when it does not stand still. */
  acceptStill(accepted: boolean): void;
  /** Asks for the amount again. An open question about price or maximum ends with it, and nothing is paid. */
  refreshQuote(): Promise<void>;
  /** The one press. Resolves when the attempt has ended one way or another; the snapshot says how. Never throws. */
  pay(o?: { acceptZat?: bigint; acceptUnreadMaximum?: boolean }): Promise<void>;
  /** The payer found the transaction id in the wallet. Resolves to a note when it is refused. */
  useTxid(text: string): Promise<Note | null>;
  /** Ends an unclear attempt after the wait, when public data, asked now, has seen nothing of it. Resolves to a note when it is refused. */
  giveUp(answers: GiveUpAnswers): Promise<Note | null>;
  /** Reads the route and BNB Chain now, and starts the regular reading again when it had stopped. */
  checkNow(): Promise<void>;
  /**
   * Removes a finished payment from this browser, so that the request can be paid again after a refund. Attempts the
   * payer gave up stay on record (rule M7). False when the payment is not finished or could not be removed now: it then
   * stays on the screen.
   */
  forget(): Promise<boolean>;
}

// ---- The payee ----

export interface Draft {
  payee: string;
  /** Decimal USDT, as typed. */
  amount: string;
  /** Unix seconds. */
  expiry: number;
  reference: string;
}
export interface DraftProblem extends Note {
  field: 'payee' | 'amount' | 'expiry' | 'reference';
}
export interface DraftCheck {
  problems: DraftProblem[];
  /** The reference as it will stand in the request: spaces normalised (docs/SPEC.md section 10). */
  reference: string;
  /** The terms without the salt, when there is no problem. */
  terms: Omit<Terms, 'salt'> | null;
}

/** `kept`: the list of this browser holds the request. When it does not, the link must be saved by hand. */
export type CreateRequestResult = { facts: RequestFacts; kept: boolean } | { problems: DraftProblem[] } | { refused: Note };

/** One request this browser remembers for the payee. The link holds everything; the rest is recomputed from it. */
export interface BookEntry extends RequestFacts {
  createdAt: number;
}
export interface BookSnapshot {
  simulated: boolean;
  entries: Array<BookEntry & { state: InvoiceState | null; error: string | null }>;
  /** Set when the stored list cannot be read: it is not overwritten, and the raw text can be copied. */
  unreadable: { text: string; raw: string } | null;
  reading: boolean;
  readAt: number | null;
  error: string | null;
}

export interface Book extends Session<BookSnapshot> {
  /** False when the browser could not store it. Adding a request twice keeps one entry. */
  add(facts: RequestFacts): boolean;
  remove(invoiceId: Hex): boolean;
  /** Reads the state of every request now. */
  refresh(): Promise<void>;
  csv(): string;
}

// ---- Settle ----

export interface SettledInvoice {
  invoiceId: Hex;
  /** Null: this transaction moved nothing for this invoice (it was empty, or someone else had settled it before). */
  swept: bigint | null;
  totalPaid: bigint | null;
}
export type SettleView =
  | { at: 'idle'; notice: Note | null }
  | { at: 'preparing' }
  | { at: 'wallet'; askedAt: number; invoices: number }
  | { at: 'confirming'; hash: Hex }
  | { at: 'done'; hash: Hex; results: SettledInvoice[] }
  /**
   * The wallet was asked and gave no transaction hash (`hash` is null), or it sent `hash` and the result is not known. A
   * second settle does no harm: it finds nothing to move.
   */
  | { at: 'unclear'; text: string; hash: Hex | null };
export interface SettleSnapshot {
  simulated: boolean;
  wallets: EvmWalletInfo[];
  /** Null while several wallets are announced and none is picked, and when there is none. */
  picked: string | null;
  settle: SettleView;
}

export interface SettleSession extends Session<SettleSnapshot> {
  pick(walletId: string | null): void;
  /** Settles these requests with one transaction. Never throws; the snapshot says how it ended. */
  settle(requests: readonly RequestFacts[]): Promise<void>;
  /** Back to `idle` after an end, so that the next settle starts clean. Does nothing while one is under way. */
  reset(): void;
}

// ---- The reader of a receipt ----

/** One question to one outside service during a check, as it really happened. */
export interface Asked {
  source: string;
  at: 'asked' | 'answered' | 'failed';
  ms: number | null;
}
export interface ReceiptSnapshot {
  simulated: boolean;
  link: { at: 'refused'; code: TermsErrorCode | 'UNREADABLE'; text: string } | ({ at: 'ok'; depositAddress: string; zcashTxid: string; receiptLink: string } & RequestFacts);
  check:
    | { at: 'idle' }
    /** The first check, or one that somebody pressed. A repeat by itself keeps the last result until it has its own. */
    | { at: 'running'; asked: Asked[] }
    | { at: 'done'; result: VerifyResult; asked: Asked[]; finishedAt: number }
    | { at: 'failed'; text: string };
  /** The invoice on BNB Chain, read next to the check: it stays readable when the route no longer keeps its record. */
  invoice: InvoiceState | null;
  /** While the verdict can still change by itself the check repeats; null otherwise. */
  nextCheckAt: number | null;
}

export interface ReceiptSession extends Session<ReceiptSnapshot> {
  check(): Promise<void>;
}

export type { RouteState, SettlementHistory, VerifyResult };
