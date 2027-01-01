// The first four scenes as one picture that follows the page. The style sheet owns every composition; this reads where its
// anchors are, and draws between them. Nothing of it is needed to read the page: until the picture stands, and wherever it
// cannot, the page is the still one.
import { filmOf, keysOf, passed, type Frame, type Keys } from './camera.ts';
import { TRAVEL, arrived, edgeOf, leaving, mix, sideOf, soft, unit, type EdgePlan } from './edge.ts';
import { palettesOf, type Tokens } from './inks.ts';
import { QUIET, penOn } from './pen.ts';
import { keepPlace, type Keeper } from './place.ts';
import { poolsAt, type PoolPlan, type Spot } from './pool.ts';
import { placeSigns } from './signs.ts';
import { HOME } from './world.ts';

/** Who gets the moving picture (stage.css has the others). A low window under 60rem has no room for a world beside or under its
 *  text, and with a large type of the reader's own every window is a small one. */
const LIVE = 'screen and (prefers-reduced-motion: no-preference) and (min-width: 20rem) and (min-height: 35rem) and ((width >= 60rem) or (aspect-ratio <= 11/10))';
const SOFT_MS = 60;
/** The points come up when the picture stands. */
const RISE_MS = 480;
/** What only flows is drawn about thirty times a second. Where a picture takes longer than SLOW_MS in the mean, it stands. */
const PAUSE_MS = 30;
const SLOW_MS = 17;
const WARM_MS = 2500;
/** Later than this nobody waits for the picture any more: who reads what it would change keeps the still page until then. */
const LATE_MS = 3000;

interface Box { x: number; y: number; w: number; h: number }
type SceneName = 'promise' | 'shielded' | 'crossing' | 'checks';
interface Scene { el: HTMLElement; pane: HTMLElement; top: number; holds: number }
interface Plan {
  w: number;
  h: number;
  ratio: number;
  /** Where the stage ends in the page: behind it nothing is drawn. */
  ends: number;
  scenes: Record<SceneName, Scene>;
  edge: EdgePlan;
  pools: PoolPlan;
  bands: readonly [Box, Box];
  pitch: number;
  bar: number;
  head: number;
  quiet: ReadonlyArray<{ scene: SceneName; box: Box; el: HTMLElement }>;
  sides: ReadonlyArray<{ el: HTMLElement; side: 'clear' | 'dark'; scene: SceneName | null; box: Box }>;
  keys: Keys;
}

const all = (root: ParentNode, query: string): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(query)];
function one(root: ParentNode, query: string): HTMLElement {
  const found = root.querySelector<HTMLElement>(query);
  if (!found) throw new Error(`The stage needs ${query}`);
  return found;
}
/** The letters of an element as points, measured from the corner of `from`. */
function pointsOf(el: HTMLElement, from: DOMRect, step: number): number[] {
  const style = getComputedStyle(el);
  const range = document.createRange();
  range.selectNodeContents(el);
  const box = range.getBoundingClientRect();
  const node = el.firstChild as Text;
  const sheet = document.createElement('canvas');
  sheet.width = Math.ceil(box.width) + 40;
  sheet.height = Math.ceil(box.height);
  const ctx = sheet.getContext('2d', { willReadFrequently: true });
  const out: number[] = [];
  if (!ctx || !box.width) return out;
  ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = ctx.measureText('0');
  // Character by character, where the page has it: not every browser can space out the type of a canvas.
  for (let i = 0; i < node.length; i++) {
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    ctx.fillText(node.data.charAt(i), range.getBoundingClientRect().left - box.left, (box.height - up - down) / 2 + up);
  }
  const { data } = ctx.getImageData(0, 0, sheet.width, sheet.height);
  for (let y = step / 2; y < sheet.height; y += step) {
    for (let x = step / 2; x < sheet.width; x += step) {
      if ((data[(Math.floor(y) * sheet.width + Math.floor(x)) * 4 + 3] ?? 0) > 120) out.push(box.left - from.left + x, box.top - from.top + y);
    }
  }
  return out;
}
const tokensOn = (el: Element): Tokens => {
  const style = getComputedStyle(el);
  return (name) => style.getPropertyValue(`--color-${name}`);
};

