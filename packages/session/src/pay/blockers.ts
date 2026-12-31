// Why `pay()` would refuse now, in the order a payer solves the reasons (docs/SESSION.md section 5.4), and why the way over
// another wallet is not offered (5.11). Everything is read from the snapshot, so what the screen shows and what the press
// decides by are the same.
import { LIMITS } from '../config.js';
import { hasSaid } from '../rules.js';
import { forAtLeast, note } from '../texts.js';
import type { Note, OtherWay, PaySnapshot, RefundView } from '../types.js';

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

function chainBlocker({ chain }: PaySnapshot): Note | null {
  if (chain.at === 'checking') return note('CHAIN_CHECKING');
  if (chain.at === 'unread') return note('CHAIN_UNREAD');
  return chain.at === 'blocked' ? chain.why : null;
}
const timeBlocker = ({ time }: PaySnapshot): Note | null => (time?.state === 'ok' ? null : note(time?.state === 'short' ? 'TIME_SHORT' : 'EXPIRED'));

/** A payment of Noir Wallet that the steps before a press have to wait for. */
function paymentThere({ pay, earlier }: PaySnapshot): Note | null {
  if (pay.at === 'other-tab') return note('OTHER_TAB', earlier !== null);
  if (pay.at === 'unclear') return note('NOT_NOW', false, earlier !== null);
  return pay.at === 'sent' ? note('NOT_NOW', pay.track.stage === 'refunded' || pay.track.stage === 'failed', earlier !== null) : null;
}

/** All reasons but those that lie in the payment under way itself. */
export function openPoints(s: PaySnapshot): Note[] {
  const out: Array<Note | null> = storageBlocker(s);
  // Without a request nothing else has a meaning.
  if (s.link.at !== 'ok') return [...storageBlocker(s), note('LINK')];
  if (s.chain.at === 'blocked' && s.chain.why.code === 'SIMULATED_REQUEST') return [s.chain.why];
  out.push(chainBlocker(s), timeBlocker(s));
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
  const late = said ? null : timeBlocker(s);
  return [...storageBlocker(s), ...(late ? [late] : []), note('OTHER_WALLET', said)];
}

/**
 * Whether another wallet may be asked to pay this request now, or the first reason why not. `openOther()` decides by it, and
 * a screen that shows address and amount shows them only while it is possible.
 */
export function otherWay(s: PaySnapshot): OtherWay {
  const { link, chain, pay } = s;
  if (link.at !== 'ok') return { possible: false, why: note('LINK') };
  const reasons: Array<Note | null> = [
    ...storageBlocker(s),
    chainBlocker(s),
    paymentThere(s),
    pay.at === 'wallet' ? note('NOT_NOW', false, s.earlier !== null) : null,
    pay.at === 'preparing' || pay.at === 'ask-price' || pay.at === 'ask-maximum' ? note('OTHER_PREPARING') : null,
    // Whoever has said it is not led to the address once more.
    hasSaid(s.other) ? note('OTHER_WALLET', true) : null,
    timeBlocker(s),
    chain.at === 'ok' && chain.invoice.status === 'part' ? note('OTHER_PART') : null,
    link.terms.amount % LIMITS.otherAmountStep === 0n ? null : note('OTHER_DECIMALS'),
    s.walletBusy ? note('WALLET_BUSY') : null,
  ];
  const why = reasons.find((n) => n !== null);
  return why ? { possible: false, why } : { possible: true };
}

export function blockersOf(s: PaySnapshot): Note[] {
  // The steps before a press have no meaning while a payment is there, and not all of them are read then.
  const there = paymentThere(s);
  if (there) return [...storageBlocker(s), there];
  if (s.other.at !== 'closed') return otherWallet(s, hasSaid(s.other));
  const out = openPoints(s);
  // M12: another tab gave up a payment that the wallet of this page still has before it, or the wallet has another question.
  if (s.pay.at === 'idle' && s.walletBusy) out.push(note('WALLET_BUSY'));
  return out;
}
