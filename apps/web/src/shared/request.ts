// What a request is called, by what BNB Chain says about it: one word and one mark on every page.
import type { InvoiceState } from '@payeeonly/session';
import type { MarkState } from '../kit/mark.tsx';

/** All that was asked for is at the address of the request, or with the payee already. */
export const isPaid = (state: InvoiceState | null | undefined): boolean => ['arrived', 'paid', 'overpaid'].includes(state?.status ?? '');

export const REQUEST: Readonly<Record<InvoiceState['status'], { mark: MarkState; word: string }>> = {
  open: { mark: 'waiting', word: 'Open' },
  part: { mark: 'partway', word: 'Part of it came' },
  arrived: { mark: 'partway', word: 'Arrived' },
  paid: { mark: 'done', word: 'Paid' },
  overpaid: { mark: 'done', word: 'Overpaid' },
};
