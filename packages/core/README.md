# @zecpay/core

Terms, links, invoice addresses, route client, Zcash readers, BNB Chain readers and receipt verification
(docs/SPEC.md draft 4, sections 2 to 7). Entry `.` is browser-safe (no Node built-ins, checked by `pnpm check:browser`);
`./node` adds `lightwalletdSource` (gRPC).

Commands: `pnpm test`, `pnpm typecheck`, `pnpm build`, `pnpm check:browser`.
`LIVE=1 pnpm test` adds read-only network checks (a dry route quote, `eth_call` and `eth_getBlockReceipts` on the public
BNB Chain RPC, ZecBlock, the ChainSafe proxy, lightwalletd). The Blockchair check also needs `LIVE_BLOCKCHAIR=1`.

Factory and vault implementation addresses always come from the caller (the pinned deployment file
`contracts/deployments/predicted.json`), never from a link. The link decoders and the quote functions require them.
The tests read that file too.

If your code was written against the previous version, read "Migration from the previous version" at the end first;
its part "Round 3" lists what SPEC draft 4 changed.

## Public API

### Terms and links (`terms`)
- `Terms { chainId, token, payee, amount, expiry, reference, salt }`, `ReceiptLinkData { terms, depositAddress, zcashTxid }`.
- `TermsOptions { allowedTokens?, factory?, vaultImplementation? }` (for `validateTerms` and the two encoders).
  `LinkOptions { factory, vaultImplementation, allowedTokens? }` (for the two decoders: both addresses are required).
  `allowedTokens` defaults to `ALLOWED_TOKENS` (USDT only). Pass `TOKENS_WITH_NATIVE` to accept native BNB.
- `validateTerms(terms, opts?)`: throws `TermsError` with a `code`. The payee must be non-zero (`ZERO_PAYEE`) and not the
  token, the factory or the vault implementation (`BAD_PAYEE`). The reference is at most 140 UTF-8 bytes. Any uint64
  expiry is valid terms, as in the contract.
- Reference rule (`REFERENCE_HIDDEN_CHARACTER`), by Unicode property: no code point of general category Cc, Cf, Cs, Co,
  Zl or Zp, no Zs other than U+0020, no code point with Default_Ignorable_Code_Point, and not U+2800. So the soft hyphen
  (U+00AD), the no-break space (U+00A0), variation selectors, tag characters and Hangul fillers are refused; the plain
  space and visible text in any script are accepted. `hiddenCharacterIn(text)` returns the first refused code point as
  `"U+XXXX"`, or null.
- `refHash({ salt, reference })`: `keccak256(salt ‖ reference)`. The salt must be 32 bytes of hex (`BAD_SALT`).
- `encodePayLink(origin, terms, opts?)` and `encodeReceiptLink(origin, data, opts?)`.
- `decodePayLink(urlOrFragment, { factory, vaultImplementation, allowedTokens? })` and
  `decodeReceiptLink(urlOrFragment, { factory, vaultImplementation, allowedTokens? })`. Without the two pinned addresses
  nothing is decoded (`NO_PINNED_DEPLOYMENT`). Pay links (`/pay#...`) and receipt links (`/r#...`) decode separately:
  each decoder refuses the other kind, a wrong path, a wrong number of parts, non-canonical JSON and unknown keys
  (`BAD_LINK`). A link carries an expiry of 1 to `MAX_LINK_EXPIRY` (8,640,000,000,000) only; the token must be on the
  allow list.
- Origin rule (`BAD_ORIGIN`), in the encoders and for a full link in the decoders: the origin is `https`, or `http` on
  `localhost`, `127.0.0.1` or `[::1]`; no user name or password; the origin given to an encoder carries no query and no
  fragment. `javascript:`, `data:` and plain `http` on another host are refused. A bare fragment (`#v1...` or `v1...`)
  has no origin and is still decoded.

### Invoice address (`invoice`)
- `invoiceId(terms, factory)`, `invoiceAddress(terms, { factory, vaultImplementation })`, `implementationAddress(factory)`,
  `eip1167InitCode(implementation)`. Unchanged.

### Route (`route`)
- `RouteClient({ fetch?, baseUrl? }).tokens() / quote(req) / status(depositAddress) / submitDeposit(...)`.
- `buildQuoteRequest({ terms, factory, vaultImplementation, refundTo, dry, now, allowedTokens? })`: the request of SPEC
  section 6. The recipient is the invoice address, derived inside from the terms and the two pinned addresses; the
  caller cannot supply another one. `now` is a `Date` or milliseconds; a value that is not a finite time, or a number
  below 10^12 (a time in seconds), throws `RouteError` (`BAD_INPUT`).
