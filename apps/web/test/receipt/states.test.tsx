import { renderToReadableStream } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { ReceiptPage } from '../../src/receipt/ReceiptPage.tsx';
import { STATES } from '../../src/receipt/states.tsx';
import { htmlOf, wordsIn } from '../kit/html.ts';

/** With what the sessions make behind it. */
async function rendered(element: (typeof STATES)[number]['element']): Promise<string> {
  const stream = await renderToReadableStream(element);
  await stream.allReady;
  // What waited comes after its place, with a script that this app never needs: its documents wait for nothing.
  return (await new Response(stream).text()).replace(/<script[\s\S]*?<\/script>/g, '');
}
const pages = new Map(await Promise.all(STATES.map(async (s) => [s.name, await rendered(s.element)] as const)));
const FORBIDDEN = /anonym\w*|untrace\w*|guarante\w*|private\s+payment|zero[\s-]+risk|production[\s-]+secure|please|error \w+|!/i;

test('every state has a name of its own', () => expect(pages.size).toBe(STATES.length));

describe.each([...pages])('%s', (name, html) => {
  const words = wordsIn(html);
  test('one heading of the page', () => expect(html.match(/<h1/g)).toHaveLength(1));
  test('at most one main action', () => {
    // Each of them has the full width of the sheet; the others are outlined.
    expect((html.match(/data-kind="(?:ink|gold)"/g) ?? []).length).toBeLessThanOrEqual(1);
  });
  test('no forbidden word', () => expect(words.match(FORBIDDEN)).toBeNull());
  test('no style attribute', () => expect(html).not.toMatch(/<[^>]+ style=/));
  test('no link to a place on the page: the address holds the receipt', () => expect([...html.matchAll(/href="(#[^"]*)"/g)].map((m) => m[1]).filter((h) => h !== '#main')).toEqual([]));
  test('a band where there is a receipt, and none where there is none', () => expect(html.includes('Everyone can see')).toBe(!name.startsWith('paste')));
  test('no link to an explorer from a simulated receipt', () => {
    if (name.startsWith('real')) expect(html).toContain('Paid on time from shielded funds');
    // The foot of a real page leads to the contract.
    if (!name.startsWith('real')) expect(html.slice(0, html.indexOf('<footer'))).not.toMatch(/href="https:\/\/(?:bscscan|blockchair)/);
  });
});

test('the band stands before the checks: whoever reads on a phone sees first what is public', () => {
  const page = pages.get('paid') ?? '';
  expect(page.indexOf('Everyone can see')).toBeLessThan(page.indexOf('Six checks'));
});

test('a request that was just settled here says it in one sentence, with its transaction', () => {
  const words = wordsIn(pages.get('settle-done') ?? '').replaceAll('\u00a0', ' ');
  expect(words).toMatch(/48\.50 USDT moved to the payee\.\s+Transaction/);
  expect(words.match(/\bTransaction\b(?! id)/g)).toHaveLength(1);
});

test('an amount is solid once it is paid, and hollow before', () => {
  const hollow = (name: string): boolean => /class="amount"[^>]*data-hollow/.test(pages.get(name) ?? '');
  expect(['paid', 'waits', 'in-progress', 'refunded'].map(hollow)).toEqual([false, false, true, true]);
});

test('on a simulated page the example comes first, and the press of the form steps back', () => {
  const page = pages.get('paste-simulated') ?? '';
  expect(page.indexOf('the offer of an example')).toBeLessThan(page.indexOf('Paste the link here'));
  expect(page).not.toMatch(/data-kind="gold"/);
  // Beside a receipt there is nothing to offer.
  expect(pages.get('paid')).not.toContain('the offer of an example');
});

test('the static document says nothing about a payment', () => {
  const { words, html } = htmlOf(<ReceiptPage name="r" />);
  // Nothing is checked before the script runs, and without one nothing ever is.
  expect(words).toContain('Waiting');
  const [shown = '', buttons = ''] = html.split('<div class="print:hidden invisible">');
  expect(shown).not.toMatch(/mark-quarter|<button[^>]*data-kind/);
  expect(buttons).toContain('Copy the link');
  expect(words).not.toMatch(/Paid|Pass|Refused|\d\d:\d\d/);
  expect(html).not.toMatch(/ style=/);
});

test('the signature of the payer stands beside the verdict, and the link of the page keeps it', () => {
  const words = (name: string): string => wordsIn(pages.get(name) ?? '').replaceAll('\u00a0', ' ');
  expect(words('signed')).toContain('Signed by the payer');
  expect(words('signed')).toContain('Order 4711, for Mara');
  expect(words('signed-by-another')).toContain('Not signed by the payer');
  // Whoever changed the note has said nothing that a reader should see as said by the payer.
  expect(words('signed-by-another')).not.toContain('Order 4712');
  expect(words('signed-unread')).toContain('could not find out whether the refund address');
  expect(words('paid')).not.toContain('Who paid');
  const verdict = (name: string): string | undefined => /<h2[^>]*>(.*?)<\/h2>/.exec((pages.get(name) ?? '').split('id="verdict"')[1] ?? pages.get(name) ?? '')?.[1];
  expect(verdict('signed-by-another')).toBe(verdict('paid'));
});
