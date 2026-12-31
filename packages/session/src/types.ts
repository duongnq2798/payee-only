// What a screen gets to see. A session hands out one immutable snapshot at a time; a screen renders it and calls actions.
// Nothing here holds a balance, a wallet's maximum or the shielded address of a wallet (docs/SESSION.md, rule P1).
import type { CheckId, CheckStatus, HistoryOutcome, RouteState, SettlementHistory, Terms, TermsErrorCode, VerdictCode, VerdictFlag, VerifyResult } from '@zecpay/core';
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

// ---- What everyone can see of a payment ----

/**
 * no: it is not public yet. maybe: it may be public already, and nobody who could say so has shown it. yes: everyone can
 * see it. A value of null was not read on this page: the fact is public all the same, and a screen says so.
 */
export type PublicFact<T extends object> = { at: 'no' } | { at: 'maybe' } | ({ at: 'yes' } & T);
/** In the order in which they become public. Times are milliseconds. */
export interface PublicFacts {
  /** The amount of ZEC that went to the deposit address, and the time of its block. */
  sent: PublicFact<{ zat: bigint | null; time: number | null }>;
  /**
   * Public together with `sent`: whoever knows the deposit address finds the refund address in the record of the route.
   * `shielded`: another wallet chose a shielded one (`u1` or `zs1`), read by its form only. It is longer than a transparent one.
   */
  refund: PublicFact<{ address: string | null; shielded?: true }>;
  /** USDT at the address of the request, whether it waits there or was settled. */
  arrived: PublicFact<{ amount: bigint; time: number | null }>;
  /** The contract names the payee with the first settle. */
  settled: PublicFact<{ payee: Address }>;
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
  /**
   * `enough`: whether the wallet's own balance covers the amount on the screen. A hint; the wallet's maximum decides.
   * `after-shielding`: it would, once the transparent funds of the wallet are shielded: `shield()` asks for that.
   */
  | { at: 'connected'; transparent: string; enough: 'yes' | 'no' | 'after-shielding' | 'unknown' };

/** Moving the transparent funds of the wallet into its own shielded funds. */
export type ShieldView =
  /** `notice`: how the last try ended, when nothing is under way. */
  | { at: 'idle'; notice: Note | null }
  /** The wallet asks the payer. */
  | { at: 'wallet' }
  /** The wallet sent it. The funds can be spent after a few blocks; the balance is looked at again until then. */
  | { at: 'moving'; txid: string; since: number };

/** The signature of the payer under the receipt. */
export type ProofView =
  /** There is no payment that has arrived. */
  | { at: 'none' }
  | { at: 'ready'; notice: Note | null }
  /** The wallet asks the payer. */
  | { at: 'wallet' }
  /** `address`: the refund address, whose key signed. `link`: the receipt link with the signature. It is not stored. */
  | { at: 'signed'; address: string; note: string; link: string };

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
  /** `refundTo`: the refund address, as the public record of the route names it; null while it was not read. */
  route: { state: RouteState | null; readAt: number | null; problem: string | null; refundTo: string | null };
  /** `zat`: what it pays to the deposit address. `time`: of its block, in milliseconds. */
  zcash: { at: 'unseen' | 'waiting' | 'mined'; height: number | null; transparentInputs: number | null; source: string; zat: bigint | null; time: number | null } | null;
  invoice: InvoiceState | null;
  /** When this page saw a stage begin, by the clock of this computer. Without a time: it had begun before the page looked, or while it did not. */
  since: Partial<Record<TrackView['stage'], number>>;
  /** The transaction on the screen is the payment: the route lists it, or Zcash has it in a block, paying the deposit address. Until then another one can take its place. */
  certain: boolean;
  /** Further deposits the route lists for this deposit address, besides this one. Normally 0. */
  otherDeposits: number;
  /** What the payer should know about the amounts: PAID_LESS (Zcash shows less than the route asked for), PAID_MORE (more than the amount of the request arrived). */
  notes: Note[];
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
   * The real quote asks more than LIMITS.priceMovePercent of the amount on the screen, or costs more than MARKET.askPercent of
   * what ZEC costs elsewhere: `pay({ acceptZat })` goes on. `refreshQuote()` leaves this question and the next one without
   * paying, and asks for a new amount.
   */
  | {
      at: 'ask-price';
      shownZec: string;
      nowZec: string;
      nowZat: bigint;
      /** Set when the quote is that far above the market: what the amount costs there, by how many percent the quote is above it, and both in words. Then `nowZec` need not be more than `shownZec`. */
      market: { zec: string; percent: number; text: string } | null;
    }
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

/** Whether this request can be paid from another wallet now, or why not (`otherWay`). */
export type OtherWay = { possible: true } | { possible: false; why: Note };

/** Paying from a wallet that this page cannot reach (docs/SESSION.md section 5.11). What has arrived stands in `chain`. */
export type OtherView =
  | { at: 'closed' }
  /**
   * The payer looks at what the other wallet needs. Nothing is stored. `unsaved`: the payer said that it was sent, and that
   * could not be stored. `notice` says why, and it is tried again by itself. Until then only `takeBackOther()` leads back.
   * Address and amount are shown only while `otherWay` says that it is possible: the time can run out while the payer looks.
   * `asks`: the steps were shown before in this browser, and nobody has said what came of it. Then the screen asks that
   * first, and shows neither address nor amount: `saidOther()`, `closeOther()` for "nothing", `openOther()` for the steps.
   */
  | ({ at: 'open'; asks: boolean; unsaved: boolean } & Watched)
  /**
   * The payer said that it was sent. Stored: no tab of this browser asks Noir Wallet for this request until it is taken back.
   * It is the word of the payer and evidence of nothing. `since`: when it was said; null when what is stored cannot be read.
   */
  | ({ at: 'said'; since: number | null } & Watched);
interface Watched {
  /** BNB Chain is read again by itself while the page is visible. */
  watching: boolean;
  /** How the last act of the payer ended, when it did not do what it should, or what is wrong with what is stored. */
  notice: Note | null;
  /** What there is to say about the reading of BNB Chain: OTHER_UNREAD or OTHER_LIMIT. It stands beside `notice`. */
  reading: Note | null;
}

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
  shield: ShieldView;
  refund: RefundView;
  quote: QuoteView;
  bridge: BridgeView;
  pay: PayView;
  /** Below a payment in `pay`: that one is on the screen, and this stays as it is. */
  other: OtherView;
  proof: ProofView;
  /** Null: none that this browser knows of. When nothing else is under way, such a payment is the one in `pay`. */
  earlier: EarlierSent | null;
  /** The wallet was asked to pay, to shield or to sign from this page and has not answered. It is asked nothing else until then (rule M12). */
  walletBusy: boolean;
  /**
   * The installed wallet cannot confirm a payment in its side panel, only in a window of its own. The words are
   * `OWN_WINDOW.before` next to the Pay button, and `OWN_WINDOW.stuck` while the wallet has the payment.
   */
  ownWindowOnly: boolean;
  /** Why `pay()` would refuse now, in the order a payer solves them. Empty: it may be pressed. */
  blockers: Note[];
  /** Set when this browser's storage cannot be read or written, or when it cannot keep two tabs apart: nothing can be paid from here. */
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
  /** Asks the wallet to shield its transparent funds. Does nothing unless `wallet.enough` is `after-shielding`. */
  shield(): Promise<void>;
  /** Another transparent address of the payer for refunds; null goes back to the wallet's own. */
  useRefundAddress(address: string | null, own: boolean): void;
  acceptHistory(accepted: boolean): void;
  /** The payer wants to pay although the bridge stands still. Ends when it moves again and with the payment; does nothing when it does not stand still. */
  acceptStill(accepted: boolean): void;
  /** Asks for the amount again. An open question about price or maximum ends with it, and nothing is paid. */
  refreshQuote(): Promise<void>;
  /** The one press. Resolves when the attempt has ended one way or another; the snapshot says how. Never throws. */
  pay(o?: { acceptZat?: bigint; acceptUnreadMaximum?: boolean }): Promise<void>;
  /** Shows how to pay from another Zcash wallet, also from the question `asks`. Does nothing unless `otherWay` says that it is possible. */
  openOther(): void;
  /** Leaves that again, as long as nothing was said, or once the full amount is there. `asksFirst`: the other wallet may have the address already, so the payer is asked first whether something was sent. */
  closeOther(asksFirst?: boolean): void;
  /** The payer says that the other wallet has sent it. `other` says how that ended: it stays `open` with a notice when it could not be stored. */
  saidOther(): Promise<void>;
  /** The payer says that the other wallet has sent nothing after all, also when it could not be stored that it had. BNB Chain is read first: once the amount is there, nothing is taken back. */
  takeBackOther(): Promise<void>;
  /** Reads BNB Chain now, and goes on by itself when that had stopped. */
  watchOther(): Promise<void>;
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
  /** Asks the wallet to sign the receipt of a payment that has arrived, with a note of the payer. `proof` says how it ended. */
  signReceipt(note: string): Promise<void>;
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
  /** When it came into this list: when it was made, or when it was added from its link. */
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
  /**
   * Takes in a request from its pay link: one made in another browser, or before the data of this one was cleared. Without
   * the terms in the link nobody can settle it. Returns a note when it was not added.
   */
  addLink(text: string): Note | null;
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
  | { at: 'wallet'; askedAt: number }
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
  /**
   * The ids of the requests that `settle` is about; empty in `idle`. From the wallet on only those for which money
   * waited: the others are not part of the transaction.
   */
  settling: Hex[];
}

