# Architecture

How Payee Only is built, and why. The exact rules are in [SPEC.md](SPEC.md); this page is the way in.

The pictures use one language. A gold line is the payment, and it is public. A white line is a call or a step, a dashed line only reads. A solid box is ours, a lighter one is ours on the chain, a dashed box is somebody else's and used as it is.

- [The whole system](#the-whole-system)
- [One payment](#one-payment)
- [Data flow](#data-flow)
- [Checking a receipt](#checking-a-receipt)
- [Modules](#modules)
- [Contracts](#contracts)
- [Deployment](#deployment)
- [Why it is built like this](#why-it-is-built-like-this)

## The whole system

![Four pages in the browser stand on two packages. The app asks Noir Wallet once per payment, asks the route for price and status, and reads both chains and the state of the ZEC bridge from public services. The payment goes over Zcash and the route to the address of the request on BNB Chain, and from there to the payee.](diagrams/system-architecture.svg)

Two parts are ours: static pages and two contracts. Everything between them belongs to others.

| Part | Whose | What it does |
|---|---|---|
| Pages, `apps/web` | Ours | Four pages for a request: ask, pay, settle, check. No server behind them |
| Noir Wallet | The payer's | Holds the shielded ZEC, asks the payer, sends |
| The route | NEAR Intents, 1Click API | Gives a one-time Zcash address, takes the ZEC, delivers exact USDT |
| `InvoiceFactory`, `InvoiceVault` | Ours, on BNB Chain | Compute an address from terms, move what arrives there to the payee, keep the record |
| Public services | Others | Say what is on Zcash and BNB Chain, and whether the ZEC bridge moves. Never asked to do anything |

## One payment

![Sequence of one payment, from opening the link to settling](diagrams/sequence-diagram.svg)

The order matters more than the calls:

1. **Look.** The page decodes the link, computes the address again, asks BNB Chain whether the request is still open and reads the price list of the route. After the wallet is connected and the payer has accepted the terms of use, it looks up the public history of the refund address and shows a price without obligation.
2. **Check.** After the press on Pay it takes a real price, which carries the one-time address. The answer has to carry the signature of the route; without it the wallet is not asked. The page asks again above 2% more and refuses above 10%. It also asks when the price is more than 5% above the median of three pools on BNB Chain, because the route can only be compared with itself otherwise. It looks whether the bridge that credits ZEC moves, lets only one tab go on, and reads BNB Chain once more, at two nodes of different operators: a request that has been paid meanwhile, by the word of either, is not paid again.
3. **Write down.** The attempt is stored in the browser and read back. If that fails, the wallet is not asked.
4. **Ask once.** The wallet gets one call for one address, always with `fundingSource: 'shielded'`.
5. **Follow.** The page reads route and BNB Chain every 15 seconds and Zcash every 30. It can be closed; the record is found again.

If the wallet gives no clear answer within 6 minutes, the payment counts as unclear, not as failed. The request stays locked until it is known what happened, or until the payer says after a wait that nothing was sent. The one case in which the same address may be asked for again is a clear "declined" from the wallet.

When the route cannot deliver, it sends the ZEC to the payer's refund address itself. The app never sends a refund and holds no key that could.

## Data flow

![What is computed in the browser, what is handed to one party, and what becomes public](diagrams/data-flow.svg)

- **The terms never reach a server of ours.** They stand behind the `#` of the link, and a browser does not send that part.
- **The reference stays off the chain.** The contract sees `keccak256(salt, reference)`. With the random salt, nobody can guess "Server rent, January" and confirm it.
- **The refund address is public, and the app checks it first.** It is a transparent address of the payer, and the route's status links it to the payment for everyone who knows the one-time address. That is why the app looks at its history before the payment and says what it finds.
- **The two ends can be put together.** NEAR's public records lead from the address on BNB Chain to the Zcash transaction and the refund address, and amount and time alone are usually enough. What stays hidden is which shielded funds paid.
- **The middle is not public.** Since 27 October 2026 the route settles every swap on a part of NEAR without public access. What goes in and what comes out can be read, the steps between cannot. That this ZEC paid for this USDT is said by the route alone, and the receipt says so.
- **Who holds the link knows the request.** Pay link and receipt link both carry the full terms. Send them like a bill.

What each service learns is listed in the [terms of use](TERMS.md#8-what-is-public-and-what-we-store).

## Checking a receipt

![Six checks against the reader's own computation, three Zcash services, the route and BNB Chain, and the verdicts](diagrams/receipt-checks.svg)

`verifyReceipt` in `packages/core` is one function, used by the web page and by the command line. It takes the link and the sources to ask, and never reads the clock.

| Check | Passes when |
|---|---|
| Terms and address | The link is well formed and its terms give a valid address. Asks nobody |
| The route's record | It names this deposit, this address, this amount |
| First and second Zcash source | The transaction is mined, has no transparent input and pays the one-time address, said by two services with different operators |
| USDT arrived | The transfers that the route names reached the address in full before the expiry |
| Settled to the payee | The contract's own record covers the amount |

What passes on BNB Chain was said by two nodes of different operators, or the check says that only one answered. The browser recomputes the id of the Zcash transaction from its bytes where a service gives them. After the verdict the receipt page also checks one block: that it holds the transaction, and that its merkle root, proof of work and Equihash solution are right. That is one block and no full node, and it never changes a verdict.

A payee need not wait for the link. "Find the receipt" asks a public index which payments may belong to the request, and every one that it names goes through the same six checks.

Three Zcash services are asked at once; two that agree are enough for the best verdict. If only one answers, the verdict says "seen by one Zcash source only". If one contradicts, the verdict is "Not verifiable".

A changed receipt still passes the first check, because changed terms are also valid terms. It fails at the route's record: that one names the real address and the real amount.

## Modules

![Which module imports which](diagrams/component-architecture.svg)

- **`packages/core`** computes and reads. It imports nothing else of ours, runs in the browser and in Node, and takes every source as a parameter.
- **`packages/session`** decides. Its logic sees the outside only through one interface, [`Ports`](../packages/session/src/ports.ts): wallet, route, both chains, storage, tab locks, clock.
- **Two sets of ports.** `src/browser` connects the real services, `src/sim` a simulation in memory. The simulation replaces only the far side: the real wallet adapter, route client and chain reader run on top of it. So what you see in the demo is the code that runs in a real payment.
- **`apps/web`** has the screens, and nothing in them decides about money.

Not drawn, to keep the picture readable: the web app and the example sale also import `core` directly, and the page that runs the example sale borrows a few source files from `apps/gate`.

The contracts share no code with TypeScript. Tests hold them together: the ABI in `core` is compared with the compiled one, and ids and addresses are computed again from vectors that the Solidity code wrote.

## Contracts

| Function of `InvoiceFactory` | Who | What |
|---|---|---|
| `settle(terms)` | Anyone | Moves the whole balance of the request's token to the payee and adds it to the record |
| `recover(terms, asset)` | Anyone | Moves any other ERC-20 token, or BNB, at that address to the payee. The record does not change |
| `invoices(id)` | Anyone, read | Amount paid, first and last block, number of settlements |
| `statusOf(terms)` | Anyone, read | None, Partial, Paid or Overpaid, and what still waits |
| `invoiceId(terms)`, `vaultOf(terms)` | Anyone, read | The id and the address |

The address exists before any code does. The route can deliver to it at once; the first `settle` deploys a minimal clone of `InvoiceVault` there and empties it in the same transaction. Only the factory can call the clone's `sweep`, and the factory always names the payee. The money never passes through the factory.

The expiry is part of the terms but is not enforced on chain: money that arrives late still reaches the payee, and the receipt says "Paid after the expiry".

A first settle used 135,857 gas on a fork of BNB Chain, a repeated one 60,194. Design notes, known limits and all measurements: [contracts/README.md](../contracts/README.md).

## Deployment

![From source to what runs: contracts once, the web app each time, and whom each page may talk to](diagrams/deployment-architecture.svg)

- **Contracts, once.** The address follows from the compiled code, so it was known and tested before the deployment. The person who runs the project signed the deployment in a wallet, which gives that wallet no rights; afterwards the code on the chain was compared with the build.
- **Web app.** The build reads the pinned address from `contracts/deployments/`, renders fourteen pages, and stops if one of 17 rules is broken. A script packs the files for the static host. Another one compares the public site with the build, byte by byte and header by header.
- **Each page has its own policy.** The start page, the page for shops, the terms and the simulation may connect to nobody. The page that makes a request may reach BNB Chain only. The payee's list and the receipt may also reach the route, the Zcash services and two more nodes of BNB Chain; the pay page the route, the Zcash services and one NEAR node; the page with live data all of them.

## Why it is built like this

| Decision | Reason | Price |
|---|---|---|
| No server | Nothing to hack, to seize or to pay for; nobody has to trust us with terms | Who loses the link loses the request. No list across devices, no e-mails |
| An address for each request | The payment itself says which request it belongs to | Somebody has to settle, for a small fee in BNB |
| Contracts without owner | Nobody can take or redirect money, not even us | A mistake cannot be repaired, only replaced by a new factory. Hence the limit of 500 USDT |
| A public route instead of a bridge of our own | It takes native ZEC today and delivers exact amounts | A third party can delay, hold or refuse |
| Several sources for a receipt | No single service can make a wrong receipt look right about Zcash | More services learn that somebody looked |
| A simulation over the real code | Anyone can try the whole path, and tests can break every part of it | More code than a mock-up |
