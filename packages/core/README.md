# @zecpay/core

Terms, links, invoice addresses, route client, Zcash readers, BNB Chain readers and receipt verification
(docs/SPEC.md, sections 2 to 7). Entry `.` is browser-safe (no Node built-ins, checked by `pnpm check:browser`);
`./node` adds `lightwalletdSource` (gRPC). `./zcash-block` proves from a raw block that a transaction stands in it; it is
browser-safe as well, and a page loads it only when it imports it.

Commands: `pnpm test`, `pnpm typecheck`, `pnpm build`, `pnpm check:browser`.
No answer of the route API is kept in the repository (SPEC section 8). `test/fixtures/route-quote-synthetic.json` and
`test/fixtures/route-status-unfunded-synthetic.json` are SYNTHETIC: the shape of the route's answers, every value made up
(each file says how). One opt-in check compares the set of keys of a live dry answer with the set of keys of the
synthetic quote and stores nothing: `LIVE=1 pnpm exec vitest run test/live.test.ts -t "key set"`.

`LIVE=1 pnpm test` adds read-only network checks (a dry route quote and its key set, `eth_call` and `eth_getBlockReceipts` on the public
BNB Chain RPC, ZecBlock, the ChainSafe proxy, lightwalletd). The Blockchair check also needs `LIVE_BLOCKCHAIR=1`.
After a build, `node scripts/probe-quote-signature.mjs` asks the route for one dry quote and exits with 0 when a pinned key
still signs it.

Factory and vault implementation addresses always come from the caller (the pinned deployment file
`contracts/deployments/56.json`), never from a link. The link decoders and the quote functions require them.
The tests read `predicted.json`, which holds the same addresses.

If your code was written against the previous version, read "Migration from the previous version" at the end first;
its part "Round 3" lists what SPEC draft 4 changed, its part "Round 3b" what SPEC draft 5 changed, and its part "Round 5"
what SPEC draft 8 changed.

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

### The signature of the payer (`proof`)
The rules are in SPEC section 7.1.
- `payerProofMessage(receipt, note, factory)`: the text that the wallet signs with the key of the refund address.
  `proofNoteProblem(note)` says why a note cannot be used (`BAD_TEXT`, `HIDDEN_CHARACTER`, `TOO_LONG`: over 140 bytes), or null.
- `encodeProofLink(origin, receipt, { note, signature }, opts?)` and `decodeProofLink(link, opts)`, which returns
  `{ receipt, proof }` for a signed link and `proof: null` for a plain one. A signature or a note that cannot be used is
  `BAD_PROOF`. `decodeReceiptLink` refuses a signed link.
- `checkPayerProof({ receipt, proof, factory, refundTo })`: `signed`, `other` or `unknown`. Take `refundTo` from the record
  of the route, and only when the `route` check of `verifyReceipt` passed. It never throws. The curve is loaded at the first call.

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
    own deadline has the same form and lies after `now` (`QUOTE_DEADLINE`). A real quote must carry the time at which it
    was made, `timestamp`, in the same form (`TIMESTAMP`); a dry one may go without. The function does not compare that
    time with `now`, and it does not read the clock.
  It does not look at the signature of the route: that takes `checkQuoteSignature`, which is asynchronous.
- `amountInFormatted` is produced here by `formatZatoshi(amountInZat)`. The route's own string must equal it exactly;
  it is never passed on to the wallet.
- `checkQuoteSignature(answer, keys = ROUTE_QUOTE_KEYS)` -> `Promise<QuoteSignature>`: whether the route signed an answer to
  a quote request, or the `quoteResponse` of a status record (Ed25519). `valid`: one of the keys signed it; `invalid`: none
  did; `missing`: there is no signature; `malformed`: it cannot be read as a signed answer; `unsupported`: this platform has
  no Ed25519 (Chrome has it from version 137 on), so nothing is known. It never throws for an answer; an empty list of keys
  or a key that cannot be used throws `RouteError` (`BAD_INPUT`). It finds a change made on the way, above all another
  deposit address. **`valid` does not mean:**
  - that the route is honest: whoever holds the key signs any deposit address;
  - that the fields outside the signature are untouched. Not signed are `depositMode`, `appFees`, `confidentiality`,
    `correlationId`, an optional field that is empty, in a real quote the `deadline` of the request, and in a dry one
    everything about a deposit: a signed dry quote stays `valid` with any deposit address put in;
  - that it answers this request: an older or another signed answer is `valid` too.

  So call it beside `validateQuoteResponse` and `compareRouteRecord`, never in their place, and let only `valid` lead a real
  quote to a wallet. `quoteMessage(answer)` gives the bytes that are signed, or null, for a simulated route with its own key.
- `compareRouteRecord(record, { depositAddress, recipient, amount, refundTo? })` -> `'fits' | 'differs' | 'silent'`: whether a
  status record is about this payment. `recipient` is the invoice address, compared without case; `amount` is the amount of
  the terms; `refundTo` is compared only when it is given. `differs`: one of them is another or is left out, or the quote in
  the record is a dry one. `silent`: the record carries no quote, so nothing in it is known to belong to this payment.
- `parseStatusResponse(json)`: checks that the answer is an object with a known state. A `swapDetails` that is
  present, not null and not an object (a text, a number, a truth value, a list) is a problem of the record: the function
  throws `RouteError` (`BAD_RESPONSE`, "swapDetails of the status record is a number, not an object: ..."), naming the
  kind and never the value. An absent or null `swapDetails` is "nothing reported yet" and becomes `{}`. The two hash
  lists (`swapDetails.originChainTxHashes`, `swapDetails.destinationChainTxHashes`) are handed out exactly as the route
  sent them: nothing is filtered, nothing is defaulted, an absent list stays absent. Their type is `unknown`.
