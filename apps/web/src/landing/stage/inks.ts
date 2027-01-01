// The colours of the pictures, from the tokens of the page (styles/app.css).
import { mix } from './edge.ts';
import { INKS, type Ink } from './world.ts';

/** From 0 to 1. */
export type Rgb = readonly [red: number, green: number, blue: number];
/** The dark has three, the world on the clear ground nine. */
export interface Palettes { dark: Record<'ground' | 'ink' | 'gold', Rgb>; clear: Record<Ink, Rgb> }

/** A token by its name without `--color-`: its value as #rrggbb. */
export type Tokens = (name: string) => string;
const rgb = (hex: string): Rgb => {
  const n = parseInt(hex.trim().slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

/** A token, or as much of the ink as this on the ground. */
const MADE: Record<Ink, string | number> = { top: 'block-top', front: 'block-front', side: 'block-side', ink: 'ink', post: 0.84, gold: 'gold', deep: 'gold-deep', line: 0.26, ground: 'ground' };

export function palettesOf(dark: Tokens, clear: Tokens): Palettes {
  const [ink, ground] = [rgb(clear('ink')), rgb(clear('ground'))];
  const made = (of: string | number): Rgb => (typeof of === 'string' ? rgb(clear(of)) : [mix(ground[0], ink[0], of), mix(ground[1], ink[1], of), mix(ground[2], ink[2], of)]);
  return {
    dark: { ground: rgb(dark('ground')), ink: rgb(dark('ink')), gold: rgb(dark('gold')) },
    clear: Object.fromEntries(INKS.map((i) => [i, made(MADE[i])])) as Record<Ink, Rgb>,
  };
}
