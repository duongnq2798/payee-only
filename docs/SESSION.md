# The app without its screens

Status: draft 1, 2026-12-23. Package `packages/session` (`@payeeonly/session`). Interfaces and links: `docs/SPEC.md`. If this file and SPEC disagree, SPEC wins; stop and report it.

The package holds everything the web app decides: creating a request, paying it, settling it, checking it. It has no screens, no framework and no direct access to the outside. A screen reads one snapshot and calls actions. The rules come from the gate page (`apps/gate`), which was reviewed against the public source of Noir Wallet 2.3.0 (`research/evidence/noir-wallet-2.3.0-source-facts.md`); what differs from the gate page is listed in section 11.

## 1. Files

| File | Holds |
|---|---|
| `src/config.ts` | Every limit, with its reason. The pinned deployment type |
| `src/ports.ts` | The interfaces to the outside: wallet, route, BNB Chain, EVM wallet, Zcash sources, storage, tab locks, clock, page |
| `src/types.ts` | Snapshots, views, actions |
| `src/rules.ts` | Pure rules shared by all sessions |
| `src/live.ts`, `src/links.ts`, `src/invoices.ts` | The snapshot holder, link to facts, state of invoices on BNB Chain and the check of a payee: shared by all sessions |
| `src/texts.ts` | Every text of the payer's side (`src/payee/texts.ts` for the payee's side and the receipt) |
| `src/pay/` | `record.ts` (what this browser stores about a payment), `session.ts` (`createPaySession`), `track.ts` |
| `src/payee/` | `draft.ts` (`checkDraft`, `createRequest`), `book.ts` (`createBook`), `settle.ts` (`createSettleSession`), `csv.ts` |
| `src/receipt/` | `session.ts` (`createReceiptSession`, `whatIf`) |
| `src/browser/` | The real ports (`browserPorts`) |
| `src/sim/` | The simulated ports (`createSimulation`) |

`src/browser/` and `src/sim/` are the only folders that may touch `window`, `localStorage`, `fetch`, `crypto`, timers or the system clock.

## 2. Rules that never bend

Privacy:

- **P1** No balance, no wallet maximum and no shielded address in a snapshot, in storage, in a text or in a log. They are read, compared and dropped. `wallet.enough` is the only trace.
- **P2** The refund address goes to an outside service (history lookup, route) only after the terms of use are accepted.
- **P3** Nothing is sent to a server of ours: there is none. No telemetry, no console output.

Money:

- **M1** The wallet is asked at most once per deposit address. The attempt is stored, and read back, before the wallet is asked. If it cannot be stored, the wallet is not asked.
- **M2** An attempt ends without a transaction in two ways only: the wallet says that it was declined (`releasesSendLock`, the one rule), or the payer gives it up (section 5.5). Every other outcome keeps the request locked.
- **M3** Only a real quote that was asked for and validated in this page load is paid. A quote is never stored.
- **M4** The amount handed to the wallet is `formatZatoshi(amountInZat)`, never a text of the route. `fundingSource: 'shielded'` is always passed. No memo.
- **M5** A payment never costs more than the payer has seen: without a second question at most `LIMITS.priceMovePercent` of the amount on the screen; with it, at most the amount the payer accepted; never more than 110% of the indicative amount (the library refuses it).
- **M6** Before the wallet is asked, BNB Chain is read again. A request whose amount is already covered (settled plus waiting at the invoice address) is not paid a second time.
- **M7** Before the wallet is asked, the route is asked about every earlier deposit address of this request that the payer gave up. A deposit seen there becomes the payment.
- **M8** Before the wallet is asked, the wallet is asked for its account. Locked, disconnected or another account: nothing is sent.
- **M9** Nothing is sent with less than `LIMITS.minSendMarginMs` before the deadline, or with a clock that is off by more than `LIMITS.clockBlockMs`.
- **M10** One tab at a time is at the wallet for a request (`TabLocks`). Every write of a payment record happens while the lock is held, as read, change, write.
- **M11** Stored data that cannot be read means: locked. It is never overwritten.
- **M12** While the wallet has a payment request, the app sends the wallet no other request.

Truth:

