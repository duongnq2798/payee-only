import { C, Picture } from './kit.js';

export default () => {
  const p = new Picture({
    slug: 'user-flow', w: 1200, h: 830, title: 'One request, three people',
    lead: 'The payee asks, the payer approves once, anyone can check. The gold line is public, and so is the payer’s refund address.',
    desc: 'The payee fixes amount, wallet and expiry and sends the link. The payer opens it, connects Noir Wallet, sees the price and what becomes public, and approves one payment. From then on the payment is public: sent on Zcash, converted by the route, arrived at the address of the request, settled to the payee. Whoever gets the receipt link from the payer can open it, run six checks and read one verdict.',
  });
  const lane = (y, name, who) => {
    p.zone(name, 40, y, 1120, 140, null);
    p.text(60, y + 38, name, { size: 20, weight: 500 });
    p.text(60, y + 62, who, { size: 14.5, fill: C.ink2 });
  };
  lane(124, 'Payee', 'wants 48.50 USDT');
  lane(280, 'Payer', 'holds shielded ZEC');
  lane(436, 'Public', 'everyone can see it');
  lane(592, 'Anyone', 'needs no wallet');
  p.box('paid', 220, 148, 200, 92, 'Paid', ['Exact USDT in the', 'payee’s wallet'], { kind: 'gold' });
  p.box('ask', 460, 148, 200, 92, '1  Ask', ['Fix amount, wallet and', 'expiry. Send the link']);
  p.rows(700, 184, ['The address is made from the terms: one cent more is another', 'address. The link carries the terms, so no server keeps them.'], { size: 15, fill: C.ink2, lead: 23 });
  p.box('open', 460, 304, 200, 92, '2  Open the link', ['Connect Noir Wallet', 'in desktop Chrome']);
  p.box('price', 700, 304, 200, 92, '3  See the price', ['And what will be public,', 'before paying']);
  p.box('ok', 940, 304, 200, 92, '4  Approve once', ['In the wallet’s own', 'window']);
  p.box('sent', 940, 460, 200, 92, 'Sent on Zcash', ['From the shielded pool', 'to a one-time address'], { kind: 'theirs' });
  p.box('route', 700, 460, 200, 92, 'Converted', ['By the route, into', 'exact USDT'], { kind: 'theirs' });
  p.box('arrived', 460, 460, 200, 92, 'Arrived', ['At the address of this', 'request, on BNB Chain'], { kind: 'chain' });
  p.box('settled', 220, 460, 200, 92, '5  Settle', ['Anyone can press it.', 'Only the payee receives'], { kind: 'chain' });
  p.box('receipt', 460, 616, 200, 92, '6  Open the receipt', ['The payer passes on its', 'link. Any browser will do']);
  p.box('checks', 700, 616, 200, 92, 'Six checks', ['On public data, on the', 'reader’s own device']);
  p.box('verdict', 940, 616, 200, 92, 'One verdict', ['“Paid on time from', 'shielded funds”, if so']);
  p.run([[560, 240], [560, 304]], { label: 'link', at: [574, 277], anchor: 'start', from: 'ask', to: 'open' });
  p.run([[660, 350], [700, 350]], { from: 'open', to: 'price' });
  p.run([[900, 350], [940, 350]], { from: 'price', to: 'ok' });
  p.run([[1040, 396], [1040, 460]], { kind: 'public', from: 'ok', to: 'sent' });
  p.run([[940, 506], [900, 506]], { kind: 'public', from: 'sent', to: 'route' });
  p.run([[700, 506], [660, 506]], { kind: 'public', from: 'route', to: 'arrived' });
  p.run([[460, 506], [420, 506]], { kind: 'public', from: 'arrived', to: 'settled' });
  p.run([[320, 460], [320, 240]], { kind: 'public', from: 'settled', to: 'paid' });
  p.run([[800, 616], [800, 576]], { kind: 'read', from: 'checks', to: null });
  p.run([[660, 662], [700, 662]], { from: 'receipt', to: 'checks' });
  p.run([[900, 662], [940, 662]], { from: 'checks', to: 'verdict' });
  p.legend([['own', 'A step of a person'], ['public', 'The payment, seen by everyone'], ['read', 'Reading only'], ['theirs', 'Used as it is'], ['chain', 'Our contracts']], 786);
  return p;
};
