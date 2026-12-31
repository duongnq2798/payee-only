import { C, Picture } from './kit.js';

export default () => {
  const p = new Picture({
    slug: 'receipt-checks', w: 1200, h: 800, title: 'What a receipt is checked against',
    lead: 'The link holds the terms, the one-time address and the Zcash transaction. The reader’s own device compares the answers.',
    desc: 'Six checks. The terms and the address are recomputed on the device. The public record of the route has to name this deposit, this address and this amount. ZecBlock, Blockchair and ChainSafe are asked about the Zcash transaction; two independent ones have to agree. Public nodes of BNB Chain show that the USDT arrived in full before the expiry and that the contract has recorded the settlement. The result is one of nine verdicts.',
  });
  const Y = (i) => 162 + i * 92;
  p.text(60, 144, 'Who is asked', { size: 15, fill: C.ink2 });
  p.text(400, 144, 'What has to be true', { size: 15, fill: C.ink2 });
  p.text(890, 144, 'Nine verdicts', { size: 15, fill: C.ink2 });
  const checks = [
    ['Terms and address', 'Recomputed. The link is not believed'],
    ['The route’s record', 'Names this deposit, this address, this amount'],
    ['First Zcash source', 'Mined, nothing transparent went in, right address'],
    ['Second Zcash source', 'An independent service reports the same'],
    ['USDT arrived', 'In full, and before the expiry'],
    ['Settled to the payee', 'The record of the contract says so'],
  ];
  checks.forEach(([name, what], i) => {
    p.box(name, 400, Y(i), 400, 76, name, [what]);
    p.text(776, Y(i) + 27, String(i + 1), { size: 15, fill: C.ink2, anchor: 'end' });
  });
  p.box('device', 60, Y(0), 260, 76, 'This device', ['Nothing is asked'], { kind: 'ours' });
  p.box('zcash', 60, Y(2), 260, 168, 'Zcash, three services', ['ZecBlock', 'Blockchair', 'ChainSafe, lightwalletd'], { kind: 'theirs' });
  p.box('route', 60, Y(1), 260, 76, 'Status of the route', ['NEAR Intents, 1Click'], { kind: 'theirs' });
  p.box('bnb', 60, Y(4), 260, 168, 'BNB Chain', ['Six public nodes. The', 'answers of two operators', 'are compared'], { kind: 'theirs' });
  checks.forEach(([name], i) => p.run([[400, Y(i) + 38], [320, Y(i) + 38]], { kind: 'read', from: name, to: ['device', 'route', 'zcash', 'zcash', 'bnb', 'bnb'][i] }));
  p.box('best', 890, Y(0), 250, 110, 'Paid on time', ['From shielded funds.', 'All six pass'], { kind: 'gold' });
  p.box('one', 890, Y(0) + 126, 250, 92, 'Paid, one source', ['The same, but only one', 'Zcash service answered']);
  p.box('other', 890, Y(0) + 234, 250, 92, 'Another end', ['Late, in part, refunded,', 'or transparent funds']);
  p.box('wait', 890, Y(0) + 342, 250, 92, 'Not final yet', ['Under way, or waits', 'to be settled']);
  p.box('no', 890, Y(0) + 450, 250, 92, 'Not verifiable', ['Something contradicts, or', 'could not be read']);
  p.raw(`<path d="M812 ${Y(0)}q12 0 12 12V${Y(5) + 64}q0 12 -12 12" fill="none" stroke="${C.ink}" stroke-width="1.75"/>`, 'lines');
  p.run([[824, Y(0) + 55], [890, Y(0) + 55]], { from: null, to: 'best' });
  p.legend([['read', 'Reading only'], ['ours', 'Our code, on the reader’s device'], ['theirs', 'Public services, used as they are']], 758);
  return p;
};