- **T1** Every value of a remote service in a text goes through `remoteText` or `errorText`. No error escapes an action: it ends as a note.
- **T2** "Delivered" and "settled" rest on BNB Chain, never on the route's word alone. "Could not check" is never shown as "no history".
- **T3** With `ports.simulated` every snapshot carries `simulated: true`, and storage keys are separate from the real ones.
- **T4** No text uses a forbidden word of SPEC section 2. The privacy sentence of SPEC section 2 is used word for word or not at all.
- **T5** A request made with simulated ports carries the reference prefix `[simulation] ` (constant `SIMULATION_PREFIX`), so it is part of the terms and of the invoice address. Over real ports such a request is refused: by the payer's session as `blocked` with code `SIMULATED_REQUEST` before any service is asked, by `checkDraft` as a problem of the reference. Reason: a link copied out of a demonstration would otherwise be a real request, payable with real money.

## 3. Sessions in general

`createX(...)` returns an object with `getSnapshot`, `subscribe`, `start`, `stop` and actions. The snapshot object is replaced, never changed, and stays the same object while nothing changed; React's `useSyncExternalStore` takes it as it is. While started, a session looks at the clock at least once a second for limits that pass with time (time left, age, overdue) and notifies only when something visible changed. `stop()` ends timers, listeners and reads; a wallet request that is open stays open and its answer is still stored.

An action never throws. An action that cannot run now does nothing or returns a note.

## 4. What this browser stores

Keys start with `payeeonly.v1.` (real) or `payeeonly.sim.v1.` (simulated).

| Key | Content |
|---|---|
| `terms` | `{ version, at }` of the accepted terms of use |
| `pay.<invoiceId>` | One payment record, below |
| `book` | The payee's list: `[{ payLink, createdAt }]` |

```ts
interface PayRecord {
  v: 1;
  payLink: string;            // the terms; everything else about the request is recomputed from it
  factory: Address;           // the deployment it was made with
  attempts: Attempt[];        // in time order
  final: null | 'settled' | 'refunded' | 'failed';
}
interface Attempt {
  depositAddress: string;
  zat: string;                // what the wallet was asked to pay
  askedAt: number;
  ended: null | { at: number; why: 'declined' | 'gave-up' };
  txid: string | null;
  source: null | 'wallet' | 'typed' | 'route';
  sentAt: number | null;      // when the wallet answered; null when it did not
}
```

One key, one write: the record is the lock. The last attempt decides: open (no `ended`, no `txid`) means the wallet was asked and nobody knows more; `txid` means sent. A record is read strictly (types, forms, the pay link decodes with the pinned deployment and gives this invoice id, `factory` is the pinned one); anything else is unreadable (M11). Every write is read back.

## 5. The payer: `createPaySession({ link, deployment, ports })`

### 5.1 Start

1. Decode the pay link with the pinned deployment. Refused: `link.at = 'refused'` with the library's code, and nothing else happens.
2. Read the record. Sent: go to `sent` and follow (5.6). Open attempt: `other-tab` when the tab lock is held, else `unclear` (5.5). Unreadable: `storage` is set. In all of these the wallet is not needed.
3. In parallel, without waiting for each other: BNB Chain (chain id 56; code at the factory; sanctions oracle for the payee; state of the invoice), the route's token list, the wallet (`detect`, then `account()`, which opens no window).

`retry()` repeats step 3.

BNB Chain ends in `ok`, `unread` (any read failed) or `blocked`: `NO_FACTORY`, `PAYEE_FLAGGED`, `ALREADY_PAID` (covered), `ABOVE_LIMIT` (amount above `LIMITS.maxRequest`), `SIMULATED_REQUEST` (T5).

Token list: `answers` when both assets are listed, `pair-missing` when one is not, `silent` when it cannot be read. The estimate is the amount times the listed USDT price divided by the listed ZEC price, rounded up to a zatoshi; null when a price is not a positive finite number.

### 5.2 Wallet, refund address, history

- `connect()` opens the wallet's window. A decline or an error goes back to `found` with a notice. `mainnetAccount` decides between `connected` and `wrong-network`.
- After a change event the session asks `account()` again. Null: `found`. Another transparent address: the wallet's refund address changes with it, `accepted` and the quote are dropped.
- `wallet.enough` compares the balance answer with the amount on the screen (`readBalance`) each time one of them is new. It never blocks.
- The refund address is the wallet's own transparent address, or another one the payer types and calls their own (`useRefundAddress(address, own)`). A typed address that is no mainnet `t1`/`t3` address sets `problem` and is not used.
- When the terms are accepted and a refund address is in use, its public history is looked up once per address. `HAS_HISTORY` and `COULD_NOT_CHECK` need `acceptHistory(true)`; `NO_HISTORY_SEEN` needs nothing.

### 5.3 Indicative quote

