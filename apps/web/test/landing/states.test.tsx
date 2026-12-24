import { renderToReadableStream } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { DEPLOYED } from '../../src/ground/deployment.ts';
import { REPOSITORY } from '../../src/ground/links.ts';
import { LandingPage } from '../../src/landing/LandingPage.tsx';
import { STATES } from '../../src/landing/states.tsx';
import { PRIVACY } from '../../src/landing/Visible.tsx';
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
    expect((html.match(/data-kind="public"/g) ?? []).length).toBeLessThanOrEqual(1);
  });
  test('no forbidden word', () => expect(texts(html).match(FORBIDDEN)).toBeNull());
  test('no style attribute', () => expect(html).not.toMatch(/<[^>]+ style=/));
  test('the example says once that it is one', () => expect((html.match(/Example\. Nothing is sent\./g) ?? []).length).toBe(/^(?:request|payment|receipt)/.test(name) ? 1 : 0));
});

describe('the page before anything is pressed', () => {
  const { html, words, heard, tags } = htmlOf(<LandingPage name="index" />);
  test('says the sentence about privacy word for word', () => expect(words).toContain(PRIVACY));
  test('names the route once', () => expect(words.match(/NEAR Intents/g)).toHaveLength(1));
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
  test('says what is missing before it says what is counted', () => {
    const order = ['Contract on BNB Chain', 'Payments on mainnet', 'Shielded ZEC on this route', 'Tests of the code'].map((name) => words.indexOf(name));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
  test('says that the reviews were made by AI agents', () => expect(words).toContain('Eight hostile reviews by AI agents'));
  test('names no folder of a repository that nobody can open', () => expect(words.includes('packages/')).toBe(REPOSITORY !== null));
  test('the dark button of the hero leads to what works today', () => {
    const hero = tags.filter((t) => t.name === 'a' && t.attributes.get('data-kind') !== undefined && ['/new', '/demo/new'].includes(t.attributes.get('href') ?? '')).slice(-2);
    expect(hero.map((t) => [t.attributes.get('href'), t.attributes.get('data-kind')])).toEqual(DEPLOYED === null ? [['/demo/new', 'ink'], ['/new', 'outline']] : [['/new', 'ink'], ['/demo/new', 'outline']]);
  });
  test('its headings go down by one level at a time', () => {
    const levels = [...html.matchAll(/<h([1-6])/g)].map((m) => Number(m[1]));
    levels.forEach((level, i) => expect(level - (levels[i - 1] ?? 0)).toBeLessThanOrEqual(1));
  });
});
