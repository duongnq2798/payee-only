// The first four scenes as they stand in the document, before a script and without one, and the still pictures of them.
import { readFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { STILLS, stillsNow } from '../../../scripts/stills.ts';
import { shortHex, usdt } from '../../../src/ground/format.ts';
import { CHECKS, FIRST, SEEN } from '../../../src/landing/first.ts';
import { PRIVACY, Stage } from '../../../src/landing/stage/Stage.tsx';
import { CHECK_GATES, GATE_NAMES } from '../../../src/path/index.ts';
import { SHIELDED } from '../../../src/shared/Stays.tsx';
import { wordsIn } from '../../kit/html.ts';

const html = renderToStaticMarkup(<Stage />);
const scenes = Object.fromEntries(html.split(/(?=<section)/).slice(1).map((part) => [/data-scene="(\w+)"/.exec(part)?.[1] ?? '', part]));
/** Without what only a picture of the page has: the copies of the head, and the writing of the world. */
const wordsOf = (part: string): string => wordsIn(part.replace(/<div class="stage-over"[\s\S]*?<span class="frame-menu">[^<]*<\/span>/g, ' ').replace(/<svg class="stage-world"[\s\S]*?<\/svg>/g, ' '));

describe('the document', () => {
  test('has the four scenes, each named by its heading', () => {
    expect(Object.keys(scenes)).toEqual(['promise', 'shielded', 'crossing', 'checks']);
    for (const part of Object.values(scenes)) expect(part).toContain(`id="${/aria-labelledby="(\w+)"/.exec(part)?.[1]}"`);
  });
  test('says the promise, and has both ways in and the way to a real payment', () => {
    const words = wordsOf(scenes['promise']!);
    for (const said of ['Request USDT, get paid from shielded ZEC', 'Send a link for an exact amount on BNB Chain.', '4 real payments on mainnet', 'Zcash tx', 'BNB Chain tx', 'USDT on BNB Chain']) expect(words).toContain(said);
    expect(scenes['promise']!.match(/data-kind="gold"/g)).toHaveLength(1);
  });
  test('says what stays shielded, and the sentence about privacy whole', () => {
    for (const said of [...SHIELDED, PRIVACY]) expect(wordsOf(scenes['shielded']!)).toContain(said);
  });
  test('says every fact that everybody can see, with the values of the example', () => {
    const words = wordsOf(scenes['crossing']!);
    for (const fact of SEEN) for (const said of [fact.name, 'address' in fact ? shortHex(fact.address) : fact.value, ...('time' in fact ? [fact.time] : [])]) expect(words).toContain(said);
  });
  test('names the six checks in the order of the gates, each with its sentence, and the address whole', () => {
    const words = wordsOf(scenes['checks']!);
    const at = CHECK_GATES.map((id) => words.indexOf(GATE_NAMES[id]));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(at).not.toContain(-1);
    CHECKS.forEach((text) => expect(words.toLowerCase()).toContain(text.replace(/^.*?: /, '').toLowerCase()));
    expect(words).toContain('6 of 6 pass');
    expect(words.replace(/\s/g, '')).toContain(FIRST.address);
  });
  test('marks the example wherever its amount, its address or its result stands', () => {
    for (const [name, part] of Object.entries(scenes)) expect([name, (part.match(/class="example-tag"/g) ?? []).length]).toEqual([name, name === 'shielded' ? 0 : 1]);
  });
  test('hides the writing of the world from a reader: the same words stand in the text', () => {
    expect(html).toContain('<div class="stage-sky" aria-hidden="true">');
    expect(html.match(/<svg class="stage-world"[^>]*>/g)?.every((tag) => tag.includes('aria-hidden="true"'))).toBe(true);
    expect(wordsIn(html)).toContain(`${usdt(FIRST.amount)} USDT`);
  });
  test('has no style attribute', () => expect(html).not.toMatch(/<[^>]+ style=/));
});

describe('the still pictures', () => {
  const now = stillsNow();
  test('are what the world, its camera and the tokens of today give (`tsx scripts/stills.ts`)', () => {
    expect(readdirSync(STILLS).sort()).toEqual(Object.keys(now).sort());
    expect(Object.entries(now).filter(([name, text]) => readFileSync(resolve(STILLS, name), 'utf8') !== text).map(([name]) => name)).toEqual([]);
  });
  test('are files without a script, a style attribute or a text', () => {
    for (const text of Object.values(now)) expect(text).not.toMatch(/<script|<text| style=| on\w+=|href/);
  });
  test('weigh 8 kB at most, each, and every one is used by the style sheet', () => {
    const css = readFileSync(new URL('../../../src/styles/stage.css', import.meta.url), 'utf8');
    for (const [name, text] of Object.entries(now)) {
      expect([name, gzipSync(text).length < 8000]).toEqual([name, true]);
      expect(css).toContain(`/stills/${name}`);
    }
  });
});
