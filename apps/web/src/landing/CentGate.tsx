// The gate of "One cent more is another address", with the gold that runs through it. It is drawn once, in every state at once:
// which of it is seen says `data-gate` on the scene, in cent.css. So it is in the document only, and in no script (Kept.tsx).

/** A hundred for one unit of the world of src/path, whose payment runs from left to right here, on one level. */
const UNIT = 100;
/** Half of its width, its height, the strength of its posts and of its beam, and half its depth. */
const [HALF, HIGH, POST, BEAM, DEEP] = [0.78, 1.62, 0.2, 0.32, 0.16];
/** Half of the width of the gold. */
const WAY = 0.34;
/** Further than the widest window. */
const FAR = 40;

type Place = readonly [along: number, up: number, across: number];
/** Seen from the side and from above, by 50 and 24 degrees. cent.css lays the name of the gate on the same plane. */
const at = ([x, y, z]: Place): string => `${Math.round((x * 0.643 + z * 0.766) * UNIT * 10) / 10} ${Math.round((z * 0.262 - y * 0.9135) * UNIT * 10) / 10}`;
const area = (...corners: readonly Place[]): string => `M${corners.map(at).join('L')}Z`;
const line = (...places: readonly Place[]): string => `M${places.map(at).join('L')}`;

/** An upright plane across the way, and one along it. */
const across = (x: number, [low, high]: readonly [number, number], [a, b]: readonly [number, number]): string => area([x, low, a], [x, high, a], [x, high, b], [x, low, b]);
const beside = (z: number, [low, high]: readonly [number, number]): string => area([-DEEP, low, z], [-DEEP, high, z], [DEEP, high, z], [DEEP, low, z]);

const INNER = HALF - POST;
const UNDER = HIGH - BEAM;
/** The gold between two places, with its two dark edges. */
const Gold = ({ from, to, className }: { from: number; to: number; className?: string }) => (
  <g className={className}>
    <path className="cent-gold" d={area([from, 0, -WAY], [to, 0, -WAY], [to, 0, WAY], [from, 0, WAY])} />
    <path className="cent-edge" d={line([from, 0, -WAY], [to, 0, -WAY]) + line([from, 0, WAY], [to, 0, WAY])} />
  </g>
);
const TOP = area([-DEEP, HIGH, -HALF], [DEEP, HIGH, -HALF], [DEEP, HIGH, HALF], [-DEEP, HIGH, HALF]);

export const CentGate = () => (
  <svg className="cent-gate" viewBox="0 0 100 100" aria-hidden="true">
    <defs>
      <clipPath id="cent-opening">
        <path d={across(-DEEP, [0, UNDER], [-INNER, INNER])} />
      </clipPath>
    </defs>
    <path className="cent-side" d={beside(-INNER, [0, UNDER])} />
    <path className="cent-face" d={across(-DEEP, [0, HIGH], [-HALF, -INNER])} />
    <g className="cent-before">
      <Gold from={-FAR} to={-DEEP} />
      <path className="cent-edge" d={line([-DEEP, 0, -WAY], [-DEEP, 0, WAY])} />
    </g>
    {/* It begins earlier, over the end of the other one. */}
    <Gold className="cent-past" from={-DEEP - 0.6} to={FAR} />
    <g clipPath="url(#cent-opening)">
      <g className="cent-slab">
        <path className="cent-face" d={across(-DEEP, [-0.1, UNDER + 0.1], [-HALF, HALF])} />
        <path className="cent-bar" d={across(-DEEP, [0.52, 0.76], [-0.38, 0.38])} />
      </g>
    </g>
    <path className="cent-face" d={across(-DEEP, [0, HIGH], [INNER, HALF])} />
    <path className="cent-side" d={beside(HALF, [0, HIGH])} />
    <path className="cent-face" d={across(-DEEP, [UNDER, HIGH], [-HALF, HALF])} />
    <path className="cent-seam" d={line([-DEEP, 0, -INNER], [-DEEP, UNDER, -INNER], [-DEEP, UNDER, INNER], [-DEEP, 0, INNER])} />
    <path className="cent-side" d={TOP} />
    <path className="cent-gold cent-edge cent-lit" d={TOP} />
  </svg>
);
