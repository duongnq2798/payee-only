import { zecblockSource } from '@zecpay/core';
import { describe, expect, test } from 'vitest';
import { BNB_CHAIN_PAGE, FILM_ELSEWHERE, JURISDICTIONS_PAGE, NOIR_INSTALL_PAGE, REPOSITORY, ROUTE_STATUS_PAGE, ZCASH_PAGE, bnbAddress, bnbSource, bnbTx, linkedOrigins, navigationOf, zcashTx } from '../../src/ground/links.ts';
import { PAGES, type PageName } from '../../src/pages.ts';

describe('the public explorers', () => {
  test('a transaction of Zcash opens where the check of a receipt found it', () => {
    const txid = 'ab'.repeat(32);
    expect(zcashTx(txid)).toBe(zecblockSource().url?.(txid));
  });
  test('BNB Chain', () => {
    expect(bnbTx('0xab')).toBe('https://bscscan.com/tx/0xab');
    expect(bnbAddress('0xcd')).toBe('https://bscscan.com/address/0xcd');
    expect(bnbSource('0xcd')).toBe('https://repo.sourcify.dev/56/0xcd');
  });
  test('every address outside is https and its origin is in the list', () => {
    for (const url of [bnbTx('0x'), bnbAddress('0x'), bnbSource('0x'), zcashTx(''), ROUTE_STATUS_PAGE, NOIR_INSTALL_PAGE, JURISDICTIONS_PAGE, REPOSITORY, FILM_ELSEWHERE, ZCASH_PAGE, BNB_CHAIN_PAGE]) {
      if (url === null) continue;
      expect(url).toMatch(/^https:\/\//);
      expect(linkedOrigins()).toContain(new URL(url).origin);
    }
  });
});

describe('the navigation of a page', () => {
  const real: PageName[] = ['new', 'requests', 'r', 'live'];
  test('real pages lead to real pages', () => {
    for (const { name } of PAGES.filter((p) => !p.simulated)) {
      expect(navigationOf(name).map((i) => i.href), name).toEqual(['/new', '/requests', '/r', '/live']);
      expect(navigationOf(name).filter((i) => i.current).map((i) => i.href), name).toEqual(real.includes(name) ? [`/${name}`] : []);
    }
  });
  test('simulated pages lead to simulated pages', () => {
    for (const { name } of PAGES.filter((p) => p.simulated)) {
      expect(navigationOf(name).map((i) => i.href), name).toEqual(['/demo/new', '/demo/requests', '/demo/r']);
      expect(navigationOf(name).filter((i) => i.current).map((i) => i.href), name).toEqual(name === 'demo/pay' || name === 'demo/shop' ? [] : [`/${name}`]);
    }
  });
  test('every link leads to a page', () => {
    for (const { name } of PAGES) for (const { href } of navigationOf(name)) expect(PAGES.map((p) => p.path)).toContain(href);
  });
});
