# Example: a storefront that is paid from ZEC

A shop makes a pay link for a USDT amount on BNB Chain; its terms fix the address that receives the money, and what
arrives there can only move to the shop. A ZEC holder pays the link, anyone calls `settle`, and the shop reads one
record from one contract. No webhook, no API key, no account, no Zcash software, and no key on the server.

The payer's funds stay shielded: the payment reveals no balance, history or shielded address of the payer. The payment
itself is public (amount, time, payee), and the refund address the payer supplies is publicly linked to it.

**State of the project:** the contract is not deployed on BNB Chain yet, and nothing here is audited. The page that opens
a pay link is in [apps/web](../../apps/web) and is not online yet. The links lead to `http://localhost:5175`, where `pnpm --filter @payeeonly/web start` serves it. Until the contract is deployed the order page shows no pay button.

## The whole integration

```ts
import { BNB_RPC_URL, USDT_BNB, chainIdProblem, encodePayLink, readSettlementRecord } from '@zecpay/core';
import { createPublicClient, http, parseUnits, toHex } from 'viem';
const factory = '0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97'; // predicted address: not deployed yet
const terms = { chainId: 56, token: USDT_BNB, payee: process.env.PAYEE as `0x${string}`, amount: parseUnits('5', 18),
  expiry: BigInt(Math.floor(Date.now() / 1000) + 86400), reference: 'Order 1007',
  salt: toHex(crypto.getRandomValues(new Uint8Array(32))) };
console.log(encodePayLink('http://localhost:5175', terms)); // give it to the payer, and store the terms
const client = createPublicClient({ transport: http(process.env.RPC_URL ?? BNB_RPC_URL) });
const problem = await chainIdProblem(client);
if (problem) throw new Error(problem);
const { totalPaid } = await readSettlementRecord(client, { factory, terms }); // later, and as often as needed
if (totalPaid >= terms.amount) console.log('ship');
```

Ship on this read and on nothing else: not because a browser came back, a link was opened or a transfer was seen.
Until the factory is deployed, the read fails. Store `amount` and `expiry` as text: JSON has no bigint (see `shop.ts`).

**Someone has to call `settle`.** When USDT arrives, `totalPaid` stays 0 until anyone sends this transaction and pays its
gas in BNB. The money can only go to you. `wallet` is a viem wallet client, on a machine other than the shop's server:

```js
await wallet.writeContract({ address: factory, abi: invoiceFactoryAbi, functionName: 'settle', args: [toContractTerms(terms)] });
```

## Run it

Needs Node 24. `@zecpay/core` is not published: work in this repository, or copy `packages/core`. In the repository root:
`pnpm install`, then `pnpm --filter @zecpay/core build`. In this folder:

```sh
PAYEE=<your checksummed address> node server.ts        # http://127.0.0.1:5180/
pnpm test && pnpm typecheck
```

Settings: `PAYEE` (required), `PAY_ORIGIN` (the site of the pay page, `http://localhost:5175`), `RPC_URL` (a public RPC),
`PORT` (5180), `ORDERS_FILE` (`orders.json`; one server per file), `DEPLOYMENT` (`56.json`, else `predicted.json`).

## Try it without money

Needs Foundry (`anvil`, `forge`). Run `forge build` in `contracts/` once. Use three terminals:

1. `anvil --fork-url https://bsc-dataseed.bnbchain.org`
2. `PAYEE=<address> RPC_URL=http://127.0.0.1:8545 node server.ts`, then open http://127.0.0.1:5180/ and order something.
   The id of the order is the last part of the page address.
3. `node try-local.ts <order id>`, then reload the order page: it says Paid.

Orders of a local chain are kept in `orders.json.local`, apart from the real ones. The public RPC keeps old state for a
short time only. If step 3 fails ("missing trie node", or a transaction that is never mined), restart anvil and repeat it.

## What to change for a real shop

- Keep orders in a database, not in a file, and limit how often one visitor can make an order.
- Run a job, on another machine, that calls `settle` for open orders. This example reads only when a page is opened.
- The shop believes its RPC, and the newest block can still be replaced. Use a node you run or trust, and read again at
  the `finalized` block before you hand goods over. The default public RPC refused such a read when we tried it.
- Refunds are the shop's own business: money at the request's address can only go to the payee. So are partial and second
  payments, and a payment seen more than a day after the expiry: this example does not ship that one by itself.
- Put the server behind HTTPS, and its public host name into `handle`. It listens on 127.0.0.1 only.

## Limits

- Not deployed yet, not audited. The payer needs Noir Wallet in desktop Chrome.
- A public cross-chain swap service, the route, turns ZEC into USDT on BNB Chain. It takes roughly 8 to 15 minutes by
  our estimate, and it can hold or refund a transfer.
- USDT on BNB Chain only. Funds sent to a request's address on another network cannot be recovered.
