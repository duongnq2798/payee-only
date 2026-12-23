# The app without its screens

Status: draft 3, 2026-12-23 (after three reviews). Package `packages/session` (`@payeeonly/session`). Interfaces and links: `docs/SPEC.md`. If this file and SPEC disagree, SPEC wins; stop and report it.

The package holds everything the web app decides: creating a request, paying it, settling it, checking it. It has no screens, no framework and no direct access to the outside. A screen reads one snapshot and calls actions. The rules come from the gate page (`apps/gate`), which was reviewed against the public source of Noir Wallet 2.3.0 (`research/evidence/noir-wallet-2.3.0-source-facts.md`); what differs from the gate page is listed in section 11.

## 1. Files

| File | Holds |
|---|---|
| `src/config.ts` | Every limit, with its reason. The pinned deployment type, the mark of a simulated request, the prefix of the storage keys |
| `src/ports.ts` | The interfaces to the outside: wallet, route, BNB Chain, EVM wallet, Zcash sources, storage, tab locks, clock, page |
| `src/types.ts` | Snapshots, views, actions |
| `src/rules.ts` | Pure rules shared by all sessions |
| `src/live.ts`, `src/links.ts`, `src/invoices.ts` | The snapshot holder, link to facts, state of invoices on BNB Chain and the check of a payee: shared by all sessions |
| `src/texts.ts` | Every text of the payer's side (`src/payee/texts.ts` for the payee's side and the receipt) |
| `src/pay/` | `session.ts` (`createPaySession`) connects the parts: `prepare.ts` (before the press) with `quote.ts` and `blockers.ts`, `press.ts` (the press), `follow.ts` (after the wallet was asked) with `track.ts` and `reading.ts`; `record.ts` (what this browser stores about a payment), `wallet-answers.ts`, `context.ts` (what the parts share) |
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

- **M1** The wallet is asked at most once per deposit address. The attempt is stored, and read back, before the wallet is asked. If it cannot be stored, the wallet is not asked. An attempt whose write could not be confirmed is taken back at once, under the same lock, so that no page says later that the wallet was asked. A deposit address that stands in the record of another request of this browser is not used either, and none is used when those records cannot be looked through: notice `DEPOSIT_USED`.
- **M2** An attempt ends without a transaction in two ways only: the wallet says that it was declined (`releasesSendLock`, the one rule), or the payer gives it up (section 5.5). Every other outcome keeps the request locked. A decline that comes while the route has something for the deposit address does not end the attempt: the two contradict each other (5.4). A decline that could not be stored blocks the next payment until it is stored.
- **M3** Only a real quote that was asked for and validated in this page load is paid. A quote is never stored.
- **M4** The amount handed to the wallet is `formatZatoshi(amountInZat)`, never a text of the route. `fundingSource: 'shielded'` is always passed. No memo.
- **M5** A payment never costs more than the payer has seen: without a second question at most `LIMITS.priceMovePercent` of the amount on the screen; with it, at most the amount the payer accepted; never more than 110% of the indicative amount (the library refuses it).
- **M6** Before the wallet is asked, BNB Chain is read again. A request whose amount is already covered (settled plus waiting at the invoice address) is not paid a second time.
- **M7** Before the wallet is asked, the route is asked about every earlier deposit address of this request that the payer gave up. A deposit seen there becomes the payment. A route that cannot be read stops the press, and so does one that has no record of the address (404): how long the route keeps its records is not known (SPEC section 10). A request can then not be paid from this browser any more; the payer is told to ask for a new one. The same holds without a press: a transaction id that the wallet names after the payer gave up makes that attempt the payment again. While another attempt is open or sent, the id is stored with the attempt that was given up, the screen shows it (`earlier`, 5.4), and that attempt becomes the payment as soon as the other one is declined, given up or removed.
- **M8** Before the wallet is asked, the wallet is asked for its account. Locked, disconnected or another account: nothing is sent.
- **M9** Nothing is sent with less than `LIMITS.minSendMarginMs` before the deadline, or with a clock that is off by more than `LIMITS.clockBlockMs`. Every age has two bounds: something that was asked for in the future (the clock was set back since) counts as too old.
- **M10** One tab at a time is at the wallet for a request (`TabLocks`). Every write of a payment record happens while the lock is held, as read, change, write.
- **M11** Stored data that cannot be read means: locked. It is never overwritten.
- **M12** While the wallet has a payment request, the app sends the wallet no other request. That includes what the wallet adapter asks by itself after an event of the wallet: the wallet port holds it back until the payment request is answered (section 9). The snapshot says so (`walletBusy`), also when another tab gave the payment up in the meantime: the blocker is then `WALLET_BUSY`. Nothing is asked either before the stored record says whether the payment needs the wallet.

