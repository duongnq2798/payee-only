# @payeeonly/session

Everything the web app decides, without its screens: create a request, pay it, settle it, check it. No framework. Every outside service stands behind a port, so the same code runs in the browser, in the labelled simulation and in the tests.

The rules, the states and the texts are in [docs/SESSION.md](../../docs/SESSION.md). Each rule has a test that carries its number.

```ts
import { createPaySession } from '@payeeonly/session'
import { browserPorts } from '@payeeonly/session/browser'   // real services
import { createSimulation } from '@payeeonly/session/sim'   // nothing real, and every snapshot says so
```

A session has `getSnapshot()`, `subscribe()`, `start()`, `stop()` and its actions. A screen draws the snapshot and calls the actions. It holds no rule of its own.
