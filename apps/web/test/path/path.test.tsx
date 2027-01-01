// The picture as the pages get it: the static HTML, the words, and the still pictures beside the module.
import { readFileSync, readdirSync } from 'node:fs';
import { CHECK_TITLES } from '@payeeonly/session';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { PaymentPath, PoolPicture } from '../../src/path/index.ts';
import { CHECK_GATES, FORMS, GATE_NAMES, STEP_GATES, blockOf, cameraOf, sceneOf, sentenceOf, worldOf, type FormName } from '../../src/path/model.ts';
import { STATES } from '../../src/path/states.tsx';
import { stillOf, type Values } from '../../src/path/still.ts';

const address = '0x743d35Cc6634C0532925a3b844Bc454e44387F6a';
const other = '0x24661111111111111111111111111111111102A2';
const passed = { terms: 'pass', 'zcash-a': 'pass', 'zcash-b': 'pass', route: 'pass', 'bnb-transfer': 'pass', settlement: 'pass' } as const;

describe('the gates', () => {
  test('are the checks of a receipt, each once', () => expect([...CHECK_GATES].sort()).toEqual(Object.keys(CHECK_TITLES).sort()));
  test('stand in the order in which the money comes through them', () => {
    for (const name of ['wide', 'tall'] as const) {
      for (const [ids, state] of [[CHECK_GATES, { checks: passed }], [STEP_GATES, { reach: 2 }]] as const) {
        const { gates } = sceneOf(state, worldOf(name));
        expect(gates.map((g) => g.id)).toEqual(ids);
        expect(gates.map((g) => g.x)).toEqual(gates.map((g) => g.x).sort((a, b) => a - b));
      }
    }
  });
  test('differ from the order of the titles only in the place of the route', () => {
    const without = (ids: readonly string[]) => ids.filter((id) => id !== 'route');
    expect(without(CHECK_GATES)).toEqual(without(Object.keys(CHECK_TITLES)));
  });
});

describe('the block of an address', () => {
  test('is always the same, however it is written', () => expect(blockOf(other.toLowerCase(), worldOf('wide'))).toBe(blockOf(other, worldOf('wide'))));
  test('is never on the way, and every one is used', () => {
    for (const name of ['wide', 'tall'] as const) {
      const world = worldOf(name);
      const used = new Set(Array.from({ length: 500 }, (_, i) => blockOf(`0x${(i * 7919).toString(16).padStart(40, '0')}`, world)));
      expect(used.size).toBe(world.free.length);
      expect(used.has(world.home) || used.has(world.payee)).toBe(false);
    }
  });
});

describe('the sentence for whoever does not see it', () => {
  test('names what passed and where the way ends', () => {
    expect(sentenceOf({ address, paidTo: address, checks: passed })).toContain('All six pass.');
    const changed = sentenceOf({ address: other, paidTo: address, checks: { ...passed, route: 'fail' } });
    expect(changed).toContain('5 of 6 pass.');
    expect(changed).toContain(`The way ends at: ${GATE_NAMES.route}.`);
    expect(changed).toContain('another address');
  });
  test('says that nothing is paid', () => expect(sentenceOf({ address })).toContain('Nothing is paid yet.'));
  test('names the last step', () => expect(sentenceOf({ address, paidTo: address, reach: 3 })).toContain('Reached: Taken by the route.'));
});

describe('the static HTML', () => {
  const pages = [...STATES.map((s) => [s.name, renderToStaticMarkup(s.element)] as const), ['the pool', renderToStaticMarkup(<PoolPicture />)] as const];
  test('has no style attribute, in no state', () => expect(pages.filter(([, html]) => /<[^>]+ style=/.test(html)).map(([name]) => name)).toEqual([]));
  test('holds each label as a text once', () => {
    const html = renderToStaticMarkup(<PaymentPath view="card" address={other} paidTo={address} checks={{ ...passed, route: 'fail' }} />);
    for (const id of CHECK_GATES) expect(html.split(`data-label="${id}"`)).toHaveLength(2);
    expect(html).toContain('0x743d…7F6a');
    expect(html).toContain('0x2466…02A2');
  });
});

describe('the still pictures', () => {
  const folder = new URL('../../src/path/stills/', import.meta.url);
  const css = readFileSync(new URL('../../src/styles/app.css', import.meta.url), 'utf8');
  const on = (ground: 'dark' | 'clear'): Values => {
    const block = css.slice(css.indexOf(`[data-ground='${ground}'] {\n    color-scheme`));
    const of = (name: string): string => new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`).exec(block)?.[1] ?? '';
    return { clear: ground === 'clear', plane: of('ground'), ink: of('ink'), gold: of('gold'), deep: of('gold-deep'), top: of('block-top'), front: of('block-front'), side: of('block-side') };
  };
  test('there is each of them for both grounds', () => expect(readdirSync(folder).sort()).toEqual(['flat', 'low', 'pool', 'tall'].flatMap((name) => [`${name}-clear.svg`, `${name}.svg`])));
  test.each(readdirSync(folder))('%s is what the module draws with the tokens of today (`tsx drives/path.ts stills`)', (file) => {
    const name = file.replace(/(-clear)?\.svg$/, '') as FormName;
    expect(readFileSync(new URL(file, folder), 'utf8') === stillOf(name, on(file.includes('-clear') ? 'clear' : 'dark'))).toBe(true);
  });
  test('hold no style attribute', () => expect(readdirSync(folder).filter((f) => / style=/.test(readFileSync(new URL(f, folder), 'utf8')))).toEqual([]));
});

test('a scene is as large as its place, and keeps its middle', () => {
  const small = cameraOf(FORMS.low, 1000, 405);
  const large = cameraOf(FORMS.low, 1200, 405);
  expect(small.scale / large.scale).toBeCloseTo(1000 / 1200);
  expect(cameraOf(FORMS.low, 3840, 2000).scale).toBeLessThan(FORMS.low.scale * 1.3);
  const [x, y] = large.at(...FORMS.low.middle);
  expect([x, y]).toEqual([600, 202.5]);
});
