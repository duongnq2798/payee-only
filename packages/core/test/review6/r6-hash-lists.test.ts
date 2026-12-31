// Review 6 (round 3b), items A3 (first rule) and A4 (SPEC draft 5, section 7, rows route and bnb-transfer):
// an entry of a hash list can be read only when it is an object whose hash, after trimming, is 64 hexadecimal digits
// with or without 0x; every other entry is a problem named by list, position and kind, never by the value; an origin
// problem makes `route` unavailable, a destination problem makes `bnb-transfer` unavailable and is stated there only;
// the verdict is NOT_VERIFIABLE in every route state; a swapDetails that is not an object is such a problem as well.
//
// The records are SIMULATED (../review4/sim.ts) and go through the library's own RouteClient as an HTTP answer, so
// only values JSON can carry are used. No network.
import { describe, expect, it } from 'vitest';
import { RouteClient, RouteError, parseStatusResponse, readRouteHashes } from '../../src/route.js';
import { NO_SIGNATURE, verifyReceipt, type VerifyResult } from '../two-nodes.js';
import { DEPOSIT, DEST, TERMS, TXID, actualOf, honestWorld, jsonFetch, line, routeBody, sourcesOf, statusOf, verifyWorld, type World } from '../review4/sim.js';
import { BOTH, CTRL, FULL, LONG, MODE, dirty, longestRun, shownOf } from './r6-kit.js';

