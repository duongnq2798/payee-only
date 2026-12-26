# Evidence of the real sale

`sale-<zcash txid>.json` is written by `pnpm --filter @payeeonly/example-locked-sale evidence`, which reads a finished sale back from public data. It checks the payment as every receipt is checked, the terms the item was locked for, and the order: item locked, USDT arrived, item handed over. When one check fails it writes nothing.

Seller, payer and buyer are the same person, the owner of this project, and the item has no value. The file says so itself. Rehearsals on a local chain are elsewhere, in `examples/locked-sale/run/rehearsal/`, and every file name there starts with `SIMULATED`.
