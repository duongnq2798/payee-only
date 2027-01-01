// The pen of the browser: a canvas, sharp at one and at two pixels for each CSS pixel.
import { INKS, type Ink, type Pen } from './draw.ts';
import { max, round } from './model.ts';

export type Inks = Record<Ink, string> & { clear: boolean };

/** The colours of the tokens where the picture stands (path.css): on a sheet the plane is another one than on the ground. */
export function inksAt(element: Element): Inks {
  const style = getComputedStyle(element);
  return { ...(Object.fromEntries(INKS.map((ink) => [ink, style.getPropertyValue('--path-' + ink)])) as Record<Ink, string>), clear: element.closest('[data-ground="clear"]') !== null };
}

export function penOn(canvas: CanvasRenderingContext2D, inks: Inks, ratio: number): Pen {
  const path = (points: readonly number[]): void => {
    canvas.beginPath();
    for (let i = 0; i < points.length; i += 2) canvas.lineTo((points[i] as number) * ratio, (points[i + 1] as number) * ratio);
  };
  return {
    clear: inks.clear,
    face(ink, alpha, points) {
      path(points);
      canvas.closePath();
      canvas.globalAlpha = alpha;
      canvas.fillStyle = inks[ink];
      canvas.fill();
    },
    line(ink, alpha, points, dash = 0) {
      path(points);
      canvas.globalAlpha = alpha;
      canvas.strokeStyle = inks[ink];
      canvas.lineWidth = max(1, round(ratio));
      canvas.setLineDash(dash ? [dash * ratio, dash * ratio] : []);
      canvas.stroke();
    },
    dots(ink, alpha, size, points) {
      canvas.globalAlpha = alpha;
      canvas.fillStyle = inks[ink];
      const wide = size * ratio;
      canvas.beginPath();
      if (wide >= 3) {
        // Large enough to be round.
        for (let i = 0; i < points.length; i += 2) {
          const [x, y] = [(points[i] as number) * ratio, (points[i + 1] as number) * ratio];
          canvas.moveTo(x + wide / 2, y);
          canvas.arc(x, y, wide / 2, 0, 7);
        }
      } else {
        // On whole pixels: a small point between two of them would be a blur.
        const side = max(1, round(wide));
        for (let i = 0; i < points.length; i += 2) canvas.rect(round((points[i] as number) * ratio - side / 2), round((points[i + 1] as number) * ratio - side / 2), side, side);
      }
      canvas.fill();
    },
  };
}
