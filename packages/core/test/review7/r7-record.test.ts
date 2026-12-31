// Review 7 (round 3c, SPEC draft 6, section 7 rows route and bnb-transfer): the list rules, the 16 destination
// transactions, the link, the origin id. Every test documents a rule (it passes). SIMULATED sources only. No network.
import type { Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { invoiceAddress, invoiceId } from '../../src/invoice.js';
import { blockchairAddressSource, zecblockAddressSource } from '../../src/linkability.js';
import type { StatusResponse } from '../../src/route.js';
import { refHash } from '../../src/terms.js';
import { verifyReceipt, type VerifyResult } from '../two-nodes.js';
import { ASSET_ID_BNB, TOKENS_WITH_NATIVE } from '../../src/constants.js';
import { fakeChain, type FakeTransferTx } from '../fake-chain.js';
import { DEPOSIT, FACTORY, nativeTerms, PIN, REFUND, TXID } from '../helpers.js';
import { line, routeRec, run, sources, terms, type BnbOver } from '../review/harness.js';

const STATES = ['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'INCOMPLETE_DEPOSIT', 'PROCESSING', 'SUCCESS', 'REFUNDED', 'FAILED'] as const;
type State = (typeof STATES)[number];
const check = (r: VerifyResult, id: string): VerifyResult['checks'][number] => r.checks.find((c) => c.id === id)!;
/** Hashes with letters in them, so that a spelling in capitals is another text. */
const hashes = (n: number): Hex[] => Array.from({ length: n }, (_, i) => `0x${(0xabcd00 + i).toString(16).padStart(64, 'f')}` as Hex);
const spellings = (h: Hex): string[] => [h, h.slice(2), h.slice(2).toUpperCase(), `0x${h.slice(2).toUpperCase()}`, `0X${h.slice(2)}`, ` ${h}\n`];

/** Runs a record whose destination list is exactly `list`, and says which transactions the reader was asked for. */
async function withDest(list: unknown[], o: { status?: State; txs?: Record<string, FakeTransferTx>; chain?: BnbOver['chain']; origin?: unknown[]; /** The Zcash sources name the transaction of the receipt as the one that completed the amount. */ tied?: boolean } = {}): Promise<{ r: VerifyResult; asked: string[] }> {
  const rec = routeRec({ status: o.status }) as unknown as { swapDetails: Record<string, unknown> };
  rec.swapDetails.destinationChainTxHashes = list;
  if (o.origin) rec.swapDetails.originChainTxHashes = o.origin;
  const s = sources({ route: rec as unknown as StatusResponse, bnb: { txs: o.txs } });
  if (o.tied) for (const z of s.zcash) z.coveringPaymentTo = async () => TXID;
  const asked: string[] = [];
  for (const k of ['getTransactionReceipt', 'getTransaction'] as const) {
    const real = (s.bnb as unknown as Record<string, (a: { hash: string }) => Promise<unknown>>)[k]!;
    (s.bnb as unknown as Record<string, unknown>)[k] = async (a: { hash: string }) => { asked.push(a.hash); return real(a); };
  }
  return { r: await run(s), asked };
}
const entries = (hs: string[]): Array<{ hash: string }> => hs.map((hash) => ({ hash }));
/** Transactions that together pay exactly the amount due, one block each. */
const sharing = (hs: Hex[]): Record<string, FakeTransferTx> => {
  const part = terms.amount / BigInt(hs.length);
  return Object.fromEntries(hs.map((h, i) => [h, { block: 4000n + BigInt(i), logs: [{ value: i === 0 ? terms.amount - part * BigInt(hs.length - 1) : part }] }]));
};

describe('review 7, point 4: five entries at most in a text whose list length a remote side chooses', () => {
  const sizes: Array<[number, string | null]> = [[5, null], [6, 'and 1 more'], [7, 'and 2 more'], [2000, 'and 1995 more']];
  const counted = (text: string, more: string | null): void => {
    if (more === null) expect(text).not.toMatch(/and \d+ more/);
    else expect(text).toContain(more);
  };
  it('unreadable origin entries and unreadable destination entries, in every route state', async () => {
    for (const status of STATES) {
      for (const [n, more] of sizes) {
        const bad = Array.from({ length: n }, (_, i) => (i % 2 ? i : { hash: `text ${i}` }));
        const { r } = await withDest(bad, { status, origin: bad });
        for (const [id, list] of [['route', 'origin'], ['bnb-transfer', 'destination']] as const) {
          const text = check(r, id).actual;
          expect(text.match(/entry \d+: /g), `${status} ${id} ${n}`).toHaveLength(5);
          expect(text).toContain(`${list} hash list`);
          counted(text, more);
          expect(text.length).toBeLessThan(800);
        }
        expect(r.verdict.code).toBe('NOT_VERIFIABLE');
        expect(r.verdict.reason!.length).toBeLessThan(900);
      }
    }
  }, 60_000);

  it('native BNB: transactions without a direct transfer to the invoice address', async () => {
    const t = nativeTerms();
    const vault = invoiceAddress(t, PIN);
    const world = (hs: Hex[]) => verifyReceipt({ terms: t, depositAddress: DEPOSIT, zcashTxid: TXID }, {
      ...sources({ route: routeRec({ recipient: vault, asset: ASSET_ID_BNB, amount: t.amount.toString(), dest: hs }) }),
      allowedTokens: TOKENS_WITH_NATIVE,
      bnb: fakeChain({ factory: FACTORY, invoiceId: invoiceId(t, FACTORY), vault, token: t.token, payee: t.payee, amountDue: t.amount, expiry: t.expiry, refHash: refHash(t), defaultTime: Number(t.expiry) - 3600 }),
    });
    const seven = hashes(7);
    const c = check(await world(seven), 'bnb-transfer');
    expect(c.status).toBe('unavailable');
    expect(c.actual).toContain(`in ${seven.slice(0, 5).join(', ')}, and 2 more; transfers made inside a contract call`);
    const many = check(await world(hashes(17)), 'bnb-transfer');
    expect([many.status, many.url]).toEqual(['unavailable', null]);
    expect(many.actual).toContain('lists 17 different destination transactions');
  });

  it('both address lookups, fields that show use and fields that are not known, in lists of any length', async () => {
    const answer = (body: unknown): typeof fetch => (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
    const extra = (n: number): Record<string, unknown> => Object.fromEntries(Array.from({ length: n }, (_, i) => [`x${i}`, 1]));
    const zb = (d: Record<string, unknown>) => zecblockAddressSource(answer({ data: { address: REFUND, ...d }, meta: {} })).lookup(REFUND);
    const bc = (a: Record<string, unknown>) => blockchairAddressSource(answer({ context: { code: 200 }, data: { [REFUND]: { address: a } } })).lookup(REFUND);
    for (const [n, more] of sizes) {
      for (const got of [await zb(extra(n)), await bc(extra(n))]) {
        expect(got.outcome).toBe('COULD_NOT_CHECK');
        expect(got.detail.match(/x\d+/g)).toHaveLength(5);
        counted(got.detail, more);
      }
    }
    const used = { transaction_count: 1, output_count: 1, unspent_output_count: 1, received: 1, spent: 1, balance: 1, first_seen_receiving: 'a' };
    const b = await bc(used);
    expect([b.outcome, b.detail]).toEqual(['HAS_HISTORY', 'the answer shows use: address.transaction_count 1, address.output_count 1, address.unspent_output_count 1, address.received 1, address.spent 1, and 2 more']);
    const z = await zb({ txCount: 1, transactions: [1], totalReceived: 1, totalSent: 1, balance: 1, firstSeen: 'a', lastSeen: 'b' });
    expect(z.detail).toMatch(/balance 1, and 2 more$/);
  });
});

describe('review 7, point 5: at most 16 different destination transactions', () => {
  it('16 different ones in 96 spellings are 16 transactions: each is read once, and the payment is paid', async () => {
    const hs = hashes(16);
    const { r, asked } = await withDest(entries(hs.flatMap(spellings)), { txs: sharing(hs) });
    expect(r.verdict.code, `${line(r)} ${r.verdict.reason}`).toBe('PAID_ON_TIME_SHIELDED');
    expect([...asked].sort()).toEqual([...hs].sort());
    expect(check(r, 'bnb-transfer').url).toBe(`https://bscscan.com/tx/${hs[0]}`);
  });
  it('17 different ones: no transaction is read, unavailable, no link, NOT_VERIFIABLE; in every route state, also when one of them alone pays the amount', async () => {
    const hs = hashes(17);
    for (const status of STATES) {
      const { r, asked } = await withDest(entries(hs.flatMap(spellings)), { status, txs: { ...sharing(hs), [hs[0]!]: {} } });
      expect(asked, status).toEqual([]);
      expect([check(r, 'bnb-transfer').status, check(r, 'bnb-transfer').url, r.verdict.code, r.verdict.flags], status).toEqual(['unavailable', null, 'NOT_VERIFIABLE', []]);
      expect(check(r, 'bnb-transfer').actual).toContain('lists 17 different destination transactions');
      expect(check(r, 'settlement').status, status).not.toBe('pass');
    }
  });
  it('an honest record with one or two transactions is untouched', async () => {
    for (const n of [1, 2]) {
      const hs = hashes(n);
      const { r } = await withDest(entries(hs), { txs: sharing(hs) });
      expect(line(r)).toBe('PAID_ON_TIME_SHIELDED [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass]');
      expect(check(r, 'bnb-transfer').url).toContain(hs[0]);
    }
  });
});

describe('review 7, point 6: the link and the origin id, in every route state', () => {
  it('the link: the first transaction of a list read in full; none for an empty list, a list that is no list, or one unreadable entry anywhere', async () => {
    const [a, b] = hashes(2) as [Hex, Hex];
    for (const status of STATES) {
      expect(check((await withDest(entries([a, b]), { status, txs: sharing([a, b]) })).r, 'bnb-transfer').url, status).toBe(`https://bscscan.com/tx/${a}`);
      for (const list of [[], [{ hash: a }, 7], [7, { hash: a }], [{ hash: a }, { hash: `${b}0` }], 'text' as unknown as unknown[]]) {
        expect(check((await withDest(list, { status })).r, 'bnb-transfer').url, `${status} ${JSON.stringify(list)}`).toBeNull();
      }
    }
  });
  it('the origin id: any letter case, with or without 0x, at any place of the list; white space is no match and no problem of the list', async () => {
    const code: Record<State, string> = { PENDING_DEPOSIT: 'IN_PROGRESS', KNOWN_DEPOSIT_TX: 'IN_PROGRESS', INCOMPLETE_DEPOSIT: 'IN_PROGRESS', PROCESSING: 'IN_PROGRESS', SUCCESS: 'PAID_ON_TIME_SHIELDED', REFUNDED: 'REFUNDED', FAILED: 'NOT_VERIFIABLE' };
    const other = { hash: 'ee'.repeat(32) };
    const h = hashes(1);
    const at = async (status: State, sent: string): Promise<VerifyResult> => (await withDest(entries(h), { status, origin: [other, { hash: sent }], tied: true })).r;
    for (const status of STATES) {
      for (const sent of [TXID, TXID.toUpperCase(), `0x${TXID}`, `0X${TXID}`, `0x${TXID.toUpperCase()}`]) expect((await at(status, sent)).verdict.code, `${status} ${sent}`).toBe(code[status]);
      for (const sent of [` ${TXID}`, `${TXID} `, `0x${TXID}\n`, `\ufeff${TXID}`]) {
        const r = await at(status, sent);
        expect(r.verdict.code, `${status} ${JSON.stringify(sent)}`).toBe(status === 'SUCCESS' || status === 'REFUNDED' ? 'NOT_VERIFIABLE' : code[status]);
        expect(check(r, 'route').actual).not.toContain('cannot be read');
      }
    }
  });
});
