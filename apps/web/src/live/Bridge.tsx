import { clock, moment, span } from '../ground/format.ts';
import { Folded, Holding } from '../kit/index.ts';
import { Plot, percent, type Tick } from './Plot.tsx';
import { isOld, lastOf, type Reading } from './pulse.ts';
import { DAY, type Level } from './read.ts';
import { changeOf, scaleOf, wholeZec } from './view.ts';

const SIX_HOURS = DAY / 4;
const inZec = (l: Level): number => Number(l.zat) / 1e8;

function Curve({ day }: { day: readonly Level[] }) {
  const [first, last] = [day[0] as Level, day.at(-1) as Level];
  const { at, ticks } = scaleOf(day.map(inZec));
  const x = (time: number): number => (time - first.time) / (last.time - first.time);
  const places = day.map((l) => ({ x: x(l.time), y: at(inZec(l)) }));
  const line = places.map((p) => `${Math.round(p.x * 10_000) / 100} ${Math.round((1 - p.y) * 10_000) / 100}`).join('L');
  let across: Tick[] = [];
  for (let t = Math.ceil(first.time / SIX_HOURS) * SIX_HOURS; t < last.time; t += SIX_HOURS) across.push({ at: x(t), text: clock(t) });
  // The zone stands once, at the last one: on a phone there is no room for it at each.
  across = across.filter((t) => t.at > 0.03 && t.at < 0.92).map((t, i, all) => (i === all.length - 1 ? t : { ...t, text: t.text.slice(0, 5) }));
  return (
    <Plot
      name="ZEC on the bridge, over the last day"
      className="plot-low"
      along
      across={across}
      up={ticks.map((t) => ({ at: at(t), text: t.toLocaleString('en-US') }))}
      places={places}
      say={(i) => `${wholeZec((day[i] as Level).zat)}, ${moment((day[i] as Level).time)}`}
    >
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="curve">
        <path className="curve-line" d={`M${line}`} />
      </svg>
      <circle className="curve-now" cx="100%" cy={percent(1 - (places.at(-1)?.y ?? 0))} r="4" />
    </Plot>
  );
}

/** When it was read, or that nobody answers. An old number is never shown as one of now. It ends at the right, so a sentence of
 *  another length begins elsewhere: each kind is an element of its own, and none moves. */
export function Stamp({ reading, now, who }: { reading: Reading<unknown>; now: number | null; who: string }) {
  if (reading.at === 'asked') return <p key="asked" className="stamp">Being read</p>;
  const last = lastOf(reading);
  if (last === null) return <p key="none" className="stamp">No number from {who} yet. Asked again soon.</p>;
  if (reading.at === 'silent') return <p key="silent" className="stamp">No new number from {who}. Last read {clock(last.readAt)}</p>;
  if (isOld(reading, now)) return <p key="old" className="stamp">Last read {clock(last.readAt)}</p>;
  const ago = (now ?? last.readAt) - last.readAt;
  return (
    <p key="live" className="stamp" data-live>
      Live, read {ago < 1000 ? 'just now' : `${span(ago)} ago`}
    </p>
  );
}

export function Bridge({ reading, now }: { reading: Reading<readonly Level[]>; now: number | null }) {
  const day = lastOf(reading)?.value ?? null;
  const last = day?.at(-1);
  return (
    <section className="tile live-bridge" aria-labelledby="bridge" data-old={isOld(reading, now) || undefined}>
      <div className="tile-head">
        <h2 id="bridge">ZEC on the bridge</h2>
        <Stamp reading={reading} now={now} who="NEAR" />
      </div>
      <p className="tile-number">
        {last ? wholeZec(last.zat) : <Holding like={'142,495\u00a0ZEC'} name="Not read yet" />}
        <small>{day && last ? `${changeOf(day)} in ${Math.round((last.time - (day[0] as Level).time) / 3_600_000)} hours` : '\u00a0'}</small>
      </p>
      {day ? <Curve day={day} /> : <div className="plot plot-low" />}
      <p className="tile-note">The bridge takes ZEC into the route that pays our requests. This is what everybody has in it, not only our payers.</p>
      <Folded title="Every two hours, as a table">
        {day === null ? (
          <p>Not read yet.</p>
        ) : (
          <table className="numbers">
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">On the bridge</th>
              </tr>
            </thead>
            <tbody>
              {day.toReversed().map((l) => (
                <tr key={l.time}>
                  <th scope="row">{moment(l.time)}</th>
                  <td>{wholeZec(l.zat)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Folded>
    </section>
  );
}
