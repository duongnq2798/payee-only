// Review 6 (round 3b), items A1, A2 and A5 (SPEC draft 5, section 7: "Zcash transaction reading" and "Linkability").
// Every answer here is SIMULATED, except the recorded real answers of the Zcash services in ../fixtures and
// ../review/fixtures (public chain data recorded on 2026-12-22), which are read as they are or changed in ONE place
// (then SIMULATED). No network.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { assessRefundAddress, blockchairAddressSource, zecblockAddressSource, ZCASH_INDEX_HEIGHT_FLOOR } from '../../src/linkability.js';
import { verifyReceipt } from '../../src/verify.js';
import { blockchairSource, zecblockSource } from '../../src/zcash/sources.js';
import { DEPOSIT, REFUND_T, TERMS, TXID, blockchairBody, honestFacts, honestWorld, jsonFetch, line, sourcesOf, verifyWorld, zecblockBody } from '../review4/sim.js';

const read = (p: string): any => JSON.parse(readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8'));
const ask = (body: unknown, txid = TXID): Promise<string | Record<string, unknown>> =>
  blockchairSource(jsonFetch(body)).getTx(txid).then((i) => (i === null ? 'unknown' : (i as unknown as Record<string, unknown>)), (e: unknown) => `refused: ${(e as Error).message}`);

// ---------------------------------------------------------------------------------------------------------------
describe('review 6, A1: the negative Blockchair bodies of the three reviewer files are refused for the rule they were written for', () => {
  // The helpers below are the helpers of the reviewer files AS EDITED in this round (with context.code 200).
  const r2 = (over: { tx?: Record<string, unknown>; outputs?: unknown[] } = {}): any => ({
    context: { code: 200 },
    data: { [TXID]: { transaction: { hash: TXID, version: 5, block_id: 3_700_000, time: '2026-12-01 00:00:00', input_count: 0, ...over.tx }, inputs: [], outputs: over.outputs ?? [{ recipient: DEPOSIT, value: 1_500_000 }] } },
  });
  const r3a = (tx: Record<string, unknown> = {}, outputs: unknown[] = [{ recipient: DEPOSIT, value: 5 }]): any => ({ context: { code: 200 }, data: { [TXID]: { transaction: { hash: TXID, version: 5, block_id: 3_693_577, time: '2026-12-19 15:05:10', input_count: 0, ...tx }, inputs: [], outputs } } });
  const r3r = (tx: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): any => ({ data: { [TXID]: { transaction: { hash: TXID, version: 5, block_id: 3_700_000, time: '2026-12-01 00:00:00', input_count: 0, ...tx }, inputs: [], outputs: [{ recipient: DEPOSIT, value: 5 }], ...extra } }, context: { code: 200 } });
  const VALUE = /^refused: blockchair: an output value is (not a non-negative integer|above the 21 million ZEC supply)$/;
  const INPUTS = /^refused: blockchair: input_count is not a non-negative integer$/;
  const VERSION = /^refused: blockchair: version is not a non-negative integer$/;
  const HEIGHT = /^refused: blockchair: block_id is not a block height$/;
  const OTHER_ID = /^refused: blockchair: the answer is for another transaction id$/;

  const cases: Array<[string, any, RegExp]> = [];
  // test/review/r2-zcash.test.ts, "input_count and value are range-checked ..." and "... broken bodies throw ..."
  for (const input_count of [-1, 0.5, '0', null, 2 ** 53, NaN]) cases.push([`r2-zcash input_count ${String(input_count)}`, r2({ tx: { input_count } }), INPUTS]);
  for (const value of ['0x16e360', '-5', '', ' 5', '5 ', '1e3', '1.0', -5, 1.5, 2 ** 53, '2100000000000001', '99999999999999999', null, true, {}]) cases.push([`r2-zcash value ${JSON.stringify(value)}`, r2({ outputs: [{ recipient: DEPOSIT, value }] }), VALUE]);
  for (const version of [-1, 1.5, '5', null]) cases.push([`r2-zcash version ${String(version)}`, r2({ tx: { version } }), VERSION]);
  for (const block_id of [0, -2, 1.5, '3700000']) cases.push([`r2-zcash block_id ${String(block_id)}`, r2({ tx: { block_id } }), HEIGHT]);
  cases.push(['r2-zcash an output without a value', r2({ outputs: [{ recipient: DEPOSIT }] }), VALUE]);
  cases.push(['r2-zcash another hash', r2({ tx: { hash: 'ee'.repeat(32) } }), OTHER_ID], ['r2-zcash no hash', r2({ tx: { hash: undefined } }), OTHER_ID], ['r2-zcash hash in upper case', r2({ tx: { hash: TXID.toUpperCase() } }), OTHER_ID]);
  // test/review3/r3-attacks.test.ts, "Blockchair: values as floats, negative numbers, hex or exponent strings, a height of 0, ..."
  for (const value of [5.5, -1, '5.5', '-1', '0x5', '5e3', '', ' 5', null, undefined, true, [5], 2_100_000_000_000_001, '2100000000000001', 1e300]) cases.push([`r3-attacks value ${String(value)}`, r3a({}, [{ recipient: DEPOSIT, value }]), VALUE]);
  for (const input_count of [-1, 0.5, '0', null, undefined, 1e300]) cases.push([`r3-attacks input_count ${String(input_count)}`, r3a({ input_count }), INPUTS]);
  for (const block_id of [0, 1.5, '3693577', -2, 1e300]) cases.push([`r3-attacks block_id ${String(block_id)}`, r3a({ block_id }), HEIGHT]);
  for (const hash of ['ee'.repeat(32), TXID.toUpperCase(), undefined]) cases.push([`r3-attacks hash ${String(hash)}`, r3a({ hash }), OTHER_ID]);
  // test/review3/r3-resolved.test.ts, describe "R3-F8"
  cases.push(['r3-resolved input_count 0, one input listed', r3r({ input_count: 0 }, { inputs: [{ recipient: REFUND_T, value: 9 }] }), /^refused: blockchair: input_count 0 differs from the 1 input\(s\) listed$/]);
  cases.push(['r3-resolved input_count 1, none listed', r3r({ input_count: 1 }), /^refused: blockchair: input_count 1 differs from the 0 input\(s\) listed$/]);
  cases.push(['r3-resolved no list of inputs', r3r({}, { inputs: undefined }), /^refused: blockchair: unexpected response shape$/]);
  cases.push(['r3-resolved output_count 2', r3r({ output_count: 2 }), /^refused: blockchair: output_count 2 differs from the 1 output\(s\) listed$/]);
  cases.push(['r3-resolved output_count "1"', r3r({ output_count: '1' }), /^refused: blockchair: output_count 1 differs from the 1 output\(s\) listed$/]);
  cases.push(['r3-resolved an output of another transaction', r3r({}, { outputs: [{ recipient: DEPOSIT, value: 5, transaction_hash: 'ee'.repeat(32) }] }), /^refused: blockchair: an output listed in the answer belongs to another transaction$/]);

  it(`all ${cases.length} bodies: refused with the message of the rule itself, and none of them for a missing or wrong service code`, async () => {
    const wrong: string[] = [];
    for (const [name, body, want] of cases) {
      const got = await ask(body);
      if (typeof got !== 'string' || !want.test(got)) wrong.push(`${name}: ${typeof got === 'string' ? got : 'READ'}`);
      if (typeof got === 'string' && /context|status code/.test(got)) wrong.push(`${name}: refused for the service code: ${got}`);
    }
    expect(wrong, wrong.join('\n')).toEqual([]);
  });

  it('control: without the service code every one of these bodies is refused for the missing code, so the assertions were blind before the edit', async () => {
    for (const [name, body] of cases) {
      const blind = JSON.parse(JSON.stringify(body));
      delete blind.context;
      expect(await ask(blind), name).toBe('refused: blockchair: the answer carries no context object with the status code of the service');
    }
  });

  it('control: the helpers themselves give an answer that is read (so a refusal above is the fault of the one changed field)', async () => {
    expect(await ask(r2())).toMatchObject({ transparentInputs: 0, height: 3_700_000 });
    expect(await ask(r3a())).toMatchObject({ transparentInputs: 0, height: 3_693_577 });
    expect(await ask(r3r())).toMatchObject({ transparentInputs: 0 });
  });

  // FINDING (P2): two negative assertions of test/review/r2-zcash.test.ts were left without the service code, so they
  // still pass for the missing context and not for the broken shape they were written for. This test states what part A
  // asks for ("the negative assertions ... must fail again for the reason they were written for") and FAILS until the
  // two inline bodies carry context.code 200. It reads the reviewer file as text; nothing is executed from it.
  it('FINDING R6-F1: no negative Blockchair assertion of the three reviewer files is left without the service code', () => {
    const blind: string[] = [];
    for (const file of ['../review/r2-zcash.test.ts', '../review3/r3-attacks.test.ts', '../review3/r3-resolved.test.ts']) {
      const text = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8').split('\n');
      text.forEach((l, i) => {
        // an inline body that holds data for the transaction, is expected to be refused, and carries no context
        if (/rejects\./.test(l) && /\{ data: \{ \[TXID\]/.test(l) && !/context/.test(l)) blind.push(`${file.replace('../', 'test/')}:${i + 1}`);
      });
    }
    expect(blind, `negative assertions that still fail for the missing service code:\n${blind.join('\n')}`).toEqual([]);
  });
  it('what those two bodies are refused for once they carry the code: the shape (no list of inputs), as they were written', async () => {
    expect(await ask({ context: { code: 200 }, data: { [TXID]: { transaction: {}, outputs: [] } } })).toBe('refused: blockchair: unexpected response shape');
    expect(await ask({ context: { code: 200 }, data: { [TXID]: { transaction: { version: 5, input_count: 0 } } } })).toBe('refused: blockchair: unexpected response shape');
    // as they stand today
    expect(await ask({ data: { [TXID]: { transaction: {}, outputs: [] } } })).toMatch(/no context object/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('review 6, A2: a Blockchair coinbase answer (SIMULATED answers in the shape of ../review4/sim.ts)', () => {
  const body = (tx: Record<string, unknown>, inputs: unknown[]): any => {
    const b = blockchairBody(TXID, honestFacts());
    Object.assign(b.data[TXID].transaction, tx);
    b.data[TXID].inputs = inputs;
    return b;
  };
  const input = { transaction_hash: 'ab'.repeat(32), index: 0, recipient: REFUND_T, value: 1 };

  it('the two forms of the live service: is_coinbase true, no input listed, input_count 1 or 0: read, ONE transparent input', async () => {
    expect(await ask(body({ is_coinbase: true, input_count: 1 }, []))).toMatchObject({ txid: TXID, transparentInputs: 1 });
    expect(await ask(body({ is_coinbase: true, input_count: 0 }, []))).toMatchObject({ txid: TXID, transparentInputs: 1 });
  });

  it('every other pair of count and list, for every value of is_coinbase: read by the count only when the count equals the inputs listed', async () => {
    const table: Array<[unknown, unknown, number, number | string]> = [
      // is_coinbase, input_count, inputs listed, transparent inputs or the refusal
      [true, 1, 1, 1], [true, 2, 2, 2], [true, 3, 3, 3],
      [true, 2, 0, 'refused: blockchair: input_count 2 differs from the 0 input(s) listed'],
      [true, 9, 0, 'refused: blockchair: input_count 9 differs from the 0 input(s) listed'],
      [true, 0, 1, 'refused: blockchair: input_count 0 differs from the 1 input(s) listed'],
      [true, 1, 2, 'refused: blockchair: input_count 1 differs from the 2 input(s) listed'],
      [false, 0, 0, 0], [false, 1, 1, 1], [false, 2, 2, 2],
      [false, 1, 0, 'refused: blockchair: input_count 1 differs from the 0 input(s) listed'],
      [false, 0, 1, 'refused: blockchair: input_count 0 differs from the 1 input(s) listed'],
      [null, 1, 0, 'refused: blockchair: input_count 1 differs from the 0 input(s) listed'],
      [undefined, 1, 0, 'refused: blockchair: input_count 1 differs from the 0 input(s) listed'],
      [null, 0, 0, 0], [undefined, 0, 0, 0],
      // a count that is no count is refused before anything else, coinbase or not
      [true, '1', 0, 'refused: blockchair: input_count is not a non-negative integer'],
      [true, true, 0, 'refused: blockchair: input_count is not a non-negative integer'],
      [true, 1.5, 0, 'refused: blockchair: input_count is not a non-negative integer'],
      [true, -1, 0, 'refused: blockchair: input_count is not a non-negative integer'],
      [true, null, 0, 'refused: blockchair: input_count is not a non-negative integer'],
    ];
    for (const [is_coinbase, input_count, listed, want] of table) {
      const got = await ask(body({ is_coinbase, input_count }, Array.from({ length: listed }, () => input)));
      const what = `is_coinbase ${String(is_coinbase)}, input_count ${String(input_count)}, ${listed} listed`;
      if (typeof want === 'number') expect(got, what).toMatchObject({ transparentInputs: want });
      else expect(got, what).toBe(want);
    }
  });

  it('a value of is_coinbase that is neither true nor false opens no door: with input_count 1 and no input listed it is refused, whatever the value', async () => {
    for (const v of ['true', 'TRUE', 1, '1', 'yes', {}, [], [true], 0, '', 'false']) {
      const got = await ask(body({ is_coinbase: v, input_count: 1 }, []));
      expect(got, JSON.stringify(v)).toBe('refused: blockchair: is_coinbase is neither true nor false');
      // and with a count that agrees it is refused as well: the field is not read loosely anywhere
      expect(await ask(body({ is_coinbase: v, input_count: 0 }, [])), JSON.stringify(v)).toBe('refused: blockchair: is_coinbase is neither true nor false');
    }
  });

  it('the coinbase form can only ADD a transparent input: no answer with is_coinbase true is ever read with zero transparent inputs', async () => {
    for (const input_count of [0, 1, 2, 3]) {
      for (const listed of [0, 1, 2, 3]) {
        const got = await ask(body({ is_coinbase: true, input_count }, Array.from({ length: listed }, () => input)));
        if (typeof got !== 'string') expect((got as { transparentInputs: number }).transparentInputs, `${input_count}/${listed}`).toBeGreaterThan(0);
      }
    }
  });

  it('through verifyReceipt: a coinbase answer is never "from shielded funds", alone or next to a source that reads the bytes', async () => {
    for (const input_count of [0, 1]) {
      // Blockchair alone
      const alone = honestWorld();
      alone.blockchair.body = body({ is_coinbase: true, input_count }, []);
      const a = await verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(alone), zcash: [sourcesOf(alone).zcash[1]!] });
      expect(line(a)).toBe('PAID_FROM_TRANSPARENT [terms:pass route:pass zcash-a:fail zcash-b:unavailable bnb-transfer:pass settlement:pass] {FUNDED_FROM_TRANSPARENT,SINGLE_ZCASH_SOURCE}');
      // ZecBlock reads one transparent input from the bytes (as the byte parser does for a coinbase): the two agree
      const both = honestWorld();
      both.zecblock.body = zecblockBody(TXID, { ...honestFacts(), transparentInputs: 1 });
      both.blockchair.body = body({ is_coinbase: true, input_count }, []);
      expect(line(await verifyWorld(both))).toBe('PAID_FROM_TRANSPARENT [terms:pass route:pass zcash-a:fail zcash-b:fail bnb-transfer:pass settlement:pass] {FUNDED_FROM_TRANSPARENT}');
      // ZecBlock reads NO transparent input and Blockchair says coinbase: the sources differ, nothing is stated
      const differ = honestWorld();
      differ.blockchair.body = body({ is_coinbase: true, input_count }, []);
      const d = await verifyWorld(differ);
      expect(d.verdict.code).toBe('NOT_VERIFIABLE');
      expect(d.verdict.reason).toMatch(/^Zcash sources disagree: /);
    }
  });

  it('a transaction that is no coinbase and whose count differs from the inputs listed is still refused, through verifyReceipt too (the source "could not answer")', async () => {
    const w = honestWorld();
    w.blockchair.body = body({ is_coinbase: false, input_count: 0 }, [input]);
    const r = await verifyWorld(w);
    expect(line(r)).toMatch(/^PAID_ON_TIME_SHIELDED_ONE_SOURCE \[terms:pass route:pass zcash-a:pass zcash-b:unavailable /);
    expect(r.checks[3]!.actual).toBe('no independent second source answered (blockchair: blockchair: input_count 0 differs from the 1 input(s) listed)');
  });

  it('the byte parser counts a coinbase as one transparent input (the rule the Blockchair reading is said to follow): recorded ZecBlock answers still read', async () => {
    for (const v of ['v4', 'v5', 'v6']) {
      const fx = read(`../fixtures/spike05-cipherscan-tx-${v}.json`);
      const txid = fx.body.data.txid as string;
      const info = await zecblockSource(jsonFetch(fx.body)).getTx(txid);
      expect(info, v).toMatchObject({ txid, version: Number(v.slice(1)) });
      expect(info!.height).toBeGreaterThan(0);
      expect(info!.blockTime).toBeGreaterThan(0);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('review 6, A5: stale marks, written wider (recorded answers changed in ONE place: SIMULATED)', () => {
  const unused = read('../fixtures/spike05-cipherscan-address-unused.json');
  const used = read('../fixtures/spike05-cipherscan-address-used.json');
  const bcReal = read('../review/fixtures/blockchair-address-real.json').response;
  const addrOf = (fx: any): string => String(fx.url).split('/').pop() as string;
  const zb = async (fx: any, change: (b: any) => void = () => undefined): Promise<{ outcome: string; detail: string }> => {
    const b = JSON.parse(JSON.stringify(fx.body));
    change(b);
    return zecblockAddressSource(jsonFetch(b)).lookup(addrOf(fx));
  };
  const BC_ADDR = Object.keys(bcReal.data)[0] as string;
  /** SIMULATED: the recorded Blockchair answer of a used address with every history field emptied, at a current height. */
  const bcEmpty = (): any => {
    const b = JSON.parse(JSON.stringify(bcReal));
    Object.assign(b.data[BC_ADDR].address, { balance: 0, received: 0, spent: 0, output_count: 0, unspent_output_count: 0, first_seen_receiving: null, last_seen_receiving: null, first_seen_spending: null, last_seen_spending: null, transaction_count: 0 });
    b.context.state = ZCASH_INDEX_HEIGHT_FLOOR + 10;
    return b;
  };
  const bc = async (base: any, change: (b: any) => void = () => undefined): Promise<{ outcome: string; detail: string }> => {
    const b = JSON.parse(JSON.stringify(base));
    change(b);
    return blockchairAddressSource(jsonFetch(b)).lookup(BC_ADDR);
  };

  it('the recorded real answers read as before: unused "no history seen", used "has history" (ZecBlock and Blockchair)', async () => {
    expect(await zb(unused)).toMatchObject({ outcome: 'NO_HISTORY_SEEN', detail: 'every history field is zero or empty at index height 3702722' });
    expect(await zb(used)).toMatchObject({ outcome: 'HAS_HISTORY', txCount: 4 });
    expect(await bc(bcReal)).toMatchObject({ outcome: 'HAS_HISTORY' });
    // the SIMULATED empty Blockchair answer is the baseline of the tests below
    expect(await bc(bcEmpty())).toMatchObject({ outcome: 'NO_HISTORY_SEEN' });
  });

  it('ZecBlock meta.stale: ONLY the truth value false (or no field at all) is "not stale"; every other JSON value is a stale mark', async () => {
    expect((await zb(unused, (b) => { b.meta.stale = false; })).outcome).toBe('NO_HISTORY_SEEN');
    expect((await zb(unused, (b) => { delete b.meta.stale; })).outcome).toBe('NO_HISTORY_SEEN');
    for (const v of [true, 'false', 'False', 'no', '', '0', 0, -0, 1, null, [], [false], {}, { stale: false }, 'true', 0.0001]) {
      const a = await zb(unused, (b) => { b.meta.stale = v; });
      expect(a.outcome, JSON.stringify(v)).toBe('COULD_NOT_CHECK');
      expect(a.detail, JSON.stringify(v)).toMatch(/\(meta\.stale\)$/);
    }
  });

  it('ZecBlock meta.freshness and meta.cache: present and not an object is a stale mark, for every JSON value that is no object', async () => {
    for (const part of ['freshness', 'cache']) {
      for (const v of ['fresh', 'unknown', '', 0, 1, true, false, null, [], [{ status: 'unknown', ageSeconds: null }]]) {
        const a = await zb(unused, (b) => { b.meta[part] = v; });
        expect(a.outcome, `${part} ${JSON.stringify(v)}`).toBe('COULD_NOT_CHECK');
        expect(a.detail, `${part} ${JSON.stringify(v)}`).toBe(`the ${part} part of the answer is not an object (meta.${part})`);
      }
      // an object is read as before: the recorded one, and an empty one
      expect((await zb(unused, (b) => { b.meta[part] = { status: 'unknown', ageSeconds: null }; })).outcome).toBe('NO_HISTORY_SEEN');
    }
  });

  it('Blockchair context.cache: present and not an object is a stale mark; context.cache.live: ONLY the truth value true (or no field) is "live"', async () => {
    for (const v of ['live', '', 0, 1, true, false, null, [], [{ live: true }]]) {
      const a = await bc(bcEmpty(), (b) => { b.context.cache = v; });
      expect(a.outcome, JSON.stringify(v)).toBe('COULD_NOT_CHECK');
      expect(a.detail).toBe('the cache part of the answer is not an object (context.cache)');
    }
    for (const v of [false, 'true', 'True', 'false', 1, 0, null, '', [], [true], {}, { live: true }]) {
      const a = await bc(bcEmpty(), (b) => { b.context.cache = { live: v, duration: 60 }; });
      expect(a.outcome, JSON.stringify(v)).toBe('COULD_NOT_CHECK');
      expect(a.detail, JSON.stringify(v)).toMatch(/context\.cache\.live/);
    }
    expect((await bc(bcEmpty(), (b) => { b.context.cache = { live: true, duration: 60, since: '2026-12-22 06:00:00', until: '2026-12-22 06:01:00', time: null }; })).outcome).toBe('NO_HISTORY_SEEN');
    expect((await bc(bcEmpty(), (b) => { b.context.cache = {}; })).outcome).toBe('NO_HISTORY_SEEN');
    expect((await bc(bcEmpty(), (b) => { delete b.context.cache; })).outcome).toBe('NO_HISTORY_SEEN');
  });

  it('no stale mark, old or new, ever hides use: a used address stays "has history" under every one of them', async () => {
    const marks: Array<(m: any) => void> = [(m) => { m.stale = 'true'; }, (m) => { m.stale = null; }, (m) => { m.freshness = 'x'; }, (m) => { m.cache = 0; }, (m) => { m.freshness = null; }];
    for (const mark of marks) expect((await zb(used, (b) => mark(b.meta))).outcome).toBe('HAS_HISTORY');
    for (const cache of ['x', 0, null, { live: 'true' }, { live: 0 }]) expect((await bc(bcReal, (b) => { b.context.cache = cache; })).outcome).toBe('HAS_HISTORY');
  });

  it('assessRefundAddress: a new stale mark on the first source is "could not check" there, and the second source is asked; with both marked the result is a warning, never "no history"', async () => {
    const zbody = JSON.parse(JSON.stringify(unused.body));
    zbody.meta.stale = 'false';
    const address = addrOf(unused);
    const bcBody = (cache: unknown): any => {
      const b = bcEmpty();
      b.data = { [address]: b.data[BC_ADDR] };
      b.context.cache = cache;
      return b;
    };
    const fetchOf = (cache: unknown): typeof fetch => (async (url: unknown) => new Response(JSON.stringify(String(url).includes('zecblock') ? zbody : bcBody(cache)), { status: 200 })) as unknown as typeof fetch;
    const second = await assessRefundAddress(address, fetchOf({ live: true }));
    expect(second).toMatchObject({ outcome: 'NO_HISTORY_SEEN', hasHistory: false, source: 'blockchair' });
    expect(second.answers.map((a) => `${a.source}:${a.outcome}`)).toEqual(['zecblock:COULD_NOT_CHECK', 'blockchair:NO_HISTORY_SEEN']);
    const none = await assessRefundAddress(address, fetchOf({ live: 'true' }));
    expect(none).toMatchObject({ outcome: 'COULD_NOT_CHECK', hasHistory: null, source: null });
  });

  // What draft 5 leaves open (SPEC section 10) and what the wider rule does not reach. Pinned as it is today, so that
  // a change is noticed; none of these is a rule of the SPEC.
  it('CHARACTERISATION (beyond the SPEC list): marks one level down are still read narrowly', async () => {
    // meta.stale is now strict, but the same field inside the freshness or cache part is read as before: only `true`
    for (const v of ['true', 1, 'yes']) {
      expect((await zb(unused, (b) => { b.meta.cache = { status: 'unknown', ageSeconds: null, stale: v }; })).outcome, `cache.stale ${JSON.stringify(v)}`).toBe('NO_HISTORY_SEEN');
      expect((await zb(unused, (b) => { b.meta.freshness = { status: 'unknown', ageSeconds: null, stale: v }; })).outcome, `freshness.stale ${JSON.stringify(v)}`).toBe('NO_HISTORY_SEEN');
    }
    // a cache status that is not "unknown" is no mark (only the freshness status is compared with the recorded values)
    expect((await zb(unused, (b) => { b.meta.cache.status = 'expired'; })).outcome).toBe('NO_HISTORY_SEEN');
    expect((await zb(unused, (b) => { b.meta.freshness.status = 'expired'; })).outcome).toBe('COULD_NOT_CHECK');
    // open points of SPEC section 10: an absent part, and the age of generatedAt
    expect((await zb(unused, (b) => { delete b.meta.freshness; delete b.meta.cache; })).outcome).toBe('NO_HISTORY_SEEN');
    expect((await zb(unused, (b) => { b.meta.generatedAt = '2020-01-01T00:00:00.000Z'; })).outcome).toBe('NO_HISTORY_SEEN');
    // Blockchair: a cache window that ended long ago with live true
    expect((await bc(bcEmpty(), (b) => { b.context.cache = { live: true, since: '2020-01-01 00:00:00', until: '2020-01-01 00:01:00' }; })).outcome).toBe('NO_HISTORY_SEEN');
  });
});
