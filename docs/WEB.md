# The web app

Status: draft 3, 2026-12-23 (in line with `docs/SESSION.md` draft 4). Folder `apps/web`. How it looks, what things are called and how they move: `design/v2/DIRECTION.md`; everything here holds for any look. Logic and rules: `docs/SESSION.md`. Links, claims, compliance: `docs/SPEC.md`. If those two disagree with this file, they win; stop and report it.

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
| Stack | React 19 and Vite 8, TypeScript, Tailwind v4 with our own tokens only (`--color-*: initial` and the same for type, radius, shadow). Motion is CSS. Dialogs, popovers and folded parts are the browser's own elements. Lucide icons in one stroke width, `uqr` for the code, self-hosted fonts. No component library, no motion library, no toasts: nothing in `DIRECTION.md` needs one. A library enters only with a use on a screen |
| Bundles | One entry per page. At most 120 kB of JavaScript (gzip) before the first press on the landing page and 200 kB in total; at most 220 kB on any other page. The wallet adapter is in `/pay` only, the simulation in `/demo/*` and, loaded at the first press, in the landing page |
| Static HTML | Every document is rendered at build time, so that the first paint needs no script. A page with a session is rendered in its neutral state: the frame, and places of the final size where values will stand |
| Between pages | Cross-document view transitions where the browser has them; nothing depends on them |
| Content security policy | In every document as a meta element, and as a header where the host allows it: `default-src 'none'`; scripts, styles, fonts and images from the own origin only; `base-uri 'none'`, `form-action 'none'`, `require-trusted-types-for 'script'`, `trusted-types 'none'`, `frame-ancestors 'none'` (header only); and `connect-src` for each page only what it asks (below). A wallet injected the way the public source of Noir Wallet 2.3.0 does it works under this policy (`spikes/07-csp-and-wallet-injection`); the store build is looked at in the owner's test |
| Other headers | `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `Permissions-Policy` without camera, microphone, location |
| Host | Any static host that serves `/pay` from `pay.html`. The choice, the account and the domain are the owner's |

Who may be asked, by page. The browser enforces it, and the terms page prints its table of services from the same record (`src/services.ts`):

| Page | `connect-src` |
|---|---|
| `/`, `/terms`, `/404`, `/demo/*` | `'none'`. "No network" in the simulation is therefore not a promise but a fact |
| `/new`, `/requests` | the four BNB Chain endpoints |
| `/r` | those, the route, ZecBlock, Blockchair, ChainSafe |
| `/pay` | those, and the NEAR endpoint for the look at the bridge |

## 6. Tests

- A page `/_states` in development builds only: every row of section 3 from fixed snapshots, for the design review, for axe and for screenshots at 390, 768 and 1440.
- Drives with `playwright-core` over the simulated pages: request, payment, settle, receipt; every choice of the control panel; a reload in every state; two tabs; keyboard only; reduced motion.
- axe without a finding; Lighthouse on a production build, median of three: at least 95 for performance on mobile, 100 for the rest; no layout shift.
- A check that the landing page makes no request to another host, and that the built files hold no address of this computer and no forbidden word.

## 7. Work packages

| # | Package | Files | Needs |
|---|---|---|---|
| W1a | Ground: build, static HTML, policy, test server, session hooks, formats (section 8) | `apps/web/{vite.config.ts,scripts,test}`, `src/{pages.ts,services.ts,render.tsx,entries,ground}` | nothing |
| W1b | Kit: tokens, fonts, the parts of section 9, the page `/_kit` | `src/kit`, `src/styles` | the skeleton of W1a |
| W2 | Payee: `/new`, `/requests` | `src/payee` | W1 |
| W3 | Payer: `/pay` | `src/pay` | W1 |
| W4 | Receipt: `/r`, "Try to cheat" | `src/receipt` | W1 |
| W5 | Landing page and terms | `src/landing`, `src/terms` | W1 |
| W6 | Simulation: the band, the simulated wallet, the control panel | `src/demo` | W1 |
| W7 | Drives, axe, Lighthouse, then three reviews: a cold reader, money and states, texts | `apps/web/drives` | W2 to W6 |

W2 to W6 touch no file of each other. What two of them need goes into the kit or the ground, by the orchestrator.

## 8. The ground

```
src/pages.ts        PAGES: name, path, title, description, simulated, services, indexed. No import: scripts, tests and pages read it
src/services.ts     SERVICES: name, origins, who runs it, what it is asked, what it learns
src/render.tsx      render(name): the HTML inside #root, for the build
src/entries/*.tsx   one per page, a few lines: export const tree = <PayPage …/>; start(tree)
src/ground/
  start.tsx         start(tree): hydrates #root (or renders, in the dev server); does nothing outside a browser
  world.tsx         <World make>, useWorld(): ports, deployment, control of the simulation
  session.ts        useSession(create, key), useHash(), useNow(everyMs)
  format.ts         amounts, times, durations, addresses
  copy.ts           copyText(text): Promise<boolean>
  announce.tsx      <Announcer/>, useAnnounce(text)
  failure.tsx       the error boundary
  deployment.ts     DEPLOYMENT, DEPLOYED (from contracts/deployments/56.json, before that predicted.json, at build time)
  links.ts          every address the app links to, inside and outside
scripts/
  build.ts          client build, server build of render.tsx, documents, _headers, then check-dist
  document.ts       one document from a page, its HTML and its files
  policy.ts         policyOf(page), headersOf(page)
  dev.ts            the plugin that serves the documents in the dev server, without policy
  serve.ts          dist/ on http://localhost:5175 with clean addresses and the headers
  check-dist.ts     section 6
```

```ts
/** Null in the static HTML and in the first render; from then on the one world of this page load. */
function useWorld(): { ports: Ports; deployment: Deployment; control: SimulationControl | null } | null;
/** Creates the session after hydration, starts it, stops it when `key` changes or the page goes. Null until then. */
function useSession<S, T extends Session<S>>(create: (() => T) | null, key: string): { session: T; snapshot: S } | null;
/** location.hash, followed by hashchange. Null in the static HTML and in the first render. */
function useHash(): string | null;

