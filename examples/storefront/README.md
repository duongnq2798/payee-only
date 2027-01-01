# Example: a storefront that is paid from ZEC

A small invented shop with the [payment button](../../docs/CHECKOUT.md). A visitor orders and pays from shielded ZEC, the shop gets USDT on BNB Chain, and it ships when the contract says so. No webhook, no API key, no account, and no key on the server.

The payer's funds stay shielded: the payment reveals no balance, history or shielded address of the payer. The payment
itself is public (amount, time, payee), and the refund address the payer supplies is publicly linked to it.

## The whole integration

```js
import { createPayment, readPayment, settleCall } from './payee-only-server.js';
const { link, payment } = createPayment({ payee: process.env.PAYEE, amount: '5', reference: 'Order 1007' });
console.log(payment); // store it first
console.log(link); // then show it
const { state, expired } = await readPayment(payment); // later, and as often as needed
if (state === 'paid' || state === 'overpaid') console.log('ship');
if (state === 'arrived') console.log('settle', settleCall(payment)); // for whoever pays the gas
```

| File | |
|---|---|
| `payee-only.ts` | Where the two files of the button come from. In a shop of your own, copy them here and change two lines |
| `shop.ts` | Orders, prices and the rule for shipping |
| `server.ts` | HTTP: what it accepts and what it refuses |
| `pages.ts` | The pages. They work without a script |
| `local.ts`, `try-local.ts` | For the trial without money |

## Run it

Needs Node 24. In the root of the repository:

```sh
pnpm install
pnpm --filter @zecpay/core build
pnpm --filter @payeeonly/checkout build
cd examples/storefront
PAYEE=<your checksummed address> node server.ts        # http://127.0.0.1:5180/
```

**An order there is a real request, and a payment for it is real money.** The links lead to a pay page on this computer, `http://localhost:5175`. Start that one in a second terminal:

```sh
pnpm --filter @payeeonly/session build
pnpm --filter @payeeonly/web build
pnpm --filter @payeeonly/web start
```

Or set `PAY_ORIGIN=https://payeeonly.vercel.app` for links that others can open.

Settings: `PAYEE` (required), `PAY_ORIGIN`, `PORT` (5180), `ORDERS_FILE` (`orders.json`; one server per file), `RPC_URL`. Without `RPC_URL` the shop asks public nodes, and two operators have to agree. With it, that node alone is believed: name one that you run.

Tests: `pnpm test && pnpm typecheck`. `pnpm drive` opens the shop in Chrome with a made-up chain and walks through every state of the button.

## Try it without money

Needs Foundry (`anvil`). Use three terminals:

1. `anvil --fork-url https://bsc-dataseed.bnbchain.org`
2. `PAYEE=<address> RPC_URL=http://127.0.0.1:8545 node server.ts`, then open http://127.0.0.1:5180/ and order something. The id of the order is the last part of the page address.
3. `node try-local.ts <order id>`, then look at the order page: it says Paid.

On a local chain the page has no button, because the pay page works with real money. Orders are kept in `orders.json.local`, apart from the real ones. Do step 3 soon: public nodes keep old state for a short time only. When it fails with "missing trie node", start anvil again.

## What to change for a real shop

- Keep orders in a database, and limit how often one visitor can make one: hundreds of open orders of one visitor can block the reading for everybody.
- Settle: by hand in [your requests](https://payeeonly.vercel.app/requests), or with a job on another machine that sends `settleCall` for orders that are `arrived`.
- Keep the look at open orders that `server.ts` takes every minute. A buyer can pay and close the page, and nobody tells you.
- Refunds, partial and second payments are your own business. A payment seen more than a day after the expiry is not shipped by itself here.
- Put the server behind HTTPS, and its public host name into `handle`. It listens on 127.0.0.1 only.

The limits of the button and of the contract: [docs/CHECKOUT.md](../../docs/CHECKOUT.md#limits).
