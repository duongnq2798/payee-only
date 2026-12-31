// Why `pay()` would refuse now, in the order a payer solves the reasons (docs/SESSION.md section 5.4). Everything is
// read from the snapshot, so what the screen shows and what the press decides by are the same.
import { hasSaid } from '../rules.js';
import { forAtLeast, note } from '../texts.js';
import type { Note, PaySnapshot, RefundView } from '../types.js';

/** The address a refund would go to, once it may be used: the wallet's, or a typed one the payer called their own. */
export const refundInUse = (r: RefundView): string | null => (r.own ? r.address : null);

const WALLET: Record<PaySnapshot['wallet']['at'], Note | null> = {
  looking: note('WALLET_LOOKING'),
  absent: note('WALLET_ABSENT'),
  found: note('WALLET_CONNECT'),
  connecting: note('WALLET_CONNECT'),
  'wrong-network': note('WALLET_NETWORK'),
  connected: null,
};

function quoteBlocker({ quote }: PaySnapshot): Note | null {
  if (quote.at === 'asking') return note('QUOTE_ASKING');
  if (quote.at === 'refused') return note('QUOTE_REFUSED', quote.text);
  if (quote.at === 'none') return note('QUOTE_NONE');
  return quote.clock?.code === 'CLOCK' ? quote.clock : null;
}

/** M13: the payer has not accepted that the bridge stands still. */
export const bridgeBlocker = ({ bridge }: PaySnapshot): Note | null => (bridge.at === 'still' && !bridge.accepted ? note('BRIDGE_STILL', forAtLeast(bridge.quietMs)) : null);

const storageBlocker = ({ storage }: PaySnapshot): Note[] => (storage ? [{ code: 'STORAGE', text: storage.text }] : []);

/** All reasons but those that lie in the payment under way itself. */
export function openPoints(s: PaySnapshot): Note[] {
  const out: Array<Note | null> = storageBlocker(s);
  // Without a request nothing else has a meaning.
  if (s.link.at !== 'ok') return [...storageBlocker(s), note('LINK')];
  if (s.chain.at === 'blocked' && s.chain.why.code === 'SIMULATED_REQUEST') return [s.chain.why];
  if (s.chain.at === 'checking') out.push(note('CHAIN_CHECKING'));
  else if (s.chain.at === 'unread') out.push(note('CHAIN_UNREAD'));
  else if (s.chain.at === 'blocked') out.push(s.chain.why);
  if (s.time?.state !== 'ok') out.push(note(s.time?.state === 'short' ? 'TIME_SHORT' : 'EXPIRED'));
  if (!s.terms.accepted) out.push(note('TERMS'));
  out.push(WALLET[s.wallet.at]);
  if (!s.refund.own) out.push(note('REFUND_OWN'));
  const h = s.refund.history;
  if (h.at === 'known') {
    if (h.outcome !== 'NO_HISTORY_SEEN' && !s.refund.accepted) out.push(note('HISTORY_ACCEPT', h.outcome === 'HAS_HISTORY'));
  } else if (h.at === 'asking' || (s.terms.accepted && refundInUse(s.refund))) out.push(note('HISTORY_ASKING'));
  out.push(quoteBlocker(s), bridgeBlocker(s));
  return out.filter((n) => n !== null);
}

/** M16. The other steps lead to Noir Wallet, which is not asked now. */
function otherWallet(s: PaySnapshot, said: boolean): Note[] {
  // Closing the part, or taking the word back, does not help against this one.
  if (s.chain.at === 'blocked') return [...storageBlocker(s), s.chain.why];
  // Whoever has paid is not told to ask for a new request: what arrives late goes to the payee, too.
  const late = said || s.time?.state === 'ok' ? [] : [note(s.time?.state === 'short' ? 'TIME_SHORT' : 'EXPIRED')];
  return [...storageBlocker(s), ...late, note('OTHER_WALLET', said)];
}

export function blockersOf(s: PaySnapshot): Note[] {
  const earlier = s.earlier !== null;
  // The steps before a press have no meaning while a payment is there, and not all of them are read then.
  if (s.pay.at === 'other-tab') return [...storageBlocker(s), note('OTHER_TAB', earlier)];
  if (s.pay.at === 'unclear') return [...storageBlocker(s), note('NOT_NOW', false, earlier)];
  if (s.pay.at === 'sent') return [...storageBlocker(s), note('NOT_NOW', s.pay.track.stage === 'refunded' || s.pay.track.stage === 'failed', earlier)];
  if (s.other.at !== 'closed') return otherWallet(s, hasSaid(s.other));
  const out = openPoints(s);
  // M12: another tab gave up a payment that the wallet of this page still has before it, or the wallet has another question.
  if (s.pay.at === 'idle' && s.walletBusy) out.push(note('WALLET_BUSY'));
  return out;
}
