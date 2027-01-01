// The code on the page for shops. Every piece stands in docs/CHECKOUT.md in the same words, and a test compares them.

export const COPY_THEM = `curl -O https://payeeonly.vercel.app/checkout/payee-only-server.js
curl -O https://payeeonly.vercel.app/checkout/payee-only-button.js
sha256sum payee-only-*.js`;

export const ON_THE_SERVER = `import { createPayment, readPayment } from './payee-only-server.js';

const { link, payment } = createPayment({ payee: process.env.PAYEE, amount: '48.50', reference: 'Order 1007' });`;

export const IN_THE_PAGE = `<payee-only status="/orders/8f…/status">
  <a href="https://payeeonly.vercel.app/pay#v1…">Pay from shielded ZEC</a>
</payee-only>
<script type="module" src="/payee-only-button.js"></script>`;

/** What the address in `status` does. */
export const THE_ANSWER = `const { state, expired } = await readPayment(order.payment);
if (state === 'paid' || state === 'overpaid') shipOnce(order);
res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
res.end(JSON.stringify({ state, expired }));`;
