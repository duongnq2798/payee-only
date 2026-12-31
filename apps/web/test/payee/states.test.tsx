// Every state of the two pages as HTML: one heading for the page, one main action, no word that the product may not say.
import { cloneElement, type ReactElement } from 'react';
import { expect, test } from 'vitest';
import type { PageProps } from '../../src/ground/page.ts';
import type { RequestsScreenProps } from '../../src/payee/RequestsScreen.tsx';
import { newScreen, requestsScreen } from '../../src/payee/states.tsx';
import { NEW, REQUESTS } from '../../src/payee/stages.ts';
import { htmlOf, type Html } from '../kit/html.ts';

/** SPEC section 2, and what DIRECTION section 2 replaces. */
const NEVER = /anonym|untrace|guarante|private payment|zero risk|production secure|\binvoice\b|\bvault\b|\bdelivered\b|\bcredited\b|\bdue\b|\bplease\b|!| - | \u2013 |\u2014/i;
const WIDE = /data-wide="true"/g;

function holds(name: string, page: Html, sheets: number): void {
  const seen = page.heard.replaceAll('\u00a0', ' ');
  expect(page.tags.filter((t) => t.name === 'h1'), name).toHaveLength(1);
  expect(page.all('style'), name).toEqual([]);
  expect(NEVER.exec(seen)?.[0], `${name}: ${seen}`).toBeUndefined();
  const [, ...places] = page.html.split('class="sheet-ground');
  expect(places, `sheets of ${name}`).toHaveLength(sheets);
  const ids = page.all('id');
  expect(new Set(ids).size, `ids of ${name}`).toBe(ids.length);
}
const matches = (html: string, what: RegExp): number => (html.match(what) ?? []).length;

test.each(Object.keys(NEW))('%s', async (name) => {
  const make = NEW[name];
  if (!make) throw new Error(name);
  const page = htmlOf(newScreen(await make()));
  holds(name, page, 1);
  // One button in gold, in the place of the main action.
  expect(matches(page.html, /class="row action"/g), name).toBe(1);
  expect(matches(page.html, /data-kind="gold"/g), name).toBe(1);
  expect(page.html, name).not.toContain('data-kind="ink"');
});

test.each(Object.keys(REQUESTS))('%s', async (name) => {
  const make = REQUESTS[name];
  if (!make) throw new Error(name);
  const shown = await make();
  const page = htmlOf(requestsScreen(shown));
  // A sheet is a request, or the place of one: an empty list has none.
  holds(name, page, shown.book && (shown.book.unreadable || shown.book.entries.length === 0) ? 0 : 1);
  const [list = '', sheet = ''] = page.html.split('class="sheet-ground');
  // One gold button on the whole page: the one for all that wait, and otherwise the one on the sheet. An empty list has the way on.
  expect(matches(page.html, /data-kind="gold"/g), name).toBeLessThanOrEqual(1);
  // On a sheet at most one main action. Over the list the one other gold button, and only for two or more.
  expect(matches(sheet, WIDE), name).toBeLessThanOrEqual(1);
  expect(matches(list, WIDE), name).toBeLessThanOrEqual(1);
  const waiting = shown.book?.entries.filter((e) => (e.state?.pending ?? 0n) > 0n).length ?? 0;
  if (matches(list, WIDE) > 0 && shown.settling?.snapshot.settle.at === 'idle') expect(waiting, name).toBeGreaterThan(1);
});

test('that the contracts are not there is said once, and the button that is off refers to it', async () => {
  for (const name of ['new-not-deployed', 'new-not-deployed-filled']) {
    const page = htmlOf(newScreen(await (NEW[name] ?? Promise.reject)()));
    expect(page.words.match(/not on BNB Chain/g), name).toHaveLength(1);
    const { attributes } = page.one('button', 'data-wide');
    expect(attributes.get('aria-disabled'), name).toBe('true');
    expect(page.one('p', 'id', attributes.get('aria-describedby')), name).toBeDefined();
  }
});

