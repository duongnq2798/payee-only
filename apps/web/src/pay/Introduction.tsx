import type { PaySnapshot } from '@payeeonly/session';
import type { ReactNode } from 'react';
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

/** The left side: what it is, what it takes, and what to do with this page. What follows the last sentence stays in its place. */
export const Introduction = ({ snapshot, beside }: { snapshot: PaySnapshot | null; beside: ReactNode }) => (
  <div className="grid grid-cols-[minmax(0,1fr)] gap-8">
    <div className="grid max-w-text gap-4">
      <h1 className="text-headline">Pay from shielded ZEC</h1>
      <p className="text-lead">You approve one payment in Noir Wallet. The payee gets the exact amount in USDT on BNB Chain.</p>
    </div>
    <div className="grid gap-6">
      <Facts
        facts={[
          { name: 'You need', value: 'Noir Wallet in Chrome on a computer, with shielded ZEC in it' },
          { name: 'You do not need', value: 'BNB, a BNB Chain wallet, an account' },
          { name: 'It takes', value: 'Roughly 8 to 15 minutes. Our estimate, not measured yet.' },
        ]}
      />
      <div className="min-h-12 border-t border-line pt-3">
        <p className="max-w-text">{pageAdvice(snapshot)}</p>
      </div>
    </div>
    {beside}
  </div>
);
