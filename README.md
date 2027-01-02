<p align="center">
  <img src="docs/diagrams/hero.svg" width="100%" alt="Payee Only. Ask in USDT, get paid from shielded ZEC. The picture shows a payment going from the shielded pool of Zcash to the address of the request on BNB Chain and on to the payee. Six gates on its way stand for the six things that anyone can check afterwards.">
</p>

<p align="center">
  <a href="https://payeeonly.xyz"><b>Open the app</b></a> ·
  <a href="https://payeeonly.xyz/demo/new"><b>Try it without a wallet</b></a> ·
  <a href="https://payeeonly.xyz/r#v1.eyJjIjo1NiwidCI6IjB4NTVkMzk4MzI2Zjk5MDU5ZkY3NzU0ODUyNDY5OTkwMjdCMzE5Nzk1NSIsInAiOiIweDMzNkMyMTZFQzFlMWFmOGZGYTRhOWJlZTVGMjc2OGM0YjhiODllNGMiLCJhIjoiMTUwMDAwMDAwMDAwMDAwMDAwMCIsImUiOjE3OTg4OTQ4MDAsInIiOiJXYWxsZXQgY29ubmVjdGlvbiB0ZXN0IiwicyI6IjB4ZDBkYzMwMmQ0YzQwYmNkNTQzNGU0YWNiZjU4MDljMjU0N2YwMzg3MWI2MjU0OGVmYzc3YTdkYjVjMWE5NTQxNyJ9.t1cAat3gcsVM7pEmh4v3eqCGJ8x5yCyno29.31e3d074dd6d9ec6513cc9759b336784b1d4c5f2ed9a7dc4daeb7d070f2e1c90"><b>Check a real receipt</b></a> ·
  <a href="https://payeeonly.xyz/live"><b>Live proof</b></a> ·
  <a href="https://youtu.be/CtShNQ03FH4"><b>Watch the film</b></a> ·
  <a href="docs/JUDGES.md"><b>For judges</b></a>
</p>

<p align="center">
  <a href="https://bscscan.com/address/0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97"><img src="https://img.shields.io/badge/BNB_Chain-mainnet-efdb8a?labelColor=181815" alt="Contracts on BNB Chain mainnet"></a>
  <img src="https://img.shields.io/badge/pays_from-shielded_ZEC-efdb8a?labelColor=181815" alt="Pays from shielded ZEC">
  <a href="https://github.com/duongnq2798/payee-only/actions/workflows/tests.yml"><img src="https://github.com/duongnq2798/payee-only/actions/workflows/tests.yml/badge.svg?branch=main" alt="Tests on GitHub"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-aaa79c?labelColor=181815" alt="MIT licence"></a>
</p>

**Payee Only is a payment link. You ask for an exact amount in USDT on BNB Chain, somebody pays it from shielded ZEC, and anyone can check the receipt without a wallet.**

## Proof: four real payments on mainnet

Real money, no simulation: 1.50 USDT each, paid from shielded ZEC and settled by our contract on BNB Chain. Every link is a public explorer, or a receipt that your own browser checks.

