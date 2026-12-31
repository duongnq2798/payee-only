import { otherWay, type PaySnapshot } from '@payeeonly/session';
import { Facts } from '../kit/index.ts';
import { isCovered } from './view.ts';

/** What the payer has to do with this page now. */
export function pageAdvice(s: PaySnapshot | null): string {
  if (s?.walletBusy || s?.pay.at === 'wallet') return 'Keep this page open until the wallet has answered.';
  if (s?.storage?.code === 'STORAGE_COPY') return 'Keep this page open until you have copied the receipt link. This browser could not store it.';
  if (s?.pay.at === 'unclear') return 'You can close this page. This browser remembers the payment.';
  if (s?.pay.at === 'sent') {
    const over = ['settled', 'refunded', 'failed'].includes(s.pay.track.stage);
    return over ? 'This payment has come to its end. This browser remembers it.' : 'You can close this page. The payment goes on, and this browser remembers it.';
  }
  if (s?.other.at === 'open' && !isCovered(s)) {
    if (s.other.unsaved) return 'Keep this page open. What you said is not stored yet.';
    if (s.other.asks) return 'Say first whether the other wallet has sent it. This page cannot see that.';
    return otherWay(s).possible ? 'You can leave this page open while you pay in the other wallet.' : 'Do not pay in the other wallet now. If you have sent it already, say so here.';
  }
  // A word that cannot be read only counts as said.
  if (s?.other.at === 'said') return s.other.since === null ? 'You can close this page.' : 'You can close this page. This browser remembers that you sent it from another wallet.';
  return 'If you already paid this request from another browser or another wallet, wait. This page learns of it only when the USDT arrives.';
}

export const Lead = () => <p className="max-w-text text-lead">You approve one payment in your Zcash wallet. The payee gets the exact amount in USDT on BNB Chain.</p>;

/** What it takes, across the page under everything else. Who has sent a payment needs it no more. */
export const Needs = () => (
  <div className="pay-needs">
    <Lead />
    <Facts
      facts={[
        { name: 'You need', value: 'Shielded ZEC in Noir Wallet, in Chrome on a computer, or in another Zcash wallet that can pay an exact amount of USDT' },
        { name: 'You do not need', value: 'BNB, a BNB Chain wallet, an account' },
        { name: 'It takes', value: 'With Noir Wallet one to three minutes after the Zcash block, by our own payments. Allow 15 minutes.' },
      ]}
    />
  </div>
);
