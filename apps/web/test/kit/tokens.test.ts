// The styles hold what the design decides, and nothing beside it.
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
  const COLOURS = {
    ground: '#0b0b09', 'ground-2': '#12120f', sheet: '#181815', field: '#22221d',
    ink: '#f4f2ea', 'ink-2': '#aaa79c', line: '#2b2b25', 'line-sheet': '#34342d',
    gold: '#efdb8a', 'on-gold': '#0b0b09', 'gold-deep': '#54491f',
    'block-top': '#57574b', 'block-front': '#38382f', 'block-side': '#282822',
  };
  type Colour = keyof typeof COLOURS;
  test('are those of the direction, and three for the blocks of BNB Chain', () => {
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
    ['ink', 'field', 7],
    ['ground', 'ink', 7],
    ['ink-2', 'ground', 4.5],
    ['ink-2', 'ground-2', 4.5],
    ['ink-2', 'sheet', 4.5],
    ['ink-2', 'field', 4.5],
    ['on-gold', 'gold', 4.5],
    // A disc with its tick. Gold is no colour of running text.
    ['gold', 'sheet', 3],
  ] as const)('%s on %s has a contrast of at least %d', (text, on, least) => expect(contrast(text, on)).toBeGreaterThanOrEqual(least));
});

test('the edge of a field and of a button is seen on every plane', () => {
  const part = Number(/--edge: color-mix\(in srgb, var\(--color-ink-2\) (\d+)%, var\(--color-ground\)\);/.exec(parts)?.[1]) / 100;
  const light = (hex: string, over?: string): number => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => (over ? part * parseInt(hex.slice(i, i + 2), 16) + (1 - part) * parseInt(over.slice(i, i + 2), 16) : parseInt(hex.slice(i, i + 2), 16)) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const edge = light(token('color-ink-2'), token('color-ground'));
  for (const plane of ['ground', 'ground-2', 'sheet', 'field']) expect((edge + 0.05) / (light(token(`color-${plane}`)) + 0.05), plane).toBeGreaterThanOrEqual(3);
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
    ['headline', '40/42', '76/78'],
    ['section', '32/36', '52/56'],
    ['amount', '40/44', '64/68'],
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
    expect(sizes.filter((s) => s !== 'inherit' && !/^var\(--text-[a-z]+\)$/.test(s))).toEqual(['min(var(--text-amount), calc((100cqi - var(--beside)) / var(--wide, 2.63)))', '72%']);
  });
  test('has a width for an amount of every length, and the longest one stays larger than the smallest type', () => {
    const wide = Object.fromEntries([...parts.matchAll(/\[data-chars='(\d+)'\] \{\s*--wide: ([\d.]+);/g)].map(([, chars, em]) => [chars, Number(em)]));
    const longest = usdt(LIMITS.maxRequest - 10n ** 12n);
    expect(longest).toBe('499.999999');
    expect(Object.keys(wide)).toEqual(['6', '7', '8', '9', '10']);
    // A digit of Host Grotesk is 0.61 em wide with its tracking, the point 0.184.
    for (const [chars, em] of Object.entries(wide)) expect(em).toBeCloseTo((Number(chars) - 1) * 0.61 + 0.184, 1);
    // In a window of 320: the sheet without its margins, the strokes, and the unit with the gap before it.
    const room = 320 - 2 * 16 - 2 * 16 - 108 - 52;
    expect(room / (wide[longest.length] ?? Infinity)).toBeGreaterThan(pixels(token('text-mark'), 320));
  });
});