- `readRouteHashes(value, 'origin' | 'destination')` -> `RouteHashes { hashes, positions, problems }`: the one reader of
  such a list. Absent or null means "not reported yet" (no hash, no problem). A value that is not a list is one problem.
  An entry can be read only when it is an object whose `hash`, after trimming, is a text of 64 hexadecimal digits, with
  or without `0x`. Every other entry is one problem. A problem text names the list, the position (counting from 1) and
  the kind of value (`a number`, `null`, `a list`, `an object without a text hash`, `a text of N characters that is not
  a transaction hash`, ...); it never contains the value. `hashes` are the hashes that were read, trimmed, in the
  route's own spelling of case and `0x` (nothing but 64 hexadecimal digits with or without `0x` ever appears there);
  `positions` are their places in the list. Every entry is accounted for: `hashes.length + problems.length` is the
  length of the list. A caller that finds `problems` must not state anything from that list.
- `RouteError`, `QuoteValidationError`, types `BuildQuoteInput`, `QuoteContext`, `QuoteRequest`, `QuoteResponse`,
  `StatusResponse`, `QuoteProblem`, `ValidatedQuote`, `QuoteSignature`, `RouteAttempt`, `RouteState`, `RouteHashes`,
  `RouteHashListName`, `TxDetails`.

### Zcash (`zcash/address`, `zcash/message`, `zcash/tx`, `zcash/sources`)
- `isMainnetTransparentAddress`, `scriptToAddress`, `addressToScript` (t1 and t3). `looksLikeShieldedAddress` (u1 and zs1, by the form only).
- `zcashMessageSigner(message, signature)`: the t1 address whose key signed a message, or null; `zcashMessageHash(message)`.
- `parseTx(rawHex)` -> `ZcashTx { version, versionGroupId, txid, transparentInputs, outputs, coinbaseHeight }`: one whole
  transaction of version 4, 5, 6 or 7. `txid` is recomputed from the bytes: double SHA-256 for version 4, ZIP 244 for 5,
  ZIP 229 for 6, ZIP 248 for 7. Bytes that are cut off or go on behind the end throw `TruncatedTx`; another version, or an
  unknown version group or bundle, throws `UnsupportedTxVersion`. Compact sizes must use the shortest form and an output
  value is at most 21,000,000 ZEC. A coinbase counts as one transparent input. The post-quantum inputs of version 7 count as
  transparent inputs; its post-quantum outputs have no t-address and are not listed. `coinbaseHeight` is the block height in
  a coinbase of version 5 or later, otherwise null. The id commits to every input, output and amount; from version 5 on it
  does not commit to proofs, signatures and input scripts, and from version 6 on not to the anchors either. None of these is
  checked.
- `parseTransparentPrefix(rawHex)`: the header and the transparent bundle only, for versions 4 to 6. It gives no id and says
  nothing about the bytes behind them.
- `ZcashSource { name, operator?, label?, getTx(txid), url?(txid), coveringPaymentTo?(address, amountZat) }`,
  `ZcashTxInfo { txid, version, height, blockTime, transparentInputs, outputs, blockHash?, idCheckedFromBytes? }`.
  - `coveringPaymentTo`: the id of the transaction in a block with which the payments to a transparent address first reached
    `amountZat` in total. Payments that are too small and payments that come later do not change the answer. Null is no
    answer: the total is not reached, or two payments of one block could each be it. It throws when the list of the address
    cannot be read.
  - `blockHash`: the hash of the block, when the source names one (ZecBlock and the ChainSafe proxy do). It is there for the
    block proof below; no verdict rests on it.
  - `idCheckedFromBytes`: true when the source had the bytes and their recomputed id is the one asked for.
- `zecblockSource(fetch?)`: ZecBlock (`api.zecblock.com`). Parses the returned bytes locally, checks the id, the
  network, the main-chain flag, and that the service's own decoding agrees with the bytes: version, number of inputs,
  every output in value, address and script, and `decoded.hex` equal to the bytes. The service names the first payment to
  an address only, so its `coveringPaymentTo` answers only when that one alone reaches the amount.
- `blockchairSource(fetch?)`: Blockchair. It hands over fields, not bytes, so the id is not recomputed. Every field is
  range-checked and the returned hash must be the requested id.
  The answer must list its inputs, as many as `input_count` says; `output_count`, when present, equals the outputs
  listed; an output that names another transaction is refused. Its `coveringPaymentTo` throws when the answer does not list
  every transaction of the address (it lists up to 100). An answer is read only when
  it carries the service's own status code 200 (`context.code`): another code, no code or no `context` object is a source error, also with empty
  data, and never "unknown transaction". A coinbase transaction counts as one transparent input: an answer with
  `is_coinbase: true`, an `input_count` of 0 or 1 and an empty `inputs` list is accepted in both forms (the live
  service sends the count 1 and lists no input). For every other transaction, and for a coinbase answer that lists
  inputs, the count must equal the number of inputs listed. An `is_coinbase` that is neither true, false nor null is
  refused.
- `chainsafeLightwalletdSource(fetch?, baseUrl?)`: lightwalletd through a gRPC-web proxy hosted by ChainSafe:
  `GetTransaction`, then `GetBlock` for the time and the hash of the block at the reported height. When `GetBlock` fails or
  answers for another height, `blockTime` stays null. An answer whose content type does not start with `application/grpc-web`
  is refused. `coveringPaymentTo` reads `GetTaddressTxids` and computes the ids from the bytes, because that list carries
  none; it throws when more than 100 transactions come before the answer. Its operator label is `zec.rocks`, because the
  proxy appears to forward there: it does not count as a second source next to the Node lightwalletd source.
