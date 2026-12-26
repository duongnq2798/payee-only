// A small drawing kit for technical pictures in the look of the product. Positions are set by hand; the kit measures every
// text with the real font, turns it into outlines (GitHub loads no font for an SVG), and refuses a picture in which a text
// leaves its box, two things lie on each other, or a line runs through a box that it does not belong to.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import opentype from 'opentype.js';

const FONTS = fileURLToPath(new URL('../fonts/', import.meta.url));
const font = (file) => {
  const b = readFileSync(FONTS + file);
  return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
};
const FACES = { 400: font('host-400.ttf'), 500: font('host-500.ttf'), 600: font('host-600.ttf'), mono: font('mono-400.ttf'), monoStrong: font('mono-500.ttf') };

/** The colours of apps/web/src/styles/app.css. */
export const C = {
  ground: '#0b0b09', ground2: '#12120f', sheet: '#181815', field: '#22221d', ink: '#f4f2ea', ink2: '#aaa79c', line: '#2b2b25',
  edge: '#57574b', gold: '#efdb8a', goldDeep: '#54491f', block: '#38382f',
};
/** What a line means. The same in every picture. */
export const LINES = {
  own: { stroke: C.ink, width: 1.75 },
  public: { stroke: C.gold, width: 2.75 },
  read: { stroke: C.ink2, width: 1.5, dash: '5 5' },
  uses: { stroke: C.ink2, width: 1.5 },
};
/** What a box means. The same in every picture. */
const BOXES = {
  ours: { fill: C.field, stroke: C.edge },
  chain: { fill: C.block, stroke: C.edge },
  theirs: { fill: C.ground, stroke: C.edge, dash: '5 4' },
  gold: { fill: C.gold, stroke: C.gold, ink: C.ground, ink2: C.goldDeep },
  plain: { fill: C.sheet, stroke: C.line },
};

const n = (v) => String(Math.round(v * 100) / 100);
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const meet = (a, b, gap = 0) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

export class Picture {
  constructor({ slug, w, h, title, desc, lead }) {
    Object.assign(this, { slug, w, h, title, desc });
    this.back = [];
    this.lines = [];
    this.front = [];
    this.glyphs = new Map();
    this.boxes = [];
    this.texts = [];
    this.runs = [];
    this.faults = [];
    if (lead !== undefined) {
      this.raw(`<path d="M41 63l9.6-24M51 63l9.6-24" fill="none" stroke="${C.ink}" stroke-width="2.6"/>`);
      this.text(76, 62, title, { size: 30, weight: 500, track: -0.03 });
      this.text(40, 96, lead, { size: 17, fill: C.ink2 });
    }
  }

  raw(svg, layer = 'front') {
    this[layer].push(svg);
  }

  measure(s, { size = 16, weight = 400, mono = false, track = 0 } = {}) {
    const face = mono ? (weight >= 500 ? FACES.monoStrong : FACES.mono) : FACES[weight];
    let x = 0;
    const out = [];
    const glyphs = [...s].map((ch) => {
      const g = face.charToGlyph(ch);
      if (g.index === 0) this.faults.push(`no glyph for "${ch}" in "${s}"`);
      return g;
    });
    const k = size / face.unitsPerEm;
    glyphs.forEach((g, i) => {
      if (i > 0) x += face.getKerningValue(glyphs[i - 1], g) * k;
      out.push([g, x]);
      x += g.advanceWidth * k + track * size;
    });
    return { width: x - track * size, out, face, k };
  }

  /** `anchor`: start, middle, end. `on` names the box that the text must stay in. */
  text(x, y, s, o = {}) {
    const { size = 16, weight = 400, fill = C.ink, anchor = 'start', mono = false, on, layer = 'front', free = false, ground } = o;
    const { width, out, face, k } = this.measure(s, o);
    const x0 = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x;
    const uses = out
      .filter(([g]) => g.path.commands.length > 0)
      .map(([g, dx]) => {
        const key = `${mono ? 'm' : 'h'}${weight}-${g.index}`;
        if (!this.glyphs.has(key)) this.glyphs.set(key, { id: `g${this.glyphs.size.toString(36)}`, d: g.getPath(0, 0, 1000).toPathData(0) });
        return `<use href="#${this.glyphs.get(key).id}" x="${Math.round((dx / size) * 1000)}"/>`;
      });
    if (ground) this[layer].push(`<rect x="${n(x0 - 6)}" y="${n(y - size)}" width="${n(width + 12)}" height="${n(size * 1.35)}" fill="${ground}"/>`);
    this[layer].push(`<g transform="translate(${n(x0)} ${n(y)}) scale(${n(size / 10) / 100})" fill="${fill}">${uses.join('')}</g>`);
    const box = { x: x0, y: y - size * 0.76, w: width, h: size * 0.98, s };
    if (!free) this.texts.push(box);
    if (box.x < 16 || box.x + box.w > this.w - 16 || box.y < 8 || box.y + box.h > this.h - 8) this.faults.push(`"${s}" leaves the picture`);
    if (on && (box.x < on.x + 10 || box.x + box.w > on.x + on.w - 10 || box.y < on.y + 6 || box.y + box.h > on.y + on.h - 4))
      this.faults.push(`"${s}" (${Math.round(width)} wide) leaves its box "${on.id}" (${on.w} x ${on.h})`);
    return box;
  }

