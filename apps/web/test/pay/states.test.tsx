// Every state of the page as HTML: one heading for the page, one main action, no word that the product may not say.
import { expect, test } from 'vitest';
import { SCENES } from '../../src/pay/stages.ts';
import { SHOWN, STATIC, screenOf } from '../../src/pay/states.tsx';
import { htmlOf, type Html } from '../kit/html.ts';

/** SPEC section 2, and what DIRECTION section 2 replaces. */
const NEVER = /anonym|untrace|guarante|private payment|zero risk|production secure|\binvoice\b|\bvault\b|\bdelivered\b|\bcredited\b|\bdue\b|\bplease\b|!| - | \u2013 |\u2014/i;

function holds(name: string, page: Html): void {
  const seen = page.heard.replaceAll('\u00a0', ' ');
  expect(page.tags.filter((t) => t.name === 'h1'), name).toHaveLength(1);
  expect(page.tags.filter((t) => t.name === 'h2'), name).toHaveLength(1);
  expect(page.all('style'), name).toEqual([]);
  expect(NEVER.exec(seen)?.[0], `${name}: ${seen}`).toBeUndefined();
  // One place for the main action, with one wide button or one sentence in it.
  const place = page.html.split('class="row action"');
  expect(place, name).toHaveLength(2);
  expect((place[1]?.match(/data-wide="true"/g) ?? []).length + (place[1]?.match(/class="action-text"/g) ?? []).length, name).toBe(1);
  expect(place[0], name).not.toContain('data-wide');
}

test('the static HTML', () => holds('static', htmlOf(STATIC)));

test.each(Object.keys(SHOWN))('%s', async (name) => {
  const shown = SHOWN[name];
  if (!shown) throw new Error(name);
  holds(name, htmlOf(screenOf(await SCENES[shown.scene](), shown)));
});
