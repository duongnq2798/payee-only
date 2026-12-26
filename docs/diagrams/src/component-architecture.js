import { C, Picture } from './kit.js';

export default () => {
  const p = new Picture({
    slug: 'component-architecture', w: 1200, h: 940, title: 'The modules',
    lead: 'A solid arrow means “imports”. The simulation takes the place of the outside world only: the rules stay the same code.',
    desc: 'apps/web and the example of a sale stand on packages/session. Its three parts pay, payee and receipt see the outside only through an interface named Ports, which src/browser fills with the real services and src/sim with a labelled simulation. The session, the example shop, the command for receipts and the engineering page stand on packages/core: terms and addresses, the client of the route, the readers of Zcash and BNB Chain, and the check of a receipt. Tests compare core with the two contracts through the ABI, the deployed addresses and shared test vectors.',
  });
  const w = 208;
  const top = [[40, 'Web app', 'Pages and simulation', 'apps/web'], [268, 'Example: a sale', 'An NFT for a payment', 'examples/locked-sale'], [496, 'Example: a shop', 'Orders paid by link', 'examples/storefront'], [724, 'Receipt command', 'For scripts, exit codes', 'packages/verify-cli'], [952, 'Engineering page', 'The first real payments', 'apps/gate']];
  for (const [x, name, what, path] of top) p.box(path, x, 130, w, 92, name, [what, `\`${path}`]);
  p.zone('session', 40, 286, 436, 330, 'The rules of the app');
  p.text(456, 316, 'packages/session', { size: 13.5, mono: true, fill: C.ink2, anchor: 'end' });
  p.box('payee', 60, 338, 124, 72, 'payee', ['ask, settle'], { size: 17 });
  p.box('pay', 196, 338, 124, 72, 'pay', ['one payment'], { size: 17 });
  p.box('receiptS', 332, 338, 124, 72, 'receipt', ['check again'], { size: 17 });
  p.box('ports', 60, 442, 396, 48, 'Ports: the only way to the outside', [], { kind: 'gold', size: 16, center: true });
  p.box('browser', 60, 522, 190, 76, 'src/browser', ['The real services'], { size: 16 });
  p.box('sim', 266, 522, 190, 76, 'src/sim', ['A labelled simulation'], { size: 16 });
  for (const x of [122, 258, 394]) p.run([[x, 410], [x, 442]], { kind: 'uses', from: 'logic', to: 'ports' });
  for (const x of [155, 361]) p.run([[x, 522], [x, 490]], { kind: 'uses', from: 'side', to: 'ports' });
  p.run([[144, 222], [144, 286]], { kind: 'uses', from: 'web', to: null });
  p.run([[372, 222], [372, 286]], { kind: 'uses', from: 'sale', to: null });
  p.zone('core', 40, 660, 1120, 142, 'The library');
  p.text(1140, 690, 'packages/core', { size: 13.5, mono: true, fill: C.ink2, anchor: 'end' });
  p.box('t', 60, 708, 255, 76, 'Terms and addresses', ['Links, ids, computed offline'], { size: 17 });
  p.box('r', 335, 708, 255, 76, 'Client of the route', ['Checks every quote'], { size: 17 });
  p.box('z', 610, 708, 255, 76, 'Readers', ['Zcash and BNB Chain'], { size: 17 });
  p.box('v', 885, 708, 255, 76, 'Check of a receipt', ['Six checks, nine verdicts'], { size: 17 });
  p.run([[258, 616], [258, 660]], { kind: 'uses', from: null, to: null });
  const long = [[600, ['asks for the address,', 'reads the record']], [828, ['calls the check']], [1056, ['drives one', 'payment']]];
  for (const [x, label] of long) p.run([[x, 222], [x, 660]], { kind: 'uses', label, at: [x + 14, 440], anchor: 'start', from: 'top', to: null });
  p.box('contracts', 40, 846, 760, 60, 'InvoiceFactory and InvoiceVault', [], { kind: 'chain' });
  p.text(780, 882, 'contracts/', { size: 13.5, mono: true, fill: C.ink2, anchor: 'end' });
  p.run([[420, 802], [420, 846]], { kind: 'read', from: null, to: 'contracts' });
  p.rows(828, 870, ['Compared by tests: ABI, addresses,', 'and ids from shared test vectors'], { size: 15, fill: C.ink2, lead: 22 });
  return p;
};
