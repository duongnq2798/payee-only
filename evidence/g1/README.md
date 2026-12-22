# Gate G1 evidence

Files written by the local gate page (`apps/gate`) and its verify script.

## File names

- `run-<UTC timestamp>-<8 hex>.json`: a real run of the page. At most one file per page load, so a run that was reloaded or resumed has several; the first entry of a later file is `run.restored`, which names the request, deposit address, transaction id and the earlier files (`previousEvidenceFiles`). A file written after a discard starts with `run.previous-discarded` and keeps the discarded deposit address.
- `verify-<zcash txid>.json`: output of `pnpm --filter gate verify` (ZecBlock, Blockchair, lightwalletd and BNB Chain).
- `sim-run-<UTC timestamp>-<8 hex>.json`: SIMULATIONS from mock mode (`?mock=1`). They contain `"simulated": true` and use a fake wallet, route and chain. They are NOT evidence of anything real. Never cite them as Gate G1 results. One sample is kept here to show the format; it is written with `pnpm --filter gate test:mock mock --write-sample`.

## When a file is written

Not at the page load: opening or reloading the page and looking at it writes nothing. The entries the page makes before the operator's first click (the restored run, the deployment check, the wallet detection) wait in memory and are written, with their own times, together with the first entry that a click causes. So the first entries of a file can be older than the click that wrote it, and a page load without any click has no file at all.

## What is recorded

- The terms, pay link, invoice address and deployment addresses.
- Our quote requests, and from each quote response only: deposit address, `amountIn`, `amountOut`, `minAmountOut`, deadline, time estimate and timestamp.
- For each status change: time observed, status, the transaction hashes that have the form of a hash with explorer links, and the echoed recipient and refund address. An entry of the route's lists that cannot be read is recorded by its position and the kind of value only (`originUnreadable`, `destinationUnreadable`), never by its content.
- Wallet step: network check result, the transparent refund address (public through the route anyway), the kind and length of the shielded address (none of its characters), the linkability outcome. Pre-flight: sufficient, not, or unreadable; the type of the wallet's answer (not its value); the fee when it is a plain amount.
- Errors of the wallet: name, adapter code and the provider's numeric code (no message text).
- A transaction id typed by hand is recorded as such (`pay.txid.manual`).
- Deployment from the page: the transaction sent, its receipt, or that it was not confirmed, cancelled, replaced or reverted; a note removed by the operator (`deploy.note.cleared`).
- Transaction ids, settle events, the settlement record and history, the verification result, timestamps, adapter version, browser name and major version.

## What is never recorded

- Keys or seeds.
- IP addresses.
- Wallet balances or the maximum transferable amount (they are shown on screen only). The one balance in a file is `invoiceTokenBalance`, the public USDT balance of the invoice address.
- Shielded addresses, in full or in part.
- Raw route API responses (no prices, signatures or correlation ids), no text the route chose in verification results or in its transaction lists, and no deposit address sent in answer to an indicative (dry) request.
- The full browser user agent string.

Read a file before you publish it.