export interface SettleSession extends Session<SettleSnapshot> {
  pick(walletId: string | null): void;
  /** Settles these requests with one transaction. Never throws; the snapshot says how it ended. */
  settle(requests: readonly RequestFacts[]): Promise<void>;
  /** Back to `idle` after an end, so that the next settle starts clean. Does nothing while one is under way. */
  reset(): void;
}

// ---- The receipt of a paid request, found by the payee ----

export type FindView =
  | { at: 'idle' }
  /** The index is asked, a candidate is checked, or the next round is waited for: the index is some minutes behind. */
  | { at: 'looking'; since: number }
  /** This receipt passed the check of the library. `label` is its headline. */
  | { at: 'found'; receiptLink: string; code: VerdictCode; label: string }
  /** FIND_NOTHING, FIND_UNREAD (a public service gave no complete answer), FIND_UNPAID (nothing has arrived, so nobody was asked). */
  | { at: 'none'; note: Note };
export interface FindSnapshot {
  simulated: boolean;
  find: FindView;
}
export interface ReceiptFinder extends Session<FindSnapshot> {
  /** Starts anew after an end. `start()` looks once by itself. Never throws. */
  look(): Promise<void>;
}

// ---- The reader of a receipt ----

/** One question to one outside service during a check, as it really happened. */
export interface Asked {
  source: string;
  at: 'asked' | 'answered' | 'failed';
  ms: number | null;
  /** The checks that need its answers. For a Zcash source that is an expectation: the first one with the transaction in a block becomes the first source. */
  checks: CheckId[];
}

