# Product and technical specification

Status: draft 9, 2027-01-01, with the contracts deployed on 2026-12-25 (the change lists are in sections 11 to 15 and 17 to 19). Public name of the product: **Payee Only** (section 16). The library keeps its first package name, `@zecpay/core`.

This file is the single source of truth for interfaces. If code and this file disagree, stop and report it; do not silently pick one.

## 1. What it is

A payment-request layer for BNB Chain that is paid from shielded ZEC.

- A payee on BNB Chain creates a payment request: token, amount, payee address, expiry, reference.
- The request is a link. Its terms are committed in an **invoice address** on BNB Chain (a CREATE2 address derived from the terms). No server stores the request.
- The payer opens the link in desktop Chrome with Noir Wallet, approves one payment, and pays from shielded ZEC. A cross-chain route (NEAR Intents 1Click API) converts ZEC to the requested token and delivers it to the invoice address. The deposit and the delivery are public; the settlement between them is not (section 7, "What the route alone says").
- Anyone can call `settle` on BNB Chain. Whatever reaches an invoice address can only ever move to the payee committed in the terms. The contract keeps a record and emits an event for reconciliation.
- Anyone can verify a receipt from public data, with no wallet: the Zcash transaction, the route record, the BNB Chain transfer and the settlement record.

Track: Shielded Labs x NoirWallet (BNB Privacy Hackathon). Judged on functionality, ZEC adoption, BNB Chain value, user experience, adoption potential.

### What it is not

- Not a swap tool. Noir Wallet's own Swap and Zashi CrossPay already let a payer convert shielded ZEC and type a destination. This product is the payee-side request, settlement and verification layer.
- Not custody. No contract owner, no admin key, no upgrade path, no fee, no backend holding user data.
- Not an anonymity tool. See section 2.

## 2. Privacy claim (exact wording, do not strengthen it)

> The payer's funds stay shielded: the payment reveals no balance, history or shielded address of the payer. The payment itself is public (amount, time, payee), and the refund address the payer supplies is publicly linked to it.

Forbidden words in any user-facing or submission text: anonymous, untraceable, private payment, zero risk, production secure, guaranteed.

Who sees what:

| Observer | Sees | Does not see |
|---|---|---|
| Anyone watching Zcash | A transaction with zero transparent inputs paying X ZEC to a transparent deposit address at time T | Which shielded notes or account funded it |
| Anyone who knows the deposit address (so: anyone) | Through the route's public status endpoint: the BNB Chain recipient (the invoice address) and the refund address: the payer's transparent one, or, when another wallet has paid, the one that wallet chose, which can be a shielded address of the payer | The payer's shielded balance and history |
| The route operator | Both legs, the refund address, the payer's IP address | The payer's shielded history |
| Anyone watching BNB Chain | Token transfer from the bridge to the invoice address, then to the payee; the salted hash of the reference; through NEAR's public records also the Zcash transaction and the refund address, usually by amount and time alone (28 of 31 payments of one day were unique that way) | The reference text |
| The payee | Everything above | Who the payer is, unless the refund address is already tied to an identity |
| This app | Nothing is stored. Static pages; the terms live after `#` in the URL and are not sent to the host | - |

The claim is about a payment that this app asks Noir Wallet for. A payment from another wallet (section 6) is that wallet's own: it chooses the refund address, and the public record names it, also when it is a shielded one. No page repeats the claim for such a payment.

Two payments with the same refund address can be linked to each other, and the route writes the refund address to NEAR's public chain when a deposit registers, not only in the case of a refund (`research/evidence/route-availability.md`, section 4). The fee and the expiry height of the Zcash transaction are public too, and can show which wallet was used.

A payment that goes well can send ZEC to the refund address too. The quoted `amountIn` holds our slippage margin (`slippageTolerance: 100`, 1%), and by the route's documentation (its page on swap types and the quote schema, read 2026-12-23) what the swap does not need goes to `refundTo` after the swap. So the payer's transparent address can receive a small public transfer. The quotes we saw named a refund fee of about 0.0003 ZEC; if the route takes it from this rest as well, nothing comes back on a payment below about 0.03 ZEC. Not observed by us yet; one user of another wallet on the same route reported a return amount after a payment (`research/evidence/wallet-payments-2026-12-23.md`). No text may say that the refund address is used only when a payment fails.

Product consequence: before the payer pays, the app looks up the public history of the transparent address that will be used as refund address and warns when it has history ("linkability check"). The check has three outcomes: has history, no history seen, could not check. "Could not check" is shown as a warning, never as "no history".

## 3. Constants

| Name | Value |
|---|---|
| BNB Chain mainnet chain id | 56 |
| USDT on BNB Chain | `0x55d398326f99059fF775485246999027B3197955` (18 decimals) |
| 1Click asset id, USDT on BNB Chain | `nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near` |
| 1Click asset id, native BNB | `nep141:bnb.omdep.near` |
| 1Click asset id, ZEC | `nep141:zec.omft.near` (8 decimals; transparent `t1`/`t3` addresses only, no memo) |
| 1Click base URL | `https://1click.chaindefuser.com` (`/v0/tokens`, `/v0/quote`, `/v0/status`, `/v0/deposit/submit`); CORS open; no API key used |
| Sanctions oracle on BNB Chain | `0x40C57923924B5c5c5455c48D93317139ADDaC8fb`, `isSanctioned(address) returns (bool)` |
| Deterministic CREATE2 deployer | `0x4e59b44847b379578588920cA78FbF26c0B4956C` (present on BNB Chain mainnet, 69 bytes of code) |
| Factory deployment salt | `keccak256("invoice-factory.v1")` |
| Multicall3 | `0xcA11bde05977b3631167028862bE2a173976CA11` (present on BNB Chain mainnet, 3808 bytes of code); used for batch settlement |
| Public RPC, default | `https://bsc-dataseed.bnbchain.org` |
| Public RPC, alternates | `https://bsc-dataseed1.defibit.io`, `https://bsc-dataseed1.ninicoin.io`, `https://bsc-rpc.publicnode.com` |
| Nodes of a receipt check, by operator, in the order they are asked (`BNB_NODES`) | `bnbchain.org`: the default and the first two alternates, counted as one operator, because the list of BNB Chain that names them does not say who runs them; `pocket.network`: `https://bsc.api.pocket.network`; `publicnode.com`: `https://bsc-rpc.publicnode.com`; `blockmachine.io`: `https://rpc-bnb.blockmachine.io` |
| Zcash data, browser, first | ZecBlock (formerly CipherScan) API: `https://api.zecblock.com/v1/transactions/<txid>/verbose` and `https://api.zecblock.com/v1/addresses/<t-address>` (CORS open, no key, 600 requests per 60 s in its response headers; spike 05) |
| Zcash data, browser, second | Blockchair API `https://api.blockchair.com/zcash/dashboards/transaction/<txid>` and `.../dashboards/address/<address>` (CORS open; about 30 requests a minute per address, then HTTP 430). Measured on 2026-12-26 from an address that had asked too much: one question gets through, and those after it are refused for about a minute. A receipt whose route record lists no Zcash transaction needs two |
| State of the bridge, browser | `https://near.api.pocket.network`, NEAR JSON-RPC (`block`, `query` for `ft_total_supply` of `zec.omft.near`); CORS open also in a browser (2026-12-23), no key; `spikes/08-bridge-pulse/`. It learns the IP address of the visitor and nothing about the payment |
| Zcash data, browser, third source | ChainSafe gRPC-web proxy `https://zcash-mainnet.chainsafe.dev` (`GetTransaction`, `GetBlock`, `GetTaddressTxids`). No documented terms or limits, and it appears to forward to zec.rocks: its operator is recorded as `zec.rocks`, so it never counts as independent of the Node source |
| Zcash data, Node | lightwalletd gRPC `zec.rocks:443` (no CORS, not callable from a browser) |
| Longest settlement history walk | 25 blocks (section 5, rule 9) |
| Noir adapter | `@rhea-finance/zcash-wallet-adapter` pinned to exactly `0.2.13` |
| Smallest route amount, a lower bound (the real one moves; `MIN_ROUTE_ZATOSHI`) | 132000 zatoshi (0.00132 ZEC) |

EVM: Shanghai and Cancun opcodes are live on BNB Chain mainnet (probed 2026-12-22 with creation calls for PUSH0, MCOPY, TSTORE/TLOAD).

Public RPC behaviour (probed 2026-12-22 with an `Origin` header): the default and the three alternates answer with CORS `*` and serve `eth_call`, `eth_getTransactionReceipt`, `eth_getBlockByNumber` and `eth_getBlockReceipts`. **The three `dataseed` endpoints refuse `eth_getLogs`** (`-32005 limit exceeded`, even for a one-block range); `bsc-rpc.publicnode.com` serves it for a one-block range. Nothing in the product may depend on `eth_getLogs` over a block range.

Probed again on 2026-12-31 for the nodes of a receipt check: all four operators answer a browser without a key and know the `finalized` block, which was 1 to 3 blocks (0.5 to 1.4 seconds) behind the newest one. `bnbchain.org` and `pocket.network` served everything about a payment that was six days old; `pocket.network` sometimes answers `null` for a block or a receipt that it serves a moment later. `publicnode.com` refused old receipts and served blocks and contract state; `blockmachine.io` served old receipts and only the last 10,000 blocks.

