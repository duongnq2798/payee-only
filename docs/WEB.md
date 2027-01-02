# The web app

Status: draft 11, 2027-01-01 (in line with `docs/SESSION.md` draft 8; every page is built). Folder `apps/web`. How it looks and moves: `docs/DESIGN_SYSTEM.md` (two grounds, dark and clear, with one set of names; the landing page uses both; `/r`, `/demo/r` and `/live` are clear, every other page is dark). Everything here holds for any look. Logic and rules: `docs/SESSION.md`. Links, claims, compliance: `docs/SPEC.md`. If those two disagree with this file, they win; stop and report it.

A screen shows a snapshot of a session and calls its actions. It holds no rule of its own, and no number that `LIMITS` already holds.

## 1. Pages

Every page is a document of its own, built as `<name>.html`. There is no client-side router. Reasons: a static host serves every address without rewrite rules; the landing page loads nothing of the payment page; a reload always starts from the link and the storage, which is the case the sessions are tested for.

| Address | File | For | Session |
|---|---|---|---|
| `/` | `index.html` | Everybody: what it is, one real interaction, two ways in. While no contract is deployed the simulation is the first and the gold one (`WAYS_IN`) | none before the first press (computes an address with `@zecpay/core`); then the sessions over a simulation in memory |
| `/new` | `new.html` | Payee: create a request, get the link | `checkDraft`, `createRequest`, `createBook` |
| `/requests` | `requests.html` | Payee: list, state, settle one or many, find the receipt of a paid one, CSV | `createBook`, `createSettleSession`, `createReceiptFinder` after its press |
| `/pay#…` | `pay.html` | Payer | `createPaySession` |
| `/r#…` | `r.html` | Anyone with a receipt link; without one a field to paste it | `createReceiptSession`, `createSettleSession` |
| `/live` | `live.html` | Anyone who wants to see it in numbers: the newest blocks, the ZEC on the bridge, how fast deposits are taken, and our own payments checked while they look | `createReceiptSession` for each payment, and a reader of its own (`src/live/pulse.ts`) |
| `/shops` | `shops.html` | Whoever runs a shop: what the button looks like, the three steps, the two files to copy with their checksums, and what stays the shop's own part | none |
| `/terms` | `terms.html` | Terms of use (SPEC section 8), limits, who sees what | none |
| `/404` | `404.html` | An address that leads nowhere: one sentence, the ways on, one of them to `/demo/new` | none |
| `/demo/new`, `/demo/requests`, `/demo/pay#…`, `/demo/r#…` | `demo/*.html` | A judge or a visitor without a wallet | the same sessions over `createSimulation` |
| `/demo/shop` | `demo/shop.html` | Whoever wants to see the button at work: an invented shop, one order, and the button of `packages/checkout` itself | none: a counter of its own (`src/shop/counter.ts`) plays the server of the shop over the same simulation |

- A page gives a session `location.hash`, not the whole address, so that a host that adds a slash does no harm. It listens to `hashchange` and starts a new session. `/pay` loads the document anew instead: the wallet may still have the request of the old link, and only then does `beforeunload` ask.
- One request, one page, one session. The page creates it and hands it down; no part of a page creates its own, but "Try to cheat".
- What stands behind `#` is the data of a request. So no link on `/pay` and `/r` leads to a place on the page: it would throw the request away.
- Settling is offered on `/requests` and on `/r`. `/pay` holds no code for it: its reader has no wallet for BNB Chain. Where money waits there, it says that the payee settles it from the list of requests and anyone from the receipt, and links to the receipt when there is one.
- `/` begins with four scenes of one picture, the stage (`src/landing/stage/`): the promise with the two ways in, and a request that is asked and not paid; what stays shielded; the crossing, with what everyone can see; and six checks at one address. Then, in the clear: the payments on mainnet, with the contract and its tests; one cent more is another address; one request, three people; what was counted on the route; for developers; costs and limits. Then the close, which brings the dark back. No two parts in a row are composed alike. While no contract is deployed a line under the two ways in says so and leads to the evidence. The text that nobody can change is in the document only and in no script (`Kept`), and that of the four scenes is all of it.
- Each payment of ours has three links there: "Check the receipt", and its two transactions in the explorers, "Sent on Zcash" and "Settled on BNB Chain", so that nobody has to believe this site for them.
- Without a deployment on chain the real pages say so (`DEPLOYED` is null, `NO_FACTORY`); nothing is hidden and nothing is simulated in its place.
- The pinned deployment comes from `contracts/deployments/56.json`, before that from `predicted.json`, at build time. Once both exist the build compares them and stops when they differ.

## 2. The simulation

- `ports.page.origin` is `<origin>/demo`, so every link made there leads to `/demo/pay#…` and `/demo/r#…`.
- A band at the top of every simulated page: "Simulation. No wallet, no money, no network." It does not scroll away and cannot be closed; only the film that a press on "Watch demo" opens lies over it, and says itself what is simulated. The entry of the page hands it in (section 8), so it stands in the static HTML already. The page title starts with "Simulation:".
- Every snapshot says `simulated`. A screen looks at that field where a hash would become a link: in the simulation it is text.
- A request made in the simulation carries the reference prefix `[simulation] `. The real payment page refuses a request with it: otherwise a link copied out of the demo would be a real request, payable with real money. `/r` refuses a receipt with it, asks no service, and leads to `/demo/r`. On a simulated page, where the band says the same, the reference is shown without it (`shownReference`).
- The simulated wallet window is drawn by the page inside a frame that says "Simulated wallet". It does not imitate the look of Noir Wallet. It asks: every connection, payment and settlement waits there for Approve or Decline (`src/demo/desk.ts`). While it asks, its question is the one card of it: the resting card keeps its place unseen. The question stands at the lower edge of the window, on a wide one over the column beside the sheet, and on `/demo/r` no wider than the left column: the six checks stay in sight. The page has room at its end as high as the question, so that the focus never stands under it.
- Once the payment on `/demo/pay` has come to its end, "Anyone checks" in the band is the one place of it that stands out: the next press of the tour, to the receipt, where the settle waits. While the money waits, "Settle it as the payee" beside the sheet leads to the list.
- `/demo/new` opens with an example in its empty fields (`src/demo/hand.ts`), so that nobody needs an address at hand. What a person typed stays.
- The simulated time runs at its own pace, eight minutes for a payment. `control.advance(ms)` moves it on and takes the timers of the sessions along (`src/ground/lapse.ts`), so a payment can be watched in seconds and every time on the screen still fits every other one.
- A small control panel lets a judge choose what goes wrong (the price moves, the payer declines, the answer is lost, the bridge stands still, a refund). Each choice says in one line which rule it shows.
- A page hears the storage of this browser from other tabs only. So whatever the stage itself puts there or takes away (a list of examples, a new start) ends with a new load of the page.
- What the stage offers on an empty page (an example to open, a list to fill) goes in as `offer` (section 8, "A page") and is the first thing to press there, in gold. The page keeps its own empty state, and its own main action is an outline button then. On `/demo/r` without a receipt the simulated wallet stands after the six checks.
- `/demo/shop` opens `/demo/pay` in a tab of its own with the request of the order, and the visitor pays there. The two tabs share the world in the storage of the browser, so the shop learns of the payment without a reload. A switch counts only on the pages that it can show something on (`worksOn`): "The shop cannot read BNB Chain" works on `/demo/shop` alone, and "Pay a part" goes to the order there, once there is one. On `/demo/pay` the stage knows the order of the shop (`shop` in its snapshot): then "The payee asks" leads to the shop, nobody is told to settle as the payee, and when the money has arrived the way back to the shop stands beside the sheet. "Start over" on that page comes back to it.
- The pages under `/demo` put the control of the simulation on `window.simulation`, in every build, for the drives. It reaches nothing but the simulation.

## 3. What each state shows

The words come from the notes of the sessions. The place of the main action holds one button, here in **bold**, or where nothing can be pressed one short sentence, here in "quotes". A button whose press is still at work stays where it is and says so (busy). Everything else that can be pressed is a link, an outline button, or stands in the body. A name in brackets is the action of the session behind a press.

### `/pay`

The terms are on the screen from the first moment, because they are in the link: amount, payee, reference, expiry. They, the row "Stays shielded" and the band stand there in every state but a refused link. That one gets a page of its own: what the page is for, why there is nothing to pay, one button to the simulation, and the picture of the pool without a claim about a payment. Over the reference stands "Reference, written by the payee": it is the one text that a stranger wrote, and it can sound like the app.

Several rows of the table can be true at once: after a reload, a request that BNB Chain calls paid can have its payment on the screen. The first of these that applies gives the body and the main action:

1. `link: refused`, or `chain: blocked` with `SIMULATED_REQUEST`
2. `pay.at` is not `idle`: its own row, whatever chain, time, wallet, quote and storage say
3. `storage` is set
4. `chain` is not `ok`
5. `time.state` is not `ok`
6. the blocker `WALLET_BUSY`, unless `shield` is `wallet`: then the questions stay where they are
7. `wallet` is not `connected`
8. connected, with the rows of `quote` and `bridge` in it