Truth:

- **T1** Every value of a remote service in a text goes through `remoteText` or `errorText`. No error escapes an action: it ends as a note.
- **T2** "Delivered" and "settled" rest on BNB Chain, never on the route's word alone. "Could not check" is never shown as "no history".
- **T3** With `ports.simulated` every snapshot carries `simulated: true`, and storage keys are separate from the real ones.
- **T4** No text uses a forbidden word of SPEC section 2. The privacy sentence of SPEC section 2 is used word for word or not at all.
- **T5** A request made with simulated ports carries the reference prefix `[simulation] ` (constant `SIMULATION_PREFIX`), so it is part of the terms and of the invoice address. Over real ports such a request is refused: by the payer's session as `blocked` with code `SIMULATED_REQUEST` before any service is asked, by `checkDraft` as a problem of the reference (`REFERENCE_SIMULATION`). An empty reference becomes `[simulation]`, because a reference has no space at its end; every check looks for the mark without that space. Reason: a link copied out of a demonstration would otherwise be a real request, payable with real money.

## 3. Sessions in general

`createX(...)` returns an object with `getSnapshot`, `subscribe`, `start`, `stop` and actions. The snapshot object is replaced, never changed, and stays the same object while nothing changed; React's `useSyncExternalStore` takes it as it is. While started, a session looks at the clock at least once a second for limits that pass with time (time left, age, overdue) and notifies only when something visible changed. `stop()` ends timers, listeners and reads; a wallet request that is open stays open and its answer is still stored.

An action never throws. An action that cannot run now does nothing or returns a note.

## 4. What this browser stores

Keys start with `payeeonly.v1.` (real) or `payeeonly.sim.v1.` (simulated).

| Key | Content |
|---|---|
| `terms` | `{ version, at }` of the accepted terms of use |
| `pay.<invoiceId>` | One payment record, below |
| `book` | The payee's list: `[{ payLink, createdAt, factory }]`. The factory stands next to the link because a link does not name its deployment: read with another one, it would give another invoice address |

The simulated world has the key `payeeonly.simulated-world.v1`, outside these prefixes: it is no record of the app. `control.reset()` empties the world only; a page that offers to start over also removes the keys that start with `payeeonly.sim.v1.`.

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

One key, one write: the record is the lock. The one attempt that has not ended decides, wherever it stands in the list (M7 can bring back an earlier one): open (no `ended`, no `txid`) means the wallet was asked and nobody knows more; `txid` means sent. When all have ended, one with `why: 'gave-up'` that has a `txid` decides: it went out after all. A declined attempt never has a `txid`. Two attempts that have not ended make the record unreadable. A record is read strictly (types, forms, the pay link decodes with the pinned deployment and gives this invoice id, `factory` is the pinned one); anything else is unreadable (M11). Every write is read back.

## 5. The payer: `createPaySession({ link, deployment, ports })`

### 5.1 Start

1. Decode the pay link with the pinned deployment. Refused: `link.at = 'refused'` with the library's code, and nothing else happens.
2. Read the record. Sent: go to `sent` and follow (5.6). Open attempt: `other-tab` when the tab lock is held, else `unclear` (5.5). Unreadable: `storage` is set. In all of these the wallet is not needed, and it is not asked before this step is done (M12).
3. In parallel, without waiting for each other: BNB Chain (chain id 56; code at the factory; sanctions oracle for the payee; state of the invoice), the route's token list, the wallet (`detect`, then `account()`, which opens no window).

`retry()` repeats step 3.

BNB Chain ends in `ok`, `unread` (any read failed, or gave an answer of another shape: neither "the contract is there" nor "the payee is not on the list" is concluded from it) or `blocked`: `NO_FACTORY`, `PAYEE_FLAGGED`, `ALREADY_PAID` (covered), `ABOVE_LIMIT` (amount above `LIMITS.maxRequest`), `SIMULATED_REQUEST` (T5).

