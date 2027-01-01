# @payeeonly/checkout

The payment button for shops: [docs/CHECKOUT.md](../../docs/CHECKOUT.md) says how to use it.

| Source | Built file | |
|---|---|---|
| `src/server.ts` | `dist/payee-only-server.js` | For the shop's server. `@zecpay/core` and what it needs of viem are in it |
| `src/button.ts`, `src/link.ts`, `src/watch.ts` | `dist/payee-only-button.js` | The element `<payee-only>` for the shop's page |

`pnpm build` makes both, with their types, and checks them (`scripts/check.ts`): no import, no host that is not on the list, the button at most 5000 bytes in gzip, and the same bytes when it is built again. Build `@zecpay/core` first. `pnpm test` needs no network and no browser.

How the button looks and behaves in Chrome is checked with the example shop: `pnpm --filter @payeeonly/example-storefront drive`.