describe('every file of styles', () => {
  const folder = fileURLToPath(new URL('../../src/styles', import.meta.url));
  const files = [...readdirSync(folder).filter((f) => f.endsWith('.css') && f !== 'fonts.css').map((f) => `styles/${f}`), 'ground/late.css'].map((f) => [f, bare(source(f))] as const);
  /** What a file does beside the rule, and why. */
  const OWN: Record<string, readonly string[]> = {
    // The mark of a wait turns as long as the wait goes on.
    'styles/parts.css': ['animation: turn 1.2s linear infinite;'],
    // The strokes of a crossing that waits, and the line through a term that was replaced: lines, drawn as a background.
    'styles/payee.css': ['repeating-linear-gradient(90deg, var(--edge) 0 4px, transparent 4px 8px)', 'linear-gradient(currentColor, currentColor)', 'transform 480ms var(--ease-move)'],
    // Somebody else's page: the shop of /demo/shop has its own colours, in one block. No other file may use them.
    'styles/shop.css': ['ground: #f3f6f8', 'ink: #16304a', 'soft: #4b6178', 'line: #cfd9e1', 'pale: #dbe8ee', 'spot: #e0453a', 'white: #ffffff'].map((c) => `--shop-${c};`),
  };
  test('are all here', () => expect(files.map(([f]) => f)).toEqual(expect.arrayContaining(['styles/app.css', 'styles/landing.css', 'styles/parts.css', 'styles/path.css', 'styles/pay.css', 'styles/payee.css', 'styles/receipt.css'])));
  test('only the shop has the colours of the shop', () => expect(files.filter(([, css]) => css.includes('--shop-')).map(([f]) => f)).toEqual(['styles/shop.css']));
  describe.each(files)('%s', (name, css) => {
    const own = OWN[name] ?? [];
    const rest = own.reduce((text, o) => {
      if (!text.includes(o)) throw new Error(`${name} no longer has ${o}`);
      return text.replaceAll(o, '');
    }, css);
    test('writes no colour of its own', () => expect(name === 'styles/app.css' ? '' : rest).not.toMatch(/#[0-9a-f]{3,8}\b(?=[^{}]*[;}])|\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\(/i));
    test('has no gradient, no blur and no glass', () => expect(rest).not.toMatch(/gradient\(|blur\(|filter:/));
    test('has no shadow but the light on an edge, the plane of what floats, a hairline and the ring of the focus', () => {
      expect([...rest.matchAll(/box-shadow:\s*([^;]+);/g)].map((m) => m[1]).filter((s) => !['none', 'var(--shadow-light)', 'var(--shadow-float)', '0 0 0 1px var(--color-line)', '0 0 0 2px var(--color-ground)'].includes(s as string))).toEqual([]);
    });
    test('moves only what costs no layout, and nothing without an end', () => {
      const moved = [...rest.matchAll(/transition:([^;]+);/g)].flatMap((m) => (m[1] as string).split(',').map((t) => t.trim()).filter((t) => /^[a-z]/.test(t)));
      expect(moved.filter((t) => !/^none\b/.test(t) && !/^(transform|opacity|visibility) (80|100|160|240)ms/.test(t))).toEqual([]);
      expect(rest).not.toMatch(/\binfinite\b/);
    });
    test('has no type smaller than 13 px', () => {
      const least = [...rest.matchAll(/font-size:\s*(?:clamp\(|max\()?([\d.]+)(rem|px|em)\b/g)].map((m) => Number(m[1]) * (m[2] === 'rem' ? 16 : m[2] === 'px' ? 1 : NaN));
      expect(least.filter((px) => !(px >= 13))).toEqual([]);
    });
  });
});

describe('the parts', () => {
  test('have no gradient, no blur and no shadow but the light on an edge, the plane of what floats, the hairline around a plane and the ring of the focus', () => {
    expect(parts).not.toMatch(/gradient\(|blur\(|filter:/);
    expect([...parts.matchAll(/box-shadow:\s*([^;]+);/g)].map((m) => m[1]).filter((s) => !['none', 'var(--shadow-light)', 'var(--shadow-float)', '0 0 0 1px var(--color-line)', '0 0 0 2px var(--color-ground)'].includes(s as string))).toEqual([]);
  });
  test('move only what costs no layout, and only as long as the direction says', () => {
    const moved = [...parts.matchAll(/transition:([^;]+);/g)].flatMap((m) => (m[1] as string).split(',').map((t) => t.trim()).filter((t) => /^[a-z]/.test(t)));
    expect(moved.length).toBeGreaterThan(8);
    expect(moved.filter((t) => t !== 'none !important' && !/^(transform|opacity|visibility) (80|100|160|240)ms/.test(t))).toEqual([]);
    const frames = [...parts.matchAll(/@keyframes \w+ \{(.*?)\n\}/gs)].flatMap((m) => [...(m[1] as string).matchAll(/([a-z-]+):/g)].map((p) => p[1] as string));
    expect(frames.filter((p) => !['transform', 'clip-path', 'opacity'].includes(p))).toEqual([]);
  });
  test('have no style that no part uses', () => {
    const files = readdirSync(fileURLToPath(new URL('../../src/kit', import.meta.url))).filter((f) => /\.tsx?$/.test(f));
    const used = new Set(files.flatMap((f) => source(`kit/${f}`).match(/[a-z][a-z0-9-]*/g) ?? []));
    const styled = new Set([...parts.matchAll(/\.([a-z][a-z-]*)/g)].map((m) => m[1] as string));
    expect(styled.size).toBeGreaterThan(60);
    expect([...styled].filter((c) => !used.has(c))).toEqual([]);
  });
});