Token list: `answers` when both assets are listed, `pair-missing` when one is not, `silent` when it cannot be read. The estimate is the amount times the listed USDT price divided by the listed ZEC price, rounded up to a zatoshi; null when a price is not a positive finite number.

### 5.2 Wallet, refund address, history

- `connect()` opens the wallet's window. A decline or an error goes back to `found` with a notice. `mainnetAccount` decides between `connected` and `wrong-network`.
- After a change event, and when the page becomes visible, the session asks `account()` again. Noir Wallet 2.3.0 tells the page neither that it was locked nor that it was unlocked. Null: `found`. Another transparent address: the wallet's refund address changes with it, `accepted` and the quote are dropped.
- `wallet.enough` compares the balance answer with the amount on the screen (`readBalance`) each time one of them is new. It never blocks.
- The refund address is the wallet's own transparent address, or another one the payer types and calls their own (`useRefundAddress(address, own)`). A typed address that is no mainnet `t1`/`t3` address sets `problem` and is not used. An address the payer has not called their own goes to no service.
- When the terms are accepted and a refund address is in use, its public history is looked up once per address. The snapshot holds of every answer only the source, the outcome and the number of transactions: the words of a source can hold a balance (P1). `HAS_HISTORY` and `COULD_NOT_CHECK` need `acceptHistory(true)`; `NO_HISTORY_SEEN` needs nothing.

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

`blockers`, in this order, each with a code: `STORAGE`, `LINK`, `CHAIN_CHECKING`, `CHAIN_UNREAD`, the blocked codes of 5.1, `EXPIRED`, `TIME_SHORT`, `TERMS`, `WALLET_LOOKING`, `WALLET_ABSENT`, `WALLET_CONNECT`, `WALLET_NETWORK`, `REFUND_OWN` (typed address not called own), `HISTORY_ASKING`, `HISTORY_ACCEPT`, `QUOTE_ASKING`, `QUOTE_REFUSED`, `QUOTE_NONE`, `CLOCK`, `OTHER_TAB`, `NOT_NOW` (unclear or sent; after an end without a delivery it says how to pay again), `WALLET_BUSY` (M12). For `SIMULATED_REQUEST` it is the only one. In `other-tab`, `unclear` and `sent` there are only `STORAGE` and the one of the view: what the wallet or the quote would still need is no question then. With a blocker `pay()` changes nothing except the notice.

1. `preparing: quote`. Take the real quote of this page load again when it exists, no attempt used its deposit address except one that was declined, it names the refund address in use, it is not older than `LIMITS.realQuoteMaxAgeMs` nor from the future (M9) and enough time is left. Otherwise ask for one (`dry: false`), validated against the amount on the screen. Refused: back to `idle` with the refusal as notice. When the only problem is `AMOUNT_IN_TOO_HIGH`: renew the indicative quote and say that the price moved. Clock off by more than `LIMITS.clockBlockMs`: notice `CLOCK`.
2. Above `LIMITS.priceMovePercent` of the amount on the screen and above `acceptZat`: `ask-price`. The quote is kept; `pay({ acceptZat: nowZat })` goes on with it. `refreshQuote()` leaves this question, and the one of step 3, without paying.
3. `preparing: maximum`. `readMaximum(await wallet.maximum(depositAddress), zat)`. Too little: notice `NOT_ENOUGH`. Unread or an error: `ask-maximum` unless `acceptUnreadMaximum`.
4. `preparing: last-check`, holding the tab lock (not held: `other-tab`):
   a. read the record again; anything but "no record", "declined" or "gave up" ends the press in the state it describes;
   b. M7 for every attempt with `why: 'gave-up'`: route status read now. Something seen: that attempt becomes the payment (5.5). Not readable: notice `ROUTE_UNREAD`;
   c. M6. Not readable: notice `CHAIN_UNREAD`;
   d. M8: `account()`. Null or an error: `wallet` goes to `found`, notice `WALLET_LOCKED`. Another transparent address than the connected one: notice `ACCOUNT_CHANGED`;
   e. the blockers and `realQuoteProblem` once more, with the time of now;
   f. M1: look for the deposit address in the records of the other requests once more, write the attempt and read it back.
