# For judges

**Payee Only is a payment request in USDT on BNB Chain, paid from shielded ZEC in Noir Wallet, that anyone can check without a wallet.**

An address on BNB Chain is computed from the payee's terms. The payer approves one payment. A public cross-chain route, NEAR Intents, turns the ZEC into USDT and delivers it to that address. One call, `settle`, which anyone can send, then moves it to the payee and to nobody else. [Picture](diagrams/user-flow.svg)

**Status, 2026-12-26.** The contracts are on BNB Chain, and we have made [four real payments](../README.md#what-is-proven-today) between our own wallets, the last one through the public app. Nothing is audited.

## Three minutes

**First, a real payment.** Open [this receipt](https://payeeonly.vercel.app/r#v1.eyJjIjo1NiwidCI6IjB4NTVkMzk4MzI2Zjk5MDU5ZkY3NzU0ODUyNDY5OTkwMjdCMzE5Nzk1NSIsInAiOiIweDMzNkMyMTZFQzFlMWFmOGZGYTRhOWJlZTVGMjc2OGM0YjhiODllNGMiLCJhIjoiMTUwMDAwMDAwMDAwMDAwMDAwMCIsImUiOjE3OTg4OTQ4MDAsInIiOiJXYWxsZXQgY29ubmVjdGlvbiB0ZXN0IiwicyI6IjB4ZDBkYzMwMmQ0YzQwYmNkNTQzNGU0YWNiZjU4MDljMjU0N2YwMzg3MWI2MjU0OGVmYzc3YTdkYjVjMWE5NTQxNyJ9.t1cAat3gcsVM7pEmh4v3eqCGJ8x5yCyno29.31e3d074dd6d9ec6513cc9759b336784b1d4c5f2ed9a7dc4daeb7d070f2e1c90). Your browser runs six checks on public data of both chains. Then press "Try to cheat". It was 1.50 USDT, requested, paid from shielded ZEC and settled on the public app on 2026-12-26, between our own wallets. [Sent on Zcash](https://blockchair.com/zcash/transaction/31e3d074dd6d9ec6513cc9759b336784b1d4c5f2ed9a7dc4daeb7d070f2e1c90), [delivered](https://bscscan.com/tx/0x7066a0aea8cde6404014e368999b4dd88acaaf86ff79698b409afa4ff2e1861f) and [settled](https://bscscan.com/tx/0xf3b0b60013ca5152a4f97709217f01a728a7c73271361bdea87696b2726e7f46) on BNB Chain. The same check [on the command line](../packages/verify-cli/README.md).

**Then the whole path, simulated.** No wallet, no money: [payeeonly.vercel.app](https://payeeonly.vercel.app). Or [run it yourself](../README.md#run-it); that opens the form of step 1 directly.

1. **The payee asks.** Press "Try it without a wallet". The form holds an example. Press "Fix the terms", then "See what the payer sees".
2. **The payer pays.** Press "Connect Noir Wallet" and "Approve". Tick "I accept the terms of use". Press "Pay from shielded ZEC" and "Approve". Time then runs faster by itself.
3. **Anyone checks.** Press "Anyone checks" at the top, "Settle to the payee", "Approve". Six checks pass.
4. **Cheat.** Press "Try to cheat", then "Ten times the amount". The changed receipt has another address. The page says "Not verifiable" and names the check that refused it.

**With trouble:** press "Start over", confirm, and make a request again. Before you pay, choose "The answer of the wallet gets lost" under "Make something go wrong". The page then says "Do not pay again yet".

## The five criteria

| Criterion | Short answer | Proof |
|---|---|---|
| **Functionality** | Mainnet: four payments from shielded ZEC, all settled to the payee, one of them through the public app. Each reached BNB Chain in under 5 minutes ([ids](../README.md#what-is-proven-today)). In the path above wallets, route and chains are simulated; adapter, address, payment rules and the six checks are the code of the real pages. 121 contract tests pass, 7 on a mainnet fork, 6 of these with the real USDT contract | [What is simulated](WEB.md#2-the-simulation), [tests](../README.md#what-is-proven-today) |
| **ZEC adoption** | A holder pays a USDT bill straight from shielded ZEC: no exchange, no BNB, no move to a transparent address of their own first. Native ZEC, through Noir Wallet's Zcash Wallet Adapter | [The call](../packages/session/src/browser/wallet.ts), [does the route take it?](../spikes/06-shielded-deposit-survey/README.md) |
| **BNB Chain value** | People without BNB can pay sellers on BNB Chain, and the USDT arrives there. Any contract can wait for the public record: our example sale hands over an NFT when it says paid, and has done so on mainnet, paid from shielded ZEC (seller and buyer were ourselves) | [The handover](https://bscscan.com/tx/0x9812a76ddc354376402e101ca893d6223ffdfa4ca3fdee4b554690842d872a67), [evidence](../evidence/sale/sale-45e94070600418700ae6f19bdbdf0ed53ea2ad1c668c966ade4e8d9d289583ed.json), [Locked sale](../examples/locked-sale/README.md) |
| **User experience** | Easy: open a link, approve one payment, no account. Secure: the page says before what becomes public, asks the wallet once per deposit address (again only after a decline), and warns when the bridge for ZEC stands still. Weak point: somebody needs a little BNB to settle | "With trouble" above, [rules](SESSION.md#2-rules-that-never-bend) |
| **Adoption potential** | Who: a freelancer or shop that bills in USDT, and the bookkeeper who must see which bill was paid. Why it can last: no server of ours stores anything, the contracts have no owner, the whole request is in its link. No users yet, and we claim no business model: we take no fee. Next is a bill paid by somebody who is not us | [For developers](../README.md#for-developers) |

## What is new

Paying USDT from shielded ZEC is not new. Wallets have swaps, Zodl's CrossPay [delivers the exact amount](https://support.zodl.com/article/24-using-crosspay-to-spend-zec), and another entry of this track has shown it on BNB Chain mainnet. That is the payer's half. We add the payee's half:

- **Terms that nobody can alter.** They are hashed into the address. One cent more is another address.
- **One way out.** What arrives can only move to the payee. No owner, no fee of ours, no upgrade path.
- **A receipt for a third person**, checked on public data in the reader's browser.

## Privacy

> The payer's funds stay shielded: the payment reveals no balance, history or shielded address of the payer. The payment itself is public (amount, time, payee), and the refund address the payer supplies is publicly linked to it.

## Not done or not proven

- With real wallets the web app has been used once, by us: Noir Wallet for the payment and MetaMask for the settle. The three payments before went through our two local test pages, which use the same library. Nobody else has paid with it yet.
- 8 to 15 minutes per payment is our estimate. The four payments that we measured took under 5 minutes each, which is too few to change it.
- The route is a third party: it can delay, hold, refuse or refund, and stops at times.
- The source of the contracts is in this repository, not on the explorers yet. BscScan shows bytecode only.
- Paying needs Noir Wallet in desktop Chrome.
- AI agents made the reviews; there was no outside audit. [All limits](../README.md#limits)

## Install and integrate

Node 24.2 or newer and pnpm 10: [five commands](../README.md#run-it). In a contract, "paid" is one read:

```solidity
(uint256 totalPaid,,,) = factory.invoices(invoiceId);
if (totalPaid < amountDue) revert NotPaidYet();
```

Compute the id from your own terms: alone it says nothing about token, payee or amount.

[Origin and licence](../README.md#licence-and-credits)