Above the body stand, in this order, those that are there: `earlier`, the text of `storage` next to a payment (2), the notice of the last press.

| State | The payer sees | In the place of the main action |
|---|---|---|
| `link: refused` | Why the link is refused, and that a payee can send a new one. No terms, no band. "Try it without a wallet" as the one button, but on `/demo/pay` | "There is nothing to pay" |
| `chain: checking` | | "Checking the request on BNB Chain" |
| `chain: unread` | That it is not known whether the request is already paid. Folded: what could not be read | **Try again** (`retry`) |
| `chain: blocked` | The reason. `ALREADY_PAID`: what BNB Chain shows, when money still waits, who can settle it (section 1), and "Find the receipt" as below. `NO_FACTORY`: after its text the way to the simulation | "This request cannot be paid"; `ALREADY_PAID`: "There is nothing left to pay" |
| `chain: ok`, `invoice.status` is `part` | "12.00 of 48.50 USDT have arrived already. A payment from here is always for the whole amount, so the payee would get more than was asked for. Ask the payee before you pay." | unchanged |
| `time: short` or `passed` | When it expires or expired, and why it is too late | "It is too late to pay this request" |
| `wallet: looking` (up to 3 seconds) | | "Looking for Noir Wallet" |
| `wallet: absent`, Chrome on a computer | What the wallet is; the amount in ZEC by the route's price list, called an estimate; "I have installed it", which loads the page again, because an extension does not reach a page that was open before; the way to the simulation, in a tab of its own, and that it does not pay this request | **Get Noir Wallet** |
| `wallet: absent`, any other browser or a phone | The same estimate and two ways to pay: this link in Chrome on a computer, or another Zcash wallet (below). When `otherWay` says no, only the first way, and why the second one is not there. The way to the simulation as above | **Copy the link** (share sheet on a phone) |
| … `route.estimate` is null | In its place, `silent`: "The price list of the route cannot be read now". `pair-missing`: "The route does not exchange ZEC for USDT now". `answers`: nothing | unchanged |
| `wallet: found` | The notice of the last try, if any | **Connect Noir Wallet** (`connect`) |
| `wallet: connecting` | | **Connect Noir Wallet**, busy: "Answer in the wallet window" |
| `wallet: wrong-network` | Which network is needed | **Connect Noir Wallet** (`connect`) |
| connected | Three questions, one under the other. (1) The terms of use: one tick (`acceptTerms`), with the link to `/terms` in a new tab. (2) The refund address and its history: "No history seen on Zcash", "Has a public history", "Could not check". For the last two a tick (`acceptHistory`): "I accept that this payment is linked to its history", or "I accept that it may have a public history". Folded, "Use another address of mine": a field with `refund.problem` under it, and the tick "This address is my own" (`useRefundAddress`, `own`). Beside it, whatever the history is: payments that name the same address can be linked (`LINKED.sameAddress`). (3) The amount, by the rows of `quote`. Until the terms are accepted the place of the history says "After the terms of use", and that of the amount keeps the estimate | **Pay from shielded ZEC** (`pay`) |
| connected, `enough: no` | "The wallet seems to hold less shielded ZEC than this." It stops nothing | unchanged |
| connected, `enough: after-shielding` | "Your wallet holds enough ZEC, but too little of it is shielded. Shield it first, then pay from here.", that the wallet moves all transparent ZEC of the account, what everyone can see of that, and what shielding does not hide (`LINKED.shielding`) | **Shield your ZEC first** (`shield`), once no blocker is left; before that as without it |
| … `shield: wallet` | The same | **Shield your ZEC first**, busy: "Answer in the wallet window" |
| … `shield: idle` with a notice | The notice in place of the first sentence | **Shield your ZEC first** |
| … `shield: moving` | "Being shielded", and that this page looks again by itself | **Pay from shielded ZEC**, off: "Your ZEC is being shielded" |
| `quote: asking` | The last amount greyed, or its place | **Pay from shielded ZEC**, off |
| `quote: shown` | "You send 0.0692 ZEC", "The payee receives exactly 48.50 USDT"; above which amount the page asks again, and that the wallet adds Zcash's network fee; that nobody can take the payment back once it is approved; that the amount holds the route's fees and a margin of 1% whose unused part goes back to the refund address less a fee; the route's own time estimate | **Pay from shielded ZEC** |
| `quote.clock` is set | Its text under the amount | unchanged; code `CLOCK`: off |
| `quote: refused` | The reason; `too-small`: the smallest amount; `paused`: the link to the route's status page | **Try again** (`refreshQuote`) |
| the notice `QUOTE_SIGNATURE`, or `quote: refused` with `unsafe` | That the signature of the route is missing or wrong, that nothing was sent, and for a browser that cannot check it that another one can | as in `pay: idle` with a notice; **Try again** (`refreshQuote`) |
| `bridge: still` | The text of the view, the link to the route's status page, one tick "Pay all the same" (`acceptStill`). The amount stays readable | **Pay from shielded ZEC**, off until the tick |
| `bridge: unread` | Its text in small type. Nothing is blocked | unchanged |
| `pay: idle` with a `notice` | The notice, as long as the snapshot has it, above the body of whatever row applies: also while BNB Chain is read again after giving up. When `wallet.notice` has the same code it stands there once | unchanged |
| `pay: preparing` | The three short steps, the current one marked | **Pay from shielded ZEC**, busy: "Getting ready" |
| `pay: ask-price` | Old and new amount side by side; "Not now" leaves without paying (`refreshQuote`); the row `bridge: still`, when it is true, with its tick. With `market`: its text, what the amount costs on BNB Chain beside what the route asks for, and the amount from before the press when that was another one; the word is "The route asks for more than the market" | **Pay 0.0701 ZEC** (`pay` with `acceptZat`). This button and the next one take no press in their first second: a press meant for the button before answers nothing |
| `pay: ask-maximum` | That the wallet did not say whether the balance is enough; "Not now" and the bridge as above | **Ask the wallet anyway** (`pay` with `acceptUnreadMaximum`) |
| `pay: other-tab` | The text of the only blocker, `OTHER_TAB` | "Another tab is at the wallet" |
| `pay: wallet` | The amount (`pay.zec`) and the deposit address (the wallet calls it the recipient), whole and in groups, to compare; the time left of the approval window; `overdue`: "The window should have closed by now. If the wallet still asks, answer there. If not, look at its Activity."; with `ownWindowOnly` the sentence `OWN_WINDOW.stuck`, otherwise what happens once the payer approves | "Compare both, then answer in Noir Wallet" |
| `pay: unclear` | "Do not pay again yet", in the size of a section and before anything else, so that a phone shows it without scrolling; what is known (`text`), what public data says and when it was read (`seen`), the field for the transaction id, and folded how to give the payment up: see "After an unclear outcome" | "First find out what the wallet did", then **Give this payment up** |
| `pay: sent` | The five steps (below); the receipt link from the first moment | **Copy the receipt link** |
| … `proof` is not `none` | Folded, "Show that you paid": what a signature is for, a field for a note, "Sign the receipt" (outline). While the wallet asks: busy. A notice, or a result, opens it. `signed`: with which address, "Copy the signed receipt link", and that this page does not keep it | unchanged |
| … `refunded` | "The route says that it sent the ZEC back to t1bpkH…mucu, less its fee. Look there before you pay again." Without `refundTo`: "to your refund address". The transaction id, the link to the status page, "Copy the receipt link" (outline): the button beside it removes this payment from this browser | **Back to the amount** (`forget`); with `earlier`: **Go to the other payment** (`forget`) |
| … `failed` | "The route says that this payment failed. It is not known here whether the ZEC comes back. Look at your refund address and at the status page of the route before you pay again." The rest as above | as above |
| … `short` | "The route got less ZEC than it asked for and has not paid the request. Do not pay again while this stands here." The transaction id and the link to the status page | **Copy the receipt link** |
| `earlier` is there, next to any of these | Its text, and for each payment the amount, the transaction id and the receipt link. It cannot be closed | unchanged |
| blocker `WALLET_BUSY` | Its text | "The wallet still has an earlier request" |
| `storage` is set, `pay: idle` | Its text | `STORAGE_OFF`, `STORAGE_WRITE`, `STORAGE_CHANGE`: **Try again** (`retry`). `STORAGE_UNREADABLE`, `TABS_OFF`: "Nothing can be paid from this browser" |
| `storage` is set, any other `pay` | Its text above the payment; `STORAGE_COPY` beside the receipt link | unchanged |

**From another Zcash wallet** (`docs/SESSION.md` 5.11). In the rows `looking`, `absent`, `found`, `wrong-network` and connected a text button stands under the main action as long as `otherWay` allows it: "Pay from another Zcash wallet" (`openOther`). In the row `absent` of a browser that cannot hold Noir Wallet it stands as an outline button in the body, right under the sentence that names this way: on a phone it is the only way that can be finished there. No row has a second gold button. The place of that button is kept in every row, so that nothing under it moves when a row changes by itself.

