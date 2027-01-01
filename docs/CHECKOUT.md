# The payment button for shops

Two files and no account. Your server makes the request and reads the contract; the button in your page opens it and shows what became of it. Your buyer pays from shielded ZEC, and you get USDT on BNB Chain.

- [Put it in](#put-it-in)
- [Ship on the server's read](#ship-on-the-servers-read)
- [Somebody has to settle](#somebody-has-to-settle)
- [The server file](#the-server-file)
- [The button](#the-button)
- [Why it is built this way](#why-it-is-built-this-way)
- [Limits](#limits)

No server? Make a request by hand at [payeeonly.vercel.app/new](https://payeeonly.vercel.app/new) and send its link.

## Put it in

You need a server that runs JavaScript (Node 24, or another runtime with `fetch` and Web Crypto) and an address on BNB Chain that is yours.

**1. Copy two files.** Both are whole: no package, no import.

```sh
curl -O https://payeeonly.vercel.app/checkout/payee-only-server.js
curl -O https://payeeonly.vercel.app/checkout/payee-only-button.js
sha256sum payee-only-*.js
```

[payeeonly.vercel.app/shops](https://payeeonly.vercel.app/shops) names the two checksums. `payee-only-server.js` goes beside your server code, `payee-only-button.js` to the files that your site serves. Both are ES modules: Node reads them and the code that imports them when your `package.json` says `"type": "module"` (`npm pkg set type=module`).

Or build them yourself, and get the same bytes. In a copy of this repository:

```sh
pnpm install
pnpm --filter @zecpay/core build
pnpm --filter @payeeonly/checkout build
```

They are in `packages/checkout/dist`, with a `.d.ts` file each for TypeScript.

**2. Make the request on your server, and store it before you show its link.** The price comes from your own list, and the payee from your own settings.

```js
import { createPayment, readPayment } from './payee-only-server.js';

const { link, payment } = createPayment({ payee: process.env.PAYEE, amount: '48.50', reference: 'Order 1007' });
```

`payment` is plain JSON. Keep all of it with the order: without it nobody can settle the money that was sent.

**3. Put the button around the link, and give it an address of your own that tells the state.** In the page of the order:

```html
<payee-only status="/orders/8f…/status">
  <a href="https://payeeonly.vercel.app/pay#v1…">Pay from shielded ZEC</a>
</payee-only>
<script type="module" src="/payee-only-button.js"></script>
```

And on your server, for that address:

```js
const { state, expired } = await readPayment(order.payment);
if (state === 'paid' || state === 'overpaid') shipOnce(order);
res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
res.end(JSON.stringify({ state, expired }));
```

Show the link only while the order can be paid. Without a script the link stands there alone and still works, so an order that has been paid must not have one.

### All of it in one small server

Save it as `shop.js` beside the two files and start it with `PAYEE=<your checksummed address> node shop.js`.

```js
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { createPayment, readPayment } from './payee-only-server.js';

const orders = new Map(existsSync('orders.json') ? JSON.parse(readFileSync('orders.json', 'utf8')) : []);
const save = () => {
  writeFileSync('orders.tmp', JSON.stringify([...orders]));
  renameSync('orders.tmp', 'orders.json');
};
createPayment({ payee: process.env.PAYEE, amount: '48.50' }); // stops here when PAYEE is missing or wrong

async function check(order) {
  const { state, expired, reason } = await readPayment(order.payment);
  if (reason) console.error(reason);
  if ((state === 'paid' || state === 'overpaid') && !order.shippedAt) {
    order.shippedAt = new Date().toISOString();
    try {
      save(); // then hand the goods over, once
    } catch (e) {
      delete order.shippedAt;
      throw e;
    }
  }
  return { state: order.shippedAt && state !== 'overpaid' ? 'paid' : state, expired };
}

async function answer(req, send) {
  const [, id, isStatus] = /^\/orders\/([\w-]{36})(\/status)?$/.exec(req.url) ?? [];
  const order = orders.get(id);

  if (req.url === '/payee-only-button.js') return send(200, 'text/javascript', readFileSync('payee-only-button.js'));
  if (req.url === '/') return send(200, 'text/html', '<form method="post" action="/orders"><button>Order a lamp, 48.50 USDT</button></form>');
  if (req.url === '/orders' && req.method === 'POST') {
    const id = randomUUID(); // it is all that protects the page of an order
    orders.set(id, createPayment({ payee: process.env.PAYEE, amount: '48.50', reference: `Order ${1007 + orders.size}` }));
    save(); // first stored, then shown
    return send(303, 'text/plain', '', { location: `/orders/${id}` });
  }
  if (!order) return send(404, 'text/plain', 'Not found');

  const { state, expired } = await check(order);
  if (isStatus) return send(200, 'application/json', JSON.stringify({ state, expired }), { 'cache-control': 'no-store' });
  const button = `<payee-only status="/orders/${id}/status"><a href="${order.link}">Pay from shielded ZEC</a></payee-only><script type="module" src="/payee-only-button.js"></script>`;
  send(200, 'text/html', `<h1>${order.payment.reference}</h1>${state === 'open' && !expired ? button : `<p>State: ${state}</p>`}`, { 'cache-control': 'no-store' });
}

createServer((req, res) => {
  const send = (status, type, body, headers) => res.writeHead(status, { 'content-type': type, ...headers }).end(body);
  answer(req, send).catch((e) => {
    console.error(e);
    if (!res.headersSent) send(500, 'text/plain', 'Something failed');
  });
}).listen(5180, '127.0.0.1');

// A buyer can pay and close the page. So the shop looks at its orders itself, also for a week after their time is over.
for (;;) {
  await sleep(60_000);
  for (const order of orders.values()) {
    if (order.shippedAt || Date.now() / 1000 > order.payment.expiry + 7 * 86400) continue;
    const { state } = await check(order).catch((e) => (console.error(e), {}));
    if (state === 'arrived') console.log(`${order.payment.reference} has arrived: settle it`);
  }
}
```

A shop with more care, and with a look: [examples/storefront](../examples/storefront/README.md). It checks where a form comes from, limits what it reads, has a strict content security policy, and does not ship by itself when the money comes more than a day late.

## Ship on the server's read

Hand the goods over when `readPayment` on your server says `paid` or `overpaid`, and on nothing else: not because the button says so, a buyer came back, or a transfer was seen.

| `state` | What it means | What you do | What the button shows |
|---|---|---|---|
| `open` | Nothing has come | Wait | The press to pay. After it: the payment page is open, with a quiet way to open it again |
| `open`, and `expired` is true | Nothing has come, and the time is over | Offer a new order. Money that comes now still goes to you | The time to pay is over |
| `part` | Less than the amount has come | Talk to the buyer. The pay link asks for the full amount | Only a part has come |
| `arrived` | The full amount waits at the address of the request | [Settle it](#somebody-has-to-settle) | The money has arrived |
| `paid` | Settled: you have the amount | Ship, once | Paid |
| `overpaid` | Settled: you have more than the amount | Ship, once. Whether you pay the rest back is your business | Paid, and more than the amount |
| `unread` | The nodes gave no answer to rely on. Never "not paid" | Ask again later. `reason` is for your log | The shop could not read the payment |

The state is read at a final block of BNB Chain, from nodes of two operators that have to agree. `expired` is a second fact beside it: the contract takes money at any time, so an order can be `paid` and expired. Decide how late is too late for your prices.

**Look at your orders yourself.** Nobody sends you a message, and the button asks only while a buyer has the page open. Who pays and closes the page is seen when your server reads the order the next time. So read every order that is not finished on a timer, once a minute for example, and for some days after it has expired: money can still come. That is also how you learn that an order is `arrived` and has to be settled.

Mark an order as shipped in the same step in which you look whether it was: two visitors can ask at the same moment. From then on your own mark is the answer, and not another read.

## Somebody has to settle

Money that has arrived is not yet yours. One transaction moves it to you and writes the record. Anybody can send it and pays its gas in BNB; the money can only go to the payee. Two ways:

- **By hand.** Open [your requests](https://payeeonly.vercel.app/requests), add the link of the order, connect a wallet and press Settle. Up to 50 in one transaction.
- **From code.** `settleCall(payment)` gives `{ chainId, to, data }`. Send it with any wallet library on chain 56, without value, and for an order that is `arrived` or `part`: it fails when nothing waits. Do it on another machine than the shop, so that the server of the shop needs no key.

## The server file

```js
import { createPayment, payLink, readPayment, settleCall } from './payee-only-server.js';
```

| Function | |
|---|---|
| `createPayment({ payee, amount, reference?, expiresIn?, payOrigin?, now? })` | `{ link, payment }`. `amount` is decimal text in USDT with at most 18 decimals; a number is refused. `expiresIn` is in seconds, from 3600 to 7776000, and 24 hours without it. `reference` has at most 140 bytes: an order number, and nothing about the buyer |
| `payLink(payment, { payOrigin? })` | The link of a stored payment, the same one every time |
| `readPayment(payment, options?)` | `{ state, expired, settled, waiting, missing, block, nodes, reason }`. The three amounts are decimal text, or `null` when unread. `block` is the final block it was read at, `nodes` the operators who answered |
| `settleCall(payment)` | `{ chainId, to, data }`. `to` and `data` begin with `0x`, as wallet libraries such as viem want them |

All of them throw for a payment that is not one, such as one with an empty amount. `readPayment` does not throw when the network fails: the state is `unread`.

Options of `readPayment`:

| | |
|---|---|
| `nodes` | `[{ operator, urls }]`, or `{ operator, request }` with a function of your own that takes `{ method, params }`. Two operators have to agree. Name exactly one node, and its word alone counts: do that only with one that you run. Without it: public nodes of four operators |
| `timeLimit` | Milliseconds until the state is `unread`; 15000 without it |
| `freshFor` | Milliseconds for which an answer is used again; 4000 without it |
| `now` | The clock, in milliseconds |

**Its memory.** The button asks every few seconds, and an order can be open in many windows. So an answer is used again for 4 seconds, everybody who asks in the meantime waits for the same question, and at most 8 orders are read at a time. 100 more wait in line; above that the state is `unread` at once. This is in the file and not left to you, because every shop needs it and an old answer does no harm: what was settled stays settled. With `options`, make the object once and pass the same one each time; the memory belongs to it.

It also remembers what it has learned. An operator that fails or is slow is asked last for five minutes, so one bad node does not stop your shop. And a payment never goes back: when a node lags behind, you get what was already known.

## The button

| | |
|---|---|
| `status` | The address on your own site that answers `{ "state": "…", "expired": true or false }` with the two values of `readPayment`. Another site is never asked, and anything else in the answer counts as `unread` |
| `check` | In its place, a function of your page that returns the same: `element.check = async (signal) => ({ state, expired })` |
| `texts` | Sentences of your own: `element.texts = { paid: 'Merci.' }` |
| `text-…` | The same as attributes: `text-paid="Merci."` |
| `lang` | The language of your sentences. The time is written in its form |
| `refresh()` | Asks now, for a page that has learned in another way that something has come |
| `hidden` | Hides it, as with any element |
| `state` | What the button shows now: `checking`, `ready`, `opened`, `expired`, `unreachable`, or a state of the table above |

It asks when it appears, and then every minute: the same order can be paid in another window. After a press, or while something is under way, it asks every 5 seconds at first and more slowly later. It asks only while the page is seen, at once when the buyer comes back to it, and when the time to pay is over. It ends when the order is paid. After three hours it stops and offers **Check again**.

A way to pay is there only while the last answer was `open` and not expired. When your server does not answer, or cannot read, the button takes it away: whatever is sent a second time would go to you.

The event `payeeonly:state` tells your page of each change. It is for the eyes only, such as a line of thanks. Anybody can change what a page shows: ship on the server.

```js
document.addEventListener('payeeonly:state', (e) => console.log(e.detail.state, e.detail.expired));
```

**React.** Use `status`, which works in every case. On a page that a server has rendered, React 19 does not hand a function to an element like this one: set `check` through a ref, and listen to the event on `document`. TypeScript learns the name of the element from you:

```tsx
import type { DetailedHTMLProps, HTMLAttributes } from 'react';
import type { PayeeOnlyElement } from './payee-only-button.js';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'payee-only': DetailedHTMLProps<HTMLAttributes<PayeeOnlyElement>, PayeeOnlyElement> & { status?: string };
    }
  }
}
```

**Sentences.** The names, each with the English text: `pay` (the words of your link), `amount` ("{amount} USDT"), `before` ("Pay before {time}"), `checking`, `ready`, `opened`, `reopen`, `part`, `arrived`, `paid`, `overpaid`, `expired`, `unread`, `unreachable`, `again`, `stopped`. Those that name a state have a second sentence: `opened-more`, `part-more` and so on. Keep "do not pay again" in yours.

**Look.** It takes the font, the size and the colour of the text from your page. Four properties change the rest. When you change one of the two colours, change both and check the contrast.

```css
payee-only {
  --payee-only-background: #efdb8a;
  --payee-only-ink: #0b0b09;
  --payee-only-radius: .5em;
  --payee-only-font: inherit;
}
```

**Content security policy.** `script-src 'self'; connect-src 'self'` is enough. It needs no `unsafe-inline`, and it works under `require-trusted-types-for 'script'`.

## Why it is built this way

- **No price and no payee in the page.** Whoever opens a page can change its scripts. And a request that was made in a visitor's browser can be lost with that browser; then nobody can settle the money that was sent to it. So the button makes no request, and there is no form of it that takes an amount.
- **You copy the files.** Nothing is loaded from our site at run time. Who can change a script on a checkout page can change the price it shows and the link behind it. That should be you alone.
- **No key and no message to you.** There is nothing to steal from your server, and nobody can send it a false "paid". It asks the contract.
- **The button decides nothing.** It opens the payment page in a new tab, asks your server, and shows the answer. It keeps nothing in the browser.

Both files are the same bytes each time they are built from the same sources, so you can compare yours with the checksums on [payeeonly.vercel.app/shops](https://payeeonly.vercel.app/shops). The build fails when one of them has an import, names a host that it must not have, or when the button is over 5 kB (gzip).

## Limits

- The contract is tested and not audited.
- The pay page takes up to 500 USDT, and `createPayment` refuses more. Below about 1.50 USDT the route may refuse a payment.
- USDT on BNB Chain only. Money that is sent to the address of a request on another network is lost.
- The buyer needs [Noir Wallet](https://chromewebstore.google.com/detail/noir-wallet/mfoghjbpfanobmnoemoepenjjcmfpmdn) in desktop Chrome, or [another Zcash wallet](USER_GUIDE.md#from-another-zcash-wallet) that can pay an exact amount of USDT.
- The payment is public: amount, time and payee. The reference is in the link only, but everybody who has the link reads it.
- Refunds, partial payments and second payments are between you and your buyer. The contract pays nobody but the payee.
- Limit how many orders one visitor can make. Without that, one visitor with hundreds of them can take the reading away from everybody else: their orders are then `unread`.
