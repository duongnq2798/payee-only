import { renderToReadableStream } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { tagsOf } from '../../scripts/built.ts';
import { FILM } from '../../src/film/film.ts';
import { DEPLOYED } from '../../src/ground/deployment.ts';
import { REPOSITORY, bnbTx, zcashTx } from '../../src/ground/links.ts';
import { LandingPage } from '../../src/landing/LandingPage.tsx';
import { PAYMENTS } from '../../src/landing/facts.ts';
import { STATES } from '../../src/landing/states.tsx';
import { PRIVACY } from '../../src/landing/stage/Stage.tsx';
import { htmlOf, wordsIn } from '../kit/html.ts';

/** With what the sessions make behind it. */
async function rendered(element: (typeof STATES)[number]['element']): Promise<string> {
  const stream = await renderToReadableStream(element);
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<script[\s\S]*?<\/script>/g, '');
}
const pages = new Map(await Promise.all(STATES.map(async (s) => [s.name, await rendered(s.element)] as const)));
const FORBIDDEN = /anonym\w*|untrace\w*|guarante\w*|private\s+payment|zero[\s-]+risk|production[\s-]+secure|please|error \w+|!|\u2013|\u2014|\b(?:bill|invoice|merchant|customer|recipient|delivered|credited|completed)s?\b/i;
/** Code and the ids in it have words of their own. */
const texts = (html: string): string => wordsIn(html.replace(/<pre[\s\S]*?<\/pre>/g, ''));

test('every state has a name of its own', () => expect(pages.size).toBe(STATES.length));

