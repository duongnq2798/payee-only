# Evidence of the first two real payments

Both on mainnet, 1.50 USDT each, paid from shielded ZEC in Noir Wallet, between our own wallets. The verifier says "Paid on time from shielded funds" for both.

| Date (UTC) | From shielded ZEC | On chain | Result of the check |
|---|---|---|---|
| 25 Dec 2026 | 0.00190857 | [sent](https://zecblock.com/tx/1c3a19d85e732362ff1912e3983bdeea2cf64de75d8cd0257e4d3dcfb608f86b) · [delivered](https://bscscan.com/tx/0xb3ba287b241ed8c932e78b977a3d05f5822dceef5621d27bb2a8ea31ff8698a3) · [settled](https://bscscan.com/tx/0x5b52d1e2cd44dc6ec7a6076921eca4b94859dba88b5823c03672d820bb31a5dd) | [verify-1c3a19d8….json](verify-1c3a19d85e732362ff1912e3983bdeea2cf64de75d8cd0257e4d3dcfb608f86b.json) |
| 26 Dec 2026 | 0.00187803 | [sent](https://zecblock.com/tx/f1fb86d47f3d7315eba59b09a46107696ad57d425df182d35243df6deaa89133) · [delivered](https://bscscan.com/tx/0x7edf7c5532653e59d40b5563d6e57bda55cf44ed1d69efcb5cdeafdba63baad2) · [settled](https://bscscan.com/tx/0x69c4dea929e69a3f5749de3b424937031cc0c9cbb990ff6df755f4d0cb9aea07) | [verify-f1fb86d4….json](verify-f1fb86d47f3d7315eba59b09a46107696ad57d425df182d35243df6deaa89133.json) |

Our own test page (`apps/gate`, called "gate G1" in the code) asked for these payments and wrote a log of every step. The rest of this page describes those logs.

## File names

- `run-<UTC timestamp>-<8 hex>.json`: a real run of the page. At most one file per page load, so a run that was reloaded or resumed has several; the first entry of a later file is `run.restored`, which names the request, deposit address, transaction id and the earlier files (`previousEvidenceFiles`). A file written after a discard starts with `run.previous-discarded` and keeps the discarded deposit address.
  These files are not in this public repository, because they hold prices that the route quoted, and its terms do not allow keeping those. The proof of each payment is its `verify-` file.
- `verify-<zcash txid>.json`: output of `pnpm --filter gate verify` (ZecBlock, Blockchair, lightwalletd and BNB Chain).
- `sim-run-<UTC timestamp>-<8 hex>.json`: SIMULATIONS from mock mode (`?mock=1`). They contain `"simulated": true` and use a fake wallet, route and chain. They are NOT evidence of anything real. Never cite them as Gate G1 results. One sample is kept here to show the format; it is written with `pnpm --filter gate test:mock mock --write-sample` (the same run takes the two screenshots in `apps/gate/evidence-of-build/`), and the older sample is then removed by hand. A drive without that flag writes nothing here.

## When a file is written

With one exception, not at the page load: opening or reloading the page and looking at it writes nothing. The entries the page makes before the operator's first click (the restored run, the deployment check, the wallet detection) wait in memory and are written, with their own times, together with the first entry that a click causes. So the first entries of a file can be older than the click that wrote it, and such a page load without any click has no file at all.

The exception: a page load that restores a run with a transaction id or a send lock writes from its start, without a click. A paid run may be watched only, and the route states seen while watching are not made again at a later load.

Before the wallet is asked (deployment, Pay, settle) and before a real quote is requested, the entry of that action (`deploy.send`, `pay.send`, `settle.send`, `quote.real.request`) is written and the page waits for the write. When the write fails the action does not go out, and the next file that is written says so in an entry of its own: `deploy.not-sent`, `pay.not-sent`, `settle.not-sent`, `quote.real.not-requested`. So a `...send` entry alone does not show that a transaction went to the wallet; the transaction hash or id that follows it does (`deploy.txhash`, `pay.txid`, `settle.txhash`). When a deployment or a settle ends in an error, `deploy.error` or `settle.error` follows with the name and code of that error, the provider code of the EVM wallet, and `walletAsked`. With `walletAsked: false` nothing was sent. After an error with `walletAsked: true` and any provider code other than 4001 (none included), the wallet was asked and may have sent the transaction: its history and the chain decide. `NOT_A_TRANSACTION_HASH` (the wallet answered with something else than a hash) is one such case. `settle.error` also carries `over`: true when it is certain that this attempt did not settle and will not, as in `deploy.unconfirmed`; and `sent`, the hash, when the wallet gave one.

For the payment, `pay.declined` means that Noir Wallet itself reported a decline, or that its window closed without an answer, and that the send lock was released: it holds the provider code and `recognisedBy` (`code`: 4001; `text`: code -32603 with exactly the wallet's text for a declined payment). `pay.not-sent` holds the reason why the wallet was not asked. `pay.error` leaves the outcome open: the send lock is kept.

## What is recorded

- The terms, pay link, invoice address and deployment addresses.
- Our quote requests, and from each quote response only: deposit address, `amountIn`, `amountOut`, `minAmountOut`, deadline, time estimate and timestamp.
- For each status change: time observed, status, the transaction hashes that have the form of a hash with explorer links, and the echoed recipient and refund address. An entry of the route's lists that cannot be read is recorded by its position and the kind of value only (`originUnreadable`, `destinationUnreadable`), never by its content.
- Wallet step: network check result, the transparent refund address (public through the route anyway), the kind and length of the shielded address (none of its characters), the linkability outcome. Pre-flight: sufficient, not, or unreadable; the type of the wallet's answer (not its value); the fee when it is a plain amount.
- A status record of the route that cannot be read as a whole: `status.unreadable`, with the time and the error code only.
- Errors of the wallet: name, adapter code and the provider's numeric code (no message text).
- A value that a wallet, the route or a node chose and that is recorded (a status name, a wallet's version text, an error name) is cut to 80 characters, with control and direction characters written out as `\uXXXX`.
- A transaction id typed by hand is recorded as such (`pay.txid.manual`).
- Deployment from the page: the transaction sent, its receipt, or that it was not confirmed, cancelled, replaced or reverted; a note removed by the operator (`deploy.note.cleared`).
- Transaction ids, settle events, the settlement record and history, the verification result, timestamps, adapter version, browser name and major version.

## What is never recorded

- Keys or seeds.
- IP addresses.
- Wallet balances or the maximum transferable amount (they are shown on screen only). The one balance in a file is `invoiceTokenBalance`, the public USDT balance of the invoice address.
- Shielded addresses, in full or in part.
- Raw route API responses (no signatures or correlation ids; of a quote only the fields named above), no text the route chose in verification results or in its transaction lists, and no deposit address sent in answer to an indicative (dry) request.
- The full browser user agent string.

Read a file before you publish it.