test('the receipt of a request that has got money can be looked for, and what comes of it stands on its sheet', async () => {
  const page = async (name: string): Promise<Html> => htmlOf(requestsScreen(await (REQUESTS[name] ?? Promise.reject)()));
  for (const name of ['requests-paid', 'requests-part', 'requests-one-waits']) expect((await page(name)).words, name).toContain('Find the receipt');
  for (const name of ['requests-open', 'requests-expired', 'requests-static', 'requests-not-read']) expect((await page(name)).words, name).not.toContain('Find the receipt');
  expect((await page('requests-finding')).words).toContain('Looking for the receipt');
  const found = await page('requests-found');
  expect(found.words).toContain('Receipt found. Paid on time from shielded funds.');
  expect(found.all('href').some((h) => h.includes('/demo/r#'))).toBe(true);
  expect((await page('requests-found-waits')).words).toContain('Receipt found. Open the receipt');
  // The sheet says that the money waits, and what is so after the settle. The result of the search would go on saying it.
  expect((await page('requests-found-waits')).words).not.toContain('not settled');
  expect((await page('requests-found-nothing')).words).toContain('Not foundNo receipt was found. The index of ZecBlock names no payment');
  expect((await page('requests-found-unread')).words).toContain('Could not checkNo receipt was found, because a public service gave no complete answer');
});

test('that settling needs BNB is said before the link is sent, and on a request that waits for its money', async () => {
  const words = async (name: string): Promise<string> => htmlOf(newScreen(await (NEW[name] ?? Promise.reject)())).words;
  expect(await words('new-empty')).toContain('You settle it, for a little BNB');
  expect(await words('new-created')).toContain('To settle it to your wallet, you or anybody else with this link needs a little BNB for the network fee.');
  const open = htmlOf(requestsScreen(await (REQUESTS['requests-open'] ?? Promise.reject)()));
  expect(open.words).toContain('Settling needs a little BNB for the network fee.');
});

test('what a simulated page shows beside the list waits for the list, which would push it away', async () => {
  const shown = async (name: string): Promise<boolean> => {
    const screen = requestsScreen(await (REQUESTS[name] ?? Promise.reject)());
    return htmlOf(cloneElement(screen as ReactElement<PageProps>, { beside: 'the simulated wallet' })).words.includes('the simulated wallet');
  };
  expect(await shown('requests-static')).toBe(false);
  for (const name of ['requests-reading', 'requests-list', 'requests-empty', 'requests-unreadable']) expect(await shown(name), name).toBe(true);
});

test('an empty list says how it stands with the contracts, and a simulated one offers its examples first', async () => {
  const shown = await (REQUESTS['requests-empty'] ?? Promise.reject)();
  const page = (more: Partial<RequestsScreenProps>): Html => htmlOf(cloneElement(requestsScreen(shown) as ReactElement<RequestsScreenProps>, more));
  const real = page({ name: 'requests', deployed: null });
  expect(real.words).toContain('The contracts are not on BNB Chain yet');
  expect(page({ name: 'requests', deployed: '0x' }).words).not.toContain('The contracts');
  const simulated = page({ name: 'demo/requests', deployed: null, offer: 'the examples' });
  expect(simulated.words).not.toContain('The contracts');
  expect(simulated.words.indexOf('the examples')).toBeLessThan(simulated.words.lastIndexOf('Request a payment'));
  expect(matches(simulated.html, /data-kind="gold"/g)).toBe(0);
});

test('before the script runs both pages say what they are, and nothing that depends on the reader', async () => {
  const first = htmlOf(newScreen(await (NEW['new-static'] ?? Promise.reject)()));
  expect(first.words).toContain('It appears here as soon as the amount and your wallet are right.');
  expect(first.words).not.toMatch(/where you are|UTC \d|\d UTC/);
  const list = htmlOf(requestsScreen(await (REQUESTS['requests-static'] ?? Promise.reject)()));
  expect(list.heard).not.toMatch(/will stand here|Nothing waits/);
});
