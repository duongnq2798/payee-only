# The web app

Status: draft 2, 2026-12-23 (in line with `docs/SESSION.md` draft 4). Folder `apps/web`. Built after the owner has picked a concept; this file holds everything that does not depend on the pick. Logic and rules: `docs/SESSION.md`. Links, claims, compliance: `docs/SPEC.md`. If they disagree with this file, they win; stop and report it.

A screen shows a snapshot of a session and calls its actions. It holds no rule of its own, and no number that `LIMITS` already holds.

## 1. Pages

Every page is a document of its own, built as `<name>.html`. There is no client-side router. Reasons: a static host serves every address without rewrite rules; the landing page loads nothing of the payment page; a reload always starts from the link and the storage, which is the case the sessions are tested for.

| Address | File | For | Session |
|---|---|---|---|
| `/` | `index.html` | Everybody: what it is, one real interaction, two ways in | none (computes an address with `@zecpay/core`) |
| `/new` | `new.html` | Payee: create a request, get the link | `checkDraft`, `createRequest`, `createBook` |
| `/requests` | `requests.html` | Payee: list, state, settle one or many, CSV | `createBook`, `createSettleSession` |
| `/pay#…` | `pay.html` | Payer | `createPaySession` |
| `/r#…` | `r.html` | Anyone with a receipt link; without one a field to paste it | `createReceiptSession`, `createSettleSession` |
| `/terms` | `terms.html` | Terms of use (SPEC section 8), limits, who sees what | none |
| `/demo/new`, `/demo/requests`, `/demo/pay#…`, `/demo/r#…` | `demo/*.html` | A judge or a visitor without a wallet | the same sessions over `createSimulation` |

- A page gives a session `location.hash`, not the whole address, so that a host that adds a slash does no harm. It listens to `hashchange` and starts a new session.
- Without a deployment on chain the real pages say so (`NO_FACTORY`); nothing is hidden and nothing is simulated in its place.
- The pinned deployment comes from `contracts/deployments/56.json`, before that from `predicted.json`, at build time.

## 2. The simulation

- `ports.page.origin` is `<origin>/demo`, so every link made there leads to `/demo/pay#…` and `/demo/r#…`.
- A band at the top of every simulated page: "Simulation. No wallet, no money, no network." It does not scroll away and cannot be closed. The page title starts with "Simulation:".
- A request made in the simulation carries the reference prefix `[simulation] `. The real payment page refuses a request with it: otherwise a link copied out of the demo would be a real request, payable with real money.
- The simulated wallet window is drawn by the page inside a frame that says "Simulated wallet". It does not imitate the look of Noir Wallet.
- A small control panel lets a judge choose what goes wrong (the price moves, the payer declines, the answer is lost, the bridge stands still, a refund). Each choice says in one line which rule it shows.
- Every snapshot says `simulated`. A screen shows the band from that field and not from the address, and makes no link of a hash there.

## 3. What each state shows

The words come from the notes of the sessions. "Main action" is the one button a person can press; everything else is a link.

### `/pay`

The terms are on the screen from the first moment, because they are in the link: amount, payee, reference, expiry. Below them:

