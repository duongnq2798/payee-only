import { encode } from 'uqr';
import { describe, expect, test } from 'vitest';
import { pathOf } from '../../src/kit/code.tsx';

/** Fills a grid with the path, as a browser would: `M x y h w v 1 H x z`, one run of dark modules each. */
function filled(d: string, modules: number): boolean[][] {
  const grid = Array.from({ length: modules }, () => Array.from({ length: modules }, () => false));
  const runs = [...d.matchAll(/M(\d+) (\d+)h(\d+)v1H(\d+)z/g)];
  expect(runs.map((r) => r[0]).join('')).toBe(d);
  for (const [, x = '', y = '', width = '', back = ''] of runs) {
    expect(back).toBe(x);
    for (let i = 0; i < Number(width); i++) grid[Number(y)]![Number(x) + i] = true;
  }
  return grid;
}

describe.each([1, 60, 364, 900])('the code of a link of %i characters', (length) => {
  const link = 'https://payeeonly.example/pay#v1.'.padEnd(length, 'AbCdEfGh01').slice(0, length);
  const { d, modules } = pathOf(link);
  const { data, size } = encode(link, { ecc: 'L', boostEcc: true, border: 0 });

  test('is the code, with four modules of white around it', () => {
    expect(modules).toBe(size + 8);
    const grid = filled(d, modules);
    for (let y = 0; y < modules; y++) for (let x = 0; x < modules; x++) expect(grid[y]![x], `${x} ${y}`).toBe(data[y - 4]?.[x - 4] ?? false);
  });
  test('fits on the sheet of a phone with modules of at least 2.5 pixels', () => expect(modules * 2.5).toBeLessThanOrEqual(300));
});