- `browserZcashSources(fetch?)`: `[zecblock, blockchair, chainsafe-lightwalletd]`, the list to hand to `verifyReceipt`
  in a browser. They put a question once more, after a second, when the connection failed or the server answered 500,
  502, 503 or 504 within five seconds; never after 429, 430 or a time limit.
- `payerZcashSources(fetch?)`: the same three services for the page of a payer, which asks whether and when its own
  transaction is seen. They leave out the whole reader, so the page is smaller: from bytes they read versions 4 to 6
  only, and the id is recomputed for version 4 only (`idCheckedFromBytes` says so). **No receipt may rest on them.**
- `txInfoFromRaw({ source, txid, rawHex, height, blockTime })`: builds a `ZcashTxInfo` from bytes. It recomputes the id and
  throws `SourceError` when the bytes are not one whole transaction or have another id.
  `txInfoProblem(info, txid)`: why an answer cannot be used, or null; an output address must be null or a valid mainnet
  t1/t3 address, `blockHash` 64 lowercase hexadecimal digits when present, and a transaction below version 5 cannot be in a
  block at or above height 3,543,405 (NU7). `sameTxFacts(a, b)`: whether two answers report the same height, number of
  transparent inputs and outputs, compared pair by pair.
- `@zecpay/core/node`: `lightwalletdSource({ host?, timeoutMs?, client? })` (Node only, gRPC). The id is recomputed from the
  bytes the server returned. When a block answer names another height than the one asked, `blockTime` stays null.
  It has `coveringPaymentTo` as well.

### Block proof (`@zecpay/core/zcash-block`)
Whether a transaction stands in a block, computed from the raw block. `verifyReceipt` does not use it.
- `proveInBlock(rawBlock, txid, named?, leastWork?)` -> `BlockProof`, from bytes the caller has. It never throws.
- `proveMined({ txid, height, named?, fetch? })` -> `Promise<BlockProof>`: reads the raw block at that height from Blockchair
  (`BLOCKCHAIR_ZCASH_RAW_BLOCK_URL`) and proves the same; a block of another height is `refused`. It never throws.
- `BlockProof.state`: `proven`, with `BlockFacts { hash, height, time, work, txCount, position, tx }`; `refused`: the bytes do
  not show it; `unread`: no block came. The last two carry a `reason`.
- Checked: the ids of all transactions, the merkle root over them (a block that repeats transactions is refused), the hash of
  the header against its target, the least work (`LEAST_BLOCK_WORK`, 2^38 hashes), the Equihash(200,9) solution
  (`equihashHolds(header, solution)`), and the height in the coinbase.
- Not checked: signatures and proofs, whether the difficulty is the right one for that height, and whether the block is in the
  main chain. For the last, pass the hashes that other sources give the block as `named`, a list of
  `NamedBlockHash { source, hash }` (`blockHash` of their answers): `sameHash` and `otherHash` of a proven result name the
  sources that agree and those that do not. What follows from an entry in `otherHash` is for the caller to decide.

### BNB Chain (`bnb`)
All functions take a `BnbReader` (a viem public client, or any object with the same methods). `BnbReader` now includes
`getChainId`.
- `BnbNode { operator, read }`: a node of BNB Chain, by who runs it; `read` is a `BnbReader`. `verifyReceipt` takes a list of
  them. `BNB_NODES` lists public nodes that a browser can ask, as `{ operator, urls }`: `bnbchain.org`, `pocket.network`,
  `publicnode.com`, `blockmachine.io`. `bnbTransport(urls)` is the viem transport for the addresses of one operator: each in
  turn with a limit of 6 seconds, all of them once more after a second, and no long wait for a node that is busy.
- `openBnb(nodes)` -> `BnbFacts { read, finalBlock, operators(), aloneFor(kind), difference() }`, or `{ problem }`: what
  `verifyReceipt` reads through. Every answer of `read` was given by two operators alike at `finalBlock`, or by one alone,
  which `aloneFor` names; it throws when two answers differ.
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
- `readDestinationTx(client, { txHash, token, invoiceAddress, finalBlock? })` -> `not-found`, `not-final`, `reverted` or
  `success` with the amount moved to the invoice address, the block, its time, and where in the block the value arrived:
  `logIndex` (the last Transfer log of the token that moves a value above zero to the invoice address; null when a log
  carries no usable index, and for native BNB) and `transactionIndex` (as the receipt states it, or null). `not-final` is given only with
  `finalBlock`, for a transaction in a block above it, reverted or not; only its `blockNumber` is stated. Throws when the
  receipt returned is not the receipt of the hash asked for, and when the block returned is not the block of the receipt
  (its `number` and its `hash` are compared with those the receipt names).
  `findTransferToInvoice` is the older form of it (null unless value arrived).
- `invoiceFactoryAbi`, `invoiceSettledEvent`, `INVOICE_SETTLED_TOPIC`, `toContractTerms(terms)`, `SETTLEMENT_STATUS`.
  A test compares these fragments with `contracts/abi/InvoiceFactory.json`.
- `isSanctioned(client, address)`, `hasCode(client, address)`.
- Native BNB that reaches the invoice address through a contract call (an internal transfer) is not visible without
  traces; the verifier reports that check as unavailable.

### Receipt verification (`verify`)
`verifyReceipt({ terms, depositAddress, zcashTxid }, { route, zcash, bnb, factory, vaultImplementation, allowedTokens?, routeKeys?, wait? })`
returns `{ checks, verdict, notFinal, trust, settlement }`. All I/O goes through the injected sources and the clock is never
read, so the same answers give the same result. It does not throw: invalid terms fail the check `terms`, and every failure
of a source becomes an `unavailable` check.

