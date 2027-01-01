import type { ReceiptSnapshot } from '@payeeonly/session';
import type { ReactNode } from 'react';
import { useAnnounce } from '../ground/announce.tsx';
import type { PageProps } from '../ground/page.ts';
import { PageFrame, settlesHere, type Settling } from '../shared/index.ts';
import { aroundOf } from '../shared/head.tsx';
import type { BlockView } from './block.ts';
import { PasteSheet, type PasteSheetProps } from './PasteSheet.tsx';
import { ReceiptSheet } from './ReceiptSheet.tsx';
import { receiptView, settlesOf } from './view.ts';

export interface ReceiptScreenProps extends Omit<PageProps, 'beside'> {
  /** The hand of the simulation. It has another word once the payment is settled. */
  beside?: ((settled: boolean) => ReactNode) | undefined;
  /** Null: there is a link, and nothing is known of it yet. That is also the static HTML. */
  receipt: ReceiptSnapshot | null;
  /** Without a link that can be read, the field to paste one stands in place of the receipt. */
  paste: Omit<PasteSheetProps, 'beside' | 'offer' | 'simulated'> | null;
  /** The last result of this receipt, or null while there was none. */
  last: ReceiptSnapshot | null;
  now: number | null;
  settling: Settling | null;
  block: BlockView | null;
  /** "Try to cheat": it has a session of its own, so the page brings it. */
  cheat: ReactNode;
  onCheck: () => void;
  onPrint: () => void;
}

export function ReceiptScreen({ name, band, beside, offer, receipt, paste, last, now, settling, block, cheat, onCheck, onPrint }: ReceiptScreenProps) {
  const link = receipt?.link.at === 'ok' ? receipt.link : null;
  const settles = settlesOf(settling, link !== null && settlesHere({ at: settling, on: 'r', request: { ...link, state: receipt?.invoice ?? null } }));
  const view = receiptView(receipt, { now, settles });
  const isRunning = receipt?.check.at === 'running';
  useAnnounce(paste || !receipt || isRunning || receipt.check.at === 'idle' ? null : (view.verdict?.headline ?? null));
  return (
    <PageFrame name={name} {...aroundOf(name)} band={band}>
      {paste ? (
        <PasteSheet {...paste} simulated={name.startsWith('demo/')} beside={beside?.(false)} offer={offer} />
      ) : (
        <>
          <ReceiptSheet receipt={receipt} view={view} before={isRunning && last ? receiptView(last, { now, settles }) : null} settling={settling} block={block} onCheck={onCheck} onPrint={onPrint} beside={beside} />
          {cheat}
        </>
      )}
    </PageFrame>
  );
}