5. `wallet`. `wallet.send({ to, amount })`. The screen shows both values. `overdue` after `LIMITS.walletWindowMs`: the approval window should have closed by itself.
   - A transaction id (`txidFrom`): store it with `source: 'wallet'` and `sentAt`, go to `sent`, then `submitDeposit` (its failure is no failure of the payment).
   - `releasesSendLock`: store `ended: declined`, back to `idle` with notice `DECLINED`. If it cannot be stored, the view is the same, `storage` is set and blocks the next payment, and the session stores it as soon as it can.
   - `releasesSendLock` while the route has something for this deposit address (possible only after `walletOverdueMs`): the attempt stays open and the view `unclear`, with a text that names both. This is the one exception to M2, and it only keeps the lock.
   - Anything else, an answer that is no transaction id included: `unclear`.
   - No answer after `LIMITS.walletOverdueMs`: `unclear`, and the tab lock is released. The answer is still awaited: when it comes it is handled as above, under the lock. A decline and an error change an attempt only while it is open. A transaction id counts also for an attempt that was given up (M7), and nothing is sent while such an id waits for the lock. An id that the wallet named is never replaced; one that the payer typed is, by the one the route lists (5.6). An answer about a payment that was removed after its end (`forget()`, in this tab or another) changes nothing.

An id that cannot be stored after the wallet has sent stays on the screen: `sent` with the receipt link, and `storage` says to copy it. The session tries again every `LIMITS.otherTabMs` until it is stored; only then the note goes away.

`earlier` in the snapshot: payments of this request that were given up and went out after all, each with its transaction id, amount and receipt link, while another attempt is at the wallet, unclear or sent. The text says that the payee may be paid twice. Null otherwise. A screen shows it next to every view.

### 5.5 `unclear`

The wallet was asked and nobody knows more. The app never asks again for this deposit address.

- The route is read for the deposit address every `LIMITS.pollMs`, for `LIMITS.trackLimitMs`, then on `checkNow()`. An origin list with a readable hash and nothing unreadable: the first hash (lowercase, without `0x`) becomes the transaction id with `source: 'route'`; go to `sent`. A state other than `PENDING_DEPOSIT`, or anything unreadable: `something`. `something` has `readable: false` when the record of the route could not be read: its text then says that, and not that the route has seen a deposit. Otherwise `nothing-yet`, whose text says that this does not show that nothing was sent.
- `useTxid(text)`: 64 hexadecimal digits. When a Zcash source knows the transaction and none of its outputs pays the deposit address, it is refused. When no source knows it yet, it is taken. `source: 'typed'`. The route is told about it with `submitDeposit`, like an id of the wallet. It stays open to correction by the route (5.6).
- `giveUp(answers)`: all of `walletSynced`, `noActivity`, `balanceUnchanged`; at least `LIMITS.unclearWaitMs` since `askedAt`, or `declinedMyself`; and a route read made now that says `nothing-yet`. Then `ended: gave-up`, back to `idle`, with a notice that says: a new quote gets a new deposit address, and if the first payment still goes out, the payee is paid twice.
- While `other-tab`, the record is read again every `LIMITS.otherTabMs` and on every storage event.
- When the browser's data is cleared while a payment is `unclear`, or `sent` and not over, the view stays, nothing can be paid, and the session writes the record back under the tab lock. For `sent` it reads public data first: another tab may have removed the payment after an end this page had not heard of, and then nothing is written. The view goes back to `idle` only when the payment is over, or when a record exists that no longer has it.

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

`settled`, `refunded` and `failed` are stored as `final` and end the reading. `delivered` goes on at a quarter of the pace. `otherDeposits` is the number of readable origin hashes minus one.

When the route lists transactions and the one on the screen is not among them: a typed id is replaced, on the screen and in the record, by the first one listed (`source: 'route'`); an id that the wallet named stays, and `route.problem` says that the route lists another one. A list with anything unreadable in it proves neither.

`forget()` works for a record with `final`, or one that is `delivered`; nothing else. It resolves to false when the payment is not finished or could not be removed now, and the payment then stays on the screen. It removes the finished attempt and the declined ones; attempts with `why: 'gave-up'` stay (M7), and with none of them the key is removed. After it the session is `idle` again, or shows a payment that was given up and went out after all; the wallet is asked for its account again, and BNB Chain is read before anything can be paid. It counts as an act of the payer for `LIMITS.quoteIdleMs`.

## 6. The payee: `checkDraft`, `createRequest`, `createBook`

`checkDraft(draft, { now, deployment, simulated })` is pure and returns every problem with its field. Spaces at both ends of the payee and of the amount are cut first: a person cannot see them.