| Snapshot | Body | Main action |
|---|---|---|
| `other: open` (row `other-open`) | Five numbered steps for Zodl, by the names in its public source: press Pay and not Swap; USDT on Binance Smart Chain, with the one warning of the view, larger than the steps around it: "On any other network the money is lost"; the whole address with "Copy the address", and from 768 px on its code, which holds the plain address and comes as soon as the window is wide enough; the exact amount with "Copy the amount", digits and a point, because `1,500` is read as 1.5 there; compare all three, pay once. There also until when, in UTC and in the time of the reader (`LIMITS.minSendMarginMs` before the expiry), when the request expires, and to come back and press "I have sent it". In small type: another wallet works the same if it can pay an exact amount, the names may differ, and the price, the fee, the refunds and the refund address are that wallet's own. No text says that we have paid this way, or how long it takes | **I have sent it** (ink, `saidOther`). Under it "Back to Noir Wallet", on a phone "Back" (`closeOther`; after a copy, or a payment in the simulation, `closeOther(true)`) |
| … `asks` (row `other-asks`) | "Have you sent it already?": that this page cannot see the other wallet, to say so and not to pay again if it was sent, and to look there first when in doubt. "Not yet, show me the steps" (`openOther`), or the reason why that is not possible now. No address and no amount to copy | **I have sent it** (ink, `saidOther`). Under it "I sent nothing from there" (`closeOther`) |
| … `otherWay` says no by now | Its reason in place of the steps, without an address or an amount to copy, and that whoever has sent it already can still say so | the same |
| … `unsaved` | "Keep this page open", the notice, and folded the way of `takeBackOther`. No way back: Pay would not be free | "Keep this page open" |
| `other: said` (row `other-said`) | "Do not pay again"; that this page cannot see the other wallet; when it was marked as sent; what to do when nothing comes: read the status in that wallet, and pay again only after a refund there. With too little time left, or after the expiry, that sentence sends the payer to the payee for a new request instead. `notice` and `reading` stand beside each other. Folded, "Nothing was sent, or it was refunded": one tick, which holds for both, and "Take it back" (`takeBackOther`) | "This page looks for it by itself"; with the reading `OTHER_LIMIT` **Check again** (`watchOther`) |
| … a part has arrived | How much of how much, and to ask the payee. The folded part says first that this much is there already | "Ask the payee before you send more" |
| … all of it is there | "The USDT has arrived" or "Settled to the payee", what BNB Chain shows, and "Find the receipt". When another amount than the asked one has come, the sentence before that button says that only a payment of exactly the asked amount has a receipt | "There is nothing left to pay" |

- `said` wins over everything but a refused link, a simulated request and a payment of Noir Wallet; `open` loses only to these and to `ALREADY_PAID`. Whatever is wrong, whoever has sent something finds the way to say so.
- "Find the receipt" is the part of the page `/requests` (`src/shared/FindReceipt.tsx`) with words for a payer, who has nobody to ask for the link. The search is loaded with the press, and before it nobody but BNB Chain is asked. It is told that the money is there (`arrived`).
- When the part opens, the focus goes to its heading, and with "Back" to the button that opened it. After "I have sent it" it goes to the heading as well, and so it does to the question after "Back". What comes by itself, the arrival or the question after a page load, takes no focus: it is said.
- With the reading `OTHER_LIMIT` a button **Check again** stands beside it, in the body while `other` is `open` and as the main action once it is `said`. The word at the head is "Stopped looking". A reading is announced in its own words.
- The address of the request under what is asked for, on the left, is there to compare and has no copy button on `/pay`, in any row. The only address to copy stands in the steps, which go away when nothing should be paid. In the simulation, and for a simulated request, the two addresses there are shown short only, and the steps show none.
- In the simulation there is no address, no copy and no code: nobody can send real money there. In their place stands "Send it from the simulated wallet" (`control.payElsewhere`); "I have sent it" is off until it has sent. Simulated time runs faster from the word of the payer on.

**The line under the main action.** The button that pays is off as long as `blockers` is not empty. The line under it then says in a few words what the first one asks for; its whole text stands in the body, at the question it belongs to. For `TERMS`, `HISTORY_ACCEPT` and `BRIDGE_STILL` the line can be pressed and leads to the open tick. Without a blocker the line holds `Standing` (section 8).

| First blocker | Line |
|---|---|
| `TERMS` | "Accept the terms of use first" |
| `REFUND_OWN` | "Confirm that the refund address is yours" |
| `HISTORY_ASKING` | "Looking up the refund address" |
| `HISTORY_ACCEPT` | "Decide about the refund address first" |
| `QUOTE_ASKING`, `QUOTE_NONE` | "Asking for the amount" |
| `CLOCK` | "Set the clock of this computer first" |
| `BRIDGE_STILL` | "The bridge stands still: see above" |

With `ownWindowOnly` the sentence `OWN_WINDOW.before` has a row of its own above the main action, from `wallet: connected` until the press.

**After an unclear outcome.** The calmest screen of the page: nothing here can lead to a second payment by haste. A payment comes here from the wallet, and from `sent` as well when no block took its transaction in time (`docs/SESSION.md` 5.6).

- "Check again" (`checkNow`) always stands beside `seen`: the regular reading ends after `LIMITS.trackLimitMs`.
- The field for the transaction id says where it is: in the Activity of Noir Wallet. The note that `useTxid` returns stands under it. `TXID_EARLIER` means that `earlier` has just appeared above.
- The text of `bridge`, when it is `still` or `unread`. No tick: nothing is left to press.
- Folded, "The wallet did not send it": three ticks, "Noir Wallet has finished syncing", "Its Activity shows no entry for this payment, or one that says Cancelled or Failed", "Its balance is as high as before this payment". While `giveUp.possible` is false, `giveUp.why` stands above them; for `GIVE_UP_ROUTE_SEEN` it stands there alone. For `GIVE_UP_WAIT` with the time at which the wait ends (`giveUp.notBefore`, as a time and as minutes left) and a fourth tick, "I declined this payment in Noir Wallet myself" (`declinedMyself`), which takes the place of the wait.
- When the three are set and giving up is possible, or only the wait stands against it and the fourth is set, the main action becomes **Give this payment up** (ink, `giveUp`). It asks the wallet nothing and pays nothing. Its note stands above it when it is refused; otherwise the page is back at the amount, or at the payment in `earlier`.

**While a payment is followed.**

- `track.stopped` with `TRACK_LIMIT`: its text and "Check again" (`checkNow`, outline). The mark of the current step is the half full ring while `track.polling` is false.
- Under the steps: `track.route.problem` as it is. `track.error` while `polling`: "The last look had no answer. The page looks again by itself." `track.otherDeposits` above 0: "The route lists 1 more deposit to the same address. Look at the Activity of your wallet." `track.zcash.transparentInputs` above 0: "This payment was sent from a transparent address, which is public with it." `track.notes`: the transaction pays less than the route asked for (`PAID_LESS`), or more has arrived than the request asked for (`PAID_MORE`).
- When `pay.txid` changes: "The wallet sent this payment again as another transaction. Copy the receipt link again." The steps, the id and the link change together.

**The word at the head of the sheet**, with its mark:

| When | Word | Mark |
|---|---|---|
| `link: refused`, `chain: blocked` | Refused; for `ALREADY_PAID` the state as on `/requests` | refused; as there |
| `time: short` or `passed` | Too late | refused |
| `pay: wallet`, `other-tab` | At the wallet | now |
| `pay: unclear` | Not known yet | unknown |
| `pay: sent` | from the five steps | |
| `other: said` | Waiting for the USDT; once something is there the state as on `/requests` | now, half full once the watching has stopped; as there |
| anything else | none | |

- The left side says before the press what a payer needs, what not and how long it takes (one to three minutes after the Zcash block in our own payments, allow 15), and: "If you already paid this request from another browser or another wallet, wait. This page learns of it only when the USDT arrives." While `walletBusy` is true: "Keep this page open until the wallet has answered." After that, as long as a payment is followed: it can be closed, the payment goes on, and this browser remembers it. With `STORAGE_COPY` it does not: "Keep this page open until you have copied the receipt link." With another wallet: while the steps stand there, the page can be left open; when nothing should be paid there now, it says that, and that whoever has sent it says so here; before the answer to the question, to give that first; while the word is not stored, "Keep this page open. What you said is not stored yet."; after it, that the page can be closed and this browser remembers it, the last part only when what is stored can be read.
- `beforeunload` asks before the page is left while `pay.at` is `preparing` or `walletBusy` is true: only this page can still hear the transaction id. It also asks while the word that another wallet has paid is not stored (`other.unsaved`).
- Noir Wallet is an extension of Chrome. A browser can have it when `navigator.userAgentData` is there and says that it is no phone. This chooses only between the two rows of `wallet: absent`; in the simulation the wallet is found in every browser. Where `snapshot.simulated` is false and the browser cannot have the wallet, `looking` counts as `absent`.
- The body has the height of its highest view, which on this page is the one with the quote, from the moment a wallet is found (`room` of `Body`, section 9). Where the wallet is absent it never comes to that view and has no such room.

### `/new`

