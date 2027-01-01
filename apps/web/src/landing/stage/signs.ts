// The names on the gates and the writing on the address and the payee: real type, laid on the planes of the world.
import { cameraOf, layOf, type Film, type Spot } from './camera.ts';
import { GATE, GATES, HOME, PAYEE, type Vec } from './world.ts';

/** Size of the type before it is laid down (stage.css says the same). */
export const PX = 48;
/** Type that is laid down smaller than this, in pixels of the page, cannot be read and is not there. */
const READ = 9;
/** The first line on a slab is as much larger than the address under it. */
const LARGE: Record<string, number> = { home: 2.35, payee: 1.5 };
type Camera = (p: Vec) => Spot;

/** `id`: the number of a gate, `home` or `payee`. */
const slabOf = (id: string) => (id === 'home' ? HOME : id === 'payee' ? PAYEE : null);
/** The corners of the plane that carries a writing. */
function planeOf(id: string): Vec[] {
  const slab = slabOf(id);
  if (slab) return [slab.x, slab.x + slab.long].flatMap((x): Vec[] => [[x, slab.high, slab.z], [x, slab.high, slab.z + slab.wide]]);
  const x = GATES[Number(id)] ?? 0;
  return [-GATE.half, GATE.half].flatMap((z): Vec[] => [[x, GATE.high, z], [x, GATE.high - GATE.beam, z]]);
}
/** How far the plane lies inside a frame of this size, whose upper part is covered. Under 0: a part of it is outside. */
export const insideBy = (id: string, camera: Camera, w: number, h: number, covered = 0): number => Math.min(...planeOf(id).map(camera).flatMap(([x, y]) => [x, w - x, y - covered, h - y]));

/** The transform that lays a writing down, and how large its type is then. `up`: how much of its gate stands. */
export function layOn(id: string, camera: Camera, up = 1): { transform: string; size: number } {
  const slab = slabOf(id);
  const em = id === 'home' ? 0.17 : id === 'payee' ? 0.2 : 0.212;
  const from: Vec = slab ? [slab.x + 0.13, slab.high, slab.z + 0.1] : [(GATES[Number(id)] ?? 0) - GATE.deep, (GATE.high - 0.1) * up, 0.1 - GATE.half];
  const [along, down]: readonly [Vec, Vec] = slab ? [[1, 0, 0], [0, 0, 1]] : [[0, 0, 1], [0, -1, 0]];
  const [[x, y], [lower, low]] = [camera(from), camera([from[0] + down[0], from[1] + down[1], from[2] + down[2]])];
  return { transform: layOf(camera, from, along, down, em, PX), size: Math.hypot(lower - x, low - y) * em };
}

/** `down`: how far the pane stands below the upper line of the window, `head`: what covers the window above. A name is there when it
 *  can be read and its gate stands whole in the scene; on the slabs the writing comes with the gold. From then on the window cuts it
 *  as it cuts its thing. It is there or not, never in part: the style sheet has the moment between. Film null: there is no world in
 *  the picture. */
export function placeSigns(signs: readonly HTMLElement[], film: Film | null, down: number, head: number, w: number, h: number): void {
  const inside = film !== null && Math.abs(down) < h;
  const camera = inside && cameraOf({ ...film.shot, y: film.shot.y + down });
  for (const el of signs) {
    const id = el.dataset['sign'] ?? '';
    let seen = false;
    if (inside && camera) {
      const slab = slabOf(id);
      const up = film.stand[Number(id)] ?? 1;
      const { transform, size } = layOn(id, camera, up);
      seen = size * (LARGE[id] ?? 1) >= READ && (slab ? film.stop > slab.x + 0.5 : up === 1 && insideBy(id, cameraOf(film.shot), w, h, head) > 0);
      el.toggleAttribute('data-far', slab !== null && size < READ);
      el.style.transform = transform;
    }
    el.toggleAttribute('data-on', seen);
  }
}