## 4. Terms, identifiers, links

```
Terms {
  chainId   uint256   56
  token     address   ERC-20 on BNB Chain; address(0) means native BNB
  payee     address   non-zero; not the factory, not the vault implementation, not the token
  amount    uint256   amount due in token base units, > 0
  expiry    uint64    unix seconds
  reference string    free text shown to the payer, 0..140 UTF-8 bytes; never on-chain
  salt      bytes32   random; never on-chain
}
```

- `refHash = keccak256(abi.encodePacked(salt, bytes(reference)))`
- `invoiceId = keccak256(abi.encode(uint256 chainId, address factory, address token, address payee, uint256 amount, uint64 expiry, bytes32 refHash))`
- Invoice address (vault) = EIP-1167 minimal proxy of the vault implementation, created by the factory with CREATE2 and `salt = invoiceId` (OpenZeppelin `Clones.predictDeterministicAddress(implementation, invoiceId, factory)`).

Links (terms and receipts live in the URL fragment, so the host never receives them):

- Pay link: `<origin>/pay#v1.<base64url(utf8(JSON))>` with JSON keys in this order: `{"c":56,"t":"0x..","p":"0x..","a":"<decimal string>","e":<number>,"r":"<reference>","s":"0x<64 hex>"}`. Addresses are EIP-55 checksummed.
- Receipt link: `<origin>/r#v1.<same terms blob>.<depositAddress>.<zcashTxid>`.
- Receipt link that the payer signed (section 7.1): the same with `.<note>.<signature>` behind it, or `.<signature>` when there is no note.

Decoding is strict and canonical (a link that decodes re-encodes to the identical string). It rejects, each with a specific error: an unknown version; a bad checksum; a zero payee; a zero amount; a token outside the allow list; an expiry outside `1 .. 8640000000000`; a reference over 140 bytes; a reference that contains a character the payer cannot see or that changes the reading order. The rule is by Unicode property, not by a list: refuse every code point of general category Cc, Cf, Cs, Co, Zl or Zp, every Zs other than U+0020, every code point with the property Default_Ignorable_Code_Point, and U+2800. This covers the C0 and C1 controls, the line and paragraph separators, zero-width and direction marks (U+200B to U+200F, U+202A to U+202E, U+2060 to U+206F, U+061C, U+FEFF), the soft hyphen, the Hangul fillers, variation selectors and tag characters. `validateTerms` applies the same rule. A receipt link does not decode as a pay link and a pay link does not decode as a receipt link. The origin of a link must be `https:`, or `http:` on a loopback host.

`invoiceId` and the invoice address accept any `uint64` expiry (the contract does not restrict it); only links restrict it.

The chain id is part of the invoice id on purpose (decision of 2026-12-22, final before deployment). The factory has the same address on every chain that has the deterministic deployer, test networks included. Because the id commits the chain, a settlement record or an `InvoiceSettled` event for an invoice id can exist only on the chain the terms name: a payment made with test-network coins or on another chain can never be presented as payment of this invoice, even to an integrator who matches events by factory address and invoice id. The price is a known limit, stated in the app: **an invoice address is valid on BNB Chain only; funds sent to it on another network cannot be recovered**, because no terms on that network produce the same address.

Token allow list of the app: **USDT only** for now. Native BNB is supported by the contracts but stays off the app's allow list until an evidence run shows the route delivering native BNB both to a fresh invoice address and to one that already has code (section 5, rule 7). Never allow-list a fee-on-transfer token, a rebasing token or a token with more than one contract address for the same balances: the record would not equal what the payee received.

The factory address and the vault implementation address are **never** taken from a link. They come from the app's pinned deployment file.

## 5. Contracts (`contracts/`, Foundry, Solidity 0.8.27, EVM cancun)

Two contracts, no owner, no upgradeability, no fees, no batch function.

```solidity
struct Terms { address token; address payee; uint256 amount; uint64 expiry; bytes32 refHash; }

contract InvoiceFactory {
    address public immutable vaultImplementation;   // deployed in the constructor: new InvoiceVault(address(this))

    enum Status { None, Partial, Paid, Overpaid }

    event InvoiceSettled(
        bytes32 indexed invoiceId, address indexed payee, address indexed token,
        uint256 amountDue, uint256 amountSwept, uint256 totalPaid,
        Status status, uint64 expiry, bytes32 refHash, address vault,
        uint64 previousSettledBlock     // block of the previous settle of this invoice, 0 for the first
    );
    event AssetRecovered(
        bytes32 indexed invoiceId, address indexed payee, address indexed asset,
        uint256 amount, address vault
    );

    error InvalidTerms();      // amount == 0, or payee is zero, the factory, the vault implementation or the token
    error NothingToSettle();   // the invoice address holds none of the asset
    error NotRecoverable();    // recover() was called with the invoice's own token

    function invoiceId(Terms calldata t) public view returns (bytes32);
    function vaultOf(Terms calldata t) public view returns (address);
    function settle(Terms calldata t) external returns (uint256 swept);                     // anyone; nonReentrant
    function recover(Terms calldata t, address asset) external returns (uint256 amount);    // anyone; nonReentrant
    function invoices(bytes32 id) external view returns (
        uint256 totalPaid, uint64 firstSettledBlock, uint64 lastSettledBlock, uint64 settlements
    );
    function statusOf(Terms calldata t) external view returns (Status status, uint256 totalPaid, uint256 pending);
}

contract InvoiceVault {            // implementation behind the clones
    address public immutable factory;
    error OnlyFactory();
    error NativeTransferFailed();
    error NotAnInvoiceAddress();   // native BNB sent to the implementation itself
    function sweep(address asset, address to, uint256 amount) external;   // only the factory; asset == address(0) is native BNB
    receive() external payable;    // accepts BNB on a clone, reverts on the implementation
}
```

Rules:

1. `settle` works in this order (checks, effects, interactions): validate the terms; read the balance of `t.token` at the invoice address (a token that does not answer `balanceOf` counts as zero); revert `NothingToSettle` when it is zero; update the record and emit `InvoiceSettled`; deploy the clone if the invoice address has no code; call `sweep(t.token, t.payee, amount)` for exactly the amount that was read. Views therefore show the new record inside any token or payee callback.
2. Whatever reaches an invoice address can only move to the payee in the terms that produce that address. Changing any field of the terms produces a different address. This rests on the length of an address, 160 bits: to find terms that produce the address of terms which already exist takes about 2^160 attempts, and about 2^80 for somebody who chooses both sides (two sets of terms with one address, or terms whose address belongs to a key they hold). The contract does not check for either. An integrator should not let the paying side choose `refHash`.
3. `status` after a settle: `totalPaid < amount` is Partial, `== amount` is Paid, `> amount` is Overpaid. `settle` may be called again when more funds arrive. `totalPaid` saturates at the maximum instead of reverting.
4. The contract does not judge lateness. It cannot know when funds arrived. `expiry` is committed and emitted; the verifier compares it with the timestamp of the transfer into the invoice address. `firstSettledBlock` and `lastSettledBlock` are settlement blocks, never arrival times.
5. ERC-20 transfers use OpenZeppelin `SafeERC20`. `settle` and `recover` share one re-entrancy guard.
6. `recover(t, asset)` moves the invoice address's whole balance of any ERC-20 token other than `t.token`, or of native BNB (`address(0)`), to `t.payee`, emits `AssetRecovered` and leaves the record untouched. It reverts `NotRecoverable` for `asset == t.token` and `NothingToSettle` for a zero balance. So a wrong token or stray BNB sent to an invoice address is not stuck: it can only go to the committed payee. Known exceptions: a native transfer to a payee contract that refuses BNB reverts, and that BNB stays; an ERC-721 or ERC-1155 item cannot be moved and stays.
7. Native BNB. Before the first `settle` or `recover` an invoice address has no code and any transfer reaches it. Afterwards it is a contract, and receiving BNB costs about 2,700 gas of execution: a transfer sent with a gas limit of exactly 21,000, or from a contract that forwards only the 2,300 stipend, reverts. Nothing is lost, the transfer bounces. Anyone who holds a pay link can put the address in that state: with one base unit of the token (or 1 wei on a native invoice) and a `settle`, or with no funds at all by calling `recover` with any contract that reports a balance for the invoice address. Measured cost of receiving BNB on a clone: 2,740 gas. For this reason native BNB stays off the app's allow list until tested with the route (section 4).
8. No batch function. `settle` is permissionless and does not depend on the caller, so a batch is a Multicall3 `aggregate3` call with `allowFailure` set. BNB Chain accepts at most 2^24 = 16,777,216 gas for one transaction (BEP-652, since 2026-04-28). 50 first settles of USDT, the most the app sends at once, need about 6.75 million.
9. History without log queries. `invoices(id).lastSettledBlock`, the `previousSettledBlock` of each event and the `settlements` count form a chain: a reader fetches the receipts of `lastSettledBlock`, takes every `InvoiceSettled` log of the invoice in that block, and continues at the **smallest** `previousSettledBlock` among them (a second settle of the same invoice inside one block points at its own block; the smallest value is always a lower block, or 0 at the start). It knows the history is complete when it has `settlements` events whose `amountSwept` sum to `totalPaid`, whose running totals add up, and of which exactly one has `previousSettledBlock == 0`. The chain has no upper length: anyone can add a link with one base unit of the token and a `settle`. A reader therefore walks at most 25 blocks and then reports the history as partial; when it stops at that bound it also reads the block of `firstSettledBlock`, and it says that the first settlement was read only when an event with `previousSettledBlock == 0` was found there (otherwise it says that the block named as first holds no first settlement). The length of the chain never affects the verdict, which rests on `totalPaid` in storage.
10. `statusOf` calls the token (for `pending`). An on-chain consumer that only needs the settled amount uses `invoices(id)`, which reads storage only.
11. Deployment. The factory is deployed through the deterministic CREATE2 deployer with the salt in section 3, so its address is known before deployment. The build carries no metadata hash (`bytecode_hash = "none"`, `cbor_metadata = false`), so the address depends on the compiled code and not on comments or line endings. `contracts/deployments/predicted.json` is committed; the deploy script refuses any chain id other than 56, never rewrites the prediction, and compares its own build with the committed prediction and with the factory address in the test vectors. After a real deployment the address, the implementation and the code are checked on chain before `contracts/deployments/56.json` is written with the address, the deployment transaction hash and the block. That check reads the receipt of the deployment transaction from the node (status success, sent to the deterministic deployer, the block taken from the receipt, never from the operator), and refuses a local development node: a rehearsal on a fork writes a file with another name, never `56.json`. The gate page's local endpoint applies the same checks itself, through its own RPC call, before it writes the file. The factory must be deployed before any real payment is sent to an invoice address.
12. `AssetRecovered` can be emitted by anyone for any contract address and any amount that contract reports. A reader trusts it only for assets it already knows. The record and `InvoiceSettled` cannot be touched this way.

