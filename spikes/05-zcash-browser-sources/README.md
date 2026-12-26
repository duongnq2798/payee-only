# Spike 05: Zcash data sources a browser can call without a key

Probed 2026-12-22 from one machine. Read-only calls only. Every result below is what these services answered that day; none of them promises to keep answering.

The recorded answers (`evidence/` and `fixtures/` below) are not in this repository; `node scripts/probe.mjs` makes them again. The ones that the tests of the library need, public Zcash transactions and address records, are in `packages/core/test/fixtures/`.

## Result

| Hypothesis | Verdict |
|---|---|
| H1. A keyless source other than Blockchair gives a browser a transaction by id, including version 6 | **PASS** (CipherScan / ZecBlock API) |
| H2. A public lightwalletd endpoint speaks gRPC-web to a browser | **PASS** (ChainSafe's proxy only) |
| H3. A keyless, CORS-open source gives transparent address history | **PASS** (CipherScan / ZecBlock API, and ChainSafe `GetTaddressTxids`) |
| H4. The documented limits and terms of every passing source allow a public web app to call it | **FAIL** as a statement about every source. PASS for CipherScan, BLOCKED (nothing documented) for ChainSafe, FAIL for Tatum and the 3xpl sandbox |

## Run it again

```
node scripts/lightwalletd-node.mjs   # ground truth from zec.rocks over plain gRPC (needs packages/core installed and built)
node scripts/probe.mjs               # probes every source except Blockchair, prints the table
node scripts/probe.mjs --offline     # prints the table from evidence/, no network
node scripts/probe.mjs --only=3xpl   # one of: cipherscan, 3xpl
node scripts/browser-check.mjs       # headless Edge or Chrome, so the browser itself enforces CORS
node scripts/blockchair.mjs          # exactly one Blockchair request
```

A full `probe.mjs` run sends at most 8 requests to any one host. ChainSafe documents no limit, so do not loop it.

## Method

- Node 24 `fetch` with `Origin: https://example.org`; `access-control-*` and rate-limit headers recorded. For gRPC-web and JSON POST, the `OPTIONS` preflight was sent too.
- The key calls were repeated with `fetch` inside a page in headless Edge 159 (`evidence/browser-check.json`).
- Each transaction answer was compared with lightwalletd (zec.rocks) as read from Node: height, number of transparent inputs, outputs (address and value) and, where offered, raw bytes. Raw bytes were also parsed with the project's own parser (`packages/core/dist/zcash/tx.js`). Node's answers match `packages/core/test/fixtures/zcash-tx.json` byte for byte for all four ids.

## H1. Transaction by id

**Result: PASS.** `api.zecblock.com` (CipherScan, renamed ZecBlock) answered `Access-Control-Allow-Origin: *` and matched lightwalletd for v4, v5, v6 and v6 with transparent inputs, raw bytes included. The real browser read the v6 answer. Evidence: `evidence/cipherscan.json`, `evidence/probe-results.json`, `evidence/browser-check.json`.

Tatum's gateway also matched (v4, v5, v6, raw bytes, readable in the browser, no key sent), but see H4. Evidence: `evidence/tatum.json`.

**Limit of the claim:** `parseTransparentPrefix` does not recompute a v5 or v6 transaction id, so raw bytes from one server do not prove they belong to the id asked for. A second source is still needed.

## H2. gRPC-web

**Result: PASS**, one endpoint: `https://zcash-mainnet.chainsafe.dev`.

- Preflight: HTTP 200, `Access-Control-Allow-Origin` echoes the caller, `Access-Control-Allow-Headers: Content-Type, X-Grpc-Web`.
- `GetLightdInfo`, `GetTransaction` (v4, v5, v6, bytes identical to zec.rocks) and `GetTaddressTxids` answered with `grpc-status: 0`. The browser read `GetTaddressTxids`.
- It is not limited to ChainSafe's own origin: it answered `https://example.org` and `http://127.0.0.1`.
- The v6 id with transparent inputs was not requested from it, to keep the request count low.
- **It is probably a front for zec.rocks.** The proxy configuration in the WebZjs repository forwards mainnet to `https://zec.rocks:443` ([traefik/dynamic.yml](https://github.com/ChainSafe/WebZjs/blob/main/traefik/dynamic.yml)), and `GetLightdInfo` reported the same build commit and node version as zec.rocks. That file is the local development setup, so this is an inference about the hosted service. Do not count ChainSafe and zec.rocks as two independent sources.

No gRPC-web on `zec.rocks`, `na`, `eu`, `ap`, `sa` (HTTP 404), `zaino.unsafe.zec.rocks` (503, no available server), `zec-node.cakewallet.com` (415, plain gRPC only). `zec.0xrpc.io` did not resolve from this machine. Evidence: `evidence/chainsafe.json`, `evidence/grpcweb-*.json`.

## H3. Transparent address history

**Result: PASS.** For `t1SmWZNNQBAAKCz45GwLbwhboGYNrHVpVJv` CipherScan reported `txCount: 4` and ChainSafe streamed 4 transactions. For a freshly made address with a random hash, CipherScan reported `txCount: 0` (with a note that there is no history yet) and ChainSafe returned zero messages with `grpc-status: 0`. Both were read by the real browser (one call each). Evidence: `evidence/cipherscan.json`, `evidence/chainsafe.json`, `evidence/browser-check.json`.

Caveats: CipherScan answers from its own index, which was 2 blocks behind zec.rocks when probed; lightwalletd's address call covers mined transactions only. Neither shows a transaction that is still in the mempool.

The 3xpl sandbox reported 3 events for the used address against 4 transactions elsewhere, and did not have the recent transactions. Do not use it for this.

## H4. Limits and terms

| Source | Limit found | Terms | Verdict |
|---|---|---|---|
| CipherScan / ZecBlock | 600 requests per 60 s (`ratelimit-policy: 600;w=60` in live answers; [README](https://github.com/Kenbak/cipherscan)). Honor `Retry-After` on 429 | [API docs](https://zecblock.com/docs) (source: `app/docs/page.tsx`): public reads need no key or account. [Terms](https://zecblock.com/terms) section 5: do not abuse the API, for example with excessive automated requests. The server code allows reads from any website (`server/api/cors-policy.js`) | PASS |
| ChainSafe proxy | None documented | None for the proxy. The [WebZjs README](https://github.com/ChainSafe/WebZjs) says ChainSafe currently hosts it. The [site terms](https://chainsafe.io/terms-of-service) cover chainsafe.io and do not mention it | BLOCKED: no stated permission and no stated ban. It can change or stop without notice |
| Tatum, no key | Not found in Tatum's documentation. Third parties report 5 requests a minute per address (not confirmed) | [Terms](https://tatum.io/terms-of-use): access is by API key; apps for end clients need a paid plan; free use is not for commercial purposes. The [Zcash RPC page](https://docs.tatum.io/reference/rpc-zcash) shows the key header | FAIL: it works without a key, but nothing permits relying on that |
| 3xpl public sandbox | Rate limited with no uptime promise ([page](https://3xpl.com/data/json-api)); header `x-ratelimit-limit: 30`; quick successive calls got 429 in the first run (the paced rerun replaced that evidence file) | The terms page answered 429 and was not read | FAIL for a product |

Terms were read through a summarising fetch tool and from the CipherScan source; a person should read the linked pages before launch.

## Sources tried

| Source | CORS | v4 / v5 / v6 | Address | Outcome and reason |
|---|---|---|---|---|
| `api.zecblock.com` (CipherScan) | `*` | match / match / match | yes | Usable. Recommended |
| `zcash-mainnet.chainsafe.dev` (gRPC-web) | echoes origin | match / match / match | yes | Usable as a fallback; no documented limits or terms |
| `zcash-mainnet.gateway.tatum.io` | echoes origin | match / match / match | not tried | Works; terms do not support it |
| `sandbox-api.3xpl.com` | `*` | match / not found / `block: -1` | partial | Index behind: recent transactions missing or shown as unconfirmed about 500 blocks after mining. No raw bytes |
| `zec1.trezor.io` (Blockbook) | none | HTTP 403 | no | Cloudflare block page; the browser call failed |
| `zecblockexplorer.com` (Blockbook) | echoes origin | HTTP 403 | no | 403 from Node and from the browser |
| `mainnet.zcashexplorer.app` | - | no answer | no | Connection timed out; its API was not established |
| `zcash-rpc.publicnode.com` | none | HTTP 404 | no | No Zcash service at this host name (the name was a guess) |
| `zcash.drpc.org` | `*` | HTTP 400 | no | "Unknown network" (guessed host name) |
| `zec.nownodes.io` | echoes origin | HTTP 422 | no | Needs an API key: out of scope |
| GetBlock, Chainstack, QuickNode, 3xpl production | not probed | - | - | Need an account or key: out of scope |
| zec.rocks and regional hosts, Zaino, Cake Wallet (gRPC-web) | none | 404 / 503 / 415 | no | No gRPC-web |
| Blockchair (current source) | `*` | not requested | HTTP 430 | One address request: this machine is still blocked ("temporary blacklisted", evidence in `evidence/blockchair-address.json`). The browser app can read that error |

## Recommendation

### Second transaction source: CipherScan / ZecBlock

```
GET https://api.zecblock.com/v1/transactions/<txid>/verbose
```

Read `data.hex` (give it to `parseTransparentPrefix` for version, input count and outputs), `data.decoded.height`, `data.decoded.in_active_chain` (require `true`), `data.decoded.blocktime`, and check `data.decoded.txid` equals the id asked for. Treat a missing height, any non-200 answer or another shape as `unavailable`. One request, about 57 KB for the v6 test transaction. It is run by a different operator than Blockchair and its server code reads from a Zebra node (which node the hosted service uses cannot be checked from outside).

**When Blockchair is blocked** (as it was today), use ChainSafe as the other source, so that the pair is CipherScan plus ChainSafe:

```
POST https://zcash-mainnet.chainsafe.dev/cash.z.wallet.sdk.rpc.CompactTxStreamer/GetTransaction
content-type: application/grpc-web+proto
x-grpc-web: 1
body: 0x00, 4-byte big-endian length, TxFilter { hash (field 3) = txid bytes reversed }
```

Read the data frame (flag `0x00`): `RawTransaction.data` (field 1, parse as above) and `.height` (field 2; 0 means unmined, 2^64-1 means off the main chain). Require `grpc-status` 0, found in the trailer frame (flag `0x80`) or in the response header. No block time here; it needs `GetBlock`, which was not probed through this proxy.

If neither a second source answers, the honest fallback is what the spec already says: `zcash-b` is `unavailable` and the receipt is not reported as verified.

### Address history: CipherScan, with ChainSafe as the second opinion

```
GET https://api.zecblock.com/v1/addresses/<t-address>
```

Read `data.txCount` and `meta.indexedHeight`.

- `txCount > 0`: has history.
- `txCount === 0` on HTTP 200 with a recent `meta.indexedHeight`: no history seen.
- anything else: could not check.

Fallback: `POST .../CompactTxStreamer/GetTaddressTxids` with `TransparentAddressBlockFilter { address (1), range (2) { start (1) { height (1) = 1 }, end (2) { height (1) = tip } } }`, tip from `GetLightdInfo.blockHeight` (field 7). One or more data frames: has history. Zero data frames with `grpc-status` 0: no history seen. It streams every full transaction, so stop reading after the first frame.

Looking up the address tells that service which address this visitor is about to use, together with the visitor's network address. The page should say which service it asks.

### Sentence for the receipt page

> Zcash details on this page come from {source A} and {source B}, public services run by others; the page compared their answers and did not check the Zcash chain itself.

Name the two that answered, for example "Blockchair" and "ZecBlock", or "ZecBlock" and "a ChainSafe-hosted lightwalletd proxy". With only one answer: "Only {source} answered, so the Zcash payment is not confirmed by a second source."

## Fixtures

- `fixtures/<cipherscan|tatum>-tx-<v4|v5|v6>.json`: `{ source, url, method, at, status, body }`, `body` is the parsed JSON answer.
- `fixtures/chainsafe-tx-<v4|v5|v6>.json`: the same with `requestBase64` and `bodyBase64` (raw gRPC-web frames).
- `fixtures/cipherscan-address-<used|unused>.json`, `fixtures/chainsafe-address-<used|unused>.json`.
- Tatum fixtures are recorded for comparison; the terms row above applies before using Tatum in the product.
- There is no Blockchair fixture: the request was refused.

## Request counts in this spike

ChainSafe 12, Blockchair 1, `api.zecblock.com` about 14 and `api.mainnet.cipherscan.app` 1 (limit 600 a minute), Tatum about 8, **3xpl sandbox about 18**, which is over the 12 per host this spike allowed itself (some were answered 429). The other hosts got fewer than 6.
