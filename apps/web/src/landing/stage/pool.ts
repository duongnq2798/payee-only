// The way of the pool through three scenes. It never leaves the window on that way: without it there would be nothing but
// black between two texts. Pure: numbers in, numbers out.
import { mix, soft, unit } from './edge.ts';

/** Middle of its ground, radius, turn, light. */
export interface Pool { x: number; y: number; r: number; yaw: number; light: number }
/** Middle of the ground and radius: of the first two in the page, of the third in its pane. */
export interface Spot { x: number; y: number; r: number }
export interface PoolPlan {
  h: number;
  spots: readonly [Spot, Spot, Spot];
  /** In a high window the first pool stays between the texts of two scenes, here in the page. */
  between: Spot | null;
}
const blend = (a: Pool, b: Pool, t: number): Pool => ({ x: mix(a.x, b.x, t), y: mix(a.y, b.y, t), r: mix(a.r, b.r, t), yaw: mix(a.yaw, b.yaw, t), light: mix(a.light, b.light, t) });

/** `left`: how far the edge has taken the first scene away, `on`: how far the page is from the second scene to the third, both 0 to
 *  1. `crossing`: where the pane of the third stands. The payment leaves the first of the answer; the other one only shines. */
export function poolsAt({ h, spots: [p, q, r], between }: PoolPlan, left: number, on: number, raw: number, crossing: number): [Pool, Pool | null] {
  const from = (start: number): number => soft(unit((on - start) / (1 - start)));
  // It crosses the window under the text, when that has gone up.
  const k = from(between ? 0.39 : 0.2);
  // In a wide window the texts go by beside it, and it waits for them at the lower side. In a high one it goes up after them, as far
  // as the middle.
  const y = between ? mix(Math.max(q.y - raw, 0.57 * h), r.y + crossing, from(0.65)) : mix(0.8 * h, Math.min(r.y + crossing, 0.94 * h), from(0));
  const next: Pool = { x: mix(q.x, r.x, k), y, r: mix(q.r, r.r, k), yaw: 42 + 22 * k, light: 1 };
  // Beside a phone's edge only its dim side is in the window.
  const first: Pool = { ...p, y: p.y - raw, yaw: 20, light: between ? 3.4 : 1 };
  if (!between) return [left < 1 ? blend(first, next, soft(left)) : next, null];
  const stays = blend(first, { ...between, y: between.y - raw, yaw: 36, light: 1 }, soft(left));
  return left < 1 ? [stays, next] : [next, stays];
}
