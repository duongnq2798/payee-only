// The edge between dark and clear, and what follows from it. Pure: numbers in, numbers out.

/** Run over rise: 15 up for 6 to the right, as in the two strokes of the name. */
export const SLANT = 0.4;

export const unit = (v: number): number => Math.min(1, Math.max(0, v));
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const soft = (t: number): number => t * t * (3 - 2 * t);

/** An edge is named by the place where it crosses the upper line of its window. */
export const edgeAt = (top: number, y: number): number => top - y * SLANT;

/** The edge stands just outside of a window of this size. */
export const outRight = (w: number, h: number): number => w + h * SLANT + 24;
export const OUT_LEFT = -24;

/** The even middle of a movement with short ends: the edge follows the hand and does not jump. */
export const sweep = (t: number): number => {
  const a = 0.14;
  const x = unit(t);
  const k = 1 / (1 - a);
  if (x < a) return (k * x * x) / (2 * a);
  if (x > 1 - a) return 1 - (k * (1 - x) * (1 - x)) / (2 * a);
  return k * (x - a / 2);
};

export interface EdgePlan {
  w: number;
  h: number;
  /** Edge of the request, in the page: it goes up with the page before it leaves. */
  promise: number;
  /** From here on the edge takes the first scene away. */
  leaves: number;
  /** Edge of the crossing where it goes through the figure, and where the figure stands whole. Null: it does not halt there. */
  rest: number;
  whole: number | null;
  /** Where the crossing begins to stand, in the page, and for how long. */
  stands: number;
  holds: number;
}
/** How far the page goes, in windows: the first scene is taken away; the edge comes, before and after the scene stands; it halts
 *  in the figure; goes to the whole figure; goes out. Without a second halt it sets out a little before the scene is let go. */
export const TRAVEL = { leave: 0.3, come: 0.46, settle: 0.04, halt: 0.18, next: 0.11, go: 0.5, early: 0.14 } as const;

/** 0: the first scene stands. 1: the edge has taken it away. */
export const leaving = ({ leaves, h }: EdgePlan, at: number): number => unit((at - leaves) / (TRAVEL.leave * h));
/** 0: still on its way in. 1: the edge halts in the figure. */
export const arrived = ({ stands, h }: EdgePlan, at: number): number => unit((at - stands + TRAVEL.come * h) / ((TRAVEL.come + TRAVEL.settle) * h));

export function edgeOf(plan: EdgePlan, at: number, raw: number): number {
  const { w, h, promise, rest, whole, stands, holds } = plan;
  const right = outRight(w, h);
  const t = (at - stands) / h;
  if (t < -TRAVEL.come) return mix(promise - raw * SLANT, right, soft(leaving(plan, at)));
  const halted = mix(right, rest, sweep(arrived(plan, at)));
  const last = whole === null ? halted : mix(halted, whole, soft(unit((t - TRAVEL.settle - TRAVEL.halt) / TRAVEL.next)));
  return mix(last, OUT_LEFT, sweep((t - holds / h + (whole === null ? TRAVEL.early : 0)) / TRAVEL.go));
}

/** What of a box lies on one side of the edge, as a clip. `left` and `y` are the corner of the box in the window. */
export function sideOf(side: 'clear' | 'dark', top: number, left: number, y: number, width: number, height: number): string {
  const a = edgeAt(top, y) - left;
  const b = edgeAt(top, y + height) - left;
  if (side === 'clear' ? a <= 0 : b >= width) return 'none';
  if (side === 'clear' ? b >= width : a <= 0) return 'inset(50%)';
  const [p, q, r] = [a.toFixed(1), b.toFixed(1), height.toFixed(1)];
  const end = side === 'clear' ? (Math.max(width, a) + 9).toFixed(1) : '-999';
  return `polygon(${p}px 0px,${end}px 0px,${end}px ${r}px,${q}px ${r}px)`;
}
