import { describe, expect, test } from 'vitest';
import { words } from '../../scripts/check-dist.ts';
import { tree } from '../../src/entries/kit.tsx';
import { whole } from '../../src/ground/start.tsx';
import * as kit from '../../src/kit/index.ts';
import { htmlOf, wordsIn } from './html.ts';

const page = htmlOf(whole(tree));

describe('the page /_kit', () => {
  test('shows every part under its name and its import line', () => {
    const names = page.all('data-part');
    expect(names.flatMap((n) => n.split(', ')).sort()).toEqual([...Object.keys(kit), 'Code'].sort());
    // The code stands in a file of its own, so that /pay can load it later.
    for (const n of names) expect(page.words).toContain(`import { ${n} } from '../kit/${n === 'Code' ? 'code.tsx' : 'index.ts'}';`);
  });
  test('holds nothing the policy refuses', () => {
    expect(page.tags.filter((t) => ['style', 'script', 'img'].includes(t.name))).toEqual([]);
    expect(page.tags.flatMap((t) => [...t.attributes.keys()]).filter((a) => a === 'style' || a.startsWith('on'))).toEqual([]);
    expect(page.all('href').filter((a) => !/^[/#]/.test(a))).toEqual([]);
  });
  test('has no id twice, and every reference leads to one', () => {
    const ids = page.all('id');
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    const meant = ['for', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'popovertarget'].flatMap(page.all).flatMap((v) => v.split(' '));
    expect(meant.filter((id) => !ids.includes(id))).toEqual([]);
  });
  test('has words on every button and link, and a name on every sheet, dialog, table and drawing', () => {
    const pressed = [...page.html.matchAll(/<(button|a) ([^>]*)>(.*?)<\/\1>/gs)];
    expect(pressed.length).toBeGreaterThan(50);
    expect(pressed.filter(([, , attributes = '', inside = '']) => wordsIn(inside).trim() === '' && !/aria-label="[^"]/.test(attributes))).toEqual([]);
    const named = page.tags.filter((t) => ['img', 'dialog', 'table', 'tablist', 'tabpanel'].includes(t.attributes.get('role') ?? '') || t.name === 'section' || t.name === 'nav');
    expect(named.filter((t) => !t.attributes.get('aria-label') && !t.attributes.get('aria-labelledby'))).toEqual([]);
  });
  test('speaks plainly and claims nothing that docs/SPEC.md forbids', () => {
    expect(words(new Map([['/kit.html', Buffer.from(page.html)]]))).toEqual([]);
    expect(page.words).not.toMatch(/!|\bplease\b| [-\u2013\u2014] /i);
  });
});
