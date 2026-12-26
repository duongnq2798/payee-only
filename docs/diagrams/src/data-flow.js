import { C, Picture } from './kit.js';

export default () => {
  const p = new Picture({
    slug: 'data-flow', w: 1200, h: 902, title: 'What goes where, and who can see it',
    lead: 'The address of a request is computed from its terms. Of the reference, only a salted hash reaches the chain.',
    desc: 'In the browser: the reference and a random salt are hashed; that hash, the amount, the payee, the token, the expiry, the chain and the factory are hashed into the id of the request, and the id gives its address. The payment record is written in the browser before the wallet is asked. Handed to one party: the pay link with all terms, the one-time address and the amount for the wallet, the receipt link, which holds all of the pay link, the one-time address and the Zcash transaction, and address, amount and refund address for the route. ZecBlock or Blockchair is asked about the history of the refund address before the payment. Public: the Zcash transaction, the record of the route, and the record on BNB Chain.',
  });
  const X = [60, 335, 610, 885];
  p.zone('browser', 40, 124, 1120, 286, 'Computed and kept in the browser');
  p.box('ref', X[0], 172, 250, 92, 'Reference and salt', ['What it is for, and', '32 random bytes']);
  p.box('hash', X[1], 172, 250, 92, 'Hash of the reference', ['`refHash']);
  p.box('id', X[2], 172, 250, 92, 'Id of the request', ['`invoiceId']);
  p.box('addr', X[3], 172, 255, 92, 'Address of the request', ['One cent more, and it is', 'another address'], { kind: 'gold' });
  p.box('record', X[1], 300, 250, 92, 'Payment record', ['Written before the', 'wallet is asked']);
  p.box('terms', X[2], 300, 250, 92, 'The other terms', ['Amount, payee, token, expiry,', 'with chain and factory']);
  p.run([[310, 218], [335, 218]], { from: 'ref', to: 'hash' });
  p.run([[585, 218], [610, 218]], { from: 'hash', to: 'id' });
  p.run([[860, 218], [885, 218]], { from: 'id', to: 'addr' });
  p.run([[735, 300], [735, 264]], { from: 'terms', to: 'id' });
  p.zone('one', 40, 438, 1120, 178, 'Handed to one party');
  p.box('pay', X[0], 484, 250, 114, 'Pay link', ['Reference, salt and all', 'other terms, behind the #']);
  p.box('wallet', X[1], 484, 250, 114, 'To Noir Wallet', ['One-time address,', 'amount of ZEC']);
  p.box('receipt', X[2], 484, 250, 114, 'Receipt link', ['Everything in the pay link,', 'the one-time address and', 'the Zcash transaction']);
  p.box('route', X[3], 484, 255, 114, 'To the route', ['Address, amount and the', 'refund address. A Zcash', 'explorer gets that one too']);
  p.run([[270, 264], [270, 484]], { from: 'ref', to: 'pay' });
  p.run([[460, 392], [460, 484]], { from: 'record', to: 'wallet' });
  p.run([[735, 392], [735, 484]], { from: 'terms', to: 'receipt' });
  p.run([[1012, 264], [1012, 484]], { from: 'addr', to: 'route' });
  p.zone('public', 40, 644, 1120, 176, 'Public', { stroke: C.goldDeep });
  p.rows(X[0], 716, ['Not among it: balance,', 'history and shielded', 'address of the payer'], { size: 15, fill: C.ink2, lead: 22 });
  p.box('zec', X[1], 694, 250, 108, 'On Zcash', ['Amount, time, one-time', 'address'], { kind: 'theirs' });
  p.box('bnb', X[2], 694, 250, 108, 'On BNB Chain', ['Amount, payee, expiry, time,', 'and the hash of the reference'], { kind: 'chain' });
  p.box('status', X[3], 694, 255, 108, 'Status of the route', ['Whoever knows the one-time', 'address sees the refund', 'address and the request'], { kind: 'theirs' });
  p.run([[460, 598], [460, 694]], { kind: 'public', from: 'wallet', to: 'zec' });
  p.run([[735, 598], [735, 644]], { kind: 'read', from: 'receipt', to: null });
  p.run([[1012, 598], [1012, 694]], { kind: 'public', from: 'route', to: 'status' });
  p.run([[885, 748], [860, 748]], { kind: 'public', from: 'status', to: 'bnb' });
  p.legend([['own', 'Goes into'], ['public', 'Becomes public'], ['read', 'Reading only'], ['theirs', 'Kept by others'], ['chain', 'Kept by our contract']], 866);
  return p;
};
