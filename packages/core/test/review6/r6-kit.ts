// Review 6 kit (round 3b, SPEC draft 5). EVERYTHING HERE IS SIMULATED: hostile values a remote party might choose,
// and the walk that puts one of them at every place of an answer. No network.
import type { VerifyResult } from '../../src/verify.js';

/**
 * Every character SPEC section 4 calls hidden, by Unicode property. Draft 6: until then this was the list of draft 5
 * (C0, C1, U+007F, zero-width, direction, separators). Written out here on its own, not taken from the library.
 */
export const FORBIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]|(?! )\p{Zs}/u;

/** A text of 420 characters in which no run of 6 characters occurs twice, so a part of it can be found again. */
export const LONG: string = Array.from({ length: 70 }, (_x, i) => `~${(i + 1000).toString(36).toUpperCase().padStart(4, 'k')}!`).join('');
/** A short text with one character of every range the SPEC names. */
export const CTRL = 'c\u0000\u0007\n\r\u001b\u007f\u0085\u009f\u200b\u200d\u200e\u200f\u202a\u202e\u2066\u2069\ufeff\u2028\u2029\u00a0\u00ad\u061c\u2060\u2800\ufe0f\u{e0041}t'; // Draft 6: the last seven
/** Both at once: the control characters in front, so they sit inside the part that is shown. */
export const BOTH = `${CTRL}${LONG}`;

/** The longest run of consecutive characters of `payload` that `text` contains. */
export function longestRun(text: string, payload: string = LONG): number {
  let best = 0;
  for (let i = 0; i < payload.length; i++) {
    let k = best + 1;
    while (i + k <= payload.length && text.includes(payload.slice(i, i + k))) k++;
    if (k - 1 > best) best = k - 1;
  }
  return best;
}

/** Every text inside a value, with the path to it. Map keys and object keys are texts as well. */
export function textsOf(v: unknown, path = '$', out: Array<{ path: string; text: string }> = [], seen = new Set<unknown>()): Array<{ path: string; text: string }> {
  if (typeof v === 'string') out.push({ path, text: v });
  else if (typeof v === 'object' && v !== null) {
    if (seen.has(v)) return out;
    seen.add(v);
    if (Array.isArray(v)) v.forEach((x, i) => textsOf(x, `${path}[${i}]`, out, seen));
    else if (v instanceof Error) {
      out.push({ path: `${path}.message`, text: v.message });
      for (const [k, x] of Object.entries(v)) textsOf(x, `${path}.${k}`, out, seen);
    } else
      for (const [k, x] of Object.entries(v)) {
        out.push({ path: `${path}{key}`, text: k });
        textsOf(x, `${path}.${k}`, out, seen);
      }
  }
  return out;
}

/**
 * What is wrong with the texts of a result: a character that must be written out, or more than 80 consecutive
 * characters of the long hostile value. Empty when nothing is.
 */
export function dirty(v: unknown, limit = 80): string[] {
  const bad: string[] = [];
  for (const { path, text } of textsOf(v)) {
    if (FORBIDDEN.test(text)) bad.push(`${path}: a character that must be written out, in ${JSON.stringify(text).slice(0, 160)}`);
    const run = longestRun(text);
    if (run > limit) bad.push(`${path}: ${run} consecutive characters of the hostile value, in a text of ${text.length} characters`);
  }
  return bad;
}

/** The texts of a VerifyResult that a page shows: checks, verdict, trust, and the notes of the settlement part. */
export const shownOf = (r: VerifyResult): unknown => ({
  checks: r.checks,
  verdict: r.verdict,
  trust: r.trust,
  pendingNote: r.settlement.record?.pendingNote ?? null,
  historyReason: r.settlement.history?.reason ?? null,
  historyTx: r.settlement.history?.events.map((e) => e.txHash) ?? [],
});

/**
 * R6_FULL=1 runs every hostile value of every kind at every place: several minutes of CPU, which the review ran and
 * reports. Without it the same tests run a FIXED PART (the five kinds below, and every n-th place where a test says
 * so), so that these files do not slow the suite down and push tests of other files over their time limit.
 */