| State | The payee sees | In the place of the main action |
|---|---|---|
| `DEPLOYED` is null, not simulated | `Standing`, above the fields and nowhere else. The fields work | **Create the request**, off. Its reason is the sentence above the fields (`offBy`), and no second one |
| empty | Four fields with their limits, the defaults filled in. In a narrow window the main action comes right after them, and the picture follows. The address of the request, computed while they type, in `ink-2`, without a copy button and not selectable, under the words "In use once the request is created": money sent to it before that could never be moved | **Create the request** (says what is missing) |
| a field is wrong | The sentence next to the field, after it was left or after the press; never while typing the first characters | the same |
| the reference was tidied | The text as the payer will see it | the same |
| the payee was typed in capital or in small letters only (`checkDraft` returns it with both) | Under the field: "Written this way, an address hides a wrong character. Compare it with your wallet." | the same |
| checking | | **Create the request**, busy: "Checking the payee address" |
| refused (`PAYEE_FLAGGED`, `NO_FACTORY`, `CHAIN_UNREAD`, `LINK_FAILED`) | The reason | **Try again** for `CHAIN_UNREAD` and `LINK_FAILED`, else the same as at first |
| created | The link; the address of the request, whole, with "Valid on BNB Chain only. USDT sent to it on another network cannot be recovered."; that settling will need a little BNB, before the link is sent; "See what the payer sees" as a link; a QR code. `kept: false` stands above all of it: "This browser could not store the request. Save the link now: with it you can add the request to the list of any browser." | **Copy the link** |

### `/requests`

| An entry | Word | Mark |
|---|---|---|
| `open` | Open | waiting |
| `part` | Part of it came | partway |
| `arrived` | Arrived | partway |
| `paid`, `overpaid` | Paid, Overpaid | done |
| no state yet | its place, held | |
| no state, and an `error` | Could not check | unknown |

- Once the expiry has passed, the state says it with it: "Open, expired", "Part of it came, expired". An entry shows when its state was read, and says so when a later reading failed.
- `error` of the list stands above it, also without entries, and then the page does not say that the list is empty. `unreadable`: its text, and the raw text to copy when there is one. When the list was read last stands above it in small type, with "Check again" (`refresh`).
- Empty: what will stand here in one sentence, the way to `/new`, and the field of the next point, open, beside it or on a phone under it. No sheet: it would be louder than the list, and there is no request yet. While `DEPLOYED` is null `Standing` stands under the way to `/new`, so that nobody learns it one page later.
- "Add a request from its link", folded under the list: a field and a press (`addLink`), its note under the field. A payee needs it in the browser that has the wallet, and when the data of this one was cleared.
- The sheet of the open request shows what was asked, what was settled, what waits, when it expires, since when it is in this list, the address of the request with "Valid on BNB Chain only", and the link with Copy. It stands in the document once, under its row on a phone and at the right on a desktop.
- "Find the receipt" stands on the sheet of a request that is `paid` or `overpaid`, or has money that waits (`FindReceipt`). Before the press nobody is asked, and the search and the check of a receipt are not loaded (`finder`; the readers of the Zcash sources are in the first script). It says whom it will ask. `looking`: busy, and how long it goes on. `found`: what the verdict says, the receipt as a link in a tab of its own, and Copy. `none`: "Not found", or "Could not check" for `FIND_UNREAD` and for `FIND_NOT_LOADED` (the code of the search did not load, so nobody was asked), with the text of the note and "Look again". When the request waits to be settled, it says only that the receipt was found: the sheet says the rest, also after the settle. The focus goes from the press to the result. It belongs to one request: opening another one, or removing it, ends a search that is under way, and keeps what was found.
- "Remove from this list" (`remove`) asks once more, and is not there while money waits. Unless the request is paid, or expired for longer than `LIMITS.bookAfterExpiryMs` with nothing received, the question says: "Whoever has the link can still pay this request. Keep the link: with it you can add the request again.", with "Copy the link" beside it.
- The CSV file gets U+FEFF in front and its date in the name.

### Settling

On `/requests` and `/r`, by the part `Settle` of section 8. Money waits when `pending` is above 0, whatever the state is called; on `/r` that is `snapshot.invoice.pending`.

| State | What is said | In the place of the main action |
|---|---|---|
| no wallet | "Anyone with a wallet for BNB Chain can settle." On `/requests`: "Add the request from its link in the browser of your wallet." On `/r`: "Open this receipt in the browser of your wallet." | "No wallet for BNB Chain in this browser" |
| several, none picked | The wallets to choose from (`pick`) | **Settle to the payee**, off: "Choose a wallet" |
| `idle` | The wallet needs a little BNB for the network fee, anyone may press it, and the money can only go to the payee; the notice, if any | **Settle to the payee**, or **Settle 3 requests** (`settle`) |
| `preparing` | "Leave" (`reset`) | the same, busy: "Getting ready" |
| `wallet` | What the wallet shows: a call to the contract of this app, or to Multicall3 for several | the same, busy: "Answer in your wallet" |
| `confirming` | The transaction as a link | the same, busy: "Waiting for BNB Chain" |
| `done` | One line per request; `swept` null: "Nothing was left to settle here" | "Settled" |
| `unclear` | The text; with a hash its link | **Settle to the payee** |

- `settling` names the requests that the view is about: only these show it. Every other request shows `idle`, off while the view is `preparing`, `wallet` or `confirming`: "Another request is being settled".
- The button for all stands above the list on `/requests` only when money waits in two requests or more. It takes the oldest `LIMITS.settleBatchMax`, and it is the one gold button outside the place of the main action. While it is there it is the main action of the page, and **Settle to the payee** on the open sheet is an outline button.
- From two requests in the list on, the place of that button is there before the money, with a sentence that says what it is for: no row moves when a reading finds something.
- After `done`, `unclear` and every notice `/requests` calls `refresh()` and `/r` calls `check()`.

### `/r`

- No link: a field to paste one. Refused link: why, and the field with what was pasted. Neither has a band.
- Checking: the six checks stand there from the start with their titles (`CHECK_TITLES`). `asked` names the checks that wait for each answer, and how long an answer took: the page fills in the order in which the answers really come. An answer is no result yet; the results come together. Until the first result every cell of the band says "Being checked"; before the script runs, "Waiting". A receipt that opens in the place of the field brings its verdict to the top of the window and the focus there.
- Done: the headline, the reason (`why`), what is true besides (`also`), the six checks with expected, found and source, and the band, from `check.words` and `check.publicFacts`. Under the checks the sentence about whom the reader trusts (`check.result.trust.statement`), the only text taken from the result itself. The library's own texts of the checks stand folded, as "The exact words of the check". What comes with every result has its place from the start, so that neither the checks nor the band move when it arrives.
- In the two Zcash checks "Computed here" says what this browser itself recomputed: the id of the transaction from its bytes, where the source hands them over. In the first one follows the block, once the verdict stands (`src/receipt/block.ts`): "One block, checked in this browser", with merkle root, proof of work and Equihash solution, and which other source names the same hash. Under way, refused, or "not checked here": one sentence, no mark, no colour. It never changes a verdict or a check, and it says nothing about the chain that the block is in. Its code is a file of its own that only `/r` loads (`loadProof`), and only then; the simulation has no blocks and says nothing.
- A check that waits for a block to become final (`notFinal`), one that rests on one node of BNB Chain, and two nodes that contradict each other each have their words from the session. None of them is a refusal.
- `failed`: its text and **Check again** (`check`).
- The mark of the headline: done for the four verdicts of a request that was paid in full, with "4 of 6 checks pass" under it when not all do; half full for `AWAITING_SETTLEMENT` and `PARTIALLY_PAID`; turning for `IN_PROGRESS` while the page looks again; refused for `REFUNDED`; for `NOT_VERIFIABLE` refused when the check in `why` failed, else "Could not check".
- As long as `nextCheckAt` is set, the page looks again by itself: when, or "Looking now" once that time has come. The last result and its time stay until the new one is there. `IN_PROGRESS` without `nextCheckAt`: "This page has stopped looking", and the mark is the half full ring.
- The state of the request on BNB Chain stands next to the verdict, also when the route no longer keeps its record. One exception: when all of the money waits and none was settled, the verdict says so in two lines, "Arrived, not settled" and "48.50 USDT waits at the address of this request.", and the button is there for it, with who may press it. Then neither `why` nor the state stands there. The last check says what it found, as always.
- The tick of the verdict is gold only when all six checks pass and nothing waits. Once the state on BNB Chain names the sum that moved, the transaction stands behind that sentence and the part `Settle` is gone. Its place is kept, so that nothing under it moves.
- The place of the main action is right under the terms, there only for settling, when money waits, and for `failed`. "Check again", "Copy the link", "Print or save as PDF" and "Try to cheat" are outline buttons. They stand above the checks on a narrow sheet, so that a phone has all of them before the six rows; the last one leads to the part under the sheet, without a change of the address.
- A link with the signature of the payer: "Who paid" stands above the state on BNB Chain, with "Signed by the payer", the refund address and the note; "Not signed by the payer", without the note; or "Could not check". The headline and the six checks are those of the plain link. "Copy the link" keeps the signature.
- The band "Everyone can see" comes before the six checks, for a reader and on a narrow window. On a wide one it stands under both columns.
- On `/demo/r`, once the payment is settled, the simulated wallet says that nothing is left to approve, and the one gold button leads out of the simulation to `/new`.
- "Try to cheat": change the amount in this receipt and check it again; the page runs the same checks on the changed receipt and shows which one refuses it. For this one part a page has a second session.