/** One check of a receipt, in words for a person. */
export interface CheckWords {
  id: CheckId;
  status: CheckStatus;
  /** What is checked. */
  title: string;
  expected: string;
  /** What the sources say. A phrase when the check passed, else one or two sentences. */
  found: string;
  /** Who said it, and how long the answer took. Empty when nobody was asked. */
  sources: Array<{ name: string; url: string | null; ms: number | null }>;
  /** The library's own words, with base units and whole ids. For whoever wants them, never in place of the others. */
  exact: { expected: string; actual: string };
}
export interface ReceiptWords {
  /** The verdict. */
  headline: string;
  /** The check that the verdict rests on, and what it found. Null when all six passed. */
  why: { check: CheckId; text: string } | null;
  /** What is true besides the headline. */
  also: Array<{ flag: VerdictFlag; text: string }>;
  checks: CheckWords[];
}
/**
 * The signature in the link, after the check. signed: the key of the refund address of this payment, `address`, made it.
 * other: it fits another payment, another note or another key. unknown: the refund address could not be read.
 */
export type PayerSays = ({ at: 'signed'; address: string } | { at: 'other' } | { at: 'unknown' }) & { note: string };
export interface ReceiptSnapshot {
  simulated: boolean;
  link: { at: 'refused'; code: TermsErrorCode | 'UNREADABLE'; text: string } | ({ at: 'ok'; depositAddress: string; zcashTxid: string; receiptLink: string; proofLink: string | null } & RequestFacts);
  /** Null: the link carries no signature, or the check has not ended yet. */
  payer: PayerSays | null;
  check:
    | { at: 'idle' }
    /** The first check, or one that somebody pressed. A repeat by itself keeps the last result until it has its own. */
    | { at: 'running'; asked: Asked[] }
    /** `result` is the library's. A screen shows `words` and `publicFacts`, and of the result only the sentence about its sources (`trust`). */
    | { at: 'done'; result: VerifyResult; words: ReceiptWords; publicFacts: PublicFacts; asked: Asked[]; finishedAt: number }
    | { at: 'failed'; text: string };
  /** The invoice on BNB Chain, read next to the check: it stays readable when the route no longer keeps its record. */
  invoice: InvoiceState | null;
  /**
   * While the verdict can still change by itself the check repeats: when the next one is due, or was, while it runs. Null:
   * nothing more is looked for unless somebody asks.
   */
  nextCheckAt: number | null;
}

export interface ReceiptSession extends Session<ReceiptSnapshot> {
  check(): Promise<void>;
}

export type { RouteState, SettlementHistory, VerifyResult };
