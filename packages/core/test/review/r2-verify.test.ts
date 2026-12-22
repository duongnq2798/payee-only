// R2 review, check 5: verifyReceipt must not produce an accepting verdict from inconsistent data.
// SIMULATED sources only. Updated for SPEC draft 2: the tests that pinned "CURRENT BEHAVIOUR (P2 ...)" now state the
// rule that replaced that behaviour, and the fault matrix is a property test over combinations of source faults.
import { describe, expect, it } from 'vitest';
import { ASSET_ID_BNB } from '../../src/constants.js';
import { newCalls } from '../fake-chain.js';
import { DEPOSIT, PAYEE, TXID } from '../helpers.js';
import {
  DEST, EXPIRY, OTHER, OTHER_T, PAID_CODES, QUOTED, SETTLED_CODES, VAULT, line, routeRec, run, sources, st, terms, zinfo,
  type BnbOver, type FakeTx, type SettleEv, type ZRes,
} from './harness.js';
import type { StatusResponse } from '../../src/route.js';

describe('R2 verify: baseline', () => {
  it('consistent data gives PAID_ON_TIME_SHIELDED with six passes', async () => {
    const r = await run(sources());
    expect(line(r)).toBe('PAID_ON_TIME_SHIELDED [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass]');
  });
  it('reads the record with eth_call and the history from the receipts of the settled block; it never asks for logs', async () => {
    const calls = newCalls();
    await run(sources({ bnb: { calls } }));
    expect(calls.contract).toEqual(['invoices', 'statusOf']);
    expect(calls.blockReceipts).toEqual([5001n]);
    expect(calls.getLogs).toEqual([]);
  });
});

