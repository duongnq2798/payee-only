# Locked sale

Any contract on BNB Chain can wait for a payment that comes from shielded ZEC. In this example a seller locks one NFT. The buyer pays a payment request from shielded ZEC: a public cross-chain swap service, the route, turns it into USDT on BNB Chain. When the record of `InvoiceFactory` says that the price is paid, anyone can hand the NFT to the address the buyer named. The seller cannot stop that.

The buyer needs no BNB to pay. But somebody has to send the `handOver` transaction and pay its gas. Anyone can, the buyer included; nothing sends it by itself.

This is an example. It is not audited and not deployed. The factory is not deployed on BNB Chain mainnet yet either. Its predicted address is `0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97` (`contracts/deployments/predicted.json`).

- `src/LockedSale.sol` is the sale. Its constructor takes the factory and USDT on BNB Chain, `0x55d398326f99059fF775485246999027B3197955`.
- `src/IInvoiceFactory.sol` is the part of the factory that your own contract needs. Copy this file.

## The three steps

1. **Open.** The seller approves the contract for the NFT and calls `open(item, tokenId, recipient, price, expiry, refHash)`. The contract builds the terms of the request itself, with the caller as payee, and takes the NFT. When `open` is confirmed, the seller sends the buyer the invoice id and the pay link with the same terms. `refHash` and `encodePayLink` in `@zecpay/core` make both from a reference and 32 random bytes of salt; the [storefront](../storefront/README.md) shows how.
2. **Pay.** The buyer checks the sale (next section) and pays the link from shielded ZEC. USDT arrives at the address of the request. It can only move to the seller.
3. **Hand over.** Anyone calls `handOver(invoiceId)`. It settles the request if nobody did yet, reads the record, and moves the NFT to the recipient. If the full price is not there it reverts with `NotPaidYet`.

If the full price is not there 3 days after the expiry, anyone can call `takeBack(invoiceId)` and the NFT returns to the seller. The 3 days are there because money sent before the expiry can arrive after it. They may not be enough, see Limits.

What the payment shows: The payer's funds stay shielded: the payment reveals no balance, history or shielded address of the payer. The payment itself is public (amount, time, payee), and the refund address the payer supplies is publicly linked to it.

## What the buyer checks before paying

The pay link does not mention the NFT or the recipient. Read them from the contract, after the `open` transaction is confirmed:

- The contract is the `LockedSale` code you expect, with the right `factory()` and `token()`.
- `termsOf(invoiceId)` equals the link: token, payee, amount, expiry, and `refHash = keccak256(abi.encodePacked(salt, bytes(reference)))`.
- `factory.invoiceId(terms)`, with the terms of the link, gives the same invoice id.
- `sales(invoiceId)` says `open = true` and names the item contract and token id you want to buy.
- The recipient in `sales(invoiceId)` is your address, and it can hold NFTs. A recipient contract that cannot move an NFT keeps it for good.
- You know the item contract. A dishonest, paused or restricted one can refuse the transfer or move the NFT away. `open` refuses contracts that do not report the final ERC-721 interface: some old ones could never send the NFT out again.
- There is enough time before the expiry.

## Run the tests

You need Foundry and Node.js. The tests use the real factory from `contracts/`.

```sh
(cd ../../contracts && npm ci)   # OpenZeppelin; forge-std is already in the repository
forge test
SKIP_FORK=1 forge test           # without network
```

`test/ForkBnb.t.sol` runs the sale on a local fork of BNB Chain mainnet, with the real USDT contract and the factory at its predicted address. Its payment is a USDT transfer. No test runs the ZEC route.

## Limits

- If the buyer pays only part, the seller has that part and can get the NFT back. The contract returns no money.
- If the route refunds the payment, nothing is handed over.
- Money that arrives after `takeBack` goes to the seller and moves no NFT. This can happen even if the buyer paid in time, when the route holds the money for more than 3 days after the expiry. Pay well before the expiry.
- Money that arrives before `open` is confirmed releases nothing, and `open` then refuses these terms.
- Whatever is paid above the price goes to the seller.
- An NFT sent to the contract without `open` is stuck.
- The seller cannot cancel. The expiry can be at most 365 days ahead.
- One record can be read by many contracts. A seller who uses the same terms in two of them is paid once for two items.
- Use a plain ERC-20 such as USDT as the token. With a token that takes a fee on transfer, the record says more than the seller received. With a token that can pause or freeze accounts, a payment may never move to the seller, and the NFT stays locked with it. Native BNB is refused: a seller contract could decline it.
