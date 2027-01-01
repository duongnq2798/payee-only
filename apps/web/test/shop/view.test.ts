import { describe, expect, test } from 'vitest';
import type { ShopSnapshot } from '../../src/shop/counter.ts';
import { canOrderAgain, stepsOf } from '../../src/shop/view.ts';

const order = { number: 1007, link: 'http://localhost:5175/demo/pay#v1.x', shippedAt: null };
const shop = (change: Partial<ShopSnapshot>): ShopSnapshot => ({ order, answer: null, making: false, failed: false, ...change });
const answer = (state: NonNullable<ShopSnapshot['answer']>['state'], expired = false) => ({ state, expired });
const marks = (s: ShopSnapshot) => stepsOf(s).map((x) => x.mark);

describe('the steps behind the counter', () => {
  test.each([
    ['nothing is ordered', shop({ order: null }), ['waiting', 'waiting', 'waiting', 'waiting'], false],
    ['ordered', shop({}), ['done', 'waiting', 'waiting', 'waiting'], false],
    ['open', shop({ answer: answer('open') }), ['done', 'waiting', 'waiting', 'waiting'], false],
    ['over', shop({ answer: answer('open', true) }), ['done', 'waiting', 'waiting', 'waiting'], true],
    // The buyer has paid once already: no press of the shop leads to a second payment.
    ['a part', shop({ answer: answer('part') }), ['done', 'partway', 'waiting', 'waiting'], false],
    ['a part, and the time is over', shop({ answer: answer('part', true) }), ['done', 'partway', 'waiting', 'waiting'], false],
    ['arrived after the time was over', shop({ answer: answer('arrived', true) }), ['done', 'done', 'now', 'waiting'], false],
    ['shipped by another tab, before this one has read it', shop({ answer: answer('arrived'), order: { ...order, shippedAt: 1 } }), ['done', 'done', 'done', 'done'], true],
    ['not read', shop({ answer: answer('unread') }), ['done', 'unknown', 'waiting', 'waiting'], false],
    ['arrived', shop({ answer: answer('arrived') }), ['done', 'done', 'now', 'waiting'], false],
    ['paid', shop({ answer: answer('paid') }), ['done', 'done', 'done', 'waiting'], false],
    ['shipped', shop({ answer: answer('overpaid'), order: { ...order, shippedAt: 1 } }), ['done', 'done', 'done', 'done'], true],
    ['shipped, before the first read', shop({ order: { ...order, shippedAt: 1 } }), ['done', 'done', 'done', 'done'], true],
  ] as const)('%s', (_, s, wanted, again) => {
    expect(marks(s)).toEqual(wanted);
    expect(canOrderAgain(s)).toBe(again);
  });
  test('name the three functions of the file for the server', () => {
    const notes = stepsOf(shop({})).map((s) => s.note).join(' ');
    for (const name of ['createPayment', 'settleCall', 'readPayment']) expect(notes).toContain(name);
  });
});