  /** Lines of text, `lead` apart. */
  rows(x, y, rows, o = {}) {
    rows.forEach((s, i) => this.text(x, y + i * (o.lead ?? 21), s, o));
  }

  /** An area that says where the things in it belong. */
  zone(id, x, y, w, h, label, { stroke = C.line, fill = C.ground2, dash, note } = {}) {
    this.raw(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="${fill}" stroke="${stroke}" stroke-width="1.25"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`, 'back');
    if (label) this.text(x + 20, y + 30, label, { size: 16, weight: 500 });
    if (note) this.text(x + w - 20, y + 30, note, { size: 14.5, fill: C.ink2, anchor: 'end' });
    return { id, x, y, w, h };
  }

  /** A box: a name, then rows of small text. A row that starts with ` is a name from the code. */
  box(id, x, y, w, h, name, rows = [], { kind = 'ours', size = 18, tag, center = false } = {}) {
    const b = BOXES[kind];
    const box = { id, x, y, w, h };
    for (const other of this.boxes) if (meet(box, other)) this.faults.push(`the boxes "${id}" and "${other.id}" lie on each other`);
    this.boxes.push(box);
    this.raw(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="9" fill="${b.fill}" stroke="${b.stroke}" stroke-width="1.25"${b.dash ? ` stroke-dasharray="${b.dash}"` : ''}/>`);
    const tall = size + rows.length * 21;
    let ty = y + (h - tall) / 2 + size * 0.8;
    const tx = center ? x + w / 2 : x + 18;
    const anchor = center ? 'middle' : 'start';
    if (name) this.text(tx, ty, name, { size, weight: 600, fill: b.ink ?? C.ink, on: box, anchor, track: -0.01 });
    for (const row of rows) {
      ty += 21.5;
      const code = row.startsWith('`');
      this.text(tx, ty, code ? row.slice(1) : row, { size: code ? 13.5 : 15, mono: code, fill: b.ink2 ?? C.ink2, on: box, anchor });
    }
    if (tag) this.text(x + w - 16, y + 24, tag, { size: 14, fill: b.ink2 ?? C.ink2, anchor: 'end', on: box });
    return box;
  }

  /** A line through points, with round corners and a head. Each point is [x, y]; `label` stands beside it, at `at`. */
  run(points, { kind = 'own', label, at, head = true, tail = false, from, to, anchor = 'middle', cross = [] } = {}) {
    const l = LINES[kind];
    const r = 10;
    const p = points.map((q) => [...q]);
    for (let i = 1; i < p.length; i++) if (p[i][0] !== p[i - 1][0] && p[i][1] !== p[i - 1][1]) this.faults.push(`a slanted line at ${p[i]}`);
    const dir = (a, b) => [Math.sign(b[0] - a[0]), Math.sign(b[1] - a[1])];
    const last = p.at(-1);
    const d0 = dir(p.at(-2), last);
    const cut = head ? [last[0] - d0[0] * 7, last[1] - d0[1] * 7] : last;
    let d = `M${n(p[0][0])} ${n(p[0][1])}`;
    for (let i = 1; i < p.length - 1; i++) {
      const a = dir(p[i], p[i - 1]);
      const b = dir(p[i], p[i + 1]);
      const room = Math.min(r, Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]) / 2, Math.hypot(p[i][0] - p[i + 1][0], p[i][1] - p[i + 1][1]) / 2);
      d += `L${n(p[i][0] + a[0] * room)} ${n(p[i][1] + a[1] * room)}Q${n(p[i][0])} ${n(p[i][1])} ${n(p[i][0] + b[0] * room)} ${n(p[i][1] + b[1] * room)}`;
    }
    d += `L${n(cut[0])} ${n(cut[1])}`;
    this.lines.push(`<path d="${d}" fill="none" stroke="${l.stroke}" stroke-width="${l.width}"${l.dash ? ` stroke-dasharray="${l.dash}"` : ''}/>`);
    const tip = ([x, y], [dx, dy]) => {
      const s = kind === 'public' ? 7 : 5.5;
      const q = [[x, y], [x - dx * 12 - dy * s, y - dy * 12 - dx * s], [x - dx * 12 + dy * s, y - dy * 12 + dx * s]];
      this.lines.push(`<path d="M${q.map((v) => `${n(v[0])} ${n(v[1])}`).join('L')}Z" fill="${l.stroke}"/>`);
    };
    if (head) tip(last, d0);
    if (tail) tip(p[0], dir(p[1], p[0]));
    this.runs.push({ points: p, from, to, cross, name: label ?? `${from ?? '?'} to ${to ?? '?'}` });
    if (label) {
      const rows = Array.isArray(label) ? label : [label];
      rows.forEach((s, i) => {
        const o = { size: 14.5, fill: kind === 'public' ? C.gold : kind === 'own' ? C.ink : C.ink2, anchor };
        this.text(at[0], at[1] + i * 19, s, o);
      });
    }
  }

