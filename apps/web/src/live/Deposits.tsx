import { memo } from 'react';
import { REPOSITORY } from '../ground/links.ts';
import { Folded, Link } from '../kit/index.ts';
import { SURVEY } from '../landing/facts.ts';
import { AGAIN, DEPOSITS, bandsOf } from './deposits.ts';
import { Plot, percent } from './Plot.tsx';

/** Amounts from a thousandth to a thousand: each step of the axis is ten times the one before. */
const FROM = -3;
const TO = 3;
const HIGHEST = 270;
const x = (zec: number): number => (Math.log10(zec) - FROM) / (TO - FROM);
const y = (seconds: number): number => seconds / HIGHEST;
const ACROSS = Array.from({ length: TO - FROM + 1 }, (_, i) => ({ at: i / (TO - FROM), text: `${Number((10 ** (FROM + i)).toFixed(3)).toLocaleString('en-US')}${i === TO - FROM ? ' ZEC' : ''}` }));
const UP = [0, 60, 120, 180, 240].map((s) => ({ at: y(s), text: `${s} s` }));

const timed = DEPOSITS.points.filter((p): p is readonly [number, number] => p[1] !== null);
const PLACES = timed.map(([zec, seconds]) => ({ x: x(zec), y: y(seconds) }));
const say = (i: number): string => {
  const [zec, seconds] = timed[i] as readonly [number, number];
  return `About ${zec} ZEC, ${seconds} seconds`;
};
const BANDS = bandsOf(DEPOSITS.points);

const Dots = memo(() => (
  <g className="dots">
    {PLACES.map((p, i) => (
      <circle key={i} cx={percent(p.x)} cy={percent(1 - p.y)} r="4" />
    ))}
  </g>
));

export const Deposits = () => {
  const half = DEPOSITS.seconds.median;
  return (
    <section className="tile live-deposits" aria-labelledby="deposits">
      <div className="tile-head">
        <h2 id="deposits">How fast the bridge takes shielded ZEC</h2>
        <p className="stamp">Measured 22 and 23 Dec 2026</p>
      </div>
      <p className="tile-number">
        {DEPOSITS.credited} of {DEPOSITS.deposits} taken
        <small>half of them within {half} seconds of their Zcash block (the dashed line)</small>
      </p>
      <Plot name="Seconds until the bridge had each deposit, by amount" className="plot-high" across={ACROSS} up={UP} places={PLACES} say={say}>
        <Dots />
        <line className="half" x1="0" x2="100%" y1={percent(1 - y(half))} y2={percent(1 - y(half))} />
        <text className="half-name" x="100%" y={percent(1 - y(half))} dy="-0.5em" textAnchor="end">
          Half within {half} s
        </text>
      </Plot>
      <div className="tile-note">
        <p>
          One point is one payment from shielded ZEC by somebody else that reached the bridge of this route within {SURVEY.hours} hours. The one that was refused was below the minimum. We kept two digits of the amount and the seconds, and nothing else.
        </p>
        <p>
          For {AGAIN.days} we counted once more: {AGAIN.credited} of {AGAIN.deposits}, half of them within {AGAIN.half} seconds.
        </p>
        {REPOSITORY !== null && <Link away href={`${REPOSITORY}/tree/main/${SURVEY.method}`}>How we counted</Link>}
      </div>
      <Folded title="By amount, as a table">
        <table className="numbers">
          <thead>
            <tr>
              <th scope="col">Amount</th>
              <th scope="col">Deposits</th>
              <th scope="col">Half within</th>
              <th scope="col">Nine of ten within</th>
            </tr>
          </thead>
          <tbody>
            {BANDS.map((b) => (
              <tr key={b.name}>
                <th scope="row">{b.name}</th>
                <td>{b.deposits}</td>
                <td>{b.half} s</td>
                <td>{b.most} s</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Folded>
    </section>
  );
};
