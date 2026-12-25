import { expect, test } from 'vitest';
import { REPOSITORY, ROUTE_STATUS_PAGE, navigationOf } from '../../src/ground/links.ts';
import { PAGES, pathOf } from '../../src/pages.ts';
import { PageFrame, SIMULATION, Standing } from '../../src/shared/index.ts';
import { WAYS_IN } from '../../src/shared/simulation.ts';
import { htmlOf } from '../kit/html.ts';

test.each(PAGES.map((p) => p.name))('the frame of %s', (name) => {
  const { html, words, all } = htmlOf(<PageFrame name={name} band="The band">What stands on it</PageFrame>);
  const foot = html.slice(html.indexOf('<footer'));
  const links = [...foot.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  const simulated = name.startsWith('demo/');
  expect(links).toEqual([pathOf('terms'), ROUTE_STATUS_PAGE, ...(simulated ? [] : [SIMULATION.href]), ...(REPOSITORY === null ? [] : [REPOSITORY])]);
  for (const { href } of navigationOf(name)) expect(all('href')).toContain(href);
  expect(words).toContain('What stands on it');
  expect(words).toContain('The band');
  // The landing page says it itself, under the strokes at its end.
  expect(words.includes('Two strokes across a cheque')).toBe(name !== 'index');
  // The way to the first request stands in the head of the landing page and of no other.
  const head = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
  expect(head.includes(`>${WAYS_IN[0].text}</a>`)).toBe(name === 'index');
  expect(html).not.toContain('style=');
});

test('how it stands with the contracts', () => {
  const standing = (simulated: boolean, deployed: string | null) => htmlOf(<Standing simulated={simulated} deployed={deployed} />);
  expect(standing(false, null).words).toBe('The contracts are not on BNB Chain yet, so nothing can be paid here. Try it without a wallet');
  expect(standing(false, null).all('href')).toEqual([SIMULATION.href]);
  expect(standing(false, '0x1').words).toBe('The contracts are tested but not audited.');
  expect(standing(false, '0x1').all('href')).toEqual([]);
  for (const deployed of [null, '0x1']) expect(standing(true, deployed).html).toBe('');
});
