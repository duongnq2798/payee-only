import { C, Picture } from './kit.js';

export default () => {
  const p = new Picture({
    slug: 'sequence-diagram', w: 1200, h: 1306, title: 'One payment, step by step',
    lead: 'What the app does before it asks the wallet, and why a second payment for the same request is hard to make by mistake.',
    desc: 'The payer opens the pay link. The page reads the request on BNB Chain, connects Noir Wallet and asks the route for a price without obligation. After the press on Pay it asks for a real price, which carries a one-time Zcash address, checks price limits, the bridge and that the request is still unpaid, stores the attempt in the browser and reads it back, and only then asks the wallet, once. The payer approves in the wallet’s window. The wallet sends ZEC from the shielded pool and answers with a transaction id. The page follows the payment every 15 seconds. The route delivers exact USDT to the address of the request, and a call of settle, from the receipt or the list of requests, moves it to the payee.',
  });
  const X = { payer: 130, page: 390, noir: 640, route: 860, bnb: 1070 };
  const top = 124;
  const bottom = 1236;
  const head = (id, name, sub, kind) => p.box(id, X[id] - (id === 'page' ? 110 : 90), top, id === 'page' ? 220 : 180, 68, name, [sub], { kind, center: true, size: 17 });
  head('payer', 'Payer', 'a person', 'plain');
  head('page', 'Pay page', 'in the browser', 'ours');
  head('noir', 'Noir Wallet', 'the payer’s', 'theirs');
  head('route', 'Route', 'NEAR Intents', 'theirs');
  head('bnb', 'BNB Chain', 'our contracts', 'chain');
  for (const x of Object.values(X)) p.raw(`<path d="M${x} ${top + 68}V${bottom}" stroke="${C.line}" stroke-width="1.5"/>`, 'back');
  const msg = (y, a, b, label, kind = 'own', o = {}) => {
    const [x1, x2] = [X[a], X[b]];
    const s = Math.sign(x2 - x1);
    p.run([[x1 + s * 6, y], [x2 - s * 4, y]], { kind, from: null, to: null });
    // The words stand over the first gap between two lifelines, so that no lifeline runs through them.
    p.text(s > 0 ? x1 + 18 : x1 - 18, y - 9, label, { size: 14.5, fill: kind === 'public' ? C.gold : kind === 'read' ? C.ink2 : C.ink, anchor: s > 0 ? 'start' : 'end', ...o });
  };
  const own = (y, h, rows, name) => p.box(name, X.page - 120, y, 240, h, name, rows, { kind: 'ours', size: 16 });
  const part = (y, name) => {
    p.raw(`<path d="M40 ${y}H1160" stroke="${C.line}" stroke-width="1.25"/>`, 'back');
    p.text(X.payer + 18, y + 26, name, { size: 15, weight: 500, fill: C.ink2 });
  };
  msg(236, 'payer', 'page', 'Opens the pay link');
  msg(276, 'page', 'bnb', 'Is it still open?', 'read');
  msg(316, 'page', 'noir', 'Connect');
  msg(356, 'page', 'route', 'Price, without obligation', 'own');
  part(386, 'Before the wallet');
  msg(454, 'payer', 'page', 'Presses Pay');
  msg(494, 'page', 'route', 'Real price');
  msg(534, 'route', 'page', 'One-time Zcash address', 'own');
  own(558, 186, ['Asks again above 2%', 'more, refuses above 10%', 'Looks if the ZEC bridge runs', 'Reads again: still unpaid?', 'Writes the attempt down', 'and reads it back'], 'Checks first');
  p.rows(X.page + 150, 640, ['Only then is the wallet asked. If its answer stays unclear, this browser', 'locks the request until it is known what happened, or a wait is over.'], { size: 14.5, fill: C.ink2, lead: 22, ground: C.ground });
  part(770, 'The payment');
  msg(838, 'page', 'noir', 'Send ZEC, once');
  msg(878, 'payer', 'noir', 'Approves in the wallet’s window');
  msg(918, 'noir', 'route', 'ZEC over Zcash', 'public');
  msg(958, 'noir', 'page', 'Transaction id');
  msg(998, 'page', 'route', 'Status, every 15 s', 'read');
  msg(1038, 'route', 'bnb', 'Exact USDT', 'public');
  msg(1078, 'page', 'bnb', 'Has it arrived?', 'read');
  part(1108, 'Afterwards');
  own(1150, 68, ['Other pages of the app'], 'Receipt, or Your requests');
  p.text(X.page + 138, 1175, 'settle(terms), by the payee or anyone, in a BNB Chain wallet', { size: 14.5, ground: C.ground });
  p.run([[X.page + 120, 1184], [X.bnb - 4, 1184]], { from: 'Receipt, or Your requests', to: null });
  p.text(X.bnb - 18, 1212, 'USDT goes to the payee, and to nobody else', { size: 14.5, fill: C.gold, anchor: 'end', ground: C.ground });
  p.legend([['own', 'A call or its answer'], ['read', 'Reading only'], ['public', 'The money']], 1272);
  return p;
};
