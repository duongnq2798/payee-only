// The signature of the payer, when the link carries one. It stands beside the verdict and is no part of it.
import type { PayerSays, ReceiptSnapshot } from '@payeeonly/session';
import { copyText } from '../ground/copy.ts';
import { Address, Holding, Mark, type MarkState } from '../kit/index.ts';

const SAYS: Record<PayerSays['at'], { mark: MarkState; word: string; text: string }> = {
  signed: { mark: 'done', word: 'Signed by the payer', text: 'The key of the refund address of this payment signed this receipt.' },
  other: { mark: 'refused', word: 'Not signed by the payer', text: 'The signature in this link does not fit this payment and its refund address.' },
  unknown: { mark: 'unknown', word: 'Could not check', text: 'This page could not find out whether the refund address of this payment signed this receipt.' },
};

export function PayerRow({ receipt }: { receipt: ReceiptSnapshot | null }) {
  if (receipt?.link.at !== 'ok' || receipt.link.proofLink === null) return null;
  const { payer } = receipt;
  const says = payer && SAYS[payer.at];
  return (
    <div className="receipt-chain">
      <p className="text-ink-2">Who paid</p>
      <p>{says ? <Mark state={says.mark}>{says.word}</Mark> : <Holding name="Being checked" like="Signed by the payer" />}</p>
      <p>{says ? says.text : <Holding name="Being checked" like="The key of the refund address signed it" />}</p>
      {payer?.at === 'signed' && (
        <p>
          <span className="text-ink-2">Refund address</span> <Address address={payer.address} name="Refund address" copy={copyText} />
        </p>
      )}
      {payer?.at === 'signed' && payer.note !== '' && (
        <p>
          <span className="text-ink-2">Their note</span>{' '}
          <span dir="auto" className="[overflow-wrap:anywhere]">
            {payer.note}
          </span>
        </p>
      )}
    </div>
  );
}
