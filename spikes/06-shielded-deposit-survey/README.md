# Spike 06: are ZEC deposits from a shielded pool credited by the route?

Measured on 2026-12-23 from public chain data. No call to the 1Click API and no payment of our own.

## Answer

**Yes, on the day we looked at.** In 24 hours of NEAR blocks, 473 registered ZEC deposits to a 64-hex account on NEAR Intents (the form of a 1Click deposit address) came from Zcash transactions without any transparent input, so from a shielded pool. 472 of them were credited with the full amount. One was refused because it was smaller than the minimum of 0.001 ZEC.

**With one exception that matters: the bridge stood still for almost two hours of that day**, during a planned maintenance of the route. See "When the bridge stands still".

| Recipient on NEAR | Money came from | Deposits | Credited in full |
|---|---|---|---|
| 64-hex account (1Click style) | shielded pool | 473 | 472 |
| 64-hex account (1Click style) | at least one transparent input | 270 | 270 |
| Other account on NEAR Intents | shielded pool | 6 | 6 |
| Other account on NEAR Intents | at least one transparent input | 43 | 43 |
| Straight to a NEAR account, not through NEAR Intents | at least one transparent input | 2 | 2 |
| All | | 794 | 793 |

Our own test pays about 0.002 ZEC. Of the shielded-funded 1Click-style deposits, 34 of 34 between 0.0015 and 0.0025 ZEC were credited.

This is evidence about payments of other people. It does not replace Gate G1: our wallet, our quote and our deposit address were not part of it.

A second agent repeated the count without this script: another list (nearblocks), another node (dRPC), its own reader of Zcash bytes, and the balances on NEAR Intents before and after for 40 random deposits. Same numbers (`verify/`).

## Numbers

Window: NEAR blocks 230155274 to 230306274 (the last one not included), 2026-12-22 08:49:32 to 2026-12-23 08:49:59 UTC. All 5,636 transactions of the connector contract in that range were read, whatever they called and however they ended. Three runs over the same range (started 10:49, 11:00 and 13:05 UTC) gave the same totals (`evidence/`). The third one uses a corrected rule for refunds and adds the pauses of the connector: in the first two files, one account is wrongly counted as "returned to the refund address".

| Question | Result |
|---|---|
| Registrations | 797 calls for 794 different deposits. 3 calls repeated a deposit that was already credited and were refused with "Already deposit utxo" |
| No transparent input | 479 of 794 deposits (60.3%) |
| Not credited | 1 of 794: "Deposit amount is less than the minimum" (shielded-funded, 1Click style) |
| Size, shielded-funded 1Click style | median 0.1874 ZEC, 10th percentile 0.0027, 90th percentile 9.7628 |
| At or below 0.005 ZEC | 71, of which 70 credited (the other one is the refused one) |
| At or below 0.002 ZEC | 31, of which 30 credited |
| Smallest one credited | 0.0014 ZEC (rounded) |
| Zcash block to credit on NEAR | median 72 s, 90th percentile 136 s, shortest 21 s, longest 249 s (all 472, from `verify/`; the sample of 150 in `evidence/` gives 72 and 129 s) |
| Zcash confirmations when registered | 3 for 511 deposits, 4 for 210, 5 for 65, 6 for 6, 7 for 1 |
| Transaction versions | version 5: 285, version 6: 509. No version 4, no version 7. All shielded-funded deposits are version 6 |
| Shielded pool that paid, all 479 deposits | Ironwood 474, Sapling 4, Orchard and Ironwood together 1 (from `verify/`) |
| Refund address in the deposit message, shielded-funded 1Click style | unified (`u1`) 388, transparent 54, none 31 |

### What the connector asks for