```ts
import { BNB_NODES, RouteClient, bnbTransport, browserZcashSources, decodeReceiptLink, verifyReceipt } from '@zecpay/core';
import { createPublicClient } from 'viem';
import { bsc } from 'viem/chains';

// `link` is a receipt link; `factory` and `vaultImplementation` come from contracts/deployments/56.json.
const receipt = decodeReceiptLink(link, { factory, vaultImplementation });
const { verdict, notFinal, trust } = await verifyReceipt(receipt, {
  factory,
  vaultImplementation,
  route: new RouteClient(),
  zcash: browserZcashSources(),
  bnb: BNB_NODES.map(({ operator, urls }) => ({ operator, read: createPublicClient({ chain: bsc, transport: bnbTransport(urls) }) })),
});
```

- `bnb` is a list of `BnbNode`, in the order they are asked. The answers of the first two operators that can be used are
  compared fact by fact.
  - A node is used only when it reports chain id 56 and names its last final block (`getBlock({ blockTag: 'finalized' })`).
    It is asked that once, before anything else is read from it. Without such a node both BNB Chain checks are `unavailable`.
  - Two nodes with the same operator, or the same reader twice, count as one node. Operators are compared after trimming and
    lowercasing.
  - A node that gives no answer is replaced by the next one of the list. When one node alone stands behind the transfer, the
    record, or the order inside a block, the verdict stays and `SINGLE_BNB_NODE` is set. A plain `BnbReader` is accepted as
    `bnb` too: it is one node, so the flag is set.
  - Answers that contradict each other are never used: the check says so with `BNB_NODES_DIFFER`, and a receipt whose route
    record says `SUCCESS` is `NOT_VERIFIABLE`.
  - The finalized height is the lower one of the two last final blocks. The contract record is read at that height, and
    nothing above it counts: a transfer above it is `pending` and the verdict `IN_PROGRESS`; a settle above it gives
    `AWAITING_SETTLEMENT`. The text of the check then holds `NOT_FINAL_YET`. Two nodes whose final blocks are more than 400
    blocks apart are not compared.
- `notFinal` is true when the verdict waits for nothing but a block that is not final yet. That takes about a second: ask
  again after a few.
- `zcash` is a list of sources, asked in order. The same object twice, two sources with the same name, or two sources
  with the same operator count as one source; names and operators are compared after trimming and lowercasing.
- `routeKeys` replaces `ROUTE_QUOTE_KEYS`, for a simulated route. `wait` replaces the pause before a node is asked again for
  a block it does not know yet, for tests.
- `checks`: `terms`, `route`, `zcash-a`, `zcash-b`, `bnb-transfer`, `settlement`, each `pass`, `fail`, `pending` or
  `unavailable` with what was expected, what was seen, and the source.
- `verdict { code, label, reason, flags }`. Codes, first match wins (SPEC section 7):

| Code | When |
|---|---|
| `NOT_VERIFIABLE` | A check failed, or a check that the claim needs could not be made. `reason` says which. |
| `REFUNDED` | The route reports a refund on a record that lists this Zcash transaction among its origin hashes. Without that: `NOT_VERIFIABLE`. |
| `IN_PROGRESS` | The route is still working, or a destination transaction is not known to the nodes yet, not final yet, or not accounted for. |
| `PARTIALLY_PAID` | Less than the amount due reached the invoice address. |
| `AWAITING_SETTLEMENT` | Enough was delivered to the invoice address, and the contract record shows less than the amount due, or its last settle is older than the last transfer of this receipt. Inside one block: the settle does not come after the transfer, or the order could not be read; `reason` then says which. Also while the settle is in a block that is not final yet; `reason` says so. |
| `PAID_LATE` | Settled in full, delivered after the expiry. |
| `PAID_FROM_TRANSPARENT` | Settled in full, on time, funded from a transparent address. |
| `PAID_ON_TIME_SHIELDED_ONE_SOURCE` | Settled in full, on time, shielded funding seen by one Zcash source; the others did not answer. Also when the route lists no Zcash transaction, or several, and one source alone says that this one completed the quoted amount at the deposit address. |
| `PAID_ON_TIME_SHIELDED` | Settled in full, on time, shielded funding seen by two sources that agree. |

