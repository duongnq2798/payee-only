# API

What a developer can use: a link format, a contract on BNB Chain, a TypeScript library, and a command for receipts. There is no HTTP API of ours, because there is no server of ours. So there is also no key, no account and no rate limit from us.

- [Addresses](#addresses)
- [Library](#library)
- [Contract](#contract)
- [Links](#links)
- [Checking a receipt](#checking-a-receipt)
- [Services behind it](#services-behind-it)
- [Errors](#errors)

For a shop there is a [payment button](CHECKOUT.md): two files to copy, one for the server and one for the page, and nothing below is needed.

Whole programs that run, a link, a shop and an NFT sale: [examples/](../examples/README.md).

## Addresses

| | BNB Chain mainnet, chain id 56 |
|---|---|
| `InvoiceFactory` | [`0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97`](https://bscscan.com/address/0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97) |
| `InvoiceVault`, the implementation of the clones | [`0x9A2aBf43351Ef70c130A7a73EDa0a242dA5E69E4`](https://bscscan.com/address/0x9A2aBf43351Ef70c130A7a73EDa0a242dA5E69E4) |
| USDT, 18 decimals | [`0x55d398326f99059fF775485246999027B3197955`](https://bscscan.com/address/0x55d398326f99059fF775485246999027B3197955) |

Write both contract addresses into your own code. Never take them from a link or a request: anyone can deploy a contract that answers "paid".

## Library

`@zecpay/core` is not on npm yet. To try the programs below, run `pnpm install` and `pnpm --filter @zecpay/core build` in the root, save one as `examples/storefront/try.ts`, and start it there with `node try.ts`. For a project of your own, build it here, copy `packages/core` with its `dist` folder, and add it as a `file:` dependency. The main entry runs in a browser and in Node; `@zecpay/core/node` adds one source that needs gRPC, and `@zecpay/core/zcash-block` a proof that a Zcash block holds a transaction.

### Make a request

```ts
import { USDT_BNB, encodePayLink, invoiceAddress } from '@zecpay/core';
import { parseUnits, toHex } from 'viem';

const deployment = {
  factory: '0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97',
  vaultImplementation: '0x9A2aBf43351Ef70c130A7a73EDa0a242dA5E69E4',
} as const;

const terms = {
  chainId: 56,
  token: USDT_BNB,
  payee: '0xb0Ea289C81Dd4037Fb63Fd89324d11491297829d', // an example: put your own address here
  amount: parseUnits('48.50', 18),
  expiry: BigInt(Math.floor(Date.now() / 1000) + 86400),
  reference: 'Server rent, January',
  salt: toHex(crypto.getRandomValues(new Uint8Array(32))),
} as const;

console.log(invoiceAddress(terms, deployment)); // computed, no network
console.log(encodePayLink('https://payeeonly.vercel.app', terms, deployment)); // send this and keep it: all terms are in it
```

Each run makes a new request, because the salt is random.

### See whether it is paid

```ts
import { BNB_RPC_URL, chainIdProblem, decodePayLink, readSettlementRecord } from '@zecpay/core';
import { createPublicClient, http } from 'viem';

const deployment = {
  factory: '0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97',
  vaultImplementation: '0x9A2aBf43351Ef70c130A7a73EDa0a242dA5E69E4',
} as const;

const terms = decodePayLink(process.argv[2] ?? '', deployment); // the link you kept
const client = createPublicClient({ transport: http(BNB_RPC_URL) });
const problem = await chainIdProblem(client); // the same address can exist on another chain
if (problem) throw new Error(problem);
const { totalPaid, pending } = await readSettlementRecord(client, { factory: deployment.factory, terms });
if (totalPaid >= terms.amount) console.log('paid');
else console.log(pending ? 'USDT has arrived: call settle' : 'not paid yet');
```

Compare amounts as `bigint`. JSON has no bigint, so store `amount` and `expiry` as text, or simply the link.

### Settle

**Money that has arrived is not yet "paid".** The record changes only when somebody calls `settle`. The app has a button for it. From code:

```ts
import { invoiceFactoryAbi, toContractTerms, type Terms } from '@zecpay/core';
import type { Account, Address, Chain, Transport, WalletClient } from 'viem';

// wallet: a viem wallet client on BNB Chain, with an account that holds a little BNB
export const settle = (wallet: WalletClient<Transport, Chain, Account>, factory: Address, terms: Terms) =>
  wallet.writeContract({ address: factory, abi: invoiceFactoryAbi, functionName: 'settle', args: [toContractTerms(terms)] });
```

Anyone may send it, and the money can only go to the payee.

### The functions

| Function | Gives |
|---|---|
| `validateTerms(terms, opts?)` | Throws a `TermsError` for terms that are not allowed |
| `invoiceId(terms, factory)` | The id under which the contract keeps the record |
| `invoiceAddress(terms, deployment)` | The address of the request |
| `encodePayLink(origin, terms, opts?)`, `decodePayLink(link, deployment)` | A pay link, and the terms in one |
| `encodeReceiptLink(origin, data, opts?)`, `decodeReceiptLink(link, deployment)` | A receipt link, and what is in one |
| `payerProofMessage(receipt, note, factory)`, `encodeProofLink(origin, receipt, proof, opts?)` | The text for the payer's wallet to sign (`signMessage`), and the receipt link that carries the signature |
| `decodeProofLink(link, deployment)` | A receipt link with or without a signature: `{ receipt, proof }` |
| `checkPayerProof({ receipt, proof, factory, refundTo })` | Whether the refund address of the payment signed it: `signed`, `other` or `unknown` |
| `chainIdProblem(client)` | `null`, or a sentence that says why this node is the wrong one |
| `readSettlementRecord(client, { factory, terms })` | What the contract says about these terms |
| `openBnb(nodes)` | One reader over nodes of several operators at a final block. Two have to give the same answer; when only one could answer, `aloneFor` names it |
| `toContractTerms(terms)`, `invoiceFactoryAbi` | What a call of the contract needs |
| `RouteClient`, `buildQuoteRequest`, `validateQuoteResponse` | The client of the route. Never show a quote to a wallet that has not been validated |
| `checkQuoteSignature(answer, keys?)` | Whether the route signed this answer: `valid`, `invalid`, `missing`, `malformed`, or `unsupported` on a platform without Ed25519. `keys` are `ROUTE_QUOTE_KEYS` when left out. It says that nobody changed the answer on its way, not that the answer fits: ask it and `validateQuoteResponse`, and send nothing unless both agree |
| `checkRecordSignature(answer, keys?)` | The same for the `quoteResponse` of a status record. A record leaves out the `quoteWaitingTimeMs` that the route has signed; when it is absent, its usual values are tried, and `valid` still means that every other signed field is as the route signed it |
| `quoteMessage(answer)` | The bytes that the route signs for an answer, for a test route with a key of its own |
| `compareRouteRecord(record, { depositAddress, recipient, amount, refundTo? })` | Whether a record of the route is about this payment: `fits`, `differs` or `silent` |
| `assessRefundAddress(address, opts?)` | Whether a transparent Zcash address has a public history |
| `askAddressSources(address, sources)` | The same from sources of your own |
| `browserZcashSources()` | Three Zcash sources for a receipt. They read the whole transaction and recompute its id |
| `payerZcashSources()` | The same services for a page that only waits for its payment, in less code: from version 5 on it takes the id as the service gives it (`idCheckedFromBytes: false`). Not for a receipt |
| `looksLikeShieldedAddress(text)` | Whether a text has the form of a mainnet shielded address, as the refund address in a record can have. By its form only: nothing is decoded, and the length is not checked |
| `parseTx(rawHex)` | A Zcash transaction of version 4 to 7 from its bytes, with the id recomputed from them |
| `verifyReceipt(input, sources)` | Six checks and one verdict |
| `proveMined({ txid, height, named?, fetch? })`, from `@zecpay/core/zcash-block` | Reads the block from Blockchair and computes from its bytes that it holds the transaction, and when. `proven`, `refused` or `unread`. `named` takes the block hashes that other sources give |

Every option and rule: [packages/core/README.md](../packages/core/README.md).

## Contract

```solidity
struct Terms {
    address token;    // USDT, or address(0) for native BNB. The app and the links use USDT
    address payee;
    uint256 amount;   // in base units
    uint64  expiry;   // unix seconds. Written down, not enforced
    bytes32 refHash;  // keccak256(abi.encodePacked(salt, bytes(reference)))
}
```

| Function | |
|---|---|
| `settle(Terms) returns (uint256 swept)` | Moves the balance of `token` to the payee and adds it to the record. Anyone may call it, as often as money arrives |
| `recover(Terms, address asset) returns (uint256 amount)` | Moves another ERC-20 token, or native BNB as `address(0)`, to the payee. Does not touch the record |
| `invoices(bytes32 id) view returns (uint256 totalPaid, uint64 firstSettledBlock, uint64 lastSettledBlock, uint64 settlements)` | The record. Reads storage only: use this one in a contract |
| `statusOf(Terms) view returns (Status, uint256 totalPaid, uint256 pending)` | `None`, `Partial`, `Paid` or `Overpaid`, and what waits at the address |
| `invoiceId(Terms)`, `vaultOf(Terms)` | The id and the address |

Events: `InvoiceSettled` for each settle, `AssetRecovered` for each recover. For Solidity copy [IInvoiceFactory.sol](../examples/locked-sale/src/IInvoiceFactory.sol), which has the struct and the functions a contract needs. The whole ABI, with the fields of the events: [InvoiceFactory.json](../contracts/abi/InvoiceFactory.json).

### Wait for a payment in a contract

```solidity
function isPaid(uint64 expiry, bytes32 refHash) public view returns (bool) {
    bytes32 id = factory.invoiceId(Terms(token, seller, PRICE, expiry, refHash));
    (uint256 totalPaid,,,) = factory.invoices(id);
    return totalPaid >= PRICE;
}
```

Build the terms in your contract and compute the id from them. An id alone says nothing about token, payee or amount. The record does not say who paid, so deliver once per id, to a recipient that was stored before the payment. [LockedSale.sol](../examples/locked-sale/src/LockedSale.sol) does both.

`totalPaid` changes only when somebody calls [`settle`](#settle). Ship on the record and on nothing else.

A server that reads the record from outside reads it at the `finalized` block (`blockTag: 'finalized'`), at a node it runs or trusts: a newer block can still be replaced. When a node answers with an error or does not know the block, ask again. That is never "not paid".

## Links

| Kind | Form |
|---|---|
| Pay link | `<origin>/pay#v1.<terms>` |
| Receipt link | `<origin>/r#v1.<terms>.<one-time Zcash address>.<Zcash transaction id>` |
| Receipt link signed by the payer | The same with `.<note>.<signature>` behind it, or `.<signature>` without a note. `decodeProofLink` reads both kinds |

`<terms>` is JSON in base64url with a fixed order of keys, so the same terms always give the same link. The decoder refuses unknown keys, other encodings of the same content, hidden characters in the reference and any token but USDT. The factory is not in a link; a decoder has to be told.

## Checking a receipt

On the command line:

```sh
pnpm install
pnpm --filter @zecpay/core build
pnpm --filter @payeeonly/verify build
node packages/verify-cli/dist/main.js "<receipt link>" --json
```

| Exit code | Meaning |
|---|---|
| 0 | Paid on time from shielded funds |
| 1 | Another verdict: late, in part, refunded, from transparent funds, or seen by one Zcash source only. The last one can improve: run it again later |
| 2 | Not final yet, or a service that is needed did not answer. Run it again |
| 3 | A check contradicts the receipt |
| 64 / 70 | Wrong use or a link that cannot be read / the program failed |

In code:

```ts
import { BNB_NODES, RouteClient, bnbTransport, browserZcashSources, decodeReceiptLink, verifyReceipt } from '@zecpay/core';
import { createPublicClient } from 'viem';
import { bsc } from 'viem/chains';

const deployment = {
  factory: '0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97',
  vaultImplementation: '0x9A2aBf43351Ef70c130A7a73EDa0a242dA5E69E4',
} as const;

const receipt = decodeReceiptLink(process.argv[2] ?? '', deployment);
const { verdict, checks, trust } = await verifyReceipt(receipt, {
  ...deployment,
  route: new RouteClient(),
  zcash: browserZcashSources(), // ZecBlock, Blockchair and a lightwalletd proxy; two that agree are enough
  // Nodes of several operators: the answers of the first two that work are compared.
  bnb: BNB_NODES.map(({ operator, urls }) => ({ operator, read: createPublicClient({ chain: bsc, transport: bnbTransport(urls) }) })),
});
console.log(verdict.code, verdict.label);
for (const check of checks) console.log(check.id, check.status);
console.log(trust.statement);
```

`verdict.code` is one of `PAID_ON_TIME_SHIELDED`, `PAID_ON_TIME_SHIELDED_ONE_SOURCE`, `PAID_FROM_TRANSPARENT`, `PAID_LATE`, `PARTIALLY_PAID`, `AWAITING_SETTLEMENT`, `IN_PROGRESS`, `REFUNDED`, `NOT_VERIFIABLE`. A check is `pass`, `fail`, `pending` or `unavailable`. `verdict.flags` holds what the headline leaves out, for example `SINGLE_BNB_NODE`: a single client as `bnb` is accepted too, and then one node alone stands behind the facts about BNB Chain. With `notFinal: true` ask again after a few seconds.

A Zcash source of your own needs `name` and `getTx`. With `coveringPaymentTo(address, amountZat)`, the transaction with which the payments to an address reached an amount, it also helps when the record of the route lists no Zcash transaction, or several.

**Who paid.** A payer can sign the receipt with the refund address, with a note such as your order number. The command prints a line `Payer: …` for such a link, and `payer` with `--json`. In code, read the link with `decodeProofLink` and pass the refund address from the route's record for this deposit address (`quoteResponse.quoteRequest.refundTo`) to `checkPayerProof`, and only when the check `route` passed. Some wallets choose a shielded refund address (`u1` or `zs1`). It is as public as another one, but it cannot sign: the answer is `unknown` then. The rules: [SPEC, section 7.1](SPEC.md#71-the-signature-of-the-payer).

## Services behind it

All are public and used without a key.

| Service | What we ask | Where |
|---|---|---|
| [1Click Swap API](https://docs.near-intents.org) of NEAR Intents | `GET /v0/tokens`, `POST /v0/quote`, `GET /v0/status`, `POST /v0/deposit/submit` | `1click.chaindefuser.com` |
| ZecBlock, Blockchair | A Zcash transaction or block, the history of a transparent address, and from ZecBlock the finished swaps to the address of a request, once with its checksum and once in small letters, because it finds only the spelling that the payer's wallet sent | `api.zecblock.com`, `api.blockchair.com` |
| lightwalletd | The bytes of a Zcash transaction | A proxy of ChainSafe in the browser, `zec.rocks` on the command line |
| BNB Chain nodes | `eth_call`, `eth_getBlockReceipts` and similar reads | Public addresses of four operators: `BNB_NODES` in [bnb-nodes.ts](../packages/core/src/bnb-nodes.ts) |
| Three pools of ZEC and USDT on BNB Chain | The average price of the last half hour. Only the pay page asks | `MARKET` in [config.ts](../packages/session/src/config.ts) |
| A public NEAR node | The supply of bridged ZEC, to see whether the bridge moves. Only the pay page and the page with live data ask | `near.api.pocket.network` |

Without a key the route charges 0.25% more. Its terms forbid storing its answers for more than 24 hours, so this repository holds none. Read [its terms](https://docs.near-intents.org) before you build on it, including the list of excluded countries.

## Errors

| From | What | When |
|---|---|---|
| Contract | `InvalidTerms()` | The amount is zero, or the payee is zero, the token, the factory or the vault implementation |
| Contract | `NothingToSettle()` | Nothing of that asset is at the address: not arrived, or settled already |
| Contract | `NotRecoverable()` | `recover` was called for the request's own token. Use `settle` |
| Library | `TermsError` with a `code` such as `BAD_LINK`, `BAD_CHECKSUM`, `TOKEN_NOT_ALLOWED`, `REFERENCE_HIDDEN_CHARACTER` | Terms or a link are not allowed |
| Library | `RouteError` with `HTTP`, `NETWORK`, `BAD_RESPONSE`, `EXPIRED` or `BAD_INPUT`, and `httpStatus` | The route did not answer as it should |
| Library | `QuoteValidationError` with a list of problems | A quote does not match the request. Do not pay it |
| Library | `UnsupportedTxVersion`, `TruncatedTx` | `parseTx` was given a transaction it does not know, or bytes that are cut off |

`verifyReceipt` does not throw when a service is silent: the check becomes `unavailable`, and the verdict takes that into account. Print text that came from outside through `remoteText`, which cuts it and writes hidden characters out.
