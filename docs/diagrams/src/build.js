// Draws every picture: node src/build.js [name …]. Stops with a list when the kit finds a fault in one of them.
import { readdirSync, writeFileSync } from 'node:fs';

const here = new URL('.', import.meta.url);
const only = process.argv.slice(2);
const names = readdirSync(here).map((f) => f.replace(/\.js$/, '')).filter((f) => !['kit', 'build', 'look'].includes(f) && (!only.length || only.includes(f)));
let bad = 0;
for (const name of names) {
  const picture = (await import(new URL(`${name}.js`, here))).default();
  const faults = picture.check();
  const svg = picture.svg();
  writeFileSync(new URL(`../${name}.svg`, here), svg);
  console.log(`${name}.svg  ${picture.w} x ${picture.h}  ${Math.round(svg.length / 1024)} KB  ${faults.length ? `${faults.length} faults` : 'no fault'}`);
  for (const f of faults) console.log(`   ${f}`);
  bad += faults.length;
}
process.exitCode = bad ? 1 : 0;
