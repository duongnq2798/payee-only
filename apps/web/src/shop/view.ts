// What the server of the shop has done, as steps: it follows from the snapshot of the counter, and from nothing else.
import type { Step } from '../kit/index.ts';
import type { ShopSnapshot } from './counter.ts';

const STORED = 'createPayment. The price and the payee come from the shop, never from the page.';
const ARRIVES = 'At an address that belongs to this order. From there it can only go to the shop.';
const SETTLED = 'settleCall. One transaction on BNB Chain moves the money to the shop.';
const SHIPS = 'readPayment. Nothing else counts: not the button, and not a buyer who comes back.';

type Came = Pick<Step, 'text' | 'mark' | 'word' | 'note'>;
function cameOf({ order, answer }: ShopSnapshot): Came {
  const none: Came = { text: 'The money arrives', mark: 'waiting', word: 'Waiting', note: ARRIVES };
  if (!order || !answer) return none;
  if (answer.state === 'unread') return { ...none, mark: 'unknown', word: 'Not known', note: 'The nodes of BNB Chain do not answer. The shop ships nothing on that.' };
  if (answer.state === 'part') return { text: 'Only a part has arrived', mark: 'partway', word: 'Waiting', note: 'The shop ships nothing for a part. It talks to the buyer.' };
  if (answer.state !== 'open') return { ...none, text: 'The money has arrived', mark: 'done', word: 'Done' };
  return answer.expired ? { ...none, word: 'Time is over', note: 'Money that comes now still goes to the shop.' } : none;
}

export function stepsOf(s: ShopSnapshot): Step[] {
  const state = s.answer?.state;
  const paid = state === 'paid' || state === 'overpaid' || Boolean(s.order?.shippedAt);
  const done = (is: boolean): Pick<Step, 'mark' | 'word'> => (is ? { mark: 'done', word: 'Done' } : { mark: 'waiting', word: 'Waiting' });
  return [
    { text: 'The request is stored with the order', ...done(s.order !== null), note: STORED },
    paid ? { text: 'The money has arrived', ...done(true), note: ARRIVES } : cameOf(s),
    { text: 'It is settled to the shop', ...(state === 'arrived' && !paid ? ({ mark: 'now', word: 'Under way' } as const) : done(paid)), note: SETTLED },
    { text: 'Paid, and the shop ships', ...done(Boolean(s.order?.shippedAt)), note: SHIPS },
  ];
}

/** When the shop offers a new order: this one is shipped, or nothing has come in its time. Never to somebody who has sent a part. */
export const canOrderAgain = ({ order, answer }: ShopSnapshot): boolean => order !== null && (order.shippedAt !== null || (answer?.state === 'open' && answer.expired));