- Flags, in this order: `LATE`, `FUNDED_FROM_TRANSPARENT`, `SINGLE_ZCASH_SOURCE`, `SINGLE_BNB_NODE`, `OVERPAID`,
  `HISTORY_INCOMPLETE`.
  `SINGLE_ZCASH_SOURCE` is set exactly when the Zcash facts in use rest on one independent source. It is counted from
  the sources that agree, not read off the status of `zcash-b`. When the route lists no Zcash transaction, or several, it is
  also set when one source alone says that this one completed the quoted amount at the deposit address.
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
  positive quoted amount. A `swapDetails` that is present, not null and not an object makes `route` `unavailable`
  (see `parseStatusResponse`). Both hash lists go through `readRouteHashes`. A problem in the origin list (the list is
  no list, an entry cannot be read, a `hash` text that is not a transaction hash included) makes `route` `unavailable`;
  a problem in the destination list makes `bnb-transfer` `unavailable` and is stated there only. Either way the problem
  is named in the check by list, position and kind, never by the value, and the verdict is `NOT_VERIFIABLE` in EVERY
  route state: never `IN_PROGRESS`, `REFUNDED`, `PARTIALLY_PAID` or a paid verdict. Nothing is read from BNB Chain for
  a record that was only partly read.
  - The signature of the route on the quote in the record is checked with `checkRecordSignature`: as `checkQuoteSignature`, and
    when the record has no `quoteWaitingTimeMs`, with the usual values of that field, which the route signs and leaves out. `invalid` makes `route` fail
    and the verdict `NOT_VERIFIABLE`; so does a new key of the route that this version does not know. Every other result is
    stated in the text of `route` and changes no verdict.
  - While the `route` check passes, its text says nothing about destination entries (`status SUCCESS`). "A destination
    hash exists" passes on a hash that was read; when the list has problems and no entry could be read the check is
    `pending` with `status SUCCESS; no destination transaction hash was read`.
  - `bnb-transfer` names the list problem before any other problem. With a reader of another chain as well, the text
    is two statements, the list first: `the route record lists 1 destination entry that cannot be read as a
    transaction hash (entry 2: a number in the destination hash list); nothing is stated from a record that was only
    partly read. Separately: the BNB Chain reader reports chain id 97, not 56`. The reason of the verdict is
    `the destination hash list of the route record cannot be read in full: ` followed by that text.
  - Destination hashes are trimmed and lowercased, then deduplicated (a hash written without `0x` is the same hash).
    An origin hash counts as the transaction of the receipt when the text the route sent equals the id, in any case
    and with or without `0x`; an id with white space around it can be read, but is not counted.
  Every destination transaction must exist, succeed and pay the invoice address, except one entry that is accounted for
  as the Zcash refund of a surplus (SPEC section 7): BNB Chain does not know it, the rest covers the amount, the record
  names a refunded amount, every Zcash source that answers has it in a block, not below that of the payment, and reports the
  same, and it pays the refund address of the record no more than was deposited and not used (a shielded refund address
  cannot be read, and the text says so). The text of `bnb-transfer` then names it. While an entry is not accounted for, that text gives what came and says what is open.
- A `SUCCESS` record whose origin list has no entry, or names this transaction and others, is tied to the receipt by the
  one-time deposit address: at least one source with `coveringPaymentTo` says that the payments to that address first reached
  the quoted `amountIn` with this transaction, and none names another one. The text of `route` then holds
  `ROUTE_LISTS_NO_ZCASH_TX` or `ROUTE_LISTS_SEVERAL_ZCASH_TX` and says how it was tied. A source that names another
  transaction makes the check `fail`; without a source that names one it is `unavailable`, and the verdict `NOT_VERIFIABLE`.
  When one source alone names it, `zcash-b` is `unavailable` at best, its text holds `FIRST_PAYMENT_BY_ONE_SOURCE` and the
  name, followed by why the others gave no answer, and `trust.statement` holds the same sentence.
  The method is asked in this case only.
- Every value of a remote answer that appears in `checks[].expected`, `checks[].actual`, `verdict.reason` or
  `trust.statement` went through `remoteText` (see "Values of a remote answer in a text").
- `trust { zcashTxMapping, idRecomputedBy, bnbNodes, statement, note }`. `zcashTxMapping` names the sources the Zcash facts
  rest on, `idRecomputedBy` those of them that handed over the bytes from which the id was recomputed, `bnbNodes` the
  operators of the BNB Chain nodes whose answers were used (empty for a plain reader). `note` says what follows from an id
  and what rests on the sources. `statement` is the text for the receipt page. It begins with the Zcash facts in use:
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

  Then come, each only when it holds:
  - "What the transaction pays, and from what, follows from its id, which was recomputed from the bytes that X handed over.
    Its block, its time and the order of payments rest on the services.";
  - "The BNB Chain details come from nodes of X and Y; the page compared their answers.", or "The BNB Chain details come from
    one node only (X).";
  - "That this ZEC paid for this USDT is said by the route alone.", for a mined transaction and a record that says `SUCCESS`.
- Constants: `VERDICT_CODES`, `VERDICT_FLAGS`, `VERDICT_HEADLINES`, and the parts of check texts that an application can look
  for: `NOT_FINAL_YET`, `BNB_NODES_DIFFER`, `ROUTE_LISTS_NO_ZCASH_TX`, `ROUTE_LISTS_SEVERAL_ZCASH_TX`,
  `FIRST_PAYMENT_BY_ONE_SOURCE`.

### Linkability of the refund address (`linkability`)
`assessRefundAddress(address, fetchOrOptions?)` -> `RefundAddressAssessment { outcome, hasHistory, txCount, source,
answers }` with three outcomes: `HAS_HISTORY`, `NO_HISTORY_SEEN`, `COULD_NOT_CHECK` (`hasHistory` true, false, null).
Sources are asked in order (ZecBlock, then Blockchair) and asking stops at the first one that can check; `answers`
lists every service that saw the address, so the page can say which. `zecblockAddressSource`,
`blockchairAddressSource` and the `AddressHistorySource` interface allow another list through `{ sources }`.
`askAddressSources(address, sources)` is the same with the sources given and no others, so a page that brings its own does
not load the readers of the two services.

- One field of the answer that shows use gives `HAS_HISTORY`: a transaction or output count, a listed transaction, a
  received, sent or held amount, a first-seen or last-seen time, a first funding, a pagination total.
- `NO_HISTORY_SEEN` needs a current answer: HTTP 200, the service's own status code 200 (Blockchair), mainnet, a
  transparent address (ZecBlock), an index at or above `ZCASH_INDEX_HEIGHT_FLOOR` (or `minIndexedHeight`), no stale mark;
  and EVERY field about the address zero or empty. A field this library does not know that carries a value, or a known
  field with a value it cannot read (a count of -1), stands in the way.