Asked for by itself when the link, BNB Chain and the time allow a payment, the terms are accepted and a refund address is in use (`dry: true`, built and validated by the library). Renewed at `LIMITS.quoteRefreshMs` while the page is visible, nothing is under way and the payer did something within `LIMITS.quoteIdleMs`; also when the page becomes visible with an older one. A renewal that fails keeps the shown amount until it is three times that age, then shows the refusal.

Refusals, from the error of the library:

| Kind | When |
|---|---|
| `paused` | HTTP 400 and the text starts with `Quoting for this pair is not available`; or HTTP 500 to 599 |
| `too-small` | HTTP 400 and the text starts with `Amount is too low for bridge`. The number after `try at least` is read as USDT base units into `smallest` (rounded up to 2 decimals), when it is a plain integer of at most 30 digits |
| `busy` | HTTP 429 |
| `unreachable` | `NETWORK` |
| `unsafe` | `QuoteValidationError`; the text names the problem codes. A deposit address sent in answer to a dry request is never shown |
| `other` | everything else, with the error text |

`usd` comes from `quote.amountInUsd` and `quote.amountOutUsd` when both are plain decimals; it is shown, never stored and never decides anything.

### 5.4 `pay()`

One press. A second call while one is running does nothing (taken synchronously, before any `await`).

`blockers`, in this order, each with a code: `STORAGE`, `LINK`, `CHAIN_CHECKING`, `CHAIN_UNREAD`, the blocked codes of 5.1, `EXPIRED`, `TIME_SHORT`, `TERMS`, `WALLET_LOOKING`, `WALLET_ABSENT`, `WALLET_CONNECT`, `WALLET_NETWORK`, `REFUND_OWN` (typed address not called own), `HISTORY_ASKING`, `HISTORY_ACCEPT`, `QUOTE_ASKING`, `QUOTE_REFUSED`, `QUOTE_NONE`, `CLOCK`, `OTHER_TAB`, `NOT_NOW` (unclear or sent). With a blocker `pay()` changes nothing except the notice.

1. `preparing: quote`. Take the real quote of this page load again when it exists, no attempt used its deposit address except one that was declined, it names the refund address in use, it is not older than `LIMITS.realQuoteMaxAgeMs` and enough time is left. Otherwise ask for one (`dry: false`), validated against the amount on the screen. Refused: back to `idle` with the refusal as notice. When the only problem is `AMOUNT_IN_TOO_HIGH`: renew the indicative quote and say that the price moved. Clock off by more than `LIMITS.clockBlockMs`: notice `CLOCK`.
2. Above `LIMITS.priceMovePercent` of the amount on the screen and above `acceptZat`: `ask-price`. The quote is kept; `pay({ acceptZat: nowZat })` goes on with it.
3. `preparing: maximum`. `readMaximum(await wallet.maximum(depositAddress), zat)`. Too little: notice `NOT_ENOUGH`. Unread or an error: `ask-maximum` unless `acceptUnreadMaximum`.
4. `preparing: last-check`, holding the tab lock (not held: `other-tab`):
   a. read the record again; anything but "no record", "declined" or "gave up" ends the press in the state it describes;
   b. M7 for every attempt with `why: 'gave-up'`: route status read now. Something seen: that attempt becomes the payment (5.5). Not readable: notice `ROUTE_UNREAD`;
   c. M6. Not readable: notice `CHAIN_UNREAD`;
   d. M8: `account()`. Null or an error: `wallet` goes to `found`, notice `WALLET_LOCKED`. Another transparent address than the connected one: notice `ACCOUNT_CHANGED`;
   e. the blockers and `realQuoteProblem` once more, with the time of now;
   f. M1: write the attempt and read it back.
5. `wallet`. `wallet.send({ to, amount })`. The screen shows both values.
   - A transaction id (`txidFrom`): store it with `source: 'wallet'` and `sentAt`, go to `sent`, then `submitDeposit` (its failure is no failure of the payment).
   - `releasesSendLock`: store `ended: declined`, back to `idle` with notice `DECLINED`.
   - Anything else, an answer that is no transaction id included: `unclear`.
   - No answer after `LIMITS.walletOverdueMs`: `unclear`, and the tab lock is released. The answer is still awaited: when it comes it is handled as above, under the lock, if the attempt is still open.

An id that cannot be stored after the wallet has sent stays on the screen: `sent` with the receipt link, and `storage` says to copy it.

### 5.5 `unclear`

The wallet was asked and nobody knows more. The app never asks again for this deposit address.

