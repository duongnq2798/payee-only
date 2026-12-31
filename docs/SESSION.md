# The app without its screens

Status: draft 7, 2026-12-31, after the audit. It adds to draft 6: the signature of the route is checked before the wallet is asked (M14), the price is compared with the market (M15), a second node of BNB Chain is asked in the last check (M6), a record of the route has to be about this payment (5.5), an end that the route takes back is no end (5.6), an old answer about the history of an address is not used (P6), and the payee finds the receipt without the payer (9.1). Package `packages/session` (`@payeeonly/session`). Interfaces and links: `docs/SPEC.md`. If this file and SPEC disagree, SPEC wins; stop and report it.

The package holds everything the web app decides: creating a request, paying it, settling it, checking it. It has no screens, no framework and no direct access to the outside. A screen reads one snapshot and calls actions. The rules come from the gate page (`apps/gate`), which was reviewed against the public source of Noir Wallet 2.3.0 (<https://github.com/NoirWallet/noir-wallet/tree/v2.3.0>); what differs from the gate page is listed in section 11.

## 1. Files

| File | Holds |
|---|---|
| `src/config.ts` | Every limit, with its reason. The pinned deployment type, the mark of a simulated request, the prefix of the storage keys |
| `src/ports.ts` | The interfaces to the outside: wallet, route, BNB Chain, EVM wallet, Zcash sources, address history, the ZEC bridge, storage, tab locks, clock, page, salt |
| `src/types.ts` | Snapshots, views, actions |
| `src/rules.ts` | Pure rules shared by all sessions |
| `src/live.ts`, `src/links.ts`, `src/invoices.ts` | The snapshot holder, link to facts, state of invoices on BNB Chain and the check of a payee: shared by all sessions |
| `src/texts.ts` | Every text of the payer's side (`src/payee/texts.ts` for the payee's side and the receipt) |
| `src/format.ts` | Amounts, times and short ids as a person reads them (`@payeeonly/session/format`), for the sessions and for the screens |
| `src/public.ts` | What everyone can see of a payment by now (5.8) |
| `src/pay/` | `session.ts` (`createPaySession`) connects the parts: `prepare.ts` (before the press) with `quote.ts`, `market.ts` (what ZEC costs outside the route) and `blockers.ts`, `press.ts` (the press), `follow.ts` (after the wallet was asked) with `track.ts`, `reading.ts` and `deposits.ts` (the deposits that public data has shown); `bridge.ts` (5.7), `record.ts` (what this browser stores about a payment), `wallet-answers.ts`, `context.ts` (what the parts share) |
| `src/payee/` | `draft.ts` (`checkDraft`, `createRequest`), `book.ts` (`createBook`), `settle.ts` (`createSettleSession`), `csv.ts` |
| `src/receipt/` | `session.ts` (`createReceiptSession`, `whatIf`), `words.ts` (the result of a check in words, section 8), `find.ts` (`createReceiptFinder`, section 9.1) |
| `src/browser/` | The real ports in parts, one entry for each kind of page (section 9) |
| `src/sim/` | The simulated ports (`createSimulation`) |

`src/browser/` and `src/sim/` are the only folders that may touch `window`, `localStorage`, `fetch`, `crypto`, timers or the system clock.

## 2. Rules that never bend

Privacy:

- **P1** No balance, no wallet maximum and no shielded address in a snapshot, in storage, in a text or in a log. They are read, compared and dropped. `wallet.enough` is the only trace: enough, not enough, enough once the transparent ZEC of the account is shielded, or not known.
- **P2** The refund address goes to an outside service (history lookup, route) only after the terms of use are accepted.
- **P3** Nothing is sent to a server of ours: there is none. No telemetry, no console output.
- **P4** The second node of BNB Chain (M6) hears the id and the address of the request and no other part of the terms, and only in the last check of a press.
- **P5** The index that names candidates for a receipt (9.1) hears the address of a request only once BNB Chain shows that something has arrived there, and only from the list of the payee.
- **P6** "No history seen" is not kept against better knowledge. An address of the wallet that held transparent funds while this page was open has a history, whatever an index says. An answer that no history was seen counts for `LIMITS.historyMaxAgeMs`; when it is older, the address is looked up again before the wallet is asked, and an acceptance given before does not count for a history that shows up then.

Money:

- **M1** The wallet is asked at most once per deposit address; only an attempt that the wallet reported as declined does not count. The attempt is stored, and read back, before the wallet is asked. If it cannot be stored, the wallet is not asked. An attempt whose write could not be confirmed is taken back under the same lock, or as soon as the store works again (until then `storage` is `STORAGE_WRITE`), so that no page says later that the wallet was asked. A deposit address that stands in the record of another request of this browser is not used either, and none is used when those records cannot be looked through: notice `DEPOSIT_USED`. One limit: `forget()` removes the address with the payment. A page that has shown the payment refuses the address all the same; after a new page load nothing here notices a route that hands it out a second time.
- **M2** An attempt ends without a transaction in two ways only: the wallet says that it was declined (`releasesSendLock`, the one rule), or the payer gives it up (section 5.5), which counts for that one request to the wallet and not for a later one to the same address. Every other outcome keeps the request locked. A deposit that the route or public Zcash data has shown for the address stays known for as long as the page is open: no service that fails later, and no index that has nothing, takes it back (a record of the route that could not be read counts no more once the route can be read and has nothing; a transaction that waits for a block counts for as long as it can be mined, and so does one that the route had only listed, `PENDING_DEPOSIT` or `KNOWN_DEPOSIT_TX`, from the moment it lists none). While one is known, neither a decline nor the payer ends the attempt (5.4), and an attempt that had ended is open again. A decline ends nothing either once a transaction id was named for the attempt, or while Zcash is asked for one that the payer typed: the payer can have sent the payment by hand, and then only the payer ends the attempt. An id that pays somebody else does not count for this. A decline that could not be stored blocks the next payment until it is stored. A transaction id ends nothing: when nobody knows the transaction by the time it can no longer be mined, or it pays somebody else, the outcome is unclear again (5.6). Every id that was named is kept.
- **M3** Only a real quote that was asked for and validated in this page load is paid. A quote is never stored.
- **M4** The amount handed to the wallet is `formatZatoshi(amountInZat)`, never a text of the route. `fundingSource: 'shielded'` is always passed. No memo.
- **M5** A payment never costs more than the payer has seen: without a second question at most `LIMITS.priceMovePercent` of the amount on the screen; with it, at most the amount the payer accepted, so that every rise after a yes is a new question; never more than 110% of the indicative amount (the library refuses it). Both compare the route with itself; M15 does not.
- **M6** Before the wallet is asked, BNB Chain is read again. A request whose amount is already covered (settled plus waiting at the invoice address) is not paid a second time. One node can lag behind or lie, so a node of another operator (`ports.secondNode`) is asked at the same time, with `invoices(id)` and `balanceOf` only (P4): "covered" by either of them stops the press. When the second one alone says it, the notice is `NODES_DIFFER`: the page itself shows the request as not covered. When the second one gives no answer within `LIMITS.sideAnswerMs`, the first one decides alone. An answer that says so counts whenever it comes: also when it belongs to an earlier question, and a later one was answered before it.
- **M7** Before the wallet is asked, the app looks for every earlier deposit address of this request that the payer gave up, at the route and on Zcash (`whereItIs`, 5.5). A deposit seen there becomes the payment. An address about which nothing can be found out stops the press, and so does a route that has no record of the address (404): how long the route keeps its records is not known (SPEC section 10). A request can then not be paid from this browser any more; the payer is told to ask for a new one. The same holds without a press: a transaction id that becomes known after the payer gave up (the wallet names it, or the payer types it and Zcash shows that it pays that earlier address) makes that attempt the payment again, and from that moment no tab of this browser asks the wallet for another one. While another attempt is at the wallet, open or sent, the id is stored with the attempt that was given up, also one that only the route has named, the screen shows it (`earlier`, 5.4), and that attempt becomes the payment as soon as the other one is declined, given up or removed. Until then no text leads to one more payment. An open page keeps what it knows of this request: when the data of the browser is cleared under it, it writes back the attempts that were given up as well as the one on the screen (5.5).
- **M8** Before the wallet is asked, the wallet is asked for its account. Locked, disconnected or another account: nothing is sent.
- **M9** Nothing is sent with less than `LIMITS.minSendMarginMs` before the deadline, or with a clock that is off by more than `LIMITS.clockBlockMs`. Every age has two bounds: something that was asked for in the future (the clock was set back since) counts as too old.
- **M10** One tab at a time is at the wallet for a request (`TabLocks`). Every write of a payment record happens while the lock is held, as read, change, write. The one thing written without it is a transaction id that the wallet names late (section 4): it has a key of its own and overwrites nothing.
- **M11** Stored data that cannot be read means: locked. It is never overwritten. That goes for a late transaction id as well.
- **M12** While the wallet has a payment request, the app sends the wallet no other request. That includes what the wallet adapter asks by itself after an event of the wallet: the wallet port holds it back until the payment request is answered (section 9). The window in which the wallet asks about shielding or about a signature (5.9, 5.10) counts in the same way: while it is open there is no other question, and `pay()` does not reach the wallet. The snapshot says so (`walletBusy`), also when another tab gave the payment up in the meantime: the blocker is then `WALLET_BUSY`. Nothing is asked either before the stored record says whether the payment needs the wallet.
- **M13** The wallet is asked only after a look at the bridge that credits ZEC (5.7), made during this press or at most `LIMITS.bridgeMaxAgeMs` before it. When the last look that had an answer found it standing still, the payer must have accepted this stand-still. A look without an answer stops nothing by itself, and takes nothing back either: with no stand-still known, the screen says that the check could not be made.
- **M14** Only a quote that the route has signed leads to the wallet. `ports.quoteSignature` checks the answer as it came, and every outcome except `valid` ends the press with the notice `QUOTE_SIGNATURE`: nothing was sent, nothing was stored. For the amount on the screen a signature that is wrong is refused, and so is every one in a browser that can check none (no Ed25519): the payer reads that before shielding or pressing anything for a payment that cannot start there. One that is missing or cannot be read stops a payment and not a look. The real ports know the key of the library and no other: the key of the simulated route (`SIMULATED_ROUTE_KEY`), whose secret half is public, counts in the simulation only. The signature shows that nobody has changed the answer on its way. It does not show that the route is honest.
- **M15** The payer is asked once more when the real quote costs more than `MARKET.askPercent` percent of what ZEC costs outside the route. That price is the median of three pools of ZEC and USDT on BNB Chain, each with its average of the last `MARKET.seconds`. An average that no pool can have (a tick beyond 887272) is no answer. Fewer than `MARKET.least` answers within `LIMITS.sideAnswerMs` say nothing and stop nothing. The question is the one of M5 (`ask-price`) with `market` set, and an amount that was accepted there is not asked about again. A higher one is (M5).

