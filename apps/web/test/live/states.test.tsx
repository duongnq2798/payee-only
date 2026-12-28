import { renderToReadableStream } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { PAYMENTS, SURVEY } from '../../src/landing/facts.ts';
import { LivePage } from '../../src/live/LivePage.tsx';
import again from '../../../../spikes/06-shielded-deposit-survey/evidence/points-2026-12-27.json' with { type: 'json' };
import { AGAIN, DEPOSITS, bandsOf, shareOf } from '../../src/live/deposits.ts';
import { STATES } from '../../src/live/states.tsx';
import { changeOf, scaleOf, wholeZec } from '../../src/live/view.ts';
import { htmlOf, wordsIn } from '../kit/html.ts';

async function rendered(element: (typeof STATES)[number]['element']): Promise<string> {
  const stream = await renderToReadableStream(element);
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<script[\s\S]*?<\/script>/g, '');
}
const pages = new Map(await Promise.all(STATES.map(async (s) => [s.name, await rendered(s.element)] as const)));
const words = (name: string): string => wordsIn(pages.get(name) ?? '').replaceAll('\u00a0', ' ');
const FORBIDDEN = /anonym\w*|untrace\w*|guarante\w*|private\s+payment|zero[\s-]+risk|production[\s-]+secure|please|error \w+|!|\u2013|\u2014|NaN|undefined|Infinity/i;

describe.each([...pages])('%s', (_, html) => {
  test('one heading of the page', () => expect(html.match(/<h1/g)).toHaveLength(1));
  test('no forbidden word', () => expect(wordsIn(html).match(FORBIDDEN)).toBeNull());
  test('no style attribute', () => expect(html).not.toMatch(/<[^>]+ style=/));
  test('what was measured says when', () => {
    expect(wordsIn(html)).toContain('Measured 22 and 23 Dec 2026');
    expect(wordsIn(html)).toContain('Measured 25 and 26 Dec 2026');
  });
});

test('the static document claims no number of now and no verdict', () => {
  const { words: said, html } = htmlOf(<LivePage name="live" />);
  expect(said).toContain('0 of 4 checked');
  expect(said).not.toMatch(/Live, |Paid on time|ago|pass/);
  expect(html).not.toMatch(/ style=/);
});

test('a silent service is never shown as live', () => {
  for (const name of ['silent', 'fell-silent']) {
    expect(words(name)).not.toMatch(/Live, read/);
    for (const who of ['ZecBlock', 'BNB Chain', 'NEAR']) expect(words(name)).toMatch(new RegExp(`No (new )?number from ${who}`));
  }
  expect(words('silent').match(/No answer yet/g)).toHaveLength(2);
  expect(words('fell-silent')).toContain('Last read 05:06 UTC');
  expect(words('fell-silent')).toContain('Live, 2 of 4 pass');
});

test('the table says only what the checks said', () => {
  expect(words('all')).toContain('Live, 4 of 4 pass');
  expect(words('checking')).toContain('1 of 4 checked');
  expect(words('checking').match(/Paid on time from shielded funds/g)).toHaveLength(1);
});

test('the points are those of the survey that README.md names', () => {
  const { points, deposits, credited, seconds } = DEPOSITS;
  expect([deposits, credited, points.length]).toEqual([SURVEY.of, SURVEY.credited, SURVEY.of]);
  // Pairs of an amount and seconds inside the plot, and nothing else about anybody.
  for (const p of points) {
    expect(p).toHaveLength(2);
    expect(p[0]).toBeLessThan(1000);
    expect(p[1] ?? 0).toBeLessThan(270);
    if (p[1] !== null) expect(p[0]).toBeGreaterThanOrEqual(0.001);
  }
  const sorted = points.flatMap(([, s]) => (s === null ? [] : [s])).toSorted((a, b) => a - b);
  expect(sorted).toHaveLength(credited);
  expect([shareOf(sorted, 0.5), shareOf(sorted, 0.9), sorted[0], sorted.at(-1)]).toEqual([seconds.median, seconds.p90, seconds.shortest, seconds.longest]);
  expect(bandsOf(points).reduce((sum, b) => sum + b.deposits, 0)).toBe(deposits);
});

test('the later count is the one of its file, and both days refused only what was below the minimum', () => {
  expect([again.deposits, again.credited, again.seconds.median]).toEqual([AGAIN.deposits, AGAIN.credited, AGAIN.half]);
  expect(shareOf(again.points.flatMap(([, s]) => s ?? []).toSorted((a, b) => a - b), 0.5)).toBe(AGAIN.half);
  for (const { points } of [again, DEPOSITS]) for (const [zec, seconds] of points) expect(seconds === null).toBe((zec ?? 0) < 0.001);
});

test('the word four is the number of the payments', () => expect(PAYMENTS).toHaveLength(4));

test('numbers as a person reads them', () => {
  expect(wholeZec(14_249_586_995_415n)).toBe('142,495\u00a0ZEC');
  const level = (zec: bigint) => ({ time: 0, zat: zec * 100_000_000n });
  expect(changeOf([level(5n), level(7n)])).toBe('+2\u00a0ZEC');
  expect(changeOf([level(1007n), level(5n)])).toBe('\u22121,002\u00a0ZEC');
});

test.each([[[141_750.2, 142_495]], [[5, 5]], [[0, 1]], [[71_000, 142_110]], [[142_494.9, 142_495.1]], [[999, 1001]]])('a scale holds its values between round lines: %j', (values) => {
  const { at, ticks } = scaleOf(values);
  expect(ticks.every(Number.isInteger)).toBe(true);
  expect(ticks.length).toBeGreaterThanOrEqual(2);
  expect(ticks.length).toBeLessThanOrEqual(5);
  for (const v of values) {
    expect(at(v)).toBeGreaterThanOrEqual(0);
    expect(at(v)).toBeLessThanOrEqual(1);
  }
  expect(at(ticks[0] as number)).toBeCloseTo(0);
  expect(at(ticks.at(-1) as number)).toBeCloseTo(1);
});
