# Spike 08: can a page see that the bridge stands still, before a payer sends anything?

Checked on 2026-12-23 from public NEAR data. No key, no wallet, no call to the 1Click API.

## Answer

**Yes, with two reads that a web page may make itself.** The bridge that credits ZEC mints and burns `zec.omft.near` on NEAR, so every deposit and every withdrawal changes that token's supply. When the supply is the same as 15 minutes ago, the bridge has recorded nothing in between.

Three independent public endpoints gave the same answer at every moment we asked about (`evidence/looks-2026-12-23.txt`). All three let a foreign page read it (CORS).

| Endpoint | First answer | May a public page use it without a key? (pages read on 2026-12-23) |
|---|---|---|
| `near.api.pocket.network` | 3.4 to 6.8 s | **Yes, with limits.** "No API key required", described as suitable for moderate production use; no numeric limit published (<https://api.pocket.network/docs/near.html>, <https://docs.pocket.network/foundation/api-portal/>, terms of 2024-11-19) |
| `free.rpc.fastnear.com` | 0.5 to 2.4 s | Not stated. The documented way in is a key from an account (<https://docs.fastnear.com/pricing>) |
| `near.drpc.org` | 0.7 to 1.0 s | NEAR's own list calls it public (<https://docs.near.org/api/rpc/providers>), but the operator's terms ask for an account (<https://drpc.org/terms-of-use>, 1.3) |

So the app uses the first one. The other two stay in this script, as a cross-check.

Asked from a page in a real browser (Chromium, a page of another origin, 2026-12-23 13:57 UTC): the endpoint lets the page send JSON with `content-type: application/json`. The first answer took 2.3 seconds, the next ones about 0.35 seconds each. 1,600 blocks were 15.3 minutes. The supply 50,000 blocks earlier (about eight hours) was still readable.

| Moment | Answer | What we know about that moment from elsewhere |
|---|---|---|
| 2026-12-22, 10:55 UTC | standing still since 10:36:45 | One of our reviewers was refused quotes for this pair from 10:31 to 10:39 UTC. No announcement is known to us |
| 2026-12-22, 15:56 UTC | moving | |
| 2026-12-23, 09:00 UTC | standing still since 08:05:24 | Planned maintenance of the route, 08:00 to 10:00 UTC ([its status page](https://partners.near-intents.org/shield/status)) |
| 2026-12-23, 10:00 UTC | standing still since 08:05:24 | The same |
| 2026-12-23, 13:17 UTC | moving | |

## Why 15 minutes

The supply was read every 200 blocks (1.9 minutes) from 2026-12-22 08:49 to 2026-12-23 11:10 UTC, 829 reads (`evidence/sweep-2026-12-22-to-23.txt`).

| Longest stretches without a change | Length, at least |
|---|---|
| 2026-12-23, from 08:05 (the maintenance) | 114 minutes |
| 2026-12-22, from 10:36 | 21 minutes |
| 2026-12-22, from 10:05 | 13 minutes |
| 2026-12-22, from 10:23 | 8 minutes |
| 2026-12-23, from 07:04 | 8 minutes |

A rule "no change for 15 minutes" would have warned twice in these 26 hours, both times in a stretch in which the route had trouble. Outside the troubled hour of 22 December (10:05 to 10:57) and the maintenance, the longest pause was 8 minutes.

## Why it matters

In the survey of deposits (`spikes/06-shielded-deposit-survey/`), a deposit was registered at the latest 7 Zcash confirmations after its block, about four minutes. **We have not seen a single deposit registered late, not even after the two stops.** So we do not know what happens to ZEC that arrives while the bridge stands still, and a payer should not be the one to find out.

The route refuses quotes during a planned maintenance. That covers most cases, but not a quote that was taken just before the bridge stopped, and not a stop that the quote service does not notice.

## What the app does with it

The rules are in `docs/SESSION.md`, M13 and section 5.7. While the payer looks at the amount, so that nobody waits for it: read the supply now and 15 minutes ago. The answer may not be older than two minutes when the wallet is asked.

- **Different:** go on, say nothing.
- **The same:** say since when the bridge has recorded nothing, recommend to wait, and look again every minute. The payer may go on after a separate confirmation, because a quiet night can look the same.
- **No endpoint answers:** say that this check could not be made. It does not block.

The same look matters after an unclear answer of the wallet. The route learns of a deposit from the bridge, so while the bridge stands still, "the route has seen nothing" does not say that nothing was sent. Before a payer may give such a payment up, the app therefore also looks the deposit address up on Zcash.

## Limits

- It shows that the bridge moves, not that it will credit this payment. It cannot tell deposits from withdrawals.
- One day and a bit. On a day with little traffic, 15 quiet minutes can happen without any trouble.
- Nodes keep the state of the past for a limited time: FastNEAR had 2026-12-23 09:00 UTC but no longer 2026-12-22; dRPC had both. For the rule itself, 15 minutes are enough.
- One endpoint is a single point of failure for the check, not for the payment: without an answer the app says so and goes on.
- The operator of the endpoint sees the visitor's IP address and that they asked for the supply of ZEC on NEAR. Nothing about the payment is sent. This belongs in the app's list of outside services.
- Looked at and not used: `rpc.mainnet.near.org` (HTTP 429 after a few reads), `near.lava.build` (HTTP 410), `rpc.intea.rs` (works, operator unknown to us).

## Run it again

```
node pulse.mjs                                now
node pulse.mjs --at=230307300                 a block of the past
node pulse.mjs --sweep=230155274,230321000    about two minutes
```
