# payeeonly-verify

Checks a receipt link of Payee Only from public data and says which verdict the data supports. No wallet, no key, no account.

```sh
pnpm install
pnpm --filter @zecpay/core build && pnpm --filter @payeeonly/verify build
node packages/verify-cli/dist/main.js "<receipt link>"          # text
node packages/verify-cli/dist/main.js "<receipt link>" --json   # one JSON object
```

It recomputes the terms, the ids and the address on this computer, reads the route's record, up to three Zcash sources and BNB Chain, and prints what it expected, what it found and who said it.

A link that the payer signed works as well. The last line then says whether the signature is that of the refund address of this payment; the exit code stays that of the verdict.

| Exit code | Meaning |
|---|---|
| 0 | Paid on time from shielded funds |
| 1 | Another final verdict: late, in part, refunded, from transparent funds, or seen by one Zcash source only |
| 2 | Not final yet, or a service did not answer. Run it again |
| 3 | A check contradicts the receipt |
| 64 | Wrong use, or a link that cannot be read |
| 70 | The program itself failed. No verdict |

The services learn the IP address of this computer and which payment is looked up. The verdict trusts them for what they report; it names them.
