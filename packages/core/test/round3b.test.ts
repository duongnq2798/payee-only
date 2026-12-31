// Round 3b: the rules SPEC draft 5 adds or changes (items A2 to A5), and the range
// rules behind the Blockchair tests of item A1.
// One test (or more) per rule; each fails when its rule is switched off (the mutation check of this round).
// Everything here is SIMULATED (fake sources, ./fake-chain.ts, ./review/harness.ts) or SYNTHETIC (the route fixture)
// except the recorded answers of the Zcash sources in ./fixtures, which are public data recorded earlier. No network.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as entry from '../src/index.js';
import { chainIdProblem, readSettlementRecord, type BnbReader } from '../src/bnb.js';
import { BLOCKCHAIR_ZCASH_ADDRESS_URL, ZECBLOCK_API_URL } from '../src/constants.js';
import { REMOTE_TEXT_MAX, RouteError, remoteText } from '../src/errors.js';
import { assessRefundAddress, blockchairAddressSource, zecblockAddressSource, ZCASH_INDEX_HEIGHT_FLOOR } from '../src/linkability.js';
import { buildQuoteRequest, parseStatusResponse, QuoteValidationError, readRouteHashes, RouteClient, validateQuoteResponse, type QuoteContext, type StatusResponse } from '../src/route.js';
import type { VerifyResult, VerifySources } from './two-nodes.js';
import { NO_SIGNATURE } from './two-nodes.js';
import { blockchairSource, SourceError, type ZcashSource } from '../src/zcash/sources.js';
import { fakeChain, type FakeChainOptions } from './fake-chain.js';
import { DEPOSIT, FACTORY, PAYEE, PIN, REFUND, sampleTerms, SYN_AMOUNT_IN, SYN_NOW, TXID } from './helpers.js';
import { DEST, EXPIRY, ID, RH, VAULT, line, routeRec, run, sources, st, terms, zinfo, zsrc } from './review/harness.js';

const read = (p: string): any => JSON.parse(readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8'));
const actual = (r: VerifyResult, id: string): string => r.checks.find((c) => c.id === id)!.actual;
const A = terms.amount;
const STATES = ['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'INCOMPLETE_DEPOSIT', 'PROCESSING', 'SUCCESS', 'REFUNDED', 'FAILED'] as const;
const chainOf = (o: Partial<FakeChainOptions> = {}): BnbReader =>
  fakeChain({ factory: FACTORY, invoiceId: ID, vault: VAULT, token: terms.token, payee: PAYEE, amountDue: A, expiry: terms.expiry, refHash: RH, defaultTime: EXPIRY - 3600, tx: {}, settlements: [{}], ...o });
const withBnb = (bnb: BnbReader, over: Partial<VerifySources> = {}): VerifySources => ({ ...sources(), bnb, ...over });
const withLists = (status: StatusResponse['status'], lists: { origin?: unknown; dest?: unknown }): StatusResponse => {
  const r = routeRec({ status }) as unknown as { swapDetails: Record<string, unknown> };
  if ('origin' in lists) r.swapDetails.originChainTxHashes = lists.origin;
  if ('dest' in lists) r.swapDetails.destinationChainTxHashes = lists.dest;
  return r as unknown as StatusResponse;
};

// A value a remote party might choose: a direction override, a zero-width space, a line break, markup, and a long tail.
const TAIL = 'TAIL-NEVER-SHOWN';
const HOSTILE = `evil\u202E\u200B\n<script>${'Q'.repeat(300)}${TAIL}`;
const HOSTILE_CUT = `evil\\u202E\\u200B\\u000A<script>${'Q'.repeat(65)}… (${HOSTILE.length} characters)`;
// The same for the text of an error (only the first line of an error text is used, so this one has no line feed).
const HOSTILE_LINE = `evil\u202E\u200B\r<script>${'Q'.repeat(300)}${TAIL}`;
const HOSTILE_LINE_CUT = `evil\\u202E\\u200B\\u000D<script>${'Q'.repeat(65)}… (${HOSTILE_LINE.length} characters)`;
/** Every character remoteText writes out. */
const WRITTEN_OUT = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff\u2028\u2029]/;
const textsOf = (v: unknown, out: string[] = []): string[] => {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) textsOf(x, out);
  else if (typeof v === 'object' && v !== null) for (const x of Object.values(v)) textsOf(x, out);
  return out;
};
/** No text anywhere in `v` carries a character that must be written out, or the tail of the long value. */
const expectClean = (v: unknown, what = ''): void => {
  for (const t of textsOf(v)) {
    expect(WRITTEN_OUT.test(t), `${what}: ${JSON.stringify(t).slice(0, 200)}`).toBe(false);
    expect(t.includes(TAIL), `${what}: ${JSON.stringify(t).slice(0, 200)}`).toBe(false);
  }
};