| State | The payer sees | Main action |
|---|---|---|
| `link: refused` | Why the link is refused, and that a payee can send a new one. No terms | none |
| `chain: checking` | "Checking the request on BNB Chain" at the button's place, same height | none |
| `chain: unread` | What could not be read | Try again |
| `chain: blocked` | The reason. `ALREADY_PAID`: the state of the invoice, and the way to settle when money waits | none |
| `time: short` or `passed` | When it expired or expires, and why it is too late | none |
| no Noir Wallet, Chrome on a computer | The amount in USDT, the estimate in ZEC by the route's price list, what the wallet is | Get Noir Wallet |
| no Noir Wallet, any other browser or a phone | The same, and "Open this link in Chrome on a computer" | Copy the link (share sheet on a phone) |
| `wallet: found` | The notice of the last try, if any | Connect Noir Wallet |
| `wallet: connecting` | "Answer in the wallet window" | none |
| `wallet: wrong-network` | Which network is needed | Try again |
| connected | The refund address and the result of its history check; "Use another address of mine"; what everyone will see and what stays shielded; terms of use with one tick | Pay from shielded ZEC |
| `quote: asking` | The last amount greyed, or a placeholder of the same width | (waits) |
| `quote: shown` | "You send 0.0692 ZEC", "The payee receives exactly 48.50 USDT", the most it can cost, that the amount holds the route's fees and a margin of 1% whose unused part goes back to the refund address less a fee, the route's own time estimate | Pay from shielded ZEC |
| `quote: refused` | The reason; `too-small`: the smallest amount; `paused`: the link to the route's status page | Try again |
| `bridge: still` | The text of the view (for how long nothing was recorded, that a payment sent now could be stuck), the link to the route's status page, one tick "Pay all the same" (`acceptStill`). The amount stays readable | Pay from shielded ZEC, off until the tick |
| `bridge: unread` | One sentence in small type: the check could not be made. Nothing is blocked | unchanged |
| `pay: preparing` | The three short steps, the current one marked | none |
| `pay: ask-price` | Old and new amount side by side; "Not now" leaves without paying (`refreshQuote`) | Pay 0.0701 ZEC |
| `pay: ask-maximum` | That the wallet did not say whether the balance is enough; "Not now" as above | Ask the wallet anyway |
| `pay: other-tab` | That another tab is at the wallet | none |
| `pay: wallet` | Amount and deposit address in the form the wallet shows them, to compare; the time left of the approval window; `overdue`: what to look at in the wallet | none |
| `pay: unclear` | What is known; what public data says about this payment, who said it and when it was read last (`seen`); the way to the transaction id in the wallet; when the bridge stands still, that the payment cannot go on before it moves; below, folded: "The wallet did not send it" with three ticks, and why it is not possible yet (`giveUp.why`) | none, then "Try the payment again" |
| `pay: sent` | The steps with their times: Approved, Seen on Zcash, Converting, Delivered on BNB Chain, Settled to the payee; the receipt link from the first moment | Copy the receipt link |
| … `refunded`, `failed`, `short` | What the route says, where the ZEC goes, how long it can take, whom to ask | Pay again (`refunded`, `failed`: after `forget`) |
| `earlier` is there, next to any of these | That a payment the payer gave up went out after all, with its amount, transaction id and receipt link, and that the payee may be paid twice. It stands above the payment and cannot be closed | unchanged |
| blocker `WALLET_BUSY` | That the wallet still has an earlier request of this page | none |
| `storage` is set | The text, at the button's place. `STORAGE_COPY`: with the receipt link to copy | none |

`beforeunload` asks before the page is left while `pay.at` is `preparing` or `wallet`.

### `/new`

| State | The payee sees | Main action |
|---|---|---|
| empty | Four fields with their limits, the defaults filled in; the address of the request computed while they type | Create the request (says what is missing) |
| a field is wrong | The sentence next to the field, after it was left or after the press; never while typing the first characters | the same |
| the reference was tidied | The text as the payer will see it | the same |
| checking | "Checking the payee address on BNB Chain" | none |
| refused (`PAYEE_FLAGGED`, `NO_FACTORY`, `CHAIN_UNREAD`) | The reason | Try again for `CHAIN_UNREAD` |
| created | The link, the address, "what the payer will see" as a link, a QR code; `kept: false`: save the link now | Copy the link |

### `/requests`

Empty (what will stand here, one link to `/new`), reading, list, one entry unreadable, whole list unreadable (raw text to copy), offline. States of an entry: Open, Part of it came, Arrived, Paid, Overpaid, Expired (a mark next to the state, not a state). An entry shows when its state was read, and says so when a later reading failed. Settle: for one entry or all that wait; no EVM wallet, several wallets to choose from, wrong chain, preparing (can be left), at the wallet, confirming, done with one line per request, unclear with or without a transaction hash. The CSV file gets U+FEFF in front.

### `/r`

