// Review 5, the hash-list rule of SPEC draft 4 (section 7, row route; R4-F2): the two hash lists of a route record are
// never filtered; a list that is no list, or an entry that is no object with a text hash, makes the check that uses the
// list unavailable, and the text names the position and the kind of value, never the value.
// EVERYTHING HERE IS SIMULATED (test/review4/sim.ts): the record is served as an HTTP answer to the library's own
// RouteClient, and, for values JSON cannot carry, handed to verifyReceipt directly. No network.
// A test here passes while the rule holds. Behaviour that the SPEC does not decide is under "CHARACTERISATION".
import { describe, expect, it } from 'vitest';
import { RouteClient, parseStatusResponse, readRouteHashes } from '../../src/route.js';
import { verifyReceipt, type VerifyResult } from '../../src/verify.js';
import { DEPOSIT, DEST, TERMS, TXID, actualOf, honestWorld, jsonFetch, line, routeBody, sourcesOf, statusOf, type World } from '../review4/sim.js';

/** A text that must never appear in anything the library hands out. */
const MARK = 'R5-MARK-4d8b1c';
const STATES = ['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'INCOMPLETE_DEPOSIT', 'PROCESSING', 'SUCCESS', 'REFUNDED', 'FAILED'] as const;
type State = (typeof STATES)[number];
const dump = (r: VerifyResult): string => JSON.stringify(r, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

/** Through the library's RouteClient: the body is JSON on the wire. */
const viaClient = async (body: unknown, change?: (w: World) => void): Promise<{ r: VerifyResult; w: World }> => {
  const w = honestWorld();
  w.route.body = body;
  change?.(w);
  return { r: await verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }, sourcesOf(w)), w };
};
/** Directly: the route source hands the object over as it is (it can hold what JSON cannot). */
const direct = async (body: unknown, change?: (w: World) => void): Promise<{ r: VerifyResult; w: World }> => {
  const w = honestWorld();
  change?.(w);
  const s = sourcesOf(w);
  return { r: await verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }, { ...s, route: { status: async () => body as never } }), w };
};

// Entries that are no object with a text hash. Each carries MARK somewhere a careless text would print it.
const BAD_ENTRIES_JSON: Array<[string, unknown]> = [
  ['a bare text', MARK],
  ['a bare hash as text', DEST],
  ['null', null],
  ['a number', 4_815_162_342],
  ['zero', 0],
  ['false', false],
  ['a list', [{ hash: DEST }, MARK]],
  ['an empty object', {}],
  ['an object with the hash under another key', { txHash: DEST, note: MARK }],
  ['an object with a capital Hash', { Hash: DEST, [MARK]: 1 }],
  ['a hash that is a number', { hash: 12345, explorerUrl: MARK }],
  ['a hash that is null', { hash: null, explorerUrl: MARK }],
  ['a hash that is a list', { hash: [DEST, MARK] }],
  ['a hash that is an object', { hash: { hash: DEST, [MARK]: MARK } }],
  ['a hash that is true', { hash: true }],
];
const NOT_LISTS_JSON: Array<[string, unknown]> = [
  ['a text', `${DEST} ${MARK}`],
  ['a number', 7],
  ['zero', 0],
  ['false', false],
  ['true', true],
  ['an object', { 0: { hash: DEST }, length: 1, [MARK]: MARK }],
  ['an entry in place of the list', { hash: DEST, explorerUrl: MARK }],
];

