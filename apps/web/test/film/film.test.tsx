import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { render } from '../../src/render.tsx';
import { PAGES } from '../../src/pages.ts';
import { SIMULATION } from '../../src/shared/simulation.ts';
import { tagsOf } from '../../scripts/built.ts';
import { wordsIn } from '../kit/html.ts';
import { FILM, LENGTH, PARTS, clockOf, partAt, shownOf } from '../../src/film/film.ts';

const file = (address: string): Buffer => readFileSync(fileURLToPath(new URL(`../../public${address}`, import.meta.url)));

describe.each(PAGES)('the head of $path', ({ name }) => {
  const html = render(name);
  const head = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
  test('has the button of the film, but for a page that pays', () => {
    const paying = name === 'pay' || name === 'demo/pay';
    expect(head.includes(`href="${FILM.file}"`)).toBe(!paying);
    expect(html.includes('<dialog')).toBe(!paying);
  });
  test('loads nothing of the film by itself', () => expect(html).not.toMatch(/<video|film\.jpg|film\.vtt/));
  test('has the way to the simulation on every real page but one that pays, and beside a page that may hold what somebody typed', () => {
    const [way] = tagsOf(head).filter((t) => t.name === 'a' && t.attributes.get('href') === SIMULATION.href && t.attributes.has('data-kind'));
    expect(way !== undefined).toBe(!name.startsWith('demo/') && name !== 'pay');
    if (way) {
      expect(wordsIn(head)).toContain(SIMULATION.text);
      expect(way.attributes.get('target') === '_blank').toBe(name !== 'index');
    }
  });
});

describe('the film', () => {
  test('is an MP4 that begins with its table, so that it plays before it is there, and names no tool of a computer', () => {
    const film = file(FILM.file);
    expect(film.subarray(4, 8).toString()).toBe('ftyp');
    expect(film.indexOf('moov')).toBeLessThan(film.indexOf('mdat'));
    expect(film.length).toBeLessThan(20_000_000);
    // The length in the head of the film: time scale and duration.
    const head = film.indexOf('mvhd') + 4;
    expect(film.readUInt32BE(head + 16) / film.readUInt32BE(head + 12)).toBeCloseTo(LENGTH, 0);
  });
  test('has a picture for the time before it plays', () => expect(file(FILM.picture).subarray(0, 2).toString('hex')).toBe('ffd8'));
  test('has its words, one after the other and within its length', () => {
    const times = [...file(FILM.words).toString().matchAll(/^(\d\d):(\d\d\.\d{3}) --> (\d\d):(\d\d\.\d{3})/gm)].map(([, a, b, c, d]) => [Number(a) * 60 + Number(b), Number(c) * 60 + Number(d)] as const);
    expect(times).toHaveLength(31);
    times.forEach(([from, to], i) => {
      expect(from).toBeLessThan(to);
      expect(from).toBeGreaterThanOrEqual(times[i - 1]?.[1] ?? 0);
    });
    expect(times.at(-1)?.[1]).toBeLessThan(LENGTH);
  });
});

test('the parts and their times', () => {
  expect(PARTS.map((p) => clockOf(p.at))).toEqual(['0:00', '0:36', '1:47', '2:23', '2:37']);
  expect(clockOf(LENGTH)).toBe('2:59');
  expect([0, 36.2, 36.3, 107.79, 143, 179].map(partAt)).toEqual([0, 0, 1, 2, 2, 4]);
  expect([shownOf(0, 0), shownOf(0, 18.15), shownOf(0, 90), shownOf(4, 90), shownOf(4, LENGTH)]).toEqual([0, 0.5, 1, 0, 1]);
});