- `validateQuoteResponse(request, response, { terms, factory, vaultImplementation, now, indicativeAmountIn?, allowedTokens? })`
  returns `ValidatedQuote { depositAddress, amountInZat, amountInFormatted, quoteDeadline }` or throws
  `QuoteValidationError` listing every problem (`problems[].code`). It derives the invoice address itself and applies
  every rule of SPEC section 6 step 5 to the echoed request and to the request the caller holds:
  - recipient (the derived invoice address) and its type, destination asset, amount, swap kind, origin asset, refund
    address and its type, deposit type and mode, deadline, and the echoed `dry` flag (`DRY`) and `slippageTolerance`
    (`SLIPPAGE`), which must equal the request; the request itself must carry slippage 100;
  - no memo, no app fees, a public swap; a real quote carries a mainnet t1/t3 deposit address. **An answer to a dry
    request that carries a deposit address is refused** (`DRY_DEPOSIT_ADDRESS`): the 110% bound is not required of a
    dry request, so a deposit address only ever comes out of a real quote that passed every bound;
  - no other routing: `virtualChainRecipient`, `virtualChainRefundRecipient` and `customRecipientMsg` are absent or
    null, in the echoed request and in the request the caller holds (`VIRTUAL_CHAIN_RECIPIENT`,
    `VIRTUAL_CHAIN_REFUND_RECIPIENT`, `CUSTOM_RECIPIENT_MSG`, one problem per key);
  - `amountOut` and `minAmountOut` cover the amount;
  - `amountIn` is a positive integer, at most 21,000,000 ZEC, and at most 110% of `indicativeAmountIn`.
    **A real quote (`dry: false`) without `indicativeAmountIn` is refused** (`INDICATIVE_MISSING`): the bound is never
    skipped. Only a dry request may be validated without it;
  - times: `now` is in milliseconds (below 10^12 is refused with `RouteError`); `now` is before `terms.expiry`
    (`EXPIRED`); the request deadline is a strict ISO 8601 date-time with a zone
    (`YYYY-MM-DDTHH:MM:SS[.fff]Z` or with `+hh:mm`), lies after `now` and not after the expiry (`DEADLINE`); the quote's
    own deadline has the same form and lies after `now` (`QUOTE_DEADLINE`). The function does not read the clock.
- `amountInFormatted` is produced here by `formatZatoshi(amountInZat)`. The route's own string must equal it exactly;
  it is never passed on to the wallet.
- `parseStatusResponse(json)`: checks that the answer is an object with a known state. The two hash lists
  (`swapDetails.originChainTxHashes`, `swapDetails.destinationChainTxHashes`) are handed out exactly as the route sent
  them: nothing is filtered, nothing is defaulted, an absent list stays absent. Their type is `unknown`.
- `readRouteHashes(value, 'origin' | 'destination')` -> `RouteHashes { hashes, positions, problems }`: the one reader of
  such a list. Absent or null means "not reported yet" (no hash, no problem). A value that is not a list is one problem.
  An entry that is not an object with a text `hash` is one problem. A problem text names the list, the position
  (counting from 1) and the kind of value (`a number`, `null`, `a text of N characters`, `an object without a text
  hash`, `a list`, ...); it never contains the value. `hashes` are the text hashes as sent, `positions` their places in
  the list. A caller that finds `problems` must not state anything from that list.
- `RouteError`, `QuoteValidationError`, types `BuildQuoteInput`, `QuoteContext`, `QuoteRequest`, `QuoteResponse`,
  `StatusResponse`, `QuoteProblem`, `ValidatedQuote`, `RouteState`, `RouteHashes`, `RouteHashListName`, `TxDetails`.

### Zcash (`zcash/address`, `zcash/tx`, `zcash/sources`)
- `isMainnetTransparentAddress`, `scriptToAddress`, `addressToScript` (t1 and t3).
- `parseTransparentPrefix(rawHex)`: header and transparent bundle of v4, v5 and v6 transactions. Compact sizes must use
  the shortest form and an output value is at most 21,000,000 ZEC. It never reads shielded bundles.
- `shieldedTailProblem(rawHex)`: null, or why the bytes behind the transparent part cannot be a whole transaction. A
  version 5 transaction must end exactly where its own Sapling and Orchard counts say; a version 5 or 6 transaction may
  not end right behind its transparent part. Nothing shielded is decoded: only lengths are walked.
- `computeV4Txid(rawHex)`: the id of a version 4 transaction (double SHA-256 of all its bytes). Throws for v5 and v6,
  whose id cannot be computed from the transparent part.
