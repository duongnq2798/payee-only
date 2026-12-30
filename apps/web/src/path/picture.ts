// The picture on a page: two canvases, one for what never changes and one for what the light touches. It draws when
// something has changed and then rests: no frame is asked for while everything stands, or while nobody sees it.
import { drawGround, drawLight } from './draw.ts';
import { labelsOf, placesOf, type Box } from './labels.ts';
import { lightOf, type Moving } from './light.ts';
import { between, cameraOf, formOf, min, round, sceneOf, type Camera, type PathState, type Scene, type View } from './model.ts';
import { inksAt, penOn, type Inks } from './pen.ts';

/** The light runs the whole way once, or answers a change. */
const RUN = 1250;
const ANSWER = 500;
/** The page comes to rest first. */
const REST = 350;

export interface Picture {
  /** Shows a state. The first one stands at once, or with `run` the light runs up to it as soon as the picture is seen. */
  show(state: PathState, run: boolean): void;
  end(): void;
  /** What it stands in just now, for what moves along with it (alive.ts). Null: not made yet. */
  now(): readonly [camera: Camera | null, scene: Scene | null, light: Moving | null, ratio: number, inks: Inks];
}

export const fill = (canvas: HTMLCanvasElement, camera: Camera, ratio: number): CanvasRenderingContext2D | null => {
  const [w, h] = [round(camera.width * ratio), round(camera.height * ratio)];
  // Setting a size clears it and takes new memory.
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const context = canvas.getContext('2d');
  context?.clearRect(0, 0, w, h);
  return context;
};

/** What the page has put over the picture: no label stands there. What stands before or behind it takes no room from it. */
function clearIn(host: HTMLElement): Box[] {
  const { x, y, height } = host.getBoundingClientRect();
  return [...(host.parentElement?.querySelectorAll('[data-clear]') ?? [])].map((e) => {
    const b = e.getBoundingClientRect();
    return new DOMRect(b.x - x, b.y - y, b.width, b.height);
  }).filter((b) => b.bottom > 0 && b.y < height);
}

function hang(host: HTMLElement, camera: Camera, scene: Scene): void {
  const all = new Map([...host.querySelectorAll<HTMLElement>('[data-label]')].map((e) => [e.dataset['label'], e]));
  const sizes = labelsOf(scene, camera).flatMap((id) => {
    const e = all.get(id);
    return e ? [{ id, width: e.offsetWidth, height: e.offsetHeight }] : [];
  });
  const places = new Map(placesOf(sizes, camera, scene, clearIn(host)).map((p) => [p.id as string, p]));
  for (const [id, e] of all) {
    const place = places.get(id ?? '');
    e.toggleAttribute('data-shown', !!place);
    if (!place) continue;
    const { box, lead } = place;
    e.toggleAttribute('data-before', !!lead && lead.left > box.left);
    e.style.transform = `translate(${round(box.left)}px, ${round(box.top)}px)`;
    if (lead) (e.firstElementChild as HTMLElement).style.cssText = `left:${round(lead.left + 1) - round(box.left)}px;top:${lead.top - box.top}px;height:${lead.bottom - lead.top}px`;
  }
}

export function pictureIn(host: HTMLElement, view: View): Picture {
  const [ground, top] = host.querySelectorAll('canvas') as unknown as [HTMLCanvasElement, HTMLCanvasElement];
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let camera: Camera | null = null;
  let light: Moving | null = null;
  let state: PathState | null = null;
  let scene: Scene | null = null;
  let seen = false;
  /** It is in sight or will be soon. Until then the still picture stands for it, and nothing is worked out. */
  let near = false;
  /** The first run is still to come. */
  let waits = false;
  let frame = 0;
  let last = 0;
  let ratio = 1;
  let inks = {} as Inks;

  const draw = (): void => {
    if (!camera || !scene || !light) return;
    const context = fill(top, camera, ratio);
    if (context) drawLight(penOn(context, inks, ratio), camera, scene, light);
  };
  const tick = (now: number): void => {
    const goes = light?.pass(between(now - last, 0, 80));
    last = now;
    draw();
    frame = goes ? requestAnimationFrame(tick) : 0;
  };
  const go = (ms: number, after = 0): void => {
    if (!light || !scene) return;
    light.aim(scene, ms, after);
    if (still.matches || !seen || document.hidden) {
      cancelAnimationFrame(frame);
      frame = 0;
      light.settle();
      draw();
    } else if (!frame) {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  };
  /** The first run, once the picture is seen. */
  const start = (): void => {
    if (!waits || !seen || !light) return;
    waits = false;
    go(RUN, REST);
  };

  const fit = (): void => {
    if (!near) return;
    const [width, height] = [host.clientWidth, host.clientHeight];
    if (!width || !height) return;
    const form = formOf(view, width);
    ratio = min(2, devicePixelRatio);
    const other = camera?.form.world !== form.world;
    camera = cameraOf(form, width, height);
    inks = inksAt(host);
    const context = fill(ground, camera, ratio);
    if (context) drawGround(penOn(context, inks, ratio), camera);
    host.setAttribute('data-drawn', '');
    if (!state) return;
    // Another world has other places: what was under way there has ended.
    scene = sceneOf(state, camera.world);
    if (other || !light) {
      light = lightOf(camera.world);
      light.aim(waits ? { ...scene, stop: -Infinity, gates: [] } : scene, 0);
      light.settle();
    } else light.aim(scene, ANSWER);
    if (!frame) {
      if (!waits) light.settle();
      draw();
    }
    hang(host, camera, scene);
    start();
  };

  // It tells the first size too, before the first paint: this is where the picture is made, once, and not while React works.
  const sizes = new ResizeObserver(() => {
    near ||= host.getBoundingClientRect().top < innerHeight * 1.5;
    fit();
  });
  sizes.observe(host);
  const coming = new IntersectionObserver((all) => {
    if (near || !all.some((e) => e.isIntersecting)) return;
    near = true;
    fit();
  }, { rootMargin: '50%' });
  coming.observe(host);
  const sight = new IntersectionObserver((all) => {
    seen = all.at(-1)?.isIntersecting ?? false;
    if (seen) start();
    // Out of sight nothing runs: it stands where it would have come to.
    else if (frame) go(0);
  }, { threshold: 0.2 });
  sight.observe(host);
  // With the type of the app the labels have another size.
  void document.fonts.ready.then(() => camera && scene && hang(host, camera, scene));

  return {
    show(next, run) {
      const first = !state;
      state = next;
      if (first) waits = run && !still.matches;
      if (first || !camera) return;
      scene = sceneOf(next, camera.world);
      hang(host, camera, scene);
      if (!waits) go(ANSWER);
    },
    now: () => [camera, scene, light, ratio, inks],
    end() {
      camera = null;
      sizes.disconnect();
      coming.disconnect();
      sight.disconnect();
      cancelAnimationFrame(frame);
    },
  };
}