- Payee: `0x` and 40 hexadecimal digits; all lower case or all upper case is taken and gets its checksum; mixed case with a wrong checksum is refused ("one character may be wrong"); the zero address, the token, the factory and the vault implementation are refused.
- Amount: `^\d{1,7}(\.\d{1,6})?$`; a comma is refused with the hint to use a point; `LIMITS.minRequest` to `LIMITS.maxRequest`.
- Expiry: `LIMITS.minExpirySeconds` to `LIMITS.maxExpirySeconds` from now.
- Reference: every space character (Zs) becomes U+0020, runs are joined, both ends are cut (SPEC section 10). Then the library's rule: a hidden character is named by its code point, more than 140 bytes by the count. An empty reference is allowed.

`createRequest(draft, { deployment, ports, book })` returns `CreateRequestResult`. With `simulated`, `checkDraft` puts `SIMULATION_PREFIX` in front of the reference (T5), once; the prefix counts towards the 140 bytes. It checks the draft again, then BNB Chain: chain id 56, code at the factory (`NO_FACTORY`), the oracle (`PAYEE_FLAGGED`), any failed read (`CHAIN_UNREAD`). The salt comes from `ports.salt()`. The link is encoded with `ports.page.origin`, decoded again and compared. `kept: false` when the book could not store it: the request is valid all the same and the screen says to save the link.

`createBook({ deployment, ports })` is a session over the stored list: `add(facts)`, `remove(invoiceId)`, `refresh()`, `csv()`. The snapshot carries `simulated` like every other (T3). `refresh()` during a read starts another one after it, so that it never ends with a state from before the call. While visible it refreshes every `LIMITS.bookRefreshMs` as long as an entry is neither settled nor expired for longer than `LIMITS.bookAfterExpiryMs`. An entry whose factory is not the pinned one, or whose link does not decode with the pinned deployment, is kept in storage and left out of the list, and `error` says how many. CSV: header row, one row per entry (created, reference, amount, token, payee, expires, state, settled amount, waiting amount, read at, read problem, invoice id, invoice address, pay link), times in UTC, RFC 4180 quoting; `read at` is when the state was read, `read problem` is there when a later read failed, so that an old state is not taken for the state of now; a field that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading apostrophe. The text has no byte order mark: the screen that makes a file of it puts U+FEFF in front, because some spreadsheet programs misread UTF-8 without it.

`readInvoices(ports, deployment, terms[])` (`src/invoices.ts`) reads `statusOf` for all of them through Multicall3 `aggregate3` with `allowFailure`, 100 per call, after checking the chain id. One result per input: a state or an error text.

## 7. Settle: `createSettleSession({ deployment, ports })`

`pick(walletId)`, `settle(facts[])` (1 to `LIMITS.settleBatchMax` invoices), `reset()`. The screen needs no preview step: the only possible destination is the payee of the terms, and the wallet shows the call.

1. Read the invoices; keep those with something waiting; none: notice `NOTHING_WAITING`.
2. One: `factory.settle(terms)`. Several: Multicall3 `aggregate3` with `allowFailure: true`.
3. `prepare`, then `send`. A failure before `asked`: `idle` with a notice, nothing was sent. Provider code 4001: notice `DECLINED`. Any other failure after `asked`: `unclear` with `hash: null`; settling again does no harm. No answer `LIMITS.walletOverdueMs` after `asked`: `unclear` with `hash: null` too, and a hash that comes later is still followed (step 4). The words of an EVM wallet are cut down like those of the Zcash wallet, because they can hold a balance or an address (P1).
4. `confirmTx`; read the `InvoiceSettled` events of the pinned factory for the ids asked for; one result per invoice asked for; `swept` is null for one that this transaction did not move, and its total is read again. A transaction that was sent and could not be confirmed is `unclear` with its `hash`. A reverted single settle means that someone else settled it first or that the balance changed: read the state again and say what it is.

`reset()` leaves a finished or unclear settle, and also one that is still `preparing`: a wallet may never answer the question for its account. Nothing is asked of the wallet after that, and a late answer changes nothing. While the wallet has the transaction and while it is confirmed, `reset()` does nothing.

## 8. The receipt: `createReceiptSession({ link, deployment, ports })`

