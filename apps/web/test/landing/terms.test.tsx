// The page shows docs/TERMS.md between its two lines, word for word.
import { readFileSync } from 'node:fs';
import { TERMS_VERSION } from '@payeeonly/session';
import { expect, test } from 'vitest';
import { TermsPage } from '../../src/terms/TermsPage.tsx';
import { htmlOf } from '../kit/html.ts';

const [, text = ''] = readFileSync(new URL('../../../../docs/TERMS.md', import.meta.url), 'utf8').replaceAll('\r', '').split('\n---\n');
const lines = text
  .split('\n')
  .filter((line) => line.trim() !== '' && !/^\|[-|]+\|$/.test(line))
  .flatMap((line) => (line.startsWith('|') ? line.slice(1, -1).split('|') : [line.replace(/^(?:#+|-) /, '')]))
  .map((line) => line.replace(/\*\*/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim());
const page = htmlOf(<TermsPage name="terms" />);

test('the file has the shape that this test reads', () => {
  expect(lines[0]).toBe('Terms of use');
  expect(lines[1]).toBe(`Version ${TERMS_VERSION}`);
  expect(lines.length).toBeGreaterThan(50);
});

test('word for word, in the same order, and nothing else', () => {
  const blocks = page.html
    .replace(/<nav aria-label="Sections"[\s\S]*?<\/nav>/, '')
    .match(/<main[\s\S]*<\/main>/)![0]
    .replace(/<\/(?:h1|h2|p|li|th|td)>/g, '\n');
  const shown = blocks.replace(/<[^>]*>/g, '').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').split('\n').map((line) => line.trim()).filter(Boolean);
  expect(shown).toEqual(lines);
});

test('the link goes where the file says', () => expect(page.html).toContain(`href="${/\]\((https:[^)]*)\)/.exec(text)![1]}"`));

test('every section is in the list, and the list leads to it', () => {
  const ids = page.tags.filter((t) => t.name === 'section').map((t) => t.attributes.get('id'));
  expect(ids).toHaveLength(10);
  for (const id of ids) expect(page.all('href')).toContain(`#${id}`);
});