- Stale marks. Each one gives `COULD_NOT_CHECK` with the reason in `answers[].detail`; none of them hides history.
  - ZecBlock: `meta.stale` present with any value other than the truth value `false` (`true`, `"true"`, `1`, `null`,
    ...); `meta.freshness` or `meta.cache` present and not an object (a text, a number, `null`, a list);
    `meta.freshness` or `meta.cache` marked stale (`status` with "stale", or `stale: true`);
    a `meta.freshness.status` other than the values recorded from the live service
    (`ZECBLOCK_FRESHNESS_STATUS_RECORDED`, today only `"unknown"`); an `ageSeconds` above `MAX_ANSWER_AGE_SECONDS` (900)
    in `meta.freshness` or `meta.cache`; an `ageSeconds` that is neither null nor a non-negative number; a numeric
    `meta.source.indexedHeight` below the floor, or one that is neither null nor a height.
  - Blockchair: `context.cache` present and not an object; `context.cache.live` present with any value other than
    the truth value `true` (`false`, `"false"`, `0`, `null`, ...).
  The answers recorded by spike 05 (`test/fixtures/spike05-cipherscan-address-*.json`) carry none of these marks and
  give the outcomes they gave before. Not a stale mark (open points of SPEC section 10): a `meta.freshness` or
  `meta.cache` part that is absent; fields the recorded answers do not carry (`lagBlocks`, a cache `status`); the age
  of `meta.generatedAt`, of `meta.source.observedAt` or of a Blockchair cache window, which would need the caller's
  clock.
- Anything else is `COULD_NOT_CHECK`, never "no history".

### Values of a remote answer in a text (`errors`)
- `remoteText(value: unknown): string` and `REMOTE_TEXT_MAX` (80): the ONE function for a value that comes from a
  remote answer (the route record, a Zcash source, an address lookup, a BNB Chain node, the text of an error of a
  transport, a node or a wallet) and is placed into a text a person reads (SPEC section 7). It shows at most 80
  characters; a longer value is followed by an ellipsis and its full length (`<first 80 characters>… (1553
  characters)`), and a surrogate pair is never cut in two. It writes out, as `\uXXXX` or above U+FFFF as `\u{XXXXX}`,
  every character that a reference may not hold (see "Terms" above; one rule by Unicode property for both places):
  control and format characters, zero-width and bidirectional ones, separators, spaces other than U+0020, code points
  that render as nothing, private-use code points, U+2800 and a surrogate without its other half. A value that is not
  a text is shown in its usual form (a number, a truth value, `null`, `undefined`), as JSON (an object, a list) or by
  its kind, with the same cut. A short value without such characters comes back unchanged. It never throws. It does not
  escape markup: place the result as text, never as HTML.
- A text shows at most five entries of a list whose length the remote side chooses (destination transactions, entries
  that cannot be read, fields of an address answer), then how many more there are.
- An application uses the same function for every remote value it prints itself: a state name, an asset id or an
  address of a route record, the text of an error of the route, of a node or of a wallet, a field of a quote answer.
  Values the library computed itself, or took from the terms after validating them, need no such call.
- Where the library uses it (the inventory of round 3b):
  - `verifyReceipt`, check `route`: the deposit address, swap type, origin asset, recipient, destination asset, amount
    and quoted `amountIn` of a record that does not match;
  - `verifyReceipt`, every check: the text of an error of the route source, of a Zcash source and of the BNB Chain
    reader (the first line of the text, then `remoteText`). An error this library wrote itself (`RouteError`,
    `SourceError` of its own sources, the BNB Chain read problems) is shown whole: its words are the library's own and
    its remote parts went through `remoteText` where the message was written;
  - `RouteClient`: the message of an HTTP error of the route, the text of a transport error (`NETWORK`), an unknown
    state name;
  - `validateQuoteResponse`: `QuoteProblem.actual` (the value the route sent);
  - the Zcash sources: a transport error, the service's own status code, `output_count`, a gRPC status and content
    type, the text of a gRPC error (`./node`);
  - the linkability check: names and values of the fields of an answer, the service's own status code, an index
    height, a transport error, the error of a source written elsewhere;
  - the BNB Chain reads: a chain id, the status number of `statusOf`, the error texts of the node.
- Left out on purpose: values the library validated before printing them (a route state checked against the known
  states, heights, counts, amounts, hashes of 64 hexadecimal digits, HTTP status numbers); the names, labels and URLs
  of sources (configuration of the caller, not a remote answer); the messages of the byte parser (the library's own
  words and numbers read from bytes); the messages about a link or about terms (`TermsError`: local input, not a
  remote answer). The problems of a hash list never show a value at all.

### Constants (`constants`)
Every constant of the SPEC table, the factory deployment salt included: `FACTORY_DEPLOY_SALT_TEXT`
(`"invoice-factory.v1"`) and `FACTORY_DEPLOY_SALT` (its keccak256; a test compares it with
`contracts/deployments/predicted.json`). `MIN_ROUTE_ZATOSHI` (132000) is the "smallest route amount" of the table; no
rule of this library uses it (see "Known limits"). `QUOTE_SLIPPAGE_BPS` (100) and `MIN_NOW_MS` (10^12) are new, and so
is `MAX_DESTINATION_TRANSACTIONS` (16, the most different destination transactions of one route record that are read).

## What each data source is trusted for
- Route status: which transactions belong to the swap (origin and destination hashes) and the quoted ZEC amount. It is
  checked against the terms, the deposit address and the signature of the route; it is not trusted for settlement. That this
  ZEC paid for this USDT is the word of the route alone.
- Zcash sources: the block of a transaction, its time and the order of payments. What a transaction pays, and that it has no
  transparent input, follows from its id where a source hands over the bytes (versions 4 to 7: ZecBlock and lightwalletd).
  Where a source hands over fields only (Blockchair), this rests on that source. Two sources run by different operators must
  agree for the two-source verdict.