### `/live`

The page of the proof, "Proof" in the head of every real page. The first scene of `/` leads to it with the number of our real payments, and beside that to both transactions of the newest one. What is read now and what was measured before stand side by side, and each says which it is: "Live, read 4 seconds ago" or "Measured 22 and 23 Dec 2026". A page of its own and not a part of `/`: the landing page asks no service and has no room left in its budget. The README shows still pictures of it and leads to the page, where the numbers are read again.

| Part | From | Says of itself |
|---|---|---|
| Our four real payments, the first part of the page: sent, delivered, settled and the receipt of each, then the contract, its source, the testnet run and the evidence files | a receipt session for each, the next one two seconds after the one before at the latest | nothing before it is checked: amounts and times are answers of the services to this browser, and the verdicts are worked out in it |
| Newest block of Zcash and of BNB Chain | ZecBlock and the nodes of BNB Chain, every 15 seconds | when it was read |
| ZEC on the bridge over a day | the supply of `zec.omft.near` at 13 blocks, two hours apart; the newest one again every minute | that it is everybody's, not ours |
| How long they took | `PAYMENTS` in `src/landing/facts.ts`, held against `evidence/` by a test | measured, on which days, and between wallets of our own |
| How fast the bridge takes shielded ZEC | the points of `spikes/06-shielded-deposit-survey`, imported and not copied | measured, on which days, from payments of others |

- A service that does not answer has its own sentence. Its last number stays, dimmed, with the time at which it was read. It is never shown as one of now.
- The public node of NEAR answers 60 questions of one address in a minute (seen on 2026-12-28). A day takes 28 of them. After a refusal the page asks again in 20 seconds.
- A receipt that nobody answered for is asked for again by its own session, and the head of the table says how many have no answer. One that a check refuses stays refused.
- A hidden page asks nobody, also when it was opened in the background. A number older than two minutes is no longer called live.
- A block that is too old for its chain is no answer: the service hangs behind.
- On the clear ground what everybody does is ink, and gold is a payment of ours, as an area with a dark edge. The end of a bar is cut like the two strokes. Every plot can be walked through with the arrow keys and has its numbers as a table.
- No numbers of users or of volume: there are four payments, and the page says whose they are.

### `/shops`

A page to read. It asks nobody, and its text stands in the document only and in no script (`Kept`). One gold button, "Try the example shop", leads to `/demo/shop`. "For shops" stands in the last line of every foot, and among the links beside a payment.

- The picture at the top shows the button before and after the payment (`src/shops/Pictured.tsx`). It is drawn and says so, because the page runs no button and has to show one without a script; a test compares its words and marks with the source of the button.
- The commands and the code in the three steps are those of `docs/CHECKOUT.md`, to the letter (`src/shops/snippets.ts`); a test compares them.
- The two files are downloaded from this site, as `/checkout/payee-only-button.js` and `/checkout/payee-only-server.js`. The page names the SHA-256 of each, worked out from the built package while the site is built (`scripts/checkout-files.ts`, `__CHECKOUT__`). A shop serves both from its own site and loads nothing from here while it sells.
- "Your part" says what the button does not do: ship only on the answer of `readPayment`, settle what has arrived, refund. There it also says that the contract is not audited, and what is public.

### `/demo/shop`

The shop is invented and says so in its own head. It has colours of its own (`src/styles/shop.css`, which no other file may use) and the fonts of the system, so that one sees the button on somebody else's page. The button is the built file of `packages/checkout`, with `check` in place of an address. Beside the shop, "Behind the counter" shows the four things that a shop's server does.

| State of the button | Behind the counter | What the shop offers |
|---|---|---|
| no order yet, so no button | four times "Waiting" | **Order the print**, off until the simulation is there. When the browser keeps nothing: that no order could be made |
| `checking`, `ready`, `opened` | the request is stored with the order | the button alone |
| `part` | "Only a part has arrived", and that the shop ships nothing for it | "Your part payment has come. Write to us." No new order: that would be a second payment |
| `arrived` | the money is there, and the settle is under way. The shop sends it by itself a moment later | the button alone |
| `paid`, `overpaid` | all four done | "Thank you. Here a real shop ships your print.", and **Order another one**. Not before the button says that it is paid |
| `expired` | "Time is over", and that money which comes now still goes to the shop | **Make a new order** |
| `unread` | "Not known": the nodes do not answer, and the shop ships nothing on that | the button alone, with its "Check again" |
| `unreachable` | as at `ready` | the same |

- It ships once, and only on `paid` or `overpaid` as the contract says it. An order that was shipped before the page was loaded has no button any more: there is nothing left to ask.
- The page plays the server too, so it knows at once what the button would ask for later. Whenever the two differ it tells the button to ask (`refresh()`).
- After the press on "Order the print" the focus goes to the title of the order, and the payment is scrolled into the window: on a phone it would stand under the edge. What comes by itself takes no focus: the button says it in its own live region.
- No address is shown on this page. The payment page shows those of a simulated request short only, as always.
- The order is kept as `payeeonly.sim.v1.shop`: its number, its link, and when it was shipped.

### What everyone can see

The band under a sheet, on `/pay` and `/r`. It takes the facts of `publicFactsOf` or of a receipt (`docs/SESSION.md` 5.8). What is public follows from what happened, never from whether this page could read it.

| Cell | `no` | `yes` | `yes` with null | `maybe` |
|---|---|---|---|---|
| Time, ZEC sent | once sent | 0.0692 ZEC, and the time of its block | Public, not read on this page | Maybe public already |
| Refund address | once sent | the address, short | the same | the same |
| USDT arrived | once it arrived | 48.50 USDT, and the time | the same | the same |
| Payee | once settled | the address, short | the same | the same |

- "Public, not read on this page" stands only where the amount or the address is null. A time that is null is left out: on `/pay` the USDT never has one.
- The title is "Everyone will see" until the wallet is asked, or the payer says that another one has sent it, then "Everyone can see"; after a decline it is "Everyone will see" again. The count takes only `yes`.
- Before the payment the cell of the refund address names it: "t1bpkH…mucu, once sent". Whoever sees the deposit on Zcash can ask the route's public record for the refund address, the amount and the address of the request. The page says so in one sentence at the quote, and never that the refund address is used only when a payment fails.
- A request that was paid from elsewhere (`ALREADY_PAID`, `pay: idle`): the first two cells say "In the payer's receipt", and "In the receipt" when the payer has said here that another wallet sent it. While `other` is open the cell of the refund address says "chosen by that wallet".
- On `/r` a refund address can be a shielded one that another wallet chose. It stands there short like every address, with "a shielded address that the wallet chose" under it.
- `/new` has the sentence "Everyone can see: nothing yet. This request is written on no chain." instead. `/requests` shows what BNB Chain says about a request, USDT and payee, and that time, ZEC and refund address are in the payer's receipt.
- Next to it, on `/pay`: "Stays shielded: Balance, Shielded history, Shielded address. This page never sends, stores or shows them." Without "Shielded address" when the payment comes from another wallet, or was made from elsewhere: such a wallet can name a shielded address for refunds, and the public record shows it.

### The five steps

A payment is five events. While the stage of `track` is one of them, that one has happened and the next is under way. The time of the first is `pay.sentAt`, that of the others `track.since`, the moment at which this page saw it. An event without a time, because it was over before or nobody named it, stands there with "Done".

| Stage | Before | Under way, once the one before has happened | Happened | At the head of the sheet |
|---|---|---|---|---|
| `sent` | | (the wallet has the request, no steps yet) | Sent from the wallet | Sent |
| `seen` | Seen on Zcash | Looking for it on Zcash | Seen on Zcash | Seen on Zcash |
| `converting` | Taken by the route | Waiting for the route | Taken by the route | Converting |
| `delivered` | Arrived on BNB Chain | The route converts it to USDT | Arrived on BNB Chain | Arrived |
| `settled` | Settled to the payee | Waits to be settled (half full ring: a person has to press) | Settled to the payee | Settled |

`refunded` and `failed` end the list at "Arrived on BNB Chain", `short` at "Taken by the route", with the mark of a refusal. The word at the head is "Refunded", "Failed" or "Too little ZEC".

## 4. Rules for every screen

