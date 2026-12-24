// Two forms of a finished route record, both seen on the live route on 2026-12-24, that have to end in a verdict:
// A. SUCCESS with an origin list that stays empty for good;
// B. the Zcash id of the refund of a surplus among the destination hashes.
// Everything here is SIMULATED (./review/harness.ts): fake sources with synthetic data, no network.
import { describe, expect, it } from 'vitest';
import type { StatusResponse } from '../src/route.js';
import { ROUTE_LISTS_NO_ZCASH_TX, type VerifyResult } from '../src/verify.js';
import { blockchairSource, zecblockSource, type ZcashSource, type ZcashTxInfo } from '../src/zcash/sources.js';
import { DEPOSIT, REFUND, TXID } from './helpers.js';
import { DEST, OTHER, OTHER_T, QUOTED, SETTLED_CODES, line, routeRec, run, sources, st, terms, zinfo, type Over, type RouteOver } from './review/harness.js';

const actual = (r: VerifyResult, id: string): string => r.checks.find((c) => c.id === id)!.actual;
const PAID = 'PAID_ON_TIME_SHIELDED [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass]';
/** A second transaction to the same deposit address. */
const SECOND = '5e'.repeat(32);

interface Src { tx?: ZcashTxInfo | null | Error; /** Other transactions the source knows. */ knows?: ZcashTxInfo[]; /** Ids for which it gives no answer. */ mute?: string[]; first?: string | null | Error }
/** A source that knows its transactions by their ids and, when `first` is given, says which one paid the address first. */
function src(name: string, o: Src = {}): ZcashSource {
  const tx = o.tx === undefined ? zinfo() : o.tx;
  return {
    name,
    getTx: async (id) => {
      if (o.mute?.includes(id)) throw new Error('rate limited');
      const other = o.knows?.find((x) => x.txid === id);
      if (other) return other;
      if (tx instanceof Error) throw tx;
      return tx !== null && tx.txid === id ? tx : null;
    },
    ...('first' in o
      ? {
          firstPaymentTo: async (address: string) => {
            expect(address).toBe(DEPOSIT);
            if (o.first instanceof Error) throw o.first;
            return o.first as string | null;
          },
        }
      : {}),
  };
}
const emptyOrigin = (o: RouteOver = {}): StatusResponse => routeRec({ origin: [], depositedAmount: QUOTED.toString(), ...o });
const two = (tx?: ZcashTxInfo | null | Error, first: string | null | Error = TXID): ZcashSource[] => [src('source-a', { tx, first }), src('source-b', { tx, first })];

