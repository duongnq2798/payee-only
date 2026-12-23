# Gate G1 runner (local only)

Runs one real payment end to end (shielded ZEC to USDT at an invoice address on BNB Chain, then settle) and writes evidence to `evidence/g1/`. Engineering tool, not the product. Reachable from this computer only: it listens on the loopback addresses 127.0.0.1 and [::1], and is used at `http://localhost:5174/`.

## What you need

- Desktop Chrome with Noir Wallet ([install](https://chromewebstore.google.com/detail/noir-wallet/mfoghjbpfanobmnoemoepenjjcmfpmdn)), on Zcash mainnet. For the payment it needs a shielded balance of at least about 0.01 ZEC. Do not fund it before part A below has passed.
- An EVM wallet in the same Chrome with a little BNB for gas: once for the deployment, then for each settle.
- A payee address on BNB Chain that you control (EIP-55 checksummed).
- The factory build of the current contracts (`contracts/out/`, made by `forge build` in `contracts/`).

## Start the page

From the repository root:

```
pnpm install
pnpm --filter gate start        # type check, build, serve the build on http://localhost:5174
```

**Open it at `http://localhost:5174/`.** Noir Wallet 2.3.0 answers pages on https and on `http://localhost` (read from its source, not observed). At any other address, `127.0.0.1` included, the real page shows a link to the right one and starts nothing; the simulation works at both. Another port of `localhost` (used by the check scripts) is another store in the browser: runs and send locks of port 5174 are not known there, so never use one for a payment. The start ends with "Port 5174 is already in use on ..." when another program has the port on 127.0.0.1 or on [::1]. A program that listens on all addresses (0.0.0.0 or [::]) is no conflict on Windows: both loopback addresses still reach this page. Without an IPv6 loopback address the page is served on 127.0.0.1 only.

Use `start` for every real run: it serves a fixed build, so editing a file cannot reload the page during a payment. `pnpm --filter gate dev` is for development only. Both use port 5174, so run one at a time. Keep **one tab**: a second tab stops itself when it sees that the run or the send locks changed, and the page refuses a second send for an invoice for as long as this browser keeps its send lock. The same holds for the deployment: a second tab shows the note of a sent deployment transaction as soon as the first tab has sent one, switches its deployment button off, runs the deployment check again when that note goes away, and reads the note and the code at the factory address again immediately before it would open the wallet. Clearing the browser's storage removes that protection.

`http://localhost:5174/?mock=1` is a labelled simulation with fakes; it spends nothing. It is never the default, and its saved run, send locks and deployment note are kept apart from real ones. Any other value of `mock` shows a notice and starts nothing.

## The order of a run

The page numbers its steps 1 to 9. This is the order in which you perform them.

**A. Is the route answering? (nothing deployed, nothing funded, no wallet needed)**

1. Open the page. Step 1 shows the factory as "absent" and, above the deployment button, the line "Take an indicative quote in step 5 first". It is shown as a warning until an indicative quote was validated in this page load. It is a hint, not a lock.
2. Step 2: create the request. Step 4: tick the terms. Step 5: type any mainnet `t1...` address as the placeholder (or connect Noir Wallet in step 3), then press "Indicative quote". It sends nothing.
3. Go on only if the page shows "Indicative quote (validated)". The route can switch a pair off (on 2026-12-22 it answered "Quoting for this pair is not available" for ZEC to USDT on BNB Chain for about ten minutes). If it refuses, wait and try again. The one refusal for which waiting does not help is "Amount is too low for bridge": see that row of the table "When a step fails". Do not deploy and do not fund anything until it answers.

**B. Fund the wallets.** Shielded ZEC in Noir Wallet, BNB for gas in the EVM wallet.

**C. Deploy the factory, once (step 1).** "Prepare deployment transaction" shows the transaction; "Open wallet to sign" opens the wallet. Wait until step 1 says "deployed".

**D. The payment (steps 2 to 9).**

1. Step 2: if the request of part A is more than an hour old, press "Discard and start a new request" and create a new one. Pay needs 30 minutes before the deadline.
2. Step 3: connect Noir Wallet and read the linkability result. Step 4: tick the terms.
3. Step 5: indicative quote, then "Create real quote".
4. Step 6: pre-flight, tick the confirmation, press Pay. **At your first Pay, decline once on purpose before you approve.** The page should then say that nothing was sent and that you can press Pay again: do so, and approve. A box with steps instead means that the wallet gave an answer the page does not know: follow "When the outcome of Pay is unclear" below. Answer in the wallet window within 2 minutes (it then closes by itself, which counts as declined). The wallet stops answering the page 5 minutes after the request, the time for building the payment included.
5. Step 7: wait for `SUCCESS`. Step 8: settle. Step 9: verify, then "Add criteria to the evidence log".

Write down or save the receipt link as soon as it appears in step 6.

## Steps on the page: what each shows and what is at risk

1. **Deployment check.** The factory and implementation from `contracts/deployments/` and whether they are on chain. The page recomputes the factory address from the deployer, salt and init code hash of `predicted.json`, and lists the four BNB Chain read endpoints (a failed read goes to the next one). A file that does not pass these checks ("mismatch") switches off both quotes and the deployment. If the factory is absent, deploy it: "Prepare deployment transaction" shows the wallet, `to`, `value`, the start and length of `data` and your account; "Open wallet to sign" opens the wallet. The button is enabled only when the init code of the current build hashes to the value in `predicted.json`. Before the wallet is opened, the entry of the deployment is written to the evidence file and the page waits for that write; if it fails, or no file exists, the page says "The evidence file could not be written. Nothing was sent." and offers "Write again". After a transaction was sent the button stays off, and the note "A deployment transaction was sent" stays on the page, also across a reload and in every other tab of this browser, until the factory has code or the transaction is known to be cancelled, replaced or reverted. The page reads that note again immediately before the transaction is handed to the wallet and stops when it holds a hash or cannot be read ("Nothing was sent: ..."). As the last step before the wallet it reads the code at the factory address, and it stops when there is code already or when BNB Chain cannot be read. While the wallet is asked, step 1 says "Waiting for the EVM wallet: answer in its window and stay on this page.", and the browser asks before the page is closed or reloaded. A timeout reads "sent, not yet confirmed". If the wallet history shows that the transaction was cancelled or dropped and the page cannot see it, "The wallet shows it was cancelled or dropped: forget it" removes the note after a confirmation that says what a wrong answer costs: a second deployment sent while the first is still on its way fails and costs its gas, nothing else. The page waits for the write of the transaction hash and the receipt into the evidence file, then asks for `56.json`, also when that write failed. `56.json` is written by the local endpoint only after it has read the transaction from a node itself (chain id 56, a node that names itself and is not a development node such as anvil, hardhat, ganache or tenderly, success, sent to the deterministic deployer, input = salt and init code, code at the factory, `vaultImplementation()` as predicted); the block comes from the receipt. A cancelled, replaced or reverted transaction is never recorded as the deployment. To deploy with forge instead, follow "Deployment" in `contracts/README.md`. At risk: BNB gas (about 1.2 million gas). Funds sent to an invoice address of a factory that does not exist would be stuck, so real quotes stay off until this passes.
   When the check finds the factory, `56.json` does not exist and this browser still holds the hash of the deployment, the page asks for the file by itself, once per check; "Try to write 56.json again" repeats it.
   With several EVM wallet extensions (found by EIP-6963; Noir Wallet is one of them, use the wallet that holds your BNB) you pick one before any transaction can be prepared; with none announced the page uses `window.ethereum` and says so.
2. **Request.** 1.5 USDT (cap 2), payee, reference "G1 run n", expiry now + 2 hours. Shows the pay link, `refHash`, `invoiceId`, the invoice address and the terms. **An invoice address is valid on BNB Chain only: funds sent to it on another network cannot be recovered.** Nothing at risk.
3. **Wallet.** Connect Noir Wallet. The page refuses unless it is Zcash mainnet. Balances and the (shortened) shielded address are shown on screen only. The linkability check on your refund address has three outcomes: no history seen; has history (the payment will be linked to it); could not check (a warning you must acknowledge before Pay works). A balance that cannot be read does not end the connection. When the wallet reports that it disconnected this page, step 3 says so; after a new connection with the same account the quote, the pre-flight and the ticks are still there. If you change the account in the wallet, the page reads the addresses again and Pay stays off for a quote that refunds elsewhere.
4. **Terms acknowledgement.** Nothing at risk.
5. **Quote.** First the indicative quote (dry, moves nothing). Less than 30 minutes before the deadline a real quote is off, and after it both: create a new request, unless step 6 shows the box of an unclear payment. Then "Create real quote": a one-time deposit address, still nothing sent. A real quote is requested only after its entry is in the evidence file (the page waits for the write; if it fails: "The evidence file could not be written. Nothing was sent." and "Write again"). An indicative quote does not wait. Both quotes are off for a saved request whose invoice address, invoice id or reference hash is not the one recomputed from its stored terms and the factory of the deployment file ("the saved request does not match the deployment file; discard the run"). A real quote above 110% of the indicative amount is refused; take a fresh indicative quote and look at the price. An answer to an indicative request that carries a deposit address is refused, and that address is not shown. The page compares your clock with the time in the route's answer: a note above 60 s, nothing can be paid above 5 minutes.
6. **Pay.** The only step that spends ZEC: about 0.0020 ZEC for 1.5 USDT (2026-12-23); the page refuses above 0.01 ZEC (1,000,000 zatoshi). The exact object and amount string given to the wallet are shown before you press anything. Run the pre-flight, tick the confirmation, press Pay, approve in Noir. If the wallet's maximum cannot be read as an amount, a second box lets you state that you checked the balance yourself; a maximum below the amount cannot be overridden. Pay and the pre-flight are off while a quote is being requested. Before the wallet is asked to send, the page asks it for its accounts once more: a wallet that is locked or no longer connected is not asked to pay, and no send lock is stored. Pay is off, with the reason shown, when: less than 30 minutes remain before the deadline; the linkability warning is not acknowledged; the wallet was already asked to pay this deposit address or this invoice (the reason then points to the three steps below and to nothing else); the run or the send locks changed in another tab; the evidence file could not be written; the saved request does not match the deployment file; the quote on the screen was restored from this browser. A quote older than 10 minutes needs a second tick. A restored quote is shown only and is never paid: Pre-flight and Pay stay off for it, and a quote with nothing sent is not shown again after a reload. Paying needs a real quote created in the same page load.
7. **Track.** Polls every 15 seconds, up to 60 minutes. Typical time 8 to 15 minutes. Shows the raw status and the status history. A transaction entry of the route that cannot be read is listed with its position and the kind of value ("cannot be read: entry 2: ..."), not with its content. A status record that cannot be read as a whole (for example transaction details that are not an object) is listed as "record cannot be read", with the note "do not discard this run": nothing is concluded from it, and it is not the same as "no transaction reported yet".
8. **Settle.** When the invoice address holds USDT: "Prepare settle transaction", check it, "Open wallet to sign" (or run the shown `cast` command). As for the deployment, the wallet is opened only after the entry of the settle is in the evidence file, the step says when it waits for the EVM wallet, and the browser asks before the page is left in that time. For a saved request that does not match the deployment file, the settle button is off with that reason and no `cast` command is shown. At risk: BNB gas. The USDT goes to the payee. Below it, "Read record and history" shows the settlement record from contract storage and the `InvoiceSettled` events with their completeness (complete, partial or unavailable).
9. **Verify.** Runs in the page with ZecBlock, Blockchair and the ChainSafe proxy. Shows the verdict code, headline, the reason when there is one, flags, every check and the Gate G1 criteria. Criterion 1 passes only for a transaction id the wallet returned to this page, and fails for one typed in. For a run restored from a receipt link criteria 1 and 3 cannot be judged. "Add criteria to the evidence log" stores them and says when.

## When the outcome of Pay is unclear

Two answers mean "declined, nothing was sent" and release the send lock: a rejection with provider code 4001, and code -32603 with exactly the text `User rejected the transaction`. Noir Wallet 2.3.0 gives the second one when you decline, when its window closes and when it locks while the window is open, always before it builds anything (read from its source). Any other answer that is not a transaction id (another error, no answer, a reload during the prompt) leaves the send lock set. **Do not send again.** In this order:

1. Open Activity in Noir Wallet and let the wallet finish syncing. An entry marked Pending, Submitted or Confirming means that the payment may be on its way or has gone out: wait, and do not discard the run. Wait at least 30 minutes after the attempt before you conclude that nothing was sent. "Check the route for this deposit address" tells you whether the route has seen a deposit. "No deposit yet" does not show that nothing was sent.
2. If Activity shows a transaction id for this payment, or the route shows one, paste it into step 6.
3. Discard the run only when all four are true: at least 30 minutes have passed since the attempt; the wallet has finished syncing; Activity has no entry for this payment, or shows it as Cancelled or Failed; the shielded balance has not gone down. Then start a new request (new deposit address). Paying the new request while the old transaction is still on its way is a second payment.

If you declined in the wallet yourself and the box appeared all the same, the wallet gave an answer that the page does not know. After your own decline, with nothing new in Activity and an unchanged shielded balance, you can discard the run at once. In every other case the steps come first, whatever the clock says: a deadline that comes close is no reason to pay a second time.

While the wallet prompt is open, the browser asks before the page is closed or reloaded. Stay on the page and answer in the wallet. As long as the page says "Writing the evidence file. The wallet has not been asked yet.", no wallet window is open and nothing was sent.

## When a step fails

| What you see | What to do |
|---|---|
| Step 1 "mismatch" or "error" | Do not quote. `mismatch`: the file, the recomputation or the chain disagree; both quotes and the deployment are off; stop and find out why. `error`: no RPC endpoint answered; press Re-check. |
| "sent, not yet confirmed" (deploy or settle) | A transaction is on its way. Do not send another one; look it up in the wallet or explorer, then "Check this transaction again" or "Re-check". The note about a sent deployment transaction survives a reload. |
| "was cancelled / replaced in the wallet", "reverted" | The transaction you sent did not do its work, and it is not recorded as the deployment. Check, then prepare again. |
| The deployment note stays although the wallet shows the transaction as cancelled or dropped | "The wallet shows it was cancelled or dropped: forget it", and confirm. What a wrong answer costs: a second deployment sent while the first is still on its way fails and costs its gas, nothing else. |
| "Nothing was sent: a deployment transaction was already sent from this browser (0x...)" | Another tab sent the deployment. Do not send another one; look the hash up, then "Re-check". |
| "Nothing was sent: another tab of this page is at the wallet with the deployment transaction" | Answer the wallet prompt of the other tab, and close one of the two tabs. |
| "Nothing was sent: the factory already has code on BNB Chain" | The factory is deployed, for example from another tab. Nothing is left to do in step 1: the page runs the deployment check again by itself. |
| "Nothing was sent: BNB Chain could not be read (...)" | No read endpoint answered at the last check before the wallet. That check can take up to three minutes when no endpoint answers. Press Re-check, then prepare the transaction again. |
| "You declined in the EVM wallet" (deploy or settle) | Nothing was sent. Prepare the transaction again. |
| "The EVM wallet reported an error: ... It may have sent the transaction all the same" (deploy or settle) | Look at the history of the EVM wallet before another try, then press "Re-check" (deploy), or "Read" and "Read record and history" (settle). The preview is closed: a new try starts with "Prepare ..." again. |
| "56.json was not written: ..." | Read the reason. A node that does not show the transaction yet: "Try to write 56.json again". |
| "wallet is on chain id ..." or it cannot add BNB Chain | Add BNB Smart Chain by hand (chain id 56, currency BNB, RPC `https://bsc-dataseed.bnbchain.org`), select it, prepare again. Nothing was sent. |
| "Quoting for this pair is not available" | The route has the pair switched off. Do not deploy or fund anything; try later. |
| "Amount is too low for bridge, try at least ..." | The route's minimum is above the amount of the request. Nothing was sent. Waiting does not help here. Gate G1 pays 1.5 USDT for this reason: the route's minimum moves around 1 USDT. Discard the request, create a new one with a higher amount (the page allows up to 2 USDT), and take a new indicative quote before you deploy or fund anything. |
| Quote rejected | Read the codes. Nothing was sent. `AMOUNT_IN_TOO_HIGH`, `EXPIRED`, `DEADLINE`, `DRY_DEPOSIT_ADDRESS`: take a new indicative quote. A code that names other routing (`VIRTUAL_CHAIN_RECIPIENT`, `VIRTUAL_CHAIN_REFUND_RECIPIENT`, `CUSTOM_RECIPIENT_MSG`): the answer is not used; try again later and report it if it stays. |
| The clock note | Set the computer's clock, then take a new quote. |
| Pre-flight fails | The wallet's maximum is below the amount, or the wallet did not answer because it is locked or syncing. Nothing was sent. |
| "The wallet's maximum could not be read" | Look at your shielded balance in the wallet; tick the box only if it covers the amount and the fee. |
| "This page works only at http://localhost:5174/" | Press the link on the page. Nothing was started. |
| "Noir Wallet was not found" | Open the page in the Chrome profile in which the wallet is installed and switched on, then reload it. |
| "Noir Wallet is locked, or this page is no longer connected to it" | Nothing was sent. Unlock the wallet, press "Connect Noir Wallet" in step 3, then press Pay again. |
| "The wallet reports that this payment was declined, or that its window closed without an answer" | Nothing was sent; press Pay again. |
| "The wallet gave no answer within 5 minutes", "may have been sent", or "The wallet reported an error: ..." after Pay | See "When the outcome of Pay is unclear". |
| "follow the three steps in step 6" next to a button | The wallet was asked and the page has no transaction id. See "When the outcome of Pay is unclear". |
| "The wallet now reports another account" | Nothing was sent. Refresh in step 3, create a new quote. |
| "The evidence file could not be written. Nothing was sent." (deployment, real quote, Pay or settle) | Nothing was sent and no real quote was requested. "no answer within 10 s" means that the local server took the request and did not answer. Fix the cause (disk, permissions, the local server not running), press "Write again", then press the button of the step again. An indicative quote is not held back. |
| "the saved request does not match the deployment file; discard the run" | The saved request is not the one its terms and the factory give (the browser's storage was edited, or the deployment file changed). Nothing can be quoted or paid for it. If Pay was pressed for it before, see "When the outcome of Pay is unclear" first; then discard the run. |
| "This run changed in another tab" | Another tab changed the run or the send locks. Close the other tab or keep it, and reload this one. |
| "this quote was restored from this browser and is shown only" | A restored quote is never paid. Reload the page and create a new real quote, unless the three steps apply. |
| "Stored run unreadable" | Copy the raw text shown, check the wallet history, then "Discard stored data". |
| The page was reloaded or closed | It restores the run ("Restored run from ..."). Connect the wallet again. A quote with nothing sent has to be created again. |
| The saved run is gone (other browser or profile) | Paste the receipt link into "Resume from a receipt link" at the top: steps 7 to 9 only. |
| `INCOMPLETE_DEPOSIT` | The route saw less than the quoted amount. Do not send more. Keep the evidence files and ask the route provider or the hackathon channel. It may be refunded. |
| `REFUNDED` | The deposit came back to your transparent refund address minus fees (about 0.00032 ZEC). Nothing reached BNB Chain. A failed attempt; two in a row is a switch condition in `research/06-final-decision.md`. |
| `FAILED` | Nothing is confirmed. Do not retry blindly. Keep the evidence files, check the transaction on an explorer, wait for a refund, look again later. |
| Still `PENDING_DEPOSIT` | Wait for Zcash confirmations; "Poll now". After 60 minutes tracking stops; "Resume polling" continues. |
| "cannot be read: entry ..." in the tracking table | The route's record holds an entry that is not a transaction hash. Nothing is concluded from that list; verify will say "Not verifiable" while it lasts. Poll again later. |
| "record cannot be read" in the tracking table, or "a record that this page cannot read" at the route check | The route answered for this deposit address, but its record cannot be read. Do not discard this run and do not pay again: treat it as a deposit that was seen. Verify will say "Not verifiable" while it lasts. Poll again later. |
| A text ends with "… (253 characters)" or shows `\u202E` | A text that the wallet, the route or a node chose is shown cut to 80 characters, with control and direction characters written out. The page's own messages are shown whole. |
| Deadline too close | Discard and create a new request and quote, unless Pay was already pressed: then see "When the outcome of Pay is unclear". |
| Verify says "Not verifiable" | Read the reason. A Zcash or RPC source that did not answer: run it again later, or use the Node command. |
| Verify says "Delivered to the invoice address, not yet settled" with a reason about one block | The settle ran before the transfer inside the same block, or their order could not be read. Run settle again, then verify. |

Maximum attempts for Gate G1: 4, each 1.5 USDT.

## Verify in Node

```
pnpm --filter gate verify -- "<receipt link>"
```

Uses ZecBlock, Blockchair and lightwalletd (zec.rocks) for Zcash and the BNB Chain read endpoints. Exit code 0 only for `PAID_ON_TIME_SHIELDED`. Writes `evidence/g1/verify-<txid>.json` (`--no-write` skips it); an existing file is kept and the new one gets the time in its name.

## What the page writes, and when

- **`evidence/g1/run-<UTC>-<random>.json`** (`sim-run-...` in mock mode), at most one file per page load, through a local endpoint: this computer only, this page's own origin only (no CORS), header checked, 4 MB limit, fixed directory, name from a strict pattern. A file only grows: it is never replaced by another or a shorter log. See `evidence/g1/README.md`.
  **When:** with one exception, never at the page load. Opening or reloading the page and looking at it writes no file. What the page notes before your first click (the restored run, the deployment check, the wallet detection) is kept in memory, and the line that starts with "Run" says how many entries wait. The file is written at the first click that adds an entry (for example "Create request", "Re-check", a tick box), together with those earlier entries, and again after every later entry. Typing and clicks made by a script do not count. A page that is closed without a click leaves no file. The notes about the restored run and the deployment check are made again at the next load; a route state that was seen is not (the route may report another state by then, or none), and the note of a discarded run stays in the browser until it is in a file.
  The exception: when the run restored at the load has a transaction id or a send lock, the page writes from the start of that load, without a click. Such a run may be watched only, and the route states seen while watching (up to `SUCCESS`) cannot be made again later.
  Before the wallet is asked (deployment, Pay, settle) and before a real quote is requested, the entry of that action is written and the page waits for the write; the step says so meanwhile. A write without an answer after 10 s counts as failed. If the write fails, or no file exists, nothing is sent and no real quote is requested; the page says so at that step and offers "Write again". The file then also holds an entry that the action did not go out (`deploy.not-sent`, `quote.real.not-requested`, `pay.not-sent`, `settle.not-sent`).
- **`contracts/deployments/56.json`**, once: after a wallet deployment from this page that the endpoint has checked on a node itself, and only if the file does not exist. Never in mock mode.
- **In the browser (`localStorage`)**: the run in progress with the names of its evidence files (written when you change something, not when a tab is opened); the send locks by deposit address and by invoice (written before the wallet is called, removed only after a decline as described under "When the outcome of Pay is unclear"); the hash of a deployment transaction that was sent and is not known to be over; a note of a discarded run, until it is in an evidence file. No balances and no raw route responses.

## Checks for the developer

```
pnpm --filter gate typecheck
pnpm --filter gate build
pnpm --filter gate check:guards      # pure rules, read failover, and the local endpoints with a simulated RPC
pnpm --filter gate test:mock mock    # with the page being served; `real` instead of `mock` for the no-wallet run
pnpm --filter gate drive:noir-sim    # after a build; real mode with a SIMULATED Noir Wallet, serves the page itself
```

`drive:noir-sim` (`scripts/drive-noir-sim.ts`) opens the page in real mode at `http://localhost:PORT/` with the SIMULATED Noir Wallet of `scripts/noir-sim.ts`, whose shape, codes, texts and time limits were read from the source of Noir Wallet 2.3.0, and with a SIMULATED EVM wallet, route, BNB Chain and Zcash sources. No request leaves the computer and nothing is written inside the project. Its cases: the whole way to the verdict with a decline first, a window that closes by itself, no answer in time with a payment that goes out later, an uncertain broadcast, a failed send, a wallet locked before Pay, during the prompt and while the payment is built, two EVM wallets, the page at 127.0.0.1, both loopback addresses, and the port in use. Each case states how many payments the wallet was asked for. It ends within about two minutes.

The folders `review4/` to `review7/` hold the scripts of the independent reviewers that are kept as checks; the first lines of each say what it needs. `review/`, `review2/` and `review3/` are records of the first three rounds: later rounds changed the page on purpose, so several of their scripts stop at a step that the page now refuses, for example a quote for a stored request that was edited.

What a drive of `test:mock` writes inside the project depends on its flag:

| Command | Writes inside the project |
|---|---|
| `test:mock mock` or `test:mock real` (no flag) | Nothing. `git status` is the same before and after. The drive compares name and content hash of every file under `evidence/g1/`, `apps/gate/evidence-of-build/` and `contracts/deployments/` before and after, and fails on a difference. |
| `test:mock mock --screenshots` | `apps/gate/evidence-of-build/mock-run.png` |
| `test:mock real --screenshots` | `apps/gate/evidence-of-build/real-mode-no-wallet.png`, taken before the dry quote is asked for |
| `test:mock mock --write-sample` | One new `evidence/g1/sim-run-*.json` (the last, complete run of the drive posts to the real endpoint) and both screenshots, taken in the same run. For the second screenshot the drive opens the page once in real mode without a wallet; that part asks the route for nothing. |

Without `--write-sample` the `mock` drive answers every evidence post inside its browser, and the `real` drive asks only for one dry quote. Before the drive closes a page it tells the page to start no further request and waits until the page's posts to the local endpoints are answered: a post that is held for its answer in the browser is let through to the real endpoint when its page is closed (seen twice on a busy machine, as a stray `sim-run` file; shown with a probe server). Both screenshots are full-page, 1440 px wide. The real-mode screenshot is taken before the route is asked anything: an answer of the route (a quote, a status, an error text) is shown on the screen and printed by the drive, and is never in a file of the project. `evidence/g1/` keeps exactly one sample; when you write a new one, remove the older one by hand. No script deletes a file there. For work on the drive itself, `mock --only=part,part` runs single parts and `real --no-quote` leaves out the dry quote; such a run ends with "PARTIAL ..." and is no acceptance run. The drive starts its own headless Chrome with a profile folder in the temp directory and removes that folder after the browser process has ended; it waits up to 40 s for the browser's helper processes and ends with exit code 1 if the folder is still there.

## Note

The Noir adapter takes the wallet network from its own configuration, so the page also requires a mainnet `t1/t3` transparent address and a `u1/zs1` shielded address.