Decodes the receipt link and runs the library's `verifyReceipt` with the ports. The six checks, the verdict and their words are the library's; nothing is added to a verdict. Each outside service is wrapped so that `asked` shows the real order and duration of the questions: one row per service, `ms` is the time with at least one question open, and the row is `failed` when a question had no answer. "No such record" (a 404 of the route, an unknown transaction) is an answer, and so is a refused `eth_getBlockReceipts`, because the library asks `eth_getLogs` next. The invoice state read next to the check is not listed. `check()` runs it again; `IN_PROGRESS` and `AWAITING_SETTLEMENT` repeat after `LIMITS.receiptRepeatMs`, `NOT_VERIFIABLE` after `LIMITS.receiptRepeatUnavailableMs` when a check is unavailable, or when a Zcash source does not know the transaction yet and the record of the route does fit, while visible and for at most `LIMITS.trackLimitMs`. A repeat that nobody pressed keeps the last result on the screen until it has its own. The invoice state is read next to it.

With `simulated: true` the session takes the links out of the checks and puts "(simulated)" behind the names of their sources: the library does not know that nothing real is behind its ports, and its links would lead to real services. For the same reason it replaces two texts of the library: the sentence about whom the reader trusts names the simulated sources and says that no real service was asked, and the note says that the transaction ids are made up. These are the only exceptions to "the words are the library's". A screen makes no link of a hash there either.

`whatIf(receipt, change, { deployment, origin })` takes the decoded receipt and changed terms and returns `{ invoiceId, invoiceAddress, receiptLink }`: the address a forged receipt would have to match, and the forged link itself, which a new receipt session checks like any other. It throws the library's `TermsError` when the changed terms may not stand in a link (the factory as payee, for example); a screen catches it or offers fixed changes only.

## 9. Real ports and simulated ports

`browserPorts(options?)`: `NoirZcashWalletAdapter` 0.2.13 (`account()` uses `connect({ silent: true })`, which opens no window; `onChange` covers `accountChanged`, `chainChanged`, `disconnect`; what the adapter asks by itself after such an event waits while a payment request is open, M12), `RouteClient`, a public client of viem over the RPC list of the library without ranking, EIP-6963 discovery with the one injected provider as fallback, `browserZcashSources()`, `assessRefundAddress`, `localStorage`, `navigator.locks`, `crypto.getRandomValues`. `wallet_sendTransaction` is refused inside the EVM port, as in the gate page: one wallet window for one press. Every question to the route, a Zcash source or a history service ends after `LIMITS.answerWithinMs`.

`createSimulation({ deployment, clock, store, page, tabs?, speed? })` returns `{ ports, control }`. The web app passes clock, store, page and tabs of `browserPorts()`; without `tabs`, simulations over the same store object share a lock in memory, which reaches no other browser tab. It answers with the shapes the real services use (synthetic values; SPEC section 8 forbids recorded answers) and goes through the library's own readers. The simulated wallet declines the way Noir Wallet 2.3.0 does. The simulated state (deposits, transfers, settlements) lives in `store`, so that the request, the payment and the receipt pages of one browser see the same world. A simulated refund is part of the simulated history of its refund address. `control` sets faults, holds and releases the wallet window, moves the clock's offset and counts calls. Names, addresses and hashes are visibly artificial, and every source is called "simulated".

## 10. Texts

Plain English a payer understands, one or two short sentences, first what happened, then what to do. No forbidden word (T4), no exclamation mark, no dash as punctuation, no "please", no blame. "Nothing was sent" is said only when it is certain. The reason why a link is refused is said in the words of this app, one text per code of the library (`LINK_REFUSED`). Numbers and limits come from `LIMITS`.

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

Unit tests with small fakes written in the test file, the clock of `test/clock.ts`, no network, no timers of the system. Every rule of section 2 has at least one test whose name starts with its number. `test/pay/random.test.ts` plays seeded random payments in several tabs, with stores that fail, clocks that jump, data that is cleared and answers that come late, and checks the money rules at the moment the wallet is asked; `test/pay/two-tabs.test.ts` checks that two tabs agree with the record in the end. The flow test (`test/flow.test.ts`) runs request, payment, settle and receipt over the simulated ports and ends in the verdict "Paid on time from shielded funds", also after a decline, after both kinds of an unclear outcome, after a reload in every state of `PayView`, with two tabs, and after a refund; a batch in which somebody else settled one invoice; and a forged receipt, which fails.
