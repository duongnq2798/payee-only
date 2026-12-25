// The labels of the picture: whatever the address, the width and the state, each has a place and none covers anything.
import { describe, expect, test } from 'vitest';
import { labelsOf, meets, ofGate, placesOf, touch, type Box, type LabelId, type Size } from '../../src/path/labels.ts';
import { CHECK_GATES, GATE_NAMES, GATE_WORDS, cameraOf, formOf, sceneOf, worldOf, type GateId, type GateState, type PathState, type Reach, type Scene, type View } from '../../src/path/model.ts';

const PAID = '0x743d35Cc6634C0532925a3b844Bc454e44387F6a';
const WIDTHS = [320, 340, 390, 640, 700, 768, 1024, 1280, 1440, 1920];

/** As the style sheet sets them, with letters wider than those of the app: drives/path.ts measures the real ones. */
function sizeOf(id: LabelId, width: number, scene: Scene): Size {
  const letter = width >= 1200 ? 7.4 : 6.9;
  const line = width >= 1200 ? 19 : 17;
  const names: Partial<Record<LabelId, [string, string?]>> = { all: ['Six checks', 'Waiting'], zcash: ['Zcash, shielded pool'], bnb: ['BNB Chain'], home: ['Address of the request', '0x743d…7F6a'], other: ['Changed terms give', '0x2466…02A2'] };
  const [name, word] = names[id] ?? [GATE_NAMES[id as GateId], GATE_WORDS[scene.gates.find((g) => g.id === id)?.state ?? 'waiting']];
  return { id, width: Math.ceil(Math.max(name.length, word?.length ?? 0) * letter), height: word ? 2 * line : line };
}
/** The heights of styles/path.css. */
const heightOf = (view: View, width: number): number => {
  const [phone, tablet, desk] = { hero: [304, 416, 800], strip: [208, 384, 352], card: [288, 384, 384], pool: [320, 448, 448] }[view] as [number, number, number];
  return width < 640 ? phone : width < (view === 'hero' ? 1200 : 1024) ? tablet : desk;
};
/** The headline, the text and the buttons of the landing page at the upper left, the instrument at the lower right. */
function clearAt(view: View, width: number): Box[] {
  if (view !== 'hero' || width < 1200) return [];
  const left = Math.max(16, width * 0.061 - 8, (width - 1280) / 2);
  const by = Math.min(1, width / 1440);
  return [
    { left, top: 96 * by, right: left + 730 * by, bottom: 252 * by },
    { left, top: 262 * by, right: left + 432, bottom: 326 },
    { left, top: 346, right: left + 400, bottom: 396 },
    { left: width - left - 608, top: 800 - 208, right: width - left, bottom: 800 },
  ];
}

function look(view: View, width: number, state: PathState, height = heightOf(view, width)) {
  const camera = cameraOf(formOf(view, width), width, height);
  const scene = sceneOf(state, camera.world);
  const sizes = labelsOf(scene, camera).map((id) => sizeOf(id, width, scene));
  const clear = clearAt(view, width);
  return { camera, scene, sizes, clear, places: placesOf(sizes, camera, scene, clear) };
}
/** What is wrong with the places, in words. */
function faults(view: View, width: number, state: PathState, height?: number): string[] {
  const { camera, scene, sizes, clear, places } = look(view, width, state, height);
  const wrong = sizes.filter((s) => !places.some((p) => p.id === s.id)).map((s) => `${s.id} has no place`);
  places.forEach((a, i) => {
    for (const b of places.slice(i + 1)) if (touch(a.box, b.box, 4)) wrong.push(`${a.id} covers ${b.id}`);
    for (const b of places) {
      if (b !== a && b.lead && touch(a.box, b.lead)) wrong.push(`the line of ${b.id} runs through ${a.id}`);
    }
    for (const g of scene.gates) if (meets(ofGate(camera, g.x), a.box, 2)) wrong.push(`${a.id} covers the gate ${g.id}`);
    if (clear.some((c) => touch(c, a.box))) wrong.push(`${a.id} covers the text of the page`);
    if (a.box.left < 0 || a.box.top < 0 || a.box.right > camera.width || a.box.bottom > camera.height) wrong.push(`${a.id} is cut off`);
  });
  return wrong.map((w) => `${view} ${width}: ${w}`);
}

const all = (state: GateState) => Object.fromEntries(CHECK_GATES.map((id) => [id, state]));
const broken = { ...all('pass'), route: 'fail', 'bnb-transfer': 'fail', settlement: 'pending' } as const;
/** Always the same 500. */
const ADDRESSES = Array.from({ length: 500 }, (_, i) => `0x${Array.from({ length: 5 }, (_, k) => (Math.imul(i * 5 + k + 1, 0x9e3779b1) >>> 0).toString(16).padStart(8, '0')).join('')}`);

describe.each(WIDTHS)('at %i', (width) => {
  test.each(['hero', 'strip', 'card'] as const)('%s, 500 addresses after a change', (view) => {
    // An address decides nothing but its block. So the scene is worked out once for each block.
    const seen = new Map<unknown, string[]>();
    for (const address of ADDRESSES) {
      const scene = sceneOf({ address, paidTo: PAID, checks: broken }, worldOf(formOf(view, width).world));
      if (!seen.has(scene.other)) seen.set(scene.other, faults(view, width, { address, paidTo: PAID, checks: broken }));
    }
    expect(seen.size).toBeGreaterThan(6);
    expect([...seen.values()].flat()).toEqual([]);
  });
  test('a new request, before anything is paid', () => {
    expect(ADDRESSES.slice(0, 60).flatMap((address) => faults('card', width, { address }))).toEqual([]);
    expect(faults('card', width, { address: null })).toEqual([]);
  });
  test('every gate in every state', () => {
    const states: PathState[] = CHECK_GATES.flatMap((id) => (['fail', 'pending', 'unavailable', 'waiting'] as const).map((state) => ({ address: PAID, paidTo: PAID, checks: { ...all('pass'), [id]: state } })));
    expect(states.flatMap((s) => faults('hero', width, s).concat(faults('card', width, s)))).toEqual([]);
  });
  test('every step of a payment', () => {
    expect(([0, 1, 2, 3, 4, 5] satisfies Reach[]).flatMap((reach) => faults('strip', width, { address: PAID, paidTo: PAID, reach }))).toEqual([]);
  });
});

// The hero of the landing page is lower there than the picture is by itself (styles/landing.css).
test.each([[320, 216], [340, 216], [360, 216], [375, 216], [390, 192], [412, 192], [430, 192], [600, 192]])('the low hero of a phone, %i by %i', (width, height) => {
  expect(ADDRESSES.slice(0, 60).flatMap((address) => faults('hero', width, { address, paidTo: PAID, checks: broken }, height))).toEqual([]);
  expect(faults('hero', width, { address: PAID, paidTo: PAID, checks: all('pass') }, height)).toEqual([]);
});
