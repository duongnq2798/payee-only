# For judges

**Payee Only is a payment request in USDT on BNB Chain, paid from shielded ZEC in Noir Wallet, that anyone can check without a wallet.**

An address on BNB Chain is computed from the payee's terms. The payer approves one payment. A public cross-chain route, NEAR Intents, turns the ZEC into USDT and delivers it to that address. One call, `settle`, which anyone can send, then moves it to the payee and to nobody else. [Picture](architecture.svg)

**Status, 2026-12-26.** The path below is a labelled simulation. The contracts are on BNB Chain, and we have made [three real payments](../README.md#what-is-proven-today) between our own wallets, through our own test pages. Nothing is audited.

## Three minutes

No wallet, no money: [payeeonly.vercel.app](https://payeeonly.vercel.app). Or [run it yourself](../README.md#try-it); that opens the form of step 1 directly.

1. **The payee asks.** Press "Try it without a wallet". The form holds an example. Press "Fix the terms", then "See what the payer sees".
2. **The payer pays.** Press "Connect Noir Wallet" and "Approve". Tick "I accept the terms of use". Press "Pay from shielded ZEC" and "Approve". Time then runs faster by itself.
3. **Anyone checks.** Press "Anyone checks" at the top, "Settle to the payee", "Approve". Six checks pass.
4. **Cheat.** Press "Try to cheat", then "Ten times the amount". The changed receipt has another address. The page says "Not verifiable" and names the check that refused it.

**With trouble:** press "Start over", confirm, and make a request again. Before you pay, choose "The answer of the wallet gets lost" under "Make something go wrong". The page then says "Do not pay again yet".

**A real receipt:** 1.50 USDT, paid from shielded ZEC on 2026-12-26 between our own wallets. [Sent on Zcash](https://blockchair.com/zcash/transaction/f1fb86d47f3d7315eba59b09a46107696ad57d425df182d35243df6deaa89133), [delivered](https://bscscan.com/tx/0x7edf7c5532653e59d40b5563d6e57bda55cf44ed1d69efcb5cdeafdba63baad2) and [settled](https://bscscan.com/tx/0x69c4dea929e69a3f5749de3b424937031cc0c9cbb990ff6df755f4d0cb9aea07) on BNB Chain. Check it yourself: [in the browser](https://payeeonly.vercel.app/r#v1.eyJjIjo1NiwidCI6IjB4NTVkMzk4MzI2Zjk5MDU5ZkY3NzU0ODUyNDY5OTkwMjdCMzE5Nzk1NSIsInAiOiIweDMzNkMyMTZFQzFlMWFmOGZGYTRhOWJlZTVGMjc2OGM0YjhiODllNGMiLCJhIjoiMTUwMDAwMDAwMDAwMDAwMDAwMCIsImUiOjE3OTgyNTMzODMsInIiOiJHMSBydW4gMiIsInMiOiIweGJiZmE3OWJhYTg4MjBiYWNhYzEwNzRlYjU3NzY5ZTA1ZTY2ODAzNzZkYWJiMGRiYThjYmQwYTFkMzI3YWFhNmEifQ.t1JrGGKstqoXSyeG1kAtZsBnX9VHzPUbsme.f1fb86d47f3d7315eba59b09a46107696ad57d425df182d35243df6deaa89133), or [on the command line](../packages/verify-cli/README.md).

## The five criteria

| Criterion | Short answer | Proof |
|---|---|---|
| **Functionality** | Mainnet: three payments from shielded ZEC, all settled to the payee, each in under 5 minutes ([ids](../README.md#what-is-proven-today)). In the path above wallets, route and chains are simulated; adapter, address, payment rules and the six checks are the code of the real pages. 121 contract tests pass, 7 on a mainnet fork with the real USDT contract | [What is simulated](WEB.md#2-the-simulation), [tests](../README.md#what-is-proven-today) |
| **ZEC adoption** | A holder pays a USDT bill straight from shielded ZEC: no exchange, no BNB, no move to a transparent address of their own first. Native ZEC, through Noir Wallet's Zcash Wallet Adapter | [The call](../packages/session/src/browser/wallet.ts), [does the route take it?](../spikes/06-shielded-deposit-survey/README.md) |
| **BNB Chain value** | People without BNB can pay sellers on BNB Chain, and the USDT arrives there. Any contract can wait for the public record: our example sale hands over an NFT when it says paid, and has done so on mainnet, paid from shielded ZEC (seller and buyer were ourselves) | [The handover](https://bscscan.com/tx/0x9812a76ddc354376402e101ca893d6223ffdfa4ca3fdee4b554690842d872a67), [evidence](../evidence/sale/sale-45e94070600418700ae6f19bdbdf0ed53ea2ad1c668c966ade4e8d9d289583ed.json), [Locked sale](../examples/locked-sale/README.md) |
| **User experience** | Easy: open a link, approve one payment, no account. Secure: the page says before what becomes public, asks the wallet once per deposit address, and warns when the bridge for ZEC stands still. Weak point: somebody needs a little BNB to settle | "With trouble" above, [rules](SESSION.md#2-rules-that-never-bend) |
| **Adoption potential** | Who: a freelancer or shop that bills in USDT, and the bookkeeper who must see which bill was paid. Why it can last: no server of ours stores anything, the contracts have no owner, the whole request is in its link. No users yet | [For developers](../README.md#for-developers) |

## What is new

Paying USDT from shielded ZEC is not new. Wallets have swaps, Zodl's CrossPay [delivers the exact amount](https://support.zodl.com/article/24-using-crosspay-to-spend-zec), and another entry of this track has shown it on BNB Chain mainnet. That is the payer's half. We add the payee's half:

- **Terms that nobody can alter.** They are hashed into the address. One cent more is another address.
- **One way out.** What arrives can only move to the payee. No owner, no fee of ours, no upgrade path.
- **A receipt for a third person**, checked on public data in the reader's browser.

## Privacy

> The payer's funds stay shielded: the payment reveals no balance, history or shielded address of the payer. The payment itself is public (amount, time, payee), and the refund address the payer supplies is publicly linked to it.

## Not done or not proven

- No real wallet has been used with the web app yet. The real payments went through our two local test pages, which use the same library.
- 8 to 15 minutes per payment is our estimate. The three payments that we measured took under 5 minutes each, which is too few to change it.
- The route is a third party: it can delay, hold, refuse or refund, and stops at times.
- Paying needs Noir Wallet in desktop Chrome.
- AI agents made the reviews; there was no outside audit. [All limits](../README.md#limits)

## Install and integrate

Node 24 or newer and pnpm 10: [five commands](../README.md#try-it). In a contract, "paid" is one read:

```solidity
(uint256 totalPaid,,,) = factory.invoices(invoiceId);
if (totalPaid < amountDue) revert NotPaidYet();
```

Compute the id from your own terms: alone it says nothing about token, payee or amount.

[Origin and licence](../README.md#origin-and-licence)
