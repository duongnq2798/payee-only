// The page in every state, for /_states#live/<name>. The blocks and the levels of the bridge are examples, and the receipts
// come from the simulation of the receipt page.
import type { ReceiptSnapshot } from '@payeeonly/session';
import { RECEIPTS } from '../receipt/states.tsx';
import { once, staged, there, type State } from '../shared/staged.tsx';
import { LiveScreen } from './LiveScreen.tsx';
import { FIRST, type Pulse } from './pulse.ts';
import { DAY, type Level } from './read.ts';

const NOW = Date.UTC(2026, 11, 28, 5, 10, 0);
const example = (levels: readonly number[]): Level[] => levels.map((zec, i) => ({ time: NOW - DAY + (i * DAY) / (levels.length - 1), zat: BigInt(zec) * 100_000_000n + 32_847_533n }));
const DAY_UP = example([142110, 141856, 141799, 141807, 141892, 142157, 142189, 142047, 142347, 142303, 142335, 142464, 142495]);
/** It stood still, and then half of the ZEC went out. */
const DAY_DOWN = example([142110, 142110, 142110, 142110, 142110, 142110, 142110, 142110, 142110, 142110, 98000, 71000, 71000]);
const STILL = example(Array.from({ length: 13 }, () => 142110));

const read = <T,>(value: T, ago: number) => ({ at: 'read', value, readAt: NOW - ago }) as const;
const ZCASH = read({ height: 3_723_268, time: NOW - 40_000 }, 4000);
const BNB = read({ height: 141_923_380, time: NOW - 5000 }, 5000);
const ALL: Pulse = { zcash: ZCASH, bnb: BNB, bridge: read(DAY_UP, 12_000) };
const SILENT: Pulse = { zcash: { at: 'silent', last: null }, bnb: { at: 'silent', last: null }, bridge: { at: 'silent', last: null } };
const FELL_SILENT: Pulse = { zcash: { at: 'silent', last: ZCASH }, bnb: { at: 'silent', last: BNB }, bridge: { at: 'silent', last: { value: DAY_UP, readAt: NOW - 200_000 } } };

const NONE = [null, null, null, null];
const lastOf = async (made: () => Promise<readonly ReceiptSnapshot[]>): Promise<ReceiptSnapshot> => there((await made()).at(-1));
const passed = once(() => lastOf(RECEIPTS.paid));
const underWay = once(async () => there((await RECEIPTS.paid()).find((s) => s.check.at === 'running')));

const state = (name: string, pulse: Pulse, make: () => Promise<ReadonlyArray<ReceiptSnapshot | null>>): State =>
  staged(name, make, (receipts) => <LiveScreen name="live" pulse={pulse} receipts={receipts} now={NOW} />);

export const STATES: State[] = [
  state('first', FIRST, async () => NONE),
  state('checking', ALL, async () => [await passed(), await underWay(), null, null]),
  state('all', ALL, async () => [await passed(), await passed(), await passed(), await passed()]),
  state('silent', SILENT, async () => [await lastOf(RECEIPTS.noSource), await lastOf(RECEIPTS.noSource), await lastOf(RECEIPTS.oneSource), null]),
  state('fell-silent', FELL_SILENT, async () => [await passed(), await lastOf(RECEIPTS.late), await lastOf(RECEIPTS.part), await passed()]),
  state('down', { ...ALL, bridge: read(DAY_DOWN, 1000) }, async () => NONE),
  state('still', { ...ALL, bridge: read(STILL, 1000) }, async () => NONE),
];
