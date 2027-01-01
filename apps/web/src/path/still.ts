// The same drawing as an SVG, for the time before the script and for a browser without one. No page loads this file:
// drives/path.ts writes the pictures with it, and a test holds them against the module.
import { drawGround, drawLight, type Ink, type Pen } from './draw.ts';
import { lightOf } from './light.ts';
import { FORMS, cameraOf, sceneOf, type FormName } from './model.ts';

/** The values of the tokens (styles/app.css) on one of the two grounds. A picture in a file of its own does not see them. */
export type Values = Record<Ink, string> & { clear: boolean };

const r = (n: number): string => String(Math.round(n * 2) / 2);

function penInto(out: string[], values: Values): Pen {
  const opacity = (alpha: number): string => (alpha < 0.995 ? ` opacity="${alpha.toFixed(2)}"` : '');
  const path = (points: readonly number[]): string => points.map((n, i) => (i % 2 ? `,${r(n)}` : `${i ? 'L' : 'M'}${r(n)}`)).join('');
  return {
    clear: values.clear,
    face: (ink, alpha, points) => void (alpha > 0.01 && out.push(`<path fill="${values[ink]}"${opacity(alpha)} d="${path(points)}z"/>`)),
    line: (ink, alpha, points, dash) => void (alpha > 0.01 && out.push(`<path fill="none" stroke="${values[ink]}"${dash ? ` stroke-dasharray="${dash}"` : ''}${opacity(alpha)} d="${path(points)}"/>`)),
    dots(ink, alpha, size, points) {
      let d = '';
      let [px, py] = [0, 0];
      for (let i = 0; i < points.length; i += 2) {
        // From point to point, in half pixels: this keeps the file small.
        const [x, y] = [Math.round((points[i] as number) * 2), Math.round((points[i + 1] as number) * 2)];
        d += `m${(x - px) / 2},${(y - py) / 2}h0`;
        [px, py] = [x, y];
      }
      out.push(`<path fill="none" stroke="${values[ink]}" stroke-width="${size}" stroke-linecap="round"${opacity(alpha)} d="M0,0${d}"/>`);
    },
  };
}

/** In the neutral state: nothing is known yet. The light has not left the pool. */
export function stillOf(name: FormName, values: Values): string {
  const form = FORMS[name];
  const [width, height] = form.box;
  const camera = cameraOf(form, width, height);
  const out: string[] = [];
  const pen = penInto(out, values);
  drawGround(pen, camera);
  if (name !== 'pool') {
    const scene = sceneOf({}, camera.world);
    const light = lightOf(camera.world);
    light.aim(scene, 0);
    light.settle();
    drawLight(pen, camera, scene, light);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${out.join('')}</svg>\n`;
}
