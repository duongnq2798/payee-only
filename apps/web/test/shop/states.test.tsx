import { describe, expect, test } from 'vitest';
import { ShopScreen } from '../../src/shop/ShopScreen.tsx';
import type { ShopSnapshot } from '../../src/shop/counter.ts';
import { EXAMPLE } from '../../src/example/draft.ts';
import { htmlOf } from '../kit/html.ts';

const CLOSED: ShopSnapshot = { order: null, answer: null, making: false, failed: false };
const LINK = 'http://localhost:5175/demo/pay#v1.x';
const order = { number: 1007, link: LINK, shippedAt: null };
const shown = (change: Partial<ShopSnapshot>, more: { button?: boolean; open?: boolean } = {}) =>
  htmlOf(<ShopScreen name="demo/shop" snapshot={{ ...CLOSED, ...change }} button={more.button ?? true} check={() => new Promise(() => {})} order={more.open === false ? null : () => {}} />);
const presses = (html: string): string[] => [...html.matchAll(/<button[^>]*class="shop-press"[^>]*>([^<]*)/g)].map(([, words = '']) => words);

describe('the example shop', () => {
  test('says that it is invented, and shows no address', () => {
    for (const s of [{}, { order }, { order: { ...order, shippedAt: 1 } }]) {
      const { words } = shown(s);
      expect(words).toContain('An invented shop');
      expect(words).not.toMatch(/0x[0-9a-f]{6}/i);
      expect(words).not.toContain(EXAMPLE.payee);
    }
  });
  test('has one press before the order, which waits for the simulation', () => {
    expect(presses(shown({}).html)).toEqual(['Order the print']);
    expect(shown({}).html).not.toMatch(/shop-press" aria-disabled/);
    expect(shown({}, { open: false }).html).toMatch(/shop-press" aria-disabled="true"/);
    expect(shown({ making: true }).html).toMatch(/shop-press" aria-disabled="true"/);
  });
  test('puts the button around a plain link to the payment, as the document says', () => {
    const { html } = shown({ order, answer: { state: 'open', expired: false } });
    expect(html).toContain(`<payee-only><a href="${LINK}" rel="noreferrer">Pay from shielded ZEC</a></payee-only>`);
    expect(presses(html)).toEqual([]);
  });
  test('has no button for an order that was paid when the page was loaded', () => {
    const { html, words } = shown({ order: { ...order, shippedAt: 1 } }, { button: false });
    expect(html).not.toContain('<payee-only');
    expect(words).toContain('Thank you. Here a real shop ships your print.');
    expect(words).not.toMatch(/on its way|nothing is sent/);
    expect(presses(html)).toEqual(['Order another one']);
  });
  test('thanks nobody before the button says that it is paid', () => {
    const { html, words } = shown({ order: { ...order, shippedAt: 1 }, answer: { state: 'paid', expired: false } });
    expect(html).toContain('<payee-only');
    expect(words).not.toContain('Thank you');
    expect(presses(html)).toEqual([]);
  });
  test('asks a buyer who has paid a part to write, and offers no second payment', () => {
    const { html, words } = shown({ order, answer: { state: 'part', expired: false } });
    expect(words).toContain('Your part payment has come. Write to us.');
    expect(presses(html)).toEqual([]);
  });
  test('offers a new order when this one cannot be paid any more, and says when none could be made', () => {
    expect(presses(shown({ order, answer: { state: 'open', expired: true } }).html)).toEqual(['Make a new order']);
    expect(shown({ failed: true }).one('p', 'role', 'alert')).toBeTruthy();
  });
});