// ---------------------------------------------------------------------------------------------------------------
describe('R5-F2, second rule: remoteText, the ONE function for a value of a remote answer in a text', () => {
  it('is exported from the package entry, with its limit', () => {
    expect(entry.remoteText).toBe(remoteText);
    expect(entry.REMOTE_TEXT_MAX).toBe(80);
    expect(REMOTE_TEXT_MAX).toBe(80);
    // the two internal helpers are not part of the package
    expect('own' in entry).toBe(false);
    expect('errorText' in entry).toBe(false);
  });
  it('a short value without special characters comes back unchanged', () => {
    for (const s of ['', 'SUCCESS', DEPOSIT, '<b>bold</b> & "quoted"', 'x'.repeat(80), 'Tiếng Việt, 日本語, emoji-free']) expect(remoteText(s)).toBe(s);
  });
  it('shows at most 80 characters, then an ellipsis and the full length', () => {
    expect(remoteText('x'.repeat(80))).toBe('x'.repeat(80));
    expect(remoteText('x'.repeat(81))).toBe(`${'x'.repeat(80)}… (81 characters)`);
    expect(remoteText(`${'a'.repeat(80)}${'b'.repeat(1473)}`)).toBe(`${'a'.repeat(80)}… (1553 characters)`);
    expect(remoteText(HOSTILE)).toBe(HOSTILE_CUT);
    // the count is of the value, not of what is shown: a written-out character counts once
    expect(remoteText(`${'\n'.repeat(81)}`)).toBe(`${'\\u000A'.repeat(80)}… (81 characters)`);
  });
  it('never cuts a surrogate pair in two', () => {
    const s = `${'x'.repeat(79)}\u{1F600}${'y'.repeat(10)}`; // the pair sits on characters 80 and 81
    expect(remoteText(s)).toBe(`${'x'.repeat(79)}… (${s.length} characters)`);
    const whole = `${'x'.repeat(78)}\u{1F600}${'y'.repeat(10)}`; // the pair ends at character 80
    expect(remoteText(whole)).toBe(`${'x'.repeat(78)}\u{1F600}… (${whole.length} characters)`);
  });
  it('writes every control character (C0, U+007F, C1) as \\uXXXX', () => {
    const codes = [...Array.from({ length: 0x20 }, (_, i) => i), ...Array.from({ length: 0xa0 - 0x7f }, (_, i) => 0x7f + i)];
    expect(codes).toHaveLength(65);
    for (const c of codes) expect(remoteText(`a${String.fromCharCode(c)}b`), c.toString(16)).toBe(`a\\u${c.toString(16).toUpperCase().padStart(4, '0')}b`);
    expect(remoteText('line one\nline two\ttab\r')).toBe('line one\\u000Aline two\\u0009tab\\u000D');
  });
  it('writes every zero-width and bidirectional formatting character and the two separators as \\uXXXX', () => {
    const ranges: Array<[number, number]> = [[0x200b, 0x200f], [0x202a, 0x202e], [0x2066, 0x2069], [0xfeff, 0xfeff], [0x2028, 0x2029]];
    const codes = ranges.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i));
    expect(codes).toHaveLength(17);
    for (const c of codes) expect(remoteText(`a${String.fromCharCode(c)}b`), c.toString(16)).toBe(`a\\u${c.toString(16).toUpperCase()}b`);
    expect(remoteText('0x1234\u202Edcba')).toBe('0x1234\\u202Edcba');
  });
  it('leaves ordinary text next to those ranges alone; draft 6: spaces other than U+0020 and U+2065, U+206A are written out as well', () => {
    for (const c of [0x20, 0x7e, 0x2010, 0x2027, 0xfefe, 0xff10]) expect(remoteText(`a${String.fromCharCode(c)}b`), c.toString(16)).toBe(`a${String.fromCharCode(c)}b`);
    for (const c of [0xa0, 0x200a, 0x202f, 0x2065, 0x206a]) expect(remoteText(`a${String.fromCharCode(c)}b`), c.toString(16)).toBe(`a\\u${c.toString(16).toUpperCase().padStart(4, '0')}b`);
  });
  it('a value that is no text: usual form for numbers, truth values, null and undefined; JSON for objects and lists; the same cut', () => {
    expect(remoteText(404)).toBe('404');
    expect(remoteText(1e300)).toBe('1e+300');
    expect(remoteText(true)).toBe('true');
    expect(remoteText(null)).toBe('null');
    expect(remoteText(undefined)).toBe('undefined');
    expect(remoteText(10n ** 20n)).toBe('100000000000000000000');
    expect(remoteText({ a: 1, b: [2n] })).toBe('{"a":1,"b":["2"]}');
    expect(remoteText(['x', null])).toBe('["x",null]');
    expect(remoteText(10n ** 100n)).toBe(`1${'0'.repeat(79)}… (101 characters)`);
    // as JSON: the line feed is the two characters \n there, and the 80 characters are counted on that text
    expect(remoteText({ note: HOSTILE })).toBe(`{"note":"evil\\u202E\\u200B\\n<script>${'Q'.repeat(55)}… (${JSON.stringify({ note: HOSTILE }).length} characters)`);
    expect(remoteText(() => 1)).toBe('a value of type function');
    expect(remoteText(Symbol('s'))).toBe('a value of type symbol');
  });
  it('never throws: a cycle, a getter that throws, a proxy', () => {
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    expect(remoteText(cycle)).toBe('an object');
    expect(remoteText([cycle])).toBe('a list');
    const thrower = { get x(): never { throw new Error(HOSTILE); } };
    expect(remoteText(thrower)).toBe('an object');
    const proxy = new Proxy({}, { ownKeys: () => { throw new Error('no'); }, get: () => { throw new Error('no'); } });
    expect(typeof remoteText(proxy)).toBe('string');
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('R5-F2, first rule: an entry of a route hash list can be read only when its hash is a transaction hash (readRouteHashes)', () => {
  const H = 'ab'.repeat(32);
  it('64 hexadecimal digits, with or without 0x, in any case, are read; the hash comes back trimmed', () => {
    const list = [{ hash: H }, { hash: `0x${H}` }, { hash: H.toUpperCase() }, { hash: `0X${H}` }, { hash: `  ${H}\n` }, { hash: `\t0x${H} ` }, { hash: `\ufeff${H}\u00a0` }];
    expect(readRouteHashes(list, 'destination')).toEqual({ hashes: [H, `0x${H}`, H.toUpperCase(), `0X${H}`, H, `0x${H}`, H], positions: [1, 2, 3, 4, 5, 6, 7], problems: [] });
    // nothing but such a text is ever handed out as a hash
    for (const h of readRouteHashes(list, 'origin').hashes) expect(h).toMatch(/^(0x)?[0-9a-f]{64}$/i);
  });
  it('a hash that is a text but no transaction hash is a problem, named by list, position and kind; the text is never shown', () => {
    const bad: Array<[string, number]> = [
      ['', 0], ['pending', 7], ['0x1234', 6], [H.slice(1), 63], [`${H}0`, 65], [`0x0x${H}`, 68], [`${H.slice(0, 20)} ${H.slice(20)}`, 65], [`${H.slice(0, -1)}g`, 64], [`${H.slice(0, -1)}\uff10`, 64],
      [`\u200b${H}`, 65], [`https://bscscan.com/tx/0x${H}`, 23 + 66], [`${H},${H}`, 129], [HOSTILE, HOSTILE.length], [`  not a hash  `, 14],
    ];
    for (const list of ['origin', 'destination'] as const) {
      for (const [text, n] of bad) {
        const got = readRouteHashes([{ hash: H }, { hash: text }], list);
        expect(got, JSON.stringify(text).slice(0, 60)).toEqual({ hashes: [H], positions: [1], problems: [`entry 2: a text of ${n} characters that is not a transaction hash in the ${list} hash list`] });
        expectClean(got);
      }
    }
  });
  it('the kinds of the SPEC: a number, null, a list, an object without a text hash, a text that is not a transaction hash', () => {
    const got = readRouteHashes([7, null, [H], { txHash: H }, { hash: 7 }, { hash: 'x' }, { hash: H }, H], 'origin');
    expect(got.hashes).toEqual([H]);
    expect(got.positions).toEqual([7]);
    expect(got.problems).toEqual([
      'entry 1: a number in the origin hash list',
      'entry 2: null in the origin hash list',
      'entry 3: a list in the origin hash list',
      'entry 4: an object without a text hash in the origin hash list',
      'entry 5: an object without a text hash in the origin hash list',
      'entry 6: a text of 1 characters that is not a transaction hash in the origin hash list',
      'entry 8: a text of 64 characters in the origin hash list', // a bare text in place of an entry: the entry is no object
    ]);
  });
  it('every entry is accounted for: a hash or a problem', () => {
    const list = [{ hash: 'a' }, 1, { hash: H }, null, {}, { hash: 'c' }, { hash: ` ${H} ` }];
    const got = readRouteHashes(list, 'destination');
    expect(got.hashes).toEqual([H, H]);
    expect(got.positions).toEqual([3, 7]);
    expect(got.problems.map((p) => Number(/^entry (\d+)/.exec(p)![1]))).toEqual([1, 2, 4, 5, 6]);
    expect(got.hashes.length + got.problems.length).toBe(list.length);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('R5-F2 and A4 (a) to (c): the hash lists through verifyReceipt (SIMULATED route records)', () => {
  const NOT_HASHES = ['pending', '0x1234', '', `${DEST}0`, DEST.slice(0, -1), `https://bscscan.com/tx/${DEST}`, HOSTILE];

  it('A3/A4 (c): a destination entry whose hash is a text but no transaction hash gives NOT_VERIFIABLE in EVERY route state, and nothing is read from the chain', async () => {
    for (const status of STATES) {
      for (const text of NOT_HASHES) {
        const calls: string[] = [];
        const base = chainOf();
        const bnb = { ...base, getTransactionReceipt: (async (a: { hash: string }) => (calls.push(a.hash), base.getTransactionReceipt(a as never))) as never } as BnbReader;
        const r = await run(withBnb(bnb, { route: { status: async () => withLists(status, { dest: [{ hash: DEST }, { hash: text }] }) } }));
        const what = `${status} ${JSON.stringify(text).slice(0, 40)} -> ${line(r)}`;
        expect(r.verdict.code, what).toBe('NOT_VERIFIABLE');
        expect(r.verdict.flags, what).toEqual([]);
        expect(st(r, 'bnb-transfer'), what).toBe('unavailable');
        expect(actual(r, 'bnb-transfer'), what).toBe(
          `the route record lists 1 destination entry that cannot be read as a transaction hash (entry 2: a text of ${text.length} characters that is not a transaction hash in the destination hash list); nothing is stated from a record that was only partly read`,
        );
        expect(calls, what).toEqual([]);
        if (status !== 'FAILED') expect(r.verdict.reason, what).toBe(`the destination hash list of the route record cannot be read in full: ${actual(r, 'bnb-transfer')}`);
        expectClean(r, what);
        // the readable entry next to it is not stated either: nothing is read from a record that was only partly read
        for (const c of r.checks) expect(c.actual, `${what} ${c.id}`).not.toContain(DEST.slice(2, 22));
        expect(r.verdict.reason, what).not.toContain(DEST.slice(2, 22));
      }
    }
  });
  it('A3/A4 (c): the reason of the verdict names the list, in the states that used to say IN_PROGRESS or REFUNDED as well', async () => {
    for (const status of ['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'INCOMPLETE_DEPOSIT', 'PROCESSING', 'SUCCESS', 'REFUNDED'] as const) {
      const r = await run(sources({ route: withLists(status, { dest: [{ hash: 'pending' }] }) }));
      expect(r.verdict, status).toMatchObject({
        code: 'NOT_VERIFIABLE',
        flags: [],
        reason:
          'the destination hash list of the route record cannot be read in full: the route record lists 1 destination entry that cannot be read as a transaction hash (entry 1: a text of 7 characters that is not a transaction hash in the destination hash list); nothing is stated from a record that was only partly read',
      });
    }
    // FAILED is NOT_VERIFIABLE for its own reason, before the list is looked at
    expect((await run(sources({ route: withLists('FAILED', { dest: [{ hash: 'pending' }] }) }))).verdict.code).toBe('NOT_VERIFIABLE');
  });
  it('A3: an origin entry whose hash is a text but no transaction hash makes the route check unavailable and the verdict NOT_VERIFIABLE in EVERY route state', async () => {
    for (const status of STATES) {
      for (const text of ['pending', '', TXID.slice(1), `${TXID}0`, HOSTILE]) {
        const r = await run(sources({ route: withLists(status, { origin: [{ hash: TXID }, { hash: text }] }) }));
        const what = `${status} ${JSON.stringify(text).slice(0, 40)} -> ${line(r)}`;
        expect(st(r, 'route'), what).toBe('unavailable');
        expect(r.verdict.code, what).toBe('NOT_VERIFIABLE');
        expect(r.verdict.flags, what).toEqual([]);
        expect(actual(r, 'route'), what).toBe(
          `status ${status}; the origin hash list cannot be read in full (entry 2: a text of ${text.length} characters that is not a transaction hash in the origin hash list); nothing is stated from a record that was only partly read`,
        );
        expect(r.verdict.reason, what).toBe(`route record unavailable: ${actual(r, 'route')}`);
        expectClean(r, what);
      }
    }
  });
  it('an origin hash is compared as the route sent it: the id with a space around it can be read, but is not the transaction of this receipt', async () => {
    const spaced = await run(sources({ route: withLists('SUCCESS', { origin: [{ hash: ` ${TXID}` }] }) }));
    expect(st(spaced, 'route')).toBe('fail'); // no problem of the list ...
    expect(spaced.verdict).toMatchObject({ code: 'NOT_VERIFIABLE', reason: 'route record does not match the terms or the deposit address: origin hashes do not contain the Zcash transaction id' });
    const refunded = await run(sources({ route: withLists('REFUNDED', { origin: [{ hash: `${TXID}\n` }], dest: [] }) }));
    expect(refunded.verdict.code).toBe('NOT_VERIFIABLE');
    expect(refunded.verdict.reason).toMatch(/does not list this transaction/);
    for (const hash of [TXID, TXID.toUpperCase(), `0x${TXID}`]) expect((await run(sources({ route: withLists('SUCCESS', { origin: [{ hash }] }) }))).verdict.code, hash).toBe('PAID_ON_TIME_SHIELDED');
  });
  it('A4 (a): while the route check passes it says nothing about destination entries; the problem is stated in bnb-transfer only', async () => {
    for (const bad of [5, null, { hash: 'pending' }, { hash: 7 }, [DEST], DEST]) {
      const r = await run(sources({ route: withLists('SUCCESS', { dest: [{ hash: DEST }, bad] }) }));
      const what = `${JSON.stringify(bad)} -> ${line(r)}`;
      expect([st(r, 'route'), actual(r, 'route')], what).toEqual(['pass', `status SUCCESS${NO_SIGNATURE}`]);
      expect(st(r, 'bnb-transfer'), what).toBe('unavailable');
      expect(actual(r, 'bnb-transfer'), what).toMatch(/^the route record lists 1 destination entry that cannot be read as a transaction hash \(entry 2: /);
      expect(r.verdict.code, what).toBe('NOT_VERIFIABLE');
    }
  });
  it('A4 (a): when no destination entry can be read the route check does not pass, and still names no entry', async () => {
    for (const dest of [[5], [{ hash: 'pending' }], 'text', [null, { hash: '' }]]) {
      const r = await run(sources({ route: withLists('SUCCESS', { dest }) }));
      const what = `${JSON.stringify(dest)} -> ${line(r)}`;
      expect([st(r, 'route'), actual(r, 'route')], what).toEqual(['pending', `status SUCCESS; no destination transaction hash was read${NO_SIGNATURE}`]);
      expect(st(r, 'bnb-transfer'), what).toBe('unavailable');
      expect(r.verdict.code, what).toBe('NOT_VERIFIABLE');
      expect(r.verdict.reason, what).toMatch(/^the destination hash list of the route record cannot be read in full: /);
    }
    // an empty list is "no hash yet", as before
    const none = await run(sources({ route: withLists('SUCCESS', { dest: [] }) }));
    expect([st(none, 'route'), actual(none, 'route'), none.verdict.code]).toEqual(['pending', `status SUCCESS; no destination transaction hash yet${NO_SIGNATURE}`, 'IN_PROGRESS']);
  });
  it('A4 (b): a broken destination list AND a reader of another chain: the list problem first, the chain problem second, as two statements', async () => {
    const list = 'the route record lists 1 destination entry that cannot be read as a transaction hash (entry 2: a number in the destination hash list); nothing is stated from a record that was only partly read';
    const chain = 'the BNB Chain reader reports chain id 97, not 56';
    const r = await run(withBnb(chainOf({ chainId: 97 }), { route: { status: async () => withLists('SUCCESS', { dest: [{ hash: DEST }, 5] }) } }));
    expect(st(r, 'bnb-transfer')).toBe('unavailable');
    expect(actual(r, 'bnb-transfer')).toBe(`${list}. Separately: ${chain}`);
    expect(r.verdict).toMatchObject({ code: 'NOT_VERIFIABLE', flags: [], reason: `the destination hash list of the route record cannot be read in full: ${list}. Separately: ${chain}` });
    // each problem alone reads as before
    const onlyChain = await run(withBnb(chainOf({ chainId: 97 })));
    expect(actual(onlyChain, 'bnb-transfer')).toBe(chain);
    const onlyList = await run(sources({ route: withLists('SUCCESS', { dest: [{ hash: DEST }, 5] }) }));
    expect(actual(onlyList, 'bnb-transfer')).toBe(list);
  });
  it('good lists read as before: trimmed, lowercased, deduplicated, paid', async () => {
    const h = DEST.slice(2);
    for (const dest of [[{ hash: DEST }], [{ hash: h }], [{ hash: ` ${DEST}\n` }, { hash: `0x${h.toUpperCase()}` }, { hash: DEST }]]) {
      const r = await run(sources({ route: withLists('SUCCESS', { dest }) }));
      expect(r.verdict.code, line(r)).toBe('PAID_ON_TIME_SHIELDED');
      expect([st(r, 'route'), actual(r, 'route')]).toEqual(['pass', `status SUCCESS${NO_SIGNATURE}`]);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('A4 (d): a swapDetails that is present, not null and not an object is a problem of the record', () => {
  const rec = (swapDetails: unknown, status: StatusResponse['status'] = 'SUCCESS'): Record<string, unknown> => ({ ...(routeRec({ status }) as unknown as Record<string, unknown>), swapDetails });
  const NOT_OBJECTS: Array<[unknown, string]> = [[`${TAIL} text`, 'a text of 21 characters'], [5, 'a number'], [0, 'a number'], [true, 'a truth value'], [false, 'a truth value'], [[{ hash: TXID }], 'a list'], [[], 'a list']];

  it('parseStatusResponse throws BAD_RESPONSE and names the kind, never the value', () => {
    for (const [sd, kind] of NOT_OBJECTS) {
      let caught: unknown;
      try {
        parseStatusResponse(rec(sd));
      } catch (e) {
        caught = e;
      }
      expect(caught, JSON.stringify(sd)).toBeInstanceOf(RouteError);
      expect((caught as RouteError).code).toBe('BAD_RESPONSE');
      expect((caught as RouteError).message).toBe(`BAD_RESPONSE: swapDetails of the status record is ${kind}, not an object: the record cannot be read`);
    }
  });
  it('absent or null stays "nothing reported yet": an empty object, no error', () => {
    expect(parseStatusResponse(rec(null)).swapDetails).toEqual({});
    const without = rec(undefined);
    delete without.swapDetails;
    expect(parseStatusResponse(without).swapDetails).toEqual({});
    expect(parseStatusResponse(rec({})).swapDetails).toEqual({});
  });
  it('through verifyReceipt, handed over directly or through RouteClient: route unavailable and NOT_VERIFIABLE in every route state', async () => {
    for (const status of STATES) {
      for (const [sd, kind] of NOT_OBJECTS) {
        const body = rec(sd, status);
        const client = new RouteClient({ fetch: (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch });
        for (const route of [{ status: async () => body as unknown as StatusResponse }, client]) {
          const r = await run({ ...sources(), route });
          const what = `${status} ${JSON.stringify(sd)} -> ${line(r)}`;
          expect(st(r, 'route'), what).toBe('unavailable');
          expect(actual(r, 'route'), what).toBe(`BAD_RESPONSE: swapDetails of the status record is ${kind}, not an object: the record cannot be read`);
          expect(r.verdict, what).toMatchObject({ code: 'NOT_VERIFIABLE', flags: [], reason: `route record unavailable: ${actual(r, 'route')}` });
          expectClean(r, what);
        }
      }
    }
  });
  it('through verifyReceipt, null or absent: a pending state stays IN_PROGRESS; SUCCESS and REFUNDED are not stated (the record lists no origin hash)', async () => {
    for (const status of STATES) {
      const absent = rec(undefined, status);
      delete absent.swapDetails;
      for (const body of [rec(null, status), absent]) {
        const r = await run({ ...sources(), route: { status: async () => body as unknown as StatusResponse } });
        expect(r.verdict.code, `${status} ${line(r)}`).toBe(['SUCCESS', 'REFUNDED', 'FAILED'].includes(status) ? 'NOT_VERIFIABLE' : 'IN_PROGRESS');
        expect(st(r, 'route'), status).not.toBe('unavailable');
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('R5-F2, second rule: every place where a remote value enters a text (SIMULATED answers; the inventory of the README)', () => {
  const foreign = (text: string): Error => new Error(text); // an error NOT written by this library: a transport, a node, a source written elsewhere

  it('verifyReceipt, route check: each field of a record that does not match is cut and written out', async () => {
    const cases: Array<[NonNullable<Parameters<typeof routeRec>[0]>, string]> = [
      [{ depositAddress: HOSTILE }, `the record is for deposit address ${HOSTILE_CUT}, not for this one`],
      [{ swapType: HOSTILE }, `swap type ${HOSTILE_CUT} is not EXACT_OUTPUT`],
      [{ originAsset: HOSTILE }, `origin asset ${HOSTILE_CUT} is not ZEC`],
      [{ recipient: HOSTILE }, `recipient ${HOSTILE_CUT} is not the invoice address`],
      [{ asset: HOSTILE }, `destination asset ${HOSTILE_CUT} differs from the terms`],
      [{ amount: HOSTILE }, `amount ${HOSTILE_CUT} differs from the terms`],
      [{ amountIn: HOSTILE }, `quoted amountIn ${HOSTILE_CUT} is not a positive integer`],
    ];
    for (const [over, text] of cases) {
      const r = await run(sources({ route: routeRec(over) }));
      expect(actual(r, 'route'), Object.keys(over)[0]).toBe(`status SUCCESS; ${text}`);
      expect(r.verdict.reason, Object.keys(over)[0]).toBe(`route record does not match the terms or the deposit address: ${text}`);
      expectClean(r, Object.keys(over)[0]);
    }
    // a value that is no text is shown in its usual form, cut the same way
    const odd = routeRec() as unknown as { quoteResponse: { quoteRequest: Record<string, unknown> } };
    odd.quoteResponse.quoteRequest.recipient = { evil: HOSTILE };
    const r = await run(sources({ route: odd as unknown as StatusResponse }));
    expect(actual(r, 'route')).toBe(`status SUCCESS; recipient ${remoteText({ evil: HOSTILE })} is not the invoice address`);
    expectClean(r);
    // and next to an origin list that cannot be read (the "also:" part)
    const both = withLists('SUCCESS', { origin: [{ hash: TXID }, 5] }) as unknown as { quoteResponse: { quoteRequest: Record<string, unknown> } };
    both.quoteResponse.quoteRequest.swapType = HOSTILE;
    const b = await run(sources({ route: both as unknown as StatusResponse }));
    expect(actual(b, 'route')).toContain(`; also: swap type ${HOSTILE_CUT} is not EXACT_OUTPUT`);
    expectClean(b);
  });
  it('verifyReceipt: the text of an error of the route source, of a Zcash source and of the BNB Chain node is a remote value', async () => {
    const route = await run(sources({ route: foreign(HOSTILE_LINE) }));
    expect(actual(route, 'route')).toBe(HOSTILE_LINE_CUT);
    expect(route.verdict.reason).toBe(`route record unavailable: ${HOSTILE_LINE_CUT}`);
    expectClean(route, 'route');

    const zcash = await run(sources({ a: foreign(HOSTILE_LINE), b: foreign(HOSTILE_LINE) }));
    expect(actual(zcash, 'zcash-a')).toBe(`no Zcash source answered (source-a: ${HOSTILE_LINE_CUT}; source-b: ${HOSTILE_LINE_CUT})`);
    expectClean(zcash, 'zcash');
    const second = await run(sources({ b: foreign(HOSTILE_LINE) }));
    expect(actual(second, 'zcash-b')).toBe(`no independent second source answered (source-b: ${HOSTILE_LINE_CUT})`);
    expectClean(second, 'zcash-b');

    const base = chainOf();
    const failing = (over: Partial<BnbReader>): BnbReader => ({ ...base, ...over }) as BnbReader;
    const boom = (async () => { throw foreign(HOSTILE_LINE); }) as never;
    const chainId = await run(withBnb(failing({ getChainId: boom })));
    expect(actual(chainId, 'bnb-transfer')).toBe(`the chain id of the BNB Chain reader could not be read: ${HOSTILE_LINE_CUT}`);
    expectClean(chainId, 'chain id');
    const receipt = await run(withBnb(failing({ getTransactionReceipt: boom })));
    expect(actual(receipt, 'bnb-transfer')).toBe(`a BNB Chain read failed (${DEST}: ${HOSTILE_LINE_CUT})`);
    expectClean(receipt, 'receipt');
    const contract = await run(withBnb(failing({ readContract: boom })));
    expect(actual(contract, 'settlement')).toBe(`the settlement record could not be read: ${HOSTILE_LINE_CUT}`);
    expectClean(contract, 'record');
    for (const over of [{ getBlock: boom }, { getLogs: boom, getBlockReceipts: boom }] as Array<Partial<BnbReader>>) expectClean(await run(withBnb(failing(over))), Object.keys(over).join());
    // only the first line of an error text is used
    const lines = await run(sources({ route: foreign(`first line\nsecond line ${TAIL}`) }));
    expect(actual(lines, 'route')).toBe('first line');
    // a value thrown that is no Error, and an error object of another library that carries a text message
    const throwing = (value: unknown): VerifySources => ({ ...sources(), route: { status: async (): Promise<StatusResponse> => { throw value; } } });
    expect(actual(await run(throwing({ message: HOSTILE_LINE, code: 14 })), 'route')).toBe(HOSTILE_LINE_CUT);
    expect(actual(await run(throwing(HOSTILE_LINE)), 'route')).toBe(HOSTILE_LINE_CUT);
    expect(actual(await run(throwing({ note: HOSTILE })), 'route')).toBe(remoteText({ note: HOSTILE }));
  });
  it('an error this library wrote itself is shown whole, also when it is longer than 80 characters', async () => {
    const noContext = blockchairSource((async () => new Response(JSON.stringify({ data: [] }), { status: 200 })) as unknown as typeof fetch);
    const sentence = 'blockchair: the answer carries no context object with the status code of the service';
    expect(sentence.length).toBeGreaterThan(REMOTE_TEXT_MAX);
    const r = await run(sources({ zcash: [noContext] }));
    expect(actual(r, 'zcash-a')).toBe(`no Zcash source answered (blockchair: ${sentence})`);
    // the same sentence thrown by a source written elsewhere is a remote value: cut
    const r2 = await run(sources({ zcash: [zsrc('elsewhere', new Error(sentence))] }));
    expect(actual(r2, 'zcash-a')).toBe(`no Zcash source answered (elsewhere: ${sentence.slice(0, 80)}… (${sentence.length} characters))`);
    // the library's own route error
    const own = await run({ ...sources(), route: new RouteClient({ fetch: (async () => new Response('<html>', { status: 200 })) as unknown as typeof fetch }) });
    expect(actual(own, 'route')).toBe('BAD_RESPONSE 200: response is not JSON');
  });
  it('RouteClient: the message of an HTTP error, a transport error and an unknown state name are remote values', async () => {
    const client = (f: () => Promise<Response>): RouteClient => new RouteClient({ fetch: f as unknown as typeof fetch });
    const failure = async (c: RouteClient): Promise<RouteError> => c.status(DEPOSIT).then(() => { throw new Error('no error'); }, (e: unknown) => e as RouteError);
    const http = await failure(client(async () => new Response(JSON.stringify({ message: HOSTILE }), { status: 400 })));
    expect(http).toBeInstanceOf(RouteError);
    expect(http.message).toBe(`HTTP 400: ${HOSTILE_CUT}`);
    const httpText = await failure(client(async () => new Response(HOSTILE, { status: 502 })));
    expect(httpText.message).toBe(`HTTP 502: ${HOSTILE_CUT}`);
    const httpObject = await failure(client(async () => new Response(JSON.stringify({ message: { nested: HOSTILE } }), { status: 400 })));
    expect(httpObject.message).toBe(`HTTP 400: ${remoteText({ nested: HOSTILE })}`);
    const network = await failure(client(async () => { throw foreign(HOSTILE_LINE); }));
    expect([network.code, network.message]).toEqual(['NETWORK', `NETWORK: ${HOSTILE_LINE_CUT}`]);
    const state = await failure(client(async () => new Response(JSON.stringify({ ...(routeRec() as object), status: HOSTILE }), { status: 200 })));
    expect(state.message).toBe(`BAD_RESPONSE: unknown route state "${HOSTILE_CUT}"`);
    expect((await failure(client(async () => new Response(JSON.stringify({ ...(routeRec() as object), status: 7 }), { status: 200 })))).message).toBe('BAD_RESPONSE: unknown route state 7');
    for (const e of [http, httpText, httpObject, network, state]) expectClean(e.message);
    // through verifyReceipt the text reaches the check as it is, once
    const r = await run({ ...sources(), route: client(async () => new Response(JSON.stringify({ message: HOSTILE }), { status: 400 })) });
    expect(actual(r, 'route')).toBe(`HTTP 400: ${HOSTILE_CUT}`);
    expectClean(r);
  });
  it('validateQuoteResponse: the value the route sent in a problem is cut and written out', () => {
    const NOW = SYN_NOW;
    const t = sampleTerms({ expiry: BigInt(Math.floor(NOW / 1000) + 24 * 3600) });
    const ctx: QuoteContext = { terms: t, ...PIN, now: NOW, indicativeAmountIn: SYN_AMOUNT_IN };
    const req = buildQuoteRequest({ terms: t, ...PIN, refundTo: REFUND, dry: true, now: NOW });
    // a SIMULATED answer: the synthetic quote with the echo of this request, changed in one field per case
    const answer = (): any => {
      const res = structuredClone((read('./fixtures/route-quote-synthetic.json') as { response: any }).response);
      res.quoteRequest = { ...res.quoteRequest, ...req };
      delete res.quote.depositAddress;
      return res;
    };
    const problemsOf = (res: unknown): QuoteValidationError['problems'] => {
      try {
        validateQuoteResponse(req, res, ctx);
        return [];
      } catch (e) {
        if (e instanceof QuoteValidationError) return e.problems;
        throw e;
      }
    };
    for (const field of ['recipient', 'refundTo', 'deadline', 'swapType', 'destinationAsset', 'originAsset', 'amount']) {
      const res = answer();
      res.quoteRequest[field] = HOSTILE;
      const problems = problemsOf(res);
      expect(problems.length, field).toBeGreaterThan(0);
      expect(problems.some((p) => p.actual === HOSTILE_CUT), `${field}: ${JSON.stringify(problems).slice(0, 300)}`).toBe(true);
      expectClean(problems, field);
      let message = '';
      try {
        validateQuoteResponse(req, res, ctx);
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message, field).toContain(`got ${HOSTILE_CUT}`);
      expectClean(message, field);
    }
    // a value that is no text
    const res = answer();
    res.quoteRequest.recipient = { evil: HOSTILE };
    expect(problemsOf(res).some((p) => p.actual === remoteText({ evil: HOSTILE }))).toBe(true);
  });
  it('the Zcash sources of the library: a transport error, the service code and a count of the answer are remote values', async () => {
    const message = (p: Promise<unknown>): Promise<string> => p.then(() => 'no error', (e: unknown) => (e instanceof SourceError ? e.message : `not a SourceError: ${String(e)}`));
    const transport = await message(blockchairSource((async () => { throw foreign(HOSTILE_LINE); }) as unknown as typeof fetch).getTx(TXID));
    expect(transport).toBe(`blockchair: ${HOSTILE_LINE_CUT}`);
    const body = (tx: Record<string, unknown>, context: unknown): unknown => ({
      data: { [TXID]: { transaction: { hash: TXID, version: 5, block_id: 3_700_000, time: '2026-12-01 00:00:00', input_count: 0, ...tx }, inputs: [], outputs: [{ recipient: DEPOSIT, value: 5 }] } },
      context,
    });
    const ask = (b: unknown): Promise<string> => message(blockchairSource((async () => new Response(JSON.stringify(b), { status: 200 })) as unknown as typeof fetch).getTx(TXID));
    expect(await ask(body({}, { code: HOSTILE }))).toBe(`blockchair: the service reports its own status code ${HOSTILE_CUT}`);
    expect(await ask(body({ output_count: HOSTILE }, { code: 200 }))).toBe(`blockchair: output_count ${HOSTILE_CUT} differs from the 1 output(s) listed`);
    for (const m of [transport, await ask(body({}, { code: HOSTILE })), await ask(body({ output_count: HOSTILE }, { code: 200 }))]) expectClean(m);
  });
  it('the linkability check: field names and values of the answer, the service code, an index height and a transport error are remote values', async () => {
    const unusedFx = read('./fixtures/spike05-cipherscan-address-unused.json');
    const UNUSED = unusedFx.body.data.address as string;
    const zb = async (change: (b: any) => void) => {
      const b = structuredClone(unusedFx.body);
      change(b);
      return zecblockAddressSource((async () => new Response(JSON.stringify(b), { status: 200 })) as unknown as typeof fetch).lookup(UNUSED);
    };
    const name = await zb((b) => (b.data[HOSTILE] = 'x'));
    expect(name.outcome).toBe('COULD_NOT_CHECK');
    expect(name.detail).toBe(`the answer carries a value this check cannot read as "no use": ${HOSTILE_CUT}`); // an unknown field is named, its value is not shown
    const value = await zb((b) => (b.data.firstSeen = HOSTILE));
    expect(value.outcome).toBe('HAS_HISTORY');
    expect(value.detail).toBe(`the answer shows use: firstSeen ${HOSTILE_CUT}`);
    const nested = await zb((b) => (b.data[HOSTILE] = { inner: 5 }));
    expect(nested.outcome).toBe('COULD_NOT_CHECK');
    expect(nested.detail).toBe(`the answer carries a value this check cannot read as "no use": ${remoteText(`${HOSTILE}.inner`)}`);
    const unreadable = await zb((b) => (b.data.txCount = HOSTILE));
    expect(unreadable.detail).toContain('txCount (not readable)');
    const height = await zb((b) => (b.meta.indexedHeight = HOSTILE));
    expect(height.detail).toBe(`the index height ${HOSTILE_CUT} is missing or below ${ZCASH_INDEX_HEIGHT_FLOOR}`);
    const failing = await zecblockAddressSource((async () => { throw foreign(HOSTILE_LINE); }) as unknown as typeof fetch).lookup(UNUSED);
    expect(failing.detail).toBe(`request failed: ${HOSTILE_LINE_CUT}`);
    const bcBody = (context: unknown): unknown => ({
      data: { [UNUSED]: { address: { type: null, balance: 0, received: 0, spent: 0, output_count: 0, unspent_output_count: 0, first_seen_receiving: null, last_seen_receiving: null, first_seen_spending: null, last_seen_spending: null, transaction_count: 0 }, transactions: [], utxo: [] } },
      context,
    });
    const bc = (context: unknown) => blockchairAddressSource((async () => new Response(JSON.stringify(bcBody(context)), { status: 200 })) as unknown as typeof fetch).lookup(UNUSED);
    const code = await bc({ code: HOSTILE, state: ZCASH_INDEX_HEIGHT_FLOOR + 10 });
    expect(code.detail).toBe(`the service reports its own status code ${HOSTILE_CUT}, not 200`);
    const state = await bc({ code: 200, state: HOSTILE });
    expect(state.detail).toBe(`the index height ${HOSTILE_CUT} is missing or below ${ZCASH_INDEX_HEIGHT_FLOOR}`);
    // a source written elsewhere that throws: its text is a remote value in the result of the public check
    const elsewhere = await assessRefundAddress(UNUSED, { sources: [{ name: 'elsewhere', lookup: async () => { throw foreign(HOSTILE_LINE); } }] });
    expect(elsewhere.answers[0]!.detail).toBe(HOSTILE_LINE_CUT);
    for (const x of [name, value, nested, unreadable, height, failing, code, state, elsewhere]) expectClean(x);
  });
  it('the BNB Chain reads: a chain id and a status number of any size are cut', async () => {
    expect(await chainIdProblem(chainOf({ chainId: 97 }))).toBe('the BNB Chain reader reports chain id 97, not 56');
    expect(await chainIdProblem(chainOf({ chainId: 10n ** 100n }))).toBe(`the BNB Chain reader reports chain id 1${'0'.repeat(79)}… (101 characters), not 56`);
    expect(await chainIdProblem(chainOf({ chainId: HOSTILE }))).toBe('the BNB Chain reader reports chain id of an unexpected shape, not 56');
    const record = await readSettlementRecord(chainOf({ statusOf: [10n ** 100n, A, 0n] }), { factory: FACTORY, terms });
    expect(record.pendingNote).toBe(`statusOf reports status 1${'0'.repeat(79)}… (101 characters), which does not fit its total (Paid expected)`);
    const failing = { ...chainOf(), readContract: (async (a: { functionName: string }) => { if (a.functionName === 'statusOf') throw foreign(HOSTILE_LINE); return chainOf().readContract(a as never); }) as never } as BnbReader;
    expect((await readSettlementRecord(failing, { factory: FACTORY, terms })).pendingNote).toBe(`statusOf failed: ${HOSTILE_LINE_CUT}`);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('R5-F1 (A2): a Blockchair coinbase answer in the two forms of the live service (SIMULATED answers)', () => {
  const body = (tx: Record<string, unknown> = {}, inputs: unknown[] = []): unknown => ({
    data: { [TXID]: { transaction: { hash: TXID, version: 5, block_id: 3_700_000, time: '2026-12-01 00:00:00', input_count: 0, ...tx }, inputs, outputs: [{ recipient: DEPOSIT, value: 5 }] } },
    context: { code: 200 },
  });
  const ask = (b: unknown) => blockchairSource((async () => new Response(JSON.stringify(b), { status: 200 })) as unknown as typeof fetch).getTx(TXID);
  const INPUT = { transaction_hash: 'ee'.repeat(32), index: 0, recipient: REFUND, value: 9 };

  it('is_coinbase true with input_count 1 and no input listed (the form the live service sent): read, one transparent input', async () => {
    expect(await ask(body({ is_coinbase: true, input_count: 1 }))).toMatchObject({ txid: TXID, transparentInputs: 1, height: 3_700_000 });
  });
  it('is_coinbase true with input_count 0 and no input listed: read, one transparent input (as before)', async () => {
    expect(await ask(body({ is_coinbase: true, input_count: 0 }))).toMatchObject({ transparentInputs: 1 });
  });
  it('a coinbase answer that lists its input is read by the count, which must agree', async () => {
    expect(await ask(body({ is_coinbase: true, input_count: 1 }, [INPUT]))).toMatchObject({ transparentInputs: 1 });
    await expect(ask(body({ is_coinbase: true, input_count: 0 }, [INPUT]))).rejects.toThrow(/input_count 0 differs from the 1 input\(s\) listed/);
    await expect(ask(body({ is_coinbase: true, input_count: 2 }, [INPUT]))).rejects.toThrow(/input_count 2 differs from the 1 input\(s\) listed/);
  });
  it('a coinbase answer with a count of 2 or more and no input listed is refused', async () => {
    for (const input_count of [2, 3, 1000]) await expect(ask(body({ is_coinbase: true, input_count })), String(input_count)).rejects.toThrow(new RegExp(`input_count ${input_count} differs from the 0 input\\(s\\) listed`));
  });
  it('every other transaction: the count must equal the number of inputs listed, as before', async () => {
    for (const is_coinbase of [false, null, undefined]) {
      const tx = is_coinbase === undefined ? {} : { is_coinbase };
      await expect(ask(body({ ...tx, input_count: 1 })), String(is_coinbase)).rejects.toThrow(/input_count 1 differs from the 0 input\(s\) listed/);
      await expect(ask(body({ ...tx, input_count: 0 }, [INPUT])), String(is_coinbase)).rejects.toThrow(/input_count 0 differs from the 1 input\(s\) listed/);
      expect(await ask(body({ ...tx, input_count: 0 })), String(is_coinbase)).toMatchObject({ transparentInputs: 0 });
      expect(await ask(body({ ...tx, input_count: 2 }, [INPUT, INPUT])), String(is_coinbase)).toMatchObject({ transparentInputs: 2 });
    }
  });
  it('a value of is_coinbase that is neither true nor false is refused before the counts are compared', async () => {
    for (const bad of ['true', 'false', 1, 0, {}, []]) {
      await expect(ask(body({ is_coinbase: bad })), JSON.stringify(bad)).rejects.toThrow(/is_coinbase is neither true nor false/);
      await expect(ask(body({ is_coinbase: bad, input_count: 1 })), JSON.stringify(bad)).rejects.toThrow(/is_coinbase is neither true nor false/);
    }
  });
  it('through verifyReceipt: the live coinbase form never reads as "from shielded funds"', async () => {
    const answer = (tx: Record<string, unknown>): unknown => ({
      data: { [TXID]: { transaction: { hash: TXID, version: 5, block_id: 3_700_000, time: '2026-12-23 04:26:40', input_count: 0, ...tx }, inputs: [], outputs: [{ recipient: DEPOSIT, value: 1_500_000 }] } },
      context: { code: 200 },
    });
    const only = (tx: Record<string, unknown>) => run(sources({ zcash: [blockchairSource((async () => new Response(JSON.stringify(answer(tx)), { status: 200 })) as unknown as typeof fetch)] }));
    expect((await only({})).verdict.code).toBe('PAID_ON_TIME_SHIELDED_ONE_SOURCE');
    const live = await only({ is_coinbase: true, input_count: 1 });
    expect(live.verdict.code, line(live)).toBe('PAID_FROM_TRANSPARENT');
    expect(live.verdict.flags).toContain('FUNDED_FROM_TRANSPARENT');
    // with a second source that read one transparent input from the bytes, the two agree
    const both = await run(sources({ zcash: [blockchairSource((async () => new Response(JSON.stringify(answer({ is_coinbase: true, input_count: 1 })), { status: 200 })) as unknown as typeof fetch), zsrc('source-b', zinfo({ transparentInputs: 1, outputs: [{ address: DEPOSIT, valueZat: 1_500_000n }] }))] }));
    expect(both.verdict.flags).not.toContain('SINGLE_ZCASH_SOURCE');
    expect(both.verdict.code, line(both)).toBe('PAID_FROM_TRANSPARENT');
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('A5: stale marks, written wider (recorded real answers of spike 05, changed in one place: SIMULATED)', () => {
  const usedFx = read('./fixtures/spike05-cipherscan-address-used.json');
  const unusedFx = read('./fixtures/spike05-cipherscan-address-unused.json');
  const USED = usedFx.body.data.address as string;
  const UNUSED = unusedFx.body.data.address as string;
  const fetchOf = (host: 'zecblock' | 'blockchair', body: unknown): typeof fetch =>
    (async (url: string) => {
      if (!String(url).startsWith(host === 'zecblock' ? ZECBLOCK_API_URL : BLOCKCHAIR_ZCASH_ADDRESS_URL)) throw new Error(`unexpected request to ${url}`);
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
  const ask = async (change: (b: any) => void, base: any = unusedFx.body) => {
    const b = structuredClone(base);
    change(b);
    return zecblockAddressSource(fetchOf('zecblock', b)).lookup(b.data.address as string);
  };

  it('the recorded real answers give the outcomes they gave before', async () => {
    expect(await ask(() => undefined)).toMatchObject({ outcome: 'NO_HISTORY_SEEN', txCount: 0 });
    expect(await ask(() => undefined, usedFx.body)).toMatchObject({ outcome: 'HAS_HISTORY' });
    expect((await assessRefundAddress(UNUSED, fetchOf('zecblock', unusedFx.body))).outcome).toBe('NO_HISTORY_SEEN');
    expect((await assessRefundAddress(USED, fetchOf('zecblock', usedFx.body))).outcome).toBe('HAS_HISTORY');
    // what the recorded answers carry in the fields the new marks read: both parts are objects, and there is no meta.stale
    for (const fx of [unusedFx, usedFx]) {
      expect('stale' in fx.body.meta).toBe(false);
      expect(typeof fx.body.meta.freshness).toBe('object');
      expect(typeof fx.body.meta.cache).toBe('object');
      expect(fx.body.meta.freshness).not.toBeNull();
      expect(fx.body.meta.cache).not.toBeNull();
    }
    const real = read('./review/fixtures/blockchair-address-real.json');
    const usedAddress = Object.keys(real.response.data)[0]!;
    expect((await blockchairAddressSource(fetchOf('blockchair', real.response)).lookup(usedAddress)).outcome).toBe('HAS_HISTORY');
  });
  const stale: Array<[string, unknown]> = [['the text "true"', 'true'], ['the text "false"', 'false'], ['1', 1], ['0', 0], ['null', null], ['an object', {}], ['a list', []], ['the text "no"', 'no']];
  it.each(stale)('ZecBlock, meta.stale is %s (present, and not the truth value false): could not check', async (_n, v) => {
    const got = await ask((b) => (b.meta.stale = v));
    expect(got.outcome).toBe('COULD_NOT_CHECK');
    expect(got.detail).toBe('the answer carries a stale mark that is not the truth value false (meta.stale)');
    const b = structuredClone(unusedFx.body);
    b.meta.stale = v;
    expect(await assessRefundAddress(UNUSED, { sources: [zecblockAddressSource(fetchOf('zecblock', b))] })).toMatchObject({ outcome: 'COULD_NOT_CHECK', hasHistory: null });
  });
  it('ZecBlock, meta.stale: true keeps its own text, false and absent are no mark', async () => {
    expect(await ask((b) => (b.meta.stale = true))).toMatchObject({ outcome: 'COULD_NOT_CHECK', detail: 'the answer is marked stale (meta.stale)' });
    expect((await ask((b) => (b.meta.stale = false))).outcome).toBe('NO_HISTORY_SEEN');
    expect((await ask((b) => void delete b.meta.stale)).outcome).toBe('NO_HISTORY_SEEN');
  });
  const notObjects: Array<[string, unknown]> = [['a text', 'outdated'], ['a number', 5], ['null', null], ['a list', [{ status: 'unknown' }]], ['a truth value', true], ['the empty text', '']];
  it.each(notObjects)('ZecBlock, meta.freshness or meta.cache is %s (present, and not an object): could not check', async (_n, v) => {
    for (const part of ['freshness', 'cache'] as const) {
      const got = await ask((b) => (b.meta[part] = v));
      expect(got.outcome, part).toBe('COULD_NOT_CHECK');
      expect(got.detail, part).toBe(`the ${part} part of the answer is not an object (meta.${part})`);
    }
  });
  it('ZecBlock, OPEN POINT kept (SPEC section 10): a freshness or cache part that is absent is not a stale mark', async () => {
    expect((await ask((b) => void delete b.meta.freshness)).outcome).toBe('NO_HISTORY_SEEN');
    expect((await ask((b) => void delete b.meta.cache)).outcome).toBe('NO_HISTORY_SEEN');
    expect((await ask((b) => (b.meta.freshness.lagBlocks = 5000))).outcome).toBe('NO_HISTORY_SEEN');
  });
  it('none of the new marks hides use: a used address stays "has history"', async () => {
    for (const change of [(b: any) => (b.meta.stale = 'true'), (b: any) => (b.meta.freshness = 'outdated'), (b: any) => (b.meta.cache = null)]) expect((await ask(change, usedFx.body)).outcome).toBe('HAS_HISTORY');
  });

  const bcBody = (cache: unknown, address: Record<string, unknown> = {}): unknown => ({
    data: { [UNUSED]: { address: { type: null, balance: 0, received: 0, spent: 0, output_count: 0, unspent_output_count: 0, first_seen_receiving: null, last_seen_receiving: null, first_seen_spending: null, last_seen_spending: null, transaction_count: 0, ...address }, transactions: [], utxo: [] } },
    context: { code: 200, state: ZCASH_INDEX_HEIGHT_FLOOR + 10, ...(cache === undefined ? {} : { cache }) },
  });
  const lookup = (cache: unknown, address: Record<string, unknown> = {}) => blockchairAddressSource(fetchOf('blockchair', bcBody(cache, address))).lookup(UNUSED);
  it.each(notObjects)('Blockchair, context.cache is %s (present, and not an object): could not check', async (_n, v) => {
    expect(await lookup(v)).toMatchObject({ outcome: 'COULD_NOT_CHECK', detail: 'the cache part of the answer is not an object (context.cache)' });
  });
  const notTrue: Array<[string, unknown]> = [['the text "false"', 'false'], ['the text "true"', 'true'], ['0', 0], ['1', 1], ['null', null], ['an object', {}]];
  it.each(notTrue)('Blockchair, context.cache.live is %s (present, and not the truth value true): could not check', async (_n, v) => {
    expect(await lookup({ live: v, duration: 60 })).toMatchObject({ outcome: 'COULD_NOT_CHECK', detail: 'the answer does not say that it is live: context.cache.live is not the truth value true' });
  });
  it('Blockchair: live false keeps its own text; live true, a cache without live and no cache at all are no mark; a mark never hides use', async () => {
    expect(await lookup({ live: false })).toMatchObject({ outcome: 'COULD_NOT_CHECK', detail: 'the answer is marked as not live (context.cache.live is false)' });
    expect((await lookup({ live: true, duration: 60 })).outcome).toBe('NO_HISTORY_SEEN');
    expect((await lookup({ duration: 60 })).outcome).toBe('NO_HISTORY_SEEN');
    expect((await lookup({})).outcome).toBe('NO_HISTORY_SEEN');
    expect((await lookup(undefined)).outcome).toBe('NO_HISTORY_SEEN');
    for (const cache of ['stale', { live: 'false' }, { live: null }]) expect((await lookup(cache, { received: 5, output_count: 1 })).outcome, JSON.stringify(cache)).toBe('HAS_HISTORY');
  });
  it('assessRefundAddress: an answer with a new mark is not believed, and the next source is asked', async () => {
    const asked: string[] = [];
    const f = (async (url: unknown) => {
      const zecblock = String(url).startsWith(ZECBLOCK_API_URL);
      asked.push(zecblock ? 'zecblock' : 'blockchair');
      const b = structuredClone(unusedFx.body);
      b.meta.stale = 'true';
      return new Response(JSON.stringify(zecblock ? b : bcBody({ live: 'yes' })), { status: 200 });
    }) as unknown as typeof fetch;
    const got = await assessRefundAddress(UNUSED, f);
    expect(asked).toEqual(['zecblock', 'blockchair']);
    expect(got).toMatchObject({ outcome: 'COULD_NOT_CHECK', hasHistory: null, source: null });
    expect(got.answers.map((x) => x.detail)).toEqual(['the answer carries a stale mark that is not the truth value false (meta.stale)', 'the answer does not say that it is live: context.cache.live is not the truth value true']);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('A1: with the service code 200 in place, a Blockchair answer is refused for the range rule itself (SIMULATED answers)', () => {
  // The bodies of the reviewer tests named in A1 (test/review/r2-zcash, test/review3/r3-attacks, test/review3/r3-resolved)
  // now carry context.code 200. Here the same kinds of body are refused with the message of the range rule, so the
  // reason is pinned and not only "some SourceError".
  const body = (tx: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): unknown => ({
    context: { code: 200 },
    data: { [TXID]: { transaction: { hash: TXID, version: 5, block_id: 3_700_000, time: '2026-12-01 00:00:00', input_count: 0, ...tx }, inputs: [], outputs: [{ recipient: DEPOSIT, value: 1_500_000 }], ...extra } },
  });
  const ask = (b: unknown) => blockchairSource((async () => new Response(JSON.stringify(b), { status: 200 })) as unknown as typeof fetch).getTx(TXID);
  it('an output value out of range: "not a non-negative integer" or "above the 21 million ZEC supply"', async () => {
    for (const value of ['0x16e360', '-5', '', ' 5', '5 ', '1e3', '1.0', -5, 1.5, 2 ** 53, '99999999999999999', null, true, {}, '5.5', [5]]) {
      await expect(ask(body({}, { outputs: [{ recipient: DEPOSIT, value }] })), JSON.stringify(value)).rejects.toThrow('blockchair: an output value is not a non-negative integer');
    }
    for (const value of ['2100000000000001', 2_100_000_000_000_001, '9999999999999999']) {
      await expect(ask(body({}, { outputs: [{ recipient: DEPOSIT, value }] })), JSON.stringify(value)).rejects.toThrow('blockchair: an output value is above the 21 million ZEC supply');
    }
    expect((await ask(body({}, { outputs: [{ recipient: DEPOSIT, value: '2100000000000000' }] })))!.outputs[0]!.valueZat).toBe(2_100_000_000_000_000n);
  });
  it('a count or a height out of range, each with its own message', async () => {
    for (const input_count of [-1, 0.5, '0', null, 2 ** 53]) await expect(ask(body({ input_count })), String(input_count)).rejects.toThrow('blockchair: input_count is not a non-negative integer');
    for (const block_id of [0, 1.5, '3693577', -2]) await expect(ask(body({ block_id })), String(block_id)).rejects.toThrow('blockchair: block_id is not a block height');
    await expect(ask(body({ output_count: 2 }))).rejects.toThrow('blockchair: output_count 2 differs from the 1 output(s) listed');
    await expect(ask(body({ output_count: '1' }))).rejects.toThrow('blockchair: output_count 1 differs from the 1 output(s) listed');
    await expect(ask(body({}, { inputs: undefined }))).rejects.toThrow('blockchair: unexpected response shape');
  });
});