describe.each([...pages])('%s', (name, html) => {
  test('one heading of the page', () => expect(html.match(/<h1/g)).toHaveLength(1));
  test('at most one main action on the sheet', () => {
    const actions = html.match(/<div class="row action[\s\S]*?<\/button>/g) ?? [];
    expect(actions).toHaveLength(html.includes('class="sheet') ? 1 : 0);
    const sheet = html.match(/<div class="sheet[\s\S]*?<\/section>/)?.[0] ?? '';
    expect((sheet.match(/data-kind="gold"/g) ?? []).length).toBeLessThanOrEqual(1);
  });
  test('at most one gold press in a part of the page', () => {
    const parts = html.split(/(?=<section)/).slice(1).map((part) => (part.match(/data-kind="gold"/g) ?? []).length);
    expect(parts.length).toBeGreaterThanOrEqual(html.includes('class="stage"') ? 10 : 0);
    expect(parts.filter((n) => n > 1)).toEqual([]);
  });
  test('no forbidden word', () => expect(texts(html).match(FORBIDDEN)).toBeNull());
  test('no style attribute', () => expect(html).not.toMatch(/<[^>]+ style=/));
  test('the example says once that it is one', () => expect((html.match(/Example\. Nothing is sent\./g) ?? []).length).toBe(/^(?:request|payment|receipt|cheat)/.test(name) ? 1 : 0));
});

describe('the page before anything is pressed', () => {
  const { html, words, heard, tags } = htmlOf(<LandingPage name="index" />);
  /** Without its foot, which is that of every page. */
  const main = html.slice(0, html.indexOf('<footer'));
  test('says the sentence about privacy word for word', () => expect(words).toContain(PRIVACY));
  test('names the route once in its text', () => expect(wordsIn(main).match(/NEAR Intents/g)).toHaveLength(1));
  test('shows and says only the first of the three views', () => {
    expect(heard).toContain('New request');
    expect(heard).not.toContain('You send');
  });
  test('goes to every way on', () => {
    const links = tags.filter((t) => t.name === 'a').map((t) => t.attributes.get('href'));
    for (const to of ['/new', '/demo/new', '/demo/r', '/terms']) expect(links).toContain(to);
  });
  test('names the amount of the wallet as the most a payment takes, and what the page showed before as less', () => {
    expect(words).toContain('The amount of ZEC that the wallet shows is the most the payment takes, apart from the network fee of Zcash. It can be up to 2% higher than the amount that the page showed before.');
  });
  test('comes to the payments after the six checks, says under them what the contract is not, and after the example what was counted for others', () => {
    const order = ['Six checks, one address', 'Payments on mainnet', 'Between our own wallets, as a test with real money.', 'Tested, not audited', 'Contract on BNB Chain', 'tests pass.', 'One cent more is another address', 'One request, three people', '472 of 473', 'Any contract on BNB Chain can wait'].map((name) => words.indexOf(name));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
  test('says that the reviews were made by AI agents', () => expect(words).toContain('Eight hostile reviews by AI agents'));
  test('leads to the command line only where somebody can open it', () => expect(html.includes('/packages/verify-cli"')).toBe(REPOSITORY !== null));
  test('the gold button of the first scene leads to what works today, and the last button of the page too', () => {
    // The copies of the head are pictures of it.
    const own = tagsOf(html.replace(/<div class="head-over"[\s\S]*?<span class="frame-menu">/g, ''));
    const ways = own.filter((t) => t.name === 'a' && t.attributes.get('data-kind') !== undefined && ['/new', '/demo/new', '#three'].includes(t.attributes.get('href') ?? ''));
    const [now, other] = DEPLOYED === null ? ['/demo/new', '/new'] : ['/new', '/demo/new'];
    // The first is in the head of the page, and always the one that needs no wallet. In the first scene that one leads to the example.
    const here = (to: string | undefined): string | undefined => (to === '/demo/new' ? '#three' : to);
    expect(ways.map((t) => [t.attributes.get('href'), t.attributes.get('data-kind')])).toEqual([['/demo/new', 'outline'], [here(now), 'gold'], [here(other), 'outline'], [now, 'gold'], [other, 'outline']]);
  });
  test('shows the verdict on the example before a script runs', () => {
    expect(words).toContain('Paid on time from shielded funds');
    expect(words).toContain('All six checks pass.');
  });
  test('leads to the proof and the newest real payment in the first part, and to every receipt at the evidence', () => {
    const first = html.slice(html.indexOf('id="promise"'), html.indexOf('id="stays"'));
    const newest = PAYMENTS[0]!;
    for (const to of ['/live', zcashTx(newest.zcashTxid), bnbTx(newest.settledIn)]) expect(first).toContain(`href="${to}"`);
    expect(wordsIn(first)).toContain(`${PAYMENTS.length} real payments on mainnet`);
    for (const p of PAYMENTS) expect(main.split(`href="/r#${p.receipt}"`)).toHaveLength(2);
  });
  test('says in the first part, and with a way to the evidence, that nothing is on BNB Chain yet', () => {
    const first = html.slice(html.indexOf('id="promise"'), html.indexOf('id="stays"'));
    expect(first.includes('<a class="link" href="#evidence">The contracts are not on BNB Chain yet</a>')).toBe(DEPLOYED === null);
    expect(html).toContain('id="evidence"');
  });
  test('draws one point for each payment that was counted, in both of its fields', () => {
    const fields = html.match(/<svg class="points [\s\S]*?<\/svg>/g) ?? [];
    expect(fields.map((f) => [(f.match(/h0/g) ?? []).length, (f.match(/<circle/g) ?? []).length])).toEqual([[472, 1], [472, 1]]);
  });
  test('the head over a clear ground is the head itself, in words, looks and ways', () => {
    /** The elements with their classes, addresses and words. The film opens from the head itself: there the pointer goes through. */
    const parts = (part: string): string[] => [...part.matchAll(/<\w+([^>]*)>([^<]*)/g)].map((m) => ['class', 'href', 'data-kind', 'd'].map((name) => new RegExp(`\\b${name}="([^"]*)"`).exec(m[1]!)?.[1] ?? '').join('|') + m[2]);
    const head = /<header[\s\S]*?<\/header>/.exec(html)![0].replace(/<dialog[\s\S]*?<\/dialog>/, '');
    const copies = html.split(/<div class="head-over"[^>]*>/).slice(1);
    // Of the four still scenes the three with a clear ground, the page that moves, the clear half, and the close.
    expect(copies).toHaveLength(6);
    for (const copy of copies) expect(parts(copy).slice(0, parts(head).length)).toEqual(parts(head).map((p) => p.replace(FILM.file, '')));
    expect(html.match(/<div class="head-over"[^>]*>/g)).toEqual(Array(6).fill('<div class="head-over" aria-hidden="true" inert="">'));
  });
  test('says once what the name means', () => expect(words.match(/Two strokes across a cheque/g)).toHaveLength(1));
  test('its headings go down by one level at a time', () => {
    const levels = [...html.matchAll(/<h([1-6])/g)].map((m) => Number(m[1]));
    levels.forEach((level, i) => expect(level - (levels[i - 1] ?? 0)).toBeLessThanOrEqual(1));
  });
});
