/** What the shop sells: a print of two herons. Drawn for this shop, and it stands nowhere else. */
const HERON = 'M31 3c-5 0-8 3-8 7 0 5 5 7 5 13 0 5-5 7-11 10C10 36 5 41 3 49c8-5 15-6 21-9l-2 21h2.4l3-21.5c6-2 9-8 9-15.5 0-7-4.4-9-4.4-14 0-2 1-3 2-3l12 1.5z';
const FEATHERS = 'M34 7l15 1.5L34 10zM7 45c5-7 12-7 19-12-3 6-10 10-19 12z';

const Heron = ({ at }: { at: string }) => (
  <g transform={at}>
    <path d={HERON} />
    <path className="shop-spot" d={FEATHERS} />
  </g>
);

export const Print = () => (
  <svg className="shop-print" viewBox="0 0 400 440" role="img" aria-label="The print: two herons in shallow water, and a red sun behind them">
    <circle className="shop-spot" cx="262" cy="150" r="74" />
    <Heron at="translate(52 78) scale(4.6)" />
    <Heron at="translate(364 196) scale(-2.9 2.9)" />
    <path className="shop-water" d="M40 358h150M214 358h62M58 374h46M128 374h200M84 390h232M140 406h110" />
  </svg>
);
