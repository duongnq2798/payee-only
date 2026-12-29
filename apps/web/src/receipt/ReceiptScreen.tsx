import type { ReceiptSnapshot } from '@payeeonly/session';
import type { ReactNode } from 'react';
import { WatchDemo } from '../film/index.ts';
import { useAnnounce } from '../ground/announce.tsx';
import type { PageProps } from '../ground/page.ts';
import { PageFrame, settlesHere, type Settling } from '../shared/index.ts';
import { PasteSheet, type PasteSheetProps } from './PasteSheet.tsx';
import { ReceiptSheet } from './ReceiptSheet.tsx';
import { receiptView, settlesOf } from './view.ts';

export interface ReceiptScreenProps extends PageProps {
  /** Null: there is a link, and nothing is known of it yet. That is also the static HTML. */
  receipt: ReceiptSnapshot | null;
  /** Without a link that can be read, the field to paste one stands in place of the receipt. */
  paste: Omit<PasteSheetProps, 'beside' | 'offer' | 'simulated'> | null;
  /** The last result of this receipt, or null while there was none. */
  last: ReceiptSnapshot | null;
  now: number | null;
  settling: Settling | null;
  /** "Try to cheat": it has a session of its own, so the page brings it. */
  cheat: ReactNode;
  onCheck: () => void;
  onPrint: () => void;
}

export function ReceiptScreen({ name, band, beside, offer, receipt, paste, last, now, settling, cheat, onCheck, onPrint }: ReceiptScreenProps) {
  const link = receipt?.link.at === 'ok' ? receipt.link : null;
  const settles = settlesOf(settling, link !== null && settlesHere({ at: settling, on: 'r', request: { ...link, state: receipt?.invoice ?? null } }));
  const view = receiptView(receipt, { now, settles });
  const isRunning = receipt?.check.at === 'running';
  useAnnounce(paste || !receipt || isRunning || receipt.check.at === 'idle' ? null : (view.verdict?.headline ?? null));
  return (
    <PageFrame name={name} always={<WatchDemo />} band={band}>
      {paste ? (
        <PasteSheet {...paste} simulated={name.startsWith('demo/')} beside={beside} offer={offer} />
      ) : (
        <>
          <ReceiptSheet receipt={receipt} view={view} before={isRunning && last ? receiptView(last, { now, settles }) : null} settling={settling} onCheck={onCheck} onPrint={onPrint} beside={beside} />
          {cheat}
        </>
      )}
    </PageFrame>
  );
}
