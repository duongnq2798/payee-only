// The payment in the dark: points of a shielded pool, of the ground around it, and of what runs out of it.

/** Always the same numbers. */
export function numbers(seed: number): () => number {
  let now = seed;
  return () => (now = (Math.imul(now, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

/** Numbers for one point. */
export const POINT = 8;
/** The pool (kind 0), its ground (1) and the stream (2): x y z kind, then four numbers of its own. The pool has a radius of 1. */
export function cloudOf(random: () => number): number[] {
  const rows: number[] = [];
  const rings = 44;
  for (let i = 0; i <= rings; i++) {
    const a = ((i / rings) * Math.PI) / 2;
    const n = Math.max(1, Math.round(2 * Math.PI * Math.cos(a) * 30));
    for (let k = 0; k < n; k++) {
      const b = (k / n) * Math.PI * 2 + i * 0.5;
      const [x, y, z] = [Math.cos(b) * Math.cos(a), Math.sin(a), Math.sin(b) * Math.cos(a)];
      // The light comes from the upper left.
      rows.push(x, y * 0.875, z, 0, Math.min(1, Math.max(0, -x * 0.6 + y * 0.62 + z * 0.1)), 0, 0, 0);
    }
  }
  for (let x = -2.1; x < 2.1; x += 0.08) {
    for (let z = -1.75; z <= 1.75; z += 0.08) {
      const e = Math.min(1, Math.max(0, (1.75 - Math.hypot(x / 1.2, z)) / 0.7));
      if (Math.hypot(x, z) > 1.04 && random() < e) rows.push(x, 0, z, 1, e, 0, 0, 0);
    }
  }
  const strands = 21;
  for (let i = 0; i < 3600; i++) {
    const strand = i % strands;
    const q = (strand * 0.618) % 1;
    rows.push(random(), (strand / (strands - 1)) * 1.88 - 0.94 + (random() - 0.5) * 0.05, 0, 2, 0.8 + q * 1.1, (strand * 0.381) % 1, q, 0);
  }
  return rows;
}
