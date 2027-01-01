// The still pictures of the landing page (src/landing/stage/still.ts). `tsx scripts/stills.ts` writes them into public/stills,
// after a change of the tokens, of the world or of its camera. A test says when that was forgotten.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { palettesOf, type Tokens } from '../src/landing/stage/inks.ts';
import { stillsOf } from '../src/landing/stage/still.ts';

export const STILLS = fileURLToPath(new URL('../public/stills', import.meta.url));

/** What the files have to be with the tokens of today, read where they are decided. */
export function stillsNow(): Record<string, string> {
  const css = readFileSync(fileURLToPath(new URL('../src/styles/app.css', import.meta.url)), 'utf8');
  const on = (ground: string): Tokens => {
    const block = css.slice(css.indexOf(`[data-ground='${ground}'] {\n    color-scheme`));
    return (name) => {
      const value = new RegExp(`--color-${name}: (#[0-9a-f]{6});`).exec(block)?.[1];
      if (!value) throw new Error(`app.css has no --color-${name} on the ${ground} ground`);
      return value;
    };
  };
  return stillsOf(palettesOf(on('dark'), on('clear')));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(STILLS, { recursive: true });
  for (const [name, text] of Object.entries(stillsNow())) {
    writeFileSync(resolve(STILLS, name), text);
    console.log(name, `${(text.length / 1000).toFixed(1)} kB, gzipped ${(gzipSync(text).length / 1000).toFixed(1)} kB`);
  }
}