- The route is read for the deposit address every `LIMITS.pollMs`, for `LIMITS.trackLimitMs`, then on `checkNow()`. An origin list with a readable hash and nothing unreadable: the first hash (lowercase, without `0x`) becomes the transaction id with `source: 'route'`; go to `sent`. A state other than `PENDING_DEPOSIT`, or anything unreadable: `something`. Otherwise `nothing-yet`, whose text says that this does not show that nothing was sent.
- `useTxid(text)`: 64 hexadecimal digits. When a Zcash source knows the transaction and none of its outputs pays the deposit address, it is refused. When no source knows it yet, it is taken. `source: 'typed'`.
- `giveUp(answers)`: all of `walletSynced`, `noActivity`, `balanceUnchanged`; at least `LIMITS.unclearWaitMs` since `askedAt`, or `declinedMyself`; and a route read made now that says `nothing-yet`. Then `ended: gave-up`, back to `idle`, with a notice that says: a new quote gets a new deposit address, and if the first payment still goes out, the payee is paid twice.
- While `other-tab`, the record is read again every 2 seconds and on every storage event.

### 5.6 `sent`

`receiptLink` exists from the first moment. Every `LIMITS.pollMs` for `LIMITS.trackLimitMs` (then `stopped`, and `checkNow()` starts it again): the route's status, the invoice on BNB Chain, and every second round the first Zcash source, until it reports a height.

| Stage | Rule, first match wins |
|---|---|
| `refunded`, `failed`, `short` | Route state `REFUNDED`, `FAILED`, `INCOMPLETE_DEPOSIT` |
| `settled` | Route `SUCCESS`, `totalPaid >= amount`, nothing waits |
| `delivered` | Route `SUCCESS` and the invoice is covered |
| `converting` | Route `PROCESSING`, or `SUCCESS` while BNB Chain does not show the amount yet |
| `seen` | Route `KNOWN_DEPOSIT_TX`, or an origin list with a readable hash, or a Zcash source has the transaction |
| `sent` | otherwise |

`settled`, `refunded` and `failed` are stored as `final` and end the reading. `delivered` goes on at a quarter of the pace. `otherDeposits` is the number of readable origin hashes minus one. `forget()` works for a record with `final`, or one that is `delivered`; nothing else. It removes the finished attempt and the declined ones; attempts with `why: 'gave-up'` stay (M7), and with none of them the key is removed. After it the session is `idle` again, and BNB Chain is read before anything can be paid.

## 6. The payee: `checkDraft`, `createRequest`, `createBook`

`checkDraft(draft, { now, deployment })` is pure and returns every problem with its field.

- Payee: `0x` and 40 hexadecimal digits; all lower case or all upper case is taken and gets its checksum; mixed case with a wrong checksum is refused ("one character may be wrong"); the zero address, the token, the factory and the vault implementation are refused.
- Amount: `^\d{1,7}(\.\d{1,6})?$`; a comma is refused with the hint to use a point; `LIMITS.minRequest` to `LIMITS.maxRequest`.
- Expiry: `LIMITS.minExpirySeconds` to `LIMITS.maxExpirySeconds` from now.
- Reference: every space character (Zs) becomes U+0020, runs are joined, both ends are cut (SPEC section 10). Then the library's rule: a hidden character is named by its code point, more than 140 bytes by the count. An empty reference is allowed.

`createRequest(draft, { deployment, ports, book })` returns `CreateRequestResult`. Over simulated ports it puts `SIMULATION_PREFIX` in front of the reference (T5); the prefix counts towards the 140 bytes. It checks the draft again, then BNB Chain: chain id 56, code at the factory (`NO_FACTORY`), the oracle (`PAYEE_FLAGGED`), any failed read (`CHAIN_UNREAD`). The salt comes from `ports.salt()`. The link is encoded with `ports.page.origin`, decoded again and compared. `kept: false` when the book could not store it: the request is valid all the same and the screen says to save the link.

`createBook({ deployment, ports })` is a session over the stored list: `add(facts)`, `remove(invoiceId)`, `refresh()`, `csv()`. While visible it refreshes every 20 seconds as long as an entry is neither settled nor expired for more than a day. An entry whose link does not decode with the pinned deployment is kept in storage and left out of the list, and `error` says how many. CSV: header row, one row per entry (created, reference, amount, token, payee, expires, state, settled amount, waiting amount, invoice id, invoice address, pay link), times in UTC, RFC 4180 quoting; a field that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading apostrophe.

