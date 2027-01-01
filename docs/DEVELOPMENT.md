# Development

How to build, run, test and publish Payee Only.

## What you need

| | Version | For |
|---|---|---|
| Node | 24.2 or newer | Everything in TypeScript |
| pnpm | 10 | The workspace. `npm install -g pnpm@10` |
| Foundry | A recent stable one | Contracts, fork tests, the rehearsal of the example sale |
| Google Chrome | Any current one | The browser drives |

## First build

`core`, `session` and `checkout` are used through their built files, so they come first. The last two are built from `core`.

```sh
pnpm install
pnpm --filter @zecpay/core build
pnpm --filter @payeeonly/session build
pnpm --filter @payeeonly/checkout build
```

After a change in one of them, build it again before you look at the app.

## The web app

| Command | Does |
|---|---|
| `pnpm --filter @payeeonly/web dev` | Development server, <http://localhost:5175> |
| `pnpm --filter @payeeonly/web build` | Production build into `apps/web/dist`, checked against 17 rules |
| `pnpm --filter @payeeonly/web start` | Serves `dist` with the headers of the public site, <http://localhost:5175> |

`dev` and `start` use the same port, so run one at a time. The development server has three pages more: `/_kit` shows every part of the interface, `/_states` every state of every page, and `/_ground` is a bench for the shared hooks.

`/demo/new` starts the simulation. **`/new`, `/pay`, `/requests` and `/r` are the real thing, also on your computer:** they talk to mainnet, and a payment there is a real payment.

## The payment button for shops

`packages/checkout` makes the two files that a shop copies, `dist/payee-only-server.js` and `dist/payee-only-button.js`. Its build ends with a check: no import, no host that is not on its list, the button at most 5000 bytes in gzip, and the same bytes when it is built a second time. How to use them: [CHECKOUT.md](CHECKOUT.md).

After a change in `core`, build `core` first and then `checkout`: the server file holds a copy of it.

## Settings

The web app has none. It reads no environment variables, and the addresses of the contracts come from [contracts/deployments/](../contracts/deployments/56.json) at build time. The build stops if the files there disagree.

| Variable | Used by | Default |
|---|---|---|
| `PAYEE` | The example shop. The address that gets paid | None, required |
| `PAY_ORIGIN` | The example shop. The site that opens the links | `http://localhost:5175` |
| `RPC_URL` | The example shop. One node that it believes alone | None: public nodes, and two operators have to agree |
| `PORT` | The example shop | `5180` |
| `ORDERS_FILE` | The example shop: where it keeps orders | [Its readme](../examples/storefront/README.md) |
| `SKIP_FORK=1` | `forge test`: leave out the tests that need the network | Off |
| `LIVE=1`, `LIVE_BLOCKCHAIR=1` | The library's tests: also ask the real services, reading only | Off |
| `ANVIL_RPC` | The library's tests: a local chain, started with `anvil --chain-id 56` after `forge build` | Off |

Some review tests have a switch of their own, named at the head of the file. In PowerShell a variable is set first: `$env:NAME="value"`.

None of them is a secret. The project needs no key anywhere.

## Tests

```sh
pnpm --filter @zecpay/core test
pnpm --filter @payeeonly/session test
pnpm --filter @payeeonly/checkout test
pnpm --filter @payeeonly/example-storefront test
pnpm --filter @payeeonly/web test
pnpm --filter @payeeonly/verify test
pnpm typecheck
```

```sh
cd contracts
npm ci
forge test
```

`forge test` uses a fork of BNB Chain mainnet; `SKIP_FORK=1 forge test` needs no network. The example sale has Foundry tests of its own: after `npm ci` in `contracts/`, run `forge test` in `examples/locked-sale/`.

`pnpm test` runs all TypeScript tests, several packages at a time. For one after the other: `pnpm -r --workspace-concurrency=1 test`. The Foundry tests are not part of it.

The browser drives open the built app in Chrome and use it like a person. They print what went wrong, or that all is well:

```sh
cd apps/web
npx tsx drives/flow.ts tour 1440 390 --dist
npx tsx drives/flow.ts keys 1440 --dist
```

`tour` goes from the first page to a refused cheat, on a desktop and on a phone. `keys` does the same with the keyboard alone.
The head of each file in `apps/web/drives/` lists its parts.

The button has a drive of its own, over the example shop and a made-up chain: `pnpm --filter @payeeonly/example-storefront drive`. Add a folder, and it puts pictures there.

## Publish the web app

A host only has to serve files and send the headers in `dist/_headers`. For Vercel, which reads another format, a script packs both:

```sh
cd apps/web
npx tsx scripts/vercel.ts <empty folder outside the repository>
```

The public repository goes first and the site second: `/shops` leads to `docs/CHECKOUT.md` and `examples/storefront` on its main branch. Ask for both addresses once before you deploy.

Then, in that folder, `vercel deploy --prebuilt --prod`. Afterwards compare the public site with the build:

```sh
npx tsx scripts/check-live.ts https://payeeonly.xyz
```

## Deploy the contracts

They are deployed, and the app needs no second factory. How the address was predicted, the deployment made and the code compared: [contracts/README.md](../contracts/README.md).

## Draw the pictures

The diagrams are drawn by a small program: [docs/diagrams/](diagrams/README.md).

## Rules for a change

1. **A test first.** It fails without your change.
2. **The privacy sentence is fixed**, word for word. A test compares the terms page with [TERMS.md](TERMS.md), and the web build refuses a list of words that promise too much.
3. **Never ask the wallet twice** for one payment. The rules that keep this true are in [SESSION.md](SESSION.md#2-rules-that-never-bend).
4. **Nothing from a link or a service is trusted.** Addresses come from the pinned deployment, text goes through `remoteText`.
5. **Name what is simulated.** No simulated number may look like a real one.
6. **No secrets, no stored answers of the route.** Its terms forbid keeping them for more than 24 hours.

## Where to read on

| | |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | The parts and why |
| [SPEC.md](SPEC.md) | Every rule of terms, contracts, payment and verification |
| [SESSION.md](SESSION.md) | The session package: states, limits, stored data |
| [WEB.md](WEB.md) | The web app: every state, the simulation, budgets, the host |
| [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) | How it looks and moves: grounds, colours, type, motion, parts |
| [DESIGN_INTELLIGENCE.md](DESIGN_INTELLIGENCE.md) | What was read and tried for that, and what came of it |
| [QA_REPORT.md](QA_REPORT.md) | How the web app was tested, with every result |
| [API.md](API.md) | Use from code |
| [CHECKOUT.md](CHECKOUT.md) | The payment button for shops |
