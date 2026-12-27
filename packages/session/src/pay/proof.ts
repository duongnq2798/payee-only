// The payer signs the receipt (docs/SPEC.md section 7.1, docs/SESSION.md section 5.10). A payment from shielded funds names no
// sender. The refund address is public in the record of the route and has a key: whoever signs with it can show that the
// payment was theirs, to whom they choose. The wallet signs a text; it sends nothing.
import { checkPayerProof, encodeProofLink, isMainnetTransparentAddress, payerProofMessage, proofNoteProblem, type PayerProof, type ReceiptLinkData } from '@zecpay/core';
import { walletWords } from '../rules.js';
import { note } from '../texts.js';
import type { Note, PaySnapshot, PayView, ProofView } from '../types.js';
import { orElse, setWalletWindow, type PayContext } from './context.js';
import type { Prepare } from './prepare.js';
import { isRefusal, readAccount, saysDeclined } from './wallet-answers.js';

type Sent = Extract<PayView, { at: 'sent' }>;

/** What was signed, or why not, and for which payment. In memory only: the signed link is for the payer to keep. */
export interface ProofKnown {
  payment: string;
  view: Exclude<ProofView, { at: 'none' }>;
}
export const noProof = (): ProofKnown => ({ payment: '', view: { at: 'ready', notice: null } });

const nameOf = (p: Sent): string => `${p.depositAddress} ${p.txid}`;
/** Only a payment that has arrived is worth signing for, and only with the transaction id that it keeps. */
const canSign = (p: PaySnapshot['pay']): p is Sent => p.at === 'sent' && p.track.certain && (p.track.stage === 'delivered' || p.track.stage === 'settled');

export function proofOnScreen(known: ProofKnown, pay: PaySnapshot['pay']): ProofView {
  if (!canSign(pay)) return { at: 'none' };
  return known.payment === nameOf(pay) ? known.view : { at: 'ready', notice: null };
}

/** `checkNow`: reads the record of the route, which names the refund address. */
export function createProof(c: PayContext, known: ProofKnown, prepare: Prepare, checkNow: () => Promise<void>): (text: string) => Promise<void> {
  const { ports, facts, live } = c;
  const shown = (): Sent | null => {
    const { pay } = live.get();
    return canSign(pay) ? pay : null;
  };

  /** The account with the refund address signs, or a note says why not. */
  async function ask(p: Sent, text: string): Promise<ProofKnown['view']> {
    const no = (notice: Note): ProofKnown['view'] => ({ at: 'ready', notice });
    if (shown()?.track.route.refundTo == null) await checkNow();
    const refundTo = shown()?.track.route.refundTo ?? null;
    if (refundTo === null || !isMainnetTransparentAddress(refundTo)) return no(note('PROOF_ROUTE_UNREAD'));
    if (!refundTo.startsWith('t1')) return no(note('PROOF_CANNOT'));
    if (!(await orElse(() => ports.wallet.detect(), false))) return no(note('PROOF_NO_WALLET'));
    let account = await readAccount(() => ports.wallet.account());
    if (account.at === 'none') account = await readAccount(() => ports.wallet.connect());
    if (account.at === 'wrong-network') return no(note('WALLET_NETWORK'));
    if (account.at !== 'ok') return no(account.at === 'failed' && isRefusal(account.error) ? note('CONNECT_DECLINED') : note('PROOF_LOCKED'));
    if (account.transparent !== refundTo) return no(note('PROOF_OTHER_ACCOUNT', refundTo));

    const receipt: ReceiptLinkData = { terms: facts.terms, depositAddress: p.depositAddress, zcashTxid: p.txid };
    const { factory } = c.deployment;
    // Meanwhile another transaction can have turned out to be the payment, or the payer has removed it.
    const still = shown();
    if (still === null || nameOf(still) !== nameOf(p)) return no(note('PROOF_ROUTE_UNREAD'));
    let answer: unknown;
    try {
      answer = await ports.wallet.sign(payerProofMessage(receipt, text, factory));
    } catch (e) {
      return no(saysDeclined(e, 'sign') ? note('PROOF_DECLINED') : note('PROOF_FAILED', walletWords(e)));
    }
    // What the wallet signed is checked here as any reader will check it.
    const signature = (answer as { signature?: unknown } | null)?.signature;
    const proof: PayerProof = { note: text, signature: typeof signature === 'string' ? signature.toLowerCase() : '' };
    const by = await orElse(() => checkPayerProof({ receipt, proof, factory, refundTo }), { at: 'unknown' } as const);
    if (by.at !== 'signed') return no(note(by.at === 'other' ? 'PROOF_UNUSABLE' : 'PROOF_UNCHECKED'));
    return { at: 'signed', address: by.address, note: text, link: encodeProofLink(ports.page.origin, receipt, proof, c.deployment) };
  }

  return async (typed) => {
    const p = shown();
    if (!c.started || !p || c.walletWindow) return;
    c.lastAct = ports.clock.now();
    const put = (view: ProofKnown['view']): void => {
      Object.assign(known, { payment: nameOf(p), view });
      live.set({ proof: proofOnScreen(known, live.get().pay) });
    };
    const text = typed.trim();
    if (c.walletAsked) return put({ at: 'ready', notice: note('WALLET_BUSY') });
    const problem = proofNoteProblem(text);
    if (problem !== null) return put({ at: 'ready', notice: note('PROOF_NOTE', problem) });
    setWalletWindow(c, true);
    put({ at: 'wallet' });
    const view = await ask(p, text).catch(() => ({ at: 'ready', notice: note('PROOF_UNCHECKED') }) as const);
    setWalletWindow(c, false);
    put(view);
    prepare.advance();
  };
}