| Date (UTC) | What for | Paid | Sent | Delivered | Settled | Receipt |
|---|---|---|---|---|---|---|
| 26 Dec 2026 | Requested, paid and settled on the public app | 0.00189943 ZEC | [Zcash tx](https://zecblock.com/tx/31e3d074dd6d9ec6513cc9759b336784b1d4c5f2ed9a7dc4daeb7d070f2e1c90) | [USDT in](https://bscscan.com/tx/0x7066a0aea8cde6404014e368999b4dd88acaaf86ff79698b409afa4ff2e1861f) | [USDT to payee](https://bscscan.com/tx/0xf3b0b60013ca5152a4f97709217f01a728a7c73271361bdea87696b2726e7f46) | [Check it](https://payeeonly.xyz/r#v1.eyJjIjo1NiwidCI6IjB4NTVkMzk4MzI2Zjk5MDU5ZkY3NzU0ODUyNDY5OTkwMjdCMzE5Nzk1NSIsInAiOiIweDMzNkMyMTZFQzFlMWFmOGZGYTRhOWJlZTVGMjc2OGM0YjhiODllNGMiLCJhIjoiMTUwMDAwMDAwMDAwMDAwMDAwMCIsImUiOjE3OTg4OTQ4MDAsInIiOiJXYWxsZXQgY29ubmVjdGlvbiB0ZXN0IiwicyI6IjB4ZDBkYzMwMmQ0YzQwYmNkNTQzNGU0YWNiZjU4MDljMjU0N2YwMzg3MWI2MjU0OGVmYzc3YTdkYjVjMWE5NTQxNyJ9.t1cAat3gcsVM7pEmh4v3eqCGJ8x5yCyno29.31e3d074dd6d9ec6513cc9759b336784b1d4c5f2ed9a7dc4daeb7d070f2e1c90) |
| 26 Dec 2026 | The NFT of the example sale | 0.00192604 ZEC | [Zcash tx](https://zecblock.com/tx/45e94070600418700ae6f19bdbdf0ed53ea2ad1c668c966ade4e8d9d289583ed) | [USDT in](https://bscscan.com/tx/0x4f1e7e734435771d55f6189b457ca81576586bdb0a18392ef89b65072538de5e) | [USDT to payee](https://bscscan.com/tx/0x9812a76ddc354376402e101ca893d6223ffdfa4ca3fdee4b554690842d872a67) | [Check it](https://payeeonly.xyz/r#v1.eyJjIjo1NiwidCI6IjB4NTVkMzk4MzI2Zjk5MDU5ZkY3NzU0ODUyNDY5OTkwMjdCMzE5Nzk1NSIsInAiOiIweDMzNkMyMTZFQzFlMWFmOGZGYTRhOWJlZTVGMjc2OGM0YjhiODllNGMiLCJhIjoiMTUwMDAwMDAwMDAwMDAwMDAwMCIsImUiOjE3OTg0MTYwMDAsInIiOiJMb2NrZWQgc2FsZSBvZiBpdGVtIDEgb2YgMHhkQjY3MjQ1MjRCMTRBMkU0NDk4RTQ2NkYzNmE4NTlmRjdmM0U4MTlEIiwicyI6IjB4MjA4MjlhZjc4YWY0NjFkMWE3OGVkYzQ5NTM0NDg2MGY0ZGM5YjczNDliY2ZhNjQ0ZTcyZTg3NDRmMjc2ZWJjNyJ9.t1UbhAk3JBBr8bi93GAbJu5UM6x477TbdPu.45e94070600418700ae6f19bdbdf0ed53ea2ad1c668c966ade4e8d9d289583ed) |
| 26 Dec 2026 | Second test | 0.00187803 ZEC | [Zcash tx](https://zecblock.com/tx/f1fb86d47f3d7315eba59b09a46107696ad57d425df182d35243df6deaa89133) | [USDT in](https://bscscan.com/tx/0x7edf7c5532653e59d40b5563d6e57bda55cf44ed1d69efcb5cdeafdba63baad2) | [USDT to payee](https://bscscan.com/tx/0x69c4dea929e69a3f5749de3b424937031cc0c9cbb990ff6df755f4d0cb9aea07) | [Check it](https://payeeonly.xyz/r#v1.eyJjIjo1NiwidCI6IjB4NTVkMzk4MzI2Zjk5MDU5ZkY3NzU0ODUyNDY5OTkwMjdCMzE5Nzk1NSIsInAiOiIweDMzNkMyMTZFQzFlMWFmOGZGYTRhOWJlZTVGMjc2OGM0YjhiODllNGMiLCJhIjoiMTUwMDAwMDAwMDAwMDAwMDAwMCIsImUiOjE3OTgyNTMzODMsInIiOiJHMSBydW4gMiIsInMiOiIweGJiZmE3OWJhYTg4MjBiYWNhYzEwNzRlYjU3NzY5ZTA1ZTY2ODAzNzZkYWJiMGRiYThjYmQwYTFkMzI3YWFhNmEifQ.t1JrGGKstqoXSyeG1kAtZsBnX9VHzPUbsme.f1fb86d47f3d7315eba59b09a46107696ad57d425df182d35243df6deaa89133) |
| 25 Dec 2026 | First test | 0.00190857 ZEC | [Zcash tx](https://zecblock.com/tx/1c3a19d85e732362ff1912e3983bdeea2cf64de75d8cd0257e4d3dcfb608f86b) | [USDT in](https://bscscan.com/tx/0xb3ba287b241ed8c932e78b977a3d05f5822dceef5621d27bb2a8ea31ff8698a3) | [USDT to payee](https://bscscan.com/tx/0x5b52d1e2cd44dc6ec7a6076921eca4b94859dba88b5823c03672d820bb31a5dd) | [Check it](https://payeeonly.xyz/r#v1.eyJjIjo1NiwidCI6IjB4NTVkMzk4MzI2Zjk5MDU5ZkY3NzU0ODUyNDY5OTkwMjdCMzE5Nzk1NSIsInAiOiIweDMzNkMyMTZFQzFlMWFmOGZGYTRhOWJlZTVGMjc2OGM0YjhiODllNGMiLCJhIjoiMTUwMDAwMDAwMDAwMDAwMDAwMCIsImUiOjE3OTgyMjM3NzIsInIiOiJHMSBydW4gMSIsInMiOiIweDE3ZWFiM2YxYjNjMzMyN2FiYTY4MWUzZDE4ZGQyMDRjMDJjZGY5NDFlMDA5MTQ2ZWE1NTUzMmRjNTJkNTkxY2QifQ.t1fzZ8uX4cKsBBAvN52TpcedRC6qMT6mkP3.1c3a19d85e732362ff1912e3983bdeea2cf64de75d8cd0257e4d3dcfb608f86b) |

All four are between our own wallets. Each time the USDT was at the address of the request less than 3 minutes after the Zcash block, and our verifier says "Paid on time from shielded funds".

- **All four at once:** [payeeonly.xyz/live](https://payeeonly.xyz/live) reads both chains and checks them while you look.
- **The contract:** [`0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97`](https://bscscan.com/address/0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97) on BNB Chain mainnet, [source verified by Sourcify](https://repo.sourcify.dev/56/0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97).
- **The rules under attack:** [1,122 transactions on BNB Chain testnet](evidence/testnet/README.md), 30 of them attempts that the contracts had to refuse, and did.
- **Everything else:** [what is proven today](#what-is-proven-today), and the evidence files of the payments: [first two](evidence/g1/README.md), [sale](evidence/sale), [public app](evidence/app/README.md).

## In one minute

ZEC is the coin of Zcash. *Shielded* ZEC does not show its owner, balance or history on the chain. *Transparent* ZEC shows everything, as USDT does.

Say you rent out a server for 48.50 USDT a month. You type the amount, your wallet and "Server rent, January", and send the link. Your customer opens it with Noir Wallet and approves one payment. They never have to buy USDT or BNB. The USDT arrives at an address made for this bill, and one press, which costs a little BNB, moves exactly 48.50 USDT to your wallet. Your customer sends you the receipt, and your bookkeeper sees which bill was paid.

![One payment in the simulation, step by step: the payee creates the request, the payer approves once in the wallet, the money moves, six checks pass, and a receipt with a changed amount is refused](docs/media/one-payment.webp)

<sub>The simulation on the public site: no wallet, no money, no network. The screens and the rules behind them are those of the real app.</sub>

**Where it stands, 2 January 2027.** The contracts are on BNB Chain mainnet, the app is public, and one of the four payments above went through it from the request to the settle. Built for the BNB Privacy Hackathon, track Shielded Labs x NoirWallet.

**Contents:** [Proof](#proof-four-real-payments-on-mainnet) · [Problem](#the-problem) · [How it works](#how-it-works) · [What you get](#what-you-get) · [All evidence](#what-is-proven-today) · [Live data](#live-from-both-chains) · [Architecture](#architecture) · [Get started](#get-started) · [For developers](#for-developers) · [Privacy](#who-sees-what) · [Security](#security-and-reliability) · [Roadmap](#roadmap)

## The problem

Somebody holds shielded ZEC and gets a bill in USDT. Today they can sell on an exchange and withdraw, or pay from their wallet through a swap, as [CrossPay](https://support.zodl.com/article/24-using-crosspay-to-spend-zec) in the Zcash wallet Zodl does.

That solves the payer's half. The seller sees a transfer that comes from a bridge, and a USDT transfer has no field that says which bill it pays. With two customers who owe the same amount, the seller cannot tell who has paid. What is missing is the payee's half:

- a request whose terms nobody can change afterwards,
- a public record that says "paid", which a shop or a contract can read,
- a receipt that a third person can check.

## How it works

![The payee asks and sends a link. The payer opens it, sees the price and what will be public, and approves once. The payment goes over Zcash and the route to the address of the request on BNB Chain, is settled, and reaches the payee. Anyone can open the receipt, which runs six checks and gives one verdict.](docs/diagrams/user-flow.svg)

- **The payee asks.** Amount, wallet, expiry and a reference become the terms. An address on BNB Chain is computed from them, and the link carries them.
- **The payer pays.** They open the link, connect Noir Wallet, and see the price and what will be public. One approval sends the ZEC from the shielded pool.
- **The route converts.** NEAR Intents, a public cross-chain service, takes the ZEC and delivers exact USDT to the address of the request.
- **Anyone with the link settles.** One transaction moves the USDT to the payee. Whoever sends it pays a small network fee in BNB; the money can go nowhere else.
- **Anyone checks.** After paying, the payer gets a receipt link to pass on, and the payee can find it without asking. It runs six checks on public data and says what they support.

**The name.** A cheque crossed with two strokes and the words "account payee" can be paid to the named payee and to nobody else. The contract does the same to an address, and the two strokes are our mark.

## What you get

| | What it does | Why it matters |
|---|---|---|
| **The terms are the address** | The address is computed from token, amount, payee, expiry and a fingerprint of the reference. The fingerprint is mixed with random data (a salted hash), so nobody can guess the text from it | One cent more is another address. Nobody can alter a request, not even its author |
| **One way out** | Two small contracts without owner, fee, pause or upgrade. Anyone may press settle, only the payee can receive | From there on you trust code that you can read, not us. A wrong token sent there can be moved too, and only to the payee |
| **One payment, not two** | The wallet is asked once per deposit address, unless it said that the payer declined. After an unclear answer the request stays locked | A lost answer does not lead to a second payment by mistake in the same browser |
| **A receipt that does not overclaim** | Six checks in the reader's browser, nine verdicts | "Paid on time from shielded funds" is said only when the data supports it. With one Zcash source the verdict says so |
| **The payer can say "that was me"** | A shielded payment names no sender. Noir Wallet signs the receipt with the key of the refund address, and anyone checks the signature in the browser | A payer can claim an order or answer a question about a payment, and tells only the person they choose |
| **Shield, then pay, on one page** | ZEC that came from an exchange is transparent. The page has Noir Wallet shield it and goes on when it can be spent | Nobody has to leave the request to get ready for it |
| **"Paid" is one read** | Any contract or server can read the settlement record | Ship an order or hand over an NFT without a webhook, key or account |

![A real receipt in the public app: 1.50 USDT, paid on time from shielded funds, six checks passed](docs/media/real-receipt.png)

<sub>A real receipt, paid through the public app between our own wallets. <a href="https://payeeonly.xyz/r#v1.eyJjIjo1NiwidCI6IjB4NTVkMzk4MzI2Zjk5MDU5ZkY3NzU0ODUyNDY5OTkwMjdCMzE5Nzk1NSIsInAiOiIweDMzNkMyMTZFQzFlMWFmOGZGYTRhOWJlZTVGMjc2OGM0YjhiODllNGMiLCJhIjoiMTUwMDAwMDAwMDAwMDAwMDAwMCIsImUiOjE3OTg4OTQ4MDAsInIiOiJXYWxsZXQgY29ubmVjdGlvbiB0ZXN0IiwicyI6IjB4ZDBkYzMwMmQ0YzQwYmNkNTQzNGU0YWNiZjU4MDljMjU0N2YwMzg3MWI2MjU0OGVmYzc3YTdkYjVjMWE5NTQxNyJ9.t1cAat3gcsVM7pEmh4v3eqCGJ8x5yCyno29.31e3d074dd6d9ec6513cc9759b336784b1d4c5f2ed9a7dc4daeb7d070f2e1c90">Run its six checks yourself</a>, then press "Try to cheat".</sub>

## What is proven today

**On mainnet:** [four payments from shielded ZEC](#proof-four-real-payments-on-mainnet), all settled to the payee. The table with every transaction stands at the top of this page.

### Live from both chains

[**Open the proof page**](https://payeeonly.xyz/live). It has no server of ours behind it: your browser asks public services while you look, and each number says when it was read or measured. These are pictures of it from 2 January 2027.

[![A table of our four payments with amount in USDT, amount in ZEC, seconds, and links to both chains. Each one has a tick and the words: Paid on time from shielded funds](docs/media/live-receipts.png)](https://payeeonly.xyz/live)

<sub>**Your browser as the auditor.** This table starts with only the names and the links of the four payments. Amounts and times are read again from public services, and the verdicts are worked out on your device, each time the page is opened.</sub>

[![All the ZEC on the bridge over a day as a curve, and our four payments as bars: 125, 173, 80 and 76 seconds](docs/media/live-data.png)](https://payeeonly.xyz/live)

<sub>**Left:** all the ZEC that the bridge of this route holds, read every two hours over a day. This is everybody's. **Right:** our four payments, in seconds from the Zcash block to the USDT at the address of the request.</sub>

### How fast the route takes shielded ZEC

Before our own first payment we measured the route on other people's. In 24 hours 473 deposits to one-time addresses of the kind our payments use came only from shielded pools. The bridge took 472 of them in full, from 0.0014 to 380 ZEC, half of them within 72 seconds of their Zcash block. The one refused was below the minimum.

[![The 472 deposits that the bridge took, as points: the amount in ZEC from left to right, the seconds until the bridge took it from bottom to top. Most lie between 30 and 150 seconds, at small and at large amounts alike](docs/media/live-deposits.png)](https://payeeonly.xyz/live)

| Amount | Deposits | Half taken within | Nine of ten within |
|---|---:|---:|---:|
| Below 0.01 ZEC | 84 | 74 s | 108 s |
| 0.01 to 0.1 ZEC | 100 | 72 s | 123 s |
| 0.1 to 1 ZEC | 130 | 72 s | 145 s |
| 1 to 10 ZEC | 112 | 77 s | 134 s |
| 10 ZEC and more | 47 | 61 s | 108 s |

<sub>22 and 23 December 2026. Counted once more for 27 and 28 December: 312 of 313, half within 73 seconds. [How we counted, and how to repeat it](spikes/06-shielded-deposit-survey/README.md), [the points](spikes/06-shielded-deposit-survey/evidence/points-2026-12-22.json). We kept two digits of each amount and the seconds, nothing else.</sub>

### The rules, tried on a public testnet

On 29 December 2026 we sent 1,122 transactions to BNB Smart Chain testnet: 47 cases, each with its expected end written down before, and 500 bills with amounts and payments drawn from a seed. All of them ended as expected. 30 calls had to be refused. We sent those too, so the refusals are on the chain.

[![Left: the 122 transactions of the 47 cases as marks in eight groups, 30 of them crosses for calls that the contracts refused. Right: the 500 drawn bills as points, asked amount against paid amount. 304 were paid exactly and lie on a line, 91 were paid too much and lie above it, 105 too little and lie below it](docs/diagrams/testnet-run.svg)](evidence/testnet/README.md)

| Try this | What the contract does | On testnet |
|---|---|---|
| Pay the exact amount | All of it reaches the payee, and the bill is recorded as paid | [settled](https://testnet.bscscan.com/tx/0xcf6426d1526bbaf96cd41afa9f804daeaaffd11fe3b5a6331dd525dcdd2d8f4a) |
| Settle with another payee | Refused. The money stays at the address of the bill | [refused](https://testnet.bscscan.com/tx/0xd3b073f363e2fbdecc312f6ebf61587d277963914bdc627dda16800e893ccb9b) |
| Take the money out past the factory | Refused | [refused](https://testnet.bscscan.com/tx/0xdd01c7bcecbc9d659ff624d2b3afbbd5c2e2ec17b84d594b1ce2beb929f01657) |
| Pay with a token that calls back while it is moved | Both calls from inside are stopped. The other bill keeps its money | [settled](https://testnet.bscscan.com/tx/0x41fbef7f90b56a7ed79f2288e44639eb621c8ab83ce9d31aa2f591e0a9922fcf) |
| Settle twenty bills at once, one of them unpaid | The nineteen paid ones are settled in one transaction | [settled](https://testnet.bscscan.com/tx/0x00c4d59e34372b2afed31bb67d9ec84ee439f701ce698a9506dcce9601355b03) |
| Take the item with one base unit missing | Refused. With the last unit paid, the buyer has it | [refused](https://testnet.bscscan.com/tx/0x570edeeeec618c81c840d102bad9940a1408a769dabc8ce5f512f348d81f325b), then [handed over](https://testnet.bscscan.com/tx/0x882beb520723b40059d9bad0022be2229318dc8b5915e33a7d86fdc73b6e6138) |

The [factory on testnet](https://testnet.bscscan.com/address/0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97) has the same address and the same code as on mainnet. The tokens are test tokens without value, and no ZEC is involved: the payments from shielded ZEC are the four on mainnet above.

[All 47 cases and 500 bills, with every transaction](evidence/testnet/README.md). To check them again without a wallet or a key ([how it works](examples/testnet/README.md)):

```sh
pnpm install
pnpm --filter @zecpay/core build
pnpm --filter @payeeonly/testnet run check
```

It asks a public node and compares 3,972 facts in about half a minute.

### What else can be checked

| What | Fact | Where |
|---|---|---|
| Contracts | 140 tests pass; 8 of them run on a fork of BNB Chain mainnet, 7 of these with the real USDT contract. 116 single changes to the code were each caught by a test. A hostile world of tokens and payees made 450,000 calls against nine rules, and none broke | [contracts/](contracts/README.md) |
| Library | 1,554 tests pass (47 more are opt-in: they need the live network or a local chain) | [packages/core/](packages/core/README.md) |
| App without its screens | 1,724 tests pass: create a request, shield, pay, settle, sign, check | [packages/session/](packages/session/README.md) |
| Contracts can wait for a payment | An example sale hands over an NFT when the record says paid: 38 tests, 4 of them on a fork. On 2026-12-26 it [did so on mainnet](https://bscscan.com/tx/0x9812a76ddc354376402e101ca893d6223ffdfa4ca3fdee4b554690842d872a67), paid from shielded ZEC. We were both seller and buyer. An example shop server without a key: 28 tests | [examples/](examples/README.md), [evidence](evidence/sale/sale-45e94070600418700ae6f19bdbdf0ed53ea2ad1c668c966ade4e8d9d289583ed.json) |
| Same address everywhere | Solidity and TypeScript compute the same ids and addresses from shared test vectors | [contracts/test-vectors/](contracts/test-vectors/invoices.json) |
| Factory on BNB Chain | [`0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97`](https://bscscan.com/address/0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97), at the predicted address. The address is computed from the code of our build, so anyone can repeat the check. Sourcify has compiled the published source again: it gives the same code as on the chain | [how to check](contracts/README.md#reproduce-the-prediction), [deployment](contracts/deployments/56.json), source of the [factory](https://repo.sourcify.dev/56/0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97) and the [vault](https://repo.sourcify.dev/56/0x9A2aBf43351Ef70c130A7a73EDa0a242dA5E69E4) |
| Can a payer be warned when the ZEC bridge stands still? | Yes, from public data, before the wallet is asked. In 26 hours of past data the rule warns twice: once during planned maintenance, and once in another hour of real trouble | [spikes/08](spikes/08-bridge-pulse/README.md) |

Eight adversarial reviews of the logic of the app, made by AI agents, and long random runs found 99 defects, all fixed. On 31 December 2026 the whole path from ZEC to the settled USDT was attacked twice more: what the first attack confirmed was fixed or written down in the [specification](docs/SPEC.md), then others attacked the result. Their tools stay in the repository: [sources that lie](packages/core/test/adversary), [hostile payments](packages/session/test/pay/walks.ts) and [the mutation check](contracts/tools/mutate.mjs).

## Architecture

![The app runs in the browser: four pages over two packages. It asks Noir Wallet once per payment, asks the route for price and status, and reads both chains from public services. The payment goes from Noir Wallet over Zcash and the route to the address of the request on BNB Chain. InvoiceFactory makes that address pay the payee.](docs/diagrams/system-architecture.svg)

**The whole system.** Ours are the pages in the browser and two contracts. Noir Wallet, the route and both chains are used as they are. There is no server of ours between them that could hold money or change terms. Even without our site, the link and the open contracts are enough to settle a request.

![A receipt is checked against the reader's own computation, three Zcash services, the record of the route and BNB Chain. All six checks have to pass for the best of nine verdicts.](docs/diagrams/receipt-checks.svg)

**A receipt.** Nothing in the link is believed. The address is computed again on the reader's device, two independent Zcash services have to agree, and the verdict names what is missing.

**One payment.** The app writes the attempt down before it asks the wallet. If the answer gets lost, it knows that something may be on its way and starts no second payment. [Picture, step by step](docs/ARCHITECTURE.md#one-payment).

More pictures and the reasons behind them: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (one payment, data flow, modules, deployment).

## Get started

### Try it

Nothing to install: open [payeeonly.xyz/demo/new](https://payeeonly.xyz/demo/new). The form holds an example. Press "Create the request", pay with the simulated wallet, open the receipt, and press "Try to cheat". "Make something go wrong" lets the price move, the wallet decline or its answer get lost, or starts with ZEC that is not shielded yet.

To pay for real you need [Noir Wallet](https://chromewebstore.google.com/detail/noir-wallet/mfoghjbpfanobmnoemoepenjjcmfpmdn) with shielded ZEC in desktop Chrome, or another Zcash wallet that can pay an exact amount of USDT. The [user guide](docs/USER_GUIDE.md) shows every step.

### Run it

You need [Node](https://nodejs.org) 24.2 or newer and [pnpm](https://pnpm.io) 10.

```sh
pnpm install
pnpm --filter @zecpay/core build
pnpm --filter @payeeonly/session build
pnpm --filter @payeeonly/checkout build
pnpm --filter @payeeonly/web build
pnpm --filter @payeeonly/web start
```

Then open <http://localhost:5175/demo/new>.

The web app needs no environment variables, API keys or accounts. That is the production build, served with the same security headers as the public site.

### Test it

```sh
pnpm --filter @zecpay/core test
pnpm --filter @payeeonly/session test
```

The contracts need [Foundry](https://getfoundry.sh):

```sh
cd contracts
npm ci
forge test
```

Without network: `SKIP_FORK=1 forge test`, in PowerShell `$env:SKIP_FORK="1"; forge test`. That is how [GitHub runs them](https://github.com/duongnq2798/payee-only/actions/workflows/tests.yml) at every change, together with all TypeScript tests and the build of the app.

Development server, all settings, deployment and the browser drives: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## For developers

A payment is a link, and "paid" is one read of a public contract. No API key, no webhook, no account.

**Make a request:**

```ts
import { encodePayLink, invoiceAddress } from '@zecpay/core'

const address = invoiceAddress(terms, deployment)   // computed, not asked for
const link = encodePayLink('https://payeeonly.xyz', terms, deployment)
```

`terms` are chain, token, payee, amount, expiry, reference and a random salt; `deployment` holds the two contract addresses. [The whole program](docs/API.md#library).

**Wait for it in a contract:**

```solidity
(uint256 totalPaid,,,) = factory.invoices(invoiceId);
if (totalPaid < amountDue) revert NotPaidYet();
```

Compute the id from your own terms: an id that somebody hands you says nothing about token, payee or amount. The record changes when somebody calls [`settle`](docs/API.md#settle), not when the USDT arrives. [LockedSale.sol](examples/locked-sale/src/LockedSale.sol) shows it whole.

**Check a receipt in a script:**

```sh
pnpm --filter @zecpay/core build
pnpm --filter @payeeonly/verify build
node packages/verify-cli/dist/main.js "<receipt link>" --json
```

Exit code 0 means: paid on time from shielded funds.

| Start here | For |
|---|---|
| [docs/API.md](docs/API.md) | Terms, links, contract functions, errors, the services behind it |
| [docs/CHECKOUT.md](docs/CHECKOUT.md) | A payment button for a shop: two files and no account, [shown on a page](https://payeeonly.xyz/shops) and with an invented shop in the simulation |
| [examples/](examples/README.md) | A link, a shop server and an NFT sale, all with code that runs |
| [packages/verify-cli/](packages/verify-cli/README.md) | The command for receipts, with its exit codes |

Use the packages from this repository: [how to build and add them](docs/API.md#library).

## Who sees what

> The payer's funds stay shielded: the payment reveals no balance, history or shielded address of the payer. The payment itself is public (amount, time, payee), and the refund address the payer supplies is publicly linked to it.

| Who | Sees | Does not see |
|---|---|---|
| Anyone watching Zcash | A transaction without transparent inputs that pays an amount to a one-time address | Which shielded funds paid it |
| The same person, if they look up that address in the route's public status | The address of the request on BNB Chain and the payer's refund address, through the route's public status | The payer's shielded balance and history |
| The route's operator | Both sides, the refund address and the payer's IP address | The payer's shielded history |
| Anyone watching BNB Chain | USDT from the bridge to the address of the request, then to the payee; a salted hash of the reference; through NEAR's public records also the Zcash transaction and the refund address | The text of the reference |
| Whoever has the pay link or the receipt link | All terms, with the text of the reference. The receipt link also names the Zcash transaction | The payer's shielded balance and history |
| The public services that a page asks, and its host | An IP address. The services also see which address or transaction is looked up, and nodes of BNB Chain the payee, amount and expiry of a request. The host sees only which page is opened | The text of the reference |
| Us | Nothing about a request. The terms stand after the `#` of the link, which a browser does not send | |

Before a payer pays, the app looks up whether their refund address already has a public history, and says so. [Where each piece of data goes](docs/ARCHITECTURE.md#data-flow), and [what each service learns](docs/TERMS.md#8-what-is-public-and-what-we-store).

## Security and reliability

What is built and tested today:

- **Contracts.** No owner, no upgrade path, a guard against re-entry. Nobody can redirect a payment; what arrives can leave only to the payee.
- **Pinned addresses.** The factory's address is built into the app. A link cannot name another one, and a quote that names another recipient, amount or refund address is refused.
- **Signed quotes.** The route signs its quotes. The app checks that signature before it asks the wallet, so a deposit address that was changed on the way is never paid.
- **Price limits.** More than 2% above the price on the screen asks the payer again. More than 10% is refused. The price is also compared with ZEC pools on BNB Chain: more than 5% above them asks the payer again.
- **Requests from 1.50 to 500 USDT.** The app keeps amounts small in this first version. The contracts have not been audited.
- **A strict policy for each page.** The start page, the page for shops and the simulation may talk to nobody, the others only to the services they need. No inline scripts, no cookies, no analytics.
- **Text from outside is not trusted.** Answers of services are cut, and hidden characters are written out before they are shown.
- **Services can fail.** A receipt compares nodes of two BNB Chain operators and asks three Zcash services. A check that got no answer counts as not passed.

Found a weakness? Open an issue that says so without the details and ask for a private way to send them. Please do not use other people's payments to show it.

## Built with

| Part | Technology | Why |
|---|---|---|
| Contracts | Solidity 0.8.27, OpenZeppelin 5.6.1, Foundry | Minimal clones make an address per request cheap. Fork tests run against the real USDT |
| Library | TypeScript, viem, noble hashes | The same code in the browser, on a server and on the command line |
| App | React 19, Vite 8, Tailwind CSS 4 | Every page is rendered at build time, so a static host is enough |
| Payment | Noir Wallet through its Zcash Wallet Adapter | It lets an app ask for shielded funds only, and ours always does. The app also uses it to shield ZEC before a payment and to sign a receipt after it |
| Conversion | NEAR Intents, 1Click API | Takes native ZEC and delivers an exact amount of USDT on BNB Chain |
| Reading | ZecBlock, Blockchair, lightwalletd, public BNB Chain nodes | More than one source, none of them ours |

## Project structure

```text
contracts/            The two contracts, their tests, address prediction, deployment
packages/
  core/               Terms, links, addresses, route client, chain readers, the receipt check
  session/            Everything the app decides, without its screens; the simulation
  checkout/           The payment button for shops: two files, no account
  verify-cli/         The command that checks a receipt link
apps/
  web/                The web app
  gate/               The engineering page of the first real payments
examples/
  storefront/         A shop server that holds no key
  locked-sale/        A contract that hands over an NFT once it is paid
  testnet/            The rules as real transactions on testnet, and the check of them
docs/                 Guides, specification, diagrams
evidence/             What the verifier said about each real payment; the run on testnet
spikes/               Small experiments made before building, with their results
```

| Read | To learn |
|---|---|
| [User guide](docs/USER_GUIDE.md) | Asking, paying, settling, checking, and what to do when something goes wrong |
| [Architecture](docs/ARCHITECTURE.md) | How the parts fit together, and why |
| [API](docs/API.md) · [Development](docs/DEVELOPMENT.md) | Using it from code · working on it |
| [Web app](docs/WEB.md) · [Design system](docs/DESIGN_SYSTEM.md) · [Design research](docs/DESIGN_INTELLIGENCE.md) · [Quality report](docs/QA_REPORT.md) | What every page does · how it looks and moves · what that came from · how it was tested |
| [Specification](docs/SPEC.md) · [Product](docs/PRODUCT.md) · [Terms of use](docs/TERMS.md) | The exact rules · who it is for · what a payer accepts |

## Roadmap

| Completed | Planned |
|---|---|
| Contracts on BNB Chain mainnet | Security audit, then a higher limit than 500 USDT |
| Public web app and simulation | Packages on npm |
| Receipt check in browser and command line | More Zcash wallets that the page can ask directly |
| Four real payments between our own wallets, one of them for the NFT of the example sale | Paying the other way, from USDT to ZEC |
| The entry for the BNB Privacy Hackathon, with [a film of every press](https://youtu.be/CtShNQ03FH4) |  |

## Contributing

Ideas and corrections are welcome. Keep a change small, add a test that fails without it, and run the tests above. Texts that a payer reads have to stay true word for word: [the rules](docs/DEVELOPMENT.md#rules-for-a-change) are short.

## Licence and credits

[MIT](LICENSE). One developer wrote this for the hackathon with AI coding agents (Claude Code), which also reviewed each other's work. The first commit dates from 22 December 2026, and no code of an earlier product is in it. This repository is the public version of a private one: its commits keep their dates, and planning notes, design drafts and films are left out.

[Noir Wallet](https://zknoir.com), [NEAR Intents](https://near-intents.org), [Zcash](https://z.cash) and [BNB Chain](https://www.bnbchain.org) are used as they are; we are not their partner. The site carries the licence of every package and font in it in `third-party.txt`. In this repository forge-std (MIT or Apache-2.0), the fonts Host Grotesk and JetBrains Mono (SIL OFL 1.1) and `lightwalletd.proto` (MIT, The Zcash developers) keep their own licences, which are included with them.