Required tests: address prediction equals the deployed clone; exact, under and over payment; cumulative settles with the block chain of rule 9 (`previousSettledBlock`, `settlements`, first and last block); event contents; zero-balance settle reverts and leaves no code; any caller can settle and the payee still receives the funds; altered terms cannot reach the funds; direct `sweep` by a non-factory caller reverts; a re-entering token and a re-entering native payee (state-changing re-entry reverts, views inside the callback already show the new record); every `InvalidTerms` case; `recover` for another token and for native BNB on a token invoice, before and after the clone exists, with its own-token, zero-balance and altered-terms cases; the implementation refuses BNB and a clone accepts it; a token without code and a token that answers with short data settle as `NothingToSettle`; a token that reports more than it can transfer reverts and records nothing; native BNB invoices including the rule 7 behaviour, run in isolated mode; fuzzing of amounts; invariants for payee binding and for accounting, also with tokens and payees that refuse or call back, with batches and with jumps of the block number; a fork test on BNB Chain mainnet with the real USDT contract paid to a counterfactual invoice address; a fork test of a Multicall3 batch in which one invoice fails and the others settle, and one of 50 first settles below the gas cap of a transaction. Test vectors (terms, `refHash`, `invoiceId`, invoice address) are exported to `contracts/test-vectors/invoices.json` for the TypeScript library. A mutation check (`contracts/tools/mutate.mjs`) shows that a named test catches each mutation that changes the behaviour.

## 6. Payer flow

1. Open the pay link. Decode and validate the terms. Derive `invoiceId` and the invoice address from the pinned factory. Refuse when the invoice is expired, when the payee is flagged by the sanctions oracle, or when the pinned factory has no code on chain.
2. Show the terms and the terms of use; the payer must accept before any quote is requested.
3. Connect Noir Wallet through the adapter (`detect`, `connect`). Refuse unless the wallet network is Zcash mainnet (the adapter does not check it: require a mainnet `t1`/`t3` transparent address and a mainnet shielded address). Read addresses and balances.
4. Linkability check on the transparent address that will be the refund address (section 2).
5. Indicative quote (`dry: true`), then on "Pay" a real quote:

```json
{ "dry": false, "swapType": "EXACT_OUTPUT", "slippageTolerance": 100,
  "originAsset": "nep141:zec.omft.near", "depositType": "ORIGIN_CHAIN",
  "destinationAsset": "<asset id of terms.token>", "amount": "<terms.amount>",
  "refundTo": "<payer's own transparent address, from the wallet>", "refundType": "ORIGIN_CHAIN",
  "recipient": "<invoice address>", "recipientType": "DESTINATION_CHAIN",
  "deadline": "<ISO time: the earlier of terms.expiry and now + 2 hours>", "depositMode": "SIMPLE" }
```

   Never send `confidentiality`, `appFees` or an intermediary refund address. Validate the response before showing a wallet prompt. All of these must hold, and every failure is reported:
   - the deposit address is a mainnet `t1`/`t3` address and the response carries no deposit memo;
   - the echoed request equals what was sent: recipient (the invoice address), recipient type, destination asset, amount, swap type, origin asset, refund address, refund type, deposit type, deposit mode, deadline;
   - `amountOut` and `minAmountOut` are at least the terms amount;
   - `amountIn` is a positive integer string, and is not more than 110% of the indicative quote's `amountIn` shown to the payer (otherwise the payer is asked to look at a fresh quote). A real quote is never validated without that indicative amount: the validation refuses instead of skipping the bound;
   - `amountInFormatted` matches `^(0|[1-9][0-9]*)(\.[0-9]{1,8})?$` and equals `amountIn / 10^8` exactly;
   - the quote's own deadline has not passed, and a real quote carries the time at which it was made (`timestamp`, an ISO 8601 date and time with a zone): without it the clock of this computer could not be checked;
   - the request belongs to the terms in time: the current time is before `terms.expiry` and the request deadline is not after it;
   - the echoed `dry` and `slippageTolerance` equal what was sent;
   - the echoed request names no other routing: `virtualChainRecipient`, `virtualChainRefundRecipient` and `customRecipientMsg` are absent or null;
   - an answer to a dry request carries no deposit address: one that does is refused, so a deposit address only ever comes from a real quote that passed every bound.

   The validation derives the invoice address itself from the terms and the pinned factory; it does not take it from the caller. Times are strict: the current time is given in milliseconds (a value below 10^12 is refused), and a deadline must be an ISO 8601 date and time with a zone (`YYYY-MM-DDTHH:MM:SS[.fff](Z|+hh:mm)`).
