import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { checkoutContents } from '../../scripts/checkout-files.ts';
import { PICTURED } from '../../src/shops/Pictured.tsx';
import { ShopsPage } from '../../src/shops/ShopsPage.tsx';
import * as snippets from '../../src/shops/snippets.ts';
import { htmlOf } from '../kit/html.ts';

const file = (path: string): string => fileURLToPath(new URL(`../../../../${path}`, import.meta.url));
const DOCUMENT = readFileSync(file('docs/CHECKOUT.md'), 'utf8').replaceAll('\r\n', '\n');
const page = htmlOf(<ShopsPage name="shops" />);

describe('the page for shops', () => {
  test('shows the code of the document, piece by piece', () => {
    const blocks = [...DOCUMENT.matchAll(/^```\w+\n(.*?)\n```$/gms)].map(([, code]) => code);
    for (const [name, code] of Object.entries(snippets)) {
      expect(blocks, name).toContain(code);
      expect(page.words, name).toContain(code.replaceAll('\n', ''));
    }
    expect([...page.html.matchAll(/<pre/g)]).toHaveLength(Object.keys(snippets).length);
  });
  test('shows all that the steps need: how to copy the files, the imports, the answer to the button', () => {
    for (const words of ['curl -O https://payeeonly.vercel.app/checkout/payee-only-server.js', "import { createPayment, readPayment } from './payee-only-server.js';", 'await readPayment(order.payment)', 'JSON.stringify({ state, expired })', '"type": "module"']) expect(page.words).toContain(words);
    expect(page.words).not.toContain('pnpm');
  });
  test('shows what the button looks like, in the words that the button has', () => {
    const picture = page.tags.filter((t) => t.attributes.get('role') === 'img' && /The button/.test(t.attributes.get('aria-label') ?? ''));
    expect(picture).toHaveLength(1);
    const source = readFileSync(file('packages/checkout/src/button.ts'), 'utf8');
    for (const words of [PICTURED.note, PICTURED.paid, PICTURED.more]) {
      expect(source).toContain(`'${words}'`);
      expect(page.words).toContain(words);
    }
    for (const line of [PICTURED.strokes, PICTURED.done.slice(PICTURED.done.indexOf('M6.6'))]) expect(source).toContain(line);
    // It is a picture: nothing in it can be pressed or reached.
    expect(page.html.slice(page.html.indexOf('role="img"'), page.html.indexOf('</figure>'))).not.toMatch(/<a |<button|tabindex/);
  });
  test('hands out the files as they were built, and names their checksums', () => {
    const contents = checkoutContents();
    expect([...contents.keys()]).toEqual(['/checkout/payee-only-button.js', '/checkout/payee-only-server.js']);
    for (const [address, content] of contents) {
      expect(content.equals(readFileSync(file(`packages/checkout/dist/${address.split('/').at(-1)}`)))).toBe(true);
      expect(page.words).toContain(createHash('sha256').update(content).digest('hex'));
      expect(page.tags.filter((t) => t.attributes.get('href') === address).map((t) => t.attributes.has('download'))).toEqual([true]);
    }
  });
  test('has one main press, and it leads to the example', () => {
    expect(page.tags.filter((t) => t.attributes.get('data-kind') === 'gold').map((t) => t.attributes.get('href'))).toEqual(['/demo/shop']);
  });
  test('says what the shop has to do itself', () => {
    for (const words of ['readPayment', 'settleCall', 'Refunds are your business', 'tested and not audited', 'up to 500 USDT', 'The payment is public: amount, time and payee.']) expect(page.words).toContain(words);
  });
  test('names no shop that uses it: there is none', () => expect(page.words).not.toMatch(/trusted by|used by|customers|merchants/i));
});

test('files that are not built are named, with what builds them', () => expect(() => checkoutContents(file('docs/'))).toThrow('pnpm --filter @payeeonly/checkout build'));
