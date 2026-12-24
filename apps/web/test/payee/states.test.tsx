// Every state of the two pages as HTML: one heading for the page, one main action, no word that the product may not say.
import { cloneElement, type ReactElement } from 'react';
import { expect, test } from 'vitest';
import type { PageProps } from '../../src/ground/page.ts';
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
  // One black button in the place of the main action.
  expect(matches(page.html, /class="row action"/g), name).toBe(1);
  expect(matches(page.html, /<button[^>]*data-kind="ink"/g), name).toBe(1);
  expect(page.html, name).not.toContain('data-kind="public"');
});

test.each(Object.keys(REQUESTS))('%s', async (name) => {
  const make = REQUESTS[name];
  if (!make) throw new Error(name);
  const shown = await make();
  const page = htmlOf(requestsScreen(shown));
  // A sheet is a request, or the place of one: an empty list has none.
  holds(name, page, shown.book && (shown.book.unreadable || shown.book.entries.length === 0) ? 0 : 1);
  const [list = '', sheet = ''] = page.html.split('class="sheet-ground');
  // One orange button on the whole page: the one for all that wait, and otherwise the one on the sheet.
  expect(matches(page.html, /data-kind="public"/g), name).toBeLessThanOrEqual(1);
  // On a sheet at most one main action. Over the list the one other orange button, and only for two or more.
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

test('before the script runs both pages say what they are, and nothing that depends on the reader', async () => {
  const first = htmlOf(newScreen(await (NEW['new-static'] ?? Promise.reject)()));
  expect(first.words).toContain('It appears here as soon as the amount and your wallet are right.');
  expect(first.words).not.toMatch(/where you are|UTC \d|\d UTC/);
  const list = htmlOf(requestsScreen(await (REQUESTS['requests-static'] ?? Promise.reject)()));
  expect(list.heard).not.toMatch(/will stand here|Nothing waits/);
});
