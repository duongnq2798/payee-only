// The verifier against services that lie, alone or together, on SIMULATED worlds. The question is always: how many
// independent parties does a false "paid on time from shielded funds" take? A few seconds by default. A long run:
//   ADVERSARY_CASES=20000 ADVERSARY_SEED=7 pnpm --filter @zecpay/core exec vitest run test/adversary
// ADVERSARY_OLD_SRC names the src directory of an earlier version (git archive <commit> packages/core/src, with a
// node_modules link next to it): the same cases then run against that one, and the table is printed for comparison.
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BnbReader } from '../../src/bnb.js';
import { RouteClient } from '../../src/route.js';
import { verifyReceipt } from '../../src/verify.js';
import { browserZcashSources } from '../../src/zcash/sources.js';
import { WORLDS, drawn, everyCoalition, isPaidShielded, play, seeded, type Case, type Report, type Said } from './fuzz.js';
import { DEPLOYMENT, DEPOSIT, NODES, TERMS, clientOver, fetchOver, type Answers } from './world.js';

const CASES = Number(process.env.ADVERSARY_CASES ?? 1_000);
const SEED = Number(process.env.ADVERSARY_SEED ?? 7);
const OLD = process.env.ADVERSARY_OLD_SRC;
const isLong = process.env.ADVERSARY_CASES !== undefined || OLD !== undefined;

const now = async (answers: Answers, txid: string): Promise<Said> => {
  const f = fetchOver(answers);
  const r = await verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: txid }, {
    route: new RouteClient({ fetch: f }), zcash: browserZcashSources(f), ...DEPLOYMENT, wait: async () => {},
    bnb: NODES.map((n) => ({ operator: n, read: clientOver(answers, [n]) as unknown as BnbReader })),
  });
  return r.verdict;
};
/** The earlier version, wired as the app wired it: one reader over the nodes in turn. */
const before = async (): Promise<typeof now> => {
  const load = async (file: string): Promise<any> => import(/* @vite-ignore */ pathToFileURL(`${OLD}/${file}`).href);
  const [v, r, z] = await Promise.all([load('verify.ts'), load('route.ts'), load('zcash/sources.ts')]);
  return async (answers, txid) => {
    const f = fetchOver(answers);
    return (await v.verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: txid }, { route: new r.RouteClient({ fetch: f }), zcash: z.browserZcashSources(f), bnb: clientOver(answers, NODES), ...DEPLOYMENT })).verdict;
  };
};
const print = (name: string, r: Report): void => {
  if (isLong) console.log(`${name}: ${r.cases} cases, ${r.falseGood} false "paid on time", ${r.tooCheap.length} by too few parties\n${Object.entries(r.minimal).map(([w, s]) => `  ${w} <- ${s.slice(0, 8).join(' | ')}${s.length > 8 ? ` (+${s.length - 8})` : ''}`).join('\n')}`);
};

// A source asks a second time after a pause. The pauses pass at once here; time limits stay.
const real = globalThis.setTimeout;
beforeAll(() => void vi.stubGlobal('setTimeout', ((f: () => void, ms = 0) => real(f, ms <= 3_000 ? 0 : ms)) as never));
afterAll(() => void vi.unstubAllGlobals());

describe.skipIf(OLD !== undefined)('no false verdict comes cheaper than SPEC section 7 says', () => {
  it('the oracle: which of the worlds are payments on time from shielded funds', () => {
    expect(Object.keys(WORLDS).filter((w) => isPaidShielded(WORLDS[w]!()))).toEqual(Object.keys(WORLDS).filter((w) => w.startsWith('honest')));
  });
  it('everybody honest: every honest payment is confirmed in full, and nothing else is', async () => {
    const r = await play(Object.keys(WORLDS).map((world): Case => ({ world, liars: new Map(), cut: [] })), now, seeded(1));
    expect([r.falseGood, r.falseBad, r.threw]).toEqual([0, 0, []]);
  });
  it('every coalition with one story', async () => {
    const all = [...everyCoalition()];
    const some = isLong ? all : all.filter((_, i) => i % 7 === SEED % 7);
    const r = await play(some, now, seeded(SEED));
    print('coalitions', r);
    expect([r.tooCheap, r.unflagged, r.threw]).toEqual([[], [], []]);
    // The lies work when enough parties tell them: a run that finds none has tested nothing.
    expect(r.falseGood).toBeGreaterThan(20);
  }, 1_800_000);
  it(`${CASES} cases at random, seed ${SEED}`, async () => {
    const rnd = seeded(SEED);
    const r = await play((function* () { for (let i = 0; i < CASES; i++) yield drawn(rnd); })(), now, rnd);
    print('at random', r);
    expect([r.tooCheap, r.unflagged, r.threw]).toEqual([[], [], []]);
  }, 1_800_000);
});

describe.skipIf(OLD === undefined)('the same cases against an earlier version', () => {
  it('prints its table', async () => {
    const old = await before();
    print('earlier version, coalitions', await play(everyCoalition(), old, seeded(SEED)));
    const rnd = seeded(SEED);
    print('earlier version, at random', await play((function* () { for (let i = 0; i < CASES; i++) yield drawn(rnd); })(), old, rnd));
  }, 1_800_000);
});
