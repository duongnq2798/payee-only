# Take a payment from shielded ZEC on BNB Chain

You ask for USDT. The payer opens your link and pays with ZEC; a public cross-chain swap service turns it into USDT at an address that only your request has. From there it can only move to you. Anyone can call `settle`, and then the contract's record says how much you were paid. Three ways to use it, from smallest to largest.

## 1. Only a link

Choose this when you send invoices by hand and look yourself whether they are paid.

```ts
import { BNB_RPC_URL, USDT_BNB, chainIdProblem, decodePayLink, encodePayLink, readSettlementRecord } from '@zecpay/core';
import { createPublicClient, http, parseUnits, toHex } from 'viem';
const deployment = { factory: '0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97', vaultImplementation: '0x9A2aBf43351Ef70c130A7a73EDa0a242dA5E69E4' } as const;
const link = process.argv[2] ?? encodePayLink('http://localhost:5175', { chainId: 56, token: USDT_BNB, payee: process.env.PAYEE as `0x${string}`,
  amount: parseUnits('5', 18), expiry: BigInt(Math.floor(Date.now() / 1000) + 86400), reference: 'Invoice 12',
  salt: toHex(crypto.getRandomValues(new Uint8Array(32))) });
console.log(link); // send it and keep it: the whole request is in it
const terms = decodePayLink(link, deployment);
const client = createPublicClient({ transport: http(process.env.RPC_URL ?? BNB_RPC_URL) });
const problem = await chainIdProblem(client);
if (problem) throw new Error(problem);
const { totalPaid } = await readSettlementRecord(client, { factory: deployment.factory, terms });
console.log(totalPaid >= terms.amount ? 'paid' : 'not settled in full');
```

Save it as `link.ts` in `storefront/` (the library is not published, it resolves only in this repository). `PAYEE=<your address> node link.ts` makes a request. `node link.ts '<your own link>'` reads its record again. It sends nothing and needs no key.

## 2. A server: [storefront](storefront/README.md)

Choose this when visitors order something and your server has to know when to ship. It has no key, no webhook and no account.

```sh
cd examples/storefront && PAYEE=<your address> node server.ts   # http://127.0.0.1:5180/
```

## 3. A contract: [locked-sale](locked-sale/README.md)

Choose this when a contract has to act on the payment, for example hand over an NFT. Copy `locked-sale/src/IInvoiceFactory.sol`.

```solidity
/// The contract fills in token, seller and price itself. The caller only says which request.
function isPaid(uint64 expiry, bytes32 refHash) public view returns (bool) {
    bytes32 id = factory.invoiceId(Terms(token, seller, PRICE, expiry, refHash));
    (uint256 totalPaid,,,) = factory.invoices(id);
    return totalPaid >= PRICE;
}
```

The record does not say who paid. Deliver once per id, to a recipient you stored before the payment, as `LockedSale` does. `locked-sale/run/` prepares one real sale through it, which has not happened yet.

## Four mistakes to avoid

- **Taking the price or the terms from the browser.** A visitor can then pay one base unit to an address of their own, with a correct record. Use your own price list and your own stored terms.
- **Shipping when money has arrived but is not settled.** Only `settle` moves the money to you and writes the record. A transfer seen on the way proves neither.
- **Accepting another chain or another factory.** The same address can exist on a test network, and anyone can deploy a contract that answers "paid". Check chain 56 and pin the factory address in your own code.
- **Comparing only the id.** An id says nothing about the token, the payee or the amount behind it. Build the terms yourself and compute the id from them.

## State of the project

The contract is built and tested but not deployed on BNB Chain mainnet yet and not audited: `0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97` is its predicted address, and until it is deployed nobody can pay a request and reading a record fails. The page that opens a pay link is in [apps/web](../apps/web). It is not online yet, and until the contract is deployed it says that the request cannot be paid.