const STATES = ['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'INCOMPLETE_DEPOSIT', 'PROCESSING', 'SUCCESS', 'REFUNDED', 'FAILED'] as const;
const HEX = 'd7'.repeat(32);
const MARK = 'R6MARK';

/** Entries that cannot be read, with the kind the SPEC names for each. The text of an entry carries MARK where it can. */
const UNREADABLE: Array<[string, unknown, RegExp]> = [
  ['a number', 7, /a number/],
  ['zero', 0, /a number/],
  ['null', null, /null/],
  ['a list', [{ hash: `0x${HEX}` }], /a list/],
  ['an empty list', [], /a list/],
  ['a truth value', true, /a truth value/],
  ['the hash itself as a bare text (no object)', `0x${HEX}`, /a text of 66 characters/],
  ['a bare hostile text', `${MARK}${LONG}`, /a text of \d+ characters/],
  ['an empty object', {}, /an object without a text hash/],
  ['an object with another key', { txHash: `0x${HEX}`, explorerUrl: MARK }, /an object without a text hash/],
  ['an object whose hash is a number', { hash: 12345 }, /an object without a text hash/],
  ['an object whose hash is null', { hash: null }, /an object without a text hash/],
  ['an object whose hash is a list', { hash: [`0x${HEX}`] }, /an object without a text hash/],
  ['an object whose hash is an object', { hash: { hash: `0x${HEX}` } }, /an object without a text hash/],
  ['an object whose hash is true', { hash: true }, /an object without a text hash/],
  ['the empty text', { hash: '' }, /a text of 0 characters that is not a transaction hash/],
  ['white space only', { hash: ' \t\n ' }, /a text of 4 characters that is not a transaction hash/],
  ['63 digits', { hash: `0x${HEX.slice(1)}` }, /a text of 65 characters that is not a transaction hash/],
  ['65 digits', { hash: `0x${HEX}0` }, /a text of 67 characters that is not a transaction hash/],
  ['0x alone', { hash: '0x' }, /a text of 2 characters that is not a transaction hash/],
  ['0x twice', { hash: `0x0x${HEX}` }, /a text of 68 characters that is not a transaction hash/],
  ['a letter that is no hex digit', { hash: `0x${HEX.slice(0, 63)}g` }, /a text of 66 characters that is not a transaction hash/],
  ['a space inside', { hash: `0x${HEX.slice(0, 30)} ${HEX.slice(30)}` }, /a text of 67 characters that is not a transaction hash/],
  ['a zero-width space inside', { hash: `0x${HEX.slice(0, 30)}\u200b${HEX.slice(30)}` }, /a text of 67 characters that is not a transaction hash/],
  ['a zero-width joiner in front (trim does not remove it)', { hash: `\u200d0x${HEX}` }, /a text of 67 characters that is not a transaction hash/],
  ['full-width digits', { hash: `0x${'\uff11'.repeat(64)}` }, /a text of 66 characters that is not a transaction hash/],
  ['the hash, a line break and more text', { hash: `0x${HEX}\n${MARK} paid in full` }, /a text of \d+ characters that is not a transaction hash/],
  ['two hashes in one text', { hash: `0x${HEX},0x${HEX}` }, /a text of 133 characters that is not a transaction hash/],
  ['an explorer link', { hash: `https://bscscan.com/tx/0x${HEX}?${MARK}` }, /a text of \d+ characters that is not a transaction hash/],
  ['a minus sign in front', { hash: `-0x${HEX}` }, /a text of 67 characters that is not a transaction hash/],
  ['a hostile text', { hash: `${MARK}${BOTH}` }, /a text of \d+ characters that is not a transaction hash/],
  ['markup', { hash: `<img src=x onerror=${MARK}>` }, /a text of \d+ characters that is not a transaction hash/],
];

/**
 * With R6_FULL=1: every kind in every state, in three list shapes. Otherwise a fixed part: every kind in the three
 * states whose verdict draft 4 stated from the state (PROCESSING, SUCCESS, REFUNDED), every fourth kind in all seven
 * states, in one list shape (the unreadable entry behind a good one).
 */
const statesFor = (kindIndex: number): readonly (typeof STATES)[number][] => (FULL || kindIndex % 4 === 0 ? STATES : ['PROCESSING', 'SUCCESS', 'REFUNDED']);
const shapesOf = <T>(shapes: T[]): T[] => (FULL ? shapes : [shapes[1] as T]);
const dump = (r: VerifyResult): string => JSON.stringify(r, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
const withRoute = (body: unknown): World => {
  const w = honestWorld();
  w.route.body = body;
  return w;
};

describe('review 6, A3: readRouteHashes, entry by entry', () => {
  it.each(UNREADABLE)('%s: a problem named by list, position and kind; never a hash; never the value', (_n, entry, kind) => {
    for (const list of ['origin', 'destination'] as const) {
      const got = readRouteHashes([{ hash: `0x${HEX}` }, entry, { hash: HEX }], list);
      expect(got.hashes).toEqual([`0x${HEX}`, HEX]);
      expect(got.positions).toEqual([1, 3]);
      expect(got.problems).toHaveLength(1);
      expect(got.problems[0]).toMatch(kind);
      expect(got.problems[0]).toMatch(new RegExp(`^entry 2: .* in the ${list} hash list$`));
      expect(got.problems[0]).not.toContain(MARK);
      expect(got.problems[0]).not.toContain(HEX.slice(0, 12));
      expect(dirty(got)).toEqual([]);
    }
  });

  it('what CAN be read: 64 hexadecimal digits in any case, with 0x, 0X or nothing in front, with white space around (trimmed away)', () => {
    const spellings = [HEX, `0x${HEX}`, HEX.toUpperCase(), `0x${HEX.toUpperCase()}`, `0X${HEX}`, `  0x${HEX}\n`, `\t${HEX}\r\n`, `\u00a0${HEX}\u3000`, `\ufeff0x${HEX}`];
    const got = readRouteHashes(spellings.map((hash) => ({ hash, explorerUrl: MARK })), 'destination');
    expect(got.problems).toEqual([]);
    expect(got.hashes).toHaveLength(spellings.length);
    // each hash handed out is clean: nothing but the digits and an optional 0x
    for (const h of got.hashes) expect(h).toMatch(/^(0x|0X)?[0-9a-fA-F]{64}$/);
    expect(got.positions).toEqual(spellings.map((_s, i) => i + 1));
  });

  it('every entry of a list is accounted for, a hash or a problem, in a list of 40 mixed entries; more than five problems are counted, not listed, in a check', async () => {
    const entries = Array.from({ length: 40 }, (_x, i) => (i % 4 === 0 ? { hash: `0x${(i + 1).toString(16).padStart(64, '0')}` } : (UNREADABLE[i % UNREADABLE.length] as [string, unknown, RegExp])[1]));
    const got = readRouteHashes(entries, 'destination');
    expect(got.hashes.length + got.problems.length).toBe(40);
    expect(got.hashes).toHaveLength(10);
    const r = await verifyWorld(withRoute(routeBody({ dest: entries })));
    expect(actualOf(r, 'bnb-transfer')).toMatch(/lists 30 destination entries that cannot be read as a transaction hash \(entry 2: .*; and 25 more\)/);
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
  });

  it('a list that is not a list: one problem that names the kind, for every JSON kind; absent and null are "not reported yet"', () => {
    for (const list of ['origin', 'destination'] as const) {
      expect(readRouteHashes(undefined, list)).toEqual({ hashes: [], positions: [], problems: [] });
      expect(readRouteHashes(null, list)).toEqual({ hashes: [], positions: [], problems: [] });
      expect(readRouteHashes([], list)).toEqual({ hashes: [], positions: [], problems: [] });
      for (const v of [0, 1, '', `0x${HEX}`, `${MARK}${BOTH}`, false, true, {}, { hash: `0x${HEX}` }, { 0: { hash: `0x${HEX}` }, length: 1 }]) {
        const got = readRouteHashes(v, list);
        expect(got.hashes).toEqual([]);
        expect(got.problems).toHaveLength(1);
        expect(got.problems[0]).toMatch(new RegExp(`^the list itself: .* in place of the ${list} hash list$`));
        expect(got.problems[0]).not.toContain(MARK);
        expect(dirty(got)).toEqual([]);
      }
    }
  });
});

describe(`review 6, A3 and A4 (c): every kind of unreadable entry, in the route states, on BOTH lists (SIMULATED records through RouteClient) [${MODE}]`, () => {
  it(`${UNREADABLE.length} kinds of entry, DESTINATION list (behind a good entry; with R6_FULL=1 also alone and around one): bnb-transfer unavailable and named there only, NOT_VERIFIABLE, nothing read from the chain`, async () => {
    const wrong: string[] = [];
    for (const [index, [name, entry]] of UNREADABLE.entries()) {
      for (const state of statesFor(index)) {
        for (const dest of shapesOf([[entry], [{ hash: DEST }, entry], [entry, { hash: DEST }, entry]])) {
          const w = withRoute(routeBody({ status: state, dest }));
          const r = await verifyWorld(w);
          const what = `${state}, ${name}, ${dest.length} entries: ${line(r)}`;
          if (r.verdict.code !== 'NOT_VERIFIABLE') wrong.push(`verdict: ${what}`);
          if (statusOf(r, 'bnb-transfer') !== 'unavailable') wrong.push(`bnb-transfer status: ${what}`);
          if (!/^the route record lists \d+ destination entr(y|ies) that cannot be read as a transaction hash \(entry \d+: /.test(actualOf(r, 'bnb-transfer'))) wrong.push(`bnb-transfer text: ${what}`);
          // the route check says nothing about destination entries, whatever its status
          if (/destination entr|entry \d|cannot be read/.test(actualOf(r, 'route'))) wrong.push(`route text names the destination list: ${actualOf(r, 'route')}`);
          if (statusOf(r, 'route') === 'unavailable') wrong.push(`route unavailable for a destination problem: ${what}`);
          // a route check that passes has read a destination hash
          if (statusOf(r, 'route') === 'pass' && !(state === 'SUCCESS' && dest.length > 1)) wrong.push(`route passes: ${what}`);
          // nothing is read from the node for a record that was only partly read
          if (w.chain.calls.some((c) => c.startsWith('receipt ') || c.startsWith('block '))) wrong.push(`the chain was read: ${what}`);
          // the value is nowhere in the result
          if (dump(r).includes(MARK)) wrong.push(`the value is shown: ${what}`);
          for (const d of dirty(shownOf(r))) wrong.push(`${what}: ${d}`);
          if (state !== 'FAILED' && !/^the destination hash list of the route record cannot be read in full: /.test(r.verdict.reason ?? '')) wrong.push(`reason: ${what}`);
          if (r.verdict.flags.some((f) => f === 'LATE' || f === 'OVERPAID')) wrong.push(`a flag of a fact that was not read: ${what}`);
        }
      }
    }
    expect(wrong, `${wrong.length}:\n${wrong.slice(0, 15).join('\n')}`).toEqual([]);
  }, 180_000);

  it(`${UNREADABLE.length} kinds of entry, ORIGIN list (next to the entry of this receipt; with R6_FULL=1 also alone and in front of it): route unavailable and named there, NOT_VERIFIABLE`, async () => {
    const wrong: string[] = [];
    for (const [index, [name, entry]] of UNREADABLE.entries()) {
      for (const state of statesFor(index)) {
        for (const origin of shapesOf([[entry], [{ hash: TXID }, entry], [entry, { hash: TXID }]])) {
          const w = withRoute(routeBody({ status: state, origin }));
          const r = await verifyWorld(w);
          const what = `${state}, ${name}, ${origin.length} entries: ${line(r)}`;
          if (r.verdict.code !== 'NOT_VERIFIABLE') wrong.push(`verdict: ${what}`);
          if (statusOf(r, 'route') !== 'unavailable') wrong.push(`route status: ${what}`);
          if (!new RegExp(`^status ${state}; the origin hash list cannot be read in full \\(entry \\d+: `).test(actualOf(r, 'route'))) wrong.push(`route text: ${what} / ${actualOf(r, 'route')}`);
          if (!/^route record unavailable: /.test(r.verdict.reason ?? '')) wrong.push(`reason: ${what}`);
          if (dump(r).includes(MARK)) wrong.push(`the value is shown: ${what}`);
          for (const d of dirty(shownOf(r))) wrong.push(`${what}: ${d}`);
        }
      }
    }
    expect(wrong, `${wrong.length}:\n${wrong.slice(0, 15).join('\n')}`).toEqual([]);
  }, 180_000);

  it('BOTH lists broken at once, in every state: route unavailable (origin), bnb-transfer unavailable (destination), each problem in its own check', async () => {
    for (const state of STATES) {
      const r = await verifyWorld(withRoute(routeBody({ status: state, origin: [{ hash: TXID }, { hash: `${MARK}-o` }], dest: [{ hash: DEST }, 5] })));
      expect(line(r), state).toMatch(/^NOT_VERIFIABLE \[terms:pass route:unavailable .* bnb-transfer:unavailable /);
      expect(actualOf(r, 'route')).toMatch(/entry 2: a text of 8 characters that is not a transaction hash in the origin hash list/);
      expect(actualOf(r, 'route')).not.toMatch(/destination/);
      expect(actualOf(r, 'bnb-transfer')).toMatch(/entry 2: a number in the destination hash list/);
      expect(actualOf(r, 'bnb-transfer')).not.toMatch(/origin/);
      expect(dump(r)).not.toContain(MARK);
    }
  });

  it('the list itself is not a list, in every state and on both lists: the same outcome as an unreadable entry', async () => {
    for (const state of STATES) {
      for (const v of [`0x${HEX}`, 1, false, { hash: DEST }, {}]) {
        const d = await verifyWorld(withRoute({ ...routeBody({ status: state }), swapDetails: { originChainTxHashes: [{ hash: TXID }], destinationChainTxHashes: v } }));
        expect(d.verdict.code, `${state} destination ${JSON.stringify(v)}`).toBe('NOT_VERIFIABLE');
        expect(statusOf(d, 'bnb-transfer')).toBe('unavailable');
        expect(actualOf(d, 'bnb-transfer')).toMatch(/the list itself: .* in place of the destination hash list/);
        const o = await verifyWorld(withRoute({ ...routeBody({ status: state }), swapDetails: { originChainTxHashes: v, destinationChainTxHashes: [{ hash: DEST }] } }));
        expect(o.verdict.code, `${state} origin ${JSON.stringify(v)}`).toBe('NOT_VERIFIABLE');
        expect(statusOf(o, 'route')).toBe('unavailable');
        expect(actualOf(o, 'route')).toMatch(/the list itself: .* in place of the origin hash list/);
      }
    }
  });
});

describe('review 6, A4 (a) and (b): what each check says', () => {
  it('A4 (a): with one good and one unreadable destination entry the route check passes with the bare text "status SUCCESS"', async () => {
    for (const [name, entry] of UNREADABLE) {
      const r = await verifyWorld(withRoute(routeBody({ dest: [{ hash: DEST }, entry] })));
      expect(statusOf(r, 'route'), name).toBe('pass');
      expect(actualOf(r, 'route'), name).toBe(`status SUCCESS${NO_SIGNATURE}`);
    }
  });

  it('A4 (b): a destination problem AND a reader of another chain, or one whose chain id cannot be read: the list first, the chain second, as two statements, in the check and in the reason', async () => {
    for (const [chainId, chainText] of [[97, /^the BNB Chain reader reports chain id 97, not 56$/], [56n * 10n ** 30n, /^the BNB Chain reader reports chain id 56000000000000000000000000000000, not 56$/], ['56', /^the BNB Chain reader reports chain id of an unexpected shape, not 56$/], ['throw', /^the chain id of the BNB Chain reader could not be read: SIMULATED rpc failure$/]] as Array<[unknown, RegExp]>) {
      for (const state of STATES) {
        const w = withRoute(routeBody({ status: state, dest: [{ hash: DEST }, { hash: MARK }] }));
        w.chain.chainId = chainId;
        const r = await verifyWorld(w);
        const text = actualOf(r, 'bnb-transfer');
        const parts = text.split('. Separately: ');
        expect(parts, `${state} ${String(chainId)}: ${text}`).toHaveLength(2);
        expect(parts[0]).toBe('the route record lists 1 destination entry that cannot be read as a transaction hash (entry 2: a text of 6 characters that is not a transaction hash in the destination hash list); nothing is stated from a record that was only partly read');
        expect(parts[1]).toMatch(chainText);
        expect(r.verdict.code).toBe('NOT_VERIFIABLE');
        if (state !== 'FAILED') expect(r.verdict.reason).toBe(`the destination hash list of the route record cannot be read in full: ${text}`);
        // the settlement check, which has no list to speak of, names the chain problem alone
        expect(actualOf(r, 'settlement')).toMatch(/^the settlement record could not be read: the /);
        expect(actualOf(r, 'settlement')).not.toMatch(/destination entr/);
        // nothing at all was read from the reader of another chain
        expect(w.chain.calls.filter((c) => c !== 'eth_chainId')).toEqual([]);
      }
    }
  });

  it('a reader of another chain and a list WITHOUT a problem: the chain problem alone, no "Separately"', async () => {
    const w = honestWorld();
    w.chain.chainId = 97;
    const r = await verifyWorld(w);
    expect(actualOf(r, 'bnb-transfer')).toBe('the BNB Chain reader reports chain id 97, not 56');
    expect(r.verdict.reason).toBe('BNB Chain transfer not checkable: the BNB Chain reader reports chain id 97, not 56');
  });
});

describe('review 6, A4 (d): a swapDetails that is present, not null and not an object', () => {
  const NOT_OBJECTS: Array<[string, unknown]> = [['a text', `${MARK}${BOTH}`], ['the empty text', ''], ['a number', 3], ['zero', 0], ['true', true], ['false', false], ['a list', [{ originChainTxHashes: [{ hash: TXID }] }]], ['an empty list', []]];

  it.each(NOT_OBJECTS)('%s: parseStatusResponse refuses the record in every state and names the kind only', (_n, v) => {
    for (const state of STATES) {
      let thrown: unknown;
      try {
        parseStatusResponse({ ...routeBody({ status: state }), swapDetails: v });
      } catch (e) {
        thrown = e;
      }
      expect(thrown, state).toBeInstanceOf(RouteError);
      expect((thrown as RouteError).code).toBe('BAD_RESPONSE');
      expect((thrown as Error).message).toMatch(/^BAD_RESPONSE: swapDetails of the status record is .*, not an object: the record cannot be read$/);
      expect((thrown as Error).message).not.toContain(MARK);
      expect(dirty({ m: (thrown as Error).message })).toEqual([]);
    }
  });

  it.each(NOT_OBJECTS)('%s: through RouteClient.status, RouteClient.submitDeposit and verifyReceipt, in every state: route unavailable, NOT_VERIFIABLE, nothing stated', async (_n, v) => {
    for (const state of STATES) {
      const body = { ...routeBody({ status: state }), swapDetails: v };
      const c = new RouteClient({ fetch: jsonFetch(body) });
      await expect(c.status(DEPOSIT)).rejects.toThrow(/swapDetails of the status record is /);
      await expect(c.submitDeposit({ txHash: TXID, depositAddress: DEPOSIT })).rejects.toThrow(/swapDetails of the status record is /);
      const w = withRoute(body);
      const r = await verifyWorld(w);
      expect(line(r), state).toMatch(/^NOT_VERIFIABLE \[terms:pass route:unavailable /);
      expect(r.verdict.reason).toMatch(/^route record unavailable: BAD_RESPONSE: swapDetails of the status record is /);
      expect(statusOf(r, 'bnb-transfer')).toBe('unavailable');
      expect(dump(r)).not.toContain(MARK);
      // a source of another make that hands the record over directly gets the same check
      const direct = await verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(w), route: { status: async () => body as any } });
      expect(line(direct)).toBe(line(r));
    }
  });

  it('absent or null stays "nothing reported yet": a pending state is IN_PROGRESS, and SUCCESS or REFUNDED are not stated without the origin hash', async () => {
    for (const make of [(b: any) => { delete b.swapDetails; }, (b: any) => { b.swapDetails = null; }, (b: any) => { b.swapDetails = {}; }]) {
      for (const state of STATES) {
        const body = routeBody({ status: state });
        make(body);
        const r = await verifyWorld(withRoute(body));
        const want = ['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'INCOMPLETE_DEPOSIT', 'PROCESSING'].includes(state) ? 'IN_PROGRESS' : 'NOT_VERIFIABLE';
        expect(r.verdict.code, `${state}: ${line(r)}`).toBe(want);
      }
    }
  });
});

describe('review 6, A3/A4: the honest record is untouched', () => {
  it('parseStatusResponse changes nothing in what it is given, and hands the two lists out exactly as they came', () => {
    const body = routeBody({ origin: [{ hash: TXID, explorerUrl: 'https://example.invalid/a', extra: { deep: [1, 2] } }], dest: [{ hash: DEST, explorerUrl: '' }, { hash: ` ${DEST.toUpperCase()} ` }] });
    const frozen = JSON.stringify(body);
    const parsed = parseStatusResponse(body);
    expect(JSON.stringify(body)).toBe(frozen);
    expect(parsed.swapDetails.originChainTxHashes).toBe(body.swapDetails.originChainTxHashes);
    expect(parsed.swapDetails.destinationChainTxHashes).toBe(body.swapDetails.destinationChainTxHashes);
    expect(JSON.stringify(parsed)).toBe(frozen);
  });

  it('the honest SIMULATED record gives PAID_ON_TIME_SHIELDED with no flags and no reason; verifyReceipt does not change the record it is handed', async () => {
    const w = honestWorld();
    const body = routeBody();
    const frozen = JSON.stringify(body);
    const r = await verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...sourcesOf(w), route: { status: async () => body as any } });
    expect(line(r)).toBe('PAID_ON_TIME_SHIELDED [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass] {}');
    expect(JSON.stringify(body)).toBe(frozen);
    expect(actualOf(r, 'route')).toBe(`status SUCCESS${NO_SIGNATURE}`);
  });

  it('unusual but readable spellings of honest hashes are paid: upper case, no 0x, white space around, the same hash twice (destination); upper case and 0x (origin)', async () => {
    const dest = [{ hash: `  ${DEST.slice(2).toUpperCase()}\n` }, { hash: DEST }, { hash: `0X${DEST.slice(2)}` }];
    const r = await verifyWorld(withRoute(routeBody({ dest, origin: [{ hash: `0x${TXID.toUpperCase()}` }] })));
    expect(line(r)).toBe('PAID_ON_TIME_SHIELDED [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass] {}');
  });

  it('no part of an unreadable entry reaches the long-run check either: 81 characters of a hostile hash text are nowhere', async () => {
    const r = await verifyWorld(withRoute(routeBody({ dest: [{ hash: DEST }, { hash: LONG }], origin: [{ hash: TXID }, { hash: CTRL }] })));
    for (const t of [actualOf(r, 'route'), actualOf(r, 'bnb-transfer'), r.verdict.reason ?? '']) expect(longestRun(t)).toBeLessThan(8);
    expect(dirty(shownOf(r))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// DECISION left to the orchestrator by the engineer, pinned here as it is today so that a change is noticed.
describe('review 6, SPEC draft 6: an origin id is compared as the route sent it; one that is the id of this receipt only AFTER trimming is no match', () => {
  it('readRouteHashes hands out the trimmed id (so a page that compares it with its own id finds it), but verifyReceipt does not count the entry: SUCCESS and REFUNDED give NOT_VERIFIABLE', async () => {
    const spaced = ` ${TXID}\n`;
    expect(readRouteHashes([{ hash: spaced }], 'origin')).toEqual({ hashes: [TXID], positions: [1], problems: [] });
    const success = await verifyWorld(withRoute(routeBody({ origin: [{ hash: spaced }] })));
    expect(line(success)).toBe('NOT_VERIFIABLE [terms:pass route:fail zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass] {} reason: route record does not match the terms or the deposit address: origin hashes do not contain the Zcash transaction id');
    const refunded = await verifyWorld(withRoute(routeBody({ status: 'REFUNDED', origin: [{ hash: spaced }] })));
    expect(refunded.verdict.code).toBe('NOT_VERIFIABLE');
    // the same spelling on the DESTINATION list is read and used (the payment above would be paid with it)
    const dest = await verifyWorld(withRoute(routeBody({ dest: [{ hash: ` ${DEST}\n` }] })));
    expect(dest.verdict.code).toBe('PAID_ON_TIME_SHIELDED');
  });
});
