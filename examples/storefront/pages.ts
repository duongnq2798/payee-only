// What a visitor sees. Plain HTML, one style sheet, no script of its own: the only one is the file of the button.
import { createHash } from 'node:crypto';
import { PRODUCTS, type Checked } from './shop.ts';

const STYLE = `
:root{color-scheme:light dark;--ground:#f3f6f8;--sheet:#fff;--ink:#16304a;--soft:#4b6178;--line:#cfd9e1;--spot:#e0453a;--press:#16304a;--on-press:#fff}
@media (prefers-color-scheme:dark){:root{--ground:#0f1d2b;--sheet:#172a3b;--ink:#e9f0f5;--soft:#a5b8c8;--line:#2e4457;--spot:#ff7a6b;--press:#e9f0f5;--on-press:#0f1d2b}}
*{box-sizing:border-box}
body{margin:0;background:var(--ground);color:var(--ink);font:1rem/1.5 "Avenir Next","Segoe UI",system-ui,sans-serif;overflow-wrap:break-word}
header,main,footer{max-width:60rem;margin:0 auto;padding:0 1.25rem}
header{padding-block:1.5rem;font-weight:800;font-size:1.25rem;letter-spacing:-.02em}
header a{color:inherit;text-decoration:none}
footer{padding-block:2.5rem;color:var(--soft);font-size:.9375rem}
h1{margin:1.5rem 0 .5rem;font-size:clamp(2rem,1.4rem + 2.6vw,3.25rem);line-height:1.05;letter-spacing:-.035em;font-weight:800;text-wrap:balance}
h2{margin:0;font-size:1.25rem;line-height:1.3;letter-spacing:-.01em}
p{margin:.5rem 0}
.lead{max-width:38rem;color:var(--soft);font-size:1.125rem}
.notice{margin:0;padding:.75rem 1.25rem;background:var(--spot);color:#101820;font-weight:700;text-align:center}
.goods{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(17rem,100%),1fr));gap:1.25rem;margin:2rem 0 0}
.card{display:flex;flex-direction:column;background:var(--sheet);border:1px solid var(--line);border-radius:.25rem;overflow:hidden}
.card div{display:flex;flex-direction:column;flex:1;padding:1.25rem}
.card form{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.75rem;margin-top:auto;padding-top:1rem}
.price{font-weight:700;font-size:1.125rem}
.button,button{display:inline-flex;align-items:center;justify-content:center;min-height:2.75rem;padding:.5rem 1.5rem;border:0;border-radius:.25rem;background:var(--press);color:var(--on-press);font:inherit;font-weight:700;text-decoration:none;cursor:pointer}
a:focus-visible,button:focus-visible{outline:3px solid var(--spot);outline-offset:3px}
svg.art{display:block;width:100%;height:auto;background:#dbe8ee;color:#16304a}
@media (max-width:45rem){.order svg.art{height:8rem}}
.order{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(20rem,100%),1fr));gap:1.25rem;align-items:start;margin-top:2rem}
.pay{padding:1.5rem;background:var(--sheet);border:1px solid var(--line);border-radius:.25rem}
.pay h2{margin-bottom:1rem;padding-bottom:1rem;border-bottom:1px solid var(--line)}
.small{color:var(--soft);font-size:.9375rem}
`;
const STYLES = `'sha256-${createHash('sha256').update(STYLE).digest('base64')}'`;
/** No page runs a script but the one with the button, and that one runs only files of this shop and asks only this shop. */
export const policy = (withButton: boolean): string =>
  `default-src 'none'; style-src ${STYLES}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`
  + (withButton ? "; script-src 'self'; connect-src 'self'; require-trusted-types-for 'script'; trusted-types 'none'" : '');

const esc = (value: unknown): string => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const usdt = (amount: string): string => `${/\./.test(amount) ? amount : `${amount}.00`} USDT`;

const HERON = '<path d="M31 3c-5 0-8 3-8 7 0 5 5 7 5 13 0 5-5 7-11 10C10 36 5 41 3 49c8-5 15-6 21-9l-2 21h2.4l3-21.5c6-2 9-8 9-15.5 0-7-4.4-9-4.4-14 0-2 1-3 2-3l12 1.5z"/><path fill="#e0453a" d="M34 7l15 1.5L34 10zM7 45c5-7 12-7 19-12-3 6-10 10-19 12z"/>';
const ART: Record<string, string> = {
  stickers: [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => `<g transform="translate(${62 + (i % 3) * 100} ${18 + Math.floor(i / 3) * 70})"><rect x="-6" width="88" height="62" rx="10" fill="#fff"/><g transform="translate(${i % 2 ? 64 : 12} 4) scale(${i % 2 ? -0.88 : 0.88} .88)">${HERON}</g></g>`).join(''),
  shirt: `<path fill="#fff" d="M150 22l-58 24-26 52 34 18 10-16v118h180V100l10 16 34-18-26-52-58-24c-8 16-92 16-100 0z"/><g transform="translate(160 72) scale(1.9)">${HERON}</g>`,
};
const art = (product: string): string => `<svg class="art" viewBox="0 0 400 240" aria-hidden="true" fill="currentColor">${Object.hasOwn(ART, product) ? ART[product] : ''}</svg>`;