- A press counts once: the second of a double click and a key that is held do nothing.
- One main action. It keeps its place and its size through every state; the text around it changes.
- Gold is the main action that moves this payment on: Create the request, Connect Noir Wallet, Pay from shielded ZEC, Pay 0.0701 ZEC, Ask the wallet anyway, Copy the receipt link, Settle to the payee, Check the receipt. So is the way on where a page has nothing to act on yet: Get Noir Wallet, Copy the link, Request a payment, What this is, Take the example receipt, Fill the list with examples. At most one on a screen. A main action that only tries again or leads back is ivory on the plane of a field (`ink`): Try again, Give this payment up, Back to the amount. Every other button is an outline or plain. An error is never gold.
- In the picture (`src/path`) light is what was verified. It stops at the first gate that has not passed, it leaves the pool only once a Zcash source (on `/pay`: the wallet) has said so, and nothing is lit on BNB Chain before the USDT is there. A gate that passed behind that point is gold by itself, without light between. On the landing page the gate beside the amount (`src/landing/CentGate.tsx`) is a still drawing that styles move: it shuts only when a check has refused the changed receipt, and carries the name of that check. An amount that nothing was paid for stands there hollow.
- The picture of the payment (`src/path`) shows what the page knows and nothing more: a gate opens when its check has passed or its step has happened. Its gates have the order of the picture, and the table of the six checks has the same order (`CHECK_GATES`). It is hidden from a screen reader, which hears one sentence instead.
- One thing, one word, on every page: the lists of section 3.
- No layout shift: a value that is being read has its final width and height from the start. The route sends amounts with eight decimals, so 0.06920417 ZEC has to fit wherever 0.0692 ZEC does, from a window of 340 pixels on.
- Every amount says its currency. Every time says its zone: "12:00 UTC" in the steps, with its day once that is another one, and "5 Jan 2027, 12:00 UTC" everywhere else. Every address is shown shortened with the whole one on request, except where a person must compare it: there it is whole, in groups.
- Text that came with a link (the reference) is shown in the machine voice, never as a link or as markup.
- "Not audited" and the state of the deployment stand where somebody commits money: at the main action of `/new` and `/pay`, once (`Standing`, section 8). Whoever only arrives learns the state of the deployment in one line: under the ways in on `/`, on the empty `/requests`, and at the example of `/r`.
- Colour is never the only carrier of a state. Keyboard path and focus are visible. A state change is announced once in a polite live region, in the word at the head of the sheet; a clock is not announced. The wallet step moves the focus to its text and brings it to the top of the window.
- Only the first scene of the landing page moves by itself (`src/landing/stage/stage.ts`). It has a button that stops it, and it stands out of sight and under the film. It draws its points at most every 30 ms, and a device that needs longer than 17 ms for one picture gets a flow that stands. In the app a picture moves only when the payment does.
- The stage is text in the document, and a canvas behind it. The style sheet (`src/styles/stage.css`) owns every composition; the script reads where its anchors are and draws between them, as a function of how far the page is scrolled and of nothing else, but for the points that flow in the first scene. So the same place gives the same picture, a jump is no movement, and the page scrolls as every page does. What is drawn keeps clear of every line of text.
- Who gets the moving page: a window at least 320 px wide and 560 px high that is 60rem wide or upright, without the wish for less motion, with a graphics unit. The sizes are in rem, so whoever has larger letters in the browser is counted with a smaller window. Everybody else, and paper, has the still one: the same scenes one under the other, whole, with still pictures of the same world (`public/stills`). The moving page loads none of them, and the still page needs no script. When the file of the stage comes later than three seconds and somebody already reads the third or fourth scene, that visitor keeps the still page until those scenes are out of the window.
- The two pages and every width have other heights, so the stage keeps the place of the reader (`src/landing/stage/place.ts`): the same line stands at the same height after a phone was turned, a window made smaller and large again, paper, a reload and the way back.
- With forced colours the texts have the colours of the system and a plate behind them, and the picture keeps its own.
- On a phone and on an upright tablet the edge halts where it cuts no control of the head. A name on a gate is there only when its letters are nine pixels high.
- Reduced motion: nothing moves, every end state is reached at once.
- On paper: a receipt is one page, on A4 also without margins and on Letter, and at most two across; black on white, with every address and the Zcash transaction id whole, and without buttons. What is only for the screen ("Try to cheat", what is folded, what this browser computed besides, the navigation) is not printed.
- Texts: `docs/SESSION.md` section 10.

## 5. Build and delivery

| Topic | Decision |
|---|---|
| Stack | React 19 and Vite 8, TypeScript, Tailwind v4 with our own tokens only (`--color-*: initial` and the same for type, radius, shadow). Motion is CSS. Dialogs, popovers and folded parts are the browser's own elements. The few drawings are our own, `uqr` makes the code, the fonts are self-hosted. No component library, no icon library, no motion library, no toasts: nothing in the direction needs one. A library enters only with a use on a screen |
| Bundles | One entry per page. The picture of the stage is a file of its own (12 kB, with every measure of it: `scripts/build.ts`) that the landing page asks for after its first paint: nothing jumps when it comes, and without it the page stays the still one. At most 120 kB of JavaScript (gzip) before the first press on the landing page and 233 kB in total (the example on that page is the whole receipt check, which is loaded only when somebody presses; the curve that says who signed something is left out there, because nothing on that page is signed); at most 220 kB on any other real page, and 253 in total on `/pay`: after the press on "Find the receipt" it loads the check of a receipt with a copy of our packages of its own (`scripts/build.ts`), so that the first load does not carry a part of it. The views for another wallet come after the first load as well (`src/pay/otherParts.ts`), as soon as that way is open, and the code of the address only where it is shown; at most 270 kB, 275 in total, on a page of the simulation, which also holds the simulated wallet, route and chains. `/shops` loads at most 80 kB and `/demo/shop` 195, 240 in total: what makes and settles its order comes with the first press. Two parts of viem that no page uses are left out of every build, 7 kB: the code for a call to a contract that is not deployed yet, and the way to a helper outside the chain, which the policy refuses; our clients say `ccipRead: false`. Styles: 24 kB at most, the same sheet for every page, and 33 on the landing page, whose scenes have a sheet of their own (`src/styles/home.css`). Of the real pages only `/pay` holds the wallet adapter. The simulation is in `/demo/*` and, loaded at the first press, in the landing page; it runs the real adapter against a simulated wallet, and the policy keeps it from asking anyone. The pages of the simulation are built together, every real page by itself (since 2026-12-31: a page then holds no code that only another one uses): so the code of a page does not even name a service that it may not ask. React alone is 68 kB |
| Static HTML | Every document is rendered at build time, so that the first paint needs no script. A page with a session is rendered in its neutral state: the frame, and places of the final size where values will stand. Classes only, no `style` prop: the policy refuses a `style` attribute in a document, and hydration does not put it back. A `style` prop set after hydration works |
| Without its script | A page with a session says so in a `<noscript>` line, and when its script has not started after ten seconds, in a line that asks for a reload (`src/ground/late.css`). Before `start()` nothing changes gradually: Chrome would fade out over the first picture what is hidden from the start. When the code of a page fails, a screen without any part of the kit stands in its place; on `/pay` it says to look at the wallet's activity before paying again |
| Translation | A browser may not translate a page that shows a session (`translate="no"`): a translation puts its own elements in place of the texts, React goes on changing the old ones, and the page would name an old amount. Every other page may be translated; the example on `/` carries the mark itself |
| Between pages | A cross-document fade where the browser has it; nothing depends on it. A page on the clear ground takes no part in it: between two grounds it would show a mixture, so there the change is a cut. `/` stands on both grounds and takes no part either. Its one rule stands in a style element of the document, allowed by its SHA-256, because Chrome looks for it before it has read a style sheet |
| Content security policy | In every document as a meta element, and as a header where the host allows it: `default-src 'none'`; scripts, styles, fonts, images and the film from the own origin only, and the one style element above; `base-uri 'none'`, `form-action 'none'`, `require-trusted-types-for 'script'`, `trusted-types 'none'`, `frame-ancestors 'none'` (header only); and `connect-src` for each page only what it asks (below). A wallet injected the way the public source of Noir Wallet 2.3.0 does it works under this policy (`spikes/07-csp-and-wallet-injection`); the store build is looked at in the owner's test |
| The film | "Watch demo" stands in the head of every page but `/pay` and `/demo/pay`: nothing stands beside a payment. A press opens the film of the app over the page, in the browser's own dialog (`src/film`). The film lies on this site (`public/film.mp4`, 17 MB, H.264, 1600 by 900, with its table at the front) and is not embedded from another one, so nobody else learns who watches it, and nothing of it is loaded before the press. Without a script the button is a link to the file. The window says which parts run in the simulation. `drives/film.ts` drives it |
| The files for shops | `/checkout/payee-only-button.js` and `/checkout/payee-only-server.js` are the bytes that `packages/checkout` has built, so that package is built before the site (`pnpm build` in the root does both, in this order). They keep their names when they change, so a browser may keep them for five minutes only (`Cache-Control: public, max-age=300`) |
| Other headers | `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Permissions-Policy` without camera, microphone, location |
| Host | Any static host that serves `/pay` from `pay.html` at the root of a domain, sends the headers of the file `_headers`, and does not let a browser keep the answer for an unknown address. That answer gets only the general headers; its policy stands in the document, and it has no action to misuse. The choice, the account and the domain are the owner's. Since 2026-12-26 it is Vercel, which does not read `_headers`: `scripts/vercel.ts` packs the same rules in its form, and `scripts/check-live.ts` compares the public address with `dist/`, file by file and header by header |

