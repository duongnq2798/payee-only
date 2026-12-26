# Product positioning

Status: draft 1, 2026-12-22. Interfaces are in `docs/SPEC.md`. Nothing here is a measured market number; where a claim rests on evidence, the evidence is named.

## One sentence

Request a payment on BNB Chain; get paid from shielded ZEC; check it without a wallet.

## The problem

Someone who holds ZEC in shielded form has two ways to pay a bill priced in a stablecoin on BNB Chain today, and both leave a gap:

1. Send the ZEC to an exchange, sell it, withdraw the stablecoin. That takes an account, exposes the holder's deposits to the exchange, and takes long.
2. Pay from the wallet through a swap service. This works well for the payer: Zodl's CrossPay delivers the exact amount that the payer types. But the seller receives a transfer from a bridge address, and nothing in it says which order it pays. What the payer can show is a line in their own wallet, not something the seller can check.

The seller's side is worse. A seller on BNB Chain who would take money from ZEC holders does not want to hold ZEC, run Zcash infrastructure or build a backend. The seller wants the exact amount in USDT in their own wallet, a way to tell which order was paid, and proof that support staff or an accountant can check.

Swaps in a wallet (Noir Wallet's swap, Zodl's CrossPay) are tools for the payer. Since November 2026 CrossPay also reads payment codes that carry an amount, for BTC, LTC, ETH and SOL. In the public pages of these wallets we found no request for BNB Chain, no record that a contract can read and no receipt that a third person can check (`research/evidence/wallet-payments-2026-12-23.md`). In this track, shielded ZEC to USDT by itself is no longer a difference: one entry, Payhatch, paid three addresses on BNB Chain mainnet that way on 2026-12-23. Among the seven entries in the gallery on 2026-12-24 we found none that shows the payee's side on mainnet: a request whose terms cannot be altered, a record that a contract can read, a receipt for a third person (`research/07-rules-and-field-check-2026-12-24.md`).

## Who it is for

| Role | Who | What they need |
|---|---|---|
| Buyer of the product | A merchant, freelancer, DAO treasurer or dApp developer on BNB Chain | Accept payment from ZEC holders; receive USDT in their own wallet; reconcile automatically; no custody, no backend |
| Payer | A ZEC holder with Noir Wallet on desktop Chrome | Pay an exact bill from shielded funds with one approval, without BNB and without an EVM wallet; know what the payment reveals before sending |
| Second reader | The person who lives with the outcome without choosing it: an accountant, a support agent, an auditor, a counterparty in a dispute | Check a payment from a link, with no wallet and no account |

## What it adds to a swap in a wallet

- **Committed terms.** Token, amount, payee, expiry and reference are fixed in the invoice address itself. The payer cannot alter them and does not have to trust a server.
- **Funds can only go to the payee.** The invoice address is a contract address with one possible destination. No owner, no admin key, no fee.
- **Reconciliation on chain.** One event per settlement, with the invoice id, the amounts and a status (partial, paid, overpaid). Any BNB Chain contract can read whether an invoice is paid.
- **A receipt anyone can check.** The Zcash transaction (funded from a shielded pool or not), the route record, the BNB Chain transfer and the settlement, recomputed from public data in the browser or with a command-line tool.
- **An honest statement of what is revealed**, plus a check that warns when the payer's refund address already has public history.

## Value for each sponsor criterion

| Criterion | Answer |
|---|---|
| Functionality | A complete flow on mainnet with transaction hashes on both chains, and a verifier that re-derives it |
| ZEC adoption | Shielded ZEC becomes spendable on anything priced in USDT on BNB Chain, with no BNB and no EVM wallet on the payer's side |
| BNB Chain value | New paying users for BNB Chain sellers; USDT arrives on BNB Chain; contracts and events other BNB Chain applications can build on |
| User experience | One approval; exact amount; a real waiting state; defined outcomes for partial, duplicate, late and refunded payments |
| Adoption potential | A link for one-off requests; for developers a library, a command-line check of receipts and two small worked examples (an on-chain sale, a shop server); an on-chain read for dApps; no backend to run |

## Adoption path after the hackathon

1. Payment links for one-off requests (freelance work, over-the-counter deals, donations).
2. The library for shops on BNB Chain, starting from the two examples in `examples/`. Ready-made screens for React only when a shop asks for them.
3. On-chain use: release a mint, an escrow or an order when its invoice is paid.
4. The reverse direction: the payer pays USDT on BNB Chain, the payee receives ZEC and shields it.
5. More Zcash wallets through the standard payment URI.

No business model is claimed. The route provider offers an integrator fee only to registered developers; whether to use it is a later decision.

## Honest limits

- The payment is public: amount, time and payee are visible, and the payer's refund address is publicly linked to it. This is not an anonymity tool.
- The ZEC amount holds the route's fees and a margin of 1% for price moves. By the route's documentation the part that the swap does not need goes back to the payer's public refund address, also when all goes well. A fee can use it up: on a small payment nothing comes back.
- The payer side needs Noir Wallet, which runs in desktop Chrome only.
- We expect a payment to take roughly 8 to 15 minutes. That is an estimate. We have measured four payments of our own. Two took 2 minutes 24 seconds and 2 minutes 2 seconds from the transaction id to the end of the route; the third, watched less exactly, took more than 3 and less than 5 minutes. Of the fourth, on the public app, the USDT was there 2 minutes 5 seconds after the block on Zcash. Four are too few to change the estimate.
- The bridge that credits ZEC stands still at times: about two hours of planned maintenance on 2026-12-23, about 20 minutes on 2026-12-22. The app looks before the payer sends anything. What happens to ZEC that arrives meanwhile is not known to us; a day after the maintenance the bridge had registered no payment from that time.
- It depends on a third-party route that can delay, hold, refuse or refund a transfer, and that excludes certain jurisdictions.
- The contracts are small and tested but not audited.
- The receipt check trusts its data sources for the link between a Zcash transaction id and its bytes; it asks three services, and two independent ones have to agree for the best verdict.
- Evidence from payments between the author's own wallets is labelled as such.
