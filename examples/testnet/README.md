# The contracts on BNB Smart Chain testnet

Every refusal that the factory and the vault know, the ways to pay a bill, and a sale that waits for its payment, as real transactions that anybody can open, on chain id 97. The factory goes through the same deterministic deployer as on mainnet, so it has **the same address and the same code**: `0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97`.

A refused call is sent as well. The refusal is on the chain, not only in our test output.

| Group | What it shows |
|---|---|
| A. Paying a bill | exact, too little, too much, one base unit short, in two parts, after the due date, two bills with the same amount |
| B. Cheating with the terms | another payee, amount, date, reference or token is another address, and the money does not move |
| C. Calls that make no sense | nothing paid, settled twice, terms that cannot be, a direct grab at the money |
| D. Bills in BNB | paid, topped up, a payee that refuses BNB |
| E. The wrong money | another token or BNB at the address still goes to the payee |
| F. Tokens that misbehave | eleven hostile or odd contracts: false answers, burnt gas, a fee, calls back from inside |
| G. Many at once | twenty bills in one transaction, one of them unpaid |
| H. A contract that waits | the [locked sale](../locked-sale/README.md): no money, no item |

After the cases come bills with amounts, dates and payments drawn from a seed: exact, short and over. Our run has 500 of them.

**[The run of 29 December 2026, with every transaction](../../evidence/testnet/README.md)**: 47 of 47 cases and 500 of 500 bills ended as expected.

The tokens here are test tokens without value, and no ZEC is involved: the route from Zcash has no testnet. The payments from shielded ZEC are on mainnet, under [What is proven today](../../README.md#what-is-proven-today).

## Check a run again

No key and no wallet. It reads the record, asks a public node for every transaction, computes every address again from the terms, compares the contract's own record, and adds up the events. The reason of a refusal was read when the call was sent; the check asks whether it was refused.

```sh
pnpm install
pnpm --filter @zecpay/core build
pnpm --filter @payeeonly/testnet run check
```

## Make a run of your own

Needs [Foundry](https://getfoundry.sh) and a little test BNB.

```sh
(cd contracts && npm ci && forge build)
(cd examples/locked-sale && forge build)
pnpm --filter @payeeonly/testnet run wallet            # makes three throwaway wallets in your home folder and prints where to send test BNB
pnpm --filter @payeeonly/testnet run run --out my-run.json
```

It draws 100 bills; `--volume 500` draws as many as ours. A run that was cut off goes on where it stopped when you start it again.