No link (paste field), refused link, checking (the six checks fill in the order in which the answers really come, with the source and the time each took), verdict with flags, "could not check" for a source that is down, still in progress (next look in … seconds), the state of the invoice next to the verdict, also when the route no longer keeps its record. "Try to cheat": change the amount in this receipt and check it again; the page runs the same checks on the changed receipt and shows which one refuses it.

## 4. Rules for every screen

- One main action. It keeps its place and its size through every state; the text around it changes.
- No layout shift: a value that is being read has its final width and height from the start.
- Every amount says its currency. Every time says its zone. Every address is shown shortened with the whole one on request, except where a person must compare it: there it is whole, in groups.
- Text that came with a link (the reference) is shown in the machine voice, never as a link or as markup.
- "Not audited" and the state of the deployment stand where somebody commits money: at the main action of `/new` and `/pay`.
- Colour is never the only carrier of a state. Keyboard path and focus are visible; a state change is announced once in a polite live region; the wallet step moves the focus to its text.
- Reduced motion: nothing moves, every end state is reached at once.
- Texts: `docs/SESSION.md` section 10.

## 5. Build and delivery

| Topic | Decision |
|---|---|
| Stack | React 19 and Vite, Tailwind v4 with the tokens of the picked concept only, Radix primitives where one is needed, Lucide, `motion`, self-hosted fonts. A library enters only with a use on a screen |
| Bundles | One entry per page. Landing page: at most 200 kB of JavaScript (gzip) in total. The wallet adapter loads on `/pay` only, the EVM wallet code on `/requests` and `/r` only |
| Static HTML | Landing page, terms and the frame of every other page are rendered at build time, so that the first paint needs no script |
| Between pages | Cross-document view transitions where the browser has them; nothing depends on them |
| Content security policy | In every document as a meta element, and as a header where the host allows it: `default-src 'none'`; scripts, styles, fonts and images from the own origin only; `connect-src` lists the services of `docs/SPEC.md` section 3 that a browser asks (route, ZecBlock, Blockchair, ChainSafe, the four BNB Chain endpoints, the NEAR endpoint) and nothing else; `base-uri 'none'`, `form-action 'none'`, `require-trusted-types-for 'script'`, `frame-ancestors 'none'` (header only). A wallet injected the way the public source of Noir Wallet 2.3.0 does it works under this policy (`spikes/07-csp-and-wallet-injection`); the store build is looked at in the owner's test |
| Other headers | `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `Permissions-Policy` without camera, microphone, location |
| Requests to others | None from the landing page and the terms. The other pages ask only the services of SPEC section 3; the terms page names each of them and what it learns |
| Host | Any static host that serves `/pay` from `pay.html`. The choice, the account and the domain are the owner's |

## 6. Tests

- A page `/_states` in development builds only: every row of section 3 from fixed snapshots, for the design review, for axe and for screenshots at 390, 768 and 1440.
- Drives with `playwright-core` over the simulated pages: request, payment, settle, receipt; every choice of the control panel; a reload in every state; two tabs; keyboard only; reduced motion.
- axe without a finding; Lighthouse on a production build, median of three: at least 95 for performance on mobile, 100 for the rest; no layout shift.
- A check that the landing page makes no request to another host, and that the built files hold no address of this computer and no forbidden word.

## 7. Work packages after the pick

| # | Package | Files | Needs |
|---|---|---|---|
| W1 | Ground: tokens, fonts, page frame, build, static HTML, test server with clean addresses, `/_states`, policy | `apps/web/{vite.config.ts,scripts,src/ground}` | pick |
| W2 | Payee: `/new`, `/requests` | `apps/web/src/payee` | W1 |
| W3 | Payer: `/pay` | `apps/web/src/pay` | W1 |
| W4 | Receipt: `/r`, "try to cheat" | `apps/web/src/receipt` | W1 |
| W5 | Landing page and terms | `apps/web/src/landing`, `src/terms` | W1 |
| W6 | Simulation frame, simulated wallet window, control panel | `apps/web/src/demo` | W1 |
| W7 | Drives, axe, Lighthouse, then three reviews: a cold reader, money and states, texts | `apps/web/tests` | W2 to W6 |
