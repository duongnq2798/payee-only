# @payeeonly/session

Everything the web app decides, without its screens: create a request, pay it, settle it, check it. No framework. Every outside service stands behind a port, so the same code runs in the browser, in the labelled simulation and in the tests.

The rules, the states and the texts are in [docs/SESSION.md](../../docs/SESSION.md). Each rule has a test that carries its number.

```ts
import { createPaySession } from '@payeeonly/session'
import { payPorts } from '@payeeonly/session/browser/pay'           // all that a payment asks: this browser, BNB Chain, the route, Zcash, Noir Wallet
import { browserPorts } from '@payeeonly/session/browser'           // this browser and BNB Chain, for every other page
import { receiptPorts } from '@payeeonly/session/browser/receipt'   // the route, Zcash and several nodes of BNB Chain, for a receipt
import { finderPorts } from '@payeeonly/session/browser/find'       // the same and a public index, to look for a receipt after a press
import { createSimulation } from '@payeeonly/session/sim'           // nothing real, and every snapshot says so

const session = createPaySession({ link, deployment, ports: payPorts() })
```

A session has `getSnapshot()`, `subscribe()`, `start()`, `stop()` and its actions. A screen draws the snapshot and calls the actions. It holds no rule of its own.