/** Makes this page the moving one wherever it can be, until the answer is called. */
export function mount(root: HTMLElement): () => void {
  const query = matchMedia(LIVE);
  const button = root.querySelector<HTMLButtonElement>('[data-pause]');
  let living: ReturnType<typeof live> = null;
  let broken = false;
  // The button remembers it, also over a second mount.
  let paused = button?.hasAttribute('data-off') ?? false;
  const press = (): void => {
    paused = !paused;
    button?.toggleAttribute('data-off', paused);
    const words = button?.querySelector('[data-word]');
    if (words) words.textContent = paused ? 'Play' : 'Pause';
    living?.wake();
  };
  const stop = (): void => {
    living?.end();
    living = null;
  };
  /** No graphics unit, or not any more: the still pictures come, also where the moving one should stand. */
  const fail = (): void => {
    broken = true;
    stop();
    root.toggleAttribute('data-still', true);
  };
  const place = keepPlace(root);
  let first = true;
  const turn = (): void => {
    removeEventListener('scroll', turn);
    if (!query.matches || broken) return stop();
    if (first && performance.now() > LATE_MS && !place.back && all(root, '[data-scene=crossing], [data-scene=checks]').some((el) => el.getBoundingClientRect().top < innerHeight && el.getBoundingClientRect().bottom > 0)) {
      root.toggleAttribute('data-still', true);
      addEventListener('scroll', turn, { passive: true });
      return;
    }
    first = false;
    root.toggleAttribute('data-still', false);
    living ??= live(root, place, () => paused, fail);
    if (!living) fail();
  };
  button?.addEventListener('click', press);
  query.addEventListener('change', turn);
  turn();
  return () => {
    query.removeEventListener('change', turn);
    removeEventListener('scroll', turn);
    button?.removeEventListener('click', press);
    stop();
    place.end();
  };
}

