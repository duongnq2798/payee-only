import { useMemo } from 'react';
import { encode } from 'uqr';

/** Four modules of the tile around it: without them a camera does not find the code. */
const QUIET = 4;
/** The size of one module in CSS pixels, 0.8 mm on a usual screen. A code that would be wider than the sheet of a phone
 *  has smaller ones: a link of 900 characters is 109 modules wide with its quiet zone, 273 pixels. */
const MODULE = 3;
const SMALL = 2.5;
const WIDEST = 300;

/** The dark modules as runs of one path, and the width of the code with its quiet zone. */
export function pathOf(text: string): { d: string; modules: number } {
  // The weakest correction, because the smallest code has the largest modules, and a screen has no dirt and no folds.
  // Where the same size has room for a stronger one, it takes it.
  const { data, size } = encode(text, { ecc: 'L', boostEcc: true, border: 0 });
  let d = '';
  data.forEach((row, y) => {
    for (let x = 0; x < size; x++) {
      if (!row[x]) continue;
      const from = x;
      while (row[x + 1]) x++;
      d += `M${from + QUIET} ${y + QUIET}h${x - from + 1}v1H${from + QUIET}z`;
    }
  });
  return { d, modules: size + 2 * QUIET };
}

/** The code of a link, dark on an ivory tile whatever colours the system draws: many cameras do not read a light code on a
 *  dark ground. `name` is for who cannot scan it. */
export function Code({ text, name }: { text: string; name: string }) {
  const { d, modules } = useMemo(() => pathOf(text), [text]);
  const small = modules * MODULE > WIDEST;
  const width = modules * (small ? SMALL : MODULE);
  return (
    <svg className="code" role="img" aria-label={name} viewBox={`0 0 ${modules} ${modules}`} width={width} height={width} shapeRendering="crispEdges">
      <path className="code-tile" d={`M0 0h${modules}v${modules}H0z`} />
      <path className="code-dark" d={d} />
    </svg>
  );
}
