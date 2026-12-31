// Random walks over the page of the payer (walks.ts): what is true decides whether a rule holds, not what the page was told.
// The default takes a few seconds. To look further: WALKS=<walks of each mode> WALKS_FROM=<first seed> vitest run test/pay/walks.test.ts
// One walk again, told step by step: walk(mode, seed, console.log).
import { beforeAll, expect, test } from 'vitest';
import { MODES, walk, type Walked } from './walks.js';

const EACH = Number(process.env.WALKS ?? 25);
const FROM = Number(process.env.WALKS_FROM ?? 1);
const all: Walked[] = [];

beforeAll(async () => {
  for (const mode of MODES) for (let seed = FROM; seed < FROM + EACH; seed++) all.push(await walk(mode, seed));
}, 3_600_000);

const sum = (of: (w: Walked) => number): number => all.reduce((n, w) => n + of(w), 0);

test('no rule breaks, whoever fails or lies', () => {
  const byRule = new Map<string, string[]>();
  for (const { mode, seed, rule, what, story } of all.flatMap((w) => w.broken)) {
    const key = `${mode}: ${rule}`;
    byRule.set(key, [...(byRule.get(key) ?? []), `seed ${seed}: ${what} << ${story}`]);
  }
  expect([...byRule].map(([rule, those]) => `${those.length} times ${rule}. ${those.slice(0, 2).join(' ## ')}`)).toEqual([]);
});

// Each of these broke a rule once.
test.each([['honest', 9100549], ['changed-quote', 700040], ['lying-route', 700626], ['other-wallet', 9035]] as const)('%s, seed %i', async (mode, seed) => {
  expect((await walk(mode, seed)).broken).toEqual([]);
});

test('the walks reach what they are meant to reach', () => {
  expect(all).toHaveLength(MODES.length * EACH);
  const reached = { asks: sum((w) => w.asks), transactions: sum((w) => w.txs), secondPayments: sum((w) => w.secondAsks), refusedBySignature: sum((w) => w.refusedBySignature), twoBrowsersPaid: sum((w) => w.paidTwoBrowsers), removed: sum((w) => w.forgotten), gaveUp: sum((w) => w.gaveUp) };
  const freedByReload = sum((w) => w.freedByReload);
  const other = { said: sum((w) => w.said), paidOutside: sum((w) => w.paidOutside) };
  if (process.env.WALKS) process.stdout.write(`${all.length} walks ${JSON.stringify({ ...reached, ...other, freedByReload })}\n`);
  expect(reached.asks).toBeGreaterThan(all.length / 2);
  for (const n of [...Object.values(reached), ...Object.values(other)]) expect(n).toBeGreaterThan(0);
});
