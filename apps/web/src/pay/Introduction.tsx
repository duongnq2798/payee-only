import type { PaySnapshot } from '@payeeonly/session';
import { Facts } from '../kit/index.ts';

/** What the payer has to do with this page now. */
export function pageAdvice(s: PaySnapshot | null): string {
  if (s?.walletBusy || s?.pay.at === 'wallet') return 'Keep this page open until the wallet has answered.';
  if (s?.storage?.code === 'STORAGE_COPY') return 'Keep this page open until you have copied the receipt link. This browser could not store it.';
  if (s?.pay.at === 'unclear') return 'You can close this page. This browser remembers the payment.';
  if (s?.pay.at === 'sent') {
    const over = ['settled', 'refunded', 'failed'].includes(s.pay.track.stage);
    return over ? 'This payment has come to its end. This browser remembers it.' : 'You can close this page. The payment goes on, and this browser remembers it.';
  }
  return 'If you already paid this request from another browser, wait. This page learns of it only when the USDT arrives.';
}

export const Lead = () => <p className="max-w-text text-lead">You approve one payment in Noir Wallet. The payee gets the exact amount in USDT on BNB Chain.</p>;

/** What it takes, across the page under everything else. Who has sent a payment needs it no more. */
export const Needs = () => (
  <div className="pay-needs">
    <Lead />
    <Facts
      facts={[
        { name: 'You need', value: 'Noir Wallet in Chrome on a computer, with shielded ZEC in it' },
        { name: 'You do not need', value: 'BNB, a BNB Chain wallet, an account' },
        { name: 'It takes', value: 'One to three minutes after the Zcash block, by our own payments. Allow 15 minutes.' },
      ]}
    />
  </div>
);