Truth:

- **T1** Every value of a remote service in a text goes through `remoteText` or `errorText`. No error escapes an action: it ends as a note.
- **T2** "Delivered" and "settled" rest on BNB Chain, never on the route's word alone. "Could not check" is never shown as "no history". The route is told of a transaction (`submitDeposit`) only once public Zcash data has it in a block: what it says of a deposit is then never an echo of an id that is none, or of a transaction that expired and paid nothing.
- **T3** With `ports.simulated` every snapshot carries `simulated: true`, and storage keys are separate from the real ones.
- **T4** No text uses a forbidden word of SPEC section 2. The privacy sentence of SPEC section 2 is used word for word or not at all.
- **T5** A request made with simulated ports carries the reference prefix `[simulation] ` (constant `SIMULATION_PREFIX`), so it is part of the terms and of the invoice address. Over real ports such a request is refused: by the payer's session as `blocked` with code `SIMULATED_REQUEST` before any service is asked, by `checkDraft` as a problem of the reference (`REFERENCE_SIMULATION`). An empty reference becomes `[simulation]`, because a reference has no space at its end; every check looks for the mark without that space. Reason: a link copied out of a demonstration would otherwise be a real request, payable with real money.

## 3. Sessions in general

`createX(...)` returns an object with `getSnapshot`, `subscribe`, `start`, `stop` and actions. The snapshot object is replaced, never changed, and stays the same object while nothing changed; React's `useSyncExternalStore` takes it as it is. While started, a session looks at the clock at least once a second for limits that pass with time (time left, age, overdue) and notifies only when something visible changed. `stop()` ends timers, listeners and reads: after it no service is asked and nothing is stored. One thing goes on: a wallet request that is open stays open, and its answer is still stored, for which the route may be asked once more (5.4). A session that starts again takes the payment from the store like a new page, because another tab can have removed it meanwhile.

An action never throws. An action that cannot run now does nothing or returns a note.

## 4. What this browser stores

Keys start with `payeeonly.v1.` (real) or `payeeonly.sim.v1.` (simulated).

