// The styles hold what docs/DESIGN_SYSTEM.md says, and nothing beside it.
import { LIMITS } from '@payeeonly/session';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { usdt } from '../../src/ground/format.ts';
import { SLANT } from '../../src/landing/stage/edge.ts';
import { GATHER_MS } from '../../src/kit/gather.ts';

const source = (path: string): string => readFileSync(fileURLToPath(new URL(`../../src/${path}`, import.meta.url)), 'utf8');
const bare = (css: string): string => css.replace(/\/\*.*?\*\//gs, '');
const app = bare(source('styles/app.css'));
const parts = bare(source('styles/parts.css'));

const token = (name: string): string => {
  const value = new RegExp(`--${name}:\\s*([^;]+);`).exec(app)?.[1];
  if (value === undefined) throw new Error(`no token ${name}`);
  return value;
};

/** Every declaration in the blocks with this selector, and in no other. */
const declared = (css: string, selector: string): Record<string, string> =>
  Object.fromEntries([...css.matchAll(/(?<=^|[{};])\s*([^{};]+?)\s*\{([^{}]*)\}/g)].filter((m) => m[1]?.replace(/\s+/g, ' ') === selector).flatMap((m) => [...(m[2] as string).matchAll(/([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name as string, value as string])));
const colours = (from: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(from).filter(([name]) => name.startsWith('--color-')).map(([name, value]) => [name.slice(8), value]));

type Rgb = readonly [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as unknown as Rgb;
const mixed = (a: Rgb, part: number, b: Rgb): Rgb => a.map((v, i) => part * v + (1 - part) * (b[i] as number)) as unknown as Rgb;
const light = (colour: Rgb): number => {
  const [r = 0, g = 0, b = 0] = colour.map((v) => v / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb): number => {
  const [dark = 0, bright = 0] = [light(a), light(b)].sort((x, y) => x - y);
  return (bright + 0.05) / (dark + 0.05);
};

const GROUNDS = {
  dark: {
    ground: '#0b0b09', 'ground-2': '#12120f', sheet: '#181815', field: '#22221d',
    ink: '#f4f2ea', 'ink-2': '#aaa79c', line: '#2b2b25', 'line-sheet': '#34342d',
    gold: '#efdb8a', 'on-gold': '#0b0b09', 'gold-deep': '#54491f',
    'block-top': '#57574b', 'block-front': '#38382f', 'block-side': '#282822',
  },
  clear: {
    ground: '#f4f2ea', 'ground-2': '#ebe8dd', sheet: '#fbfaf5', field: '#ffffff',
    ink: '#0b0b09', 'ink-2': '#5b584d', line: '#d3cfc0', 'line-sheet': '#d9d5c7',
    gold: '#efdb8a', 'on-gold': '#0b0b09', 'gold-deep': '#c9a83f',
    'block-top': '#fdfcf8', 'block-front': '#dcd9cc', 'block-side': '#c8c5b7',
  },
} as const;
type Ground = keyof typeof GROUNDS;
type Colour = keyof (typeof GROUNDS)['dark'];
const BOTH = Object.keys(GROUNDS) as Ground[];
const PLANES = ['ground', 'ground-2', 'sheet', 'field'] as const;

describe('colours', () => {
  const theme = app.slice(app.indexOf('@theme'), app.indexOf('@layer base'));
  test('a page without a ground is dark, and the two grounds have names that never change', () => {
    expect(colours(declared(theme, '@theme static'))).toEqual({ ...GROUNDS.dark, dark: GROUNDS.dark.ground, clear: GROUNDS.clear.ground });
  });
  test.each(BOTH)('data-ground="%s" names every colour and nothing else, and tells the browser', (ground) => {
    const own = declared(app, `[data-ground='${ground}']`);
    expect(colours(own)).toEqual(GROUNDS[ground]);
    expect(own['color-scheme']).toBe(ground === 'dark' ? 'dark' : 'light');
  });
  test('what is made of them has a value on both grounds', () => {
    const made = (selector: string): string[] => Object.keys(declared(app, selector)).filter((name) => /^--(?!color-)/.test(name)).sort();
    expect(made(":root, [data-ground='dark']")).toEqual(['--edge', '--gold-edge', '--gold-hover', '--gold-inset', '--gold-rest', '--held', '--held-sheet', '--shadow-float', '--shadow-light', '--shadow-press', '--shadow-scan', '--tag']);
    expect(made("[data-ground='clear']")).toEqual(made(":root, [data-ground='dark']"));
  });
  test('no token that is made of colours stands in the theme, where it would keep those of the page', () => {
    expect(theme).not.toMatch(/var\(--color-/);
  });
  test('stand nowhere else in the styles', () => {
    expect(parts).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\(/i);
    expect(app.replace(/--color-[a-z0-9-]+:[^;]+;/g, '')).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  describe.each(BOTH)('on the %s ground', (ground) => {
    const of = (name: Colour): Rgb => rgb(GROUNDS[ground][name]);
    const made = declared(app, ground === 'dark' ? ":root, [data-ground='dark']" : "[data-ground='clear']");
    /** What a mix of two colours is, as the styles write it. */
    const mixOf = (name: string): Rgb => {
      const [, a, first, b, second] = /^color-mix\(in srgb, var\(--color-([\w-]+)\)(?: (\d+)%)?, var\(--color-([\w-]+)\)(?: (\d+)%)?\)$/.exec(made[name] ?? '') ?? [];
      if (!a || !b) throw new Error(`${name} is no mix of two colours`);
      return mixed(of(a as Colour), first ? Number(first) / 100 : 1 - Number(second) / 100, of(b as Colour));
    };
    test.each(PLANES)('text on the plane %s: 7 for the first, 4.5 for the second', (plane) => {
      expect(contrast(of('ink'), of(plane))).toBeGreaterThanOrEqual(7);
      expect(contrast(of('ink-2'), of(plane))).toBeGreaterThanOrEqual(4.5);
    });
    test.each(PLANES)('the edge of a field, of a button and under a link is seen on the plane %s', (plane) => {
      expect(contrast(mixOf('--edge'), of(plane))).toBeGreaterThanOrEqual(3);
    });
    test('text on gold, also under a pointer, and the words in a tag', () => {
      expect(contrast(of('on-gold'), of('gold'))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(of('on-gold'), mixOf('--gold-hover'))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(of('ink'), ground === 'dark' ? of('field') : mixOf('--tag'))).toBeGreaterThanOrEqual(7);
    });
    test('gold is seen: by itself in the dark, by its dark edge in the clear', () => {
      const edge = { transparent: of('gold'), 'var(--color-ink)': of('ink') }[made['--gold-edge'] ?? ''];
      for (const plane of PLANES) expect(contrast(edge as Rgb, of(plane)), plane).toBeGreaterThanOrEqual(3);
      expect(contrast(of('gold'), of('on-gold'))).toBeGreaterThanOrEqual(3);
    });
  });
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

describe('docs/DESIGN_SYSTEM.md', () => {
  const doc = readFileSync(fileURLToPath(new URL('../../../../docs/DESIGN_SYSTEM.md', import.meta.url)), 'utf8');
  /** The cells of every row that begins with this name. */
  const row = (name: string): string[] => doc.split('\n').find((line) => line.startsWith(`| ${name}`))?.split('|').slice(1, -1).map((cell) => cell.trim()) ?? [];
  test('gives every colour its two values', () => {
    for (const [names, ...at] of [[['ground'], '`ground`'], [['ground-2'], '`ground-2`'], [['sheet'], '`sheet`'], [['field'], '`field`'], [['ink'], '`ink`'], [['ink-2'], '`ink-2`'], [['line', 'line-sheet'], '`line`'], [['gold'], '`gold`'], [['on-gold'], '`on-gold`'], [['gold-deep'], '`gold-deep`'], [['block-top', 'block-front', 'block-side'], '`block-top`']] as const)
      for (const [i, ground] of BOTH.entries()) expect(row(at[0])[i + 1], `${names[0]} ${ground}`).toBe(names.map((n) => `\`${GROUNDS[ground][n]}\``).join(', '));
  });
  test('gives the contrasts as they are, rounded down', () => {
    const rows = doc.slice(doc.indexOf('| | Dark | Clear | At least |')).split('\n');
    for (const name of ['ink', 'ink-2', 'gold'] as const) {
      const cells = rows.find((line) => line.startsWith(`| \`${name}\` |`))?.split('|').map((cell) => cell.trim()) ?? [];
      for (const [i, ground] of BOTH.entries()) expect(cells[i + 2], `${name} ${ground}`).toBe(PLANES.map((plane) => (Math.floor(10 * contrast(rgb(GROUNDS[ground][name]), rgb(GROUNDS[ground][plane]))) / 10).toFixed(1)).join(', '));
    }
  });
  test('names every token that is made of colours, every time and every layer', () => {
    for (const [, name] of app.matchAll(/(--(?:time|layer|shadow|gold|held|tag|edge|ease|spacing-(?:inside|before))[\w-]*):/g)) expect(doc, name).toContain(`\`${name}\``);
    for (const [, name, ms] of app.matchAll(/--time-([a-z]+):\s*(\d+)ms;/g)) expect(doc).toContain(`| \`--time-${name}\` | ${ms} ms |`);
  });
});

describe('motion and layers', () => {
  const TIMES = { press: 100, out: 80, in: 160, draw: 240, gather: 480, scene: 900 };
  test('have the names and the values of the direction', () => {
    expect(Object.fromEntries([...app.matchAll(/--time-([a-z]+):\s*(\d+)ms;/g)].map(([, name, ms]) => [name, Number(ms)]))).toEqual(TIMES);
    expect(token('ease-move')).toBe('cubic-bezier(0.2, 0.7, 0.2, 1)');
    expect(['under', 'over', 'head', 'skip'].map((l) => Number(token(`layer-${l}`)))).toEqual([-1, 1, 2, 3]);
  });
  test('the script that gathers the points takes as long as the styles think', () => expect(GATHER_MS).toBe(TIMES.gather));
});

describe('space', () => {
  const at = (name: string, window: number): number => {
    const [least = 0, rem = 0, vw = 0, most = 0] = (/^clamp\(([\d.]+)rem, ([\d.]+)rem \+ ([\d.]+)vw, ([\d.]+)rem\)$/.exec(token(`spacing-${name}`)) ?? []).slice(1).map(Number);
    return Math.round(Math.min(Math.max(16 * least, 16 * rem + (vw * window) / 100), 16 * most));
  };
  test.each([
    ['inside', 40, 80],
    ['before', 72, 160],
  ])('%s a chapter: %d on a phone and %d at 1440, and no more', (name, phone, wide) => expect([320, 390, 1440, 1920].map((w) => at(name, w))).toEqual([phone, phone, wide, wide]));
});

describe('every file of styles', () => {
  const folder = fileURLToPath(new URL('../../src/styles', import.meta.url));
  const files = [...readdirSync(folder).filter((f) => f.endsWith('.css') && f !== 'fonts.css').map((f) => `styles/${f}`), 'ground/late.css'].map((f) => [f, bare(source(f))] as const);
  /** What a file does beside the rule, and why. */
  const OWN: Record<string, readonly string[]> = {
    // The mark of a wait turns as long as the wait goes on.
    'styles/parts.css': ['animation: turn 1.2s linear infinite;'],
    // The strokes of a crossing that waits, and the line through a term that was replaced: lines, drawn as a background.
    'styles/payee.css': ['repeating-linear-gradient(90deg, var(--edge) 0 4px, transparent 4px 8px)', 'linear-gradient(currentColor, currentColor)', 'transform var(--time-gather) var(--ease-move)'],
    // The film opens like a curtain over the whole window.
    'styles/film.css': ['film-in 360ms'],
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
      expect([...rest.matchAll(/box-shadow:\s*([^;]+);/g)].map((m) => m[1]).filter((s) => !['none', 'var(--shadow-light)', 'var(--shadow-press)', 'var(--shadow-scan)', 'var(--shadow-float)', '0 0 0 1px var(--color-line)', '0 0 0 2px var(--color-ground)'].includes(s as string))).toEqual([]);
    });
    test('moves only what costs no layout, and nothing without an end', () => {
      const moved = [...rest.matchAll(/transition:([^;]+);/g)].flatMap((m) => (m[1] as string).split(',').map((t) => t.trim()).filter((t) => /^[a-z]/.test(t)));
      expect(moved.filter((t) => !/^none\b/.test(t) && !/^(transform|opacity|visibility) var\(--time-(out|press|in|draw)\)/.test(t))).toEqual([]);
      expect(rest).not.toMatch(/\binfinite\b/);
    });
    test('has no time and no layer without a name, and a hover only where a pointer hovers', () => {
      expect(rest.replace(/--time-[a-z]+:[^;]+;/g, '').match(/\b(?!0m?s\b)\d[\d.]*m?s\b/g) ?? []).toEqual(name === 'ground/late.css' ? ['10s'] : []);
      expect(rest).not.toMatch(/z-index:(?! var\(--layer-)/);
      const hovers = rest.split(/(?=@media \(hover: hover\) \{)/).flatMap((piece, i) => {
        let [depth, end] = [0, 0];
        for (; i > 0 && end < piece.length; end++) if (piece[end] === '{') depth++; else if (piece[end] === '}' && --depth === 0) break;
        return piece.slice(end).match(/[^{};]*:hover[^{};]*/g) ?? [];
      });
      expect(hovers).toEqual([]);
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
    expect([...parts.matchAll(/box-shadow:\s*([^;]+);/g)].map((m) => m[1]).filter((s) => !['none', 'var(--shadow-light)', 'var(--shadow-press)', 'var(--shadow-scan)', 'var(--shadow-float)', '0 0 0 1px var(--color-line)', '0 0 0 2px var(--color-ground)'].includes(s as string))).toEqual([]);
  });
  test('move only what costs no layout, and only as long as the direction says', () => {
    const moved = [...parts.matchAll(/transition:([^;]+);/g)].flatMap((m) => (m[1] as string).split(',').map((t) => t.trim()).filter((t) => /^[a-z]/.test(t)));
    expect(moved.length).toBeGreaterThan(8);
    expect(moved.filter((t) => t !== 'none !important' && !/^(transform|opacity|visibility) var\(--time-(out|press|in|draw)\)/.test(t))).toEqual([]);
    const frames = [...parts.matchAll(/@keyframes \w+ \{(.*?)\n\}/gs)].flatMap((m) => [...(m[1] as string).matchAll(/([a-z-]+):/g)].map((p) => p[1] as string));
    expect(frames.filter((p) => !['transform', 'clip-path', 'opacity'].includes(p))).toEqual([]);
  });
  test('lean by one angle, the one that the edge of the stage is cut with', () => {
    expect(Math.tan((parseFloat(token('slant')) * Math.PI) / 180)).toBeCloseTo(SLANT, 4);
    const sheets = readdirSync(fileURLToPath(new URL('../../src/styles', import.meta.url))).filter((f) => f.endsWith('.css'));
    expect(sheets.filter((f) => /skewX\(-?\d/.test(bare(source(`styles/${f}`))))).toEqual([]);
  });
  test('show a place that waits on the planes where the usual colour of it would not be seen', () => {
    for (const [file, rule] of [['live', '.tile'], ['receipt', '.receipt-band']] as const) {
      const rules = [...bare(source(`styles/${file}.css`)).matchAll(new RegExp(`(?:^|[\\s,}])\\${rule} \\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join('');
      expect(rules, rule).toContain('--held: var(--color-line)');
    }
  });
  test('have no style that no part uses', () => {
    const files = readdirSync(fileURLToPath(new URL('../../src/kit', import.meta.url))).filter((f) => /\.tsx?$/.test(f));
    const used = new Set(files.flatMap((f) => source(`kit/${f}`).match(/[a-z][a-z0-9-]*/g) ?? []));
    const styled = new Set([...parts.matchAll(/\.([a-z][a-z-]*)/g)].map((m) => m[1] as string));
    expect(styled.size).toBeGreaterThan(60);
    expect([...styled].filter((c) => !used.has(c))).toEqual([]);
  });
});