export const FULL = process.env.R6_FULL === '1';
export const MODE = FULL ? 'R6_FULL=1: every place, every kind' : 'a fixed part; R6_FULL=1 runs every place and every kind';
/** Every element with R6_FULL=1, every n-th one otherwise. */
export const part = <T>(xs: readonly T[], every: number): T[] => (FULL ? [...xs] : xs.filter((_x, i) => i % every === 0));
const CORE_KINDS = ['a long text', 'both', 'an object whose key is the hostile text', 'a list that holds the hostile text', 'a number'];

/** Hostile values of every JSON kind (and, where `beyondJson`, of kinds only a source object can hand over). `all` false: the five core kinds. */
export function hostileValues(beyondJson = false, all: boolean = FULL): Array<[string, unknown]> {
  const every = everyHostileValue(beyondJson);
  return all ? every : every.filter(([kind]) => CORE_KINDS.includes(kind) || kind === 'a bigint of 400 digits');
}
function everyHostileValue(beyondJson: boolean): Array<[string, unknown]> {
  const json: Array<[string, unknown]> = [
    ['a long text', LONG],
    ['a text with control and direction characters', CTRL],
    ['both', BOTH],
    ['a long text of digits', '9'.repeat(400)],
    ['an object that holds the long text', { a: LONG, b: { c: CTRL } }],
    ['an object whose key is the hostile text', { [BOTH]: 1 }],
    ['a list that holds the hostile text', [LONG, CTRL, [BOTH]]],
    ['a number', 1e300],
    ['a negative number', -1],
    ['zero', 0],
    ['true', true],
    ['false', false],
    ['null', null],
    ['the empty text', ''],
    ['an empty object', {}],
    ['an empty list', []],
  ];
  if (!beyondJson) return json;
  return [...json, ['a bigint of 400 digits', BigInt('9'.repeat(400))], ['nothing', undefined], ['not a number', NaN]];
}

export type Path = Array<string | number>;

/** Every path into a JSON value: the containers and the leaves. */
export function pathsOf(v: unknown, at: Path = [], out: Path[] = []): Path[] {
  if (at.length > 0) out.push(at);
  if (Array.isArray(v)) v.forEach((x, i) => pathsOf(x, [...at, i], out));
  else if (typeof v === 'object' && v !== null) for (const [k, x] of Object.entries(v)) pathsOf(x, [...at, k], out);
  return out;
}

const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

/** A deep copy of `base` with the value at `path` replaced. */
export function withAt<T>(base: T, path: Path, value: unknown): T {
  const copy = clone(base) as any;
  let o = copy;
  for (let i = 0; i < path.length - 1; i++) o = o[path[i] as string];
  o[path[path.length - 1] as string] = value;
  return copy as T;
}

/** A deep copy of `base` with a new key in the object at `path` ([] is the top). */
export function withKey<T>(base: T, path: Path, key: string, value: unknown): T {
  const copy = clone(base) as any;
  let o = copy;
  for (const p of path) o = o[p as string];
  o[key] = value;
  return copy as T;
}

/** The paths of the objects (not the lists, not the leaves) inside a JSON value, the top included. */
export function objectPathsOf(v: unknown): Path[] {
  const all: Path[] = [[], ...pathsOf(v)];
  const at = (p: Path): unknown => p.reduce<any>((o, k) => o[k as string], v);
  return all.filter((p) => {
    const x = at(p);
    return typeof x === 'object' && x !== null && !Array.isArray(x);
  });
}

export const showPath = (p: Path): string => (p.length === 0 ? '(top)' : p.join('.'));

/** The verdict codes that state a payment. */
export const PAID = ['PAID_ON_TIME_SHIELDED', 'PAID_ON_TIME_SHIELDED_ONE_SOURCE', 'PAID_FROM_TRANSPARENT', 'PAID_LATE'] as const;