| Key | Content |
|---|---|
| `terms` | `{ version, at }` of the accepted terms of use |
| `pay.<invoiceId>` | One payment record, below |
| `late.<invoiceId>.<depositAddress>` | An attempt with the transaction id that the wallet named after `LIMITS.walletOverdueMs`. Written at once, without the tab lock, because another tab may hold it and be about to ask the wallet. Every read of the record takes it in, and the next write stores it there and removes the key |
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
  openUntil: number;          // from then on nothing of this payment that nobody has seen can still be mined (5.5)
  ended: null | { at: number; why: 'declined' | 'gave-up' };
  ids: KnownTxid[];           // every transaction id that was named for it, in that order; none is ever dropped
  txid: string | null;        // the one of them that counts: it is taken for the payment (5.6)
}
interface KnownTxid {
  txid: string;
  source: 'wallet' | 'typed' | 'route';
  sentAt: number | null;      // when the wallet named it; null when it came from elsewhere
  zcash: null | 'paid' | 'other';  // what Zcash has shown for good: in a block and it pays the deposit address, or it pays somebody else
}
```

One key, one write: the record is the lock. The one attempt that has not ended decides, wherever it stands in the list (M7 can bring back an earlier one): open (no `ended`, no `txid`) means the wallet was asked and no id counts; `txid` means sent. When all have ended, one with `why: 'gave-up'` that has a `txid` decides: it went out after all. A declined attempt never has a `txid`. Two attempts that have not ended make the record unreadable. A record is read strictly (types, forms, the pay link decodes with the pinned deployment and gives this invoice id, `factory` is the pinned one); anything else is unreadable (M11). Every write is read back.

## 5. The payer: `createPaySession({ link, deployment, ports })`

### 5.1 Start

1. Decode the pay link with the pinned deployment. Refused: `link.at = 'refused'` with the library's code, and nothing else happens.
2. Read the record. Sent: go to `sent` and follow (5.6). Open attempt: `other-tab` when the tab lock is held, else `unclear` (5.5). Unreadable: `storage` is set. In all of these the wallet is not needed, and it is not asked before this step is done (M12).
3. In parallel, without waiting for each other: BNB Chain (chain id 56; code at the factory; sanctions oracle for the payee; state of the invoice), the route's token list, the wallet (`detect`, its version, then `account()`, which opens no window).

`retry()` repeats step 3.

A browser without tab locks (`tabs.available` is false: an old browser, or a page that was not opened over https) can keep no two tabs apart (M10): `storage` is `TABS_OFF` from the start, and nothing is quoted or paid.

BNB Chain ends in `ok`, `unread` (any read failed, or gave an answer of another shape: neither "the contract is there" nor "the payee is not on the list" is concluded from it) or `blocked`: `NO_FACTORY`, `PAYEE_FLAGGED`, `ALREADY_PAID` (covered), `ABOVE_LIMIT` (amount above `LIMITS.maxRequest`), `SIMULATED_REQUEST` (T5).

Token list: `answers` when both assets are listed, `pair-missing` when one is not, `silent` when it cannot be read. The estimate is the amount times the listed USDT price divided by the listed ZEC price, rounded up to a zatoshi; null when a price is not a positive finite number.

### 5.2 Wallet, refund address, history

- `connect()` opens the wallet's window. A decline or an error goes back to `found` with a notice. `mainnetAccount` decides between `connected` and `wrong-network`.
- After a change event, and when the page becomes visible, the session asks `account()` again. Noir Wallet 2.3.0 tells the page neither that it was locked nor that it was unlocked. Null: `found`. Another transparent address: the wallet's refund address changes with it, `accepted` and the quote are dropped.
- `ownWindowOnly`: the installed wallet is Noir Wallet 2.3.0, which cannot confirm a payment in its side panel ([its source](https://github.com/NoirWallet/noir-wallet/blob/v2.3.0/packages/extension/src/background/index.ts)). Its side panel is on by default, so many payers would meet a Retry button that never ends. The screen says `OWN_WINDOW.before` next to the Pay button and `OWN_WINDOW.stuck` while the wallet has the payment. It stops nothing. For every other version the flag is false. The source of 2.3.1 was read on 2026-12-25: its side panel accepts the question for the fee (not observed). It keeps the longer wait of 5.5, because its WASM module was replaced. Whoever reads a later version decides both `paysInOwnWindowOnly` and `canBeMinedFor`.
- `wallet.enough` compares the balance answer with the amount on the screen (`readBalance`) each time one of them is new. It never blocks.
- The refund address is the wallet's own transparent address, or another one the payer types and calls their own (`useRefundAddress(address, own)`). A typed address that is no mainnet `t1`/`t3` address sets `problem` and is not used. An address the payer has not called their own goes to no service.
- When the terms are accepted and a refund address is in use, its public history is looked up. The snapshot holds of every answer only the source, the outcome and the number of transactions: the words of a source can hold a balance (P1). `HAS_HISTORY` and `COULD_NOT_CHECK` need `acceptHistory(true)`; `NO_HISTORY_SEEN` needs nothing. How long an answer counts: P6.
- An index of Zcash cannot see everything: the route writes the refund address of every payment to a public chain, and two payments with the same one can be linked. So the words for `NO_HISTORY_SEEN` say where nothing was seen (`LINKED.noHistory`), and `LINKED.sameAddress` stands beside the refund address whatever the outcome is.

### 5.3 Indicative quote

Asked for by itself when the link, BNB Chain and the time allow a payment, the terms are accepted and a refund address is in use (`dry: true`, built and validated by the library). Renewed at `LIMITS.quoteRefreshMs` while the page is visible, nothing is under way and the payer did something within `LIMITS.quoteIdleMs`; also when the page becomes visible with an older one. A renewal that fails keeps the shown amount until it is three times that age, then shows the refusal.

Refusals, from the error of the library:

| Kind | When |
|---|---|
| `paused` | HTTP 400 and the text starts with `Quoting for this pair is not available`; or HTTP 500 to 599 |
| `too-small` | HTTP 400 and the text starts with `Amount is too low for bridge`. The number after `try at least` is read as USDT base units into `smallest` (rounded up to 2 decimals), when it is a plain integer of at most 30 digits |
| `busy` | HTTP 429 |
| `unreachable` | `NETWORK` |
| `unsafe` | `QuoteValidationError`; the text names the problem codes. Or a signature that does not fit the answer, or that this browser cannot check (M14). A deposit address sent in answer to a dry request is never shown |
| `other` | everything else, with the error text |

`usd` comes from `quote.amountInUsd` and `quote.amountOutUsd` when both are plain decimals; it is shown, never stored and never decides anything.

### 5.4 `pay()`

One press. A second call while one is running does nothing (taken synchronously, before any `await`).

`blockers`, in this order, each with a code: `STORAGE`, `LINK`, `CHAIN_CHECKING`, `CHAIN_UNREAD`, the blocked codes of 5.1, `EXPIRED`, `TIME_SHORT`, `TERMS`, `WALLET_LOOKING`, `WALLET_ABSENT`, `WALLET_CONNECT`, `WALLET_NETWORK`, `REFUND_OWN` (typed address not called own), `HISTORY_ASKING`, `HISTORY_ACCEPT`, `QUOTE_ASKING`, `QUOTE_REFUSED`, `QUOTE_NONE`, `CLOCK`, `BRIDGE_STILL` (5.7), `OTHER_TAB`, `NOT_NOW` (unclear or sent; after an end without a delivery it says how to pay again), `WALLET_BUSY` (M12). `OTHER_TAB` and `NOT_NOW` have other words while `earlier` is set: they do not lead to one more payment then. For `SIMULATED_REQUEST` it is the only one. In `other-tab`, `unclear` and `sent` there are only `STORAGE` and the one of the view: what the wallet or the quote would still need is no question then. With a blocker `pay()` changes nothing except the notice.

A stand-still found longer than `LIMITS.bridgeMaxAgeMs` ago refuses no press by itself: the press looks again.

1. `preparing: quote`. When the last answer about the bridge is older than `LIMITS.bridgeMaxAgeMs`, or there is none, a new look starts now, next to the rest (M13). So do the question to the pools (M15) and, when it is due, the one about the refund address (P6). Take the real quote of this page load again when it exists, no attempt used its deposit address except one that was declined, it names the refund address in use, it is not older than `LIMITS.realQuoteMaxAgeMs` nor from the future (M9) and enough time is left. Otherwise ask for one (`dry: false`), validated against the amount on the screen, and check its signature (M14; not signed: notice `QUOTE_SIGNATURE`, which has other words for a browser without Ed25519). Refused: back to `idle` with the refusal as notice. When the only problem is `AMOUNT_IN_TOO_HIGH`: renew the indicative quote and say that the price moved. Clock off by more than `LIMITS.clockBlockMs`: notice `CLOCK`.
2. Above an accepted `acceptZat`: `ask-price` again, with that amount as `shownZec`. Nothing accepted yet, and either above `LIMITS.priceMovePercent` of the amount on the screen or above `MARKET.askPercent` percent of the market (M15): `ask-price`. In the second case `market` holds what the amount costs there, by how many percent the quote is above it, and both in words; `nowZec` need not be more than `shownZec` then. The quote is kept; `pay({ acceptZat: nowZat })` goes on with it. `refreshQuote()` leaves this question, and the one of step 3, without paying.
3. `preparing: maximum`. `readMaximum(await wallet.maximum(depositAddress), zat)`. Too little: notice `NOT_ENOUGH`. Unread or an error: `ask-maximum` unless `acceptUnreadMaximum`. Then wait for the look at the bridge and for the one of P6, if they are under way. Standing still and not accepted: notice `BRIDGE_STILL`, nothing was sent. This notice goes when the bridge moves or the payer accepts.
4. `preparing: last-check`, holding the tab lock (not held: `other-tab`):
   a. read the record again; anything but "no record", "declined" or "gave up" ends the press in the state it describes;
   b. M7 for every attempt with `why: 'gave-up'`: `whereItIs` (5.5), asked now. Something seen: that attempt becomes the payment. Nothing can be found out: notice `ROUTE_UNREAD`;
   c. M6, at both nodes. The first one not readable: notice `CHAIN_UNREAD`. Covered there: `ALREADY_PAID`. Covered at the second one only: `NODES_DIFFER`;
   d. M8: `account()`. Null or an error: `wallet` goes to `found`, notice `WALLET_LOCKED`. Another transparent address than the connected one: notice `ACCOUNT_CHANGED`;
   e. the blockers and `realQuoteProblem` once more, with the time of now. Here, and where the attempt is written, a late transaction id of any tab, or a deposit that a lookup has found meanwhile for an attempt that ended, ends the press, and that attempt is the payment;
   f. M1: look for the deposit address in the records of the other requests once more, write the attempt and read it back.
5. `wallet`. `wallet.send({ to, amount })`. The screen shows both values. `overdue` after `LIMITS.walletWindowMs`: the approval window should have closed by itself. With `ownWindowOnly` the screen also says what to do when the wallet offers only Retry (5.2).
   - A transaction id (`txidFrom`): store it with `source: 'wallet'` and `sentAt`, go to `sent`. Once a Zcash source has the transaction in a block and while the route has seen nothing, `submitDeposit` tells the route, once in a page load (T2; its failure is no failure of the payment).
   - `releasesSendLock`: store `ended: declined`, back to `idle` with notice `DECLINED`. If it cannot be stored, the view is the same, `storage` is set and blocks the next payment, and the session stores it as soon as it can. The shorter wait after `saysNotSent` is stored later in the same way.
   - `releasesSendLock` while a deposit is known for this address, a transaction id was named for it, or Zcash is asked for one (M2; possible only after `walletOverdueMs`): the attempt stays open and the view `unclear`. The text names the wallet, and who has seen the deposit; when nothing was seen it says that the payer, who knows whether they declined it, can give the payment up. The same when the deposit is found after the decline.
   - `saysNotSent`: one of three texts with which Noir Wallet 2.3.0 ends a payment that did not go through (it has not finished syncing, the network fee changed, the transaction expired). `unclear` all the same: after a crash the wallet hands a payment to the network a second time by itself, and these words can be about that second time only. The payer may give it up after `LIMITS.notSentWaitMs` (5.5).
   - Anything else, an answer that is no transaction id included: `unclear`.
   - No answer after `LIMITS.walletOverdueMs`: `unclear`, and the tab lock is released. The answer is still awaited: when it comes it is handled as above, under the lock. A transaction id is stored under its own key before that (section 4), so that it is not lost when the page is closed while another tab has the lock. A decline and an error change an attempt only while it is open. A transaction id counts also for an attempt that was given up (M7). Which one counts when several were named: 5.6. An answer about a payment that was removed after its end (`forget()`, in this tab or another) changes nothing. When the record does not have the payment and this page has not heard why, the route is asked before the answer is taken: a payment that it calls over was removed, any other one was lost with the data of the browser and is written again.

An id that cannot be stored after the wallet has sent stays on the screen: `sent` with the receipt link, and `storage` says to copy it. The session tries again every `LIMITS.otherTabMs` until it is stored; only then the note goes away. When another payment of the request is on the screen, that one stays there and the id stands in `earlier`.

`earlier` in the snapshot: payments of this request that were given up and for which a transaction id is known since, each with that id, its amount and its receipt link, while another attempt is at the wallet, unclear or sent, in this tab or in another one. The text says that the payee may be paid twice. Null otherwise. A screen shows it next to every view.

### 5.5 `unclear`

The wallet was asked and nobody knows more. The app never asks again for this deposit address.

- **`whereItIs(depositAddress)`** says what public data knows about a payment to this address. One function, used here, for giving up and for M7. It asks the route first. A record that is about another payment (another deposit address, recipient or amount: `compareRouteRecord` of the library) counts as one that cannot be read, here and in 5.6: it shows no end, no id and no refund address.
  - an origin list with a readable hash and nothing unreadable: the first hash (lowercase, without `0x`) becomes the transaction id with `source: 'route'`; go to `sent`;
  - a deposit that is known already (M2) stays the answer, unless the new one says more;
  - a state other than `PENDING_DEPOSIT`, or anything unreadable: `something`, with `readable: false` when the record could not be read; its text then says that, and not that the route has seen a deposit;
  - no answer: `unread`;
  - else the route has seen nothing. It learns of a deposit from the bridge, so while the bridge stands still this says nothing. So the public history of the deposit address is looked up on Zcash as well (`ports.history(address, now)`). `HAS_HISTORY`: `something`. `NO_HISTORY_SEEN`: `nothing-yet`. Could not check: the bridge decides, by a look that is made now or is under way; it moves: `nothing-yet`; it stands still, or gives no answer: `unread`. A later look takes the place of this word of the bridge, so that one screen does not say both.
- Next to the history of the address, every id that was named for it is asked for, at every Zcash source, except one that pays somebody else. A source that knows the transaction and shows that it pays this address makes it the payment. Each of these answers counts as soon as it is there: a question that takes long holds back none of them.
- One limit: an index can count a transaction that only waits for a block (Blockchair does). Such a history counts for as long as the page is open, also when no block takes the transaction. A page load asks anew.
- An index that ends before the payment cannot know of it. "No history" about a deposit address therefore counts only from an index that has come as far as the chain must be by the clock (`zcashHeightAt`, `ZCASH_CHAIN`: a known block, one block every 25 seconds, less 1 percent and 100 blocks); a shorter one could not check. The bound gets looser by about a quarter of an hour a day, so a release sets the known block anew.
- The snapshot shows the outcome as `seen`, with a text that names who said it. The text of `nothing-yet` says that this does not show that nothing was sent. No word of a source reaches the snapshot (P1).
- The regular reading asks the route every `LIMITS.pollMs`, for `LIMITS.trackLimitMs`, then on `checkNow()`. It looks the address up on Zcash in the first round and in every fourth one after that; in between the last outcome of that lookup counts. While something can still be mined (`openUntil`) the reading goes on beyond the limit, and ends three rounds after that time. The limit counts the waits between the rounds and not the clock: while a computer sleeps nothing is followed. After `stop()`, or when the payment is no longer the one on the screen, no further source is asked. Without one, `seen` says what the route says, and giving up is decided by a fresh `whereItIs` in any case.
- `useTxid(text)`: 64 hexadecimal digits. Every Zcash source is asked. A transaction that a source shows belongs to the payment of this request whose deposit address it pays, whatever is on the screen: for one that was given up before, the id is stored there, `earlier` shows it, and the answer is `TXID_EARLIER`. One that pays none of them is refused (`TXID_OTHER`). An id that was named before, for this payment or an earlier one, and does not count is refused (`TXID_UNSEEN`; `TXID_UNREAD` when no source could be read), unless a source knows the transaction by now. One that no source knows yet is taken for the payment on the screen, `source: 'typed'`, and gets the whole time in which it can be mined. The route is told about it like about an id of the wallet (5.4). It stays open to correction (5.6). When the payment on the screen came to its end and was removed while Zcash was asked, nothing is taken for it (`TXID_NOT_NOW`).
- `giveUp(answers)`: all of `walletSynced`, `noActivity`, `balanceUnchanged`; not before `openUntil`, or `declinedMyself`; and a `whereItIs` made now that says `nothing-yet`. The label of `noActivity` says: no entry for this payment, or one that says Cancelled or Failed. Under the lock it is checked again that no deposit is known and that the attempt is still the one the answers were about (`askedAt`). While the terms are not accepted the bridge is not asked (P2), so an unclear payment can then not be given up when Zcash cannot be checked. Then `ended: gave-up`, back to `idle`, with a notice that says: a new quote gets a new deposit address, and if the first payment still goes out, the payee is paid twice.
- **`openUntil`**: a transaction that nobody has seen by then cannot be mined any more. It is written with the attempt, and moves on when an id is named for the attempt and when a source shows its transaction waiting for a block, because the wallet may have built that one just now. From each of these moments it is `LIMITS.unclearWaitMs` for Noir Wallet 2.3.0, whose transactions expire at most 40 blocks after they were built (5, and up to 35 by which the wallet lags), and `LIMITS.unclearWaitOtherMs` for any other version, because the makers of the wallet prepare 120 blocks (`canBeMinedFor`). `saysNotSent` (5.4) sets it to `LIMITS.notSentWaitMs` from that answer, while no id counts. The snapshot shows it as `giveUp.notBefore`. The time runs by the clock of this computer: a clock that is set forward during the wait makes it shorter, and the three confirmations are then all that is left.
- The record is read again on every storage event, when the page becomes visible (a page that the browser had put to sleep hears of no change), and every `LIMITS.otherTabMs` while `other-tab` or while it could not be read.
- When the browser's data is cleared while a payment is `unclear`, or `sent` and not over, the view stays, nothing can be paid, and the session writes the record back under the tab lock. What was given up is written back too, whatever is on the screen (M7). For `sent` the route is asked first, however long that takes: another tab may have removed the payment after an end that this page has not heard of, and nothing is written while the route says `SUCCESS`, `REFUNDED` or `FAILED`. It is asked anew each time the data is lost. What is written back is the record as this page last saw it, so it is read again on every change during a press too: that can take minutes, and another tab can finish a payment and remove it meanwhile. The view goes back to `idle` only when the payment is over, or when a record exists that no longer has it. The same holds for a page that could not store an id of the payment on its screen: when the payment is gone from the record meanwhile, that id is no reason to write it again.

### 5.6 `sent`

`receiptLink` exists from the first moment. Every `LIMITS.pollMs` for `LIMITS.trackLimitMs`, or until three rounds after `openUntil` while the stage is `sent` (then `stopped`, and `checkNow()` starts it again): the route's status, the invoice on BNB Chain, and every second round the first Zcash source that answers, until one reports a height. A source that has shown the transaction and then does not know it changes nothing on the screen for `LIMITS.zcashMissMs`: the servers behind one address do not all know the same.

| Stage | Rule, first match wins |
|---|---|
| `refunded`, `failed`, `short` | Route state `REFUNDED`, `FAILED`, `INCOMPLETE_DEPOSIT` |
| `settled` | Route `SUCCESS`, `totalPaid >= amount`, nothing waits |
| `delivered` | Route `SUCCESS` and the invoice is covered |
| `converting` | Route `PROCESSING`, or `SUCCESS` while BNB Chain does not show the amount yet |
| `seen` | Route `KNOWN_DEPOSIT_TX`, or an origin list with a readable hash, or a Zcash source has the transaction |
| `sent` | otherwise |

`track.since` holds when this page saw a stage begin. A stage gets a time only when the round before had ended at most five `LIMITS.pollMs` earlier: after a page load, or when nobody looked for a while, nobody knows when it began, and a screen shows none. `track.notes` holds what the payer should know about the amounts, next to any stage: `PAID_LESS` when Zcash shows that the transaction pays less than the route asked for (until the route says what became of it, and not when it lists several), and `PAID_MORE` when at least `LIMITS.differenceShown` more has arrived for the request than it asked for (less is dust that anybody can send): two browsers, or two people, can pay the same one.

`track.zcash` carries what the transaction pays to the deposit address (`zat`) and the time of its block, `track.route.refundTo` the refund address as the public record of the route names it.

`settled`, `refunded` and `failed` are stored as `final` and end the reading. An end that could not be stored, because another tab has the lock or the store fails, is stored by a later round. `delivered` goes on at a quarter of the pace. `otherDeposits` is the number of readable origin hashes minus one.

**Which id counts.** The wallet can name an id, the payer can type one, the route can list one, and Noir Wallet can send a payment that expired once more: its Speed Up makes another transaction, of which it tells the page nothing. All of them stay in the record (`ids`), with what Zcash has shown of each, and each is asked for with the address; while one is on the screen that the route does not list and that is in no block, the others are asked for in every fourth round. One counts: it is on the screen and in the receipt link. The first one that is named does. Another one takes its place

- when Zcash has it in a block and it pays the deposit address, while the one that counts was not shown in a block and did not come from the route;
- when the wallet names it, and the payer typed the one that counts;
- when the route lists it and does not list the one on the screen: at once when the payer typed that one and the whole list can be read, else only when a source shows the listed one in a block and paying the deposit address, or waiting for one while nobody who answers knows the other. Until this is decided `route.problem` says that the route lists another one, or that its record has a part that cannot be read.

No end is stored as long as the id on the screen is neither listed by the route nor shown by Zcash in a block, whatever else the list holds, and also when it holds nothing, which can be so for good under `SUCCESS`: the receipt would name for good a transaction that may never have been. Once it is stored no other id takes the place of the one that counts: one that the wallet names after that is kept, and the receipt stays as it was.

What a source shows is stored, with the payment whose address the transaction pays, because its next answer may not know it: `zcash: 'paid'` for a transaction in a block that pays the address (such an id counts for good), a later `openUntil` for one that waits for a block. What is written has a minute on top, so that a source which shows it in every round does not make every round a write. The time counts from the moment at which a source last showed it, also when that could not be stored then. An id that the record has stopped counting is not brought back by a list that the route has withdrawn since: two tabs of which only one had read that list would else answer each other. One limit: when the route had begun to work with a deposit and later has no record of it at all, and Zcash never had the transaction, the tab that read this brings the id back each time. No route has been seen to do that.

**When it stops counting.** The attempt is then open again, as if no id had been named (`txid: null`), the view is `unclear`, its text names the id and says what to look for, and the payer can give the payment up (5.5).

- Never mined: `openUntil` is over, the stage is `sent`, the route could be read and has nothing, and every Zcash source that answers (at least one) does not know the transaction. Not for an id that came from the route, and not once a deposit was seen for the address (M2), unless it is another transaction than this one. The id is still asked for with the address, and counts again when a source shows it.
- Another payee: a Zcash source shows the transaction, no source shows that it pays the deposit address, and the route does not list it. It is kept as `zcash: 'other'` and never asked for again.

The id on the screen, its source and the receipt link can therefore change, and `sent` can go back to `unclear`. A store can keep a change without being able to confirm it: when the record turns out to say something else than the screen, the screen follows the record.

`forget()` works for a record with `final`, or one that is `delivered`; nothing else. After `refunded` and `failed` nothing is read any more, so the route is asked once more before such a payment is removed. When it says something else by now, the stored end is taken back, in every tab, and the payment is followed again; when it does not answer, or with something that cannot be read, the payment stays and `track.route` says why. An answer that there is no such record (HTTP 404) is another matter: nobody knows how long the route keeps its records, and it says nothing against the end that this browser has read and stored, so the payment is removed. It resolves to false when the payment is not finished or could not be removed now, and the payment then stays on the screen. It removes the finished attempt and the declined ones; attempts with `why: 'gave-up'` stay (M7), and with none of them the key is removed. After it the session is `idle` again, or shows a payment that was given up and went out after all; the wallet is asked for its account again, and BNB Chain is read before anything can be paid. It counts as an act of the payer for `LIMITS.quoteIdleMs`.

### 5.7 The bridge

The route credits a payment only after a bridge on NEAR has recorded the deposit. That bridge stood still twice in 26 hours of public data, and no deposit was seen that it recorded late (`spikes/08-bridge-pulse`, SPEC section 10). The app looks whether it moves, before the payer sends anything.

- `ports.bridge()` reads the supply of `zec.omft.near` at the newest final block and `LIMITS.bridgeQuietMs` earlier. Every deposit and every withdrawal of ZEC changes it. Different: `moving`. The same: `still`, with the time for which nothing was recorded, at least: a few earlier moments are read once more, up to several hours back. NEAR makes its blocks at no fixed pace, so lengths of time come from the block headers only: when the first span turns out shorter or longer than `LIMITS.bridgeQuietMs`, up to four more moments are read until one of the two answers is certain. The length holds for the newest block that was read, which is at most `LIMITS.clockWarnMs` old. The port throws, and the look has no answer, when there is none within `LIMITS.bridgeAnswerMs`, when an answer has another shape or belongs to another block than the one asked for, when the times of the blocks make no sense, or when the final block is further than `LIMITS.clockWarnMs` from the time of this computer. A length below `LIMITS.bridgeQuietMs` is no answer either.
- The question holds nothing about the payer or the payment. It is asked all the same only after the terms are accepted, so that this service does not hear from a visitor who has not accepted them.
- When: with the first indicative quote; then again when the last look is older than `LIMITS.bridgeMaxAgeMs`, or `LIMITS.bridgeAgainMs` when it was `still` or `unread`, under the conditions of 5.3 for renewing a quote; at a press (5.4). A payer who waits for a bridge that stands still does what the text says: after `LIMITS.quoteIdleMs` the looks go on every `LIMITS.bridgeWaitMs` while the page is visible. A look never starts while another one is under way; whoever needs one waits for that. A renewal shows nothing until it has its answer.
- `still` blocks with `BRIDGE_STILL`, the last of the blockers that lie before a press, until the payer says `acceptStill(true)`, which counts only while the stand-still is on the screen. `acceptStill(false)` counts always. A stand-still that was found ends when a look finds the bridge moving: a look without an answer changes neither it nor its acceptance. The acceptance is for one stand-still and one payment. It ends when a new look finds a stand-still that does not reach back to the last look that found it, because the bridge may have moved in between, and when the payment ends. `unread` is the view when no stand-still is known and the last look had no answer; it blocks nothing.
- After the wallet was asked, while the payment is `unclear`, or `sent` and not further than `seen`: from `LIMITS.bridgeTrackAfterMs` after the wallet was asked, and at once while a stand-still is known, a look every `LIMITS.bridgeAgainMs`. The looks end with the regular reading (`LIMITS.trackLimitMs`) and go on after `checkNow()`. When it stands still, the text of the view says that a payment which the bridge has not recorded yet waits until it moves again: whether it has, is not known here. The app never says that a payment is lost, nor that it is safe, while this is not known.
- The view is `none` when the bridge says nothing about what is on the screen: while the wallet or another tab has the payment, once the route works on it or BNB Chain shows its amount, and when nobody looks any more.

### 5.8 What everyone can see: `publicFactsOf(snapshot)`

A pure function of a snapshot; null when the link was refused. Four facts, in the order in which they become public. Which of them are public follows from what happened, and not from what this page has read: `no` (not yet), `maybe` (it may be public already, and nobody who could say so has shown it), `yes`. A value of null inside `yes` was not read on this page; the fact is public all the same, and a screen says both.

| Fact | Public from | `maybe` |
|---|---|---|
| `sent`: the ZEC that went to the deposit address, and the time of its block | The moment the payment is seen: on Zcash, or by the route | The wallet was asked and nobody knows the outcome, or it named an id that nobody shows yet |
| `refund`: the refund address | The same moment. Whoever knows the deposit address, and it stands on the Zcash chain, gets the recipient, the amount and the refund address from the route's record without a key (SPEC section 2) | As `sent` |
| `arrived`: USDT at the address of the request, waiting or settled | The transfer on BNB Chain | The route converts, and BNB Chain could not be read |
| `settled`: the payee | The first settle: the contract names the payee | As `arrived` |

After the end of a payment nothing more is read (5.6). A payment that was over before the page was opened therefore shows the amounts of the record and of the terms, and no refund address. A receipt has the same four facts in `check.publicFacts` (section 8).

### 5.9 ZEC that is not shielded yet: `shield()`

ZEC that comes from an exchange usually lies at the transparent address. When the shielded funds cannot pay the amount on the screen, the transparent part is at least what the wallet moves (0.001 ZEC), and both together are enough with the fees and what the wallet keeps back, `wallet.enough` is `after-shielding`. When only what the wallet keeps back is missing, or when shielded funds that would do still wait for their confirmations, its maximum decides at the press: `unknown`.

- `shield()` asks the wallet through `shieldFunds` of the adapter. The wallet moves all transparent funds of the account into its own shielded funds. Everyone can see that this address did so, and how much it was; the screen says that before the press. It also says what shielding does not do (`LINKED.shielding`): who pays with the same address as refund address has linked the two anyway, and with another one the amount and the time can. No money leaves the wallet, so no record is written and no lock is taken.
- `shield: wallet` while it asks; then `moving` with the transaction id, or `idle` with a notice: declined, failed with the wallet's words, or not known.
- While it is `moving` the session asks for the balance again every `LIMITS.shieldAgainMs`, when the page can be seen and no window of the wallet is open. It ends when the shielded funds are enough, when another account is in use, or after `LIMITS.shieldWaitMs`: a transaction that got into no block leaves the funds transparent, and then a notice says so and shielding is offered again. Otherwise the payer presses Pay as always.

### 5.10 The payer signs the receipt: `signReceipt(note)`

SPEC section 7.1. Offered (`proof: ready`) once the payment is `delivered` or `settled` and its transaction is `certain`: the route lists it, or Zcash has it in a block, paying the deposit address. Before that another transaction can take its place.

1. The refund address comes from the record of the route; when this page has not read it, it reads it now.
2. The account of the wallet has to be the one with this address. A locked wallet is asked to connect. Another account ends with a notice that names the address that can sign. A refund address that starts with t3 cannot sign, and the notice says that instead.
3. The wallet signs. The answer is checked here in the way in which any reader will check it; a signature that does not fit is not shown, and one that could not be checked here is not either: each has its own notice.
4. `proof: signed` holds the address, the note and the link. It lives in this page only and is written nowhere: whether anybody learns who paid is decided by the payer, each time.

## 6. The payee: `checkDraft`, `createRequest`, `createBook`

`checkDraft(draft, { now, deployment, simulated })` is pure and returns every problem with its field. Spaces at both ends of the payee and of the amount are cut first: a person cannot see them.

- Payee: `0x` and 40 hexadecimal digits; all lower case or all upper case is taken and gets its checksum; mixed case with a wrong checksum is refused ("one character may be wrong"); the zero address, the token, the factory and the vault implementation are refused.
- Amount: `^\d{1,7}(\.\d{1,6})?$`; a comma is refused with the hint to use a point; `LIMITS.minRequest` to `LIMITS.maxRequest`.
- Expiry: `LIMITS.minExpirySeconds` to `LIMITS.maxExpirySeconds` from now.
- Reference: every space character (Zs) becomes U+0020, runs are joined, both ends are cut (SPEC section 10). Then the library's rule: a hidden character is named by its code point, more than 140 bytes by the count. An empty reference is allowed.

`createRequest(draft, { deployment, ports, book })` returns `CreateRequestResult`. With `simulated`, `checkDraft` puts `SIMULATION_PREFIX` in front of the reference (T5), once; the prefix counts towards the 140 bytes. It checks the draft again, then BNB Chain: chain id 56, code at the factory (`NO_FACTORY`), the oracle (`PAYEE_FLAGGED`), any failed read (`CHAIN_UNREAD`). The salt comes from `ports.salt()`. The link is encoded with `ports.page.origin`, decoded again and compared. `kept: false` when the book could not store it: the request is valid all the same and the screen says to save the link.

`createBook({ deployment, ports })` is a session over the stored list: `add(facts)`, `addLink(text)`, `remove(invoiceId)`, `refresh()`, `csv()`. `addLink` takes in a request from its pay link: a payee needs the terms in the browser that has the wallet, and after the data of this one was cleared. It refuses what `readPayLink` refuses, and on real ports a request with the mark of a simulation (T5). `createdAt` is the time at which a request came into this list. The snapshot carries `simulated` like every other (T3). `refresh()` during a read starts another one after it, so that it never ends with a state from before the call. While visible it refreshes every `LIMITS.bookRefreshMs` as long as an entry is neither settled nor expired for longer than `LIMITS.bookAfterExpiryMs`. An entry whose factory is not the pinned one, or whose link does not decode with the pinned deployment, is kept in storage and left out of the list, and `error` says how many. CSV: header row, one row per entry (in this list since, reference, amount, token, payee, expires, state, settled amount, waiting amount, read at, read problem, request id, request address, pay link), times in UTC, RFC 4180 quoting; `read at` is when the state was read, `read problem` is there when a later read failed, so that an old state is not taken for the state of now; a field that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading apostrophe. The text has no byte order mark: the screen that makes a file of it puts U+FEFF in front, because some spreadsheet programs misread UTF-8 without it.

`readInvoices(ports, deployment, terms[])` (`src/invoices.ts`) reads `statusOf` for all of them through Multicall3 `aggregate3` with `allowFailure`, 100 per call, after checking the chain id. One result per input: a state or an error text.

## 7. Settle: `createSettleSession({ deployment, ports })`

`pick(walletId)`, `settle(facts[])` (1 to `LIMITS.settleBatchMax` invoices), `reset()`. The screen needs no preview step: the only possible destination is the payee of the terms, and the wallet shows the call.

1. Read the invoices; keep those with something waiting; none: notice `NOTHING_WAITING`.
2. One: `factory.settle(terms)`. Several: Multicall3 `aggregate3` with `allowFailure: true`.
3. `prepare`, then `send`. A failure before `asked`: `idle` with a notice, nothing was sent. Provider code 4001: notice `DECLINED`. Any other failure after `asked`: `unclear` with `hash: null`; settling again does no harm. No answer `LIMITS.walletOverdueMs` after `asked`: `unclear` with `hash: null` too, and a hash that comes later is still followed (step 4). The words of an EVM wallet are cut down like those of the Zcash wallet, because they can hold a balance or an address (P1).
4. `confirmTx`; read the `InvoiceSettled` events of the pinned factory for the ids asked for; one result per invoice asked for; `swept` is null for one that this transaction did not move, and its total is read again. A transaction that was sent and could not be confirmed is `unclear` with its `hash`. A reverted single settle means that someone else settled it first or that the balance changed: read the state again and say what it is.

`settling` holds the ids of the requests that the view is about: every one that was asked for while `preparing`, from the wallet on those for which money waited, none in `idle`. A screen with several requests knows by it which of its rows it speaks of.

`reset()` leaves a finished or unclear settle, and also one that is still `preparing`: a wallet may never answer the question for its account. Nothing is asked of the wallet after that, and a late answer changes nothing. While the wallet has the transaction and while it is confirmed, `reset()` does nothing.

## 8. The receipt: `createReceiptSession({ link, deployment, ports })`

Decodes the receipt link and runs the library's `verifyReceipt` with the ports. The six checks and the verdict are the library's, and nothing is added to a verdict. Each outside service is wrapped so that `asked` shows the real order and duration of the questions: one row per service, `ms` is the time with at least one question open, `checks` names the checks that need its answers, and the row is `failed` when a question had no answer. Every node of BNB Chain has a row with its operator: the library compares two of them (SPEC section 7). "No such record" (a 404 of the route, an unknown transaction) is an answer, and so is a refused `eth_getBlockReceipts`, because the library asks `eth_getLogs` next. The invoice state read next to the check is not listed. `check()` runs it again; a check that waits only for a block to become final (`notFinal`) repeats after `LIMITS.receiptRepeatFinalMs`, three times, then after `LIMITS.receiptRepeatFinalLaterMs` and then after `LIMITS.receiptRepeatMs`, `IN_PROGRESS` and `AWAITING_SETTLEMENT` after `LIMITS.receiptRepeatMs`, `NOT_VERIFIABLE` after `LIMITS.receiptRepeatUnavailableMs` when a check is unavailable, or when a Zcash source does not know the transaction yet and the record of the route does fit, while visible and for at most `LIMITS.trackLimitMs`. A repeat that nobody pressed keeps the last result on the screen until it has its own, and `nextCheckAt` the time at which it was due: without that time nothing more is looked for unless somebody asks. The invoice state is read next to it.

**Words.** The library writes for whoever verifies it: base units, unix seconds, whole ids, the names of contract calls. `check.words` says the same for a person, from the answers the check itself was given:

- `headline`: the verdict. `why`: the check that it rests on and what that check found; null when all six passed. `also`: the flags that the headline has not said.
- `checks`: for each of the six its title (`CHECK_TITLES`, also for a check that still runs), what is expected, what was found, who said it, and how long the answer took. A check that passed has a phrase, any other one or two sentences.
- `exact`: the library's own two texts. A screen offers them folded, as "The exact words of the check"; it never shows them in place of the others.

Two forms of a finished record have words of their own (SPEC section 7). When the route lists no Zcash transaction, or several, the words of the route check say so, and by what the payment was tied to the record, or why it could not be. The Zcash sources that say that the payments to the deposit address reached the amount with this transaction stand in that sentence and beside the route as sources, with their time and without a link. When one alone named it, `zcash-b` is `unavailable` and its words say who; the flag `SINGLE_ZCASH_SOURCE` then speaks of this point only. The refund of a surplus among the destination hashes is named in `exact` only: the sentence about the USDT is the same with it. While such an entry is not accounted for, that sentence gives the USDT that came, with its time, and says that the route lists one more transaction of which it is not known yet what it did; `publicFacts.arrived` is `yes`. The library asks the Zcash sources for that refund by its id, and those that can say it for the payments to the deposit address; the answers about the refund are never taken for answers about the payment.

A sentence never says more than its check. An amount, a time or an address stands in it only when a source named it; where one cannot be read, the sentence goes without it. `test/receipt/words.test.ts` plays every state of the route against every pair of answers of two Zcash sources, and every state of BNB Chain and of the contract, and holds each sentence against the truth of the scene. `check.publicFacts` are the facts of 5.8.

With `simulated: true` the session takes the links out of the checks and puts "(simulated)" behind the names of their sources: the library does not know that nothing real is behind its ports, and its links would lead to real services. For the same reason it replaces two texts of the library: the sentence about whom the reader trusts names the simulated sources and says that no real service was asked, and the note says that the transaction ids are made up. A screen makes no link of a hash there either.

**The payer's signature.** A link can carry one (SPEC section 7.1). `payer` then says `signed`, `other` or `unknown`, with the note; it is null for a plain link, and while a check that somebody asked for runs. It uses the record that the check itself has read, and only when the route check passed. The verdict does not change with it. `link.receiptLink` is always the plain link and `link.proofLink` the signed one.

`whatIf(receipt, change, { deployment, origin })` takes the decoded receipt and changed terms and returns `{ invoiceId, invoiceAddress, receiptLink }`: the address a forged receipt would have to match, and the forged link itself, which a new receipt session checks like any other. It throws the library's `TermsError` when the changed terms may not stand in a link (the factory as payee, for example); a screen catches it or offers fixed changes only.

## 9. Real ports and simulated ports

The real ports come in parts, so that a page brings only the code of what it asks (`src/ports.ts` has a type for each). Each takes the window of the page.

- `browserPorts()` (`@payeeonly/session/browser`), for every page: a client of viem with the used actions only over the RPC list of the library without ranking, EIP-6963 discovery with the one injected provider as fallback, `localStorage`, `navigator.locks`, `crypto.getRandomValues`. `wallet_sendTransaction` is refused inside the EVM port, as in the gate page: one wallet window for one press.
- `sourcePorts()` (`@payeeonly/session/browser/sources`): `RouteClient` and `browserZcashSources()`.
- `receiptPorts()` (`@payeeonly/session/browser/receipt`), for a page that checks receipts, next to `browserPorts()`: `sourcePorts()` and `bnbNodes`, the nodes of BNB Chain by their operators (`BNB_NODES` of the library). Without `bnbNodes` a receipt rests on one node and says so.
- `finderPorts()` (`@payeeonly/session/browser/find`), for the list of the payee, next to `browserPorts()`: `receiptPorts()` and `hints` (9.1).
- `payPorts()` (`@payeeonly/session/browser/pay`): everything that `createPaySession` needs in one object, and no code that only other pages use. Its Zcash sources (`payerZcashSources` of the library) read the transparent part of a transaction and recompute the id of version 4 only. From version 5 on `idCheckedFromBytes` is false and the page believes the service about the id. It decides nothing by it that needs a proof: the payment is proven by its receipt, which reads the whole transaction.
- `payerPorts()` (`@payeeonly/session/browser/payer`), for the page of the payer only (`payPorts()` contains it): `NoirZcashWalletAdapter` 0.2.13 (`account()` uses `connect({ silent: true })`, which opens no window; `onChange` covers `accountChanged`, `chainChanged`, `disconnect`; `sign` and `shield` go to `signMessage` and `shieldFunds`; what the adapter asks by itself after such an event waits while one of the three windows is open, M12), `assessRefundAddress` (for the refund address and, with the height of 5.5, for a deposit address), the public NEAR endpoint of `BRIDGE` in `src/config.ts` (5.7), the signature check of the library (M14), and as `secondNode` a node of another operator than the first one of `bnb` (M6).

Every single request to the route, a Zcash source or a history service ends after `LIMITS.answerWithinMs`; one that brings its own time limit keeps it. A Zcash source may put a request a second time when the first failed within five seconds.

`createSimulation({ deployment, clock, store, page, tabs?, speed? })` returns `{ ports, control }`. The web app passes the clock, store, page and tabs of this browser (`@payeeonly/session/page`); without `tabs`, simulations over the same store object share a lock in memory, which reaches no other browser tab. It answers with the shapes the real services use (synthetic values; SPEC section 8 forbids recorded answers) and goes through the library's own readers. The simulated wallet declines the way Noir Wallet 2.3.0 does. The simulated route signs its quotes with the key of M14, and the simulated pools follow its price: the fault `quote-swapped` puts another deposit address into a signed answer, and `market-apart` puts the pools a tenth away. The wallet signs for real, with keys that everybody can read in `src/sim/world.ts`, so a simulated signature goes through the same check as a real one. With the fault `wallet-transparent-only` its funds are transparent until they are shielded. The simulated state (deposits, transfers, settlements) lives in `store`, so that the request, the payment and the receipt pages of one browser see the same world. A simulated refund is part of the simulated history of its refund address, and a simulated deposit of that of its deposit address, for which the fault `history-found` says nothing. The fault `bridge-still` lies in that shared world, so any page can clear it. While the simulated bridge stands still, no deposit is credited that was not credited before, and no refund is paid out; both go on when the bridge moves again. Its last use was `LIMITS.bridgeQuietMs` before the stop, so that a look finds the stand-still at once; after a simulated payment or refund that is younger than that, it is still called moving, like the real one. `control` sets faults, holds and releases the wallet window, moves the clock's offset and counts calls. Names, addresses and hashes are visibly artificial, and every source is called "simulated".

### 9.1 The receipt that finds itself: `createReceiptFinder({ request, deployment, ports })`

The payer has the receipt link from the first moment. A payee has only the request, and the payer may never send the link. All that is missing in it is public: the deposit address and the transaction id. So the list of the payee can look for them.

- `start()` looks once, `look()` starts anew after an end, `stop()` ends it. One round: read the request on BNB Chain. Nothing has arrived: `none` with `FIND_UNPAID`, and nobody else is asked (P5). Else `ports.hints(invoiceAddress)` names at most `LIMITS.findCandidates` pairs of deposit address and transaction id.
- **A hint is no fact.** Anybody can send dust to a deposit address, and the index can be wrong or lie. Every candidate goes through `verifyReceipt`, and only one whose verdict says that a payment reached this request is `found`, with its receipt link, the code and the headline of the verdict. A candidate that contradicts the terms or the record of the route is checked once more, because one bad answer of one service can be the reason, and after two refusals it is left out until the next `look()`. The first payment to every address is looked at before the later ones, so that dust to one address, or a swap of a stranger, does not push out the payment that counts.
- The index is some minutes behind, so a search without a result repeats every `LIMITS.findAgainMs` for `LIMITS.findForMs`. Then `none` with `FIND_NOTHING`, or with `FIND_UNREAD` when BNB Chain or the index gave no answer. Both tell the payee to ask the payer for the link: that nothing was found does not show that nothing was paid.
- The real `hints` ask the public index of ZecBlock for finished swaps to this address, and for the transactions at each deposit address that it names. The simulated ones name what the simulated route has delivered; the fault `index-down` keeps them silent.

## 10. Texts

Plain English a payer understands, one or two short sentences, first what happened, then what to do. No forbidden word (T4), no exclamation mark, no dash as punctuation, no "please", no blame. "Nothing was sent" is said only when it is certain. The reason why a link is refused is said in the words of this app, one text per code of the library (`LINK_REFUSED`). Numbers and limits come from `LIMITS`. A receipt says "request" and "address of this request" where the library and the contracts say invoice. Between a number and its unit, and inside a date, stands the space at which no line breaks (`src/format.ts`): a text that is compared or searched has to know that.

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
| Only the route says whether a deposit was seen | The route and public Zcash data (5.5) | The route hears of a deposit from the bridge, and the bridge can stand still |
| The operator checks the bridge by hand (`spikes/08-bridge-pulse`) | The app looks by itself (5.7) | A payer has no list of steps |

## 12. Tests

Unit tests with small fakes written in the test file, the clock of `test/clock.ts`, no network, no timers of the system. Every rule of section 2 has at least one test whose name starts with its number. `test/pay/random.test.ts` plays seeded random payments in several tabs, with stores that fail, clocks that jump, data that is cleared and answers that come late, checks the money rules at the moment the wallet is asked, and that no payment comes back after it was removed; `test/pay/two-tabs.test.ts` checks that two tabs agree with the record in the end. `test/pay/walks.test.ts` walks over the same page in another way: two browsers in one world in which it is known what is true, and in each of seven modes one party fails or lies (nobody, the store, the clock, the route, one node of BNB Chain, somebody between the page and the route, the wallet). Its rules look at the truth: one wallet request for each attempt and no second one while the first is not resolved, only for the address and the amount of a signed quote that fits the terms, every paid attempt stays findable, no success before the facts, and nobody is stuck in the end. What it leaves out on purpose stands next to each rule in `test/pay/walks.ts`. `WALKS` and `WALKS_FROM` make it longer. The flow test (`test/flow.test.ts`) runs request, payment, settle and receipt over the simulated ports and ends in the verdict "Paid on time from shielded funds", also after a decline, after both kinds of an unclear outcome, after a reload in every state of `PayView`, with two tabs, and after a refund; a batch in which somebody else settled one invoice; and a forged receipt, which fails.