Who may be asked, by page. The browser enforces it, and the terms page prints its table of services from the same record (`src/services.ts`):

| Page | `connect-src` |
|---|---|
| `/`, `/shops`, `/terms`, `/404`, `/demo/*` | `'none'`. "No network" in the simulation is therefore not a promise but a fact |
| `/new` | the four BNB Chain endpoints (`bnb`) |
| `/r` | those, two more nodes of BNB Chain (`nodes`), so that two operators can be compared, the route, ZecBlock, Blockchair, ChainSafe |
| `/requests` | the same as `/r`: a receipt that was found is checked like any other. Before the press on "Find the receipt" only `bnb` is asked |
| `/pay` | the same as `/r`, and the NEAR endpoint for the look at the bridge. The two more nodes (`nodes`) are asked only after a press on "Find the receipt" |
| `/live` | the same as `/r`, and the NEAR endpoint. It asks them as soon as it is opened |

## 6. Tests

- A page `/_states` in development builds only: every row of section 3 from fixed snapshots, for the design review, for axe and for screenshots at 390, 768 and 1440. Each package exports its own from `src/<package>/states.tsx`: `STATES: { name: string; element: ReactElement }[]`. `/_states` lists them, `/_states#<package>/<name>` shows one alone.
- For that, every page is two components (section 8, "A page").
- `drives/harness.ts` opens pages in Chrome and records what should not happen (console, policy, failed requests, other hosts). `drives/look.ts <page> [width …]` takes pictures of a page of the dev server; a long page comes in pieces of 8000 px.
- Drives with `playwright-core` over the simulated pages: request, payment, settle, receipt; every choice of the control panel; a reload in every state; two tabs; keyboard only; reduced motion.
- axe without a finding, and no layout shift. The goal for Lighthouse on a production build, median of three: at least 95 for performance on mobile, 100 for the rest. It has not been run since the redesign.
- What was run last, with every result and what nobody has tried: [QA_REPORT.md](QA_REPORT.md).
- A check that the landing page makes no request to another host, and that the built files hold no address of this computer and no forbidden word.

## 7. Work packages

| # | Package | Files | Needs |
|---|---|---|---|
| W1a | Ground: build, static HTML, policy, test server, session hooks, formats (section 8) | `apps/web/{vite.config.ts,vitest.config.ts,scripts,drives,test/ground}`, `src/{pages.ts,services.ts,render.tsx,entries,ground}` | the skeleton |
| W1b | Kit: tokens, fonts, the parts of section 9, the page `/_kit` | `src/kit`, `src/styles`, `src/entries/kit.tsx`, `public`, `test/kit` | the skeleton |
| W1d | The picture of a payment: model, drawing, labels, stills | `src/path`, `test/path`, `drives/path.ts` | W1b |
| W1c | What two or more pages share (section 8, "Shared") | `src/shared`, `test/shared` | W1a, W1b |
| W2 | Payee: `/new`, `/requests` | `src/payee` | W1 |
| W3 | Payer: `/pay` | `src/pay` | W1 |
| W4 | Receipt: `/r`, "Try to cheat" | `src/receipt` | W1 |
| W5 | Landing page and terms | `src/landing`, `src/terms`, `test/landing`, `drives/{landing,stage}.ts`, `public/stills` | W1 |
| W6 | Simulation: the band, the simulated wallet, the control panel, the examples | `src/demo`, `src/example` | W1 |
| W7 | Drives, axe, Lighthouse, then three reviews: a cold reader, money and states, texts | `apps/web/drives` | W2 to W6 |

W2 to W6 touch no file of each other. What two of them need goes into the kit, the ground or `src/shared`, by the orchestrator.

## 8. The ground

```
src/pages.ts        PAGES: name, path, title, description, simulated, services, indexed, live, ground. pathOf(name). No import: scripts, tests and pages read it
src/services.ts     SERVICES: the origins of every outside service. Policy and terms page name the same services; the words are those of docs/TERMS.md
src/render.tsx      render(name): the HTML inside #root, for the build
src/entries/*.tsx   one per page, a few lines: export const tree = <PayPage …/>; start(tree)
src/ground/
  page.ts           PageProps (below)
  start.tsx         start(tree): hydrates #root (or renders, in the dev server); does nothing outside a browser
  world.tsx         <World make>, useWorld(): ports, deployment, control of the simulation
  real.ts           realWorld(more): BNB Chain and this browser; the entry brings what its page asks besides (`receiptPorts`). worldWith(ports): a page whose ports come in one piece (`payPorts`)
  simulated.ts      simulatedWorld(): the simulation over the storage of this browser (/demo); simulatedWorld({ startsAt }): in memory, with a time of its own (landing page)
  lapse.ts          the clock of the simulation, whose timers can be moved on
  session.ts        useSession(create, key), useHash(), useNow(everyMs)
  format.ts         amounts, times, addresses (those of @payeeonly/session/format), durations, groups(), shownReference()
  copy.ts           copyText(text): Promise<boolean>
  announce.tsx      <Announcer/>, useAnnounce(text)
  failure.tsx       the error boundary, and what stands in place of a page that failed
  late.css          the lines for a page whose script does not start
  deployment.ts     DEPLOYMENT, DEPLOYED (from contracts/deployments/56.json, before that predicted.json, at build time)
  links.ts          every address the app links to, inside and outside; navigationOf(page). REPOSITORY is null until the repository is public
src/path/           <PaymentPath>: the picture of a payment, on a canvas; model.ts holds the scene, stills/ what stands there without a script
src/landing/stage/  the first four scenes of /. Stage.tsx: all of their text. index.ts: onStage(), which fetches stage.ts and ends it. edge.ts, world.ts, camera.ts, pool.ts, points.ts, signs.ts: pure, where everything is for a place of the page. inks.ts: the colours of both grounds. place.ts: where the reader is. pen.ts: WebGL. still.ts: the same world as SVG
src/example/        makeRequest, payRequest, settleRequests: examples made by the sessions over a simulated world
src/demo/world.ts   demoWorld(): simulatedWorld() with wallets that ask; useStage(): the stage they stand on, with what they ask now
scripts/
  pinned.ts         the deployment from contracts/deployments
  build.ts          client build, server build of render.tsx, documents, _headers, then check-dist; `--out <folder>/dist` for whoever builds next to others
  react-files.ts    which files of React every page shares
  document.ts       one document from a page, its HTML and its files
  policy.ts         policyOf(page), headersOf(page), headersFile()
  dev.ts            the plugin that serves the documents in the dev server, without policy
  serve.ts          dist/ on http://localhost:5175 with clean addresses and the headers
  vercel.ts         dist/ in the form that Vercel takes, into a folder outside the repository. There: `vercel deploy --prebuilt --prod`
  check-live.ts     compares a public address with dist/
  stills.ts         writes public/stills from the world, the camera and the tokens of today; a test says when that was forgotten
  checkout-files.ts the two files for shops: their addresses, their bytes, their checksums
  built.ts          the built site as the checks read it: files, tags, the modules a page can load
  check-dist.ts     the rules below
drives/
  harness.ts        devSite(), distSite(folder?), inChrome(), shot(); VITE_CACHE=<folder> for whoever drives next to others
  look.ts           pictures of a page
  shop.ts           /shops and /demo/shop: the walk over both tabs with a mouse, a finger and the keyboard, what goes wrong, without a script, every state of the button
  live.ts           /live with the real services, at every width, with a finger and with the keyboard
  landing.ts        / below the stage: the example, one cent more, what shifts, what it weighs
  stage.ts          the first four scenes at fifteen sizes, moving and still: the edge and the text, larger letters, wheel, keys, focus, pause, the place of the reader after another size, paper and a reload, every way to fail, pictures a second
  ground.ts, kit.ts what holds for every page, and for every part; path.ts for the picture
  demo.ts, payee.ts, pay.ts, receipt.ts, shared.ts   the pages by their states; flow.ts the whole simulation from page to page; film.ts the film
  part.ts           what these have in common: one part for each run, and its options
  media.ts          public/share.jpg and the pictures of README.md (docs/media), from a finished build
```

```ts
/** `make` runs once per page load, after hydration. An error in it reaches the error boundary, or shows `failed` when the world is
 *  only a part of its page. Another `key` tries again. */
function World(props: { make: () => WorldValue | Promise<WorldValue>; failed?: ReactNode; children: ReactNode }): ReactNode;
/** Null in the static HTML and in the first render; from then on the one world of this page load. */
function useWorld(): { ports: Ports; deployment: Deployment; control: SimulationControl | null } | null;
/** Creates the session after hydration, starts it, stops it when `key` changes or the page goes. Null until then. */
function useSession<S, T extends Session<S>>(create: (() => T & Session<S>) | null, key: string): { session: T; snapshot: S } | null;
/** location.hash, followed by hashchange. Null in the static HTML and in the first render. */
function useHash(): string | null;
/** The clock of the ports, looked at every so often while the page is visible: the simulation has a time of its own. Null before the world is there. */
function useNow(everyMs: number): number | null;

function usdt(v: bigint): string;                 // 48500000000000000000n: "48.50"; at least 2 decimals, never rounded
function zec(text: string): string;               // "0.06920000": "0.0692"; the value stays the same
function inUsdt(v: bigint): string;               // "48.50 USDT"
function inZec(zat: bigint): string;              // "0.0692 ZEC"
function day(ms: number): string;                 // "5 Jan 2027"
function clock(ms: number): string;               // "12:00 UTC"
function moment(ms: number): string;              // "5 Jan 2027, 12:00 UTC"
function span(ms: number): string;                // "8 minutes", "1 hour 5 minutes", "2 days"
function shortHex(text: string): string;          // "0xb0Ea…829d", "t1bpkH…mucu"
function groups(text: string): string[];          // ["0xb0Ea", "289C", …], to compare by eye
```