describe('review 5, R4-F2: the route record through the library RouteClient (SIMULATED HTTP answer)', () => {
  it('RouteClient.status and submitDeposit hand the two lists out exactly as sent', async () => {
    const odd = [{ hash: DEST }, MARK, null, 7, { hash: 7 }, [], {}, { hash: '' }];
    const body = routeBody({ origin: odd, dest: `${MARK}` });
    const client = new RouteClient({ fetch: jsonFetch(body) });
    for (const got of [await client.status(DEPOSIT), await client.submitDeposit({ txHash: TXID, depositAddress: DEPOSIT })]) {
      expect(got.swapDetails.originChainTxHashes).toEqual(odd);
      expect(got.swapDetails.destinationChainTxHashes).toBe(MARK);
      // parsing the parsed record again changes nothing (verifyReceipt parses what the source hands over)
      expect(parseStatusResponse(got).swapDetails).toEqual(got.swapDetails);
    }
  });

  it('the honest record is untouched: every route state gives what it gave before', async () => {
    const want: Record<State, string> = { PENDING_DEPOSIT: 'IN_PROGRESS', KNOWN_DEPOSIT_TX: 'IN_PROGRESS', INCOMPLETE_DEPOSIT: 'IN_PROGRESS', PROCESSING: 'IN_PROGRESS', SUCCESS: 'PAID_ON_TIME_SHIELDED', REFUNDED: 'REFUNDED', FAILED: 'NOT_VERIFIABLE' };
    for (const status of STATES) {
      const { r } = await viaClient(routeBody({ status }));
      expect(r.verdict.code, `${status}: ${line(r)}`).toBe(want[status]);
      expect(r.verdict.flags).toEqual([]);
    }
    // the honest paid receipt: six passing checks and the two hashes read once each
    const { r, w } = await viaClient(routeBody());
    expect(r.checks.map((c) => c.status)).toEqual(['pass', 'pass', 'pass', 'pass', 'pass', 'pass']);
    expect(w.chain.calls.filter((c) => c.startsWith('receipt'))).toEqual([`receipt ${DEST}`]);
    // lists that the route has not reported yet (absent, null, empty) are no problem in a state that needs none
    for (const lists of [{ origin: [], dest: [] }, { origin: null, dest: null }]) {
      const body = routeBody({ status: 'PROCESSING' });
      body.swapDetails.originChainTxHashes = lists.origin;
      body.swapDetails.destinationChainTxHashes = lists.dest;
      expect((await viaClient(body)).r.verdict.code).toBe('IN_PROGRESS');
    }
    const absent = routeBody({ status: 'KNOWN_DEPOSIT_TX' });
    delete absent.swapDetails.originChainTxHashes;
    delete absent.swapDetails.destinationChainTxHashes;
    expect((await viaClient(absent)).r.verdict.code).toBe('IN_PROGRESS');
  });

  it('an unreadable entry in the ORIGIN list: the route check is unavailable and nothing is stated, in every route state and at every position', async () => {
    for (const status of STATES) {
      for (const [name, bad] of BAD_ENTRIES_JSON) {
        for (const origin of [[{ hash: TXID }, bad], [bad, { hash: TXID }], [bad], [{ hash: TXID }, { hash: TXID }, bad, { hash: TXID }]]) {
          const { r, w } = await viaClient(routeBody({ status, origin }));
          const what = `${status}, ${name}: ${line(r)}`;
          expect(statusOf(r, 'route'), what).toBe('unavailable');
          expect(r.verdict.code, what).toBe('NOT_VERIFIABLE');
          expect(r.verdict.flags, what).toEqual([]);
          expect(actualOf(r, 'route'), what).toMatch(new RegExp(`the origin hash list cannot be read in full \\(entry ${origin.indexOf(bad) + 1}: `));
          expect(r.verdict.reason, what).toMatch(/^route record unavailable: /);
          expect(dump(r), what).not.toContain(MARK);
          expect(w.requests.filter((u) => u.includes('/v0/status')), what).toHaveLength(1);
        }
      }
    }
  }, 60_000);

  it('an unreadable entry in the DESTINATION list: bnb-transfer is unavailable, no transaction is read and nothing is stated, in every route state', async () => {
    for (const status of STATES) {
      for (const [name, bad] of BAD_ENTRIES_JSON) {
        for (const dest of [[{ hash: DEST }, bad], [bad, { hash: DEST }], [bad], [{ hash: DEST }, { hash: DEST }, bad]]) {
          const { r, w } = await viaClient(routeBody({ status, dest }));
          const what = `${status}, ${name}: ${line(r)}`;
          expect(statusOf(r, 'bnb-transfer'), what).toBe('unavailable');
          expect(r.verdict.code, what).toBe('NOT_VERIFIABLE');
          expect(r.verdict.flags, what).toEqual([]);
          expect(actualOf(r, 'bnb-transfer'), what).toMatch(new RegExp(`cannot be read as a transaction hash \\(entry ${dest.indexOf(bad) + 1}: `));
          expect(dump(r), what).not.toContain(MARK);
          // nothing is read from a record that was only partly read
          expect(w.chain.calls.filter((c) => c.startsWith('receipt')), what).toEqual([]);
        }
      }
    }
  }, 60_000);

  it('a list that is no list, in the origin, in the destination and in both: the same', async () => {
    for (const status of STATES) {
      for (const [name, value] of NOT_LISTS_JSON) {
        const o = (await viaClient(routeBody({ status, origin: value as never }))).r;
        expect(statusOf(o, 'route'), `${status} origin ${name}: ${line(o)}`).toBe('unavailable');
        expect(o.verdict.code).toBe('NOT_VERIFIABLE');
        expect(actualOf(o, 'route')).toMatch(/the origin hash list cannot be read in full \(the list itself: /);
        expect(dump(o)).not.toContain(MARK);

        const d = (await viaClient(routeBody({ status, dest: value }))).r;
        expect(statusOf(d, 'bnb-transfer'), `${status} destination ${name}: ${line(d)}`).toBe('unavailable');
        expect(d.verdict.code).toBe('NOT_VERIFIABLE');
        expect(actualOf(d, 'bnb-transfer')).toMatch(/\(the list itself: /);
        expect(dump(d)).not.toContain(MARK);

        const both = (await viaClient(routeBody({ status, origin: value as never, dest: value }))).r;
        expect([statusOf(both, 'route'), statusOf(both, 'bnb-transfer')], `${status} both ${name}: ${line(both)}`).toEqual(['unavailable', 'unavailable']);
        expect(both.verdict.code).toBe('NOT_VERIFIABLE');
        expect(dump(both)).not.toContain(MARK);
      }
    }
  });

  it('unreadable entries in BOTH lists, and duplicates next to them: both checks are unavailable, both are named, nothing is stated', async () => {
    for (const status of STATES) {
      const { r, w } = await viaClient(routeBody({ status, origin: [{ hash: TXID }, { hash: TXID }, MARK], dest: [{ hash: DEST }, { hash: DEST.toUpperCase().replace('0X', '0x') }, { hash: DEST.slice(2) }, null, { hash: 5 }] }));
      const what = `${status}: ${line(r)}`;
      expect([statusOf(r, 'route'), statusOf(r, 'bnb-transfer')], what).toEqual(['unavailable', 'unavailable']);
      expect(r.verdict.code, what).toBe('NOT_VERIFIABLE');
      expect(actualOf(r, 'route')).toMatch(/entry 3: a text of \d+ characters in the origin hash list/);
      expect(actualOf(r, 'bnb-transfer')).toMatch(/lists 2 destination entries that cannot be read as a transaction hash \(entry 4: null in the destination hash list; entry 5: an object without a text hash in the destination hash list\)/);
      expect(w.chain.calls.filter((c) => c.startsWith('receipt'))).toEqual([]);
      expect(dump(r)).not.toContain(MARK);
    }
    // duplicates alone are no problem: three spellings of the one hash are one transaction, read once
    const { r, w } = await viaClient(routeBody({ dest: [{ hash: DEST }, { hash: DEST.slice(2).toUpperCase() }, { hash: ` ${DEST}\n` }], origin: [{ hash: TXID }, { hash: TXID }] }));
    expect(r.verdict, line(r)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED', flags: [] });
    expect(w.chain.calls.filter((c) => c.startsWith('receipt'))).toEqual([`receipt ${DEST}`]);
  });

  it('the case of the finding: half the amount read and an entry that cannot be read is never "partially paid" or "paid"', async () => {
    const half = (w: World): void => void (w.chain.txs[DEST]!.transfers = [{ value: TERMS.amount / 2n }]);
    for (const bad of [null, { hash: 12345 }, 'pending', {}, [DEST]]) {
      const { r } = await viaClient(routeBody({ dest: [{ hash: DEST }, bad] }), half);
      expect(r.verdict.code, `${JSON.stringify(bad)}: ${line(r)}`).toBe('NOT_VERIFIABLE');
    }
    // the readable record with half the amount is the honest "partially paid"
    const { r } = await viaClient(routeBody(), (w) => {
      half(w);
      w.chain.settles = [];
    });
    expect(r.verdict.code, line(r)).toBe('PARTIALLY_PAID');
  });

  it('many unreadable entries: the text names five and counts the rest, and stays short', async () => {
    const dest = Array.from({ length: 5000 }, (_x, i) => (i === 17 ? { hash: DEST } : `${MARK}-${i}`));
    const { r, w } = await viaClient(routeBody({ dest, origin: Array.from({ length: 3000 }, () => 9) as never }));
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(actualOf(r, 'route')).toMatch(/\(entry 1: a number in the origin hash list; entry 2: .*; entry 5: a number in the origin hash list; and 2995 more\)/);
    expect(actualOf(r, 'route').length).toBeLessThan(500);
    const { r: d } = await viaClient(routeBody({ dest }));
    expect(actualOf(d, 'bnb-transfer')).toMatch(/lists 4999 destination entries that cannot be read as a transaction hash \(entry 1: .*; and 4994 more\)/);
    expect(actualOf(d, 'bnb-transfer').length).toBeLessThan(700);
    expect(d.verdict.reason!.length).toBeLessThan(800);
    expect(dump(d)).not.toContain(MARK);
    expect(w.chain.calls.filter((c) => c.startsWith('receipt'))).toEqual([]);
  });
});

describe('review 5, R4-F2: the route record handed to verifyReceipt directly (values JSON cannot carry; SIMULATED)', () => {
  const throwing = new Proxy({}, { get: () => { throw new Error(MARK); }, has: () => { throw new Error(MARK); }, ownKeys: () => { throw new Error(MARK); } });
  const EXOTIC: Array<[string, unknown]> = [
    ['undefined', undefined],
    ['a bigint', 123n],
    ['a symbol', Symbol(MARK)],
    ['a function', () => MARK],
    ['a Date', new Date(0)],
    ['a Map', new Map([[MARK, MARK]])],
    ['a String object', new String(DEST)],
    ['a hash that is a String object', { hash: new String(DEST) }],
    ['a hash that is a function', { hash: () => DEST }],
    ['a hash that is a bigint', { hash: BigInt(DEST) }],
  ];
  it('exotic entries are named by kind, in both lists; verifyReceipt neither throws nor prints them', async () => {
    for (const [name, bad] of EXOTIC) {
      const o = (await direct(routeBody({ origin: [{ hash: TXID }, bad] }))).r;
      expect([statusOf(o, 'route'), o.verdict.code], `origin ${name}: ${line(o)}`).toEqual(['unavailable', 'NOT_VERIFIABLE']);
      const d = (await direct(routeBody({ dest: [{ hash: DEST }, bad] }))).r;
      expect([statusOf(d, 'bnb-transfer'), d.verdict.code], `destination ${name}: ${line(d)}`).toEqual(['unavailable', 'NOT_VERIFIABLE']);
      for (const r of [o, d]) expect(dump(r)).not.toContain(MARK);
    }
    // a hole in a list is an entry that is not there
    const holed: unknown[] = [];
    holed[1] = { hash: DEST };
    const hole = (await direct(routeBody({ dest: holed }))).r;
    expect(actualOf(hole, 'bnb-transfer')).toMatch(/entry 1: nothing in the destination hash list/);
    expect(hole.verdict.code).toBe('NOT_VERIFIABLE');
  });
  it('an entry that throws when it is looked at stops the verification without a verdict of fact and without a throw', async () => {
    for (const body of [routeBody({ dest: [{ hash: DEST }, throwing] }), routeBody({ origin: [throwing] })]) {
      const { r } = await direct(body);
      expect(r.verdict.code, line(r)).toBe('NOT_VERIFIABLE');
      expect(r.verdict.flags).toEqual([]);
    }
  });
  it('the same record gives the same result through the RouteClient and directly', async () => {
    for (const status of STATES) {
      for (const [, bad] of BAD_ENTRIES_JSON) {
        const body = routeBody({ status, origin: [{ hash: TXID }, bad], dest: [bad, { hash: DEST }] });
        const a = (await viaClient(body)).r;
        const b = (await direct(structuredClone(body))).r;
        expect(dump(b)).toBe(dump(a));
      }
    }
  });
  it('readRouteHashes: no problem text carries a value, a key or a part of one, whatever is put in the list', () => {
    const values: unknown[] = [...BAD_ENTRIES_JSON.map((x) => x[1]), ...NOT_LISTS_JSON.map((x) => x[1]), ...EXOTIC.map((x) => x[1])];
    for (const list of ['origin', 'destination'] as const) {
      for (const v of values) {
        const texts = [...readRouteHashes([v], list).problems, ...readRouteHashes(v, list).problems, ...readRouteHashes([{ hash: DEST }, v, { hash: DEST }], list).problems];
        for (const text of texts) {
          expect(text).not.toContain(MARK);
          expect(text).not.toContain(DEST.slice(2, 12));
          expect(text).not.toContain('4815162342');
          // the whole vocabulary of a problem text: the list, a position, a kind
          expect(text).toMatch(new RegExp(`^(the list itself: (a text of \\d+ characters|a number|a truth value|an object|a value of type (bigint|symbol|function)) in place of the ${list} hash list|entry \\d+: (null|nothing|a text of \\d+ characters|a number|a truth value|a list|an object without a text hash|a value of type (bigint|symbol|function)) in the ${list} hash list)$`));
        }
      }
      // every entry is accounted for: a hash or a problem, in order
      // Draft 5 (R5-F2): only a text of 64 hexadecimal digits is a hash
      const [a, b, c] = ['a', 'b', 'c'].map((x) => x.repeat(64));
      const mixed = [{ hash: a }, 1, { hash: b }, null, {}, { hash: c }];
      const got = readRouteHashes(mixed, list);
      expect(got.hashes).toEqual([a, b, c]);
      expect(got.positions).toEqual([1, 3, 6]);
      expect(got.problems.map((p) => Number(/^entry (\d+)/.exec(p)![1]))).toEqual([2, 4, 5]);
      expect(got.hashes.length + got.problems.length).toBe(mixed.length);
    }
  });
});

// Draft 5: the five tests below were the "R4-F2 CHARACTERISATION" of what SPEC draft 4 did not decide. SPEC draft 5
// (sections 7 and 14, docs/core-feedback-4.md items A3 and A4) decides each point, so each test now states the rule.
// The describe keeps its name so that the history of the file can be followed.
describe('review 5, R4-F2 CHARACTERISATION: what the SPEC does not decide (SIMULATED)', () => {
  // Draft 5 (A4 c, settled by A3 / R5-F2): was "CHARACTERISATION: a destination hash that is a TEXT but no transaction
  // hash: the verdict follows the route state, unlike an entry that is no text" (IN_PROGRESS in the four pending
  // states, REFUNDED under REFUNDED). Both kinds of unreadable entry now give NOT_VERIFIABLE in every route state.
  it('Draft 5: a destination hash that is a TEXT but no transaction hash gives NOT_VERIFIABLE in every route state, like an entry that is no text', async () => {
    const byState: Record<string, string> = {};
    for (const status of STATES) {
      const { r, w } = await viaClient(routeBody({ status, dest: [{ hash: DEST }, { hash: 'pending' }] }));
      byState[status] = r.verdict.code;
      expect(statusOf(r, 'bnb-transfer'), status).toBe('unavailable');
      expect(actualOf(r, 'bnb-transfer'), status).toMatch(/\(entry 2: a text of 7 characters that is not a transaction hash in the destination hash list\)/);
      expect(r.verdict.flags, status).toEqual([]);
      expect(w.chain.calls.filter((c) => c.startsWith('receipt')), status).toEqual([]);
    }
    expect(byState).toEqual({ PENDING_DEPOSIT: 'NOT_VERIFIABLE', KNOWN_DEPOSIT_TX: 'NOT_VERIFIABLE', INCOMPLETE_DEPOSIT: 'NOT_VERIFIABLE', PROCESSING: 'NOT_VERIFIABLE', SUCCESS: 'NOT_VERIFIABLE', REFUNDED: 'NOT_VERIFIABLE', FAILED: 'NOT_VERIFIABLE' });
    // the same place holding a NUMBER gives NOT_VERIFIABLE in every state as well (the shape rule of draft 4)
    for (const status of STATES) expect((await viaClient(routeBody({ status, dest: [{ hash: DEST }, { hash: 404 }] }))).r.verdict.code, status).toBe('NOT_VERIFIABLE');
    // a long text is not shown at all: the check names its length, and stays short
    const { r } = await viaClient(routeBody({ dest: [{ hash: DEST }, { hash: `${MARK}${'Z'.repeat(5000)}` }] }));
    expect(actualOf(r, 'bnb-transfer')).toMatch(new RegExp(`entry 2: a text of ${MARK.length + 5000} characters that is not a transaction hash`));
    expect(actualOf(r, 'bnb-transfer').length).toBeLessThan(330);
    expect(dump(r)).not.toContain(MARK);
    expect(dump(r)).not.toContain('ZZZZ');
  });
  // Draft 5 (A3 / R5-F2): was "CHARACTERISATION: an origin entry whose hash is a text but no transaction id is not a
  // problem of the list; the record then simply does not list the transaction" (PAID_ON_TIME_SHIELDED next to the right
  // id). An entry can be read only when its hash is a text of 64 hexadecimal digits; every other entry is a problem of
  // the list, and a problem in the origin list makes the route check unavailable in every route state.
  it('Draft 5: an origin entry whose hash is a text but no transaction hash is a problem of the list: route unavailable and NOT_VERIFIABLE in every route state', async () => {
    for (const status of STATES) {
      const { r } = await viaClient(routeBody({ status, origin: [{ hash: MARK }, { hash: `0x${TXID.toUpperCase()}` }] }));
      const what = `${status}: ${line(r)}`;
      expect(statusOf(r, 'route'), what).toBe('unavailable');
      expect(r.verdict.code, what).toBe('NOT_VERIFIABLE');
      expect(r.verdict.flags, what).toEqual([]);
      expect(actualOf(r, 'route'), what).toMatch(new RegExp(`the origin hash list cannot be read in full \\(entry 1: a text of ${MARK.length} characters that is not a transaction hash in the origin hash list\\)`));
      expect(dump(r), what).not.toContain(MARK);
    }
    // an entry that IS a transaction hash, only not the one of this receipt, is no problem of the list: the record then
    // simply does not list the transaction (also when the id only differs by a space in front: it is compared as sent)
    const without = (await viaClient(routeBody({ origin: [{ hash: 'ee'.repeat(32) }, { hash: ` ${TXID}` }] }))).r;
    expect(without.verdict, line(without)).toMatchObject({ code: 'NOT_VERIFIABLE', reason: 'route record does not match the terms or the deposit address: origin hashes do not contain the Zcash transaction id' });
    const withIt = (await viaClient(routeBody({ origin: [{ hash: 'ee'.repeat(32) }, { hash: `0x${TXID.toUpperCase()}` }] }))).r;
    expect(withIt.verdict.code, line(withIt)).toBe('PAID_ON_TIME_SHIELDED');
  });
  // Draft 5 (A4 d): was "CHARACTERISATION: swapDetails that is no object reads as "no list reported yet": an in-progress
  // state stays IN_PROGRESS, SUCCESS and REFUNDED are not stated". A swapDetails that is present, not null and not an
  // object is a shape problem: route unavailable, NOT_VERIFIABLE. Absent or null stays "nothing reported yet".
  it('Draft 5: swapDetails that is present, not null and not an object is a problem of the record: route unavailable and NOT_VERIFIABLE in every route state; null and absent stay "nothing reported yet"', async () => {
    for (const status of STATES) {
      for (const sd of [`${MARK} text`, 5, 0, true, false, [{ hash: TXID }], []]) {
        const body = routeBody({ status });
        body.swapDetails = sd;
        const { r } = await viaClient(body);
        const what = `${status}, swapDetails ${JSON.stringify(sd)}: ${line(r)}`;
        expect(statusOf(r, 'route'), what).toBe('unavailable');
        expect(r.verdict.code, what).toBe('NOT_VERIFIABLE');
        expect(r.verdict.flags, what).toEqual([]);
        expect(actualOf(r, 'route'), what).toMatch(/swapDetails of the status record is .*, not an object/);
        expect(dump(r), what).not.toContain(MARK);
      }
    }
    // null and absent: nothing reported yet. A pending state stays IN_PROGRESS; SUCCESS and REFUNDED are not stated,
    // because the record then lists no origin hash.
    const seen: Record<string, string[]> = {};
    for (const status of STATES) {
      seen[status] = [];
      for (const how of ['null', 'absent'] as const) {
        const body = routeBody({ status });
        if (how === 'null') body.swapDetails = null;
        else delete body.swapDetails;
        seen[status]!.push((await viaClient(body)).r.verdict.code);
      }
    }
    for (const status of ['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'INCOMPLETE_DEPOSIT', 'PROCESSING']) expect(seen[status], status).toEqual(['IN_PROGRESS', 'IN_PROGRESS']);
    for (const status of ['SUCCESS', 'REFUNDED', 'FAILED']) expect(seen[status], status).toEqual(['NOT_VERIFIABLE', 'NOT_VERIFIABLE']);
  });
  // Draft 5 (A4 b): was "CHARACTERISATION: with a broken destination list and a reader of another chain, bnb-transfer
  // names the chain and not the entry" (the reason read "... cannot be read in full: the BNB Chain reader reports chain
  // id 97, not 56"). The list problem is named first and the chain problem second, as two statements.
  it('Draft 5: with a broken destination list and a reader of another chain, the list problem is named first and the chain problem second, as two statements', async () => {
    const { r, w } = await viaClient(routeBody({ dest: [{ hash: DEST }, 5] }), (x) => void (x.chain.chainId = 97));
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(statusOf(r, 'bnb-transfer')).toBe('unavailable');
    const list = 'the route record lists 1 destination entry that cannot be read as a transaction hash (entry 2: a number in the destination hash list); nothing is stated from a record that was only partly read';
    const chain = 'the BNB Chain reader reports chain id 97, not 56';
    expect(actualOf(r, 'bnb-transfer')).toBe(`${list}. Separately: ${chain}`);
    expect(r.verdict.reason).toBe(`the destination hash list of the route record cannot be read in full: ${list}. Separately: ${chain}`);
    expect(r.verdict.reason!.indexOf('entry 2')).toBeLessThan(r.verdict.reason!.indexOf('chain id 97'));
    expect(w.chain.calls.filter((c) => c.startsWith('receipt'))).toEqual([]);
    // Draft 5 (A4 a): while the route check passes it carries no text about destination entries that cannot be read
    const a = (await viaClient(routeBody({ dest: [{ hash: DEST }, 5] }))).r;
    expect([statusOf(a, 'route'), actualOf(a, 'route')]).toEqual(['pass', 'status SUCCESS']);
    // and when no destination entry can be read at all, it does not pass
    const none = (await viaClient(routeBody({ dest: [5] }))).r;
    expect(statusOf(none, 'route')).not.toBe('pass');
    expect(actualOf(none, 'route')).not.toMatch(/entr(y|ies)|cannot be read/);
    expect([statusOf(none, 'bnb-transfer'), none.verdict.code]).toEqual(['unavailable', 'NOT_VERIFIABLE']);
  });
  // Draft 5 (A3, second rule / R5-F2): was "CHARACTERISATION: other fields of a record that does not match are printed
  // whole, also next to an unreadable origin list". Every value of a remote answer that is placed into a text goes
  // through one function: at most 80 characters, then an ellipsis and the full length; control, zero-width and
  // direction characters are written as \uXXXX.
  it('Draft 5: other fields of a record that does not match are cut to 80 characters with their full length, also next to an unreadable origin list', async () => {
    const long = `${MARK}-`.repeat(300);
    const { r } = await viaClient(routeBody({ origin: [{ hash: TXID }, 5], request: { recipient: long }, quote: { depositAddress: long } }));
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    const cut = `${long.slice(0, 80)}… (${long.length} characters)`;
    expect(actualOf(r, 'route')).toContain(`also: the record is for deposit address ${cut}, not for this one`);
    expect(actualOf(r, 'route')).toContain(`recipient ${cut} is not the invoice address`);
    expect(actualOf(r, 'route')).not.toContain(long.slice(0, 81));
    expect(actualOf(r, 'route').length).toBeLessThan(600);
    expect(r.verdict.reason!.length).toBeLessThan(700);
    // a direction-control character, a zero-width space and a line break chosen by the route are written out, not printed
    const odd = (await viaClient(routeBody({ request: { swapType: `EXACT\u202E_OUTPUT\u200B\n<b>` } }))).r;
    expect(actualOf(odd, 'route')).toBe('status SUCCESS; swap type EXACT\\u202E_OUTPUT\\u200B\\u000A<b> is not EXACT_OUTPUT');
    expect(`${dump(odd)}`).not.toMatch(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u2028\u2029]/);
  });
});