`readInvoices(ports, deployment, terms[])` (`src/invoices.ts`) reads `statusOf` for all of them through Multicall3 `aggregate3` with `allowFailure`, 100 per call, after checking the chain id. One result per input: a state or an error text.

## 7. Settle: `createSettleSession({ deployment, ports })`

`pick(walletId)`, `settle(facts[])` (1 to 50 invoices), `reset()`. The screen needs no preview step: the only possible destination is the payee of the terms, and the wallet shows the call.

1. Read the invoices; keep those with something waiting; none: notice `NOTHING_WAITING`.
2. One: `factory.settle(terms)`. Several: Multicall3 `aggregate3` with `allowFailure: true`.
3. `prepare`, then `send`. A failure before `asked`: `idle` with a notice, nothing was sent. Provider code 4001: notice `DECLINED`. Any other failure after `asked`: `unclear`; settling again does no harm.
4. `confirmTx`; read the `InvoiceSettled` events of the pinned factory for the ids asked for; one result per invoice. A reverted single settle means that someone else settled it first or that the balance changed: read the state again and say what it is.

## 8. The receipt: `createReceiptSession({ link, deployment, ports })`

Decodes the receipt link and runs the library's `verifyReceipt` with the ports. The six checks, the verdict and their words are the library's; nothing is added to a verdict. Each outside service is wrapped so that `asked` shows the real order and duration of the questions (BNB Chain counts as one service). `check()` runs it again; `IN_PROGRESS` and `AWAITING_SETTLEMENT` repeat every 30 seconds, `NOT_VERIFIABLE` with an unavailable check every 60 seconds, while visible and for at most `LIMITS.trackLimitMs`. The invoice state is read next to it.

`whatIf(receipt, change, { deployment, origin })` takes the decoded receipt and changed terms and returns `{ invoiceId, invoiceAddress, receiptLink }`: the address a forged receipt would have to match, and the forged link itself, which a new receipt session checks like any other.

## 9. Real ports and simulated ports

`browserPorts(options?)`: `NoirZcashWalletAdapter` 0.2.13 (`account()` uses `connect({ silent: true })`, which opens no window; `onChange` covers `accountChanged`, `chainChanged`, `disconnect`), `RouteClient`, a public client of viem over the RPC list of the library without ranking, EIP-6963 discovery with the one injected provider as fallback, `browserZcashSources()`, `assessRefundAddress`, `localStorage`, `navigator.locks`, `crypto.getRandomValues`. `wallet_sendTransaction` is refused inside the EVM port, as in the gate page: one wallet window for one press.

`createSimulation({ deployment, clock, store, page, speed? })` returns `{ ports, control }`. It answers with the shapes the real services use (synthetic values; SPEC section 8 forbids recorded answers) and goes through the library's own readers. The simulated wallet declines the way Noir Wallet 2.3.0 does. The simulated state (deposits, transfers, settlements) lives in `store`, so that the request, the payment and the receipt pages of one browser see the same world. `control` sets faults, holds and releases the wallet window, moves the clock's offset and counts calls. Names, addresses and hashes are visibly artificial, and every source is called "simulated".

## 10. Texts

Plain English a payer understands, one or two short sentences, first what happened, then what to do. No forbidden word (T4), no exclamation mark, no dash as punctuation, no "please", no blame. "Nothing was sent" is said only when it is certain. Numbers and limits come from `LIMITS`.

## 11. What differs from the gate page

| Gate page | Here | Why |
|---|---|---|
| Two quotes, pre-flight and pay are separate presses | One press | One approval is the product; the same checks run in the same order |
| An evidence file is written before the wallet is asked | No evidence file | A payer's computer keeps only the record of section 4 |
| Locks and run are two keys | One record per request | One write cannot leave half a state |
| Cap of 0.01 ZEC and 2 USDT | `LIMITS.maxRequest`, and M5 | The product pays real amounts |
| The operator pastes a transaction id the route shows | It is taken from the route by itself | The payer should not have to |
| Discard, then a new request | Give up, then a new quote for the same request | A payer cannot create a new request |
| A second tab must reload | A second tab follows the record | |
| The refund address is the wallet's | Or another own address of the payer | Lets a payer keep a public history out of the payment |

## 12. Tests

Unit tests with small fakes written in the test file, the clock of `test/clock.ts`, no network, no timers of the system. Every rule of section 2 has at least one test whose name starts with its number. The flow test runs request, payment, settle and receipt over the simulated ports and ends in the verdict "Paid on time from shielded funds".