**A page** is two components. `<Name>Page.tsx` owns the world, the address and the session. `<Name>Screen.tsx` takes a snapshot and the actions and starts nothing by itself, so that `/_states` can show it in any state. The page takes three props:

```ts
interface PageProps {
  name: PageName;       // which document this is: navigation, title, simulated or not
  band?: ReactNode;     // the band of the simulation, over the head
  beside?: ReactNode;   // what a simulated page shows next to the sheet: the simulated wallet, the control panel
  offer?: ReactNode;    // what a simulated page offers while this one is empty: an example, a list to fill
}
```

Three real entries hand in a loader besides, so that its code stays out of the first load and out of the simulation: `/requests` and `/pay` the finder with its ports (`finder`), `/r` the proof of a block (`loadProof`).

The entry of `/demo/pay` gives the same `<PayPage>` a simulated world, the band and the simulated wallet. A page does not ask whether it is a demo. It looks at `snapshot.simulated` only where a hash would become a link, for the reference, for `Standing`, and for the tab in which a link opens. It puts `beside` at the end of its left column on `/new` and `/pay`, under the sheet of the open request on `/requests`, and between the sheet and "Try to cheat" on `/r`.

**Shared** (`src/shared`): what two or more pages need and what must be the same on all of them.

| Part | What it is | Used by |
|---|---|---|
| `PageFrame` | The kit's `Frame` with the navigation and the foot of a page, from its name | every page |
| `aroundOf(name)` | What stands in the head besides the navigation: "Watch demo", the way to the simulation, and in the menu of a narrow window the source code | every page but `/pay` and `/demo/pay`, which do not load it |
| `Foot` | Four lists of links and the strokes; five links beside a payment. Only the build and the dev server hold its code: the page keeps what the build wrote (`Kept.tsx`) | `PageFrame` |
| `Standing` | The sentence about the contracts: not on BNB Chain yet and the way to the simulation (`DEPLOYED` is null), or not audited. Nothing in a simulated world. Left out on `/pay` where the reason is `NO_FACTORY`, which says the same | `/new`, `/pay`, the empty `/requests` |
| `Everyone` | The band of section 3 from `PublicFacts` | `/pay`, `/r`, `/` |
| `stepsOf`, `headOf` | The five steps and the word at the head of the sheet, from the `sent` view of `pay` | `/pay`, `/` |
| `SixChecks` | The checks of a receipt, running or done, with what this browser computed (`block`) and with the exact words folded | `/r`, `/` |
| `Settle` | From the snapshot and the actions of a settle session, and the requests it is for: what the body says and what stands in the place of the main action, in every row of "Settling" (section 3) | `/requests`, `/r` |

- Time zone and month names are the module's own, not the browser's: the static HTML and the first render must agree.
- No `style` attribute in the static HTML, no inline script, and no inline style element but the one of section 5: the policy refuses them.
- `#root` carries the name of its page (`data-page`), so that a page that fails says what is true on this one.
- The dev server sends no policy, because Vite's client needs inline styles. Whatever is said about the policy is tested on the built pages.
- `build.ts` writes `/third-party.txt` with the licence of every package and font that is in the site (`scripts/notices.ts`); a package without a licence text stops the build, apart from the one exception named there.
- `check-dist.ts` fails the build when: that file is missing or does not name React, viem and the fonts; a page of `PAGES` has no document or another title, or a document stands there that is no page; a document stands on another ground than `PAGES` says; it has a class that no style sheet of it knows; a page loads too many styles, or those of the landing page; a document can be translated although it shows a session; a document has another policy than `policyOf`, or anything above it, or `_headers` says something else; an inline script, a `style` attribute, an `on…` attribute or an address of another host that would be loaded stands in a document or a style sheet; an address inside the site leads nowhere; the JavaScript of a page is over its budget; React is in two files; the wallet adapter is reachable from another real page than `/pay`, or the simulation from a page that is neither the landing page nor a demo page; an origin stands in the JavaScript of a page that neither its policy nor `links.ts` names (`/terms` may name every service, because it prints their table); a file under `/checkout` is not the one that `packages/checkout` has built, or `/shops` names another checksum; a path of this computer or a forbidden word of SPEC section 2 is in any file. An origin that the code puts together from pieces gets past this check; the policy refuses it then.

## 9. The kit

Look and motion: `docs/DESIGN_SYSTEM.md`. A part stands on the dark ground and, inside `data-ground="clear"`, on the clear one, without knowing which. The list of parts is `src/kit/index.ts` (and `code.tsx`, which `/pay` loads later), and `/_kit` shows each in every state, and each on both grounds. A part takes its words from the caller. The exceptions are words that belong to a part and would be repeated by every page: "Copied" and the sentence for copying by hand, "Copy the address", "Show the whole address", "Skip to content", "Menu", the name in the logo and "payee only" between the strokes.

| Part | What it is |
|---|---|
| `Frame` | Skip link, head with logo and navigation, main, foot, the band of the simulation. Takes the items of the navigation, `more` for the end of the menu of a narrow window, and the foot. The head stays in view while the page scrolls, except on the pages of a payment, in a window lower than 30rem, and under the band in a window narrower than 60rem |
| `Beside` | Two columns: text or a list at the left, the sheet at the right. In a narrow window the sheet stands first |
| `Sheet` | The sheet on its ground: title, mark or state, rows as children, the band under it |
| `Plain` | The same rows on the page itself, without a sheet around them: the terms beside the sheet that asks for something |
| `Row` | One row, parted from the next by a hairline |
| `Terms`, `Face` | The block with reference, amount, payee and expiry, the same in every view; the row the strokes run across, for any content. `crossed`: no, drawn, or being drawn |
| `Fields`, `Field` | Label, hint, problem, one input: text, amount, address, date and time. `fixed` turns it into text in the same place. What `onLeave` does waits until the press that took the focus is over, so a problem never moves the button away from under it |
| `Body` | The part of a sheet that changes with `view`. It keeps the focus inside, `takesFocus` gives it the focus, `room` gives it the height of the highest view |
| `Action` | The place of the main action: one button, or a sentence. Under it one line; a reason why the button is off stands in its place |
| `Band`, `NothingPublic` | The four public facts, each public (value) or not yet (when). One that becomes public while the page is open gathers out of points (`gather.ts`); the band of a request that nobody has paid |
| `Strokes` | The two strokes, for the logo and for a request |
| `Mark` | In the colour of the text; the tick in gold when it is this payment. waiting, now (turns: this page waits for an answer), partway (stands still: it waits for a person), done, refused, unknown |
| `Steps` | A list of steps with mark, word and time. The current one says its state in its own text, and the word of its mark is only heard |
| `Checks` | The checks of a receipt, one row each: mark, what, who was asked, the word. It unfolds to expected, found, what was computed here, and sources |
| `Button` | gold, ink, outline, text (section 4). As a link when it has an address. `busy` keeps the width, `off` says why, `offBy` names the text on the page that says it already |
| `Tick` | A checkbox with its sentence |
| `Tabs`, `TabPanel` | Two to four views, with the keyboard behaviour of the ARIA pattern |
| `Notice` | Mark, word, what happened, at most one action. `loud`: the word in the size of a title, for what loses money. For notes of the sessions |
| `Folded` | What most people do not need, behind its title. The browser's own element |
| `Machine`, `Address` | Text in the machine voice; an address, short with the whole one on request, or whole in groups. The copy button beside the whole one can be left out |
| `Amount` | Number and unit, tabular. Holds for eight decimals |
| `Copy` | The button that copies a text and says so in its place; shows the text to select when the browser refuses |
| `Code` | The QR code of a link, as one SVG path, with a text alternative |
| `Holding` | The place of a value that is being read, in its final size: it takes a value of the same length, or the part that will show it |
| `InPlace` | What changes, in a place that has the size of its longest text from the start, so nothing around it moves |
| `Link` | A link in a sentence, as easy to press as a button. `away` opens another site beside this one |
| `Facts` | A list of names and values: rows, columns, or one line |
| `Token` | The marks of ZEC, USDT and BNB Chain: our own simple drawings, in the colour of the text |

A reason under a button stays under about 45 characters where it can: a longer one takes a second line on a phone. `/_kit` and `/_states` exist in the dev server only.