- `ZcashSource { name, operator?, label?, getTx(txid), url?(txid) }`, `ZcashTxInfo { txid, version, height, blockTime,
  transparentInputs, outputs, idCheckedFromBytes? }`.
- `zecblockSource(fetch?)`: ZecBlock (`api.zecblock.com`). Parses the returned bytes locally, checks the id, the
  network, the main-chain flag, and that the service's own decoding agrees with the bytes: version, number of inputs,
  every output in value, address and script, and `decoded.hex` equal to the bytes.
- `blockchairSource(fetch?)`: Blockchair. Every field is range-checked and the returned hash must be the requested id.
  The answer must list its inputs, as many as `input_count` says; `output_count`, when present, equals the outputs
  listed; an output that names another transaction is refused. The answer is read only when it carries the service's
  own status code 200 (`context.code`): another code, no code or no `context` object is a source error, also with empty
  data, and never "unknown transaction". A coinbase transaction (`is_coinbase: true`) counts as one transparent input.
- `chainsafeLightwalletdSource(fetch?, baseUrl?)`: lightwalletd through a gRPC-web proxy hosted by ChainSafe:
  `GetTransaction`, then `GetBlock` for the time of the block at the reported height. When `GetBlock` fails or answers
  for another height, `blockTime` stays null. An answer whose content type does not start with `application/grpc-web`
  is refused. Its operator label is `zec.rocks`, because the proxy appears to forward there: it does not count as a
  second source next to the Node lightwalletd source.
- `browserZcashSources(fetch?)`: `[zecblock, blockchair, chainsafe-lightwalletd]`, the list to hand to `verifyReceipt`
  in a browser.
- `txInfoFromRaw({ source, txid, rawHex, height, blockTime })`: builds a `ZcashTxInfo` from bytes; for v4 it recomputes
  the id and throws `SourceError` on a mismatch; bytes that fail `shieldedTailProblem` are refused.
  `txInfoProblem(info, txid)`: why an answer cannot be used, or null; an output address must be null or a valid mainnet
  t1/t3 address. `sameTxFacts(a, b)`: whether two answers report the same height, number of transparent inputs and
  outputs, compared pair by pair.
- `@zecpay/core/node`: `lightwalletdSource({ host?, timeoutMs?, client? })` (Node only, gRPC). For a v4 transaction the
  id is recomputed from the bytes the server returned. A block answer that names its height must name the height asked.

### BNB Chain (`bnb`)
All functions take a `BnbReader` (a viem public client, or any object with the same methods). `BnbReader` now includes
`getChainId`.
- `chainIdProblem(client)`: null when the reader reports chain id 56, otherwise the reason. Never throws.
- `readSettlementRecord(client, { factory, terms })` -> `SettlementRecord { totalPaid, firstSettledBlock,
  lastSettledBlock, settlements, pending, pendingNote }`. Two `eth_call`s on the pinned factory: `invoices(invoiceId)`
  and `statusOf(terms)`. Throws when the record cannot be read or holds a number outside uint256 / uint64; no log query
  is involved. `statusOf` is cross-checked: another total, a number out of range or a status number that does not fit
  the total leaves `pending` null with the reason in `pendingNote`.
- `readSettlementHistory(client, { factory, invoiceId, record, expect?, maxHops? })` -> `SettlementHistory { status,
  events, reason, blocksRead, ignoredLogs }`. Starts at `lastSettledBlock` and follows `previousSettledBlock`, one block
  per request: `eth_getBlockReceipts`, or `eth_getLogs` with `fromBlock == toBlock` when receipts are not served. It
  never asks for logs over a range of blocks. At most 25 blocks along the chain (`MAX_HISTORY_HOPS`); when it stops at
  that bound and `record.firstSettledBlock` is given, it reads that one block as well (the status stays `partial`). The
  reason says "the block of the first settlement (N) was read as well" only when an event with
  `previousSettledBlock == 0` was found there; otherwise it says that the block named as first holds no first
  settlement. Every log is checked again: emitted by the pinned factory, topic `InvoiceSettled`, this
  invoice id, fields equal to the terms, a status that fits the log's own total. `status` is `complete` only when there
  are as many events as `settlements`, the swept amounts sum to `totalPaid`, the running totals add up, the last total
  is the record's, and exactly one event is a first settle (`previousSettledBlock == 0`); otherwise `partial` or
  `unavailable`. `Settlement.txHash` is null when the log's transaction hash is not `0x` + 64 lowercase hex;
  `Settlement.logIndex` and `Settlement.transactionIndex` are the positions of the log in its block (null when the log
  does not state a usable one). It never throws.
