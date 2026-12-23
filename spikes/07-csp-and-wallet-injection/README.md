# Spike 07: does a strict content security policy stop the wallet?

2026-12-23. Question from `docs/WEB.md` section 5: the web app wants a policy that lets nothing but its own files run. Could that policy stop Noir Wallet from reaching the page?

**Answer: no, for a wallet that is injected the way the public source of Noir Wallet 2.3.0 does it.** Its manifest declares two content scripts at `document_start`: a bridge in the isolated world, and the provider with `world: 'MAIN'` (`packages/extension/manifest.config.ts` at tag `v2.3.0`). Chrome places such scripts itself; no script element is added to the page.

## Method

`run.mjs` serves a page on `localhost` under three policies and opens it in Chromium with a probe extension (`extension/`, not a wallet) that is injected in the same two ways. The page asks the provider a question that travels page, bridge, page. Controls: an inline script of the page (a strict policy must stop it) and a write to `innerHTML` (trusted types must stop it).

```
node spikes/07-csp-and-wallet-injection/run.mjs
```

## Result (`result.json`, Chromium 161)

| | No policy | Strict policy, header and meta | The same and trusted types |
|---|---|---|---|
| Provider present when the first script of the page runs | yes | yes | yes |
| The provider answers | yes | yes | yes |
| Control: inline script of the page | runs | stopped | stopped |
| Control: page writes `innerHTML` | works | works | stopped |
| Older way: the extension adds a script element with its own address | runs | runs | runs |
| Older way: the extension adds an inline script | stopped | stopped | stopped |

The last row does not depend on our policy: Chrome stops it for every extension of manifest version 3.

## What follows

- The app ships the strict policy, with `require-trusted-types-for 'script'`.
- The provider is there before the first script of the page runs, so a page that finds none may wait for the event `noirwallet#initialized` briefly, but need not poll.

## Not covered

The real extension from the Chrome Web Store. It is looked at in the owner's connection test on the real page.
