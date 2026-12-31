# Invoice contracts

Two contracts. No owner, no upgrade path, no fee, no pause, no batch function. Solidity 0.8.27, EVM cancun, optimizer with 10000 runs, OpenZeppelin Contracts 5.6.1.

- `src/InvoiceFactory.sol` derives an invoice address from committed terms and moves what arrives there to the committed payee.
- `src/InvoiceVault.sol` is the implementation behind the EIP-1167 clones that serve as invoice addresses.
- `src/Terms.sol` holds the `Terms` struct.

The interface is the code block in `docs/SPEC.md` section 5. This file explains it in plain words.

## What the contracts do

- **Invoice address.** `Terms` are `(token, payee, amount, expiry, refHash)`. `invoiceId` hashes them together with the chain id and the factory address. The invoice address is the CREATE2 address of a clone with `salt = invoiceId`. It exists as an address before any contract is there, so a payer or a bridge can send funds to it first.
- **`settle(terms)`.** Anyone can call it. It moves the whole balance of `terms.token` at the invoice address to `terms.payee`, adds the amount to the record of the invoice and emits `InvoiceSettled`. It can be called again when more funds arrive.
- **`recover(terms, asset)`.** Anyone can call it. It moves the whole balance of another ERC-20 token, or of stray native BNB, at the invoice address to `terms.payee` and emits `AssetRecovered`. The record does not change.
- **Views.** `invoices(id)` returns the record from storage: `totalPaid`, `firstSettledBlock`, `lastSettledBlock`, `settlements`. `statusOf(terms)` returns the status (None, Partial, Paid, Overpaid), `totalPaid` and the balance still waiting at the invoice address.

The reference text and its salt never go on chain. Only `refHash = keccak256(salt ++ reference)` does.

## What the contracts do not do

- They do not judge lateness. `expiry` is committed and emitted, and nothing on chain compares it with anything. A block in the record is the block of a *settle*, never the time the funds arrived. A verifier compares `expiry` with the timestamp of the transfer into the invoice address.
- They do not check who pays, and they do not know the payer. The record says that the amount reached the payee, not that somebody else paid it.
- They do not protect a payer who sends to a wrong address. They only make sure that whatever reaches an invoice address can leave it in one direction: to the payee in the terms.
- They do not hide anything. Every transfer, the payee, the amount and `refHash` are public on BNB Chain.
- They have not been audited. The tests and the review findings in this folder are not a security audit.

## The rules (SPEC section 5) in plain words

1. **Order inside `settle`.** Check the terms, read the balance at the invoice address, stop with `NothingToSettle` when it is zero, write the record and emit the event, deploy the clone if the address has no code yet, then tell the clone to send exactly the amount that was read. Because the record is written first, a token or a payee contract that looks at `statusOf` or `invoices` from inside its callback already sees the new record.
2. **Payee binding.** Only the factory can make a vault send, and it always names the payee from the terms that produce that vault's address. Changing any field of the terms gives a different address, with different (usually no) funds.
3. **Status.** After a settle: less than the amount is Partial, exactly the amount is Paid, more is Overpaid. `totalPaid` stops at the maximum value instead of reverting, so an overflow can never keep funds at an invoice address.
4. **No lateness on chain.** See above.
5. **Transfers and re-entrancy.** ERC-20 transfers go through OpenZeppelin `SafeERC20`. `settle` and `recover` share one re-entrancy guard (OpenZeppelin `ReentrancyGuardTransient`, transient storage): while one of them runs, a token or payee callback cannot start another, for any invoice.
6. **`recover`.** Moves an ERC-20 token or native BNB. An ERC-721 or ERC-1155 item cannot be moved. Reverts with `NotRecoverable` when the asset is the invoice's own token (use `settle`), and with `NothingToSettle` when there is nothing. Exception: native BNB cannot be recovered to a payee contract that refuses BNB; it stays at the invoice address.
7. **Native BNB and code at the invoice address.** There are two ways an invoice address gets code: a `settle` after funds arrived (1 base unit of the token, or 1 wei on a native invoice, is enough), or a `recover` with any contract that reports a balance for the address (no funds needed). See "Known limits".
8. **Batches.** There is no batch function. A batch is one Multicall3 `aggregate3` call with `allowFailure` set. See "Batch with Multicall3".
9. **History without log queries.** The chain of settlement blocks has no upper length; a reader walks at most 25 blocks and then reports the history as partial. See "Reading the history".
10. **`statusOf` calls the token.** It asks `terms.token` for the balance, with no gas cap, so its cost is in the hands of the token. A contract that only needs the settled amount uses `invoices(id)`, which reads storage only. Inside a token callback of a running settle, `totalPaid` already counts the amount in flight while `pending` is whatever the token answers at that moment.
11. **Deployment.** See "Reproduce the prediction" and "Deployment".
12. **`AssetRecovered` is not evidence on its own.** Anyone can emit it for any contract address and any amount that contract reports. Read it only for assets you already know. The record and `InvoiceSettled` cannot be touched this way.

`InvalidTerms` is raised by `settle` and `recover` when the amount is zero, or when the payee is the zero address, the factory, the vault implementation or the token itself. The views (`invoiceId`, `vaultOf`, `statusOf`) accept any terms.

A balance is read in a tolerant way everywhere (`settle`, `recover`, `statusOf`): a token address without code, a token whose `balanceOf` fails, and an answer shorter than 32 bytes all count as zero.

## Known limits