6. Pre-flight with `getMaxTransfer({ to, fundingSource: 'shielded' })`. Then `signAndSendTransaction({ to: depositAddress, amount, fundingSource: 'shielded' })`. No memo. `fundingSource` is always passed explicitly. `amount` is the decimal string **formatted locally from the integer `amountIn`** (8 decimals, no trailing zeros), never the server's formatted string. **The wallet is asked at most once per deposit address.** The lock is taken and stored before the wallet is called. Only an explicit rejection by the user in the wallet releases it; after any other outcome (an error, an answer that is not a transaction id, a closed page) the app never asks again for that deposit address: the payer checks the wallet history and either supplies the transaction id or starts over with a new quote. A quote restored from the browser's storage is shown only and is never paid: paying needs a real quote validated in the same page load.
7. Submit the transaction id to `/v0/deposit/submit` (the real app: once a public Zcash source has the transaction in a block, so that the route's answer is never an echo of an id that was never mined), and poll `/v0/status` (every 15 s, up to 60 minutes; the app reads Zcash every 30 s). Route states: `PENDING_DEPOSIT`, `KNOWN_DEPOSIT_TX`, `INCOMPLETE_DEPOSIT`, `PROCESSING`, `SUCCESS`, `REFUNDED`, `FAILED`.
8. Show the receipt link as soon as the Zcash transaction id exists. The page can be closed; the receipt link reconstructs the state from public data.

**From another Zcash wallet.** Some wallets can pay an exact amount of USDT to an address on BNB Chain by themselves. Such a payer gives the invoice address and the exact amount to that wallet, which takes its own quote from the route, with its own fee and refund address. This app makes no quote for it and hears nothing from that wallet. It shows the steps, holds the word of the payer that it was sent, and watches the invoice address on BNB Chain. The receipt is found afterwards from public data (`docs/SESSION.md` 5.11 and 9.1), and exists only for a payment of exactly the requested amount. The invoice address is valid on BNB Chain only.

Paying our own quote from any Zcash wallet (a ZIP-321 URI with the deposit address) is another way. It is not built: the payer would have to supply a refund address.

## 7. Receipt verification (pure function over injected data sources)

`verifyReceipt({ terms, depositAddress, zcashTxid }, sources)` returns an ordered list of checks, a verdict and a statement of which sources it rests on. Each check has `id`, `status` (`pass`, `fail`, `pending`, `unavailable`), `expected`, `actual`, `source`, `url`. The function never reads the clock and never throws on malformed source data: a source that fails or answers with an unexpected shape makes its check `unavailable`.

The browser sources put a question once more, after a second, when the connection failed or the server answered 500, 502, 503 or 504. They do so only when the first try failed within five seconds, and never after "too many questions" (429, 430) or a time limit.

`sources` = the route status reader, a list of one or more Zcash sources with distinct names, nodes of BNB Chain by their operators (or one plain reader, which counts as one node), and the pinned factory and vault implementation.

| id | Check |
|---|---|
| `terms` | The terms, the deposit address and the transaction id are well formed; `refHash`, `invoiceId` and the invoice address are recomputed from the pinned factory |
| `route` | The status record is the record of this deposit address (its own deposit address equals the receipt's); swap type `EXACT_OUTPUT`; origin asset ZEC; echoed recipient equals the invoice address; destination asset and amount equal the terms; quoted `amountIn` is a positive integer; status `SUCCESS`; origin hashes contain `zcashTxid` (required for `SUCCESS` and for `REFUNDED`; compared as the route sent it, in any letter case and with or without `0x`; white space around an id is not taken away for this comparison; for `SUCCESS` with an origin list that has no entry, or more than one distinct id, see "A record that does not say which Zcash transaction it is about" below); at least one destination hash. The signature of the route on the quote inside the record is checked (`checkRecordSignature`): one that is not of the route is a contradiction and makes this check `fail`. The route signs the `quoteWaitingTimeMs` that a wallet asked with and leaves it out of its record (found with the records of Zodl and Vizor on 2026-12-31), so when that field is absent its usual values (whole seconds up to ten) are put in its place; every other signed field must still fit; a record without a signature, one that cannot be read, and a browser that cannot check it leave the check as it is, and its text says so. The two hash lists are kept exactly as the route sent them, and nothing is dropped. An entry can be read only when it is an object whose `hash`, after trimming, is a text of 64 hexadecimal digits, with or without `0x`. A list that is not a list, or an entry that cannot be read, is a problem. It is named by list, position (from 1) and kind of value ("a number", "null", "a list", "an object without a text hash", "a text of N characters that is not a transaction hash"), never by the value. A problem in the origin list makes this check `unavailable`; a problem in the destination list makes `bnb-transfer` `unavailable` and is stated there only; the verdict is `NOT_VERIFIABLE` in every route state. A `swapDetails` that is present, not null and not an object is such a problem as well and makes this check `unavailable` |
| `zcash-a` | The first Zcash source that answers: the transaction it returns is the one asked for; mined; zero transparent inputs (funded from a shielded pool); at least one output pays the deposit address at least the quoted amount |
| `zcash-b` | An independent second source (another name and another operator, both compared after trimming and lowercasing) reports the same height, the same number of transparent inputs and the same outputs. The comparison is structural (the sorted list of address and value pairs), never a joined string, and an output address is either absent or a valid mainnet `t1`/`t3` address. When the record does not say which Zcash transaction it is about, it also names the same transaction as the one that completed the amount (below). `unavailable` when no independent second source answered, or when the second source reports the same transaction and one source alone says which one completed the amount |
| `bnb-transfer` | The BNB Chain nodes report chain id 56 (without one that does, every BNB Chain check is `unavailable`). Two nodes of different operators give the same facts, from blocks that are final ("Two BNB Chain nodes" below). Each distinct destination transaction succeeded and contains a transfer of `terms.token` to the invoice address; the receipt returned is the receipt of the hash asked for, and the block returned is the block asked for (its number is compared, and its hash with the block hash of the receipt). Hashes are trimmed, lowercased and deduplicated before use; an entry that cannot be read (row `route`) makes this check `unavailable` and is named in it by position and kind, before any other problem, because a verdict is never stated from a record that was only partly read. A record that lists more than 16 different destination transactions is not read either: the check is `unavailable` and the verdict is `NOT_VERIFIABLE`. The check carries a link to a transaction only when the list was read in full. One entry may be the Zcash refund of a surplus ("The refund of a surplus" below). The transfers sum to at least `terms.amount`; the block time at which the sum is reached is compared with `terms.expiry`; the Zcash block time is not later than that block time plus two hours. The Zcash block time is the **latest** one reported by the sources in use; when none of them reports a block time the check is `unavailable` |
| `settlement` | The record of `invoiceId` in the pinned factory, read with `eth_call` (`invoices`, `statusOf`) at the last final block, from two nodes as well: `totalPaid >= amount`, and `lastSettledBlock` is not lower than the block of the last destination transfer of this receipt (so the funds of this payment, not only those of an earlier payer, have been moved to the payee). When the two are the same block, the order inside the block decides: the last `InvoiceSettled` event of this invoice in that block must come after that transfer (log positions); when that order cannot be read, the payment counts as not yet settled. For terms in native BNB the position compared is the transaction index, since a native transfer emits no log: a transfer and a settle inside one transaction count as not yet settled. The settlement events, read through rule 9 of section 5 with `eth_getBlockReceipts` (fallback: `eth_getLogs` on one block), are detail: each event must come from the pinned factory, carry this `invoiceId` and match the terms; the history is reported as complete, partial or unavailable and never decides the verdict on its own. Complete also requires that the running totals of the events add up, that the last event's total equals the record's, and that exactly one event has `previousSettledBlock == 0`. A transaction hash of a log that is not `0x` + 64 hex is not passed on |

**Two BNB Chain nodes.** One public node alone could say when the money came and whether it was settled. So every question goes to the first two operators of the list that answer, and their answers are compared by the facts used here, not as text: status, block number, block hash and logs of a receipt; number, hash and time of a block; the record of the invoice; the settlement events.

- Different answers about the same fact: nothing is concluded. The check is `unavailable`, and the verdict is `NOT_VERIFIABLE` with the names of the two nodes and what they differ about.
- A node that is down, reports another chain, names no final block or refuses a question is replaced by the next operator of the list. When only one node is left for a fact that the verdict rests on, the verdict stays, and the result says so: the flag `SINGLE_BNB_NODE` and a sentence that names the node. Events that only describe a settlement do not set the flag; events that decide the order inside a block do.
- A node that does not know a block or a receipt yet does not contradict the other one. It is asked again after 0.4, 0.8 and 1.6 seconds. For a receipt that it still does not know, the receipts of the whole block decide: the transaction is there; or the block has other transactions and not this one, which is a contradiction; or the node cannot serve the block, which is no answer.
- Two nodes that do not know a receipt can both have an index that ends too early. Before a transaction counts as unknown to BNB Chain, every other operator of the list is asked. One that knows it is then compared like any other: the block of the first two decides, and when nobody else can serve it, the result carries `SINGLE_BNB_NODE`.
- A node that answers "too many questions" (HTTP 429) is asked once more after a second, whatever time it names, and then counts as one without an answer (`bnbTransport`). It named up to a minute on 2026-12-31. The price: when the busy node is one of only two that can still serve an old block, the receipt rests on the other one, with the flag.
- Nodes whose last final blocks lie more than 400 blocks (about 3 minutes) apart are not compared: one of them stands still. The lower one of the two final blocks counts.
- Only what lies in a final block counts. A destination transaction above it is "not final yet": `pending`, and the verdict is `IN_PROGRESS`, also when the transaction was reverted, because it can still be replaced. The record is read at the final block. When the newest state, asked of one node as a hint, shows a later settle, the check says that this settle is not final yet, and the verdict is `AWAITING_SETTLEMENT`. In both cases the result has `notFinal: true`, and the receipt page looks again after 3 seconds, three times, then after 10 and then every 30. The wait is about a second in the usual case (section 3).
- This holds for a receipt. The list of the payee, the pay page and `settle` read the state of a request from the first node that answers, and the page of the payee says so beside the time of the reading. Whoever hands over something of value looks at the receipt, or reads the record at a final block of two nodes.

**A record that does not say which Zcash transaction it is about.** The route can leave the origin list of a finished record empty for good (about one in six of the more than 800 finished records of public ZEC deposits read on 2026-12-24), and it can list several transactions, of which one paid for the swap. Only for `SUCCESS`, and only when that list is a list with no entry at all, or lists `zcashTxid` beside another id, the record is tied to `zcashTxid` by the one-time deposit address, which the route made for one quote. All of this must hold:

1. The Zcash sources in use show the transaction in a block and agree about it.
2. It is the transaction with which the payments to the deposit address first reached the amount of the quote (`amountIn`). At least one Zcash source says so (`coveringPaymentTo`) and none names another one. When two payments of one block could each be it, a source gives no answer. ZecBlock knows the first payment only, so it answers only when that one alone reaches the amount.

So the dust of a stranger before the payment changes nothing, and a shielded payment that comes after a full one from transparent funds, or after two halves of it, cannot take over the receipt. The transaction itself must still pay the quoted amount (`zcash-a`): a payer who pays in two parts gets no receipt for either. `swapDetails.depositedAmount` is not compared any more: how the route counts a second deposit in it is not known, and the rule above does not need it. A list with exactly this one id stays as it was, and rests on the word of the route.

The text of the check says that the route lists no Zcash transaction, or several, and by what the payment was tied. A source that names another transaction is a contradiction: `fail`. Zcash sources that cannot be read or differ, or none that can name the transaction: `unavailable`. When one source alone names it, the tie holds, and nothing rests on it as if two had said it: `zcash-b` is `unavailable` instead of `pass` and says who said it, so the best verdict is `PAID_ON_TIME_SHIELDED_ONE_SOURCE`; the flag `SINGLE_ZCASH_SOURCE` is set with every verdict; and the sentence that names the sources says it too. A transaction that is not yet in a block, or that only one of the sources which answered knows: `pending`. The checks `zcash-a` and `zcash-b` are the same as for every other record, so transparent inputs and a missing second source stay visible in the verdict (`zcash-b` with the one addition above). An origin list with entries but without `zcashTxid`, an origin list that is absent or null, and `REFUNDED` without the id stay as they were.

**What the route alone says.** That this ZEC paid for this USDT is said by the route, and by nobody else. Since 2026-10-27 every swap of the 1Click API settles on a permissioned shard of NEAR with no public RPC, and its `nearTxHashes` hold only the hashes with which funds enter and leave that shard (<https://docs.near-intents.org/changelog/entries/2026-10-27-1click-confidential.md>). In our own four payments the ZEC went from the deposit account to one treasury account, and the USDT came back from it (NEAR's public records, read on 2026-12-31). So the steps in between cannot be checked publicly. The result says this in `trust.statement` whenever the record is finished and the Zcash transaction is in a block. The amounts, the times and both transactions are checked without the route; the two-hour rule is the only bound between them. There is no lower bound: a Zcash block long before the delivery is no contradiction.

**Who has to lie.** `packages/core/test/adversary/` holds a model of honest services over a ledger, an oracle that knows the ledger and nothing of the verifier, and a seeded fuzzer that lets any set of parties lie. A false "paid on time from shielded funds" takes at least:

| What is not true | Who must lie together |
|---|---|
| The USDT came in full and in time and is settled; its blocks are final | Two BNB Chain nodes, or one of them with somebody who cuts the others off |
| The money came at all, went to this invoice address, or was not refunded | The same, and the route |
| The Zcash transaction is in a block | Two Zcash sources, or one of them with somebody who cuts the others off |
| The Zcash transaction has no transparent input | Blockchair, which hands over fields and not bytes, when neither of the other two sources speaks |
| This transaction completed the amount, when the record lists none or several | The route, or every Zcash source that knows it, or one of these with somebody who cuts the others off |
| This ZEC paid for this USDT | The route alone |

With one source or one node left, the result carries `SINGLE_ZCASH_SOURCE` or `SINGLE_BNB_NODE`.

**The refund of a surplus.** When the route pays a surplus back, it lists the Zcash id of that refund among the destination hashes, without `0x` in every record seen. One entry is taken for that refund, named in the text and left out of the transfers, when all of this holds: the route reports `SUCCESS`; BNB Chain answers that it does not know the entry, and it is the only one of that kind; every other entry was read, pays the invoice address, and together they cover `terms.amount`; the record names a `refundedAmount` above zero; the entry is not `zcashTxid`; at least one Zcash source answers about it, and every one that answers has it in a block that is not lower than the block of the deposit and reports the same facts (height, transparent inputs, outputs); and it pays the refund address of the record more than zero and at most what the record says was deposited and not used (`depositedAmount` less `amountIn` of `swapDetails`), or that address is a shielded one, whose payments nobody else can read. The text then says that the amount and the receiver cannot be read. Any other entry that BNB Chain does not know keeps the check `pending` and the verdict `IN_PROGRESS`. When the other entries cover `terms.amount`, the texts say what came and when, and that an entry of the list is not accounted for yet; they do not say that the transfer is not visible.

Native BNB delivered inside a contract call is not visible without traces; the `bnb-transfer` check is then `unavailable`. Native inflows never produce a log.

Verdict, first match wins:

| Code | Headline | When |
|---|---|---|
| `NOT_VERIFIABLE` | Not verifiable (with the reason) | A check that the statement depends on is `fail` or `unavailable` for a reason not listed below: the route record is missing or does not match the terms or the deposit address; the quote in the record carries a signature that is not of the route; the record lists no Zcash transaction, or several, and is not tied to this one by the deposit address; two BNB Chain nodes contradict each other; a hash list of the route record cannot be read in full; the Zcash sources that report the transaction disagree, or only one independent source reports it while another answered and does not; the transaction does not pay the deposit address the quoted amount; a BNB Chain read failed; the settlement record could not be read; the route reports `FAILED` |
| `REFUNDED` | Refunded by the route | Route status `REFUNDED` on a record that matches the terms and lists `zcashTxid` among its origin hashes. Without that the verdict is `NOT_VERIFIABLE`: the statement would be about the deposit address, not about this transaction |
| `IN_PROGRESS` | Payment in progress | The record matches and the route is in `PENDING_DEPOSIT`, `KNOWN_DEPOSIT_TX`, `INCOMPLETE_DEPOSIT` or `PROCESSING`, or the route reports `SUCCESS` and a destination transaction that is not accounted for as the refund of a surplus is not visible yet, or not final yet |
| `PARTIALLY_PAID` | Partially paid | The transfers to the invoice address sum to less than the amount |
| `AWAITING_SETTLEMENT` | Delivered to the invoice address, not yet settled to the payee | Transfers reach the amount, and `totalPaid < amount`, or `lastSettledBlock` is lower than the block of the last destination transfer of this receipt, or it is the same block and the settle is not shown to come after that transfer, or the settle is not final yet |
| `PAID_LATE` | Paid after the expiry | Settled; the amount was reached after `expiry` |
| `PAID_FROM_TRANSPARENT` | Paid from transparent funds (the payer's address is visible) | Settled on time; the Zcash transaction has transparent inputs |
| `PAID_ON_TIME_SHIELDED_ONE_SOURCE` | Paid on time; shielded funding seen by one Zcash source only | Settled on time; `zcash-a` passes; `zcash-b` is `unavailable`: no second source answered, or one source alone says which transaction completed the amount for a record that lists none or several |
| `PAID_ON_TIME_SHIELDED` | Paid on time from shielded funds | All six checks pass |

Flags carry every fact that the headline does not: `LATE`, `FUNDED_FROM_TRANSPARENT`, `SINGLE_ZCASH_SOURCE`, `SINGLE_BNB_NODE`, `OVERPAID`, `HISTORY_INCOMPLETE`. A verdict that states a fact is never derived from a check that is `unavailable`. The same source passed twice, or two sources with the same name or the same operator, count as one source. `SINGLE_ZCASH_SOURCE` is set exactly when the Zcash facts in use rest on one independent source; it is never set when two independent sources answered and agree, whatever the other checks say. For a record that lists no Zcash transaction, or several, which one completed the amount is one of these facts. The sentence that names the sources follows the facts in use. One independent source reports the transaction: the sentence says so, and says it is not confirmed by a second source when another source answered and does not report it. Two or more independent sources agree: the sentence names them, and adds any source that answered and does not report the transaction, without calling the payment unconfirmed. Sources that report the transaction differ: the sentence says they differ. Behind it stand what follows from the id of the transaction, when a source handed over the bytes and the id was recomputed (`trust.idRecomputedBy`): what it pays and from what. Its block, its time and the order of payments rest on the services. Then the nodes of BNB Chain (`trust.bnbNodes`), and what the route alone says.

Values of a remote answer in a text. A value that comes from a remote answer (the route record, a Zcash source, a BNB Chain node) and is placed into `expected`, `actual` or a detail of a check, into the reason of the verdict, into the sentence that names the sources or into a problem message goes through one function. It shows at most 80 characters, followed by an ellipsis and the full length when the value is longer. It writes out, as `\uXXXX` or above U+FFFF as `\u{XXXXX}`, every character that the reference rule of section 4 refuses: by Unicode property, what a reader cannot see or what changes the reading order. A list whose number of entries the remote side chooses shows at most five entries, then how many more there are. Values that the library computed itself, or took from the terms after validating them, are shown whole.

Linkability (section 2): "no history seen" is returned only when the answer is current (HTTP 200, the service's own status code 200, an index height at or above the known floor, no stale mark) and every field of the answer that can show use is zero or empty (transaction counts, output counts, first and last seen, received and sent totals, pagination totals). One field that shows use gives "has history"; anything else gives "could not check". A stale mark is any of: `meta.stale` present with any value other than the boolean `false`; a freshness or cache part that is present and not an object; a freshness status other than the values recorded from the live service (today only `unknown`); an `ageSeconds` above 900, or one that is neither null nor a non-negative number, in the freshness or cache part; an index height reported for the data source itself that is below the floor or is no height; for Blockchair, a `context.cache` that is present and not an object, or `context.cache.live` present with any value other than the boolean `true`.

Zcash transaction reading: the parser reads the whole transaction: version 4 (version group `0x892F2085`), version 5 (`0x26A7270A`), version 6 (`0xD884B698`, pool name "Ironwood") and version 7 (`0x8787A320`). Bytes that are cut off or go on behind the end are refused. Any other version group is `unsupported`, never guessed. Output values above 21 million ZEC are rejected. The transaction id is recomputed wherever the bytes are available: double SHA-256 for version 4, ZIP 244 for 5, ZIP 229 for 6, ZIP 248 for 7. An answer whose bytes have another id is refused. ZecBlock and lightwalletd hand over bytes; Blockchair hands over fields, so its id is not recomputed, and the verifier states which sources it trusted. From version 5 on the id does not commit to proofs, signatures and input scripts, and none of these is checked. A source's answer is range-checked (non-negative integers, the echoed id equals the requested id) before it is used. A Blockchair transaction answer is read only with the service's own status code 200 (`context.code`), and a coinbase transaction counts as one transparent input, as in the byte parser: the live service marks it with `is_coinbase` true, an `input_count` of 0 or 1 and no inputs listed, and both forms are accepted. In version 7, post-quantum inputs count as transparent inputs; post-quantum outputs have no t-address and are not listed. A mined transaction of version 4 or lower at or above height 3543405 (NU7) is not used, because version 4 is invalid there.

Block proof (`@zecpay/core/zcash-block`, a separate entry point): from a raw block and a transaction id it recomputes all ids and the merkle root (a block with a repeated pair is refused), checks the header hash against its target, a least work of 2^38, the Equihash(200,9) solution and the height in the coinbase, and gives position and block time. It does not check signatures or proofs, whether the difficulty is the right one for that height, or whether the block is in the main chain; for the last it compares the block hash with the ones other sources name.

### 7.1 The signature of the payer

A payment from shielded funds names no sender, so a payer who has to show "this one was mine" (to the payee, to a shop, to an accountant) has nothing in it to point at. One thing in the payment has a key: the refund address, which the payer supplied and which the public record of the route holds. Its key signs the receipt, and the payer decides who gets the signed link.

- **What is signed.** Up to four lines, as the wallet shows them: `Payee Only: this payment was mine.`, `Request: <invoiceId>`, `Zcash transaction: <txid>`, `Note: <note>` (no such line without a note, so that no two proofs share a text). The invoice id commits to chain, factory, token, payee, amount, expiry and reference, so the signature fits this one payment. The note follows the rules of a reference (section 4) and stands last, so it cannot imitate another line.
- **How.** `signMessage` of the Zcash Wallet Adapter with `signingMode: 'current'`: the signed message of a transparent address, as zcashd and Noir Wallet make it. Double SHA-256 over `Zcash Signed Message:\n` and the text, each behind its length; 65 bytes, a header (27 to 34) and r and s. Our check recovers the public key and compares its `t1` address. It was held against the verifier of Noir Wallet's own SDK with 180 signatures: both name the same address.
- **The link.** Both parts are unpadded base64url, and decoding is strict: another length, another alphabet, an empty note or one that breaks its rules is `BAD_PROOF`. The signature stands last, because 65 bytes never end in a dot, a dash or an underscore, which chats and mail programs leave out at the end of a link. A plain receipt link stays as it was, and whoever reads only that format refuses a signed one.
- **The check** (`checkPayerProof`). `signed`: the refund address in the record of the route signed exactly this text. `other`: it did not. `unknown`: there is no record, the route check of the receipt did not pass, the refund address cannot sign such a message (`t3`, or a shielded one, `u1` or `zs1`), or the signature could not be computed here. It is no seventh check: the verdict, its flags and the exit code of the command line do not depend on it. A note is shown only when the result is `signed`.
- **What it says and what not.** Whoever holds the key of the refund address says that the payment was theirs. The page asks the payer for an address of their own, and the record cannot say more than that. A signature adds nothing to what is public: it exists only in the link that the payer hands on.

## 8. Compliance requirements (from the 1Click API Terms of Use)

- The app asks for no confidential swap: it never sends `confidentiality` (section 6). The route itself settles every swap on a shard that is not public since 2026-10-27 (section 7, "What the route alone says"); no text of ours may say that the swap can be followed publicly from end to end.
- Every quote carries the payer's own transparent address as `refundTo`. No proxy, mixer or intermediary address.
- Terms-of-use page with the required flow-down clauses, accepted before any quote: irreversibility, network fees, slippage and bridging risk, no guarantee of price or execution, funds may be delayed, held or refunded, no direct contract between the user and the route provider, restricted persons and jurisdictions may not use the app.
- Screen the payee address with the sanctions oracle before quoting.
- Describe the route provider only as a technology provider. No "powered by" marketing, no implied partnership.
- Do not store route API data. Static transaction identifiers inside a receipt link are fine. No recorded answer of the route API is kept in the repository, in a screenshot neither: tests use synthetic fixtures of the same shape, marked as synthetic, and an opt-in live test compares the shape with the live service. A price or a duration that we state ourselves, with the time it was read, is a finding of ours and may stay.
- Do not expose a proxy of the route API.

## 9. Repository layout

```
contracts/            Foundry project (section 5)
packages/core/        TypeScript library: terms, links, invoice ids, route client, Zcash reader, verification
packages/session/     The app without its screens: request, pay, settle, check (docs/SESSION.md)
packages/verify-cli/  Command-line verifier for a receipt link
apps/gate/            Local-only page that runs one real payment end to end and writes evidence (Gate G1)
apps/web/             The web app and its simulation
examples/             Two worked integrations: a contract that hands over an NFT when a request is paid, a shop server
design/               Design brief and concept rounds
docs/                 This spec, the build plan, runbooks
evidence/             Evidence of real runs (public data only)
research/, spikes/    Research and technical spikes
```

Rules for every package: no secrets in the repo or in logs; no telemetry; no CDN at runtime; pinned dependency versions with a lockfile; anything simulated is labelled as simulated in the UI and in file names.

## 10. Open points

- Answered on 2026-12-26 (`evidence/g1`): a shielded-funded deposit **of ours** is credited by the route, in both runs of Gate G1. For payments of other people it was measured from public chain data on 2026-12-23: in 24 hours, 472 of 473 registered deposits that came only from shielded pools, to accounts of the form of a 1Click deposit address, were credited in full; the one refused was below the minimum of 0.001 ZEC. Counted twice, by two agents from different sources (`spikes/06-shielded-deposit-survey/`).
- What happens to unused ZEC. In our four payments 2,485 to 2,956 zatoshi (1.3% to 1.5% of what was sent) were left over; they stayed with the route and no refund was seen (read on 2026-12-31). Each rest is below the refund fee of 32,000 zatoshi that the quotes name. The amount received at the invoice address was exact each time.
- Whether the amount passed to the wallet is the amount received by the recipient (fee on top) or includes the fee.
- How long the route keeps a status record for an old deposit address.
- Whether the route provider confirms that keyless use with shielded-funded deposits is acceptable (owner asks in the hackathon channel).
- How the route delivers native BNB (plain transfer or contract call, and with what gas limit). Decides whether native BNB joins the allow list.
- Whether the route ever lists a transaction in `destinationChainTxHashes` that does not pay the recipient, other than the Zcash refund of a surplus. That one is known since 2026-12-24 and handled in section 7. Every other one on BNB Chain is refused by the verifier.
- A receipt can be re-verified only while the route keeps its record. Afterwards the settlement record on BNB Chain still shows the invoice as paid, but the Zcash side can no longer be linked. The real app must show the invoice status from the contract next to the receipt verdict.
- The ChainSafe proxy has no documented terms or limits. It is one of three sources, and the best verdict does not need it.
- The route needs about 8 to 15 minutes by our estimate, about 8 by its own (460 s). Measured on payments of other people: from the Zcash block to the credit on NEAR 72 s (median; 136 s for the 90th percentile), from the credit to the first withdrawal 29 s (39 s). The first two payments of our own (2026-12-25 and 2026-12-26 UTC): 76 s and 80 s from the time of the Zcash block to the USDT at the invoice address (`evidence/g1`), and 2 min 24 s and 2 min 2 s from the transaction id to SUCCESS, as the gate page logged it. The estimate stays until more runs are measured. An invoice whose expiry is nearer than that cannot be paid on time; the real app needs a rule for the shortest expiry it accepts.
- Paying after the expiry. As specified, the app refuses an expired invoice and a quote whose deadline is after the expiry, so a payment made through the app is late only when the route itself is slow. A payee would usually rather be paid late than not at all. Proposal for the real app (to decide in the product phase, not needed for Gate G1): an explicit "pay anyway" step for an expired invoice, acknowledged by the payer, which passes an opt-in flag to the quote validation and whose receipt says "paid after the expiry". Evidence run 6 depends on it.
- The reference rule refuses emoji sequences that need U+FE0F or U+200D, and Persian text written with U+200C (third review, R4-F9). Kept for Gate G1. Product phase: say so in the form's help text, or allow these three code points only between visible characters.
- Spaces in a reference (sixth review of the library, 2026-12-23). Two references that differ only by a run of U+0020, or by one at an end, look the same in a browser. And U+3000, U+00A0 and U+202F, which Japanese, Chinese and French typing produces, are refused. Decided for the product phase: the invoice form turns every space character into U+0020, joins runs and cuts both ends before validation, and the library refuses a reference with a leading, trailing or double U+0020. The gate page writes its own fixed reference, so nothing changes for Gate G1.
- Stale marks not applied (fourth review): a freshness part that is absent; fields the recorded answers do not carry; the age of `generatedAt` and `observedAt`, which would need the caller's clock. A freshness status other than `unknown` reads as stale, so a new value sent by the live service turns every lookup into "could not check" until it is recorded here.
- Answered in draft 8: version 7 transactions are read (section 7).
- The smallest amount the route accepts moves. On 2026-12-22 at 22:11 and 22:36 UTC it refused 1 USDT ("Amount is too low for bridge") and asked for a little more; at 21:02 UTC and on 2026-12-23 at 01:15 UTC it quoted 1 USDT. Gate G1 therefore pays 1.5 USDT. Decided for the real app (section 16): the smallest request it offers is 1.5 USDT; when the route refuses an amount as too small, the app shows the smallest amount the route named, to the payee while the request is created and to the payer at the quote.
- The route stops at times: about ten minutes on 2026-12-22 and a planned maintenance of two hours on 2026-12-23 ("Quoting for this pair is not available"; the token list answered HTTP 500). The app takes an indicative quote before anything is deployed, funded or paid; what the route does with a deposit already made when it stops is unknown, and there is reason for care: in the public data of two days no deposit was registered later than 7 Zcash confirmations after its block, and in the 25 hours after the maintenance none from the time of the maintenance (`spikes/06-shielded-deposit-survey/`, "When the bridge stands still"). A page can see from public data whether the bridge moves (`spikes/08-bridge-pulse/`). Decided for the real app (section 16): it shows whether the route answers before a payer starts, and links to the official status page <https://partners.near-intents.org/shield/status> (its public JSON sends no CORS header, and there is no server of ours that could read it).
- Which refund address to pass. Today it is the wallet's own transparent address: its history is public, and all payments of one account share it. A shielded address has no public history, but it would publish a shielded address of the payer, and the claim of section 2 would have to change. Decided (section 16): the wallet's own transparent address, or another transparent address of the payer. The claim and the linkability check stay as they are. A payment from another wallet is outside of this: that wallet chooses (sections 2 and 6).
- Noir Wallet 2.3.0, read from its public source (`research/evidence/noir-wallet-2.3.0-source-facts.md`); a connection was observed on 2026-12-25 and agreed with it, two payments were observed on 2026-12-26 with version 2.3.1, a decline of a payment was not: it answers pages on `https://` and on `http://localhost` only; a decline arrives as provider code -32603 with exactly the text `User rejected the transaction`, not as 4001; its page interface gives up after 5 minutes while the wallet may still send; the page learns of a locked wallet only by asking for the accounts; "Failed" in the wallet's Activity does not prove that nothing was sent; in its side panel, which is on by default, it cannot confirm a payment that a page asks for, only in a window of its own (corrected in the source of 2.3.1, not observed); its transactions expire about 2 minutes after they were begun, so a busy computer can miss that, and its `Speed Up` then sends another transaction without telling the page. From the press on Pay to the transaction id it took 22 s and 32 s, the approval by hand included. The first payment entered a block 5 blocks before its expiry height, the second one 2 blocks before, on a computer under full load. The gate page follows these facts (`docs/gate-feedback-6.md`). The real app takes the same rules, corrected by what the first real runs show.

## 11. Changes from draft 1 (2026-12-22, after the independent reviews)

Contracts:

- `settleMany` removed. Its failure isolation was not gas-safe (a successful transaction could skip a funded invoice; one gas-burning invoice starved the rest). Multicall3 does the same job.
- `settle` reordered to checks, effects, interactions; `sweep` takes the exact amount and returns nothing.
- `recover` and `AssetRecovered` added, so a wrong ERC-20 token or stray BNB at an invoice address is not stuck.
- The record keeps blocks instead of timestamps and counts settlements; `InvoiceSettled` carries `previousSettledBlock`. Reason: the public RPC endpoints refuse `eth_getLogs`.
- `InvalidTerms` also covers a payee equal to the factory, the vault implementation or the token.
- The vault implementation refuses native BNB sent to itself.
- Deployment: no metadata hash; the deploy script checks the chain id and compares with the committed prediction; neutral salt string.
- Native BNB is off the app's allow list; the behaviour of an invoice address that already has code is documented (rule 7).

Library and verification:

- Destination hashes are normalised and deduplicated (a hash listed twice was counted twice).
- Settlement is read from contract storage with `eth_call`; events are detail. An unreadable settlement record gives `NOT_VERIFIABLE`, never "awaiting settlement".
- Zcash sources are a list; one source gives the distinct verdict `PAID_ON_TIME_SHIELDED_ONE_SOURCE`; the same source twice counts once. `IN_PROGRESS` added.
- The route record must be the record of the receipt's deposit address, an `EXACT_OUTPUT` swap from ZEC, with a positive quoted amount.
- The amount string given to the wallet is formatted locally from the integer; the quote validation checks every echoed field and bounds the quoted amount.
- The linkability check derives history from the fields a real answer carries, and reports "could not check" instead of "no history" when unsure.
- Link decoding rejects invisible characters in the reference and an out-of-range expiry.

## 12. Changes from draft 2 (2026-12-22, after the second independent reviews)

Decisions on the points the reviewers left to us:

- The chain id stays in the invoice id (section 4). Funds sent to an invoice address on another network are not recoverable; in exchange a payment on another chain can never count as payment of this invoice.
- The history chain is unbounded by design; the reader is bounded (25 blocks) and reports partial (rule 9).
- `REFUNDED` needs the receipt's transaction among the origin hashes.
- A destination hash that cannot be read makes `bnb-transfer` unavailable instead of being dropped without a word.
- The reference rule is by Unicode property, not by a list of code points.
- The two-hour order rule is never skipped: no block time from any source in use means `unavailable`. The ChainSafe source fetches the block time with `GetBlock`.

Other changes:

- `Pin.s.sol` and the gate page's endpoint read the deployment receipt from the node and refuse a local development node (rule 11).
- "Settled" for a receipt also needs `lastSettledBlock` at or after the receipt's last destination transfer.
- A real quote is never validated without the indicative amount; strict time formats; expiry compared; the invoice address is derived inside the validation.
- One wallet request per deposit address is a rule of the product (section 6, step 6), not only of the gate page.
- Zcash sources: structural comparison, validated output addresses, names and operators normalised, fields of one answer checked against each other.
- History completeness also checks running totals; linkability returns "no history seen" only from a current answer with every history field empty.
- The BNB Chain reader must report chain id 56.
- Browser Zcash sources chosen (spike 05): ZecBlock first, Blockchair second, the ChainSafe proxy as fallback.

## 13. Changes from draft 3 (2026-12-22, after the third independent reviews)

Findings R4-F1 to R4-F11 of the core review and the second gate review. Decisions:

- The sentence that names the Zcash sources follows the facts in use; two agreeing sources are never described as unconfirmed because a third one lags (R4-F1).
- The route's hash lists are never filtered. An unreadable entry, or a list that is not a list, makes the check that uses it `unavailable` and is named (R4-F2).
- An answer to a dry request that carries a deposit address is refused (R4-F3). The echoed request must not name other routing (R4-F10).
- Stale marks of the address lookups are defined (R4-F4). Blockchair transaction answers need the service's status code 200, and a coinbase transaction counts as one transparent input (R4-F5).
- The block returned for a destination receipt must be the block asked for (R4-F6). At the 25-block bound the reader claims the first settlement only when it found it (R4-F7).
- "Settled" inside one block: the settle must come after the transfer of this receipt, by log position (R4-F8).
- Destination hashes are read with or without the `0x` prefix.
- A quote restored from storage is never paid.
- Kept as they are: the strict reference rule (R4-F9, open point), the recorded real quote that names a non-invoice recipient (R4-F11, open point), the wallet lock released only by an explicit user rejection (provider code 4001 in the gate page), and the explicit acknowledgement when the wallet's maximum cannot be read.

## 14. Changes from draft 4 (2026-12-23, after the fourth independent reviews)

The fourth reviews found no P0 and no P1. Decisions on their P2 findings (`docs/core-feedback-4.md`, `docs/gate-feedback-4.md`):

- An entry of a route hash list can be read only when it is an object with a text hash of 64 hexadecimal digits. Every other entry, a text that is not a transaction hash included, is a problem named by position and kind, and gives `NOT_VERIFIABLE` in every route state (R5-F2). Draft 4 showed such a text cut to 90 characters and left the verdict in progress or refunded outside `SUCCESS`.
- Values of a remote answer are cut to 80 characters and written without control or direction characters wherever the library places them into a text (R5-F2).
- A `swapDetails` that is not an object is a problem of the record. Entry problems of the destination list are stated in `bnb-transfer` only.
- The list of stale marks is written wider: any value of `meta.stale` other than `false`, any value of `context.cache.live` other than `true`, and parts that are not objects.
- A coinbase answer of Blockchair is accepted in both forms the live service uses (R5-F1).
- Native BNB: the order inside a block is compared by transaction index.
- Version 7 transactions stay unsupported; evidence of where they occur is recorded.
- No recorded answer of the route API is kept in the repository (terms of use, clause 4.1(e)). The two core fixtures and seven spike files are replaced by synthetic fixtures and distilled notes. This closes R4-F11.
- Reviewer tests of earlier rounds that stated draft 3 rules are brought to the current rules, each with a comment that names the rule.

## 15. Changes from draft 5 (2026-12-23, after the fifth independent review of the library)

The review found no P0 and no P1. Decisions on its P2 findings (`research/raw/workflow-results/g1-slice-fix3b.json`, key `verify:core-r5`):

- Values of a remote answer in a text: the characters written out are those the reference rule refuses, by Unicode property. Draft 5 listed ranges, which left out U+061C, U+2060 to U+2064, tag characters and others.
- A text shows at most five entries of a list whose length the remote side chooses, and at most 16 destination transactions of one record are read.
- The link of `bnb-transfer` is given only when the destination list was read in full.
- An origin id is compared as the route sent it. White space around it makes the entry readable but not a match; this errs on the refusing side.
- Gate G1 pays 1.5 USDT instead of 1 USDT, because the smallest amount the route accepts moved above 1 USDT twice on 2026-12-22.
- Two screenshots of the gate page had shown a whole answer of the route to an indicative request. They are replaced (their old versions in the history: `PROJECT_STATUS.md`, section "Repository"); the screenshot of the real mode is taken before the route is asked.

## 16. Product decisions (2026-12-23)

Made by us for the real app. The gate page keeps its own, narrower limits.

1. **Name.** Payee Only: two parallel strokes across a cheque with the words "account payee" mean that it is paid to the named payee and to nobody else (Bills of Exchange Act 1882, section 81A, <https://www.legislation.gov.uk/ukpga/Vict/45-46/61/section/81A>). The invoice address does the same by construction. Checked on 2026-12-23: `payeeonly` and `payee-only` free on npm, no protocol or token of that name found, `payeeonly.xyz`, `.app` and `.finance` not registered. A GitHub user `payeeonly` without repositories exists. New packages use the scope `@payeeonly/`.
2. **Logic apart from screens.** Everything the app decides lives in `packages/session`; its contract is `docs/SESSION.md`. A screen shows a snapshot and calls actions.
3. **Amounts.** A request is at least 1.5 USDT (the smallest amount of the route moves around 1 USDT and is not documented; when it names a larger one, the app shows that) and at most 500 USDT while the contracts are not audited and the route may hold a payment for review.
4. **Expiry.** One hour to 90 days, 24 hours by default. Nothing is sent when less than 30 minutes are left before the deadline of the quote or the expiry.
5. **One press.** The app takes the indicative quote by itself, and one press runs the real quote, the wallet's maximum, the last checks and the request to the wallet. It asks a second time only when the real quote is more than 2% above the amount on the screen, or when the wallet's maximum cannot be read.
6. **No second payment.** Before the wallet is asked, BNB Chain is read: a request whose amount is already covered is not paid again. After an unclear outcome the wallet is never asked again for the same deposit address, and a new attempt needs a wait until the first one can no longer be mined (30 minutes for Noir Wallet 2.3.0, 90 for any other version, 5 when the wallet itself says that the payment did not go through), a fresh look at the route and at the deposit address on Zcash, and three confirmations of the payer. The look at Zcash is there because the route hears of a deposit from the bridge, and the bridge can stand still. The wait falls away when the payer confirms a fourth thing, that they declined the payment in the wallet themselves: the wallet's own word for that can get lost, and nothing was sent then.
7. **State of the route.** Its public token list is read before the payer starts; the official status page is linked. Before the wallet is asked, the app also looks whether the bridge that credits ZEC has recorded anything in the last 15 minutes (`spikes/08-bridge-pulse/`). If not, it says since when, recommends to wait, and lets the payer go on only after a separate confirmation. If the check cannot be made, it says so and does not block.
8. **Refund address.** The wallet's own transparent address, or another transparent address that the payer types and calls their own (section 8: no intermediary address). Both get the history check. A shielded refund address is not offered: it would publish a shielded address of the payer. Another wallet can choose one by itself (section 6), and the page says so.
9. **Reference.** The form turns every space character into U+0020, joins runs and cuts both ends; the strict character rule stays, with a help text. The matching rule inside the library waits until after Gate G1, because the gate page uses the library as it is.
10. **Later, not now.** Paying after the expiry (needs a change of the library; evidence run 6 waits for it), native BNB (evidence run 8), payment of our own quote from another Zcash wallet by a ZIP-321 link. The steps for a wallet that takes its own quote are built (section 6).

## 17. Changes from draft 6 (2026-12-24, two forms of a finished route record)

Found by reading public records of the route next to the Zcash chain. Only counts were kept.

- A finished record can list no Zcash transaction for good. Draft 6 called that a record that does not match and gave `NOT_VERIFIABLE` for money that had arrived. It is now tied by the one-time deposit address and the exact amount (section 7).
- The amount alone does not tell two transactions to one address apart. How the route counts a second deposit in `depositedAmount` could not be learned: of the two readable records with several deposits, both refunded, one named the amount of one deposit, the other neither that nor the sum. So the transaction must also be the first that paid the address.
- The Zcash refund of a surplus stands among the destination hashes. Draft 6 waited for it on BNB Chain for ever and stayed `IN_PROGRESS`. It is now accounted for by evidence (section 7).
- A refund of a surplus to a transparent address, the kind the app asks for, is rare: one such record was checked against its Zcash transaction. There `refundedAmount` was `depositedAmount` less `amountIn` less the expected refund fee, and the transaction paid a little more than that, because the fee was lower. So `refundedAmount` is no upper limit for what the refund pays; the unused part of the deposit is.
- `ZcashSource` has a new optional method, `firstPaymentTo(address)`; ZecBlock and Blockchair have it (replaced in draft 8, section 18). Since 2026-12-26 the lightwalletd sources answer the same question with `isFirstPaymentTo(address, txid)`: Blockchair had refused the second question of a receipt twice that day, and ZecBlock stood alone. When one source stands alone, the text now says why the others gave no answer. No verdict code and no flag is new. One source alone that names the first payment gives the verdict of one source.
- While an entry of the destination list is not accounted for and the rest covers the amount, the texts name the money that came.
- Gate G1, criterion 3: when the route lists no Zcash transaction, it passes only when two Zcash sources agree on the payment to the deposit address. One source leaves it open. When one source alone says that it was the first payment there, the criterion passes and its note says so. Criterion 2 counts the two sources that report no transparent input.

## 18. Changes from draft 7 (2026-12-31, after the audit)

- The facts of BNB Chain come from two nodes of different operators, and their answers are compared (section 7, "Two BNB Chain nodes"). Draft 7 believed one node about the time of the payment and about the settlement. New flag: `SINGLE_BNB_NODE`. New field: `trust.bnbNodes`. New export: `bnbTransport(urls)`, the transport for the addresses of one operator. `VerifySources.bnb` takes a list of nodes; a plain reader is still accepted and counts as one node.
- Only final blocks count, and a block must have the hash that the receipt names. A payment or a settle above the last final block is "not final yet", with the new field `notFinal`; no new verdict code.
- When the record of the route lists no Zcash transaction, or several, the transaction of the receipt must be the one with which the payments to the deposit address reached the quoted amount. Draft 7 asked for the first payment and an exact amount: dust of a stranger could spoil an honest receipt, and in a list of several a shielded payment that came later passed for the one that was swapped.
- `coveringPaymentTo(address, amountZat)` is a new optional method of `ZcashSource`; ZecBlock, Blockchair and both lightwalletd sources have it. `firstPaymentTo` and `isFirstPaymentTo` are gone. `ZcashTxInfo` has a new optional field `blockHash`.
- The ids of Zcash transactions of the versions 4 to 7 are recomputed from their bytes, and the statement says what follows from an id and what rests on the services.
- The signature of the route on the quote inside its record is checked: a wrong one gives `NOT_VERIFIABLE`. So does a new key of the route until a release knows it, because it cannot be told from a forged one; the text names that reason. The source of the key and how to add one stand in `packages/core/src/quote-signature.ts`, and `packages/core/scripts/probe-quote-signature.mjs` asks the route whether it still fits.
- The statement says that the link between the ZEC and the USDT is the word of the route alone. Sections 1, 2 and 8 no longer call the swap public.
- An adversarial suite states how many parties must lie for a false verdict (`packages/core/test/adversary/`; `ADVERSARY_CASES` and `ADVERSARY_SEED` for a longer run).
- Contracts: the code is unchanged. Section 5 names the length of an address as a limit, the gas cap of a transaction, and what `recover` cannot move.

## 19. Changes from draft 8 (2027-01-01, payment from another Zcash wallet)

- Section 6 describes the payment from a wallet that this app does not ask. Draft 8 named only a plan for one, with our own quote.
- Section 2 says for which payments the claim holds. The claim itself is unchanged.
- The refund address in a record can be a shielded one. It cannot sign a receipt (section 7.1). `looksLikeShieldedAddress(text)` is a new export: it looks at the form only.
- No change to a link, a verdict or a contract.