/** Null, or later a call of `lost`: no graphics unit, and the still page stays. */
function live(root: HTMLElement, place: Keeper, paused: () => boolean, lost: () => void): { end(): void; wake(): void } | null {
  const canvas = one(root, 'canvas') as HTMLCanvasElement;
  const pen = penOn(canvas, palettesOf(tokensOn(root), tokensOn(one(root, '[data-ground=clear]'))));
  if (!pen) return null;

  const signs = all(root, '[data-sign]');
  const steps = all(root, '[data-step]');
  const names = all(root, '[data-name]');
  // Its text node stays: with a new one the browser lays out the whole page, in the middle of a move of the camera.
  const count = one(root, '[data-count]').firstChild as Text;
  const head = one(root, '.head-over > [data-side]');

  let plan: Plan | null = null;
  let ended = false;
  let [at, last, flow, asked, seen, risen] = [-1, 0, 0.4, 0, true, 0];
  /** How long a picture takes in the mean. */
  let [cost, since] = [0, 0];
  let [pause, later]: Array<ReturnType<typeof setTimeout> | undefined> = [];
  let [shown, spoken, letters] = [-1, '', ''];
  const quiet = new Float32Array(QUIET * 4);

  const fit = (): void => {
    const [w, h] = [canvas.clientWidth, canvas.clientHeight];
    const sceneOf = (name: SceneName): Scene => {
      const el = one(root, `[data-scene=${name}]`);
      const pane = el.querySelector<HTMLElement>('[data-at=pane]') ?? el;
      return { el, pane, top: el.getBoundingClientRect().top + scrollY, holds: el.offsetHeight - pane.offsetHeight };
    };
    const scenes = { promise: sceneOf('promise'), shielded: sceneOf('shielded'), crossing: sceneOf('crossing'), checks: sceneOf('checks') };
    const boxIn = ({ pane }: Scene, el: Element): Box => {
      const [a, b] = [pane.getBoundingClientRect(), el.getBoundingClientRect()];
      return { x: b.left - a.left, y: b.top - a.top, w: b.width, h: b.height };
    };
    const anchor = (scene: Scene, name: string): Box => boxIn(scene, one(scene.el, `[data-at=${name}]`));
    const nameOf = (el: Element): SceneName => (el.closest<HTMLElement>('[data-scene]')?.dataset['scene'] ?? 'promise') as SceneName;
    const { promise, shielded, crossing, checks } = scenes;
    const second = one(promise.el, '[data-at=second]');
    const [edge, rest, whole, late] = [anchor(promise, 'edge'), anchor(crossing, 'edge'), anchor(crossing, 'whole'), anchor(shielded, 'late')];
    const top = head.offsetHeight;
    const spot = (scene: Scene, down: number): Spot => {
      const box = anchor(scene, 'pool');
      return { x: box.x + box.w / 2, y: box.y + box.h + down, r: box.w / 2 };
    };
    const texted = all(root, '[data-quiet]').map((el) => ({ el, scene: nameOf(el), box: boxIn(scenes[nameOf(el)], el) }));
    const sidesOf = (name: SceneName, of: (box: Box) => number): number[] => texted.filter((t) => t.scene === name && !names.includes(t.el)).map((t) => of(t.box) + scenes[name].top);
    const [ends, from] = [Math.max(...sidesOf('promise', (b) => b.y + b.h)), Math.min(...sidesOf('shielded', (b) => b.y))];
    const r = Math.max(0, Math.min(0.45 * w, (from - ends - 40) / 1.5));
    const texts = all(checks.el, '[data-at=say]').map((el): Frame => {
      const { x, y, w: wide, h: high } = boxIn(checks, el);
      return [x, y, x + wide, y + high];
    });
    const ratio = Math.min(2, devicePixelRatio || 1);
    plan = {
      w, h, ratio, scenes,
      ends: root.getBoundingClientRect().bottom + scrollY,
      // The text of the second scene comes onto the dark: the edge goes with its first line.
      edge: { w, h, promise: edge.x, leaves: Math.max(0, shielded.top + late.y - h), rest: rest.x, whole: whole.x < rest.x ? whole.x : null, stands: crossing.top, holds: crossing.holds },
      pools: { h, spots: [spot(promise, promise.top), spot(shielded, shielded.top), spot(crossing, 0)], between: h > w * 1.1 ? { x: w / 2, y: from - 20 - 0.6 * r, r } : null },
      bands: [anchor(promise, 'band'), anchor(crossing, 'band')],
      pitch: second.offsetLeft - edge.x, bar: second.offsetWidth,
      head: top,
      quiet: texted,
      sides: [
        ...all(root, '[data-scene] [data-side]').map((el) => ({ el, side: el.dataset['side'] as 'clear' | 'dark', scene: nameOf(el), box: boxIn(scenes[nameOf(el)], el) })),
        { el: head, side: 'clear' as const, scene: null, box: { x: 0, y: 0, w, h: top } },
      ],
      keys: keysOf({ w, h: checks.pane.offsetHeight, top: top + 12, side: texts[0]?.[0] ?? 16, texts }),
    };
    pen.size(w, h, ratio);
    const amount = one(crossing.el, '[data-at=amount]');
    const now = `${w} ${h} ${getComputedStyle(amount).fontSize} ${ratio}`;
    if (now !== letters) {
      letters = now;
      const step = Math.max(2.3, parseFloat(getComputedStyle(amount).fontSize) / 88);
      pen.letters(pointsOf(amount, crossing.pane.getBoundingClientRect(), step), step * 0.78);
    }
  };

  /** Where the pane of a scene stands in the window. A pane that is pinned stands at 0 as long as it is held. */
  const topOf = ({ top, holds }: Scene, raw: number): number => (raw < top ? top - raw : Math.min(0, top + holds - raw));

  const draw = (raw: number): void => {
    if (!plan) return;
    const { w, h, scenes, edge: e, pools, bands } = plan;
    const edge = edgeOf(e, at, raw);
    const [crossing, checks] = [topOf(scenes.crossing, raw), topOf(scenes.checks, raw)];

    for (const { el, side, scene, box } of plan.sides) {
      const y = box.y + (scene ? topOf(scenes[scene], raw) : 0);
      const cut = y > h || y + box.h < 0 ? 'inset(50%)' : sideOf(side, edge, box.x, y, box.w, box.h);
      if (el.style.clipPath !== cut) el.style.clipPath = cut;
    }

    if (crossing + h > 0) {
      const gone = Math.max(0, at - e.stands - e.holds);
      const left = leaving(e, at);
      const late = arrived(e, at);
      const second = late > 0;
      const t = unit((at - scenes.shielded.top) / (e.stands - 0.02 * h - scenes.shielded.top));
      const [pool, also] = poolsAt(pools, left, t, raw, crossing);
      names.forEach((el, i) => {
        const at = pools.spots[i] as Spot;
        const own = [pool, also].find((p) => p && Math.abs(p.x - at.x) < 0.06 * p.r);
        const by = own ? own.y - at.y + raw : h;
        el.toggleAttribute('data-away', Math.abs(by) > 0.15 * h);
        el.style.translate = `0 ${by}px`;
      });
      const band = second ? bands[1] : bands[0];
      quiet.fill(-9e3);
      plan.quiet.filter(({ el }) => !el.hasAttribute('data-away')).map(({ scene, box }) => ({ box, y: box.y + topOf(scenes[scene], raw) })).filter(({ box, y }) => y < h && y + box.h > 0).slice(0, QUIET)
        .forEach(({ box, y }, i) => quiet.set([box.x, y, box.x + box.w, y + box.h], i * 4));
      pen.film({
        ...pool, edge, quiet, also: also && { ...also, light: also.light * risen },
        x: pool.x - gone * 0.9 * (w / h),
        yaw: pool.yaw + (gone / h) * 30,
        light: pool.light * risen,
        // After the first scene it is moved by the hand alone: the same place gives the same picture.
        flow: second ? 0.4 + (at / h) * 1.5 : flow,
        // The second stroke goes into the dark before the edge sets out: what leaves is wiped by one line.
        pitch: plan.pitch - unit(left * 5) * (plan.pitch + plan.bar + 2),
        bar: second ? 0 : plan.bar,
        band: band.y + band.h / 2 + (second ? crossing : topOf(scenes.promise, raw)),
        half: band.h / 2,
        end: second ? 1e5 : band.x + band.w,
        // Not before the pool is where they come from.
        stream: risen * (second ? unit(late * 5 - 1) : 1 - unit(left * 5)),
        amount: unit(late * 5 - 1),
        rest: soft(unit(late * 2.2 - 1.2)),
        reach: w * 0.56,
        down: crossing,
      });
    } else pen.clear();

    const inside = checks < h && checks + h > 0;
    // Before it stands, the scene goes on with the window; then its own length is the measure.
    const way = at - scenes.checks.top;
    const view = filmOf(plan.keys, way < 0 ? way / h : way / Math.max(1, scenes.checks.holds));
    if (inside) pen.world(view, checks, plan.keys.room.texts);
    placeSigns(signs, inside ? view : null, checks, plan.head, w, h);
    const n = passed(view.stop);
    if (n !== shown) {
      shown = n;
      count.data = String(n);
      for (const s of steps) s.toggleAttribute('data-passed', s.dataset['step'] === 'home' ? n > 4 : Number(s.dataset['step']) < n);
    }
    // At the address its own sentence stands, between the fifth check and the last.
    const now = n === 5 && view.stop > HOME.x ? 'home' : String(Math.max(0, n - 1));
    if (now !== spoken) {
      spoken = now;
      for (const s of steps) s.toggleAttribute('data-now', s.dataset['step'] === now);
    }
  };

  const frame = (now: number): void => {
    asked = 0;
    // Under the film and every other dialog nothing is drawn. Its end wakes the picture.
    if (!plan || document.querySelector('dialog[open]')) return;
    if (Math.min(2, devicePixelRatio || 1) !== plan.ratio) fit();
    const raw = scrollY;
    const dt = Math.min(64, now - last);
    last = now;
    // A jump is no movement: the picture of the new place, at once.
    const near = at >= 0 && Math.abs(raw - at) < plan.h * 1.2;
    at = near ? raw + (at - raw) * Math.exp(-dt / SOFT_MS) : raw;
    if (Math.abs(at - raw) < 0.3) at = raw;
    const lives = !paused() && !(cost > SLOW_MS) && at < plan.edge.leaves + TRAVEL.leave * plan.h;
    if (lives) flow += dt / 2400;
    risen = Math.min(1, risen + dt / RISE_MS);
    draw(raw);
    since ||= now;
    // After everything that this picture makes the browser do.
    if (lives && now - since > WARM_MS) setTimeout(() => void (cost += (performance.now() - now - cost) / 32));
    // The world of the checks is put together before somebody comes to them, and after everything that is in the first window.
    if (risen === 1) later ??= setTimeout(pen.ready);
    if (!seen) return;
    if (at !== raw || risen < 1) ask();
    else if (lives) pause = setTimeout(ask, PAUSE_MS);
  };
  const ask = (): void => {
    clearTimeout(pause);
    if (!asked) asked = requestAnimationFrame(frame);
  };
  const scrolled = (): void => {
    const was = seen;
    seen = !plan || scrollY < plan.ends;
    // Once more on the way out, so that nothing of a wrong side is left when it comes back into the window.
    if (seen || was) ask();
  };
  /** Where the page stands now, without the way there. An observer also reports the size that it finds first. */
  const again = (): void => {
    if (plan && plan.w === canvas.clientWidth && plan.h === canvas.clientHeight && plan.ends === root.getBoundingClientRect().bottom + scrollY) return;
    fit();
    at = -1;
    seen = true;
    ask();
  };
  const sizes = new ResizeObserver(again);
  /** Another screen: the same size, finer pixels. */
  let screen: MediaQueryList | null = null;
  const other = (): void => {
    screen?.removeEventListener('change', other);
    screen = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
    screen.addEventListener('change', other);
    ask();
  };
  const end = (): void => {
    ended = true;
    cancelAnimationFrame(asked);
    clearTimeout(pause);
    clearTimeout(later);
    removeEventListener('scroll', scrolled);
    document.removeEventListener('close', ask, true);
    screen?.removeEventListener('change', other);
    canvas.removeEventListener('webglcontextlost', fell);
    sizes.disconnect();
    for (const { el } of plan?.sides ?? []) el.style.clipPath = '';
    for (const el of signs) el.toggleAttribute('data-on', false);
    for (const el of names) el.style.translate = '';
    for (const el of steps) for (const name of ['data-now', 'data-passed']) el.toggleAttribute(name, false);
    count.data = '6';
    plan = null;
    pen.free();
    place.across(() => root.toggleAttribute('data-live', false));
  };
  const fell = (e: Event): void => {
    e.preventDefault();
    lost();
  };
  canvas.addEventListener('webglcontextlost', fell);
  // The measures are those of the real type.
  void document.fonts.ready.then(() => {
    if (ended) return;
    place.across(() => root.toggleAttribute('data-live', true));
    fit();
    at = scrollY;
    last = performance.now();
    addEventListener('scroll', scrolled, { passive: true });
    document.addEventListener('close', ask, true);
    other();
    sizes.observe(root);
    sizes.observe(canvas);
  });
  return { end, wake: ask };
}
