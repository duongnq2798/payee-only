// The picture at the top of README.md: the path of a payment as the app draws it, with the name and one sentence.
import { readFileSync } from 'node:fs';
import { C, Picture } from './kit.js';

/** The path with everything paid, as src/path of the app drew it on the dark ground. */
const scene = readFileSync(new URL('../parts/hero-scene.svg', import.meta.url), 'utf8').replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');

export default () => {
  const p = new Picture({
    slug: 'hero', w: 1200, h: 560, title: 'Payee Only',
    desc: 'Payee Only. Ask in USDT, get paid from shielded ZEC. A stream leaves a dome of points, the shielded pool of Zcash, passes six gates, which stand for what the receipt checks afterwards, and ends on the blocks of BNB Chain at the payee.',
  });
  p.raw(`<g transform="translate(0 150)">${scene}</g>`, 'back');
  p.raw(`<path d="M43 88l14.4-36M58 88l14.4-36" fill="none" stroke="${C.ink}" stroke-width="3.8"/>`);
  p.text(92, 86, 'Payee Only', { size: 44, weight: 500, track: -0.035 });
  p.text(42, 146, 'Ask in USDT. Get paid from shielded ZEC.', { size: 27, weight: 500, track: -0.02 });
  p.text(42, 180, 'A payment request on BNB Chain that anyone can check without a wallet.', { size: 18, fill: C.ink2 });
  p.text(106, 530, 'Zcash, shielded pool', { size: 16, fill: C.ink2 });
  p.text(520, 474, 'Six checks, by anyone, afterwards', { size: 16, fill: C.gold });
  p.text(1040, 446, 'BNB Chain', { size: 16, fill: C.ink2 });
  return p;
};
