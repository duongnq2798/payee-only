import { Picture } from './kit.js';

export default () => {
  const p = new Picture({
    slug: 'system-architecture', w: 1200, h: 990, title: 'The whole system',
    lead: 'Two parts are ours: static pages that run in the browser, and two small contracts. There is no server in between.',
    desc: 'The app runs in the browser. Its pages Pay, Receipt, New request and Your requests stand on the session package, which decides, and the core package, which computes and reads. The app asks Noir Wallet once per payment, asks a cross-chain route for a price and a status, and reads both chains and the state of the ZEC bridge from public services. The payment goes from Noir Wallet over Zcash and the route to the address of the request on BNB Chain. Anyone can call settle on the InvoiceFactory, which makes that address pay the payee.',
  });
  p.zone('app', 40, 124, 1120, 344, 'Payee Only, in the browser', { note: 'Static files. No server, no account, no key' });
  p.box('pay', 60, 174, 255, 84, 'Pay', ['The payer approves once']);
  p.box('receipt', 335, 174, 255, 84, 'Receipt', ['Anyone runs the six checks']);
  p.box('new', 610, 174, 255, 84, 'New request', ['The payee fixes the terms']);
  p.box('list', 885, 174, 255, 84, 'Your requests', ['The payee settles']);
  p.box('session', 60, 274, 1080, 78, 'What the app decides', ['Limits for the price, one payment and not two, what is stored in the browser before the wallet is asked'], { tag: 'packages/session' });
  p.box('core', 60, 368, 1080, 78, 'What the app knows', ['Terms and addresses, the client of the route, the readers of both chains, the six checks of a receipt'], { tag: 'packages/core' });

  p.box('noir', 60, 536, 230, 92, 'Noir Wallet', ['The payer’s wallet.', 'Holds the shielded ZEC'], { kind: 'theirs' });
  p.box('data', 480, 536, 370, 114, 'Public services', ['Zcash: ZecBlock, Blockchair, ChainSafe', 'BNB Chain: public nodes of four operators', 'NEAR: one node, to watch the ZEC bridge'], { kind: 'theirs' });
  p.box('evm', 910, 536, 230, 92, 'BNB Chain wallet', ['Anyone’s. Pays a small', 'network fee in BNB'], { kind: 'theirs' });
  p.run([[175, 468], [175, 536]], { label: 'asks once', at: [189, 508], anchor: 'start', from: null, to: 'noir' });
  p.run([[665, 468], [665, 536]], { kind: 'read', label: 'reads', at: [679, 508], anchor: 'start', from: null, to: 'data' });
  p.run([[1025, 468], [1025, 536]], { label: 'asks to sign', at: [1039, 508], anchor: 'start', from: null, to: 'evm' });

  p.zone('bnb', 600, 672, 560, 246, 'BNB Chain');
  p.box('factory', 880, 692, 260, 80, 'InvoiceFactory', ['Keeps the public record'], { kind: 'chain' });
  p.box('zcash', 60, 806, 230, 92, 'Zcash', ['From the shielded pool', 'to a one-time address'], { kind: 'theirs' });
  p.box('route', 340, 806, 220, 92, 'Cross-chain route', ['NEAR Intents: takes ZEC,', 'delivers exact USDT'], { kind: 'theirs' });
  p.box('vault', 620, 806, 240, 92, 'Address of the request', ['Computed from its terms.', 'Can pay only the payee'], { kind: 'chain' });
  p.box('payee', 920, 806, 220, 92, 'The payee', ['Exact USDT,', 'no Zcash software'], { kind: 'gold' });
  p.run([[400, 468], [400, 806]], { label: ['price,', 'status'], at: [414, 712], anchor: 'start', from: null, to: 'route' });
  p.run([[1025, 628], [1025, 692]], { label: 'settle(terms)', at: [1039, 658], anchor: 'start', from: 'evm', to: 'factory' });
  p.run([[880, 732], [740, 732], [740, 806]], { label: 'pay out', at: [754, 778], anchor: 'start', from: 'factory', to: 'vault' });
  p.run([[175, 628], [175, 806]], { kind: 'public', label: 'public from here on', at: [191, 722], anchor: 'start', from: 'noir', to: 'zcash' });
  p.run([[290, 852], [340, 852]], { kind: 'public', from: 'zcash', to: 'route' });
  p.run([[560, 852], [620, 852]], { kind: 'public', from: 'route', to: 'vault' });
  p.run([[860, 852], [920, 852]], { kind: 'public', from: 'vault', to: 'payee' });
  p.legend([['public', 'The payment'], ['own', 'A call'], ['read', 'Reading only'], ['ours', 'Ours, in the browser'], ['chain', 'Ours, on the chain'], ['theirs', 'Used as it is']], 958);
  return p;
};