describe('A. SUCCESS and an origin list without an entry', () => {
  it('is tied by the deposit address and the exact amount, and the check says so', async () => {
    const r = await run(sources({ route: emptyOrigin(), zcash: two() }));
    expect(line(r)).toBe(PAID);
    expect(actual(r, 'route')).toContain(ROUTE_LISTS_NO_ZCASH_TX);
    expect(actual(r, 'route')).toMatch(/one-time deposit address and the exact amount/);
    expect(r.verdict.reason).toBeNull();
    expect(r.checks.find((c) => c.id === 'route')!.expected).toMatch(/when that list is empty/);
  });
  it('a listed id is taken as before: nobody is asked about the address, and the text is unchanged', async () => {
    const zcash = two();
    for (const z of zcash) z.firstPaymentTo = async () => Promise.reject(new Error('must not be asked'));
    const r = await run(sources({ route: routeRec({ depositedAmount: '1' }), zcash }));
    expect(line(r)).toBe(PAID);
    expect(actual(r, 'route')).toBe('status SUCCESS');
  });
  it('what the transaction pays is the sum of its outputs to the address, compared exactly', async () => {
    const more = zinfo({ outputs: [{ address: DEPOSIT, valueZat: QUOTED }, { address: DEPOSIT, valueZat: 7n }, { address: OTHER_T, valueZat: 9n }] });
    expect(line(await run(sources({ route: emptyOrigin({ depositedAmount: (QUOTED + 7n).toString() }), zcash: two(more) })))).toBe(PAID);
    const r = await run(sources({ route: emptyOrigin(), zcash: two(more) }));
    expect([r.verdict.code, st(r, 'route')]).toEqual(['NOT_VERIFIABLE', 'fail']);
  });

  it.each([QUOTED - 1n, QUOTED + 1n, 2n * QUOTED, 1n])('another deposited amount fails: %s', async (amount) => {
    const r = await run(sources({ route: emptyOrigin({ depositedAmount: amount.toString() }), zcash: two() }));
    expect([r.verdict.code, st(r, 'route')]).toEqual(['NOT_VERIFIABLE', 'fail']);
    expect(r.verdict.reason).toBe(`route record does not match the terms or the deposit address: ${ROUTE_LISTS_NO_ZCASH_TX}, and it names ${amount} zatoshi as deposited, while this transaction pays the deposit address ${QUOTED}`);
  });
  it.each([undefined, null, '', '0', '-1500000', '1500000.0', '01500000', ' 1500000', '1.5e6', '0x16e360', 1_500_000, 1_500_000n, ['1500000'], {}, '2100000000000001', '9'.repeat(400)])(
    'a deposited amount that is missing or cannot be read contradicts nothing and passes nothing (case %#)',
    async (depositedAmount) => {
      const r = await run(sources({ route: emptyOrigin({ depositedAmount }), zcash: two() }));
      expect([r.verdict.code, st(r, 'route')]).toEqual(['NOT_VERIFIABLE', 'unavailable']);
      expect(r.verdict.reason).toMatch(/^route record not tied to this transaction: .*names no deposited amount that can be read/);
      expect(actual(r, 'route').length).toBeLessThan(400);
    },
  );
  it('a list with entries but without this transaction still fails, whatever the amount says; so does a list that is not there', async () => {
    const other = await run(sources({ route: emptyOrigin({ origin: ['ee'.repeat(32)] }), zcash: two() }));
    expect([other.verdict.code, st(other, 'route')]).toEqual(['NOT_VERIFIABLE', 'fail']);
    expect(other.verdict.reason).toMatch(/origin hashes do not contain the Zcash transaction id$/);
    for (const list of [null, undefined]) {
      const route = emptyOrigin();
      route.swapDetails.originChainTxHashes = list;
      const r = await run(sources({ route, zcash: two() }));
      expect([r.verdict.code, st(r, 'route')], String(list)).toEqual(['NOT_VERIFIABLE', 'fail']);
    }
    for (const list of [{}, '', 0]) {
      const route = emptyOrigin();
      route.swapDetails.originChainTxHashes = list;
      const r = await run(sources({ route, zcash: two() }));
      expect([r.verdict.code, st(r, 'route')], JSON.stringify(list)).toEqual(['NOT_VERIFIABLE', 'unavailable']);
    }
  });
  it('any other difference of the record still fails', async () => {
    for (const o of [{ recipient: OTHER }, { depositAddress: OTHER_T }, { amount: '1' }, { swapType: 'EXACT_INPUT' }, { amountIn: undefined }] as RouteOver[]) {
      const r = await run(sources({ route: emptyOrigin(o), zcash: two() }));
      expect([r.verdict.code, st(r, 'route')], JSON.stringify(o)).toEqual(['NOT_VERIFIABLE', 'fail']);
    }
  });
  it('the other states of the route stay as they are', async () => {
    const at = async (status: StatusResponse['status']): Promise<string> => (await run(sources({ route: emptyOrigin({ status, dest: [] }), zcash: two() }))).verdict.code;
    expect(await at('REFUNDED')).toBe('NOT_VERIFIABLE');
    expect(await at('FAILED')).toBe('NOT_VERIFIABLE');
    for (const s of ['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'INCOMPLETE_DEPOSIT', 'PROCESSING'] as const) expect(await at(s), s).toBe('IN_PROGRESS');
    const r = await run(sources({ route: emptyOrigin({ dest: [] }), zcash: two() }));
    expect([r.verdict.code, st(r, 'route')]).toEqual(['IN_PROGRESS', 'pending']);
  });

  it('transparent inputs stay visible: never shielded through this path', async () => {
    const t = zinfo({ transparentInputs: 1 });
    const r = await run(sources({ route: emptyOrigin(), zcash: two(t) }));
    expect(r.verdict).toMatchObject({ code: 'PAID_FROM_TRANSPARENT', flags: ['FUNDED_FROM_TRANSPARENT'] });
    // The sources differ in it: nothing is stated.
    const mixed = await run(sources({ route: emptyOrigin(), zcash: [src('source-a', { first: TXID }), src('source-b', { tx: t, first: TXID })] }));
    expect([mixed.verdict.code, st(mixed, 'route')]).toEqual(['NOT_VERIFIABLE', 'unavailable']);
    expect(mixed.verdict.reason).toMatch(/^Zcash sources disagree/);
  });
  it('a second transaction of the same amount cannot take over the receipt of the first', async () => {
    // The first one came from transparent funds and was converted. The second, from shielded funds, pays the same.
    const first = zinfo({ transparentInputs: 2 });
    const second = zinfo({ txid: SECOND, height: 3_700_001, blockTime: 1_798_000_075 });
    const zcash = ['source-a', 'source-b'].map((n) => src(n, { tx: first, knows: [second], first: TXID }));
    const s = sources({ route: emptyOrigin(), zcash });
    expect((await run(s)).verdict.code).toBe('PAID_FROM_TRANSPARENT');
    const taken = await run(s, { zcashTxid: SECOND });
    expect([taken.verdict.code, st(taken, 'route')]).toEqual(['NOT_VERIFIABLE', 'fail']);
    expect(taken.verdict.reason).toMatch(/source-a and source-b names? another transaction as the first payment to the deposit address$/);
    // Nobody can say which one was first: that is no contradiction, and it passes nothing.
    const mute = [src('source-a', { tx: first, knows: [second] }), src('source-b', { tx: first, knows: [second], first: new Error('rate limited') })];
    const unknown = await run(sources({ route: emptyOrigin(), zcash: mute }), { zcashTxid: SECOND });
    expect([unknown.verdict.code, st(unknown, 'route')]).toEqual(['NOT_VERIFIABLE', 'unavailable']);
    expect(unknown.verdict.reason).toMatch(/no Zcash source could say which transaction paid the deposit address first \(source-b: rate limited\)$/);
  });
  it.each([null, 'not an id', 'A1'.repeat(32), 7 as never, {} as never])('an answer about the first payment that names no id is no answer: %j', async (first) => {
    const r = await run(sources({ route: emptyOrigin(), zcash: two(undefined, first) }));
    expect([r.verdict.code, st(r, 'route')]).toEqual(['NOT_VERIFIABLE', 'unavailable']);
  });
  it('one source that names another first payment outweighs one that names this', async () => {
    const r = await run(sources({ route: emptyOrigin(), zcash: [src('source-a', { first: TXID }), src('source-b', { first: SECOND })] }));
    expect(st(r, 'route')).toBe('fail');
  });

  const down = new Error('rate limited');
  const CASES: Array<[string, ZcashSource[], string, RegExp]> = [
    ['no source answers', two(down), 'unavailable', /^no Zcash source could be read/],
    ['no source knows the transaction', two(null), 'pending', /not confirmed by any source/],
    ['it waits for a block', two(zinfo({ height: null, blockTime: null })), 'pending', /not confirmed by any source/],
    ['one of two does not know it', [src('source-a', { first: TXID }), src('source-b', { tx: null })], 'pending', /^only source-a confirms/],
    ['it pays somebody else', two(zinfo({ outputs: [{ address: OTHER_T, valueZat: QUOTED }] })), 'fail', /pays the deposit address 0$/],
  ];
  it.each(CASES)('%s', async (_, zcash, status, reason) => {
    const r = await run(sources({ route: emptyOrigin(), zcash }));
    expect([r.verdict.code, st(r, 'route')]).toEqual(['NOT_VERIFIABLE', status]);
    expect(r.verdict.reason).toMatch(reason);
  });
  it('one source alone gives the verdict of one source', async () => {
    const r = await run(sources({ route: emptyOrigin(), zcash: [src('source-a', { first: TXID }), src('source-b', { tx: down })] }));
    expect(r.verdict.code).toBe('PAID_ON_TIME_SHIELDED_ONE_SOURCE');
  });
  it('one source alone says which payment was first: never the verdict of two sources, and every text names that source', async () => {
    // The payment came from transparent funds. A later one from shielded funds pays the same, and source-a names it falsely.
    const zcash = [src('source-a', { first: TXID }), src('source-b')];
    for (const zs of [zcash, [src('source-a'), src('source-b', { first: TXID })], [src('source-a', { first: TXID }), src('source-b', { first: new Error('rate limited') })]]) {
      const by = zs.find((z) => z.firstPaymentTo)!.name;
      const r = await run(sources({ route: emptyOrigin(), zcash: zs }));
      expect(line(r)).toBe('PAID_ON_TIME_SHIELDED_ONE_SOURCE [terms:pass route:pass zcash-a:pass zcash-b:unavailable bnb-transfer:pass settlement:pass] {SINGLE_ZCASH_SOURCE}');
      const said = `that this transaction was the first payment to the deposit address is said by ${by} alone`;
      expect(actual(r, 'zcash-b')).toContain(`the same as source-a; ${said}`);
      expect(r.trust.statement).toMatch(new RegExp(`come from source-a and source-b, .* That this transaction was the first payment to the deposit address is said by ${by} alone\\.$`));
      expect(r.trust.zcashTxMapping).toEqual(['source-a', 'source-b']);
    }
    // The other verdicts keep their code and carry the flag.
    const t = zinfo({ transparentInputs: 1 });
    const r = await run(sources({ route: emptyOrigin(), zcash: [src('source-a', { tx: t, first: TXID }), src('source-b', { tx: t })] }));
    expect([r.verdict.code, r.verdict.flags, st(r, 'zcash-b')]).toEqual(['PAID_FROM_TRANSPARENT', ['FUNDED_FROM_TRANSPARENT', 'SINGLE_ZCASH_SOURCE'], 'fail']);
  });
  it('two sources that name it: nobody is said to be alone', async () => {
    const r = await run(sources({ route: emptyOrigin(), zcash: two() }));
    expect([r.verdict.code, r.verdict.flags]).toEqual(['PAID_ON_TIME_SHIELDED', []]);
    expect(actual(r, 'route')).toMatch(/is the first payment to it \(source-a and source-b\)$/);
    expect(JSON.stringify(r.checks) + r.trust.statement).not.toMatch(/alone/);
    expect(r.checks.find((c) => c.id === 'zcash-b')!.expected).toMatch(/names it as the first payment to the deposit address$/);
    expect((await run(sources())).checks.find((c) => c.id === 'zcash-b')!.expected).not.toMatch(/first payment/);
  });
  it('a deposit below the quoted amount still fails', async () => {
    const less = zinfo({ outputs: [{ address: DEPOSIT, valueZat: QUOTED - 5n }] });
    const r = await run(sources({ route: emptyOrigin({ depositedAmount: (QUOTED - 5n).toString() }), zcash: two(less) }));
    expect([r.verdict.code, st(r, 'zcash-a')]).toEqual(['NOT_VERIFIABLE', 'fail']);
  });
});

describe('ZecBlock names the first payment to an address', () => {
  const body = (over: object = {}, meta: object = {}): unknown => ({ data: { address: DEPOSIT, firstFunding: { txid: TXID }, ...over }, meta: { network: 'mainnet', ...meta } });
  const ask = (json: unknown, status = 200): Promise<string | null> => {
    const s = zecblockSource((async (url: string) => {
      expect(url).toBe(`https://api.zecblock.com/v1/addresses/${DEPOSIT}`);
      return new Response(JSON.stringify(json), { status });
    }) as unknown as typeof fetch);
    return s.firstPaymentTo!(DEPOSIT);
  };
  it('reads the id, and null when there is no payment', async () => {
    expect(await ask(body())).toBe(TXID);
    expect(await ask(body({ firstFunding: null }))).toBeNull();
    expect(await ask({}, 404)).toBeNull();
  });
  it.each([{}, body({ address: REFUND }), body({ firstFunding: undefined }), body({ firstFunding: { txid: 'x' } }), body({ firstFunding: [] }), body({}, { network: 'testnet' }), body({}, { network: undefined })])('refuses anything else: %j', async (json) => {
    await expect(ask(json)).rejects.toThrow(/^zecblock: /);
  });
  it('asks nothing about a text that is no address', async () => {
    await expect(zecblockSource((async () => { throw new Error('asked'); }) as never).firstPaymentTo!('t1x')).rejects.toThrow('not a mainnet transparent address');
  });
});

describe('Blockchair names the first payment to an address', () => {
  // The form of the live answer of 2026-12-24: newest first, one entry for each transaction, with what it changed.
  const at = (block_id: number, hash: string, balance_change: number): object => ({ block_id, hash, time: '2026-12-24 01:02:03', balance_change });
  const SPEND = 'c4'.repeat(32);
  const usual = [at(3_700_004, SPEND, -1_500_000), at(3_700_000, TXID, 1_500_000)];
  const body = (transactions: unknown = usual, o: { count?: unknown; code?: unknown; address?: string } = {}): unknown => ({
    data: { [o.address ?? DEPOSIT]: { address: { transaction_count: 'count' in o ? o.count : (transactions as unknown[]).length }, transactions } },
    context: { code: 'code' in o ? o.code : 200 },
  });
  const ask = (json: unknown, status = 200): Promise<string | null> => {
    const s = blockchairSource((async (url: string) => {
      expect(url).toBe(`https://api.blockchair.com/zcash/dashboards/address/${DEPOSIT}?transaction_details=true&limit=100,0`);
      return new Response(JSON.stringify(json), { status });
    }) as unknown as typeof fetch);
    return s.firstPaymentTo!(DEPOSIT);
  };
  it('takes the payment in the lowest block, whatever the order of the list', async () => {
    expect(await ask(body())).toBe(TXID);
    expect(await ask(body([...usual].reverse()))).toBe(TXID);
    expect(await ask(body([at(3_700_009, SECOND, 5), ...usual]))).toBe(TXID);
    // Spent in the block in which it came.
    expect(await ask(body([at(3_700_000, SPEND, -1_500_000), at(3_700_000, TXID, 1_500_000)]))).toBe(TXID);
  });
  it('null when no payment is in a block', async () => {
    expect(await ask(body([]))).toBeNull();
    expect(await ask(body([at(-1, TXID, 1_500_000)]))).toBeNull();
    expect(await ask({}, 404)).toBeNull();
    expect(await ask({ data: null, context: { code: 200 } })).toBeNull();
  });
  it('does not guess: two payments in one block, a list that is cut, a lowest block without a payment', async () => {
    await expect(ask(body([at(3_700_000, SECOND, 1_500_000), at(3_700_000, TXID, 1_500_000)]))).rejects.toThrow('blockchair: several payments in the first block, and their order is not known');
    await expect(ask(body(usual, { count: 101 }))).rejects.toThrow('blockchair: the answer lists 2 of the 101 transactions of the address');
    await expect(ask(body([at(3_699_000, SPEND, -1), ...usual]))).rejects.toThrow(/^blockchair: /);
  });
  it.each([
    {}, body(usual, { code: 402 }), body(usual, { code: undefined }), body(usual, { address: REFUND, count: 2 }), body(usual, { count: '2' }), body(usual, { count: undefined }), body({}, { count: 0 }), body([7]),
    body([at(0, TXID, 5)]), body([at(1.5, TXID, 5)]), body([at(3_700_000, 'x', 5)]), body([{ ...at(3_700_000, TXID, 5), balance_change: '5' }]),
  ])('refuses anything else (case %#)', async (json) => {
    await expect(ask(json)).rejects.toThrow(/^blockchair: /);
  });
  it('asks nothing about a text that is no address', async () => {
    await expect(blockchairSource((async () => { throw new Error('asked'); }) as never).firstPaymentTo!('t1x')).rejects.toThrow('not a mainnet transparent address');
  });
});

describe('B. the refund of a surplus among the destination hashes', () => {
  const BACK = 'ab'.repeat(32);
  const missing = { [`0x${BACK}`]: { missing: true } };
  // The numbers follow a real record: refundedAmount is what was deposited and not used, less the expected fee, and the
  // transaction pays more than that, because the fee was lower. Here 80000 were not used, and 8000 is the expected fee.
  const surplus = { depositedAmount: QUOTED.toString(), usedAmount: (QUOTED - 80_000n).toString(), refundedAmount: '72000' };
  /** The bridge pays the refund from its own transparent funds, after the deposit. */
  const refund = (over: Partial<ZcashTxInfo> = {}): ZcashTxInfo => zinfo({ txid: BACK, height: 3_700_009, blockTime: 1_798_000_600, transparentInputs: 3, outputs: [{ address: REFUND, valueZat: 75_000n }], ...over });
  const rec = (o: RouteOver = {}): StatusResponse => routeRec({ dest: [DEST, BACK], ...surplus, ...o });
  const know = (x: ZcashTxInfo[] = [refund()]): ZcashSource[] => [src('source-a', { knows: x }), src('source-b', { knows: x })];
  const play = (o: RouteOver = {}, zcash = know(), bnb: Over['bnb'] = {}): Promise<VerifyResult> => run(sources({ route: rec(o), zcash, bnb: { txs: missing, ...bnb } }));

  it('does not keep a delivered payment pending, and is named', async () => {
    const r = await play();
    expect(line(r)).toBe(PAID);
    expect(actual(r, 'bnb-transfer')).toMatch(/^received \d+ in 1 transaction\(s\); amount reached at \d+ \(on time\); .*refund of the surplus/);
    expect(r.checks.find((c) => c.id === 'bnb-transfer')!.url).toBe(`https://bscscan.com/tx/${DEST}`);
  });
  it('also when it is listed first or written with 0x, and when the other source gives no answer about it', async () => {
    for (const dest of [[BACK, DEST], [DEST, `0x${BACK.toUpperCase()}`]]) {
      const r = await play({ dest });
      expect(line(r), dest.join()).toBe(PAID);
      expect(r.checks.find((c) => c.id === 'bnb-transfer')!.url).toBe(`https://bscscan.com/tx/${DEST}`);
    }
    const r = await play({}, [src('source-a', { mute: [BACK] }), src('source-b', { knows: [refund()] })]);
    expect(line(r)).toBe(PAID);
    expect(actual(r, 'bnb-transfer')).toMatch(/\(source-b\): the refund of the surplus that the record names$/);
  });
  it('a refund to a shielded address cannot be read on Zcash: the record and the transaction are the evidence', async () => {
    const r = await play({ refundTo: `u1${'q'.repeat(100)}` }, know([refund({ outputs: [] })]));
    expect(line(r)).toBe(PAID);
    expect(actual(r, 'bnb-transfer')).toMatch(/\(source-a and source-b\): taken for the refund of the surplus that the record names; its refund address is shielded, so the amount and the receiver cannot be read$/);
  });
  it('a refund to a transparent address may take all that was not used, and may be less than the record expected', async () => {
    for (const valueZat of [80_000n, 72_000n, 60_000n]) expect(line(await play({}, know([refund({ outputs: [{ address: REFUND, valueZat }] })]))), `${valueZat}`).toBe(PAID);
  });
  it('together with an empty origin list', async () => {
    const zcash = know();
    for (const z of zcash) z.firstPaymentTo = async () => TXID;
    expect(line(await play({ origin: [], depositedAmount: QUOTED.toString() }, zcash))).toBe(PAID);
  });
  it('the settlement is still compared with the delivery', async () => {
    expect((await play({}, know(), { settle: [] })).verdict.code).toBe('AWAITING_SETTLEMENT');
  });

  const less = terms.amount - 1n;
  const PENDING: Array<[string, () => Promise<VerifyResult>]> = [
    ['no Zcash source knows it', () => play({}, know([]))],
    ['no Zcash source answers about it', () => play({}, ['source-a', 'source-b'].map((n) => src(n, { mute: [BACK] })))],
    ['one source knows it and the other does not', () => play({}, [src('source-a'), src('source-b', { knows: [refund()] })])],
    ['one source has it in a block and for the other it waits for one', () => play({}, [src('source-a', { knows: [refund()] }), src('source-b', { knows: [refund({ height: null, blockTime: null })] })])],
    ['the sources report it with other outputs', () => play({}, [src('source-a', { knows: [refund({ outputs: [{ address: DEPOSIT, valueZat: 1n }] })] }), src('source-b', { knows: [refund()] })])],
    ['the sources report it with other amounts that would both fit', () => play({}, [src('source-a', { knows: [refund({ outputs: [{ address: REFUND, valueZat: 74_000n }] })] }), src('source-b', { knows: [refund()] })])],
    ['the refund address is shielded and one source does not know it', () => play({ refundTo: `u1${'q'.repeat(100)}` }, [src('source-a'), src('source-b', { knows: [refund({ outputs: [] })] })])],
    ['it waits for a block', () => play({}, know([refund({ height: null, blockTime: null })]))],
    ['it is older than the deposit', () => play({}, know([refund({ height: 3_699_999 })]))],
    ['the record names no refunded amount', () => play({ refundedAmount: '0' })],
    ['the refunded amount is missing', () => play({ refundedAmount: null })],
    ['the refunded amount cannot be read', () => play({ refundedAmount: 72_000 })],
    ['it pays nothing to the refund address', () => play({}, know([refund({ outputs: [{ address: DEPOSIT, valueZat: 75_000n }] })]))],
    ['it pays the refund address more than was not used', () => play({}, know([refund({ outputs: [{ address: REFUND, valueZat: 80_001n }] })]))],
    ['the record does not say how much was used', () => play({ usedAmount: undefined })],
    ['the record does not say how much was deposited', () => play({ depositedAmount: 'some' })],
    ['the record says that all was used', () => play({ usedAmount: QUOTED.toString() })],
    ['the record names no refund address', () => play({ refundTo: undefined })],
    ['the refund address is no Zcash address', () => play({ refundTo: '0x1111111111111111111111111111111111111111' })],
    ['the deliveries do not cover the terms', () => play({}, know(), { tx: { logs: [{ value: less }] } })],
    ['there are two of them', () => run(sources({ route: rec({ dest: [DEST, BACK, 'cd'.repeat(32)] }), zcash: know([refund(), refund({ txid: 'cd'.repeat(32) })]), bnb: { txs: { ...missing, [`0x${'cd'.repeat(32)}`]: { missing: true } } } }))],
    ['it is the payment itself', () => run(sources({ route: rec({ dest: [DEST, TXID] }), zcash: [src('source-a'), src('source-b')], bnb: { txs: { [`0x${TXID}`]: { missing: true } } } }))],
    ['nothing else was delivered', () => play({ dest: [BACK] })],
  ];
  it.each(PENDING)('keeps the caution of before when %s', async (_, go) => {
    const r = await go();
    expect([r.verdict.code, st(r, 'bnb-transfer')], line(r)).toEqual(['IN_PROGRESS', 'pending']);
    expect(SETTLED_CODES).not.toContain(r.verdict.code);
  });
  it('while it is not accounted for, the texts say that the money came and what is open', async () => {
    const r = await play({}, know([]));
    const came = `received ${terms.amount} in 1 transaction(s); amount reached at `;
    expect(actual(r, 'bnb-transfer')).toMatch(new RegExp(`^${came.replace(/[()]/g, '\\$&')}\\d+ \\(on time\\); not accounted for yet: 1 more entry of the list \\(${BACK}\\): BNB Chain does not know it, and it is not shown to be the Zcash refund of a surplus$`));
    expect(r.verdict.reason).toBe(`the route reports SUCCESS and its destination list is not accounted for in full yet: ${actual(r, 'bnb-transfer')}`);
    // The settlement check read the transfer too, and may not say that it did not.
    expect(actual(r, 'settlement')).toContain('not every destination entry of this receipt is accounted for, so it cannot be told whether the record covers this payment');
    expect(JSON.stringify([r.checks, r.verdict])).not.toMatch(/not visible|no destination transfer of this receipt was read/);
    expect(r.checks.find((c) => c.id === 'bnb-transfer')!.url).toBe(`https://bscscan.com/tx/${DEST}`);
  });
  it('a transfer that is still missing is said to be not visible, as before', async () => {
    const r = await play({}, know([]), { tx: { logs: [{ value: less }] } });
    expect(actual(r, 'bnb-transfer')).toBe(`destination transaction 0x${BACK} is not visible on BNB Chain yet`);
  });
  it('an entry that BNB Chain knows is judged there, whatever Zcash says', async () => {
    const r = await play({}, know(), { txs: { [`0x${BACK}`]: { status: 'reverted' } } });
    expect([r.verdict.code, st(r, 'bnb-transfer')]).toEqual(['NOT_VERIFIABLE', 'fail']);
  });
  it('a late delivery stays late', async () => {
    const r = await play({}, know(), { tx: { time: Number(terms.expiry) + 60 } });
    expect(r.verdict.code).toBe('PAID_LATE');
  });
});
