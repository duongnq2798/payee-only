// The deposits that were counted for one day, out of the file of the survey itself (spikes/06-shielded-deposit-survey):
// for each the amount in ZEC with two digits, and the seconds from its Zcash block to the bridge. Null: it was refused.
import counted from '../../../../spikes/06-shielded-deposit-survey/evidence/points-2026-12-22.json' with { type: 'json' };

export type Deposit = readonly [zec: number, seconds: number | null];

/** The types of a JSON file know no pairs. A test looks at each of them. */
export const DEPOSITS = { ...counted, points: counted.points as unknown as readonly Deposit[] };

/** The same count for a later day: evidence/points-2026-12-27.json. A test holds these against it. */
export const AGAIN = { days: '27 and 28 December', deposits: 313, credited: 312, half: 73 } as const;

/** The value below which this share of the list lies. The survey counts in the same way: the nearest rank. */
export function shareOf(sorted: readonly number[], share: number): number {
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)] ?? 0;
}

const EDGES = [0.01, 0.1, 1, 10] as const;

/** The same points as a table: how many, and how fast, by amount. */
export function bandsOf(points: readonly Deposit[]) {
  const names = [`Below ${EDGES[0]} ZEC`, ...EDGES.slice(0, -1).map((e, i) => `${e} to ${EDGES[i + 1]} ZEC`), `${EDGES.at(-1)} ZEC and more`];
  return names.flatMap((name, i) => {
    const inside = points.filter(([zec]) => zec >= (EDGES[i - 1] ?? 0) && zec < (EDGES[i] ?? Infinity));
    const seconds = inside.flatMap(([, s]) => (s === null ? [] : [s])).toSorted((a, b) => a - b);
    return inside.length === 0 ? [] : [{ name, deposits: inside.length, half: shareOf(seconds, 0.5), most: shareOf(seconds, 0.9) }];
  });
}
