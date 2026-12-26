# Payee Only

Payment requests on BNB Chain that are paid from shielded ZEC, and that anyone can check without a wallet.

**Status, 2026-12-26.** Contracts, library and web app are built and tested, and the whole path can be tried in a labelled simulation without a wallet. The contracts are on BNB Chain. Four [real payments](#what-is-proven-today) have been made between our own wallets: three through our own test pages, and the fourth through the public app. Nothing here is audited. This line changes when that changes.

Built for the BNB Privacy Hackathon, track Shielded Labs x NoirWallet.

**[Open the app](https://payeeonly.vercel.app)**, or [check a real receipt](https://payeeonly.vercel.app/r#v1.eyJjIjo1NiwidCI6IjB4NTVkMzk4MzI2Zjk5MDU5ZkY3NzU0ODUyNDY5OTkwMjdCMzE5Nzk1NSIsInAiOiIweDMzNkMyMTZFQzFlMWFmOGZGYTRhOWJlZTVGMjc2OGM0YjhiODllNGMiLCJhIjoiMTUwMDAwMDAwMDAwMDAwMDAwMCIsImUiOjE3OTg4OTQ4MDAsInIiOiJXYWxsZXQgY29ubmVjdGlvbiB0ZXN0IiwicyI6IjB4ZDBkYzMwMmQ0YzQwYmNkNTQzNGU0YWNiZjU4MDljMjU0N2YwMzg3MWI2MjU0OGVmYzc3YTdkYjVjMWE5NTQxNyJ9.t1cAat3gcsVM7pEmh4v3eqCGJ8x5yCyno29.31e3d074dd6d9ec6513cc9759b336784b1d4c5f2ed9a7dc4daeb7d070f2e1c90) without a wallet: a payment made through this app.

For judges: [three minutes, five criteria, what is not proven](docs/JUDGES.md).

## What it does

A seller asks for an exact amount in USDT and sends a link. The payer opens it with Noir Wallet and approves one payment; the money comes out of shielded ZEC. A public cross-chain route changes the ZEC and delivers exact USDT to an address on BNB Chain that was computed from the terms of the request. From that address the money can go to one place: the payee named in the terms.

![The payee asks for 48.50 USDT and sends a pay link. The payer approves one payment in Noir Wallet and pays from shielded ZEC. From there on everyone can see the payment: sent on Zcash, converted by NEAR Intents, delivered on BNB Chain to the address of this request, settled to the payee. Anyone with the receipt link can check it on public data.](docs/architecture.svg)

White is what the three people have on their screens, orange is what everyone can see. The line of the money changes colour where the payment becomes public. Ours are the app in the three browsers and the two contracts behind the address of the request; Noir Wallet, the route (NEAR Intents) and the two chains are used as they are.

There is no account, no server that stores anything and no admin key, and we take no fee; what the route costs is part of the amount of ZEC that the payer sees before paying. The payer needs no BNB. The payee needs no ZEC and no Zcash software. The last step, from the address of the request to the payee, costs a small network fee in BNB: anybody can press it, and normally the payee does.

The name: a cheque crossed with two parallel strokes and the words "account payee" can be paid to the named payee and to nobody else. The contract does the same to an address.

## The problem

Somebody who holds shielded ZEC and gets a bill in USDT has two ways today. They can sell on an exchange and withdraw. Or they can pay from their wallet through a swap service: Zodl's CrossPay, for example, delivers the exact amount that the payer types ([what we read](research/evidence/wallet-payments-2026-12-23.md)).

That solves the payer's half. The seller gets a transfer from a bridge, and a USDT transfer has no field that says which bill it pays. What the payer can show afterwards is a line in their own wallet. The payee's half is missing: a request whose terms nobody can alter, a settlement that a contract can read, and a receipt that a third person can check.

| | |
|---|---|
| **For ZEC** | Shielded ZEC can pay anything that is priced in USDT on BNB Chain, with one approval. The payer does not have to move the ZEC to a transparent address of their own first |
| **For BNB Chain** | Sellers and contracts on BNB Chain get paid by people who hold no BNB. The contract's record is public: any other contract can wait for it |

## What a payment request adds

- **The terms are the address.** Token, amount, payee, expiry and a salted hash of the reference are hashed into it. Change the amount by one cent and it is another address.
- **One way out.** Two small contracts without owner, fee, pause or upgrade path. Anyone may press settle; only the payee can receive. A wrong token sent there is not stuck, it goes to the same payee.
- **One payment, not two.** The wallet is asked once per deposit address. After an unclear answer the app does not ask again and says how to find out.
- **A receipt that does not overclaim.** It recomputes the address on the reader's device, reads the route's record, two independent Zcash sources and BNB Chain, and says which of nine verdicts the data supports. With one source missing it says so in the verdict.

## What is proven today

| What | Fact | Where |
|---|---|---|
| Contracts | 121 tests pass; 7 of them run on a fork of BNB Chain mainnet against the real USDT contract. 49 single changes to the code were each caught by a test | [contracts/](contracts/README.md) |
| Library | 1,404 tests pass (46 more are opt-in: they need the live network or a local chain) | [packages/core/](packages/core/README.md) |
| App without its screens | 1,389 tests pass: create a request, pay it, settle it, check it. Eight adversarial reviews, made by AI agents, and long random runs found 99 defects, all fixed | [packages/session/](packages/session/README.md) |
| Contracts can wait for a payment | An example sale hands over an NFT when the record says paid: 38 tests, 4 of them on a fork of BNB Chain mainnet with the real USDT contract. On 2026-12-26 it [did so on mainnet](https://bscscan.com/tx/0x9812a76ddc354376402e101ca893d6223ffdfa4ca3fdee4b554690842d872a67): locked first, then paid from shielded ZEC, then handed over ([evidence](evidence/sale/sale-45e94070600418700ae6f19bdbdf0ed53ea2ad1c668c966ade4e8d9d289583ed.json)). Seller and buyer were ourselves, and the NFT was made for this. An example shop server without a key: 29 tests, and a whole order on a local fork | [examples/](examples/README.md) |
| Same address everywhere | Solidity and TypeScript compute the same ids and addresses from shared test vectors | [contracts/test-vectors/](contracts/test-vectors/invoices.json) |
| Does the route take shielded ZEC? | In 24 hours of public data on other people's payments, 472 of 473 registered deposits that came only from shielded pools were credited in full. The one refused was below the minimum. Counted twice, from different sources | [spikes/06](spikes/06-shielded-deposit-survey/README.md) |
| Can a payer be warned when the bridge that credits ZEC stands still? | Yes, from public data, in the browser; the app looks before it asks the wallet. In 26 hours of past data its rule warns twice, both times in real trouble | [spikes/08](spikes/08-bridge-pulse/README.md) |
| Factory on BNB Chain | [`0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97`](https://bscscan.com/address/0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97), deployed on 2026-12-25 at the predicted address. Its code equals our build, compared on two public endpoints | [contracts/deployments/](contracts/deployments/56.json) |
| Payments on mainnet | **Four**, between our own wallets. On 2026-12-25 (UTC), 1.50 USDT for 0.00190857 shielded ZEC: [sent on Zcash](https://blockchair.com/zcash/transaction/1c3a19d85e732362ff1912e3983bdeea2cf64de75d8cd0257e4d3dcfb608f86b), [delivered](https://bscscan.com/tx/0xb3ba287b241ed8c932e78b977a3d05f5822dceef5621d27bb2a8ea31ff8698a3) and [settled](https://bscscan.com/tx/0x5b52d1e2cd44dc6ec7a6076921eca4b94859dba88b5823c03672d820bb31a5dd) on BNB Chain. On 2026-12-26, 1.50 USDT for 0.00187803 shielded ZEC: [sent](https://blockchair.com/zcash/transaction/f1fb86d47f3d7315eba59b09a46107696ad57d425df182d35243df6deaa89133), [delivered](https://bscscan.com/tx/0x7edf7c5532653e59d40b5563d6e57bda55cf44ed1d69efcb5cdeafdba63baad2) and [settled](https://bscscan.com/tx/0x69c4dea929e69a3f5749de3b424937031cc0c9cbb990ff6df755f4d0cb9aea07). The same day, 1.50 USDT for 0.00192604 shielded ZEC, the price of the example sale above: [sent](https://blockchair.com/zcash/transaction/45e94070600418700ae6f19bdbdf0ed53ea2ad1c668c966ade4e8d9d289583ed), [delivered](https://bscscan.com/tx/0x4f1e7e734435771d55f6189b457ca81576586bdb0a18392ef89b65072538de5e) and [settled](https://bscscan.com/tx/0x9812a76ddc354376402e101ca893d6223ffdfa4ca3fdee4b554690842d872a67). Then, on the same day, 1.50 USDT for 0.00189943 shielded ZEC, requested, paid and settled on the public app: [sent](https://blockchair.com/zcash/transaction/31e3d074dd6d9ec6513cc9759b336784b1d4c5f2ed9a7dc4daeb7d070f2e1c90), [delivered](https://bscscan.com/tx/0x7066a0aea8cde6404014e368999b4dd88acaaf86ff79698b409afa4ff2e1861f) and [settled](https://bscscan.com/tx/0xf3b0b60013ca5152a4f97709217f01a728a7c73271361bdea87696b2726e7f46). For all four our verifier says "Paid on time from shielded funds", with three Zcash sources | [evidence/g1/](evidence/g1/README.md), [evidence/app/](evidence/app/README.md) |

## Try it

Online, without a wallet: [payeeonly.vercel.app/demo/new](https://payeeonly.vercel.app/demo/new). On your own computer:

Node 24 or newer and pnpm 10.

```sh
pnpm install
pnpm --filter @zecpay/core build
pnpm --filter @payeeonly/session build
pnpm --filter @payeeonly/web build
pnpm --filter @payeeonly/web start                # then open http://localhost:5175/demo/new
```

That is the app with a simulated wallet, route and chains: no wallet, no money, no network, and every page says so.

1. **The payee asks.** The form holds an example. Press "Fix the terms" and "See what the payer sees".
2. **The payer pays.** Connect the simulated wallet, accept the terms, pay. Time then runs faster by itself, and the eight simulated minutes pass in seconds.
3. **Anyone checks.** Open the receipt, settle it, watch six checks pass. Then press "Try to cheat": change the amount and see which check refuses it.

"Make something go wrong" beside each page lets the price move, the wallet decline, the answer get lost or the bridge stand still.

The tests, with [Foundry](https://getfoundry.sh) for the contracts:

```sh
pnpm --filter @zecpay/core test
pnpm --filter @payeeonly/session test
cd contracts && npm ci && forge test              # SKIP_FORK=1 forge test: without network
```

The first real payments run on an engineering page of their own: [apps/gate/README.md](apps/gate/README.md).

## For developers

A payment is a link, and "paid" is one read of a public contract.

```ts
import { encodePayLink, invoiceAddress } from '@zecpay/core'

const address = invoiceAddress(terms, deployment)   // computed, not asked for
const link = encodePayLink('https://shop.example', terms, deployment)
```

```solidity
(uint256 totalPaid,,,) = factory.invoices(invoiceId);
if (totalPaid < amountDue) revert NotPaidYet();
```

Three ways to use it, from a link to a contract, with code that runs: [examples/](examples/README.md). A receipt can also be checked from the command line, with an exit code for scripts: [packages/verify-cli/](packages/verify-cli/README.md).

The packages are not on npm yet. `@zecpay/*` is a working title that changes to `@payeeonly/*`.

## Who sees what

> The payer's funds stay shielded: the payment reveals no balance, history or shielded address of the payer. The payment itself is public (amount, time, payee), and the refund address the payer supplies is publicly linked to it.

| Who | Sees | Does not see |
|---|---|---|
| Anyone watching Zcash | A transaction without transparent inputs that pays an amount to a one-time address | Which shielded funds paid it |
| Anyone who has that address | The address of the request on BNB Chain and the payer's refund address, through the route's public status | The payer's shielded balance and history |
| The route's operator | Both sides, the refund address and the payer's IP address | The payer's shielded history |
| Anyone watching BNB Chain | USDT from the bridge to the address of the request, then to the payee; a salted hash of the reference | The text of the reference |
| Us | Nothing. The terms stand after the `#` of the link, which a browser does not send | |

Before a payer pays, the app looks up whether their refund address already has a public history, and says so.

## Limits

- The payment itself is public.
- The payer needs Noir Wallet in desktop Chrome. Version 2.3.0 can confirm a payment only in a window of its own, not in its side panel; the app says so.
- The route is a third party. It can delay, hold, refuse or refund a transfer, it stops at times, and it excludes some countries.
- We expect a payment to take roughly 8 to 15 minutes. That is an estimate, not a measurement on payments of our own.
- The contracts are small and tested, but not audited.
- An address of a request is valid on BNB Chain only. Money sent to it on another network is lost.
- A receipt trusts two Zcash services for what a transaction contains, and the route for which transactions belong together. It names them.

## What is where

| Folder | What |
|---|---|
| `contracts/` | The two contracts, their tests, the address prediction, the deployment scripts |
| `packages/core/` | Terms, links, addresses, the route client, readers for Zcash and BNB Chain, the receipt check |
| `packages/session/` | Everything the web app decides, without its screens |
| `packages/verify-cli/` | A command that checks a receipt link |
| `examples/` | An NFT sale and a shop server that are paid from shielded ZEC |
| `apps/web/` | The web app and its simulation ([what each state shows](docs/WEB.md)) |
| `apps/gate/` | The engineering page for the first real payments |
| `docs/` | [Specification](docs/SPEC.md), [positioning](docs/PRODUCT.md), [plan](docs/PLAN.md) |
| `research/`, `spikes/` | What was looked at before building, with sources and dates, and small experiments with their results |
| `design/` | Brief and concept rounds for the web app |
| `video/` | The demo film and the launch film: brief, storyboards and the program that draws them ([video/film/README.md](video/film/README.md)). Script of the live demo |

## Origin and licence

- **When.** The product was written for this hackathon. The first commit is of 22 December 2026, and no code of an earlier product is in it.
- **How.** One developer, with AI coding agents (Claude Code) that wrote code, tests and texts and reviewed each other's work. No outside auditor has looked at it.
- **Licence.** [MIT](LICENSE).
- **Work of others.** Noir Wallet, NEAR Intents, Zcash and BNB Chain are used as they are; we are not their partner. The libraries are named in the `package.json` files. The site is built with a file `third-party.txt` that holds the licence of every package and font in it. One package names no licence yet: the wallet adapter of Noir Wallet, `@rhea-finance/zcash-wallet-adapter`. Its README says that the choice is pending.

Work on the project is recorded in [PROJECT_STATUS.md](PROJECT_STATUS.md).
