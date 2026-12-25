// The gate of the picture, by itself: open and gold when the money came through it, or shut, with the bar of a refusal.
const WIDE = 92;
const HIGH = 112;
const DEEP = 24;
const POST = 22;
/** Along the gate, up, and through it. */
const at = (u: number, v: number, w: number): string => `${(48 + u + w * 1.05).toFixed(1)} ${(134 - v + u * 0.6 - w * 0.42).toFixed(1)}`;
const face = (...corners: Array<readonly [number, number, number]>): string => `M${corners.map((c) => at(...c)).join('L')}Z`;

const post = (u: number): { front: string; side: string } => ({
  front: face([u, 0, 0], [u + POST, 0, 0], [u + POST, HIGH, 0], [u, HIGH, 0]),
  side: face([u + POST, 0, 0], [u + POST, 0, DEEP], [u + POST, HIGH, DEEP], [u + POST, HIGH, 0]),
});

/** Points on five strands through the middle of the gate, `from` before it `to` behind it. */
const strands = (from: number, to: number): string =>
  [34, 40, 46, 52, 58].flatMap((u, k) => Array.from({ length: Math.floor((to - from) / 4) }, (_, i) => `M${at(u + 3 * Math.sin(i / 3 + k), 6 + 3 * Math.sin(i / 4 + k * 2), from + i * 4 + ((k * 7) % 4))}h0`)).join('');
const Strands = ({ from, to }: { from: number; to: number }) => <path d={strands(from, to)} className="stroke-gold" strokeWidth="2.2" strokeLinecap="round" />;

export function Gate({ open }: { open?: boolean }) {
  const [far, near] = [post(0), post(WIDE - POST)];
  const top = face([0, HIGH, 0], [WIDE, HIGH, 0], [WIDE, HIGH, DEEP], [0, HIGH, DEEP]);
  return (
    <svg className="gate" viewBox="0 0 200 200" aria-hidden="true">
      {open ? (
        <>
          <defs>
            <pattern id="gate-points" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="matrix(1 0.6 0 1 0 0)">
              <circle cx="2.5" cy="2.5" r="1.5" className="fill-gold" />
            </pattern>
          </defs>
          <Strands from={-44} to={0} />
          <path d={far.side} className="fill-block-front" />
          <path d={far.front} fill="url(#gate-points)" />
          <Strands from={0} to={96} />
          <path d={face([POST, HIGH - POST, 0], [WIDE - POST, HIGH - POST, 0], [WIDE - POST, HIGH, 0], [POST, HIGH, 0])} fill="url(#gate-points)" />
          <path d={near.side} className="fill-block-front" />
          <path d={near.front} fill="url(#gate-points)" />
          <path d={top} className="fill-gold" />
        </>
      ) : (
        <>
          <path d={near.side} className="fill-block-top" />
          <path d={face([0, 0, 0], [WIDE, 0, 0], [WIDE, HIGH, 0], [0, HIGH, 0])} className="fill-ink" />
          <path d={top} className="fill-ink" />
          <path d={`M${at(0, HIGH, 0)}L${at(WIDE, HIGH, 0)}L${at(WIDE, HIGH, DEEP)}`} className="stroke-block-top" fill="none" strokeWidth="1" />
          <path d={face([20, 50, 0], [WIDE - 20, 50, 0], [WIDE - 20, 66, 0], [20, 66, 0])} className="fill-ground" />
          <Strands from={-44} to={-4} />
        </>
      )}
    </svg>
  );
}