- BNB Chain nodes: that they are nodes of chain 56 (their own answer), the token transfer and its block time (lateness
  against `expiry`), and the contract record of the pinned factory read with `eth_call`. Two operators must give the same
  facts, from final blocks; with one left the result carries `SINGLE_BNB_NODE`. Event logs are detail, except for the order
  inside one block, and are re-checked before they are shown.

## Known limits
- **Known false negative.** A payer who sends less than the quoted `amountIn` but at least the route's `minAmountIn` is
  not verified: the route may complete such a swap, and `verifyReceipt` still answers `NOT_VERIFIABLE`, because the
  `zcash-a` check asks for an output that pays the deposit address at least the quoted amount. The payment itself is
  not affected; only the receipt page cannot confirm it.
- Proofs, signatures and input scripts of a Zcash transaction are not checked, and from version 5 on its id does not commit to
  them.
- The order inside one block is read from log indexes for token transfers. For native BNB a plain transfer has no log,
  so the transaction indexes are compared; a transfer and a settle inside one transaction then count as "not after".
- `remoteText` does not escape markup, and it does not mark letters of other scripts that look like Latin ones.
- A route record that lists more than 16 different destination transactions is not read (`NOT_VERIFIABLE`).
- The stale marks of the linkability check are a list. An answer that says "not current" in another way (a freshness
  part that is absent, `lagBlocks`, an old `generatedAt`) still reads as current; see "Linkability" above.
- The freshness status values of ZecBlock other than `"unknown"` are not documented by the service; the library treats
  every other value as a stale mark until one is recorded from a live answer and added to
  `ZECBLOCK_FRESHNESS_STATUS_RECORDED`.
- Which transaction completed the amount at a deposit address is asked only for a finished record that lists no Zcash
  transaction, or several. ZecBlock can say it only when the first payment alone reaches the amount, and two payments in one
  block can leave it open; without an answer of any source the verdict is `NOT_VERIFIABLE`.
- `MIN_ROUTE_ZATOSHI` is carried as a constant of the SPEC table only. A quote below it is not refused here: the SPEC
  states no such rule and the route enforces its own minimum.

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

### Round 3b (SPEC draft 5, findings R5-F1 and R5-F2, points A1 to A5)
No verdict code, no flag, no function and no type was removed or renamed. No signature changed.

| Before | After |
|---|---|
| (none) | `remoteText(value: unknown): string`, `REMOTE_TEXT_MAX` (80), exported from the package entry |
| `readRouteHashes`: `hashes` held every text `hash` as sent (`"pending"`, `""`, a link) | `hashes` holds only texts of 64 hexadecimal digits with or without `0x`, trimmed; every other text is a problem (`entry N: a text of M characters that is not a transaction hash in the origin hash list`) |
| `parseStatusResponse`: a `swapDetails` that was a text, a number, a truth value or a list became `{}` | it throws `RouteError` (`BAD_RESPONSE`); absent or null still becomes `{}` |
| `QuoteProblem.actual`: the whole value the route sent | the value through `remoteText` (at most 80 characters, special characters written out) |
| `RouteError` of an HTTP error: the route's message whole (or 200 characters of the body) | the message through `remoteText` |

What the gate page must change:

- **Hash lists.** `readRouteHashes(...).hashes` no longer needs a form check before a link is built from an entry: each
  one is 64 hexadecimal digits, with or without `0x`, trimmed. A check of your own that names an entry "a text of N
  characters that is not a transaction hash" is no longer needed: the library reports that entry in `.problems` now, with the same
  words (`entry N: a text of M characters that is not a transaction hash in the destination hash list`), and it is no
  longer in `.hashes`. The rule of round 3 stays: with problems, state nothing from that list. A page that compares an
  origin hash with the Zcash id of the receipt should compare the text as sent (`.hashes` are trimmed; the library
  counts an id only when the route sent it without white space).
