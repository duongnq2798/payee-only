# Evidence of a real payment through the public app

`verify-<zcash txid>.json` is the output of `pnpm --filter gate verify` for a payment that was requested, paid and settled on <https://payeeonly.vercel.app> with Noir Wallet and MetaMask. The earlier payments (`evidence/g1/`, `evidence/sale/`) went through our own test pages.

Payee and payer are the same person, the owner of this project. The reference reads "Wallet connection test": the request was made to try the connection and was then paid.

| Step, 2026-12-26 | Time (UTC) | Where |
|---|---|---|
| ZEC mined, from shielded funds, 0.00189943 ZEC | 12:37:05 | [Zcash](https://blockchair.com/zcash/transaction/31e3d074dd6d9ec6513cc9759b336784b1d4c5f2ed9a7dc4daeb7d070f2e1c90) |
| 1.50 USDT at the address of the request | 12:39:10 | [BNB Chain](https://bscscan.com/tx/0x7066a0aea8cde6404014e368999b4dd88acaaf86ff79698b409afa4ff2e1861f) |
| Settled to the payee, when the owner pressed it | about 13:20 | [BNB Chain](https://bscscan.com/tx/0xf3b0b60013ca5152a4f97709217f01a728a7c73271361bdea87696b2726e7f46) |