- **An invoice address is valid on BNB Chain only.** Funds sent to it on another network cannot be recovered, because no terms on that network produce the same address. The reason (SPEC section 4): the chain id is part of the invoice id on purpose. The factory has the same address on every chain that has the deterministic deployer, test networks included; because the id commits the chain, a settlement record or an `InvoiceSettled` event for an invoice id can exist only on the chain the terms name, so a payment made with test-network coins or on another chain can never be presented as payment of this invoice (`testKnownLimit_TheSameAddressOnAnotherChainIsOutOfReach`).
- **Rule 7: a native BNB invoice address becomes a contract.** Before the first `settle` or `recover` the address has no code and any transfer reaches it. Afterwards it is a clone, and receiving BNB runs code: 2,740 gas of execution (measured). A plain transfer with a gas limit of exactly 21,000 reverts, and so does a transfer from a contract that forwards only the 2,300 gas stipend. Nothing is lost: the transfer bounces and the sender keeps the BNB. Measured on a local fork of BNB Chain: gas limit 21,000 fails, 23,700 fails, 24,000 succeeds with 23,740 gas used.
  Anyone who holds the pay link can put the address in that state before the real payment, in either of two ways: with one base unit of the token (1 wei on a native invoice) and a `settle`, or with no funds at all by calling `recover` with any contract that reports a balance for the invoice address. This is why native BNB stays off the app's allow list until the route has been tested against an invoice address that already has code. ERC-20 invoices are not affected: a token transfer never runs code at the recipient.
- **Rule 9: a stranger sets the length of the history chain.** Every settle adds a link, and anyone can add one with one base unit of the token and a `settle` (`testKnownLimit_AStrangerSetsTheLengthOfTheHistoryChain`). The chain has no upper length, so a reader walks at most 25 blocks and then reports the history as partial. The verdict does not depend on the chain: it rests on `totalPaid` in storage.
- **Tokens that must not be allow-listed.** The record is what *left the invoice address*. With a token that takes a fee on transfer, the record says Paid while the payee received less (`testFeeOnTransferTokenRecordIsWhatLeftTheInvoiceAddress`). The same drift happens with rebasing tokens and with tokens that have more than one contract address for the same balances. A token that lies about balances can write any record for its own invoices. The app's allow list is USDT only.
- **A payee contract that refuses BNB.** `settle` of a native BNB invoice, and `recover` of stray BNB, revert with `NativeTransferFailed` for such a payee, and the BNB stays at the invoice address. A payee contract also decides how much gas its own settles cost.
- **A token that blocks the transfer** (a blacklist, a pause) makes `settle` revert; the funds stay at the invoice address until the token lets them move.
- **Funds sent to the implementation address.** The implementation (`vaultImplementation`) is not an invoice address. It refuses plain BNB transfers (`NotAnInvoiceAddress`), so a mistaken BNB transfer bounces. ERC-20 tokens sent to it cannot be refused by the contract and cannot be moved: never send anything to the implementation address or to the factory address.
- **NFTs cannot be moved.** `recover` reads `balanceOf(address)` and calls `transfer(address,uint256)`. A standard ERC-721 token has no such `transfer`, and an ERC-1155 token no such `balanceOf`. An item of either kind that reaches an invoice address stays there. Before the first `settle` or `recover` the address has no code, so even `safeTransferFrom` is accepted; afterwards it bounces (`testKnownLimit_NftAtAnInvoiceAddressIsStuck`).
- **The payee can pay itself.** `totalPaid` counts what passed through the invoice address, not distinct money: a payee can send the same coin again and again and settle each time (`testKnownLimit_PayeeCanPayItself`). When others can take money out of a payee contract, somebody can pay, settle and take the money back (`testKnownLimit_AnOpenPayeeContractGivesTheMoneyBack`). So never reward the payee for a record, and do not name a payee contract that others can empty.
- **An invoice address is 160 bits long, like every address.** To find terms that produce the address of terms which already exist takes about 2^160 attempts. Whoever chooses both sides needs about 2^80: two sets of terms with one address, or terms whose address belongs to a key they hold. The contracts do not check for either. An integrator should not let the paying side choose `refHash`.
- **`AssetRecovered` can name any contract.** Anyone can call `recover` with a token contract of their own, which emits an event naming that contract and an amount of its choosing. Read `AssetRecovered` only for assets you already know. `InvoiceSettled` and the record cannot be touched this way.
- **A stranger can settle early.** A dust `settle` by a stranger sets `firstSettledBlock` and can move a Paid invoice to Overpaid. That is why these blocks are never used to judge lateness.
- **Native inflows leave no log.** A BNB transfer into an invoice address emits nothing; only the outflow emits `InvoiceSettled`.

## Batch with Multicall3

`settle` does not depend on the caller, so a batch is one call to Multicall3 at `0xcA11bde05977b3631167028862bE2a173976CA11` with `allowFailure = true` for every item. An invoice that cannot be settled reports `success = false` and the others still settle.

```
FACTORY=<factory address from deployments/56.json>
MC=0xcA11bde05977b3631167028862bE2a173976CA11
TT="(address,address,uint256,uint64,bytes32)"          # token, payee, amount, expiry, refHash
C0=$(cast calldata "settle($TT)" "(<token>,<payee>,<amount>,<expiry>,<refHash>)")
C1=$(cast calldata "settle($TT)" "(<token>,<payee>,<amount>,<expiry>,<refHash>)")

# dry run: one (success, returnData) pair per invoice
cast call $MC "aggregate3((address,bool,bytes)[])((bool,bytes)[])" "[($FACTORY,true,$C0),($FACTORY,true,$C1)]" --rpc-url <rpc>

# send it
cast send $MC "aggregate3((address,bool,bytes)[])" "[($FACTORY,true,$C0),($FACTORY,true,$C1)]" --rpc-url <rpc> --account <name>
```

