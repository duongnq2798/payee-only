// The styles hold what design/v2/DIRECTION.md sections 3 and 6 decide, and nothing beside it.
import { LIMITS } from '@payeeonly/session';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { usdt } from '../../src/ground/format.ts';

const source = (path: string): string => readFileSync(fileURLToPath(new URL(`../../src/${path}`, import.meta.url)), 'utf8');
const bare = (css: string): string => css.replace(/\/\*.*?\*\//gs, '');
const app = bare(source('styles/app.css'));
const parts = bare(source('styles/parts.css'));

const token = (name: string): string => {
  const value = new RegExp(`--${name}:\\s*([^;]+);`).exec(app)?.[1];
  if (value === undefined) throw new Error(`no token ${name}`);
  return value;
};

describe('colours', () => {
  const COLOURS = { ground: '#eeeeeb', 'ground-2': '#e1e1dd', sheet: '#ffffff', ink: '#1c1d1f', 'ink-2': '#5c5e62', line: '#d4d4cf', 'line-sheet': '#e2e2df', public: '#c2501b', 'on-public': '#ffffff' };
  type Colour = keyof typeof COLOURS;
  test('are the nine of the direction', () => {
    expect(Object.fromEntries([...app.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-f]+);/g)].map(([, name, value]) => [name, value]))).toEqual(COLOURS);
  });
  test('stand nowhere else in the styles', () => {
    expect(parts).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\(/i);
    expect(app.replace(/--color-[a-z0-9-]+:[^;]+;/g, '')).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  const light = (name: Colour): number => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => parseInt(COLOURS[name].slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: Colour, b: Colour): number => {
    const [dark = 0, bright = 0] = [light(a), light(b)].sort((x, y) => x - y);
    return (bright + 0.05) / (dark + 0.05);
  };
  test.each([
    ['ink', 'ground', 7],
    ['ink', 'ground-2', 7],
    ['ink', 'sheet', 7],
    ['sheet', 'ink', 7],
    ['ink-2', 'ground', 4.5],
    ['ink-2', 'sheet', 4.5],
    ['on-public', 'public', 4.5],
    // The edge of a field and of an outlined button, and the ring of the focus on everything it can stand on.
    ['ink-2', 'ground-2', 3],
    ['ink', 'public', 3],
  ] as const)('%s on %s has a contrast of at least %d', (text, on, least) => expect(contrast(text, on)).toBeGreaterThanOrEqual(least));
});

describe('type', () => {
  /** A length in pixels, in a window of this width and with the usual text size of 16. `em` is the size of the text itself. */
  const pixels = (value: string, window: number, em = 0): number => {
    const sum = (terms: string): number => terms.split('+').reduce((all, t) => all + parseFloat(t) * (t.trim().endsWith('vw') ? window / 100 : t.trim().endsWith('rem') ? 16 : em), 0);
    const inside = /^(clamp|calc)\((.+)\)$/.exec(value);
    if (inside?.[1] === 'clamp') {
      const [least = 0, now = 0, most = 0] = (inside[2] as string).split(',').map(sum);
      return Math.min(Math.max(least, now), most);
    }
    return sum(inside?.[2] ?? (/[a-z]$/.test(value) ? value : `${value}em`));
  };
  const step = (name: string, window: number): string => {
    const size = pixels(token(`text-${name}`), window);
    return `${Math.round(size * 10) / 10}/${Math.round(pixels(token(`text-${name}--line-height`), window, size) * 10) / 10}`;
  };
  test.each([
    ['headline', '38/42', '62/66'],
    ['section', '30/36', '46/52'],
    ['amount', '36/40', '48/52'],
    ['lead', '18/27', '20/30'],
    ['title', '18/24', '20/28'],
    ['body', '16/24', '16/24'],
    ['small', '14/20', '14/20'],
    ['mark', '13/18', '13/18'],
  ])('%s is %s on a phone and %s at 1440, and grows no further', (name, phone, wide) => {
    expect([step(name, 320), step(name, 390), step(name, 1440), step(name, 2560)]).toEqual([phone, phone, wide, wide]);
  });
  test('has no other size in the parts', () => {
    const sizes = [...parts.matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1] as string);
    expect(sizes.length).toBeGreaterThan(10);
    // The large number is as large as its length and its sheet allow, so that the currency stays beside it. On paper all is smaller.
    expect(sizes.filter((s) => s !== 'inherit' && !/^var\(--text-[a-z]+\)$/.test(s))).toEqual(['min(var(--text-amount), calc((100cqi - var(--beside)) / var(--wide, 2.57)))', '75%']);
  });
  test('has a width for an amount of every length, and the longest one stays larger than the smallest type', () => {
    const wide = Object.fromEntries([...parts.matchAll(/\[data-chars='(\d+)'\] \{\s*--wide: ([\d.]+);/g)].map(([, chars, em]) => [chars, Number(em)]));
    const longest = usdt(LIMITS.maxRequest - 10n ** 12n);
    expect(longest).toBe('499.999999');
    expect(Object.keys(wide)).toEqual(['6', '7', '8', '9', '10']);
    // A digit of Chivo is 0.585 em wide with its tracking, the point 0.23.
    for (const [chars, em] of Object.entries(wide)) expect(em).toBeCloseTo((Number(chars) - 1) * 0.585 + 0.23, 1);
    // In a window of 320: the sheet without its margins, the strokes, and the unit with the gap before it.
    const room = 320 - 2 * 16 - 2 * 8 - 2 * 16 - 108 - 52;
    expect(room / (wide[longest.length] ?? Infinity)).toBeGreaterThan(pixels(token('text-mark'), 320));
  });
});

describe('the parts', () => {
  test('have no gradient, no blur and no shadow but the flat edge under what floats', () => {
    expect(parts).not.toMatch(/gradient\(|blur\(|filter:/);
    expect([...parts.matchAll(/box-shadow:\s*([^;]+);/g)].map((m) => m[1]).filter((s) => s !== 'none' && s !== 'var(--shadow-float)')).toEqual([]);
  });
  test('move only what costs no layout, and only as long as the direction says', () => {
    const moved = [...parts.matchAll(/transition:([^;]+);/g)].flatMap((m) => (m[1] as string).split(',').map((t) => t.trim()).filter((t) => /^[a-z]/.test(t)));
    expect(moved.length).toBeGreaterThan(8);
    expect(moved.filter((t) => t !== 'none !important' && !/^(transform|opacity|visibility) (80|100|160|240)ms/.test(t))).toEqual([]);
    const frames = [...parts.matchAll(/@keyframes \w+ \{(.*?)\n\}/gs)].flatMap((m) => [...(m[1] as string).matchAll(/([a-z-]+):/g)].map((p) => p[1] as string));
    expect(frames.filter((p) => !['transform', 'clip-path', 'opacity'].includes(p))).toEqual([]);
  });
  test('have no style that no part uses', () => {
    const files = readdirSync(fileURLToPath(new URL('../../src/kit', import.meta.url))).filter((f) => f.endsWith('.tsx'));
    const used = new Set(files.flatMap((f) => source(`kit/${f}`).match(/[a-z][a-z0-9-]*/g) ?? []));
    const styled = new Set([...parts.matchAll(/\.([a-z][a-z-]*)/g)].map((m) => m[1] as string));
    expect(styled.size).toBeGreaterThan(60);
    expect([...styled].filter((c) => !used.has(c))).toEqual([]);
  });
});