describe('R2 verify: inconsistent data never yields an accepting verdict', () => {
  const notAccepted = async (o: Parameters<typeof sources>[0], input = {}): Promise<Awaited<ReturnType<typeof run>>> => {
    const r = await run(sources(o), input);
    expect(PAID_CODES as readonly string[], line(r)).not.toContain(r.verdict.code);
    return r;
  };
  it('transaction id not among the origin hashes', async () => {
    const r = await notAccepted({ route: routeRec({ origin: ['ff'.repeat(32)] }) });
    expect(st(r, 'route')).toBe('fail');
    await notAccepted({ route: routeRec({ origin: [] }) });
    // a prefix or a longer string that contains the id is not the id
    await notAccepted({ route: routeRec({ origin: [TXID.slice(0, 62)] }) });
    await notAccepted({ route: routeRec({ origin: [`${TXID}00`] }) });
  });
  it('route recipient, destination asset or amount differ from the terms', async () => {
    for (const route of [
      routeRec({ recipient: OTHER }),
      routeRec({ recipient: `${VAULT}00` }),
      routeRec({ asset: ASSET_ID_BNB }),
      routeRec({ amount: (terms.amount - 1n).toString() }),
      routeRec({ amount: `${terms.amount}.0` }),
      routeRec({ amount: '2.5e19' }),
      routeRec({ amount: `+${terms.amount}` }),
    ]) {
      const r = await notAccepted({ route });
      expect(st(r, 'route')).toBe('fail');
    }
  });
  it('Zcash transaction pays another address, or less than the quote, in both sources', async () => {
    const other = zinfo({ outputs: [{ address: OTHER_T, valueZat: QUOTED }] });
    expect(st(await notAccepted({ a: other, b: other }), 'zcash-a')).toBe('fail');
    const low = zinfo({ outputs: [{ address: DEPOSIT, valueZat: QUOTED - 1n }] });
    expect(st(await notAccepted({ a: low, b: low }), 'zcash-b')).toBe('fail');
    // two outputs that only add up to the quote: the spec asks for one output of at least the quoted amount
    const split = zinfo({ outputs: [{ address: DEPOSIT, valueZat: QUOTED - 1n }, { address: DEPOSIT, valueZat: 1n }] });
    await notAccepted({ a: split, b: split });
  });
  it('destination transaction pays another address, another token, or reverted', async () => {
    for (const tx of [{ logs: [{ to: OTHER }] }, { logs: [{ token: OTHER }] }, { status: 'reverted' as const }, { logs: [] }] satisfies FakeTx[]) {
      const r = await notAccepted({ bnb: { tx } });
      expect(st(r, 'bnb-transfer')).toBe('fail');
      expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    }
  });
  it('transfer below the terms amount is PARTIALLY_PAID, never a pass on bnb-transfer', async () => {
    const r = await run(sources({ bnb: { tx: { logs: [{ value: terms.amount - 1n }] }, settle: [{ totalPaid: terms.amount - 1n }] } }));
    expect(r.verdict.code).toBe('PARTIALLY_PAID');
    expect(st(r, 'bnb-transfer')).toBe('fail');
    expect(st(r, 'settlement')).toBe('fail');
  });
  it('a settlement event whose fields differ from the terms (payee, token, amount due, refHash, expiry, vault) is never used', async () => {
    // Draft 2: the verdict rests on the record in contract storage; an event is detail. An event that does not match the
    // terms is ignored: it is not listed, the history is reported as not complete, and the verdict does not move.
    const bad: Array<Partial<SettleEv>> = [
      { payee: OTHER }, { token: OTHER }, { amountDue: terms.amount - 1n }, { refHash: `0x${'00'.repeat(32)}` }, { expiry: terms.expiry + 1n }, { vault: OTHER },
    ];
    for (const ev of bad) {
      const r = await run(sources({ bnb: { settle: [ev] } }));
      expect(line(r)).toBe('PAID_ON_TIME_SHIELDED [terms:pass route:pass zcash-a:pass zcash-b:pass bnb-transfer:pass settlement:pass] {HISTORY_INCOMPLETE}');
      expect(r.settlement.history).toMatchObject({ status: 'unavailable', events: [], ignoredLogs: 1 });
      // one bad event next to a good one: the good one is listed, the history is partial
      const two = await run(sources({ bnb: { settle: [{ totalPaid: terms.amount / 2n }, { ...ev, totalPaid: terms.amount }] } }));
      expect(two.verdict.flags).toEqual(['HISTORY_INCOMPLETE']);
      expect(two.settlement.history?.events).toEqual([]); // the chain starts at the last block, whose only event is the bad one
    }
  });
  it('a log that claims a settlement cannot turn an unsettled record into a paid verdict', async () => {
    // The record says nothing was settled; the RPC serves a well-formed InvoiceSettled log for the full amount anyway.
    const r = await run(sources({ bnb: { settle: [], chain: { extraLogs: [{ block: 5001n, amountSwept: terms.amount, totalPaid: terms.amount, status: 2 }] } } }));
    expect(r.verdict.code).toBe('AWAITING_SETTLEMENT');
    expect(st(r, 'settlement')).toBe('pending');
  });
  it('sources that disagree (inputs, value, address)', async () => {
    for (const b of [zinfo({ transparentInputs: 1 }), zinfo({ outputs: [{ address: DEPOSIT, valueZat: QUOTED + 1n }, { address: null, valueZat: 0n }] }), zinfo({ outputs: [{ address: OTHER_T, valueZat: QUOTED }, { address: null, valueZat: 0n }] })]) {
      const r = await notAccepted({ b });
      expect(r.verdict.reason).toMatch(/disagree/);
      expect(st(r, 'zcash-b')).toBe('fail');
    }
  });
  it('a source that is unavailable or does not know the transaction', async () => {
    const down = new Error('down');
    for (const o of [
      { route: down }, { a: down, b: down }, { a: null }, { b: null }, { a: zinfo({ height: null }) }, { b: zinfo({ height: null }) },
      { bnb: { tx: { throwReceipt: true } } }, { bnb: { throwBlock: true } }, { bnb: { settle: 'throw' } },
    ] as Array<Parameters<typeof sources>[0]>) {
      const r = await notAccepted(o);
      expect(r.verdict.code).toBe('NOT_VERIFIABLE');
      expect(r.verdict.reason).toBeTruthy();
    }
    // Draft 2: ONE Zcash source that is down, while the other answers, gives the distinct one-source verdict.
    for (const o of [{ a: down }, { b: down }] as Array<Parameters<typeof sources>[0]>) {
      const r = await run(sources(o));
      expect(line(r)).toBe('PAID_ON_TIME_SHIELDED_ONE_SOURCE [terms:pass route:pass zcash-a:pass zcash-b:unavailable bnb-transfer:pass settlement:pass] {SINGLE_ZCASH_SOURCE}');
    }
  });
  it('route in every non-SUCCESS state', async () => {
    // Draft 2: the four working states read IN_PROGRESS (with the state as the reason); FAILED stays NOT_VERIFIABLE.
    for (const s of ['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'INCOMPLETE_DEPOSIT', 'PROCESSING'] as const) {
      // even when the record carries a destination hash and everything else looks paid
      const r = await notAccepted({ route: routeRec({ status: s }) });
      expect(r.verdict.code).toBe('IN_PROGRESS');
      expect(r.verdict.reason).toContain(s);
    }
    expect((await notAccepted({ route: routeRec({ status: 'FAILED' }) })).verdict.code).toBe('NOT_VERIFIABLE');
    expect((await run(sources({ route: routeRec({ status: 'REFUNDED' }) }))).verdict.code).toBe('REFUNDED');
  });
  it('invalid receipt input (deposit address, txid, terms) stops before any source is read', async () => {
    let reads = 0;
    const s = sources();
    const counting = { ...s, route: { status: async (d: string) => { reads++; return s.route.status(d); } } };
    for (const input of [{ depositAddress: 'tmHxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' }, { zcashTxid: TXID.toUpperCase() }, { zcashTxid: `0x${TXID}` }, { terms: { ...terms, payee: PAYEE.toLowerCase() as `0x${string}` } }, { terms: { ...terms, token: OTHER } }]) {
      const r = await run(counting, input);
      expect(r.verdict.code).toBe('NOT_VERIFIABLE');
      expect(st(r, 'terms')).toBe('fail');
    }
    expect(reads).toBe(0);
  });
  it('transparent funding is flagged on every verdict that reports money, including late and awaiting', async () => {
    const t = zinfo({ transparentInputs: 3 });
    for (const bnb of [{}, { tx: { time: EXPIRY + 5 } }, { settle: [] }] as BnbOver[]) {
      const r = await run(sources({ a: t, b: t, bnb }));
      // Draft 2: flags carry every fact, so the late case carries LATE as well.
      expect(r.verdict.flags).toEqual(bnb.tx ? ['LATE', 'FUNDED_FROM_TRANSPARENT'] : ['FUNDED_FROM_TRANSPARENT']);
      expect(r.verdict.code).not.toBe('PAID_ON_TIME_SHIELDED');
    }
  });
});

describe('R2 verify: property test over combinations of source faults', () => {
  const routeDim: Record<string, StatusResponse | Error> = {
    ok: routeRec(),
    recipient: routeRec({ recipient: OTHER }),
    asset: routeRec({ asset: ASSET_ID_BNB }),
    amount: routeRec({ amount: (terms.amount - 1n).toString() }),
    originMissing: routeRec({ origin: ['ff'.repeat(32)] }),
    otherDeposit: routeRec({ depositAddress: OTHER_T }),
    exactInput: routeRec({ swapType: 'EXACT_INPUT' }),
    zeroQuote: routeRec({ amountIn: '0' }),
    noDest: routeRec({ dest: [] }),
    PROCESSING: routeRec({ status: 'PROCESSING', dest: [] }),
    REFUNDED: routeRec({ status: 'REFUNDED', dest: [] }),
    FAILED: routeRec({ status: 'FAILED', dest: [] }),
    throws: new Error('route down'),
    noQuote: routeRec({ noQuote: true }),
    noAmountIn: routeRec({ amountIn: undefined }),
  };
  const zDim: Record<string, ZRes> = {
    ok: zinfo(),
    transparent: zinfo({ transparentInputs: 1 }),
    underpaid: zinfo({ outputs: [{ address: DEPOSIT, valueZat: QUOTED - 1n }] }),
    otherAddr: zinfo({ outputs: [{ address: OTHER_T, valueZat: QUOTED }] }),
    unmined: zinfo({ height: null }),
    unknown: null,
    throws: new Error('rate limited'),
    otherTx: zinfo({ txid: 'ee'.repeat(32) }),
  };
  const bnbDim: Record<string, FakeTx> = {
    ok: {},
    half: { logs: [{ value: terms.amount / 2n }] },
    otherTo: { logs: [{ to: OTHER }] },
    otherToken: { logs: [{ token: OTHER }] },
    reverted: { status: 'reverted' },
    late: { time: EXPIRY + 1 },
    throws: { throwReceipt: true },
    notSeen: { missing: true },
  };
  const settleDim: Record<string, BnbOver> = {
    ok: {},
    none: { settle: [] },
    half: { settle: [{ totalPaid: terms.amount / 2n }] },
    wrongPayeeLog: { settle: [{ payee: OTHER }] },
    logsDown: { chain: { blockReceipts: 'throw', getLogs: 'throw' } },
    recordDown: { settle: 'throw' },
  };
  const settled = SETTLED_CODES as readonly string[];
  const paid = PAID_CODES as readonly string[];

  it('each paid verdict appears only with the checks and the inputs it requires', async () => {
    const violations: string[] = [];
    const seen = new Set<string>();
    let n = 0;
    for (const [rk, route] of Object.entries(routeDim)) {
      for (const [ak, a] of Object.entries(zDim)) {
        for (const [bk, b] of Object.entries(zDim)) {
          // the full square of Zcash faults against a good route; the diagonal and one mixed pair against the others
          if (rk !== 'ok' && ak !== bk && !(ak === 'ok' && bk === 'throws')) continue;
          for (const [nk, tx] of Object.entries(bnbDim)) {
            for (const [sk, settle] of Object.entries(settleDim)) {
              n++;
              const r = await run(sources({ route, a, b, bnb: { tx, ...settle } }));
              const code = r.verdict.code;
              const flags = r.verdict.flags;
              seen.add(code);
              const where = `${rk}/${ak}/${bk}/${nk}/${sk} -> ${line(r)}`;
              const bad = (why: string): void => void violations.push(`${why}: ${where}`);
              const s = (id: Parameters<typeof st>[1]) => st(r, id);
              // --- rules on the result alone ---
              if ((code === 'NOT_VERIFIABLE' || code === 'IN_PROGRESS') && !r.verdict.reason) bad('no reason given');
              if (code === 'REFUNDED' && rk !== 'REFUNDED') bad('REFUNDED without a refunded route');
              if (code === 'IN_PROGRESS' && !(rk === 'PROCESSING' || ((rk === 'noDest' || nk === 'notSeen') && s('route') !== 'fail'))) bad('IN_PROGRESS from other inputs');
              if ((ak === 'transparent' || bk === 'transparent') && !flags.includes('FUNDED_FROM_TRANSPARENT')) bad('transparent funding not flagged');
              if (!paid.includes(code)) continue;
              if (s('terms') !== 'pass' || s('route') !== 'pass') bad('paid verdict without terms and route pass');
              if (s('settlement') === 'unavailable' || s('bnb-transfer') === 'unavailable' || s('zcash-a') === 'unavailable' || s('route') === 'unavailable') bad('paid verdict with an unavailable check it depends on');
              if (s('zcash-b') === 'pending') bad('paid verdict while a second source does not confirm the transaction');
              if (s('zcash-b') === 'unavailable' && !flags.includes('SINGLE_ZCASH_SOURCE')) bad('one source without the flag');
              if (s('zcash-a') === 'fail' && !flags.includes('FUNDED_FROM_TRANSPARENT')) bad('zcash-a failed for another reason than transparent funding');
              if (s('zcash-a') !== 'pass' && s('zcash-a') !== 'fail') bad('paid verdict without a mined Zcash transaction');
              if (s('bnb-transfer') === 'pending') bad('paid verdict without a visible transfer');
              if (settled.includes(code) && s('settlement') !== 'pass') bad('settled verdict without settlement pass');
              if (settled.includes(code) && code !== 'PAID_LATE' && s('bnb-transfer') !== 'pass') bad('on-time verdict without bnb-transfer pass');
              if (code === 'PAID_ON_TIME_SHIELDED' && !r.checks.every((c) => c.status === 'pass')) bad('PAID_ON_TIME_SHIELDED without six passes');
              if (code === 'PAID_ON_TIME_SHIELDED_ONE_SOURCE' && !(s('zcash-a') === 'pass' && s('zcash-b') === 'unavailable')) bad('ONE_SOURCE from other checks');
              if (code === 'PAID_FROM_TRANSPARENT' && !(s('zcash-a') === 'fail' && flags.includes('FUNDED_FROM_TRANSPARENT'))) bad('PAID_FROM_TRANSPARENT from other checks');
              if (code === 'PAID_LATE' && !(s('bnb-transfer') === 'fail' && flags.includes('LATE'))) bad('PAID_LATE from other checks');
              if (code === 'AWAITING_SETTLEMENT' && s('settlement') !== 'pending') bad('AWAITING_SETTLEMENT without a pending settlement');
              if (code === 'PARTIALLY_PAID' && s('bnb-transfer') !== 'fail') bad('PARTIALLY_PAID with a passing transfer check');
              // --- rules on the inputs that produced it ---
              if (rk !== 'ok') bad('paid verdict with a bad route record');
              const usable = (k: string): boolean => k === 'ok' || k === 'transparent';
              const dead = (k: string): boolean => k === 'throws' || k === 'otherTx'; // no usable answer from that source
              if (!((usable(ak) && (ak === bk || dead(bk))) || (usable(bk) && dead(ak)))) bad('paid verdict with bad Zcash data');
              if (!['ok', 'half', 'late'].includes(nk)) bad('paid verdict without a transfer to the invoice address');
              if (sk === 'recordDown') bad('paid verdict without a readable settlement record');
              if (settled.includes(code) && !['ok', 'wrongPayeeLog', 'logsDown'].includes(sk)) bad('settled verdict although the record is below the amount');
              if ((sk === 'wrongPayeeLog' || sk === 'logsDown') && !flags.includes('HISTORY_INCOMPLETE')) bad('incomplete history not flagged');
              if (code === 'PAID_ON_TIME_SHIELDED' && !(ak === 'ok' && bk === 'ok' && nk === 'ok')) bad('PAID_ON_TIME_SHIELDED from other inputs');
              if (code === 'PAID_ON_TIME_SHIELDED_ONE_SOURCE' && !((ak === 'ok' && dead(bk)) || (bk === 'ok' && dead(ak)))) bad('ONE_SOURCE from other inputs');
              if (code === 'PAID_FROM_TRANSPARENT' && !(ak === 'transparent' || bk === 'transparent')) bad('PAID_FROM_TRANSPARENT from other inputs');
              if (code === 'PAID_LATE' && nk !== 'late') bad('PAID_LATE without a late transfer');
              if (code === 'AWAITING_SETTLEMENT' && !(['ok', 'late'].includes(nk) && ['none', 'half'].includes(sk))) bad('AWAITING_SETTLEMENT from other inputs');
              if (code === 'PARTIALLY_PAID' && nk !== 'half') bad('PARTIALLY_PAID from other inputs');
            }
          }
        }
      }
    }
    expect(n).toBe((8 * 8 + 14 * 9) * 8 * 6);
    expect(violations.slice(0, 20)).toEqual([]);
    // the matrix reaches every verdict code
    expect([...seen].sort()).toEqual(['AWAITING_SETTLEMENT', 'IN_PROGRESS', 'NOT_VERIFIABLE', 'PAID_FROM_TRANSPARENT', 'PAID_LATE', 'PAID_ON_TIME_SHIELDED', 'PAID_ON_TIME_SHIELDED_ONE_SOURCE', 'PARTIALLY_PAID', 'REFUNDED']);
  }, 240_000);
});

describe('R2 verify: the P2 hardening findings, now rules', () => {
  it('a route record for another kind of swap (EXACT_INPUT, another origin asset) fails the route check', async () => {
    for (const route of [routeRec({ swapType: 'EXACT_INPUT' }), routeRec({ originAsset: 'nep141:eth.omft.near' }), routeRec({ swapType: 'EXACT_INPUT', originAsset: 'nep141:eth.omft.near' })]) {
      const r = await run(sources({ route }));
      expect(st(r, 'route')).toBe('fail');
      expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    }
  });
  it('InvoiceSettled logs are re-checked for emitter and invoice id; an RPC that ignores the filter is not believed', async () => {
    const otherId = `0x${'77'.repeat(32)}` as const;
    // the only log in the settled block comes from another contract and carries another invoice id
    for (const chain of [{}, { blockReceipts: 'unsupported' as const, getLogs: 'unfiltered' as const }]) {
      const r = await run(sources({ bnb: { settle: [{ address: OTHER, invoiceId: otherId }], chain } }));
      expect(r.settlement.history?.events).toEqual([]);
      expect(r.verdict.flags).toEqual(['HISTORY_INCOMPLETE']);
      const emitterOnly = await run(sources({ bnb: { settle: [{ address: OTHER }], chain } }));
      expect(emitterOnly.settlement.history).toMatchObject({ events: [], ignoredLogs: 1 });
    }
  });
  it('a source answering for a different transaction id is not used', async () => {
    const wrong = zinfo({ txid: 'ee'.repeat(32) });
    const r = await run(sources({ a: wrong, b: wrong }));
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(st(r, 'zcash-a')).toBe('unavailable');
    expect(r.checks[2]!.actual).toMatch(/another transaction/);
  });
  it('a Zcash transaction mined more than two hours after the BNB transfer it is said to have funded is refused', async () => {
    const after = zinfo({ blockTime: EXPIRY + 86_400 }); // the BNB transfer is at EXPIRY - 3600
    const r = await run(sources({ a: after, b: after }));
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(st(r, 'bnb-transfer')).toBe('fail');
    expect(r.verdict.reason).toMatch(/two hours/);
    // exactly two hours later is still in order; one second more is not
    const edge = zinfo({ blockTime: EXPIRY - 3600 + 7200 });
    expect((await run(sources({ a: edge, b: edge }))).verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    const over = zinfo({ blockTime: EXPIRY - 3600 + 7201 });
    expect((await run(sources({ a: over, b: over }))).verdict.code).toBe('NOT_VERIFIABLE');
    // sources without a block time: the order cannot be checked, and the check says so.
    // Draft 3 (R3-F1): the check is then "unavailable" and the verdict NOT_VERIFIABLE; draft 2 let it pass
    // (this test said PAID_ON_TIME_SHIELDED, which test R3-F1 of review 3 forbids).
    const none = zinfo({ blockTime: null });
    const r2 = await run(sources({ a: none, b: none }));
    expect(r2.verdict.code).toBe('NOT_VERIFIABLE');
    expect(st(r2, 'bnb-transfer')).toBe('unavailable');
    expect(r2.verdict.reason).toMatch(/no Zcash source gave a block time/);
    expect(r2.checks[4]!.actual).toMatch(/order not checked/);
  });
  it('an unparsed route record without swapDetails gives NOT_VERIFIABLE instead of an exception', async () => {
    const r = await run(sources({ route: { status: 'SUCCESS' } as unknown as StatusResponse }));
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(st(r, 'route')).toBe('unavailable');
  });
  it('transfer complete but only a partial settlement so far reads AWAITING_SETTLEMENT, not partially paid', async () => {
    const r = await run(sources({ bnb: { settle: [{ totalPaid: terms.amount / 2n }] } }));
    expect(r.verdict.code).toBe('AWAITING_SETTLEMENT');
  });
  it('destination hashes: two different transactions that add up are summed once each', async () => {
    const h2 = `0x${'33'.repeat(32)}`;
    const half = { logs: [{ value: terms.amount / 2n }] };
    const r = await run(sources({ route: routeRec({ dest: [DEST, h2] }), bnb: { txs: { [DEST]: { ...half, block: 5000n }, [h2]: { ...half, block: 5002n, time: EXPIRY - 10 } }, settle: [{ block: 5003n }] } }));
    expect(r.verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    expect(r.checks.find((c) => c.id === 'bnb-transfer')!.actual).toContain(`amount reached at ${EXPIRY - 10}`);
  });
});
