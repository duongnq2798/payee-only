import { beforeAll, describe, expect, test } from 'vitest';
import { BandScreen } from '../../src/demo/SimulationBand.tsx';
import { OfferScreen } from '../../src/demo/SimulationOffer.tsx';
import { SideScreen } from '../../src/demo/SimulationSide.tsx';
import type { StageSnapshot } from '../../src/demo/stage.ts';
import { others, payments } from '../../src/demo/stages.ts';
import { STATES } from '../../src/demo/states.tsx';
import { bandOf, offerOf, sideOf } from '../../src/demo/view.ts';
import type { PageName } from '../../src/pages.ts';
import { htmlOf, type Html } from '../kit/html.ts';

let all: Array<[string, PageName, StageSnapshot | null]>;
beforeAll(async () => {
  const [pay, other] = await Promise.all([payments(), others()]);
  all = [
    ...(['demo/new', 'demo/pay', 'demo/r', 'demo/requests', 'demo/shop'] as const).map((page): [string, PageName, null] => [`${page} static`, page, null]),
    ...Object.entries({ ...pay, ...other }).map(([name, s]): [string, PageName, StageSnapshot] => [name, s.page, s]),
    ['making', 'demo/requests', { ...other.requests, making: true }],
    ['failed', 'demo/r', { ...other.r, failed: true }],
  ];
});
const band = (page: PageName, s: StageSnapshot | null): Html => htmlOf(<BandScreen view={bandOf(page, s)} holdTime={() => {}} />);
const side = (page: PageName, s: StageSnapshot | null): Html => htmlOf(<SideScreen view={sideOf(page, s)} actions={null} />);

const FORBIDDEN = /anonymous|untraceable|private payment|zero risk|production secure|guaranteed|please|undefined|NaN|\[object|!|[–—]/i;

test('the offer of an empty page is its one gold button, and says why there is no example', () => {
  const offer = (page: PageName, s: StageSnapshot | null): Html => htmlOf(<OfferScreen offer={offerOf(page, s)} off={s === null} example={() => {}} />);
  const at = (name: string): StageSnapshot => all.find(([n]) => n === name)?.[2] as StageSnapshot;
  for (const [page, s] of [['demo/requests', null], ['demo/r', null], ['demo/requests', at('requests')], ['demo/requests', at('making')], ['demo/r', at('r')], ['demo/r', at('failed')]] as const) {
    const { words, all: attributes } = offer(page, s);
    expect(attributes('data-kind')).toEqual(['gold']);
    expect(words).not.toMatch(FORBIDDEN);
  }
  expect(offer('demo/r', at('failed')).words).toContain('The example could not be made');
  expect(offer('demo/r', null).html).toContain('invisible');
});

describe('in every state', () => {
  test('no forbidden word, and no attribute that the policy refuses', () => {
    for (const [name, page, s] of all) {
      for (const { words, tags } of [band(page, s), side(page, s)]) {
        expect(words, name).not.toMatch(FORBIDDEN);
        expect(tags.filter((t) => t.attributes.has('style')), name).toEqual([]);
      }
    }
  });
  test('the band says what this is, and leads out of it', () => {
    for (const [name, page, s] of all) {
      const { words, all: attributes } = band(page, s);
      expect(words, name).toMatch(/^Simulation\. No wallet, no money, no network\./);
      expect(attributes('href'), name).toContain('/');
    }
  });
  test('at most one button in ink, and none in gold: nothing here asks for a real thing', () => {
    for (const [name, page, s] of all) {
      const kinds = side(page, s).all('data-kind');
      expect(kinds.filter((k) => k === 'ink').length, name).toBe(s?.question ? 1 : 0);
      expect(kinds, name).not.toContain('gold');
    }
  });
  test('the wallet has its name, and its question is a heading', () => {
    for (const [name, page, s] of all) {
      const { one, tags } = side(page, s);
      one('section', 'aria-label', 'Simulated wallet');
      expect(tags.filter((t) => t.name === 'h2').length, name).toBe(s?.question ? 1 : 0);
    }
  });
  test('one card of the wallet: while it asks, the resting one only keeps its place', () => {
    for (const [name, page, s] of all) {
      const cards = side(page, s).tags.filter((t) => t.attributes.get('class')?.includes('border-dashed'));
      expect(cards.filter((t) => !t.attributes.get('class')?.includes('invisible')).length, name).toBe(1);
    }
  });
  test('what is switched on is said outside the folded part', () => {
    for (const [name, page, s] of all) {
      const { html } = side(page, s);
      expect(html.slice(html.lastIndexOf('</details>')).includes('Switched on: '), name).toBe((s?.on.length ?? 0) > 0);
    }
  });
});

test('the static HTML of the band has the tour, in words that lead nowhere yet', () => {
  const { words, tags } = band('demo/pay', null);
  for (const text of ['The payee asks', 'The payer pays', 'Anyone checks', 'Leave']) expect(words).toContain(text);
  expect(tags.filter((t) => t.name === 'button')).toEqual([]);
});

test('every state on /_states has a name of its own', () => {
  const names = STATES.map((s) => s.name);
  expect(new Set(names).size).toBe(names.length);
  expect(names.length).toBeGreaterThan(18);
});