Run on the local fork with one funded and one unfunded invoice, the dry run printed `[(true, 0x…0de0b6b3a7640000), (false, 0x618104e8)]`: the first settled 1 USDT, the second failed with `NothingToSettle()` (selector `0x618104e8`).

Three things to know about batches (tested in `test/ForkBnb.t.sol` with the real Multicall3):

- **Read the result flags.** Multicall3 gives each call 63/64 of the gas that is left. With too little gas a batch can succeed while one invoice is not settled. It is never silent: that item has `success = false` and its funds are still at the invoice address (`testMulticall3ResultFlagsAreTruthfulAtAnyGasBudget`).
- **Only batch invoices of tokens you know.** Multicall3 does not cap gas per call. An invoice whose token (or native payee contract) burns all the gas it is given leaves 1/64 of the budget for the invoices after it. BNB Chain accepts at most 16,777,216 gas (2^24) for one transaction since 2026-04-28 ([BEP-652](https://docs.bnbchain.org/announce/mendel-bsc/)), so a larger budget is no way out: with all of it two honest invoices behind one such invoice were settled, behind two of them an honest one was not, and with 2,000,000 gas none was (`testMulticall3GasBurningInvoiceNeedsALargeBudget`). Settle a suspicious invoice on its own.
- **Keep a batch small.** 50 first settles of real USDT need 6,745,213 gas and fit well below that cap (`testMulticall3BatchOf50FirstSettlesFitsInOneTransaction`); the app never sends more than 50. Each further first settle needs about 134,000. In a trial on the fork, 120 still fitted, with 16,148,476 gas; 130 did not, and then none of them was settled.

## Reading the history

The public RPC endpoints of BNB Chain refuse `eth_getLogs`, so the record carries what a reader needs to find every settle without it:

1. `invoices(id)` gives `lastSettledBlock`, `firstSettledBlock`, `settlements` and `totalPaid`.
2. `eth_getBlockReceipts(lastSettledBlock)`: take every `InvoiceSettled` log emitted by the factory with this `invoiceId` (topic 1) in that block. There can be more than one.
3. Continue at the **smallest** `previousSettledBlock` among them. A second settle of the same invoice inside one block points at its own block; the smallest value is always a lower block, or 0 at the start (`testKnownLimit_SecondSettleInABlockPointsAtItsOwnBlock`).
4. The history is complete when you hold `settlements` events whose `amountSwept` sum to `totalPaid`, whose running totals add up, and of which exactly one has `previousSettledBlock == 0`.
5. The chain has no upper length. Walk at most 25 blocks, then report the history as partial; when you stop at that bound, also read the block of `firstSettledBlock`, so the first settlement is always shown.

`testRule9HistoryChainIsCompleteWithoutLogQueries` walks the chain over five settles, two of them in one block. The fork rehearsal below did the same with `cast rpc eth_getBlockReceipts`. The 25 block bound is a rule for readers; nothing in these contracts enforces it.

## Run the tests

```
cd contracts
npm ci                    # OpenZeppelin 5.6.1 from the lockfile
forge build
forge test                # includes the fork tests (needs network access to a BNB Chain public RPC)
SKIP_FORK=1 forge test    # skips the fork tests
```

`foundry.toml` sets `isolate = true`: every top-level call of a test runs as its own transaction, with cold accounts and real transaction boundaries. The rule 7 tests need that, and a plain `forge test` is enough to get it.

| Area | File |
|---|---|
| Identifiers, address prediction, exact / under / over payment, cumulative settles, event contents, the block chain of rule 9, zero balance, any caller, altered terms, direct `sweep`, every `InvalidTerms` case (also on an unfunded address), dirty calldata words, all-or-nothing at any gas budget, settles long after the expiry, no function accepts BNB, blocks above 32 bits, more than 256 settles, the known limits (`testKnownLimit_*`), fuzzing | `test/InvoiceFactory.t.sol` |
| `recover`: another token and native BNB on a token invoice, before and after the clone exists; own token; zero balance; altered terms; a refusing payee; the order of the logs; NFTs, which cannot be moved | `test/Recover.t.sol` |
| Native BNB invoices, rule 7, the implementation refuses BNB and a clone accepts it | `test/Native.t.sol` |
| A re-entering token and a re-entering native payee during `settle` and during `recover`; views inside a callback | `test/Reentrancy.t.sol` |
| A token that returns no data or answers false (SafeERC20), a 64 byte `balanceOf` answer, a token without code, a short answer, a failing `balanceOf`, a token that reports more than it can transfer, an expensive `balanceOf`, fee on transfer, saturation, precompiles | `test/Tokens.t.sol` |
| Invariants: payee binding and accounting, including "recover never changes a record" | `test/Invariant.t.sol` |
| Invariants in a hostile world, see below | `test/HostileInvariant.t.sol` |
| The prediction, the test vectors, `Deploy.s.sol`, the code checks of `Pin.s.sol`, no metadata hash in the build | `test/Deployment.t.sol` |
| The receipt and development node checks of `Pin.s.sol`, with SIMULATED node answers and two captured ones; nothing is written to disk | `test/Pin.t.sol` |
| BNB Chain mainnet fork: real USDT to a counterfactual invoice address, top-up, `recover` of real USDT, four Multicall3 batch tests | `test/ForkBnb.t.sol` |
| Gas measurements | `test/Gas.t.sol` |

Note on the fork tests: the payer's USDT balance is created with the `deal` cheat code (a storage write). The transfer to the invoice address, the settle and the payee's balance change run against the real USDT contract code, and the batches run through the real Multicall3 code.

The first review of these contracts left proof-of-concept tests in `test/review`. They are merged into the files above as regression tests: the two rule 7 tests and the fee-on-transfer test are kept as they were (they describe behaviour that stays), the others now assert the fixed behaviour, and the two `settleMany` tests have Multicall3 successors in `test/ForkBnb.t.sol`. The tests of the second review are merged into the same files; those that describe behaviour the SPEC states as accepted are named `testKnownLimit_*`.

### Invariants in a hostile world

`test/HostileInvariant.t.sol` plays random steps on twelve invoices of three payees: a plain account with six invoices, a payee contract with five, and an invoice address that is itself the payee of another invoice. The assets are a plain token, native BNB, a token with a fee, and a token that calls back into `settle`, `recover` and `sweep` during a transfer, refuses it, answers false or has no working `balanceOf`. The payee contract refuses BNB, calls back when it arrives, or passes half of it on to an invoice address. Settles come alone, with little gas, or up to eight in one transaction like a Multicall3 batch; the block number stands still, goes on or jumps far. A ledger is kept from logs and balances and never asks the record. Each of these is checked after every step, in runs of its own:

| Invariant | Fails, for example, when |
|---|---|
| `invariant_nothingLeavesAnInvoiceAddressExceptToItsPayee` | the money goes to the caller (F01, F02), anybody may call `sweep` (V01) |
| `invariant_theRecordIsWhatLeftTheInvoiceAddress` | `settle` records nothing (F101) or moves half (F28), `settle` has no re-entrancy guard (F06) |
| `invariant_recordsOnlyGrow` | the total is replaced, not added to (F17), the first block is overwritten (F15) |
| `invariant_totalPaidIsTheSumOfTheEvents` | settles are not counted (F14) |
| `invariant_theHistoryCanAlwaysBeWalkedToTheEnd` | `previousSettledBlock` is wrong (F12) |
| `invariant_oneInvoiceNeverBlocksAnother` | a settle of less than the amount is refused (F62) |
| `invariant_nobodyGetsInWhileASettleOrRecoverRuns` | the re-entrancy guard is missing (F05, F06) |

The numbers are those of the mutation check below; `node tools/mutate.mjs --only F01,F05,F06,F101 -- --match-contract HostileWorldInvariantTest` repeats some of them. Tokens and payees that burn all gas are left out: that limit is known, see "Batch with Multicall3". `forge test` makes 32 runs of 96 steps for each invariant. The long run:

```
FOUNDRY_PROFILE=deep forge test --match-contract Invariant
```

It makes 100 runs of 500 steps for each of the nine invariants of both files. On 2026-12-31 that was 450,000 steps in about 11 minutes, and no invariant failed.

## Gas

Gas used by the whole transaction, 21,000 intrinsic gas included. "Test" rows come from `forge test --match-contract GasTest -vv` (MockToken as the ERC-20, a payee that holds nothing yet). "Fork" rows are receipts from the rehearsal on a local fork of BNB Chain (real USDT, a payee that already holds USDT and BNB).

| Operation | Test | Fork |
|---|---|---|
| Deploy the factory through the deterministic deployer (includes the implementation) | | 1,150,429 |
| `settle`, ERC-20, first (deploys the clone) | 152,840 | 135,857 |
| `settle`, ERC-20, repeat | 60,054 | 60,194 |
| `settle`, native BNB, first (deploys the clone) | 157,616 | 132,616 |
| `settle`, native BNB, repeat | 56,930 | |
| `recover`, ERC-20, first (deploys the clone) | 105,247 | |
| `recover`, ERC-20, repeat | 46,893 | |
| Plain BNB transfer to an invoice address that has code | | 23,740 |
| Multicall3 batch: one repeat settle and one failing item | | 76,753 |

A Multicall3 batch of three first settles of real USDT consumed 406,237 gas of execution in the fork test.

## Mutation check

A mutation is one wrong edit in `src/`. A test suite is good when a named test fails for each of them. `tools/mutate.mjs` holds the list, makes every edit in a temporary copy of this folder, runs the tests there and prints a table with the tests that failed (Node.js 24 and Foundry, no network):

```
cd contracts
node tools/mutate.mjs                  # all of them
node tools/mutate.mjs --only F42,V09   # some of them
```

`DeploymentTest` and `PinDeploymentTest` are left out on purpose: they compare the init code with `deployments/predicted.json`, fail for every edit of the code, and would hide whether a test of the behaviour noticed. `HostileWorldInvariantTest` is left out because it is slow.

**Result of 2026-12-31:** 120 mutations. 116 change the behaviour, and each of them is caught by at least one of the 94 tests of this run. The other 4 (E01 to E04) behave the same in every state the contracts can reach; the script prints the reason for each.

F01 to F41 and V01 to V08 come from the reviews before the deployment. F42 to F50 and V09 were found on 2026-12-31: only the comparison of the init code noticed them, no test of the behaviour did. Each has one now. The deployed code was right in all ten points. The table shows these 59, with up to three of the failing tests; for F01 to F41 and V01 to V08 they are those of the first run, and newer tests fail there too. The script prints all 120.

| # | Property | Mutation | Caught by |
|---|---|---|---|
| F01 | Payee binding in settle | settle sweeps to msg.sender instead of t.payee | `testAnyCallerCanSettleAndPayeeStillReceives`, `invariant_fundsOnlyReachCommittedPayee`, `testRevertDataBombTokenOnlyHurtsItsOwnInvoice` and 28 more |
| F02 | Payee binding in recover | recover sends to msg.sender instead of t.payee | `testRecoverOtherTokenBeforeCloneExists`, `invariant_fundsOnlyReachCommittedPayee`, `testRecoverNativeBnbOnTokenInvoiceBeforeCloneExists` and 9 more |
| F03 | recover refuses the own token | NotRecoverable check removed | `testRecoverOwnTokenReverts`, `invariant_recordEqualsWhatSettleMoved` |
| F04 | Checks, effects, interactions | record written after the sweep | `testViewsShowTheNewRecordInsideATokenCallback`, `testViewsShowTheNewRecordInsideANativePayeeCallback` |
| F05 | Shared re-entrancy guard | nonReentrant removed from recover | `testReenteringAssetDuringRecoverIsBlocked`, `testReenteringNativePayeeDuringRecoverIsBlocked`, `testReenteringTokenDuringSettleIsBlocked` and 1 more |
| F06 | Shared re-entrancy guard | nonReentrant removed from settle | `testReenteringTokenDuringSettleIsBlocked`, `testReenteringNativePayeeDuringSettleIsBlocked`, `testReenteringNativePayeeDuringRecoverIsBlocked` and 1 more |
| F07 | InvalidTerms: zero amount | check removed | `testInvalidTermsZeroAmount` |
| F08 | InvalidTerms: zero payee | check removed | `testInvalidTermsZeroPayee` |
| F09 | InvalidTerms: payee is the factory | check removed | `testInvalidTermsPayeeIsFactory` |
| F10 | InvalidTerms: payee is the vault implementation | check removed | `testInvalidTermsPayeeIsVaultImplementation` |
| F11 | InvalidTerms: payee is the token | check removed | `testInvalidTermsPayeeIsToken` |
| F12 | previousSettledBlock | taken from firstSettledBlock | `testRule9HistoryChainIsCompleteWithoutLogQueries`, `testEventsReconcileEveryOutflow`, `testCumulativeSettlesRecordBlocksAndCount` |
| F13 | previousSettledBlock | set to the current block | `testCumulativeSettlesRecordBlocksAndCount`, `testEventContents`, `testUnderPayment` and 6 more |
| F14 | settlements counter | not incremented | `testCumulativeSettlesRecordBlocksAndCount`, `testRule9HistoryChainIsCompleteWithoutLogQueries`, `testTokenCallbackCannotSweepAnotherVault` and 17 more |
| F15 | firstSettledBlock | overwritten by every settle | `testCumulativeSettlesRecordBlocksAndCount`, `testFuzzTwoPaymentsCumulative`, `testRule9HistoryChainIsCompleteWithoutLogQueries` and 3 more |
| F16 | lastSettledBlock | never written | `testCumulativeSettlesRecordBlocksAndCount`, `testRevertedSettleLeavesTheRecordAlone`, `testViewsShowTheNewRecordInsideATokenCallback` and 13 more |
| F17 | Cumulative total | total = swept instead of the sum | `testCumulativeSettlesRecordBlocksAndCount`, `testFuzzTwoPaymentsCumulative`, `testDustSettleByStrangerDoesNotBlockTheRealSettle` and 7 more |
| F18 | Saturating total | saturation removed (wraps) | `testTotalSaturatesInsteadOfReverting` |
| F19 | Status thresholds | Partial/Paid: < to <= | `testExactPayment`, `testStatusThresholdsExactlyAtBoundaries`, `testFeeOnTransferTokenRecordIsWhatLeftTheInvoiceAddress` and 8 more |
| F20 | Status thresholds | Paid/Overpaid: == to >= | `testOverPayment`, `testStatusThresholdsExactlyAtBoundaries`, `testFuzzAmounts` and 6 more |
| F21 | Zero-balance revert in settle | NothingToSettle check removed | `testTokenWithoutCodeIsNothingToSettle`, `testAlteredTermsCannotReachTheFunds`, `testZeroBalanceSettleRevertsAndLeavesNoCode` and 5 more |
| F22 | Zero-balance revert in recover | NothingToSettle check removed | `testRecoverZeroBalanceRevertsAndLeavesNoCode`, `testRecoverOfAnAssetWithoutCodeOrWithAShortAnswerIsNothingToSettle`, `testRecoverWithAlteredTermsCannotReachTheFunds` |
| F23 | Tolerant balance reader | strict about short answers (length check removed) | `testPrecompilesAndEoasCannotActAsTokens`, `testRecoverOfAnAssetWithoutCodeOrWithAShortAnswerIsNothingToSettle`, `testTokenAnsweringWithShortDataIsNothingToSettle` and 1 more |
| F24 | Tolerant balance reader | strict about failed calls (reverts) | `testPrecompilesAndEoasCannotActAsTokens`, `testTokenWhoseBalanceCallRevertsIsNothingToSettle` |
| F25 | Tolerant balance reader | replaced by a plain IERC20.balanceOf call | `testPrecompilesAndEoasCannotActAsTokens`, `testRecoverOfAnAssetWithoutCodeOrWithAShortAnswerIsNothingToSettle`, `testTokenAnsweringWithShortDataIsNothingToSettle` and 2 more |
| F26 | Native balance | address(0) no longer read as the native balance | `testNativeBnbInvoice`, `testRecoverNativeBnbOnTokenInvoiceBeforeCloneExists`, `testNativeSettleRevertsWhenPayeeRefusesAndRecordsNothing` and 17 more |
| F27 | Clone deployed once | code-length check removed | `testCumulativeSettlesRecordBlocksAndCount`, `testCloneAcceptsBnbAndTopUpSettles`, `testMeasureGas` and 16 more |
| F28 | Amount moved equals amount recorded | half of the recorded amount is swept | `testExactPayment`, `testTokenReportingMoreThanItCanTransferRevertsAndRecordsNothing`, `testAnyCallerCanSettleAndPayeeStillReceives` and 33 more |
| F29 | recover leaves the record alone | recover counts as a settlement | `testRecoverLeavesTheRecordAndTheOwnTokenUntouched`, `invariant_recordEqualsWhatSettleMoved`, `testRecoverWithAWorthlessTokenDeploysTheCloneAndTouchesNothingElse` and 9 more |
| F30 | recover leaves the record alone | recover adds to totalPaid | `testRecoverLeavesTheRecordAndTheOwnTokenUntouched`, `invariant_recordEqualsWhatSettleMoved`, `testRecoverWithAWorthlessTokenDeploysTheCloneAndTouchesNothingElse` and 9 more |
| F31 | invoiceId covers the chain id | chain id replaced by 0 | `testIdAndAddressAreBoundToChainAndFactory`, `testInvoiceIdFormula` |
| F32 | invoiceId covers the factory | factory replaced by 0 | `testIdAndAddressAreBoundToChainAndFactory`, `testInvoiceIdFormula` |
| F33 | invoiceId covers the token | token replaced by 0 | `testInvoiceIdCoversEveryField`, `testInvoiceIdFormula`, `testRecoverWithAlteredTermsCannotReachTheFunds` and 2 more |
| F34 | invoiceId covers the payee | payee replaced by 0 | `testInvoiceIdCoversEveryField`, `testInvoiceIdFormula`, `testRecoverWithAlteredTermsCannotReachTheFunds` and 3 more |
| F35 | invoiceId covers the amount | amount replaced by 0 | `testInvoiceIdCoversEveryField`, `testInvoiceIdFormula`, `testRecoverWithAlteredTermsCannotReachTheFunds` and 2 more |
| F36 | invoiceId covers the expiry | expiry replaced by 0 | `testInvoiceIdCoversEveryField`, `testInvoiceIdFormula`, `testRecoverWithAlteredTermsCannotReachTheFunds` and 2 more |
| F37 | invoiceId covers the refHash | refHash replaced by 0 | `testInvoiceIdCoversEveryField`, `testInvoiceIdFormula`, `testRecoverWithAlteredTermsCannotReachTheFunds` and 2 more |
| F38 | Event contents | event carries totalPaid in place of amountSwept | `testEventsReconcileEveryOutflow`, `testRule9HistoryChainIsCompleteWithoutLogQueries`, `testCumulativeSettlesRecordBlocksAndCount` |
| F39 | SafeERC20 in sweep | `safeTransfer` replaced by `require(IERC20(asset).transfer(to, amount))` | `testSound_TokenReturningNoDataSettlesAndRecovers`, `testSound_TokenAnsweringFalseRevertsAndRecordsNothing` |
| F40 | A longer balance answer counts | `data.length >= 32` changed to `== 32` | `testTokenAnsweringWith64BytesSettlesTheFirstWord` |
| F41 | Terms validated before the balance is read | validation moved after the `NothingToSettle` check in settle | `testInvalidTermsZeroAmount`, `testInvalidTermsZeroPayee`, `testInvalidTermsPayeeIsToken` and 2 more |
| F42 | No lateness on chain | settle refuses after the expiry | `testSettleAndRecoverWorkLongAfterTheExpiry` |
| F43 | No lateness on chain | recover refuses after the expiry | `testSettleAndRecoverWorkLongAfterTheExpiry` |
| F44 | No BNB with a call | settle accepts BNB | `testNoFunctionAcceptsBnb` |
| F45 | No BNB with a call | recover accepts BNB | `testNoFunctionAcceptsBnb` |
| F46 | No gas cap on the balance call | `balanceOf` gets 100,000 gas at most | `testATokenWithAnExpensiveBalanceSettles` |
| F47 | Saturating total | an overflow sets the total to the last amount | `testTotalStaysAtTheMaximumWhenASmallAmountFollows` |
| F48 | Checks, effects, interactions in recover | AssetRecovered emitted after the transfer | `testFactoryEventComesBeforeTheTransferLog` |
| F49 | firstSettledBlock | cut to 32 bits | `testBlockNumbersAbove32Bits` |
| F50 | settlements counter | kept in 8 bits | `testCounterGoesPast256` |
| V01 | Only the factory may sweep | OnlyFactory check removed | `testDirectSweepByNonFactoryReverts`, `invariant_fundsOnlyReachCommittedPayee`, `testTokenCallbackCannotSweepAnotherVault` |
| V02 | sweep moves the exact amount (native BNB) | sweep ignores the amount and sends the whole balance | `testSweepMovesExactlyTheAmountAsked` |
| V03 | sweep moves the exact amount (ERC-20) | sweep ignores the amount and sends the whole balance | `testSweepMovesExactlyTheAmountAsked` |
| V04 | Native transfer failure | failed call ignored | `testNativeSettleRevertsWhenPayeeRefusesAndRecordsNothing`, `testRecoverNativeBnbToARefusingPayeeRevertsAndTheBnbStays` |
| V05 | Implementation refuses BNB | the implementation accepts BNB | `testImplementationRefusesBnb` |
| V06 | A clone accepts BNB | the check is inverted (clones refuse, the implementation accepts) | `testCloneAcceptsBnbAndTopUpSettles`, `testImplementationRefusesBnb`, `testRule7StipendTransferBouncesOnceTheCloneExists` and 1 more |
| V07 | Native recipient | BNB sent to the caller instead of `to` | `testNativeBnbInvoice`, `testMeasureGas`, `testMeasureReturnDataFromNativePayee` and 15 more |
| V08 | Native transfer forwards gas | only 2300 gas forwarded to the payee | `testViewsShowTheNewRecordInsideANativePayeeCallback`, `testMeasureReturnDataFromNativePayee`, `testReenteringNativePayeeDuringRecoverIsBlocked` and 2 more |
| V09 | No BNB with a call | sweep accepts BNB | `testNoFunctionAcceptsBnb` |

## Reproduce the prediction

The factory is deployed through the deterministic CREATE2 deployer `0x4e59b44847b379578588920cA78FbF26c0B4956C` with salt `keccak256("invoice-factory.v1")`, so its address is known before deployment:

```
factory = keccak256(0xff ++ deployer ++ salt ++ keccak256(init code))[12:]
vaultImplementation = the factory's first contract creation (nonce 1)
```

Committed prediction (`deployments/predicted.json`):

| | |
|---|---|
| factory | `0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97` |
| vaultImplementation | `0x9A2aBf43351Ef70c130A7a73EDa0a242dA5E69E4` |
| initCodeHash | `0x8a42ef45af063bb21210ce7a40c12b8906b4c46e4e06e6bbb5bc7b5ea2e63403` |
| salt | `0x2526207df2bfd69fca57da67dd652ee446da225ddc4b861ebcee0deb03006223` |

To check it against your own build (this never writes a file and never broadcasts):

```
cd contracts
npm ci
forge script script/Predict.s.sol
```

It prints the four values and `equal to the committed deployments/predicted.json: true`. The same result by hand:

```
cast keccak "invoice-factory.v1"
forge inspect InvoiceFactory bytecode | cast keccak
cast create2 --deployer 0x4e59b44847b379578588920cA78FbF26c0B4956C --salt <salt> --init-code-hash <hash>
cast compute-address <factory> --nonce 1
```

The build carries no metadata hash (`bytecode_hash = "none"` and `cbor_metadata = false` in `foundry.toml`), so the address depends on the compiled code and not on comments, file paths or line endings. Checked on a copy of the project: adding comments to both contracts and converting the sources to CRLF line endings left the init code hash unchanged, and changing one comparison in `_status` changed it. `.gitattributes` in the repository root keeps `*.sol` files on LF line endings anyway. The address does depend on the compiler version, the EVM version, the optimizer settings and the OpenZeppelin version.

`Predict.s.sol` and `ExportVectors.s.sol` are developer tools and not deployment steps. A developer who changes the contract logic on purpose regenerates the committed files with `WRITE_PREDICTION=1 forge script script/Predict.s.sol` followed by `forge script script/ExportVectors.s.sol`, and then every place that pins the old address has to follow.

## Deployment (only the project owner runs this)

Nobody but the project owner runs the real deployment, with their own encrypted keystore (`cast wallet import <name> --interactive`). No key is stored in this repository and no script here reads one. The factory must be deployed before any real payment is sent to an invoice address.

**Done on 2026-12-25**, block 141425721, at the predicted address. The owner signed one transaction to the deterministic deployer in their own browser wallet, from the page [apps/gate](../apps/gate/README.md), instead of step 1 below. The code on the chain equals this build. The steps stay here for whoever wants to repeat them on a fork.

**1. Deploy.**

```
forge script script/Deploy.s.sol --rpc-url https://bsc-dataseed.bnbchain.org --account <name> --broadcast
```

`Deploy.s.sol` refuses any chain id other than 56. It never writes `predicted.json`. It compares its own build with the committed `deployments/predicted.json` and with the factory address inside `test-vectors/invoices.json`, and stops on any difference. When the factory already has code at the predicted address it sends nothing and says so. Anyone may send this deployment: the result is the same ownerless factory at the same address.

**2. Pin.** Take the transaction hash from the output of step 1. It is the only input.

```
forge script script/Pin.s.sol --rpc-url https://bsc-dataseed.bnbchain.org --sig "run(bytes32)" <tx hash>
```

`Pin.s.sol` never broadcasts. It checks on chain that the chain id is 56, that the deterministic deployer is the known one, that code exists at the factory address, that `vaultImplementation()` equals the prediction, and that the implementation has code and its `factory()` is the factory. It also checks that this build, `predicted.json` and the test vectors agree. It reads the receipt of the transaction from the node and requires that it exists, that its status is 1 and that it was sent to the deterministic deployer. The block it writes is the block of that receipt. Only then it writes `deployments/56.json` with exactly these keys: `chainId`, `factory`, `vaultImplementation`, `transactionHash`, `blockNumber`. It never overwrites an existing file.

It also asks the node for `web3_clientVersion`. When the name contains `anvil`, `hardhat`, `ganache` or `tenderly` (any letter case) the node is a development node: the script stops and writes nothing. This check protects against an operator mistake, not against a node that lies: a node can report any client name and any receipt. Use a node you trust.

What it does not check: it does not read the input of the transaction. Any successful transaction sent to the deterministic deployer passes the receipt checks, so take the hash from the output of step 1. A receipt can be looked at by hand with `cast receipt <tx hash> --rpc-url <rpc>`.

The receipt is read with `vm.rpc`. Its declared return type does not describe the answer for a JSON object, so `script/ReceiptData.sol` decodes the raw return data of the call. That layout was observed with forge 1.5.1; an answer of another layout makes the script stop without writing.

**3. Publish the source.** An explorer shows the code of a contract only after somebody has sent it the source. Done on 2026-12-27 with Sourcify, which compiled it again and answered `match` for the creation code and for the code on the chain: [factory](https://repo.sourcify.dev/56/0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97), [implementation](https://repo.sourcify.dev/56/0x9A2aBf43351Ef70c130A7a73EDa0a242dA5E69E4). The commands:

```
forge verify-contract <factory> src/InvoiceFactory.sol:InvoiceFactory --chain 56 --verifier sourcify
forge verify-contract <implementation> src/InvoiceVault.sol:InvoiceVault --chain 56 --verifier sourcify
```

With `--show-standard-json-input` in place of the verifier, the same command sends nothing and prints the compiler input, which is also what the form of BscScan takes. On 2026-12-24 that input, given to solc 0.8.27 alone, produced the init code whose hash stands in `deployments/predicted.json`. The build carries no metadata hash, so a verifier can say that the code is the same, and not that the comments are.

### Rehearsal on a local node (no real network)

A rehearsal is run only from a temporary copy of this folder, never inside the project, and only with `REHEARSAL=1`. With `REHEARSAL=1` the script runs all checks and writes `deployments/rehearsal-56.json` (the same keys plus `"rehearsal": true`), never `56.json`.

```
cp -r contracts <temporary directory>/rehearsal && cd <temporary directory>/rehearsal
anvil --chain-id 56 --port 8552            # in a second terminal
forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8552 --unlocked --sender <an anvil dev account> --broadcast
REHEARSAL=1 forge script script/Pin.s.sol --rpc-url http://127.0.0.1:8552 --sig "run(bytes32)" <tx hash>
```

Run on 2026-12-22 against a plain `anvil --chain-id 56` (no fork, anvil v1.9.0), from a temporary copy:

| Case | Output |
|---|---|
| Pin of the deployment without `REHEARSAL` | `Error: script failed: development node (anvil/v1.9.0): nothing written; a rehearsal needs REHEARSAL=1` |
| The same with `REHEARSAL=1` | `wrote ./deployments/rehearsal-56.json` (no `56.json`) |
| The same again | `Error: script failed: ./deployments/rehearsal-56.json already exists; it is never overwritten` |
| `REHEARSAL=1`, an unknown hash | `Error: script failed: no receipt for this transaction hash at this node` |
| `REHEARSAL=1`, a successful 1 wei transfer to another account | `Error: script failed: the transaction was not sent to the deterministic deployer` |

An earlier rehearsal the same day ran `Deploy.s.sol` and one invoice against `anvil --fork-url https://bsc-dataseed.bnbchain.org`, also from a temporary copy (before `Pin.s.sol` read receipts, so its pin step is not repeated here):

- `Deploy.s.sol` deployed the factory at the predicted address (1,150,429 gas). `vaultImplementation()` and the implementation's `factory()` matched. A second run printed "Nothing to do. No transaction was sent."
- `Deploy.s.sol` refused to run with one test vector changed to another factory address, with another init code hash in `predicted.json`, and on chain id 31337.
- One USDT invoice (test vector 0) received 10 USDT and 15 USDT from an impersonated holder in two blocks and was settled after each. `vaultOf` and `invoiceId` on chain equalled the vector. `invoices(id)` returned `totalPaid = 25e18`, `settlements = 2`, and both `InvoiceSettled` events were read back with `eth_getBlockReceipts` by following `lastSettledBlock` and then `previousSettledBlock`.

The public node keeps the state of a block for only a minute or two. A local fork is pinned to one block, so a rehearsal on a fork has to finish within that time or it fails with "missing trie node". A real deployment reads the latest block and is not affected.

## Files

- `deployments/predicted.json`: the committed prediction (deployer, salt, init code hash, factory, implementation, compiler settings as recorded by the build).
- `deployments/56.json`: written by `Pin.s.sol` after the real deployment of 2026-12-25.
- `deployments/rehearsal-56.json`: written by a rehearsal, in a temporary copy only. Ignored by `.gitignore`.
- `test-vectors/invoices.json`: 10 vectors computed by the real code on chain id 56 at the predicted factory address (terms, `refHash`, `invoiceId`, invoice address): native BNB, an empty reference, a 140-byte multi-byte reference, the maximum amount, a zero expiry, the same terms with different salts. `testVectorsMatchTheDeployedCode` checks the committed file against the code.
- `tools/mutate.mjs`: the mutation check.
- `abi/InvoiceFactory.json`, `abi/InvoiceVault.json`: ABI arrays from the build output. Besides the entries of SPEC section 5 they list the errors of the OpenZeppelin libraries in use: `ReentrancyGuardReentrantCall`, `FailedDeployment`, `InsufficientBalance` (factory) and `SafeERC20FailedOperation` (vault).
