// One pen for the large pictures: WebGL of our own, two palettes. The points and the world lie on the graphics card, a
// picture is a handful of numbers.
import { rowsOf, type Film, type Frame } from './camera.ts';
import { SLANT, edgeAt } from './edge.ts';
import type { Palettes, Rgb } from './inks.ts';
import { POINT, cloudOf, numbers } from './points.ts';
import type { Pool } from './pool.ts';
import { GATED, GATES, INKS, RUNS, STRIDE, buildWorld } from './world.ts';

/** The dark, the edge, and the payment that goes over it. Everything in CSS pixels of the window. */
export interface Dark extends Pool {
  /** Where the edge crosses the upper line. */
  edge: number;
  /** The second stroke beside it: how far, how wide. 0: there is none. */
  pitch: number;
  bar: number;
  /** The band: middle line, half its height, where it ends. */
  band: number;
  half: number;
  end: number;
  /** The stream out of the pool, 0 to 1, and how far its light has run. */
  stream: number;
  flow: number;
  /** The points of the amount, 0 to 1, how far they come from, and how far the amount is moved down. */
  amount: number;
  reach: number;
  down: number;
  /** 0 to 1: all points of the amount have come to their places. */
  rest: number;
  /** One more pool without a stream: that of the first scene goes up with the page while the next one is already coming. */
  also: Pool | null;
  /** Texts on the dark: x0, y0, x1, y1 for each. Points near them go out, each at a distance of its own. */
  quiet: Float32Array;
}
export const QUIET = 14;

