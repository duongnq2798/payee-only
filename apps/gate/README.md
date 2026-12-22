# Gate G1 runner (local only)

Runs one real payment end to end (shielded ZEC to USDT at an invoice address on BNB Chain, then settle) and writes evidence to `evidence/g1/`. Engineering tool, not the product. Binds to 127.0.0.1 only.

## What you need

- Desktop Chrome with Noir Wallet ([install](https://chromewebstore.google.com/detail/noir-wallet/mfoghjbpfanobmnoemoepenjjcmfpmdn)), on Zcash mainnet. For the payment it needs a shielded balance of at least about 0.01 ZEC. Do not fund it before part A below has passed.
- An EVM wallet in the same Chrome with a little BNB for gas: once for the deployment, then for each settle.
- A payee address on BNB Chain that you control (EIP-55 checksummed).
- The factory build of the current contracts (`contracts/out/`, made by `forge build` in `contracts/`).

## Start the page

From the repository root:

```
pnpm install
pnpm --filter gate start        # type check, build, serve the build on http://127.0.0.1:5174
```

Use `start` for every real run: it serves a fixed build, so editing a file cannot reload the page during a payment. `pnpm --filter gate dev` is for development only. Both use port 5174, so run one at a time. Keep **one tab**: a second tab stops itself when it sees that the run or the send locks changed, and the page refuses a second send for an invoice for as long as this browser keeps its send lock. Clearing the browser's storage removes that protection.

`http://127.0.0.1:5174/?mock=1` is a labelled simulation with fakes; it spends nothing. It is never the default, and its saved run, send locks and deployment note are kept apart from real ones. Any other value of `mock` shows a notice and starts nothing.

## The order of a run

The page numbers its steps 1 to 9. This is the order in which you perform them.

**A. Is the route answering? (nothing deployed, nothing funded, no wallet needed)**

1. Open the page. Step 1 shows the factory as "absent" and, above the deployment button, the line "Take an indicative quote in step 5 first". It is shown as a warning until an indicative quote was validated in this page load. It is a hint, not a lock.
2. Step 2: create the request. Step 4: tick the terms. Step 5: type any mainnet `t1...` address as the placeholder (or connect Noir Wallet in step 3), then press "Indicative quote". It sends nothing.
3. Go on only if the page shows "Indicative quote (validated)". The route can switch a pair off (on 2026-12-22 it answered "Quoting for this pair is not available" for ZEC to USDT on BNB Chain for about ten minutes). If it refuses, wait and try again. Do not deploy and do not fund anything until it answers.

**B. Fund the wallets.** Shielded ZEC in Noir Wallet, BNB for gas in the EVM wallet.

**C. Deploy the factory, once (step 1).** "Prepare deployment transaction" shows the transaction; "Open wallet to sign" opens the wallet. Wait until step 1 says "deployed".

**D. The payment (steps 2 to 9).**

1. Step 2: if the request of part A is more than an hour old, press "Discard and start a new request" and create a new one. Pay needs 30 minutes before the deadline.
2. Step 3: connect Noir Wallet and read the linkability result. Step 4: tick the terms.
3. Step 5: indicative quote, then "Create real quote".
4. Step 6: pre-flight, tick the confirmation, press Pay. **At your first Pay, decline once on purpose before you approve.** The page must then say "You declined the request in the wallet (provider code 4001)". A decline with code 4001 lets you pay the same quote again: press Pay once more and approve. If the page shows any other code or message after your decline, stop and read "When the outcome of Pay is unclear" below. Only 4001 is treated as "you declined"; which code Noir Wallet uses has not been verified.
5. Step 7: wait for `SUCCESS`. Step 8: settle. Step 9: verify, then "Add criteria to the evidence log".

Write down or save the receipt link as soon as it appears in step 6.

## Steps on the page: what each shows and what is at risk

1. **Deployment check.** The factory and implementation from `contracts/deployments/` and whether they are on chain. The page recomputes the factory address from the deployer, salt and init code hash of `predicted.json`, and lists the four BNB Chain read endpoints (a failed read goes to the next one). A file that does not pass these checks ("mismatch") switches off both quotes and the deployment. If the factory is absent, deploy it: "Prepare deployment transaction" shows the wallet, `to`, `value`, the start and length of `data` and your account; "Open wallet to sign" opens the wallet. The button is enabled only when the init code of the current build hashes to the value in `predicted.json`. After a transaction was sent the button stays off, and the note "A deployment transaction was sent" stays on the page, also across a reload, until the factory has code or the transaction is known to be cancelled, replaced or reverted. A timeout reads "sent, not yet confirmed". If the wallet history shows that the transaction was cancelled or dropped and the page cannot see it, "The wallet shows it was cancelled or dropped: forget it" removes the note after a confirmation. `56.json` is written by the local endpoint only after it has read the transaction from a node itself (chain id 56, a node that names itself and is not a development node such as anvil, hardhat, ganache or tenderly, success, sent to the deterministic deployer, input = salt and init code, code at the factory, `vaultImplementation()` as predicted); the block comes from the receipt. A cancelled, replaced or reverted transaction is never recorded as the deployment. To deploy with forge instead, follow "Deployment" in `contracts/README.md`. At risk: BNB gas (about 1.2 million gas). Funds sent to an invoice address of a factory that does not exist would be stuck, so real quotes stay off until this passes.
   With several EVM wallet extensions (found by EIP-6963) you pick one before any transaction can be prepared; with none announced the page uses `window.ethereum` and says so.
2. **Request.** 1 USDT (cap 2), payee, reference "G1 run n", expiry now + 2 hours. Shows the pay link, `refHash`, `invoiceId`, the invoice address and the terms. **An invoice address is valid on BNB Chain only: funds sent to it on another network cannot be recovered.** Nothing at risk.
3. **Wallet.** Connect Noir Wallet. The page refuses unless it is Zcash mainnet. Balances and the (shortened) shielded address are shown on screen only. The linkability check on your refund address has three outcomes: no history seen; has history (the payment will be linked to it); could not check (a warning you must acknowledge before Pay works). If you change the account in the wallet, the page reads the addresses again and Pay stays off for a quote that refunds elsewhere.
4. **Terms acknowledgement.** Nothing at risk.
5. **Quote.** First the indicative quote (dry, moves nothing). Then "Create real quote": a one-time deposit address, still nothing sent. A real quote above 110% of the indicative amount is refused; take a fresh indicative quote and look at the price. An answer to an indicative request that carries a deposit address is refused, and that address is not shown. The page compares your clock with the time in the route's answer: a note above 60 s, nothing can be paid above 5 minutes.
6. **Pay.** The only step that spends ZEC: about 0.0017 ZEC for 1 USDT; the page refuses above 0.01 ZEC (1,000,000 zatoshi). The exact object and amount string given to the wallet are shown before you press anything. Run the pre-flight, tick the confirmation, press Pay, approve in Noir. If the wallet's maximum cannot be read as an amount, a second box lets you state that you checked the balance yourself; a maximum below the amount cannot be overridden. Pay is off, with the reason shown, when: less than 30 minutes remain before the deadline; the linkability warning is not acknowledged; the wallet was already asked to pay this deposit address or this invoice (the reason then points to the three steps below and to nothing else); the run or the send locks changed in another tab; the evidence file could not be written; the quote on the screen was restored from this browser. A quote older than 10 minutes needs a second tick. A restored quote is shown only and is never paid: Pre-flight and Pay stay off for it, and a quote with nothing sent is not shown again after a reload. Paying needs a real quote created in the same page load.
7. **Track.** Polls every 15 seconds, up to 60 minutes. Typical time 8 to 15 minutes. Shows the raw status and the status history. A transaction entry of the route that cannot be read is listed with its position and the kind of value ("cannot be read: entry 2: ..."), not with its content.
8. **Settle.** When the invoice address holds USDT: "Prepare settle transaction", check it, "Open wallet to sign" (or run the shown `cast` command). At risk: BNB gas. The USDT goes to the payee. Below it, "Read record and history" shows the settlement record from contract storage and the `InvoiceSettled` events with their completeness (complete, partial or unavailable).
9. **Verify.** Runs in the page with ZecBlock, Blockchair and the ChainSafe proxy. Shows the verdict code, headline, the reason when there is one, flags, every check and the Gate G1 criteria. Criterion 1 passes only for a transaction id the wallet returned to this page, not for one typed in. "Add criteria to the evidence log" stores them.

## When the outcome of Pay is unclear

Any answer other than a transaction id or a rejection with code 4001 (an error, a rejection with another code, a closed wallet window, a timeout, a reload during the prompt) leaves the send lock set. **Do not send again.** In this order:

1. Open the wallet's history. A shielded send takes time to build and can appear late: wait at least 15 minutes after the attempt and look again. "Check the route for this deposit address" tells you whether the route has seen a deposit. "No deposit yet" does not show that nothing was sent.
2. If the transaction is there, or the route shows one, paste its id into step 6.
3. Only if it is still not there after that, discard the run and start a new request (new deposit address). Paying the new request while the old transaction is still on its way is a second payment.

Discarding at once is right in one case only: the wallet showed its prompt, you declined it yourself, and nothing appears in the wallet history. Then write the code down (it is also in the evidence file) and decide before the next attempt whether the wallet can be used. In every other case the three steps come first, whatever the clock says: a deadline that comes close is no reason to pay a second time.

While the wallet prompt is open, the browser asks before the page is closed or reloaded. Stay on the page and answer in the wallet.

## When a step fails

| What you see | What to do |
|---|---|
| Step 1 "mismatch" or "error" | Do not quote. `mismatch`: the file, the recomputation or the chain disagree; both quotes and the deployment are off; stop and find out why. `error`: no RPC endpoint answered; press Re-check. |
| "sent, not yet confirmed" (deploy or settle) | A transaction is on its way. Do not send another one; look it up in the wallet or explorer, then "Check this transaction again" or "Re-check". The note about a sent deployment transaction survives a reload. |
| "was cancelled / replaced in the wallet", "reverted" | The transaction you sent did not do its work, and it is not recorded as the deployment. Check, then prepare again. |
| The deployment note stays although the wallet shows the transaction as cancelled or dropped | "The wallet shows it was cancelled or dropped: forget it", and confirm. If it was still on its way, a second deployment reverts and costs gas. |
| "56.json was not written: ..." | Read the reason. A node that does not show the transaction yet: "Try to write 56.json again". |
| "wallet is on chain id ..." or it cannot add BNB Chain | Add BNB Smart Chain by hand (chain id 56, currency BNB, RPC `https://bsc-dataseed.bnbchain.org`), select it, prepare again. Nothing was sent. |
| "Quoting for this pair is not available" | The route has the pair switched off. Do not deploy or fund anything; try later. |
| Quote rejected | Read the codes. Nothing was sent. `AMOUNT_IN_TOO_HIGH`, `EXPIRED`, `DEADLINE`, `DRY_DEPOSIT_ADDRESS`: take a new indicative quote. A code that names other routing (`VIRTUAL_CHAIN_RECIPIENT`, `VIRTUAL_CHAIN_REFUND_RECIPIENT`, `CUSTOM_RECIPIENT_MSG`): the answer is not used; try again later and report it if it stays. |
| The clock note | Set the computer's clock, then take a new quote. |
| Pre-flight fails | The wallet's maximum is below the amount. Nothing was sent. |
| "The wallet's maximum could not be read" | Look at your shielded balance in the wallet; tick the box only if it covers the amount and the fee. |
| "You declined the request in the wallet (provider code 4001)" | Nothing was sent; Pay works again for the same quote. |
| "rejection with provider code ..." or any other error after Pay | See "When the outcome of Pay is unclear". |
| "follow the three steps in step 6" next to a button | The wallet was asked and the page has no transaction id. See "When the outcome of Pay is unclear". |
| "The wallet now reports another account" | Nothing was sent. Refresh in step 3, create a new quote. |
| "The evidence file could not be written" | Nothing was sent. Fix the cause (disk, permissions), press "Write again". |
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
| Deadline too close | Discard and create a new request and quote, unless Pay was already pressed: then see "When the outcome of Pay is unclear". |
| Verify says "Not verifiable" | Read the reason. A Zcash or RPC source that did not answer: run it again later, or use the Node command. |
| Verify says "Delivered to the invoice address, not yet settled" with a reason about one block | The settle ran before the transfer inside the same block, or their order could not be read. Run settle again, then verify. |

Maximum attempts for Gate G1: 4, each 1 USDT.

## Verify in Node

```
pnpm --filter gate verify -- "<receipt link>"
```

Uses ZecBlock, Blockchair and lightwalletd (zec.rocks) for Zcash and the BNB Chain read endpoints. Exit code 0 only for `PAID_ON_TIME_SHIELDED`. Writes `evidence/g1/verify-<txid>.json` (`--no-write` skips it); an existing file is kept and the new one gets the time in its name.

## What the page writes, and when

- **`evidence/g1/run-<UTC>-<random>.json`** (`sim-run-...` in mock mode), at most one file per page load, through a local endpoint: 127.0.0.1 only, this page's own origin only (no CORS), header checked, 4 MB limit, fixed directory, name from a strict pattern. A file only grows: it is never replaced by another or a shorter log. See `evidence/g1/README.md`.
  **When:** never at the page load. Opening or reloading the page and looking at it writes no file. What the page notes before your first click (the restored run, the deployment check, the wallet detection) is kept in memory, and the line that starts with "Run" says how many entries wait. The file is written at the first click that adds an entry (for example "Create request", "Re-check", a tick box), together with those earlier entries, and again after every later entry. Typing and clicks made by a script do not count. A page that is closed without a click leaves no file; the same notes are made again at the next load, and the note of a discarded run stays in the browser until it is in a file.
  Before Pay calls the wallet it waits for the file to be written. If that write fails, nothing is sent.
- **`contracts/deployments/56.json`**, once: after a wallet deployment from this page that the endpoint has checked on a node itself, and only if the file does not exist. Never in mock mode.
- **In the browser (`localStorage`)**: the run in progress with the names of its evidence files (written when you change something, not when a tab is opened); the send locks by deposit address and by invoice (written before the wallet is called, removed only after a decline with code 4001); the hash of a deployment transaction that was sent and is not known to be over; a note of a discarded run, until it is in an evidence file. No balances and no raw route responses.

## Checks for the developer

```
pnpm --filter gate typecheck
pnpm --filter gate build
pnpm --filter gate check:guards      # pure rules, read failover, and the local endpoints with a simulated RPC
pnpm --filter gate test:mock mock    # with the page being served; `real` instead of `mock` for the no-wallet run
```

Neither drive writes a file under `evidence/` or `contracts/`: the `mock` drive answers every evidence post inside its browser, and the `real` drive asks only for one dry quote. `pnpm --filter gate test:mock mock --write-sample` lets the last, complete run of the `mock` drive post to the real endpoint, which writes one `sim-run-*.json`. `evidence/g1/` keeps exactly one such sample; when you write a new one, remove the older one by hand. No script deletes a file there. The drive starts its own headless Chrome with a profile folder in the temp directory and removes that folder after the browser process has ended; it waits up to 40 s for the browser's helper processes and ends with exit code 1 if the folder is still there.

## Note

The Noir adapter takes the wallet network from its own configuration, so the page also requires a mainnet `t1/t3` transparent address and a `u1/zs1` shielded address.
