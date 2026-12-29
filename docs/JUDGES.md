# For judges

**Payee Only is a payment request in USDT on BNB Chain, paid from shielded ZEC in Noir Wallet, that anyone can check without a wallet.**

An address on BNB Chain is computed from the payee's terms. The payer approves one payment. A public cross-chain route, NEAR Intents, turns the ZEC into USDT and delivers it to that address. One call, `settle`, which anyone can send, then moves it to the payee and to nobody else. [Picture](diagrams/user-flow.svg)

**The problem.** Somebody holds shielded ZEC and gets a bill in USDT. A swap can pay it, but a USDT transfer has no field that says which bill it pays. With two customers who owe the same amount, the seller cannot tell who has paid, and the payer cannot show a third person that this transfer paid that bill.

**Status, 2026-12-29.** The contracts are on BNB Chain mainnet ([factory on BscScan](https://bscscan.com/address/0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97)), and we have made [four real payments](../README.md#what-is-proven-today) between our own wallets, the last one through the public app. The contracts are tested and have not been audited.

## Three minutes

**First, a real payment.** Open [this receipt](https://payeeonly.vercel.app/r#v1.eyJjIjo1NiwidCI6IjB4NTVkMzk4MzI2Zjk5MDU5ZkY3NzU0ODUyNDY5OTkwMjdCMzE5Nzk1NSIsInAiOiIweDMzNkMyMTZFQzFlMWFmOGZGYTRhOWJlZTVGMjc2OGM0YjhiODllNGMiLCJhIjoiMTUwMDAwMDAwMDAwMDAwMDAwMCIsImUiOjE3OTg4OTQ4MDAsInIiOiJXYWxsZXQgY29ubmVjdGlvbiB0ZXN0IiwicyI6IjB4ZDBkYzMwMmQ0YzQwYmNkNTQzNGU0YWNiZjU4MDljMjU0N2YwMzg3MWI2MjU0OGVmYzc3YTdkYjVjMWE5NTQxNyJ9.t1cAat3gcsVM7pEmh4v3eqCGJ8x5yCyno29.31e3d074dd6d9ec6513cc9759b336784b1d4c5f2ed9a7dc4daeb7d070f2e1c90). Your browser runs six checks on public data of both chains. Then press "Try to cheat". It was 1.50 USDT, requested, paid from shielded ZEC and settled on the public app on 2026-12-26, between our own wallets. [Sent on Zcash](https://zecblock.com/tx/31e3d074dd6d9ec6513cc9759b336784b1d4c5f2ed9a7dc4daeb7d070f2e1c90), [delivered](https://bscscan.com/tx/0x7066a0aea8cde6404014e368999b4dd88acaaf86ff79698b409afa4ff2e1861f) and [settled](https://bscscan.com/tx/0xf3b0b60013ca5152a4f97709217f01a728a7c73271361bdea87696b2726e7f46) on BNB Chain. The same check [on the command line](../packages/verify-cli/README.md).

**All four at once, live.** Open [Live data](https://payeeonly.vercel.app/live). Your browser asks both chains and checks our four real payments, usually in about ten seconds, and within half a minute when one of the public services is slow. Beside them: the newest blocks, the ZEC on the bridge over a day, and how fast 472 of 473 deposits of other people were taken. [Pictures of it](../README.md#live-from-both-chains) are in the README.

**The rules, on testnet.** 1,122 transactions on BNB Smart Chain testnet, 30 of them attempts that the contracts had to refuse, and did: [another payee](https://testnet.bscscan.com/tx/0xd3b073f363e2fbdecc312f6ebf61587d277963914bdc627dda16800e893ccb9b), [the money taken directly](https://testnet.bscscan.com/tx/0xdd01c7bcecbc9d659ff624d2b3afbbd5c2e2ec17b84d594b1ce2beb929f01657), [the item before the payment](https://testnet.bscscan.com/tx/0x2db93ada411eca0c9e72d41b484e1bb42a995f77fd596c8df679f8a4245b2c2c). Test tokens, no ZEC, the same contract code as on mainnet. [Picture and table](../README.md#the-rules-tried-on-a-public-testnet), [every transaction](../evidence/testnet/README.md).

**Then the whole path, simulated.** No wallet, no money: [payeeonly.vercel.app](https://payeeonly.vercel.app). Or [run it yourself](../README.md#run-it); that opens the form of step 1 directly. [This film](https://youtu.be/CtShNQ03FH4) (2:59) shows every press of it, then the real receipt.

1. **The payee asks.** Press "Try it without a wallet". The form holds an example. Press "Fix the terms", then "See what the payer sees".
2. **The payer pays.** Press "Connect Noir Wallet" and "Approve". Tick "I accept the terms of use". Press "Pay from shielded ZEC" and "Approve". Time then runs faster by itself.
3. **Anyone checks.** Press "Anyone checks" at the top, "Settle to the payee", "Approve". Six checks pass.
4. **Cheat.** Press "Try to cheat", then "Ten times the amount". The changed receipt has another address. The page says "Not verifiable" and names the check that refused it.

**With trouble:** press "Start over", confirm, and make a request again. Before you pay, choose "The answer of the wallet gets lost" under "Make something go wrong". The page then says "Do not pay again yet".

**Or pay yourself, for real.** You need Noir Wallet with a little shielded ZEC, and a wallet on BNB Chain with a little BNB, for example MetaMask.

1. Open [New request](https://payeeonly.vercel.app/new). Type a reference, 1.50 and your own address on BNB Chain, press "Fix the terms", then "Copy the link", and open it in a new tab.
2. Connect Noir Wallet, read what becomes public, accept the terms of use, press "Pay from shielded ZEC" and approve. Allow 8 to 15 minutes. In our four payments the USDT arrived less than 3 minutes after the Zcash block.
3. Press "Settle to the payee". The 1.50 USDT is in your wallet, and you have a receipt of your own to check. What it costs you are the fees of the route and of the two networks.

[Every step in the user guide](USER_GUIDE.md).

## The five criteria

| Criterion | Short answer | Proof |
|---|---|---|
| **Functionality** | Mainnet: four payments from shielded ZEC, all settled to the payee, one of them through the public app. Each reached BNB Chain less than 3 minutes after its Zcash block ([ids](../README.md#what-is-proven-today)). In the path above wallets, route and chains are simulated; adapter, address, payment rules and the six checks are the code of the real pages. 121 contract tests pass, 7 on a mainnet fork, 6 of these with the real USDT contract. On testnet 47 cases and 500 bills ended as expected | [What is simulated](WEB.md#2-the-simulation), [tests](../README.md#what-is-proven-today), [testnet](../evidence/testnet/README.md) |
| **ZEC adoption** | A holder pays a USDT bill straight from shielded ZEC: no exchange, no BNB, no move to a transparent address of their own first. Native ZEC, through Noir Wallet's Zcash Wallet Adapter, used for three things: to pay, to shield ZEC that is not shielded yet, and to let the payer sign the receipt | [The call](../packages/session/src/browser/wallet.ts), [does the route take it?](../spikes/06-shielded-deposit-survey/README.md) |
| **BNB Chain value** | People without BNB can pay sellers on BNB Chain, and the USDT arrives there. Any contract can wait for the public record: our example sale hands over an NFT when it says paid, and has done so on mainnet, paid from shielded ZEC (seller and buyer were ourselves) | [The handover](https://bscscan.com/tx/0x9812a76ddc354376402e101ca893d6223ffdfa4ca3fdee4b554690842d872a67), [evidence](../evidence/sale/sale-45e94070600418700ae6f19bdbdf0ed53ea2ad1c668c966ade4e8d9d289583ed.json), [Locked sale](../examples/locked-sale/README.md) |
| **User experience** | Easy: open a link, approve one payment, no account. Secure: the page says before what becomes public, asks the wallet once per deposit address (again only after a decline), and warns when the bridge for ZEC stands still. | "With trouble" above, [rules](SESSION.md#2-rules-that-never-bend) |
| **Adoption potential** | Who: a freelancer or shop that bills in USDT, and the bookkeeper who must see which bill was paid. Why it can last: no server of ours stores anything, the contracts have no owner, the whole request is in its link. We take no fee | [For developers](../README.md#for-developers) |

## What is new

Swaps in wallets solve the payer's half: Zodl's CrossPay, for example, [delivers the exact amount](https://support.zodl.com/article/24-using-crosspay-to-spend-zec). We add the payee's half:

- **Terms that nobody can alter.** They are hashed into the address. One cent more is another address.
- **One way out.** What arrives can only move to the payee. No owner, no fee of ours, no upgrade path.
- **A receipt for a third person**, checked on public data in the reader's browser.

It does this on mainnet today, in exact USDT. The arrival and the payout are read from BNB Chain, and the payment in ZEC from two independent Zcash services.

## Privacy

> The payer's funds stay shielded: the payment reveals no balance, history or shielded address of the payer. The payment itself is public (amount, time, payee), and the refund address the payer supplies is publicly linked to it.

## Install and integrate

Node 24.2 or newer and pnpm 10: [five commands](../README.md#run-it). In a contract, "paid" is one read:

```solidity
(uint256 totalPaid,,,) = factory.invoices(invoiceId);
if (totalPaid < amountDue) revert NotPaidYet();
```

Compute the id from your own terms: alone it says nothing about token, payee or amount.

Published source, compiled again by Sourcify with the same result as on the chain: [factory](https://repo.sourcify.dev/56/0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97), [vault](https://repo.sourcify.dev/56/0x9A2aBf43351Ef70c130A7a73EDa0a242dA5E69E4), [example sale](https://repo.sourcify.dev/56/0xa0510c00C9A577289C1D08111A04bb0a7FF83108).

[Origin and licence](../README.md#licence-and-credits)