const COMMON = `precision highp float;uniform vec2 s;uniform float e;uniform vec4 b,m;
float edge(float y){return e-y*${SLANT};}`;
const GROUND = [
  'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}',
  `${COMMON}uniform float q;uniform vec2 t;uniform vec3 dark,clear,gold;
float in1(float d){return clamp(d*q+.5,0.,1.);}
void main(){vec2 p=vec2(gl_FragCoord.x,s.y*q-gl_FragCoord.y)/q;float x=p.x-edge(p.y);const float C=.9285;
float i=in1(x*C);vec3 c=mix(dark,clear,i);
c=mix(c,dark,step(.5,t.y)*in1((x-t.x)*C)*in1((t.x+t.y-x)*C));
float o=b.y-abs(p.y-b.x);float n=(b.z-(p.y-b.x)*${SLANT}-p.x)*C;
c=mix(c,dark,i*in1(o+1.)*in1(n+1.));c=mix(c,gold,i*in1(o)*in1(n));gl_FragColor=vec4(c,1.);}`,
] as const;
/** a: place, kind. c: four numbers of its own. */
const POINTS = [
  `${COMMON}attribute vec4 a,c;uniform mat3 r;uniform vec4 o,u,z0[${QUIET}];uniform float q,f,t;varying vec4 v;uniform vec3 ivory,gold;
float way(float x,float l){return mix(m.y,b.x,smoothstep(m.x,l,x));}
void main(){vec2 p;float z=1.,l=0.;vec3 k=ivory;float end=b.w;
if(a.w<1.5){vec3 n=r*a.xyz;p=o.xy+n.xy*o.z;
 if(a.w<.5){if(n.z>-.03)l=(.13+c.x*.98)*o.w;z=(.55+c.x*1.05)*clamp(o.z/230.,.72,2.1);}
 else{l=c.x*.42*min(o.w,1.4);z=clamp(o.z/340.,.6,1.3);}
 float d=1e6;for(int i=0;i<${QUIET};i++)d=min(d,length(max(max(z0[i].xy-p,p-z0[i].zw),0.)));l*=smoothstep(0.,26.,d-8.-34.*fract(sin(dot(a.xyz,vec3(127.1,311.7,74.7)))*437.5));
}else if(a.w<2.5){
 float g=max(end-m.x,40.);float x=m.x+a.x*(g+30.);float n=clamp((x-m.x)/g,0.,1.);
 float w=mix(m.z,b.y*.84,smoothstep(0.,1.,n));w*=1.+.3*sin(n*5.+c.z*6.)*(1.-smoothstep(.5,1.,n));
 p=vec2(x,way(x,end)+a.y*w);
 float h=fract(n*g/m.w/c.x-f+c.y);l=(.26+h*h*.95)*smoothstep(0.,.3+.3*c.z,n)*u.y;z=(.85+h*h*h*1.3)*clamp(o.z/220.,.72,1.25);k=gold;
 }else{vec2 h=a.xy+vec2(0.,u.w);float d=edge(h.y)-h.x;float g=mix(clamp(1.-d/(u.z*(.5+.95*c.x)),0.,1.),1.,t);
 float n=smoothstep(0.,.9,g);n=n*n*(3.-2.*n);
 float fx=min(m.x+(h.x-m.x)*.3*c.z,h.x-s.x*(.1+.2*c.z));vec2 from=vec2(fx,m.y+(c.y-.5)*m.z*2.2);
 vec2 mid=vec2(mix(fx,h.x,.55+.2*c.z),mix(m.y,b.x,.5)+(c.y-.5)*m.z*1.6);
 p=mix(mix(from,mid,n),mix(mid,h,n),n);float w=1.-n;p+=w*vec2(sin(f*5.+c.z*40.),cos(f*4.+c.y*50.))*(3.+13.*w*c.x);
 l=g<=0.||d<-1.?0.:mix(.35+.5*c.y,1.,n)*smoothstep(0.,.3,g)*u.x;z=mix(.9+.9*c.z,c.w,n);k=gold;
}
if(p.x>edge(p.y)+.5)l=0.;l=min(l,1.);gl_Position=l<.03?vec4(2.,2.,2.,1.):vec4(p.x/s.x*2.-1.,1.-p.y/s.y*2.,0.,1.);gl_PointSize=max(1.,z*2.*q);v=vec4(k*l,l);}`,
  'precision mediump float;varying vec4 v;void main(){vec2 d=gl_PointCoord-.5;gl_FragColor=v*(1.-smoothstep(.38,.5,length(d)));}',
] as const;
/** A block of the ground that comes near a text, or in the end near the lower side of the scene, goes as a whole: `by` is the distance of its frame. */
const WORLD = [
  `precision highp float;attribute vec3 p,n,m,e;attribute vec4 a;attribute float w,u;uniform vec3 rx,ry,rz,c[${INKS.length}];uniform vec4 o,z[2];uniform vec2 s,from;uniform float stop,up[${GATES.length}];varying vec3 v;varying vec2 g;
vec2 put(vec3 q){return vec2(dot(rx,q),dot(ry,q))+o.xy;}
float by(vec4 t,vec2 a,vec2 b){return length(max(max(t.xy-b,a-t.zw),0.));}
void main(){vec3 q=p,r=n;float k=1.;if(a.w<0.){k=up[int(${GATED}.-a.w+.5)];q.y*=k;r.y*=k;}
else if(u>0.){vec2 c=put(m),d=vec2(dot(abs(rx),e),dot(abs(ry),e));float l=min(min(by(z[0],c-d,c+d),by(z[1],c-d,c+d)),from.y-c.y-d.y);k=clamp((l-6.)/22.,0.,1.);q=mix(m,q,k);r=mix(m,r,k);}
vec2 h=put(q);if(w!=0.){vec2 d=normalize(put(r)-h+vec2(1e-5));h+=vec2(-d.y,d.x)*w*o.z;}
float w0=q.x+q.z*${SLANT};g=a.y==${RUNS}.?vec2(w0-stop,from.x-w0):vec2(-1.);
vec3 t=c[int(a.x)];if(a.y>=0.)t=mix(t,c[int(a.y)],clamp((stop-a.z)*3.,0.,1.));v=mix(t,c[${INKS.indexOf('ground')}],max(a.w,0.));
gl_Position=k<.01?vec4(2.,2.,2.,1.):vec4(h.x/s.x*2.-1.,1.-h.y/s.y*2.,-(dot(rz,q)-o.w+(w==0.?0.:.012))*.03,1.);}`,
  'precision highp float;varying vec3 v;varying vec2 g;void main(){if(max(g.x,g.y)>0.)discard;gl_FragColor=vec4(v,1.);}',
] as const;