Read from `get_config` of `zcash-connector.bridge.near` (version 0.9.12) at the time of the run, and explained with the [published source](https://github.com/Near-One/btc-bridge/tree/de9e030b33864fc4fafd0d645ba553e366a4bb1f/contracts/satoshi-bridge).

- **Minimum deposit: 0.001 ZEC.** A smaller one is refused.
- **Confirmations: 3**, as long as the deposit and everything bridged in the latest blocks stay below 600 ZEC together. Then 5 (below 1,200 ZEC), 10 (below 2,400), 15 (below 6,000) and 50. The contract asked for 3 for a deposit of 0.002 ZEC when we asked it.
- **Fee: none seen.** The configuration has a deposit fee of 0.0001 ZEC, but the source charges it only for a kind of deposit that Zcash does not use, and all 793 credits had the exact value of the Zcash output and a fee of 0.

### When the bridge stands still

| Stretch without any call of the connector | Minutes | What we know from elsewhere |
|---|---|---|
| 2026-12-23, 08:05:22 to 10:00:40 UTC | 115 | Planned maintenance of the route, 08:00 to 10:00 UTC, on its [official status page](https://partners.near-intents.org/shield/status); quotes were refused in that time |
| 2026-12-22, 10:36:42 to 10:56:59 UTC | 20 | Quotes were refused to one of our reviewers from 10:31 to 10:39 UTC. No announcement is known to us |
| 2026-12-22, 10:06:13 to 10:20:29 UTC | 14 | |

The last 45 minutes of the 24 hours lie inside the maintenance.

**No deposit was registered late.** Over the 24 hours, every deposit was registered at the latest 7 Zcash confirmations after its block (about four minutes), so none of them was waiting in the two pauses of 22 December. After the maintenance the connector took up new deposits only: 52 registrations up to 11:13 UTC, all with 3 to 5 confirmations (`evidence/survey-20261223T131919Z.json`). So nobody paid into the bridge while it stood still, or somebody did and was not credited. The registrations alone cannot tell which.

There is one hint. Payments that look like such a deposit (only shielded money, at least 0.001 ZEC, to a `t1` address that was used once, not registered on NEAR, not spent on) are rare: 4 in the two hours before the maintenance and 1 in the 80 minutes after it. During it there were 13, and at 12:58 UTC none of them had been registered or spent. Nothing public shows whose addresses these are, and people may have used other services in that time. They were looked at again a day later, below.

**A second look, 2026-12-24, 11:38 UTC**, about 25 and a half hours after the maintenance ended. The connector had registered 640 deposits since 10:02 UTC on 23 December, every one of them 3 to 7 confirmations after its block, and **none from a block of the standstill** (Zcash blocks 3706400 to 3706664). The same search over those blocks found the same number of 13 look-alike payments: 4 had been spent since, 14 to 22 hours after they were made, and 9 had not moved. So a deposit made while the bridge stands still may stay uncredited for more than a day. Whether any of the 13 belongs to the route is still not known, nor whether the route helps such a payer by hand. We treat it as a real risk: nobody should pay while the bridge stands still.

Consequences for the product: the payer is told when the bridge stands still, before the wallet is asked (`spikes/08-bridge-pulse/`); a payment that is not credited yet has its own state on the page, which can last for hours; and nothing says that a deposit is lost or safe when we do not know it.

### Seconds until the credit, once more

| Blocks counted from | Deposits from a shielded pool | Credited | Half within | Nine of ten within | Longest |
|---|---|---|---|---|---|
| 2026-12-22, 08:49 UTC | 473 | 472 | 72 s | 136 s | 249 s |
| 2026-12-27, 02:12 UTC | 313 | 312 | 73 s | 123 s | 268 s |

The first row is the window of the survey, counted again on 28 December for the picture on `/live`, with the same result. The second is a later window with as many NEAR blocks, 151,000, which took 24 hours and 55 minutes. In each the one that was not credited was below the minimum of 0.001 ZEC. (`evidence/points-2026-12-22.json`, `evidence/points-2026-12-27.json`)

### After the credit

120 credited shielded-funded 1Click-style accounts, evenly spaced over the window, were followed for two hours each.

| What the account did | Accounts |
|---|---|
| Swapped the ZEC into another asset and withdrew that asset | 107 |
| Withdrew the ZEC itself to another recipient | 2 |
| Sent the ZEC back to the refund address of the deposit message (at least 90% of it) | 0 |
| Passed the ZEC on, and no output came back to this account | 11 (not decided, see limits) |

- **USDT on BNB Chain: 8** of the 107. All 8 withdrawals completed on NEAR, and the bridge contract on BNB Chain marks all 8 transfers as completed (`verify/`). One more account took another token on BNB Chain.
- 14 of the 107 also got a small part of their ZEC back at the refund address, at most 3.5% of the deposit.
- All 124 withdrawals completed on NEAR.
- The first withdrawal started 29 s after the credit (median; 90th percentile 39 s).
- Of the 20 followed deposits at or below 0.005 ZEC, all 20 were swapped and withdrawn, 2 of them as USDT on BNB Chain.
- In a second sample of 80 random accounts (`verify/`), 70 withdrew another asset, 6 were undecided, 2 withdrew the ZEC itself, one swap was refunded in full after about two hours, and one account was an old one with weeks of history, not a one-time address. So a swap that has not finished after an hour has not failed yet.

## How it was measured

1. **List and read.** `survey.mjs` lists every transaction of `zcash-connector.bridge.near` in the block range (FastNEAR `/v0/account`), stops if the list is not as long as the API says, and reads them all (`/v0/transactions`). When an answer lacks a receipt that another receipt names, it is asked for again; the API does that now and then.
2. **Deposits.** Every call of `verify_deposit_v2` carries the raw Zcash transaction. Our own reader (`packages/core`, `parseTransparentPrefix`) gives version, inputs and outputs. The same Zcash output counts once, however often it was registered.
3. **Shielded or not.** A transaction of version 4, 5 or 6 without a transparent input can only take its money from a shielded pool. For 20 deposits, spread over the window, the node behind ZecBlock was asked as well: same bytes, no transparent input, and the shielded pools paid for all outputs in 20 of 20. The second agent asked for 478 of the 479, with the same result.
4. **Credited** means all of this: no receipt of the chain failed; `ft_on_transfer` returned "0" (nothing sent back); `ft_resolve_transfer` returned the full amount; `intents.near` logged an `mt_mint` for exactly the account in the deposit message and exactly the value of the Zcash output; and `safe_mint_callback` returned true. That last value alone would not do: by its source, the contract also returns true when the mint itself breaks.
5. **Time.** Credit time is the time of the NEAR block with the `mt_mint`. Block time comes from ZecBlock, and only counts when its block hash equals the one proven on NEAR (150 of 150).
6. **Onward.** For each followed account, the event logs of `intents.near` in the 12,600 blocks (about two hours) after the deposit. "Withdrew" means that the contract returned the full amount as withdrawn and nothing in that transaction failed. Percentiles are nearest-rank.

## Limits

- **Only registered deposits are visible.** A payment that the relayer never brought to NEAR leaves no trace there. So this says "what was registered was credited", not "everything that was sent was credited". The contract listed no refund request and no unfinished deposit at both ends of the window.
- One day, one state of the route. It can change without notice.
- A 64-hex account is not proof of a 1Click deposit address. Signs that most of them are: 442 of the 473 carry a refund address, all 120 followed accounts appeared on NEAR for the first time with this deposit, and 118 of them passed the ZEC on to one common account.
- "At least one transparent input" does not say that all the money was transparent.
- The rule in step 3 does not hold for version 7, which can also spend post-quantum transparent coins. The script leaves version 7, and deposits that arrive as a compact proof, unclassified. There were none.
- 11 followed accounts are not decided. Their ZEC went on and nothing came back to the deposit account within two hours. The output may have been paid somewhere else inside NEAR Intents, or the swap may have failed. The survey cannot tell. A one-off look at 4 such accounts of the same day (a throwaway script, not part of `survey.mjs`, so it cannot be repeated from this folder) hints at the first: within two and a half minutes the common account sold 98.9 to 99.2% of the amount of each deposit, and in 3 of the 4 cases the same transaction paid another asset to a different 64-hex account. Treat it as a hint only. The matching rule (a sale of 98 to 99.65% of the deposit) was tightened after a first, looser rule had matched too much; it recognises only 46 of 83 ordinary swaps; and how often it matches by chance was not measured.
- A completed withdrawal on NEAR is not an arrival. Arrival was checked for USDT on BNB Chain only, by the mark of the bridge contract there.
- The quotes are not public, so we do not know the wallet, the kind of swap or what the payer was promised.
- The time starts at the Zcash block. The wait for that block is not included, and a miner sets the block time, so single values can be off by a minute or more.
- `survey.mjs` reads one index (FastNEAR). The list of the 797 registrations was confirmed through a second one ([nearblocks](https://nearblocks.io)); the total of 5,636 connector transactions was not.
- The configuration is the one at the time of the run, not its history.

## Run it again

Needs Node 24 and a built `packages/core` (`packages/core/dist`). No key and no other package.

```
cd spikes/06-shielded-deposit-survey
node survey.mjs --from=230155274 --to=230306274 --compare=evidence/survey-20261223T130531Z.json
node survey.mjs                              # the 24 hours that ended about two hours ago
node survey.mjs --from=230155274 --to=230306274 --points   # only the points that the page /live shows
node verify/verify.mjs                       # the independent check, a random sample of 60, about five minutes
```

The first command reads the same block range and lists every total that differs from our third run (`compared_with.differences_in_totals`, empty when all agree). The independent check reads its history from dRPC, which keeps it for a limited time.

A run takes about ten minutes, nearly all of it waiting: without a key, FastNEAR answers 429 at about 60 requests a minute, so the script sends one request every 1.08 seconds there. One run makes about 450 requests to FastNEAR, 170 to ZecBlock (documented limit: 600 a minute) and 4 to the NEAR RPC, at most 4 at the same time. On a 429 it stops for a minute and goes on more slowly; after the third it gives up and writes nothing.

## Privacy

These are payments of strangers. The raw answers stay in memory. The files `evidence/survey-*.json` hold totals, medians and percentiles only, amounts rounded to 0.0001 ZEC. The files `evidence/points-*.json` hold one pair for each deposit, for the picture on `/live`: its amount with two digits that count, and the seconds until it was credited. They are sorted by amount and have no time of day, no address and no transaction. The script refuses to write a file that contains something like an address, an account or a transaction id, or when fewer than 30 shielded-funded deposits are in the window.
