import type { CSSProperties, ReactNode } from 'react';
import { usePick, type Place } from './usePick.ts';

export interface Tick {
  at: number;
  text: string;
}
interface PlotProps {
  /** What is drawn, for who does not see it. */
  name: string;
  className?: string;
  across: readonly Tick[];
  up: readonly Tick[];
  places: readonly Place[];
  /** The value at a place, in words: beside it, and for a screen reader. */
  say: (i: number) => string;
  /** The nearest value to the left or right, whatever its height: for a line. */
  along?: boolean;
  /** Inside an <svg>, in percent of the plot. */
  children: ReactNode;
}

export const percent = (n: number): string => `${Math.round(n * 1000) / 10}%`;

/** The lines, the names of both axes and the value a person points at. Everything stands in percent, so it is drawn without
 *  a script and at every width. */
export function Plot({ name, className = '', across, up, places, say, along = false, children }: PlotProps) {
  const { at, handlers } = usePick(places, { along });
  const place = at === null ? undefined : places[at];
  const value = at ?? places.length - 1;
  return (
    <div className={`plot ${className}`}>
      <div className="plot-field" role="slider" tabIndex={0} aria-label={name} aria-valuemin={1} aria-valuemax={places.length} aria-valuenow={value + 1} aria-valuetext={say(value)} {...handlers}>
        <svg aria-hidden="true">
          {up.map((t) => (
            <line key={t.at} className="plot-line" x1="0" x2="100%" y1={percent(1 - t.at)} y2={percent(1 - t.at)} />
          ))}
          {children}
          {place && (
            <g className="plot-picked">
              {along && <line x1={percent(place.x)} x2={percent(place.x)} y1="0" y2="100%" />}
              <circle cx={percent(place.x)} cy={percent(1 - place.y)} r="6" />
            </g>
          )}
        </svg>
        {place && at !== null && (
          <p className="plot-said" data-left={place.x > 0.5 || undefined} style={{ '--x': place.x, insetInlineStart: percent(place.x), insetBlockStart: percent(1 - place.y) } as CSSProperties}>
            {say(at)}
          </p>
        )}
      </div>
      <svg className="plot-up" aria-hidden="true">
        {up.map((t) => (
          <text key={t.at} x="100%" y={percent(1 - t.at)} dy="0.35em" textAnchor="end">
            {t.text}
          </text>
        ))}
      </svg>
      <svg className="plot-across" aria-hidden="true">
        {across.map((t) => (
          <text key={t.at} x={percent(t.at)} y="1em" textAnchor={t.at < 0.04 ? 'start' : t.at > 0.96 ? 'end' : 'middle'}>
            {t.text}
          </text>
        ))}
      </svg>
    </div>
  );
}