  /** The meaning of the lines and boxes that this picture uses, in one row at the foot. */
  legend(items, y = this.h - 34, x = 40) {
    for (const [kind, word] of items) {
      const l = LINES[kind];
      if (l) this.raw(`<path d="M${x} ${y - 5}H${x + 30}" stroke="${l.stroke}" stroke-width="${l.width}"${l.dash ? ` stroke-dasharray="${l.dash}"` : ''}/>`);
      else {
        const b = BOXES[kind];
        this.raw(`<rect x="${x + 4}" y="${y - 13}" width="24" height="16" rx="4" fill="${b.fill}" stroke="${b.stroke}" stroke-width="1.25"${b.dash ? ' stroke-dasharray="4 3"' : ''}/>`);
      }
      const t = this.text(x + 40, y, word, { size: 15, fill: C.ink2 });
      x = t.x + t.w + 34;
    }
  }

  check() {
    const inside = (t, b) => t.x >= b.x && t.x + t.w <= b.x + b.w && t.y >= b.y && t.y + t.h <= b.y + b.h;
    for (let i = 0; i < this.texts.length; i++) {
      for (let j = i + 1; j < this.texts.length; j++) if (meet(this.texts[i], this.texts[j], 1)) this.faults.push(`"${this.texts[i].s}" lies on "${this.texts[j].s}"`);
      for (const b of this.boxes) if (meet(this.texts[i], b) && !inside(this.texts[i], b)) this.faults.push(`"${this.texts[i].s}" lies across the box "${b.id}"`);
    }
    const parts = this.runs.map((r) => r.points.slice(1).map((q, i) => ({ x: Math.min(q[0], r.points[i][0]), y: Math.min(q[1], r.points[i][1]), w: Math.abs(q[0] - r.points[i][0]), h: Math.abs(q[1] - r.points[i][1]) })));
    this.runs.forEach((r, i) => {
      for (const s of parts[i]) {
        for (const b of this.boxes) {
          const deep = { x: b.x + 2, y: b.y + 2, w: b.w - 4, h: b.h - 4 };
          if (meet(s, deep)) this.faults.push(`the line "${r.name}" runs into the box "${b.id}"`);
        }
        for (const t of this.texts) if (meet(s, t) && !(r.name === t.s || (Array.isArray(r.name) && r.name.includes(t.s)))) this.faults.push(`the line "${r.name}" runs through "${t.s}"`);
      }
      const end = (p) => this.boxes.some((b) => p[0] >= b.x - 1 && p[0] <= b.x + b.w + 1 && p[1] >= b.y - 1 && p[1] <= b.y + b.h + 1);
      if (r.from !== null && !end(r.points[0])) this.faults.push(`the line "${r.name}" starts at no box`);
      if (r.to !== null && !end(r.points.at(-1))) this.faults.push(`the line "${r.name}" ends at no box`);
      for (let j = i + 1; j < this.runs.length; j++)
        for (const a of parts[i]) for (const b of parts[j]) if (meet(a, b, 0.01) && !r.cross.includes(this.runs[j].name) && !this.runs[j].cross.includes(r.name)) this.faults.push(`the lines "${r.name}" and "${this.runs[j].name}" meet`);
    });
    return [...new Set(this.faults)];
  }

  svg() {
    const defs = [...this.glyphs.values()].map((g) => `<path id="${g.id}" d="${g.d}"/>`).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${this.w} ${this.h}" width="${this.w}" height="${this.h}" role="img" aria-labelledby="${this.slug}-title ${this.slug}-desc">
<title id="${this.slug}-title">${esc(this.title)}</title>
<desc id="${this.slug}-desc">${esc(this.desc)}</desc>
<!-- Drawn by docs/diagrams/src. Letters are outlines of Host Grotesk and JetBrains Mono (SIL Open Font License 1.1). -->
<defs>${defs}</defs>
<rect x=".75" y=".75" width="${this.w - 1.5}" height="${this.h - 1.5}" rx="18" fill="${C.ground}" stroke="${C.line}" stroke-width="1.5"/>
${this.back.join('\n')}
${this.lines.join('\n')}
${this.front.join('\n')}
</svg>
`;
  }
}