- `readDestinationTx(client, { txHash, token, invoiceAddress })` -> `not-found`, `reverted` or `success` with the amount
  moved to the invoice address, the block, its time, and where in the block the value arrived: `logIndex` (the last
  Transfer log of the token that moves a value above zero to the invoice address; null when a log carries no usable
  index, and for native BNB) and `transactionIndex` (as the receipt states it, or null). Throws when the receipt
  returned is not the receipt of the hash asked for, and when the block returned is not the block asked for (the block
  answer must carry `number` equal to the receipt's block number).
  `findTransferToInvoice` is the older form of it (null unless value arrived).
- `invoiceFactoryAbi`, `invoiceSettledEvent`, `INVOICE_SETTLED_TOPIC`, `toContractTerms(terms)`, `SETTLEMENT_STATUS`.
  A test compares these fragments with `contracts/abi/InvoiceFactory.json`.
- `isSanctioned(client, address)`, `hasCode(client, address)`.
- Native BNB that reaches the invoice address through a contract call (an internal transfer) is not visible without
  traces; the verifier reports that check as unavailable.

### Receipt verification (`verify`)
`verifyReceipt({ terms, depositAddress, zcashTxid }, { route, zcash, bnb, factory, vaultImplementation, allowedTokens? })`
returns `{ checks, verdict, trust, settlement }`. All I/O goes through the injected sources and there is no clock, so
the same answers give the same result. It throws only when the input terms are invalid; after that, every failure of a
source becomes an `unavailable` check.

- `bnb` must be a reader of chain 56. `getChainId` is asked once, before anything else is read from it; with any other
  answer (or none) nothing is read and both BNB Chain checks are `unavailable`.
- `zcash` is a list of sources, asked in order. The same object twice, two sources with the same name, or two sources
  with the same operator count as one source; names and operators are compared after trimming and lowercasing.
- `checks`: `terms`, `route`, `zcash-a`, `zcash-b`, `bnb-transfer`, `settlement`, each `pass`, `fail`, `pending` or
  `unavailable` with what was expected, what was seen, and the source.
- `verdict { code, label, reason, flags }`. Codes, first match wins (SPEC section 7):

| Code | When |
|---|---|
| `NOT_VERIFIABLE` | A check failed, or a check that the claim needs could not be made. `reason` says which. |
| `REFUNDED` | The route reports a refund on a record that lists this Zcash transaction among its origin hashes. Without that: `NOT_VERIFIABLE`. |
| `IN_PROGRESS` | The route is still working, or the destination transaction is not known to the RPC yet. |
| `PARTIALLY_PAID` | Less than the amount due reached the invoice address. |
| `AWAITING_SETTLEMENT` | Enough was delivered to the invoice address, and the contract record shows less than the amount due, or its last settle is older than the last transfer of this receipt. Inside one block: the settle does not come after the transfer, or the order could not be read; `reason` then says which. |
| `PAID_LATE` | Settled in full, delivered after the expiry. |
| `PAID_FROM_TRANSPARENT` | Settled in full, on time, funded from a transparent address. |
| `PAID_ON_TIME_SHIELDED_ONE_SOURCE` | Settled in full, on time, shielded funding seen by one Zcash source; the others did not answer. |
| `PAID_ON_TIME_SHIELDED` | Settled in full, on time, shielded funding seen by two sources that agree. |

- Flags, in this order: `LATE`, `FUNDED_FROM_TRANSPARENT`, `SINGLE_ZCASH_SOURCE`, `OVERPAID`, `HISTORY_INCOMPLETE`.
  `SINGLE_ZCASH_SOURCE` is set exactly when the Zcash facts in use rest on one independent source. It is counted from
  the sources that agree, not read off the status of `zcash-b`.
- "Settled" for a receipt means: `totalPaid` of the contract record covers the amount AND `lastSettledBlock` is not
  lower than the block of the last destination transfer of this receipt. An invoice that an earlier payer already
  settled does not make a later payment read as settled before its own funds were moved.
  When `lastSettledBlock` EQUALS that block, the last `InvoiceSettled` event of this invoice in that block must have a
  higher log index than the last transfer of this receipt in that block; otherwise the verdict is
  `AWAITING_SETTLEMENT` and `verdict.reason` says that the settle ran before the transfer. When the events of that
  block cannot be read, or a log carries no log index, the verdict is `AWAITING_SETTLEMENT` too, and the reason says
  that the order inside the block could not be read. (Native BNB: a plain transfer has no log, so the transaction
  indexes are compared.) Apart from this order the event history is detail (`settlement.history`); when it cannot be
  read in full the verdict stays and `HISTORY_INCOMPLETE` is set.
- Order rule: the Zcash block may be at most two hours later than the BNB Chain transfer. The rule uses the LATEST
  block time reported by the sources in use. When none of them reports a block time, `bnb-transfer` is `unavailable`
  ("no Zcash source gave a block time") and the verdict is `NOT_VERIFIABLE`; the rule is never skipped.
- Zcash answers are compared structurally: height, number of transparent inputs, and the sorted list of address and
  value pairs. A second source that answers but does not know the transaction, or disagrees, gives `NOT_VERIFIABLE`. A
  second source that does not answer gives the `..._ONE_SOURCE` code.
- The route record must be the record of this deposit address, a ZEC to BNB Chain swap for the amount due with a
  positive quoted amount. Both hash lists go through `readRouteHashes`. A problem in the origin list (the list is no
  list, an entry is no object with a text hash) makes `route` `unavailable`; a problem in the destination list makes
  `bnb-transfer` `unavailable`. Either way the problem is named in the check and the verdict is `NOT_VERIFIABLE`, in
  every route state: never `IN_PROGRESS`, `REFUNDED`, `PARTIALLY_PAID` or a paid verdict. Destination hashes are trimmed
  and lowercased, then deduplicated (a hash written without `0x` is the same hash). A text hash that is still not a
  transaction hash makes `bnb-transfer` `unavailable` as well and gives `NOT_VERIFIABLE` once the route reports
  `SUCCESS`: nothing is stated from a record that was only partly read. Every destination transaction must exist,
  succeed and pay the invoice address.
- `trust { zcashTxMapping, idRecomputedBy, statement, note }` names the sources the Zcash facts rest on; `statement` is
  the sentence for the receipt page. It follows the facts in use:
  - one independent source reports the transaction: "Only X answered, so the Zcash payment is not confirmed by a second
    source."; when another source answered and does not report it: "X reports the transaction as mined; Y answered and
    does not, so the Zcash payment is not confirmed by a second source.";
  - two or more independent sources agree: "Zcash details on this page come from X and Y, public services run by others;
    the page compared their answers and did not check the Zcash chain itself.", followed, when a further source answered
    and does not report the transaction, by " Z answered and does not report the transaction as mined." Two agreeing
    sources are never described as unconfirmed;
  - sources that report the transaction differ: "X and Y answered and report different details of this transaction, so
    the Zcash payment is not confirmed.";
  - no source reports it: "No Zcash source confirmed the transaction."
- Constants: `VERDICT_CODES`, `VERDICT_FLAGS`, `VERDICT_HEADLINES`.

### Linkability of the refund address (`linkability`)
`assessRefundAddress(address, fetchOrOptions?)` -> `RefundAddressAssessment { outcome, hasHistory, txCount, source,
answers }` with three outcomes: `HAS_HISTORY`, `NO_HISTORY_SEEN`, `COULD_NOT_CHECK` (`hasHistory` true, false, null).
Sources are asked in order (ZecBlock, then Blockchair) and asking stops at the first one that can check; `answers`
lists every service that saw the address, so the page can say which. `zecblockAddressSource`,
`blockchairAddressSource` and the `AddressHistorySource` interface allow another list through `{ sources }`.

- One field of the answer that shows use gives `HAS_HISTORY`: a transaction or output count, a listed transaction, a
  received, sent or held amount, a first-seen or last-seen time, a first funding, a pagination total.
- `NO_HISTORY_SEEN` needs a current answer: HTTP 200, the service's own status code 200 (Blockchair), mainnet, a
  transparent address (ZecBlock), an index at or above `ZCASH_INDEX_HEIGHT_FLOOR` (or `minIndexedHeight`), no stale mark;
  and EVERY field about the address zero or empty. A field this library does not know that carries a value, or a known
  field with a value it cannot read (a count of -1), stands in the way.
- Stale marks. Each one gives `COULD_NOT_CHECK` with the reason in `answers[].detail`; none of them hides history.
  - ZecBlock: `meta.stale` true; `meta.freshness` or `meta.cache` marked stale (a text with "stale", or `stale: true`);
    a `meta.freshness.status` other than the values recorded from the live service
    (`ZECBLOCK_FRESHNESS_STATUS_RECORDED`, today only `"unknown"`); an `ageSeconds` above `MAX_ANSWER_AGE_SECONDS` (900)
    in `meta.freshness` or `meta.cache`; an `ageSeconds` that is neither null nor a non-negative number; a numeric
    `meta.source.indexedHeight` below the floor, or one that is neither null nor a height.
  - Blockchair: `context.cache.live` false.
  The answers recorded by spike 05 (`test/fixtures/spike05-cipherscan-address-*.json`) carry none of these marks and
  give the outcomes they gave before.
- Anything else is `COULD_NOT_CHECK`, never "no history".

### Constants (`constants`)
Every constant of the SPEC table, the factory deployment salt included: `FACTORY_DEPLOY_SALT_TEXT`
(`"invoice-factory.v1"`) and `FACTORY_DEPLOY_SALT` (its keccak256; a test compares it with
`contracts/deployments/predicted.json`). `MIN_ROUTE_ZATOSHI` (132000) is the "smallest route amount" of the table; no
rule of this library uses it (see "Known limits"). `QUOTE_SLIPPAGE_BPS` (100) and `MIN_NOW_MS` (10^12) are new.

## What each data source is trusted for
- Route status: which transactions belong to the swap (origin and destination hashes) and the quoted ZEC amount. It is
  checked against the terms and the deposit address; it is not trusted for settlement.
- Zcash sources: the mapping from a transaction id to its content, and the block time. For a version 4 transaction the
  id is recomputed from the bytes where a source provides them. For version 5 and 6 it cannot be recomputed from the
  transparent part, so the mapping rests on the named sources; two sources run by different operators must agree for
  the two-source verdict.
- BNB Chain RPC: that it is a reader of chain 56 (its own answer), the token transfer and its block time (lateness
  against `expiry`), and the contract record of the pinned factory read with `eth_call`. Event logs are detail only and
  are re-checked before they are shown.

## Known limits
- **Known false negative.** A payer who sends less than the quoted `amountIn` but at least the route's `minAmountIn` is
  not verified: the route may complete such a swap, and `verifyReceipt` still answers `NOT_VERIFIABLE`, because the
  `zcash-a` check asks for an output that pays the deposit address at least the quoted amount. The payment itself is
  not affected; only the receipt page cannot confirm it.
- Version 6 transactions: the layout behind the transparent part is not in the SPEC, so the only length rule applied is
  that the bytes do not end right behind the transparent part. Version 5 gets the full length walk.
- The order inside one block is read from log indexes for token transfers. For native BNB a plain transfer has no log,
  so the transaction indexes are compared; a transfer and a settle inside one transaction then count as "not after".
- A destination entry whose `hash` is a text but not a transaction hash is shown in the check cut to 90 characters and
  escaped, as before. The problems `readRouteHashes` reports (wrong kinds of values) never show the value.
- The freshness status values of ZecBlock other than `"unknown"` are not documented by the service; the library treats
  every other value as a stale mark until one is recorded from a live answer and added to
  `ZECBLOCK_FRESHNESS_STATUS_RECORDED`.
- `MIN_ROUTE_ZATOSHI` is carried as a constant of the SPEC table only. A quote below it is not refused here: the SPEC
  states no such rule and the route enforces its own minimum.
- The recorded real quote in `test/fixtures/route-quote-real.json` was made for a burn-style recipient that no terms
  derive. `validateQuoteResponse` therefore refuses it for the recipient, as it must. The tests run every other rule
  against it through `checkQuoteAgainstAddress` in `src/route.ts`, which takes the invoice address as given and is not
  exported from the package entry.

## Migration from the previous version
Every changed signature, before and after. `factory` and `vaultImplementation` come from the deployment file.

| Before | After |
|---|---|
| `decodePayLink(link)` or `decodePayLink(link, { allowedTokens })` | `decodePayLink(link, { factory, vaultImplementation, allowedTokens? })` |
| `decodeReceiptLink(link)` or `decodeReceiptLink(link, { allowedTokens })` | `decodeReceiptLink(link, { factory, vaultImplementation, allowedTokens? })` |
| `buildQuoteRequest({ terms, invoiceAddress, refundTo, dry, now, allowedTokens? })` | `buildQuoteRequest({ terms, factory, vaultImplementation, refundTo, dry, now, allowedTokens? })` |
| `validateQuoteResponse(req, res, { terms, invoiceAddress, now, indicativeAmountIn?, allowedTokens? })` | `validateQuoteResponse(req, res, { terms, factory, vaultImplementation, now, indicativeAmountIn?, allowedTokens? })` |
| `type BnbReader = Pick<PublicClient, 'getTransactionReceipt' \| 'getTransaction' \| 'getBlock' \| 'readContract' \| 'getCode'> & ...` | the same plus `'getChainId'` |
| `readSettlementHistory(client, { ..., record: { totalPaid, lastSettledBlock, settlements } })` | `record` may also carry `firstSettledBlock` (optional); pass the whole `SettlementRecord` |
| `Settlement.txHash: Hex` | `Settlement.txHash: Hex \| null` (already so in the type; now null for a hash that is not `0x` + 64 lowercase hex) |
| `chainsafeLightwalletdSource(...)` gave `blockTime: null` always | it asks `GetBlock` and fills `blockTime` (one more request per lookup) |
| `LightwalletdBlock { time }` (`./node`) | `LightwalletdBlock { time, height? }` |

What to change in a caller, and what will behave differently:

- **Links.** Pass the pinned addresses to both decoders. Handle the new codes `NO_PINNED_DEPLOYMENT` and `BAD_ORIGIN`.
  A link whose origin is plain `http` on a host other than `localhost`, `127.0.0.1` or `[::1]` no longer encodes or
  decodes. A reference with a soft hyphen, a no-break space or another character of the reference rule above is now
  refused (`REFERENCE_HIDDEN_CHARACTER`).
- **Quote request.** Drop `invoiceAddress`; pass `factory` and `vaultImplementation`. The recipient in the request is
  derived. `now` in seconds, `NaN` or an invalid `Date` now throw `RouteError`.
- **Quote validation.** Drop `invoiceAddress`; pass `factory` and `vaultImplementation`. For a real quote
  (`dry: false`) `indicativeAmountIn` is now required: keep the `amountInZat` of the dry quote the payer saw and pass
  it, otherwise the quote is refused with `INDICATIVE_MISSING`. New problem codes: `EXPIRED`, `DRY`, `SLIPPAGE`,
  `INDICATIVE_MISSING`. Show a fresh quote on `EXPIRED`, `DEADLINE`, `QUOTE_DEADLINE` and `AMOUNT_IN_TOO_HIGH`.
- **BNB Chain reader.** A viem public client already has `getChainId`. A hand-written reader or a test double must add
  `getChainId: async () => 56`, and its `getTransactionReceipt` must return `transactionHash` equal to the hash asked
  for; otherwise both BNB Chain checks are `unavailable`.
- **Verdicts.** No code was added or removed. These inputs now give another verdict:
  - no Zcash source reports a block time: `NOT_VERIFIABLE` (was a paid verdict);
  - `REFUNDED` record that does not list the receipt's transaction: `NOT_VERIFIABLE` (was `REFUNDED`);
  - a destination entry that is not a transaction hash: `NOT_VERIFIABLE` (the entry was dropped before);
  - the record already covers the amount but its last settle is older than this receipt's last transfer:
    `AWAITING_SETTLEMENT` (was a paid verdict);
  - a reader of another chain: `NOT_VERIFIABLE`.
  `SINGLE_ZCASH_SOURCE` can now be set next to a `NOT_VERIFIABLE` verdict when a second source answered and did not
  confirm. The trust sentence has two new wordings (sources differ; one source does not know the transaction).
- **Zcash sources of your own.** An output address must be null or a valid mainnet t1/t3 address, or the answer is not
  used. A SIMULATED Blockchair answer must list `inputs`; a SIMULATED ChainSafe answer must carry the content type
  `application/grpc-web+proto`.
- **Linkability.** `NO_HISTORY_SEEN` is given less often (see above); a Blockchair answer without `context.code` 200 is
  `COULD_NOT_CHECK`.

### Round 3 (SPEC draft 4, findings R4-F1 to R4-F10 of the third review)
No verdict code, no flag and no function was removed. Every changed type, before and after:

| Before | After |
|---|---|
| `StatusResponse.swapDetails.originChainTxHashes: TxDetails[]` | `originChainTxHashes?: unknown` (exactly as the route sent it) |
| `StatusResponse.swapDetails.destinationChainTxHashes: TxDetails[]` | `destinationChainTxHashes?: unknown` (exactly as the route sent it) |
| `parseStatusResponse` dropped entries without a text hash and turned a missing list into `[]` | it keeps both lists as sent |
| (none) | `readRouteHashes(value: unknown, list: 'origin' \| 'destination'): RouteHashes`, `RouteHashes { hashes: string[]; positions: number[]; problems: string[] }`, `RouteHashListName` |
| `QuoteProblem['code']` | plus `'DRY_DEPOSIT_ADDRESS'`, `'VIRTUAL_CHAIN_RECIPIENT'`, `'VIRTUAL_CHAIN_REFUND_RECIPIENT'`, `'CUSTOM_RECIPIENT_MSG'` |
| `QuoteResponse.quoteRequest` | plus optional `virtualChainRecipient`, `virtualChainRefundRecipient`, `customRecipientMsg` (`unknown`; must be absent or null) |
| `TransferFound { kind, amount, blockNumber, blockTime }` (also the `success` case of `DestinationTx`) | plus `logIndex: number \| null` and `transactionIndex: number \| null` |
| `Settlement { ..., txHash, logIndex }` | plus `transactionIndex: number \| null`; `logIndex` is null unless it is a non-negative whole number |
| `Verdict.reason`: set for `NOT_VERIFIABLE` and `IN_PROGRESS` | also set for `AWAITING_SETTLEMENT` in the same-block cases below; null otherwise |
| (none) | `MAX_ANSWER_AGE_SECONDS` (900), `ZECBLOCK_FRESHNESS_STATUS_RECORDED` (`['unknown']`) |

What the gate page must change:

- **Hash lists of a status record.** Code that does `status.swapDetails.originChainTxHashes.map((h) => h.hash)` (or the
  same on the destination list) no longer compiles, and must not be patched with a cast. Replace it with
  `readRouteHashes(status.swapDetails.originChainTxHashes, 'origin')` and
  `readRouteHashes(status.swapDetails.destinationChainTxHashes, 'destination')`: use `.hashes` only when `.problems` is
  empty; with problems, show that the route record cannot be read in full (the problem texts are safe to show) and
  state nothing from that list. An absent or null list is "not reported yet", not an error. A hash in `.hashes` is the
  text the route sent: check its form before building a link from it. Test doubles and mock records may keep
  `[{ hash }]` lists.
- **Quotes.** Handle the four new problem codes. `DRY_DEPOSIT_ADDRESS` means the route answered a dry request with a
  deposit address: show no address and ask for a fresh quote. Do not send `virtualChainRecipient`,
  `virtualChainRefundRecipient` or `customRecipientMsg` in a request. A mock dry answer must not carry
  `quote.depositAddress`.
- **Receipt page.** `AWAITING_SETTLEMENT` can now carry `verdict.reason` (the settle ran before the transfer inside one
  block, or the order inside the block could not be read): show it when it is not null. `trust.statement` has one more
  form: the two-source sentence may be followed by " Z answered and does not report the transaction as mined." Show the
  sentence as it is; do not match it against a fixed list of texts.
- **BNB Chain reader of your own, test doubles.** `getBlock` must return `number` equal to the block number asked for
  (a viem client does), or `readDestinationTx` throws and `bnb-transfer` is `unavailable`. For a settle in the block of
  the transfer to count, the Transfer logs of the receipt and the `InvoiceSettled` logs must carry `logIndex` (native
  BNB: the receipt and the logs must carry `transactionIndex`), as a real node returns them.
- **Zcash sources, test doubles.** A SIMULATED Blockchair transaction answer must carry `context: { code: 200 }`, or it
  is a source error.

Inputs that now give another result:

- a hash list that is not a list, or an entry that is not an object with a text hash: `NOT_VERIFIABLE` in every route
  state (the entry was dropped before, which could read as `IN_PROGRESS`, `PARTIALLY_PAID` or a paid verdict);
- the last settle in the block of the receipt's last transfer and before it, or with an order that cannot be read:
  `AWAITING_SETTLEMENT` (was a paid verdict);
- a destination block answer that is another block or carries no number: `NOT_VERIFIABLE` (its time was used before);
- an answer to a dry request with a deposit address, or an echo with other routing: refused (validated before);
- a Blockchair transaction answer without `context.code` 200: source error (was read); a coinbase transaction: one
  transparent input (was zero, which read as shielded funding);
- a ZecBlock or Blockchair address answer with a stale mark: `COULD_NOT_CHECK` (could read as "no history seen");
- at the 25-block bound, a block named as first that holds no first settlement: the reason says so (it said that the
  first settlement was read).

## Moving from the first draft of this package
- `verifyReceipt`: `zcashA` / `zcashB` became `zcash: ZcashSource[]`; `verdict.flags` and `settlement` are new; codes
  `IN_PROGRESS` and `PAID_ON_TIME_SHIELDED_ONE_SOURCE` are new.
- `getSettlements` (a log query over a range of blocks) is gone: use `readSettlementRecord` and `readSettlementHistory`.
- `assessRefundAddress` returns `outcome` and `answers` next to `hasHistory`, `txCount`, `source`.
- Native BNB terms and links need `{ allowedTokens: TOKENS_WITH_NATIVE }`.