function page(title: string, notice: string | null, body: string, head = ''): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${head}`
    + `<title>${esc(title)}</title><style>${STYLE}</style></head><body>${notice ? `<p class="notice">${esc(notice)}</p>` : ''}`
    + `<header><a href="/">Heron Lane Press</a></header><main>${body}</main>`
    + '<footer>An example shop. It has no goods to send, but a payment for an order here is a real one.</footer></body></html>';
}

export const messagePage = (text: string): string => page(text, null, `<h1>${esc(text)}</h1><p><a class="button" href="/">To the shop</a></p>`);

export function homePage(notice: string | null): string {
  const cards = Object.entries(PRODUCTS).map(([key, p]) =>
    `<article class="card">${art(key)}<div><h2>${esc(p.name)}</h2><p class="small">${esc(p.about)}</p>`
    + `<form method="post" action="/orders"><span class="price">${esc(usdt(p.price))}</span><button name="product" value="${esc(key)}" aria-label="Order: ${esc(p.name.replace('Example: ', ''))}">Order</button></form></div></article>`);
  return page('Heron Lane Press, an example shop', notice,
    `<h1>Herons on paper and cotton</h1><p class="lead">An example shop with two things to order. You pay from shielded ZEC, and the shop gets USDT.</p><div class="goods">${cards.join('')}</div>`);
}

/** The words for an order that cannot be paid now, with or without a script. */
function words({ order, reading }: Checked): [string, string] {
  const { state, waiting, settled, missing } = reading;
  if (order.shippedAt) return ['Paid', `Marked as shipped: ${new Date(order.shippedAt).toUTCString()}`];
  if (state === 'paid' || state === 'overpaid') return ['Paid', 'We have seen it more than a day after the time to pay was over. The shop decides what to do.'];
  if (state === 'arrived') return ['The money has arrived', 'Do not pay again. It still has to be settled to the shop, and you have nothing to do for that.'];
  if (state === 'part') {
    return ['Only a part of the amount has come', `Missing: ${missing} USDT. Settled to the shop: ${settled} USDT. Waiting: ${waiting} USDT. The pay link asks for the full amount, so do not use it again. Ask the shop.`];
  }
  if (state !== 'open') return ['We could not read BNB Chain', 'If you have paid, wait. Do not pay again.'];
  return ['The time to pay is over', 'If you have paid, wait. If not, make a new order.'];
}

/** The button stands only on an order that can still be paid. Whatever is sent goes to the shop, so nobody should pay twice. */
export const canBePaid = (notice: string | null, { order, reading }: Checked): boolean => !notice && !order.shippedAt && reading.state === 'open' && !reading.expired;

const REFRESH = '<meta http-equiv="refresh" content="15">';

/** `notice` says why nobody should pay now, or is null. */
export function orderPage(notice: string | null, checked: Checked, link: string): string {
  const { id, product, payment } = checked.order;
  const open = canBePaid(notice, checked);
  const [title, text] = notice && checked.reading.state === 'open' ? ['Not paid', ''] : open ? ['', ''] : words(checked);
  // The salt is after the # of the link. A browser does not send that part to the server of the pay page.
  const panel = open
    ? `<h2>Payment</h2><payee-only status="/orders/${esc(id)}/status"><a class="button" rel="noreferrer" href="${esc(link)}">Pay from shielded ZEC</a></payee-only>`
      + `<noscript><p>Pay before ${esc(new Date(payment.expiry * 1000).toUTCString())}. If you have paid, wait. Do not pay twice. This page loads itself again.</p></noscript>`
      + '<script type="module" src="/payee-only-button.js"></script>'
    : `<h2>${esc(title)}</h2><p>${esc(text)}</p>`;
  return page(payment.reference, notice,
    `<h1>${esc(payment.reference)}</h1><p class="lead">Keep the address of this page. It is the only way back to your order.</p>`
    + `<div class="order"><section class="card">${art(product)}<div><h2>${esc(PRODUCTS[product]?.name ?? product)}</h2><p class="price">${esc(usdt(payment.amount))}</p>`
    + `<p class="small">We ship when the contract on BNB Chain says that we have been paid.</p></div></section><section class="pay">${panel}</section></div>`,
    // The button keeps itself up to date. Without a script, and for an order without a button, the page loads again.
    open ? `<noscript>${REFRESH}</noscript>` : REFRESH);
}
