# @zecpay/core

Terms, links, invoice addresses, route client, Zcash readers, BNB Chain readers and receipt verification
(docs/SPEC.md draft 3, sections 2 to 7). Entry `.` is browser-safe (no Node built-ins, checked by `pnpm check:browser`);
`./node` adds `lightwalletdSource` (gRPC).

Commands: `pnpm test`, `pnpm typecheck`, `pnpm build`, `pnpm check:browser`.
`LIVE=1 pnpm test` adds read-only network checks (a dry route quote, `eth_call` and `eth_getBlockReceipts` on the public
BNB Chain RPC, ZecBlock, the ChainSafe proxy, lightwalletd). The Blockchair check also needs `LIVE_BLOCKCHAIR=1`.

Factory and vault implementation addresses always come from the caller (the pinned deployment file
`contracts/deployments/predicted.json`), never from a link. The link decoders and the quote functions require them.
The tests read that file too.

If your code was written against the previous version, read "Migration from the previous version" at the end first.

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
  - no memo, no app fees, a public swap; a real quote carries a mainnet t1/t3 deposit address;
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
- `parseStatusResponse(json)`, `RouteError`, `QuoteValidationError`, types `BuildQuoteInput`, `QuoteContext`,
  `QuoteRequest`, `QuoteResponse`, `StatusResponse`, `QuoteProblem`, `ValidatedQuote`, `RouteState`.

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
  listed; an output that names another transaction is refused; the service's own status code other than 200 is a source
  error, also with empty data.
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
  that bound and `record.firstSettledBlock` is given, it reads that one block as well, so the first settlement is shown
  (the status stays `partial`). Every log is checked again: emitted by the pinned factory, topic `InvoiceSettled`, this
  invoice id, fields equal to the terms, a status that fits the log's own total. `status` is `complete` only when there
  are as many events as `settlements`, the swept amounts sum to `totalPaid`, the running totals add up, the last total
  is the record's, and exactly one event is a first settle (`previousSettledBlock == 0`); otherwise `partial` or
  `unavailable`. `Settlement.txHash` is null when the log's transaction hash is not `0x` + 64 lowercase hex. It never
  throws.
- `readDestinationTx(client, { txHash, token, invoiceAddress })` -> `not-found`, `reverted` or `success` with the amount
  moved to the invoice address. Throws when the receipt returned is not the receipt of the hash asked for.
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
| `AWAITING_SETTLEMENT` | Enough was delivered to the invoice address, and the contract record shows less than the amount due, or its last settle is older than the last transfer of this receipt. |
| `PAID_LATE` | Settled in full, delivered after the expiry. |
| `PAID_FROM_TRANSPARENT` | Settled in full, on time, funded from a transparent address. |
| `PAID_ON_TIME_SHIELDED_ONE_SOURCE` | Settled in full, on time, shielded funding seen by one Zcash source; the others did not answer. |
| `PAID_ON_TIME_SHIELDED` | Settled in full, on time, shielded funding seen by two sources that agree. |

- Flags, in this order: `LATE`, `FUNDED_FROM_TRANSPARENT`, `SINGLE_ZCASH_SOURCE`, `OVERPAID`, `HISTORY_INCOMPLETE`.
  `SINGLE_ZCASH_SOURCE` is set exactly when the Zcash facts in use rest on one independent source. It is counted from
  the sources that agree, not read off the status of `zcash-b`.
- "Settled" for a receipt means: `totalPaid` of the contract record covers the amount AND `lastSettledBlock` is not
  lower than the block of the last destination transfer of this receipt. An invoice that an earlier payer already
  settled does not make a later payment read as settled before its own funds were moved. The event history is detail
  (`settlement.history`); when it cannot be read in full the verdict stays and `HISTORY_INCOMPLETE` is set.
- Order rule: the Zcash block may be at most two hours later than the BNB Chain transfer. The rule uses the LATEST
  block time reported by the sources in use. When none of them reports a block time, `bnb-transfer` is `unavailable`
  ("no Zcash source gave a block time") and the verdict is `NOT_VERIFIABLE`; the rule is never skipped.
- Zcash answers are compared structurally: height, number of transparent inputs, and the sorted list of address and
  value pairs. A second source that answers but does not know the transaction, or disagrees, gives `NOT_VERIFIABLE`. A
  second source that does not answer gives the `..._ONE_SOURCE` code.
- The route record must be the record of this deposit address, a ZEC to BNB Chain swap for the amount due with a
  positive quoted amount. Destination hashes are trimmed and lowercased, then deduplicated (a hash written without `0x`
  is the same hash). An entry that is still not a transaction hash makes `bnb-transfer` `unavailable`, is named in the
  check, and gives `NOT_VERIFIABLE`: nothing is stated from a record that was only partly read. Every destination
  transaction must exist, succeed and pay the invoice address.
- `trust { zcashTxMapping, idRecomputedBy, statement, note }` names the sources the Zcash facts rest on; `statement` is
  the sentence for the receipt page. It tells three cases apart: one source answered; two (or more) agree; sources
  answered and differ (or one answered and does not know the transaction).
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
- Blockchair transaction answers: the service's own status code is checked when the answer carries one. An answer
  without a `context` object is still read (the linkability lookup, in contrast, requires status code 200).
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

## Moving from the first draft of this package
- `verifyReceipt`: `zcashA` / `zcashB` became `zcash: ZcashSource[]`; `verdict.flags` and `settlement` are new; codes
  `IN_PROGRESS` and `PAID_ON_TIME_SHIELDED_ONE_SOURCE` are new.
- `getSettlements` (a log query over a range of blocks) is gone: use `readSettlementRecord` and `readSettlementHistory`.
- `assessRefundAddress` returns `outcome` and `answers` next to `hasHistory`, `txCount`, `source`.
- Native BNB terms and links need `{ allowedTokens: TOKENS_WITH_NATIVE }`.