- **A status record whose `swapDetails` is no object.** `RouteClient.status()` and `parseStatusResponse` now throw
  `RouteError` with code `BAD_RESPONSE` for it. Treat it like any other unreadable record ("the route record cannot be
  read"); do not read it as "no transaction reported yet". Absent or null `swapDetails` is still "nothing reported
  yet".
- **Remote values the page prints itself.** Pass each one through `remoteText` from `@zecpay/core` and place the
  result as text: a state name or an address of a route record, a field of a quote answer, the text of an error of
  the route, of a node or of a wallet. Do not write a second function for it. The texts of `VerifyResult`
  (`checks[].expected`, `checks[].actual`, `verdict.reason`, `trust.statement`), `QuoteProblem.actual`,
  `RouteError.message`, `SourceError.message` and `RefundAddressAssessment.answers[].detail` already went through it:
  show them as they are, and do not pass them through `remoteText` a second time (a long own sentence of the library
  would be cut).
- **Texts.** Do not match the texts of a check against fixed strings. These changed:
  - `route`, `actual`: while the check passes it is `status SUCCESS` with nothing about destination entries (was
    `status SUCCESS; N of M destination entries cannot be read ...`); with problems and no entry read it is `pending`
    with `status SUCCESS; no destination transaction hash was read`;
  - `bnb-transfer`, `actual`: an entry that is a text but no transaction hash is named by position and length (was shown
    cut to 90 characters); with a reader of another chain as well, the list problem comes first and the chain problem
    follows after `. Separately: ` (was the chain problem alone);
  - a value of a record that does not match the terms (deposit address, recipient, asset, amount, swap type) is cut to
    80 characters with its full length behind it (was shown whole);
  - an error text of a transport, a node or a source written elsewhere is cut the same way (was shown whole).
- **Test doubles and mock records.** A mock route record must list hashes of 64 hexadecimal digits (`[{ hash }]`); a
  mock hash such as `"0xabc"` or `"dest-1"` is now a problem of the list and gives `NOT_VERIFIABLE`. A mock
  `swapDetails` must be an object, null or absent.

Inputs that now give another result:

- a destination entry whose `hash` is a text but not a transaction hash: `NOT_VERIFIABLE` in every route state (was
  `IN_PROGRESS` in the pending states and `REFUNDED` under `REFUNDED`; `NOT_VERIFIABLE` only under `SUCCESS`);
- an origin entry whose `hash` is a text but not a transaction hash: `route` `unavailable` and `NOT_VERIFIABLE` in every
  route state (the entry was read as "another hash", so the verdict followed the rest of the record);
- a `swapDetails` that is a text, a number, a truth value or a list: `route` `unavailable` and `NOT_VERIFIABLE` (was read
  as "nothing reported yet": `IN_PROGRESS` in a pending state);
- a Blockchair coinbase answer with `input_count: 1` and no input listed (the form of the live service): read, one
  transparent input (was a source error, so the source "could not answer");
- a ZecBlock address answer with `meta.stale` other than `false`, or a `meta.freshness` / `meta.cache` that is no
  object; a Blockchair address answer with a `context.cache` that is no object or a `context.cache.live` other than
  `true`: `COULD_NOT_CHECK` (could read as "no history seen").

### Round 3c (SPEC draft 6, the open points of the fifth review)
No verdict code, no flag, no function and no type was removed or renamed. No signature changed. New constant:
`MAX_DESTINATION_TRANSACTIONS` (16).

| Before | After |
|---|---|
| `remoteText` wrote out a list of ranges (controls, zero-width and bidirectional characters, U+2028, U+2029) | every character a reference may not hold, by Unicode property; above U+FFFF as `\u{XXXXX}` |
| a record with any number of destination transactions was read, and a check named every one | more than 16 different ones: nothing is read, `bnb-transfer` is `unavailable`, `NOT_VERIFIABLE` |
| check texts and address details joined every entry of a list | at most five entries, then `and N more` |
| `bnb-transfer` carried a link when one entry of the list could be read | a link only when the list was read in full |

### Round 4 (SPEC draft 7, two forms of a finished route record)
No verdict code, no flag, no function and no type was removed or renamed. New: `ROUTE_LISTS_NO_ZCASH_TX`,
`FIRST_PAYMENT_BY_ONE_SOURCE`, and an optional method of `ZcashSource` that named the first payment to an address. Round 5
replaced that method and the rule of the exact amount.

| Before | After |
|---|---|
| `SUCCESS` with an empty origin list: `route` fails, `NOT_VERIFIABLE` | tied by the deposit address and the exact amount, or `NOT_VERIFIABLE` with the reason |
| the Zcash id of a refund among the destination hashes: `bnb-transfer` stays `pending`, `IN_PROGRESS` | accounted for, when the evidence is there |

### Round 5 (SPEC draft 8, after the audit)
No verdict code was added, removed or renamed. New flag: `SINGLE_BNB_NODE`. New entry: `@zecpay/core/zcash-block`.

| Before | After |
|---|---|
| `computeV4Txid(rawHex)`, `shieldedTailProblem(rawHex)` | `parseTx(rawHex)`: the whole transaction with its id, or an error |
| `ZcashSource.firstPaymentTo(address)`, `ZcashSource.isFirstPaymentTo(address, txid)` | `ZcashSource.coveringPaymentTo(address, amountZat)`; code that wraps a source must hand it on |
| `bnb: BnbReader` | `bnb: BnbReader \| readonly BnbNode[]`; a plain reader sets `SINGLE_BNB_NODE` |
| `VerifyResult { checks, verdict, trust, settlement }` | plus `notFinal`, and `trust.bnbNodes` |
| `DestinationTx`: `not-found`, `reverted`, `success` | plus `not-final`, only when `finalBlock` is given |
| `QuoteProblem['code']` | plus `'TIMESTAMP'` |
| `ZcashTxInfo` | plus optional `blockHash` |
| (none) | `checkQuoteSignature`, `checkRecordSignature`, `quoteMessage`, `ROUTE_QUOTE_KEYS`, `compareRouteRecord`, `BNB_NODES`, `bnbTransport`, `payerZcashSources`, `askAddressSources` |

What to change in a caller:

- **BNB Chain reader of your own, test doubles.** `getBlock({ blockTag: 'finalized' })` must answer with a `number`, or both
  BNB Chain checks are `unavailable`. The `hash` of a block must be the `blockHash` of the receipt.
- **Quotes.** A mock real quote must carry a `timestamp`. Call `checkQuoteSignature` before a wallet is asked.
- **Receipt page.** Ask again after a few seconds when `notFinal` is true. The text of `FIRST_PAYMENT_BY_ONE_SOURCE` is new.

## Moving from the first draft of this package
- `verifyReceipt`: `zcashA` / `zcashB` became `zcash: ZcashSource[]`; `verdict.flags` and `settlement` are new; codes
  `IN_PROGRESS` and `PAID_ON_TIME_SHIELDED_ONE_SOURCE` are new.
- `getSettlements` (a log query over a range of blocks) is gone: use `readSettlementRecord` and `readSettlementHistory`.
- `assessRefundAddress` returns `outcome` and `answers` next to `hasHistory`, `txCount`, `source`.
- Native BNB terms and links need `{ allowedTokens: TOKENS_WITH_NATIVE }`.
