import { renderToReadableStream } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { shortHex } from '../../src/ground/format.ts';
import { Cent } from '../../src/landing/Cent.tsx';
import { cheatView, type CheatSnapshot } from '../../src/landing/cheat.ts';
import { CHEATS } from '../../src/landing/stages.ts';
import type { CheatActions } from '../../src/landing/useCheat.ts';
import { GATE_NAMES } from '../../src/path/index.ts';
import { wordsIn } from '../kit/html.ts';

const NO_ACTIONS: CheatActions = { touch() {}, type() {}, amount() {}, payee() {}, expiry() {}, back() {} };
const made = await Promise.all(
  CHEATS.map(async ({ name, make }) => {
    const snapshot: CheatSnapshot = await make();
    const stream = await renderToReadableStream(<Cent snapshot={snapshot} actions={NO_ACTIONS} />);
    await stream.allReady;
    return [name, snapshot, (await new Response(stream).text()).replace(/<!-- -->/g, '')] as const;
  }),
);
const textOf = (html: string, mark: string): string | undefined => new RegExp(`class="${mark}"[^>]*>([^<]*)`).exec(html)?.[1]?.replace(/&#x27;/g, "'");

describe.each(made)('%s', (_, snapshot, html) => {
  const { state, headline, why, wrong, changed } = cheatView(snapshot);
  test('the gate that is shut is the one that the checks name', () => {
    expect(/data-gate="(\w+)"/.exec(html)?.[1]).toBe({ paid: 'open', refused: 'shut' }[state as string] ?? 'waits');
    expect(textOf(html, 'cent-name')).toBe(state === 'refused' && snapshot.verdict.by ? GATE_NAMES[snapshot.verdict.by.id] : 'Six checks');
  });
  test('an amount that nothing was paid for is hollow', () => expect(html.includes('data-hollow')).toBe(state !== 'paid'));
  test('the address is there as a whole for a reader, or the word that there is none', () => {
    const address = snapshot.looked ? snapshot.looked.address : snapshot.verdict.address;
    expect(textOf(html, 'sr-only select-none') ?? null).toBe(address);
    expect(html.includes('It appears again as soon as the terms are right.')).toBe(address === null);
  });
  test('says the verdict and its sentence, which the field names when the amount is wrong', () => {
    expect(wordsIn(html)).toContain(headline);
    expect(wordsIn(html)).toContain(why.replace('\u2026', '\u2026\u2060'));
    expect(html.includes('aria-describedby="cent-why"')).toBe(wrong);
  });
  test('names the other two terms, and what puts all back', () => {
    expect(html).toContain(`aria-label="Payee ${shortHex(snapshot.typed.payee)}.`);
    expect(/<button[^>]*cent-back[^>]*>/.exec(html)?.[0].includes('aria-disabled')).toBe(!changed.any);
  });
  test('no style attribute, and its picture is not read out', () => {
    expect(html).not.toMatch(/<[^>]+ style=/);
    expect(html).toMatch(/class="cent-picture" aria-hidden="true"/);
  });
});

test('all three of its gates are among the states', () => expect(new Set(made.map(([, , html]) => /data-gate="(\w+)"/.exec(html)?.[1]))).toEqual(new Set(['open', 'shut', 'waits'])));