export interface Pen {
  /** The window, and how many pixels of the screen one of the page has. */
  size(w: number, h: number, ratio: number): void;
  /** Places of the amount as x, y, and how large a point of it is. */
  letters(at: readonly number[], size: number): void;
  film(film: Dark): void;
  /** Clear ground without an edge. */
  clear(): void;
  /** Puts the world together. Whoever does it before the checks come has no long picture when they do. */
  ready(): void;
  /** `texts`: two places of the pane that stay free. */
  world(film: Film, down: number, texts: readonly Frame[]): void;
  free(): void;
}

/** Null: this browser has no graphics unit for it, and the still pictures stand. */
export function penOn(canvas: HTMLCanvasElement, inks: Palettes): Pen | null {
  // On a fine screen the steps are half a pixel of the page; smoothing them there costs every second picture.
  const gl = canvas.getContext('webgl', { antialias: devicePixelRatio < 2, alpha: false, depth: true, failIfMajorPerformanceCaveat: true });
  if (!gl) return null;
  const linked = ([vertex, fragment]: readonly [string, string]): WebGLProgram | null => {
    const program = gl.createProgram();
    for (const [kind, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind);
      if (!shader) return null;
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      // It goes with its program.
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    return program;
  };
  const made = (program: WebGLProgram | null) => {
    if (!program || !gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    const known = new Map<string, WebGLUniformLocation | null>();
    const at = (name: string): WebGLUniformLocation | null => {
      if (!known.has(name)) known.set(name, gl.getUniformLocation(program, name));
      return known.get(name) ?? null;
    };
    return { program, at };
  };
  // All three are begun before the first is asked for: the question waits for its answer, and meanwhile the others get on.
  const [first, second, third] = [linked(GROUND), linked(POINTS), linked(WORLD)];
  const [ground, points, world] = [made(first), made(second), made(third)];
  if (!ground || !points || !world) return null;
  const [corner, dots, blocks] = [gl.createBuffer(), gl.createBuffer(), gl.createBuffer()];
  const fill = (buffer: WebGLBuffer, data: Float32Array<ArrayBuffer>): void => {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  };
  const random = numbers(77);
  const own = cloudOf(random);
  fill(corner, new Float32Array([-1, -1, 3, -1, -1, 3]));
  fill(dots, new Float32Array(own));
  let many = own.length / POINT;
  /** The pool and its ground, which come first. */
  const solid = own.filter((kind, i) => i % POINT === 3 && kind < 2).length;
  let corners = 0;
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.depthFunc(gl.LEQUAL);
  let [w, h, ratio] = [0, 0, 1];

  const use = (p: NonNullable<ReturnType<typeof made>>, buffer: WebGLBuffer, stride: number, parts: ReadonlyArray<readonly [name: string, size: number]>): void => {
    gl.useProgram(p.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (let i = 0; i < 7; i++) gl.disableVertexAttribArray(i);
    let from = 0;
    for (const [name, size] of parts) {
      const at = gl.getAttribLocation(p.program, name);
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, size, gl.FLOAT, false, stride * 4, from * 4);
      from += size;
    }
    gl.uniform2f(p.at('s'), w, h);
  };
  const colour = (p: NonNullable<ReturnType<typeof made>>, name: string, c: Rgb): void => gl.uniform3f(p.at(name), c[0], c[1], c[2]);

  const ready = (): void => {
    if (corners) return;
    const all = buildWorld();
    corners = all.length / STRIDE;
    fill(blocks, all);
  };

  return {
    ready,
    size(width, height, sharp) {
      [w, h, ratio] = [width, height, sharp];
      const [W, H] = [Math.round(w * ratio), Math.round(h * ratio)];
      if (canvas.width !== W) canvas.width = W;
      if (canvas.height !== H) canvas.height = H;
      gl.viewport(0, 0, W, H);
    },
    letters(at, size) {
      const all = new Float32Array(own.length + (at.length / 2) * POINT);
      all.set(own);
      for (let n = 0, i = own.length; n < at.length; n += 2, i += POINT) all.set([at[n] as number, at[n + 1] as number, 0, 3, random(), random(), random(), size / 2], i);
      fill(dots, all);
      many = all.length / POINT;
    },
    film(f) {
      const common = (p: NonNullable<ReturnType<typeof made>>): void => {
        gl.uniform1f(p.at('e'), f.edge);
        gl.uniform4f(p.at('b'), f.band, f.half, f.end, edgeAt(f.edge, f.band));
        // The payment leaves the pool at its right side, above the ground.
        gl.uniform4f(p.at('m'), f.x + f.r * 0.7, f.y - f.r * 0.3, f.r * 0.2, Math.max(110, w * 0.11));
        gl.uniform1f(p.at('q'), ratio);
        colour(p, 'gold', inks.dark.gold);
      };
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      use(ground, corner, 2, [['p', 2]]);
      common(ground);
      gl.uniform2f(ground.at('t'), f.pitch, f.bar);
      colour(ground, 'dark', inks.dark.ground);
      colour(ground, 'clear', inks.clear.ground);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.BLEND);
      use(points, dots, POINT, [['a', 4], ['c', 4]]);
      common(points);
      gl.uniform4f(points.at('u'), f.amount, f.stream, f.reach, f.down);
      gl.uniform1f(points.at('f'), f.flow);
      gl.uniform1f(points.at('t'), f.rest);
      gl.uniform4fv(points.at('z0'), f.quiet);
      colour(points, 'ivory', inks.dark.ink);
      const put = ({ x, y, r, yaw, light }: Pool, n: number): void => {
        const [[a, b, c], [d, e, g], [i, j, k]] = rowsOf({ yaw, pitch: 20, scale: 1 });
        gl.uniformMatrix3fv(points.at('r'), false, [a, d, i, b, e, j, c, g, k]);
        gl.uniform4f(points.at('o'), x, y, r, light);
        gl.drawArrays(gl.POINTS, 0, n);
      };
      put(f, many);
      if (f.also) put(f.also, solid);
      gl.disable(gl.BLEND);
    },
    clear() {
      gl.clearColor(...inks.clear.ground, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    },
    world({ shot, stop, stand, start, low }, down, texts) {
      ready();
      const [rx, ry, rz] = rowsOf(shot);
      const [x, y, z] = shot.middle;
      const from = (r: readonly [number, number, number]): number => r[0] * x + r[1] * y + r[2] * z;
      gl.enable(gl.DEPTH_TEST);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      use(world, blocks, STRIDE, [['p', 3], ['n', 3], ['w', 1], ['a', 4], ['m', 3], ['e', 3], ['u', 1]]);
      gl.uniform3f(world.at('rx'), ...rx);
      gl.uniform3f(world.at('ry'), ...ry);
      gl.uniform3f(world.at('rz'), ...rz);
      // A line is one pixel of the page, and never less than one of the screen.
      gl.uniform4f(world.at('o'), shot.x - from(rx), shot.y + down - from(ry), 0.55, from(rz));
      gl.uniform1f(world.at('stop'), stop);
      gl.uniform1fv(world.at('up[0]'), [...stand]);
      gl.uniform2f(world.at('from'), start, low + down);
      gl.uniform4fv(world.at('z[0]'), [0, 1].flatMap((i) => (texts[i] ?? [-9e3, -9e3, -9e3, -9e3]).map((v, n) => v + (n % 2) * down)));
      gl.uniform3fv(world.at('c[0]'), INKS.flatMap((i) => [...inks.clear[i]]));
      gl.drawArrays(gl.TRIANGLES, 0, corners);
    },
    free() {
      for (const b of [corner, dots, blocks]) gl.deleteBuffer(b);
      for (const p of [ground, points, world]) gl.deleteProgram(p.program);
      // A browser has sixteen of these, and waits long before it takes one back whose canvas has left the page.
      if (!canvas.isConnected) gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
