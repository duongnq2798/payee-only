import type { ReceiptSnapshot } from '@payeeonly/session';
import type { ReactNode } from 'react';
import { useAnnounce } from '../ground/announce.tsx';
import type { PageProps } from '../ground/page.ts';
import { PageFrame, settlesHere, type Settling } from '../shared/index.ts';
import { PasteSheet, type PasteSheetProps } from './PasteSheet.tsx';
import { ReceiptSheet } from './ReceiptSheet.tsx';
import { receiptView, settlesOf } from './view.ts';

/** One page upright, with every id whole: the rows stand closer, and what is only of use on a screen goes. However wide the
 *  paper is, the checks stand under the terms: these have their own two columns there. */
const PAPER = [
  'print:[&_.split]:block print:[&_.split>*]:border-s-0',
  'print:[&_.frame-band]:px-2 print:[&_.frame-band]:py-1 print:[&_.frame-head]:min-h-8 print:[&_.logo]:min-h-0 print:[&_.frame-main]:py-1 print:[&_.frame-foot]:hidden print:[&_.sheet-head]:py-2',
  'print:[&_.checks-head]:grid-cols-[6rem_minmax(0,1fr)_8rem] print:[&_.check]:grid-cols-[6rem_minmax(0,1fr)_8rem] print:[&_.check-sources_small]:hidden',
  'print:[&_.row]:py-[0.375rem] print:[&_.checks-head]:py-1 print:[&_.check]:py-[0.125rem] print:[&_.facts>div]:py-1 print:[&_.band]:pt-3 print:[&_.max-w-text]:max-w-none print:[&_:has(>.folded)]:hidden',
].join(' ');

export interface ReceiptScreenProps extends PageProps {
  /** Null: there is a link, and nothing is known of it yet. That is also the static HTML. */
  receipt: ReceiptSnapshot | null;
  /** Without a link that can be read, the field to paste one stands in place of the receipt. */
  paste: Omit<PasteSheetProps, 'beside' | 'simulated'> | null;
  /** The last result of this receipt, or null while there was none. */
  last: ReceiptSnapshot | null;
  now: number | null;
  settling: Settling | null;
  /** "Try to cheat": it has a session of its own, so the page brings it. */
  cheat: ReactNode;
  onCheck: () => void;
  onPrint: () => void;
}

export function ReceiptScreen({ name, band, beside, receipt, paste, last, now, settling, cheat, onCheck, onPrint }: ReceiptScreenProps) {
  const link = receipt?.link.at === 'ok' ? receipt.link : null;
  const settles = settlesOf(settling, link !== null && settlesHere({ at: settling, on: 'r', request: { ...link, state: receipt?.invoice ?? null } }));
  const view = receiptView(receipt, { now, settles });
  const isRunning = receipt?.check.at === 'running';
  useAnnounce(paste || !receipt || isRunning || receipt.check.at === 'idle' ? null : (view.verdict?.headline ?? null));
  return (
    <div className={PAPER}>
      <PageFrame name={name} band={band}>
        {paste ? (
          <PasteSheet {...paste} simulated={name.startsWith('demo/')} beside={beside} />
        ) : (
          <>
            <ReceiptSheet receipt={receipt} view={view} before={isRunning && last ? receiptView(last, { now, settles }) : null} settling={settling} onCheck={onCheck} onPrint={onPrint} />
            {beside && <div className="mt-8 print:hidden">{beside}</div>}
            {cheat}
          </>
        )}
      </PageFrame>
    </div>
  );
}