function usdt(v: bigint): string;                 // 48500000000000000000n: "48.50"; at least 2 decimals, never rounded
function zec(text: string): string;               // "0.06920000": "0.0692"; the value stays the same
function day(ms: number): string;                 // "5 Jan 2027"
function clock(ms: number): string;               // "12:00 UTC"
function moment(ms: number): string;              // "5 Jan 2027, 12:00 UTC"
function span(ms: number): string;                // "8 minutes", "1 hour 5 minutes", "2 days"
function shortHex(text: string): string;          // "0xb0Ea…829d"
function groups(text: string): string[];          // ["0xb0Ea", "289C", …], to compare by eye
```

- Time zone and month names are the module's own, not the browser's: the static HTML and the first render must agree.
- No `style` attribute in the static HTML, no inline script and no inline style element: the policy refuses them.
- The dev server sends no policy, because Vite's client needs inline styles. Whatever is said about the policy is tested on the built pages.
- `check-dist.ts` fails the build when: a document has another policy than `policyOf`; an inline script, an inline style, a `style` attribute or an `on…` attribute stands in it; a file is linked that is not there; the JavaScript of a page is over its budget; the wallet adapter is reachable from another page than `/pay`, or the simulation from a page that is neither the landing page nor a demo page; an origin stands in the JavaScript of a page that neither its policy nor `links.ts` names; a path of this computer or a forbidden word of SPEC section 2 is in any file.

## 9. The kit

Look and motion: `design/v2/DIRECTION.md`. Every part takes its words from the caller and holds no text of its own, except accessible names.

| Part | What it is |
|---|---|
| `Frame` | Skip link, head with logo and navigation, main, foot. Takes the name of the page |
| `Sheet` | The sheet on its ground: title, mark or state, the block with reference, amount, payee and due, rows as children, the band. `crossed`: no, drawn, or being drawn |
| `Row` | One row of a sheet, parted by hairlines |
| `Band` | The four public facts; each is public (value) or not yet (when) |
| `Strokes` | The two strokes, for the logo and for a request |
| `Mark` | waiting, now, done, refused, unknown |
| `Steps` | A list of steps with mark, word and time |
| `Checks` | The six checks of a receipt: mark, what, expected, found, source |
| `Button` | ink, outline, text, public. As a link when it has an address. `busy` keeps the width |
| `Field` | Label, hint, problem, one input. Text, amount, address, date and time |
| `Tick` | A checkbox with its sentence |
| `Tabs` | Two to four views, with the keyboard behaviour of the ARIA pattern |
| `Notice` | Mark, sentence, at most one action. For notes of the sessions |
| `Machine`, `Address` | Text in the machine voice; an address, short with the whole one on request, or whole in groups |
| `Amount` | Number and unit, tabular |
| `Copy` | The button that copies a text and says so in its place; shows the text to select when the browser refuses |
| `Code` | The QR code of a link, as one SVG path, with a text alternative |
| `Holding` | The place of a value that is being read, in its final size |
| `Facts` | A list of names and values |

`/_kit` shows every part in every state, `/_states` every row of section 3 from fixed snapshots. Both exist in the dev server only.
