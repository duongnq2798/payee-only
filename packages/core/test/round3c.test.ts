// Round 3c: the rules SPEC draft 6 adds or changes (its section 15).
// One test (or more) per rule; each fails when its rule is switched off.
// Everything here is SIMULATED (fake sources, ./review/harness.ts, ./fake-chain.ts). No network.
import type { Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import * as entry from '../src/index.js';
import { MAX_DESTINATION_TRANSACTIONS } from '../src/constants.js';
import { remoteText, shownEntries } from '../src/errors.js';
import { zecblockAddressSource } from '../src/linkability.js';
import type { StatusResponse } from '../src/route.js';
import { hiddenCharacterIn } from '../src/terms.js';
import type { VerifyResult } from '../src/verify.js';
import type { FakeTransferTx } from './fake-chain.js';
import { REFUND, TXID } from './helpers.js';
import { line, routeRec, run, sources, st, terms } from './review/harness.js';

const STATES = ['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'INCOMPLETE_DEPOSIT', 'PROCESSING', 'SUCCESS', 'REFUNDED', 'FAILED'] as const;
const check = (r: VerifyResult, id: string): VerifyResult['checks'][number] => r.checks.find((c) => c.id === id)!;
/** `n` different destination hashes, all lowercase with 0x. */
const hashes = (n: number): Hex[] => Array.from({ length: n }, (_, i) => `0x${(0xd000 + i).toString(16).padStart(64, '0')}` as Hex);
/** The same transaction model for every hash of a list. */
const each = (list: Hex[], tx: (i: number) => FakeTransferTx): Record<string, FakeTransferTx> => Object.fromEntries(list.map((h, i) => [h, tx(i)]));
const hex = (cp: number): string => cp.toString(16).toUpperCase().padStart(4, '0');

// ---------------------------------------------------------------------------------------------------------------
describe('draft 6: what remoteText writes out is what a reference may not hold, by Unicode property', () => {
  // The rule written down a second time, one property at a time, so that a change of the one constant is seen here.
  const hidden = (ch: string, cp: number): boolean =>
    [/^\p{Cc}$/u, /^\p{Cf}$/u, /^\p{Cs}$/u, /^\p{Co}$/u, /^\p{Zl}$/u, /^\p{Zp}$/u, /^\p{Default_Ignorable_Code_Point}$/u].some((re) => re.test(ch)) || (/^\p{Zs}$/u.test(ch) && cp !== 0x20) || cp === 0x2800;

  it('every code point of the planes 0, 1, 2, 14 and 16: written out exactly when the reference rule refuses it', () => {
    let out = 0;
    const wrong: string[] = [];
    for (const plane of [0, 1, 2, 14, 16]) {
      for (let cp = plane * 0x10000; cp < (plane + 1) * 0x10000; cp++) {
        const ch = String.fromCodePoint(cp);
        const want = hidden(ch, cp);
        const shown = remoteText(ch);
        const expected = want ? (cp > 0xffff ? `\\u{${cp.toString(16).toUpperCase()}}` : `\\u${hex(cp)}`) : ch;
        if (shown !== expected || (hiddenCharacterIn(ch) !== null) !== want) wrong.push(`U+${hex(cp)}`);
        if (want) out++;
      }
    }
    expect(wrong.slice(0, 20)).toEqual([]);
    // the private use area alone has 6,400 code points in plane 0 and 65,534 in plane 16
    expect(out).toBeGreaterThan(70_000);
  }, 60_000);
  it('the characters that draft 5 left as they are', () => {
    const cases: Array<[number, string]> = [
      [0x00a0, '\\u00A0'], [0x00ad, '\\u00AD'], [0x034f, '\\u034F'], [0x061c, '\\u061C'], [0x115f, '\\u115F'], [0x180e, '\\u180E'], [0x2060, '\\u2060'], [0x2064, '\\u2064'], [0x206f, '\\u206F'],
      [0x2800, '\\u2800'], [0x3164, '\\u3164'], [0xe000, '\\uE000'], [0xfe0f, '\\uFE0F'], [0xfff9, '\\uFFF9'], [0xe0001, '\\u{E0001}'], [0xe007f, '\\u{E007F}'],
    ];
    for (const [cp, want] of cases) expect(remoteText(`a${String.fromCodePoint(cp)}b`), `U+${hex(cp)}`).toBe(`a${want}b`);
  });
  it('a whole surrogate pair is shown; a surrogate without its other half is written out, at the cut as well', () => {
    expect(remoteText('ok \u{1F600}')).toBe('ok \u{1F600}');
    expect(remoteText('a\uD83Db')).toBe('a\\uD83Db');
    expect(remoteText('a\uDE00b')).toBe('a\\uDE00b');
    expect(remoteText('\uDE00\uD83D')).toBe('\\uDE00\\uD83D'); // the halves in the wrong order are no pair
    const s = `${'x'.repeat(79)}\uD83Dyyy`; // a lone half on character 80
    expect(remoteText(s)).toBe(`${'x'.repeat(79)}\\uD83D… (${s.length} characters)`);
  });
  it('what people read stays as it is: Vietnamese, Japanese, right-to-left letters, currency signs, combining marks', () => {
    for (const s of ['Tiếng Việt', 'e\u0301', '日本語', 'שלום', 'سلام', '1.5 USDT ≈ 0,002 ZEC €', 'a b']) expect(remoteText(s)).toBe(s);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('draft 6: a text shows at most five entries of a list whose length the remote side chooses', () => {
  it('shownEntries: up to five are all shown, from six on five and the count of the rest', () => {
    const xs = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    expect(shownEntries([])).toBe('');
    expect(shownEntries(xs.slice(0, 1))).toBe('a');
    expect(shownEntries(xs.slice(0, 5))).toBe('a; b; c; d; e');
    expect(shownEntries(xs.slice(0, 6))).toBe('a; b; c; d; e; and 1 more');
    expect(shownEntries(xs, ', ')).toBe('a, b, c, d, e, and 2 more');
    expect('shownEntries' in entry).toBe(false); // internal
  });

  // Seven destination transactions that cannot be used, for each reason the transfer check has.
  const seven = hashes(7);
  const cases: Array<[string, (i: number) => FakeTransferTx, string, string]> = [
    ['reads that fail', () => ({ throwReceipt: true }), 'unavailable', 'NOT_VERIFIABLE'],
    ['transactions not visible yet', () => ({ missing: true }), 'pending', 'IN_PROGRESS'],
    ['transactions that reverted', () => ({ status: 'reverted' }), 'fail', 'NOT_VERIFIABLE'],
    ['transactions without a transfer to the invoice address', () => ({ logs: [] }), 'fail', 'NOT_VERIFIABLE'],
  ];
  for (const [name, tx, status, code] of cases) {
    it(`bnb-transfer, ${name}: five hashes and "and 2 more"`, async () => {
      const r = await run(sources({ route: routeRec({ dest: seven }), bnb: { txs: each(seven, tx) } }));
      const c = check(r, 'bnb-transfer');
      expect(c.status, line(r)).toBe(status);
      expect(r.verdict.code, line(r)).toBe(code);
      for (const h of seven.slice(0, 5)) expect(c.actual).toContain(h);
      for (const h of seven.slice(5)) expect(c.actual).not.toContain(h);
      expect(c.actual).toContain('and 2 more');
      for (const h of seven.slice(5)) expect(r.verdict.reason ?? '').not.toContain(h);
    });
  }
  it('an address answer with seven unknown fields that carry values: five are named', async () => {
    const lookup = (extra: Record<string, unknown>): ReturnType<ReturnType<typeof zecblockAddressSource>['lookup']> => {
      const body = { data: { address: REFUND, type: 'transparent', txCount: 0, transactions: [], totalReceived: 0, balance: 0, ...extra }, meta: { network: 'mainnet', stale: false } };
      return zecblockAddressSource((async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch).lookup(REFUND);
    };
    const unknown = await lookup(Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`unknownField${i}`, i + 1])));
    expect(unknown.outcome).toBe('COULD_NOT_CHECK');
    expect(unknown.detail).toBe('the answer carries a value this check cannot read as "no use": unknownField0, unknownField1, unknownField2, unknownField3, unknownField4, and 2 more');
    // the same bound for the fields that show use, in a list the service can make as long as it likes
    const used = await lookup({ txCount: 3, transactions: [1], totalReceived: 5, totalSent: 5, balance: 5, firstSeen: 'x', lastSeen: 'y' });
    expect(used.outcome).toBe('HAS_HISTORY');
    expect(used.detail).toMatch(/, and 2 more$/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('draft 6: at most 16 destination transactions of one record are read', () => {
  const share = (n: number): bigint => terms.amount / BigInt(n);
  /** `n` transactions that together pay exactly the amount due. */
  const paying = (list: Hex[]): Record<string, FakeTransferTx> =>
    each(list, (i) => ({ block: 4000n + BigInt(i), logs: [{ value: i === 0 ? terms.amount - share(list.length) * BigInt(list.length - 1) : share(list.length) }] }));

  it('the limit is part of the package', () => {
    expect(MAX_DESTINATION_TRANSACTIONS).toBe(16);
    expect(entry.MAX_DESTINATION_TRANSACTIONS).toBe(16);
  });
  it('16 transactions that together pay the amount: read and paid, with a link', async () => {
    const list = hashes(16);
    const r = await run(sources({ route: routeRec({ dest: list }), bnb: { txs: paying(list) } }));
    expect(r.verdict.code, `${line(r)} ${r.verdict.reason}`).toBe('PAID_ON_TIME_SHIELDED');
    expect(check(r, 'bnb-transfer').actual).toContain('in 16 transaction(s)');
    expect(check(r, 'bnb-transfer').url).toContain(list[0]);
  });
  it('17 different transactions: nothing is read, the check is unavailable without a link, NOT_VERIFIABLE in every route state', async () => {
    const list = hashes(17);
    for (const status of STATES) {
      const s = sources({ route: routeRec({ dest: list, status }), bnb: { txs: paying(list) } });
      const bnb = s.bnb as unknown as { getTransactionReceipt: (a: { hash: Hex }) => Promise<unknown> };
      const asked: Hex[] = [];
      const read = bnb.getTransactionReceipt;
      bnb.getTransactionReceipt = async (a) => {
        asked.push(a.hash);
        return read(a);
      };
      const r = await run(s);
      const c = check(r, 'bnb-transfer');
      expect(asked.filter((h) => list.includes(h)), status).toEqual([]);
      expect(c.status, status).toBe('unavailable');
      expect(c.url, status).toBeNull();
      expect(c.actual, status).toBe('the route record lists 17 different destination transactions; more than 16 are not read, and nothing is stated from a part of them');
      expect(r.verdict.code, status).toBe('NOT_VERIFIABLE');
    }
  });
  it('the count is of DIFFERENT transactions: 40 entries that name 16 are read', async () => {
    const list = hashes(16);
    const dest = Array.from({ length: 40 }, (_, i) => (i % 3 === 0 ? (list[i % 16] as string).toUpperCase().replace('0X', '0x') : (list[i % 16] as string)));
    const r = await run(sources({ route: routeRec({ dest }), bnb: { txs: paying(list) } }));
    expect(r.verdict.code, `${line(r)} ${r.verdict.reason}`).toBe('PAID_ON_TIME_SHIELDED');
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('draft 6: the link of bnb-transfer is given only when the destination list was read in full', () => {
  it('a good list: the link of the first transaction, also while the transaction is not visible or the read fails', async () => {
    const [h] = hashes(1) as [Hex];
    for (const tx of [{}, { missing: true }, { throwReceipt: true }] as FakeTransferTx[]) {
      const r = await run(sources({ route: routeRec({ dest: [h] }), bnb: { txs: { [h]: tx } } }));
      expect(check(r, 'bnb-transfer').url, JSON.stringify(tx)).toContain(h);
    }
  });
  it('a readable entry next to one that cannot be read: no link', async () => {
    const [h] = hashes(1) as [Hex];
    const rec = routeRec({ dest: [h] }) as unknown as { swapDetails: { destinationChainTxHashes: unknown[] } };
    for (const bad of [7, null, {}, { hash: 'pending' }]) {
      rec.swapDetails.destinationChainTxHashes = [{ hash: h }, bad];
      const r = await run(sources({ route: rec as unknown as StatusResponse, bnb: { txs: { [h]: {} } } }));
      expect(check(r, 'bnb-transfer').status, JSON.stringify(bad)).toBe('unavailable');
      expect(check(r, 'bnb-transfer').url, JSON.stringify(bad)).toBeNull();
      expect(r.verdict.code, JSON.stringify(bad)).toBe('NOT_VERIFIABLE');
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('draft 6: an origin id is compared as the route sent it', () => {
  it('any letter case, with or without 0x: a match; white space around it: readable, no match, NOT_VERIFIABLE', async () => {
    for (const origin of [TXID, TXID.toUpperCase(), `0x${TXID}`, `0X${TXID.toUpperCase()}`]) {
      const r = await run(sources({ route: routeRec({ origin: [origin] }) }));
      expect(st(r, 'route'), origin).toBe('pass');
    }
    for (const origin of [` ${TXID}`, `${TXID} `, `${TXID}\n`]) {
      const r = await run(sources({ route: routeRec({ origin: [origin] }) }));
      expect(st(r, 'route'), JSON.stringify(origin)).not.toBe('pass');
      expect(r.verdict.code, JSON.stringify(origin)).toBe('NOT_VERIFIABLE');
    }
  });
});
