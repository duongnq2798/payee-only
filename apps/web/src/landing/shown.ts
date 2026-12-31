// From the snapshots of the sessions to what the running sheet and the instrument show of them.
import type { CheckWords, PaySnapshot, ReceiptSnapshot } from '@payeeonly/session';
import { inZec } from '../ground/format.ts';
import { bandOf } from '../shared/Everyone.tsx';
import { checksOf } from '../shared/SixChecks.tsx';
import { headOf, stepsOf } from '../shared/steps.ts';
import { NOT_CHECKED, NOT_PAID } from './first.ts';
import type { Verdict } from './cheat.ts';
import type { ShownPay, ShownReceipt } from './run.ts';

const ofBand = (band: ReturnType<typeof bandOf>, first: ShownPay['band']): ShownPay['band'] => (band ? { title: band.title, facts: band.cells } : first);

export function shownPay(s: PaySnapshot): ShownPay {
  const { address, history } = s.refund;
  return {
    zat: s.quote.at === 'shown' ? inZec(s.quote.zat).replace(/\sZEC$/, '') : null,
    refund: address,
    history: history.at !== 'known' ? null : history.outcome === 'NO_HISTORY_SEEN' ? { mark: 'done', word: 'No history seen on Zcash' } : { mark: 'unknown', word: 'Could not check' },
    sent: s.pay.at === 'sent' ? { head: headOf(s.pay), steps: stepsOf(s.pay), settled: s.pay.track.stage === 'settled' } : null,
    band: ofBand(bandOf({ payment: s }), NOT_PAID),
  };
}

export function shownReceipt(s: ReceiptSnapshot): ShownReceipt {
  const { check } = s;
  const arrived = check.at === 'done' ? check.publicFacts.arrived : null;
  return {
    steps: checksOf(s).map(({ mark, word, what }) => ({ mark, word, text: what })),
    done: check.at === 'done' ? { headline: check.words.headline, arrived: arrived?.at === 'yes' ? arrived.time : null, passed: check.words.checks.filter((c) => c.status === 'pass').length } : null,
    band: ofBand(bandOf({ receipt: s }), NOT_CHECKED),
  };
}

/** What the six checks say of a receipt, for the picture and the words beside it. */
export function shownVerdict({ link, check }: ReceiptSnapshot): Verdict {
  if (link.at !== 'ok' || check.at !== 'done') throw new Error('the receipt was not checked');
  const { headline, checks, why } = check.words;
  const by = checks.find((c) => c.id === why?.check);
  return {
    address: link.invoiceAddress,
    headline,
    checks: Object.fromEntries(checks.map((c) => [c.id, c.status])) as Record<CheckWords['id'], CheckWords['status']>,
    by: by ? { id: by.id, found: by.found } : null,
  };
}
