// A fact becomes public: points gather into its letters, and then the type stands there (design/v3/DIRECTION.md section 6).
// The canvas measures the real text and lies over it for as long as this takes. The text is in the page all the time, and
// its own style lets it come up under the points: without this script, or with reduced motion, it is simply there.

/** From the first point to the type. The styles let the value of a fact come up in the last third of it. */
export const GATHER_MS = 480;

/** The points stand this far apart in CSS pixels, and further where the text is so large that they would be too many. */
const STEP = 1.75;
const MOST = 1200;
/** From how far away a point comes. The canvas is larger than the text by as much. */
const AWAY = 20;
/** By then every point is in its place, and the points go as the type comes. */
const THERE = 0.68;

interface Run {
  text: string;
  x: number;
  y: number;
}

/** The lines of the text as the browser has broken them, each with its left end and its baseline within `from`. */
function linesOf(el: Element, from: DOMRect, g: CanvasRenderingContext2D): { style: CSSStyleDeclaration; runs: Run[] }[] {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const found: { style: CSSStyleDeclaration; runs: Run[] }[] = [];
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const text = node.nodeValue ?? '';
    range.selectNodeContents(node);
    // What is not on the page, such as the whole address behind the short one, has no place.
    if (!node.parentElement || range.getClientRects().length === 0) continue;
    const style = getComputedStyle(node.parentElement);
    const runs: Run[] = [];
    let top = NaN;
    setType(g, style);
    const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = g.measureText('0');
    for (let i = 0; i < text.length; i++) {
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const [r] = range.getClientRects();
      if (!r || r.width === 0) continue;
      if (runs.length === 0 || Math.abs(r.top - top) > r.height / 2) {
        top = r.top;
        runs.push({ text: '', x: r.left - from.left, y: r.top - from.top + (r.height - up - down) / 2 + up });
      }
      (runs.at(-1) as Run).text += text[i];
    }
    if (runs.length > 0) found.push({ style, runs });
  }
  return found;
}

function setType(g: CanvasRenderingContext2D, style: CSSStyleDeclaration): void {
  g.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  if (style.letterSpacing !== 'normal') g.letterSpacing = style.letterSpacing;
}

/** Where the letters are: x, y, x, y, … */
function pointsOf(lines: ReturnType<typeof linesOf>, width: number, height: number): number[] {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width);
  canvas.height = Math.ceil(height);
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) return [];
  for (const { style, runs } of lines) {
    setType(g, style);
    for (const { text, x, y } of runs) g.fillText(text, x, y);
  }
  const { data } = g.getImageData(0, 0, canvas.width, canvas.height);
  for (let step = STEP; ; step *= 1.25) {
    const points: number[] = [];
    for (let y = step / 2; y < height; y += step) {
      for (let x = step / 2; x < width; x += step) if ((data[(Math.floor(y) * canvas.width + Math.floor(x)) * 4 + 3] ?? 0) > 90) points.push(x, y);
    }
    if (points.length <= 2 * MOST) return points;
  }
}

const ease = (t: number): number => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

/**
 * Plays it once over the text of `el`. Call it in the moment in which that text becomes public, after it is in the page.
 * The parent of `el` has to be positioned. Returns what ends it early.
 */
export function gather(el: HTMLElement): () => void {
  const nothing = (): void => {};
  const parent = el.offsetParent;
  if (!parent || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return nothing;
  const box = el.getBoundingClientRect();
  const outer = parent.getBoundingClientRect();
  const from = new DOMRect(box.left - AWAY, box.top - AWAY, box.width + 2 * AWAY, box.height + 2 * AWAY);
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d');
  if (!g || from.width <= 2 * AWAY) return nothing;
  const points = pointsOf(linesOf(el, from, g), from.width, from.height);
  if (points.length === 0) return nothing;

  const sharp = Math.min(2, devicePixelRatio || 1);
  canvas.className = 'gather';
  canvas.ariaHidden = 'true';
  canvas.width = Math.ceil(from.width * sharp);
  canvas.height = Math.ceil(from.height * sharp);
  Object.assign(canvas.style, { left: `${from.left - outer.left}px`, top: `${from.top - outer.top}px`, width: `${from.width}px`, height: `${from.height}px` });
  parent.append(canvas);

  const { color } = getComputedStyle(el);
  const gold = getComputedStyle(document.documentElement).getPropertyValue('--color-gold');
  // Each point has its own way and its own moment, from the left to the right.
  const ways = Float32Array.from(points, () => (Math.random() - 0.5) * 2 * AWAY);
  const waits = Float32Array.from({ length: points.length / 2 }, (_, i) => 0.22 * ((points[2 * i] as number) / from.width) + 0.12 * Math.random());
  g.scale(sharp, sharp);

  let frame = 0;
  let began = 0;
  const end = (): void => {
    cancelAnimationFrame(frame);
    canvas.remove();
  };
  const draw = (now: number): void => {
    began ||= now;
    const t = (now - began) / GATHER_MS;
    if (t >= 1) return end();
    g.clearRect(0, 0, from.width, from.height);
    g.beginPath();
    for (let i = 0; i < waits.length; i++) {
      const gone = ease((t - (waits[i] as number)) / (THERE - 0.34));
      if (gone === 0) continue;
      const [x, y, size] = [(points[2 * i] as number) + (1 - gone) * (ways[2 * i] as number), (points[2 * i + 1] as number) + (1 - gone) * (ways[2 * i + 1] as number), 0.45 + 0.45 * gone];
      g.moveTo(x + size, y);
      g.arc(x, y, size, 0, 7);
    }
    // They come as the light of the payment and end in the colour of the type.
    const type = ease((t - 0.3) / 0.4);
    const seen = 1 - ease((t - THERE) / (1 - THERE));
    for (const [fill, alpha] of [[gold, (1 - type) * seen], [color, type * seen]] as const) {
      g.fillStyle = fill;
      g.globalAlpha = alpha;
      g.fill();
    }
    frame = requestAnimationFrame(draw);
  };
  frame = requestAnimationFrame(draw);
  return end;
}
