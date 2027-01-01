import { describe, expect, test } from 'vitest';
import { DEPLOYMENT } from '../../src/ground/deployment.ts';
import { REPOSITORY, ROUTE_STATUS_PAGE, bnbAddress, bnbSource, docOf, navigationOf } from '../../src/ground/links.ts';
import { PAYMENTS } from '../../src/landing/facts.ts';
import { PAGES, pathOf, type PageName } from '../../src/pages.ts';
import { Foot } from '../../src/shared/Foot.tsx';
import { PageFrame, SIMULATION, Standing } from '../../src/shared/index.ts';
import { htmlOf } from '../kit/html.ts';

test.each(PAGES.map((p) => p.name))('the frame of %s', (name) => {
  const { html, words, all } = htmlOf(<PageFrame name={name} band="The band">What stands on it</PageFrame>);
  const foot = html.slice(html.indexOf('<footer'));
  const links = [...foot.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  for (const to of [pathOf('terms'), pathOf('shops'), ROUTE_STATUS_PAGE, REPOSITORY, docOf('USER_GUIDE')]) expect(links).toContain(to);
  // Beside a payment stand these five alone.
  expect(links.length === 5).toBe(name === 'pay' || name === 'demo/pay');
  for (const { href } of navigationOf(name)) expect(all('href')).toContain(href);
  expect(words).toContain('What stands on it');
  expect(words).toContain('The band');
  // The landing page says it itself, under the strokes at its end.
  expect(words.includes('Two strokes across a cheque')).toBe(name !== 'index');
  expect(html).not.toContain('style=');
});

describe('the foot', () => {
  const footOf = (name: PageName) => {
    const { html, tags } = htmlOf(<Foot page={name} />);
    return { html, links: tags.filter((t) => t.name === 'a').map(({ attributes }) => ({ to: attributes.get('href') ?? '', away: attributes.get('target') === '_blank' })) };
  };
  const listed = PAGES.map((p) => p.name).filter((name) => name !== 'pay' && name !== 'demo/pay');
  test.each(listed)('of %s names each address once, and opens another site beside the page', (name) => {
    const { links } = footOf(name);
    expect(new Set(links.map((l) => l.to)).size).toBe(links.length);
    for (const { to, away } of links) if (to.startsWith('https:')) expect(away, to).toBe(true);
  });
  test.each(PAGES.map((p) => p.name))('of %s leaves the page as it is, but for the pages of the app itself', (name) => {
    const app = navigationOf(name).map((i) => i.href).filter((to) => to !== pathOf('live'));
    // The landing page holds nothing that somebody typed. A page does not open beside itself.
    for (const { to, away } of footOf(name).links) expect(away, to).toBe(to.startsWith('https:') || (!app.includes(to) && name !== 'index' && to !== pathOf(name)));
  });
  test.each(listed.filter((name) => !name.startsWith('demo/')))('of %s leads to the simulation, a real receipt, the live data and the contract', (name) => {
    const to = footOf(name).links.map((l) => l.to);
    for (const way of [SIMULATION.href, `/r#${PAYMENTS[0]?.receipt}`, '/live', bnbAddress(DEPLOYMENT.factory), bnbSource(DEPLOYMENT.factory)]) expect(to).toContain(way);
  });
  test.each(listed.filter((name) => name.startsWith('demo/')))('of %s stays in the simulation, and names no explorer: nobody shall look there for a simulated payment', (name) => {
    const { html, links } = footOf(name);
    expect(html).not.toMatch(/bscscan|sourcify|blockchair|zecblock/);
    for (const { to, away } of links) if (!to.startsWith('/demo/')) expect(away, to).toBe(true);
  });
});

test('how it stands with the contracts', () => {
  const standing = (simulated: boolean, deployed: string | null) => htmlOf(<Standing simulated={simulated} deployed={deployed} />);
  expect(standing(false, null).words).toBe('The contracts are not on BNB Chain yet, so nothing can be paid here. Try it without a wallet');
  expect(standing(false, null).all('href')).toEqual([SIMULATION.href]);
  expect(standing(false, '0x1').words).toBe('The contracts are tested but not audited.');
  expect(standing(false, '0x1').all('href')).toEqual([]);
  for (const deployed of [null, '0x1']) expect(standing(true, deployed).html).toBe('');
});
