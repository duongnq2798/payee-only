// Review 4, regression: an honest payment must still verify, end to end through the code an application runs.
// EVERYTHING HERE IS SIMULATED (see ./sim.ts): a SIMULATED route answer read by the library's RouteClient, SIMULATED
// ZecBlock and Blockchair answers read by the library's own sources (the SIMULATED transaction bytes are parsed), and
// a fake chain that models the factory's record and events. No network.
import { describe, expect, it } from 'vitest';
import { FLAGS_WITH_TWO_NODES, zcashPart, VERDICT_CODES, VERDICT_FLAGS, VERDICT_HEADLINES } from '../two-nodes.js';
import {
  B_SETTLE, B_TRANSFER, CHANGE_T, DEPOSIT, DEST, EXPIRY, FACTORY, ID, QUOTED, RH, TERMS, TXID, T_TRANSFER, VAULT, actualOf, blockchairBody, honestFacts, honestWorld, line, routeBody, setZcash,
  statusOf, verifyWorld, zecblockBody, type World,
} from './sim.js';

const A = TERMS.amount;
const world = (change: (w: World) => void = () => {}): World => {
  const w = honestWorld();
  change(w);
  return w;
};
/** Both SIMULATED Zcash services report the changed facts. */
const zfacts = (w: World, over: Partial<ReturnType<typeof honestFacts>>): void => setZcash(w, { ...honestFacts(), ...over });
const settledLater = (w: World, total: bigint): void => void (w.chain.settles = [{ block: w.chain.txs[DEST]!.block + 5n, swept: total }]);

describe('review 4 regression (SIMULATED sources): the honest payment, end to end', () => {
  it('PAID_ON_TIME_SHIELDED, six passing checks, no flag', async () => {
    const w = world();
    const r = await verifyWorld(w);
    expect(r.verdict, line(r)).toEqual({ code: 'PAID_ON_TIME_SHIELDED', label: 'Paid on time from shielded funds', reason: null, flags: [] });
    expect(r.checks.map((c) => [c.id, c.status])).toEqual([['terms', 'pass'], ['route', 'pass'], ['zcash-a', 'pass'], ['zcash-b', 'pass'], ['bnb-transfer', 'pass'], ['settlement', 'pass']]);
    // every check carries the fields of SPEC section 7
    for (const c of r.checks) expect(Object.keys(c).sort()).toEqual(['actual', 'expected', 'id', 'source', 'status', 'url']);
  });
  it('the checks say what was read: identifiers, amounts, blocks and times of the SIMULATED world', async () => {
    const r = await verifyWorld(world());
    expect(actualOf(r, 'terms')).toBe(`refHash ${RH}, invoiceId ${ID}, invoice address ${VAULT}`);
    expect(actualOf(r, 'zcash-a')).toBe(`height 3702800; 0 transparent input(s); 1 output(s) to the deposit address, largest ${QUOTED} zatoshi`);
    expect(r.checks[2]!.source).toBe('zecblock');
    expect(r.checks[3]!.source).toBe('blockchair');
    expect(actualOf(r, 'bnb-transfer')).toBe(`received ${A} in 1 transaction(s); amount reached at ${T_TRANSFER} (on time); Zcash block time ${T_TRANSFER - 600} in order`);
    expect(actualOf(r, 'settlement')).toContain(`totalPaid ${A} of ${A} in 1 settlement(s); last settle in block ${B_SETTLE}, at or after the last transfer of this receipt (block ${B_TRANSFER})`);
    expect(actualOf(r, 'settlement')).toContain('history complete: 1 of 1 event(s) read');
  });
  it('the trust statement names both services; the settlement record and its history are handed out', async () => {
    const r = await verifyWorld(world());
    expect(r.trust.zcashTxMapping).toEqual(['zecblock', 'blockchair']);
    expect(r.trust.idRecomputedBy).toEqual(['zecblock']); // Blockchair hands over fields, not bytes
    expect(zcashPart(r.trust.statement)).toBe('Zcash details on this page come from ZecBlock and Blockchair, public services run by others; the page compared their answers and did not check the Zcash chain itself.');
    expect(r.settlement.record).toEqual({ totalPaid: A, firstSettledBlock: B_SETTLE, lastSettledBlock: B_SETTLE, settlements: 1n, pending: 0n, pendingNote: null });
    expect(r.settlement.history).toMatchObject({ status: 'complete', reason: null, blocksRead: 1, ignoredLogs: 0 });
    expect(r.settlement.history!.events).toHaveLength(1);
    expect(r.settlement.history!.events[0]).toMatchObject({ invoiceId: ID, payee: TERMS.payee, token: TERMS.token, amountDue: A, amountSwept: A, totalPaid: A, status: 'Paid', expiry: TERMS.expiry, refHash: RH, vault: VAULT, previousSettledBlock: 0n, blockNumber: B_SETTLE });
  });
  it('what was asked: the chain id first and once, one receipt, one block, the record by eth_call, one block of receipts; three HTTP requests', async () => {
    const w = world();
    await verifyWorld(w);
    expect(w.chain.calls[0]).toBe('eth_chainId');
    expect([...w.chain.calls].sort()).toEqual(['block 60000100', 'blockReceipts 60000105', 'eth_call invoices', 'eth_call statusOf', 'eth_chainId', `receipt ${DEST}`].sort());
    expect([...w.requests].sort()).toEqual([
      `https://1click.chaindefuser.com/v0/status?depositAddress=${DEPOSIT}`,
      `https://api.blockchair.com/zcash/dashboards/transaction/${TXID}`,
      `https://api.zecblock.com/v1/transactions/${TXID}/verbose`,
    ]);
  });
  it('verifying twice gives the same result (no clock, no state)', async () => {
    const w = world();
    const strip = (x: unknown): string => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v));
    expect(strip(await verifyWorld(w))).toBe(strip(await verifyWorld(w)));
  });
  it('the constants of the verdict table are the nine codes and six flags of SPEC section 7, in its order', () => {
    expect([...VERDICT_CODES]).toEqual(['NOT_VERIFIABLE', 'REFUNDED', 'IN_PROGRESS', 'PARTIALLY_PAID', 'AWAITING_SETTLEMENT', 'PAID_LATE', 'PAID_FROM_TRANSPARENT', 'PAID_ON_TIME_SHIELDED_ONE_SOURCE', 'PAID_ON_TIME_SHIELDED']);
    expect([...VERDICT_FLAGS]).toEqual(['LATE', 'FUNDED_FROM_TRANSPARENT', 'SINGLE_ZCASH_SOURCE', 'SINGLE_BNB_NODE', 'OVERPAID', 'HISTORY_INCOMPLETE']);
    expect(VERDICT_HEADLINES).toEqual({
      NOT_VERIFIABLE: 'Not verifiable', REFUNDED: 'Refunded by the route', IN_PROGRESS: 'Payment in progress', PARTIALLY_PAID: 'Partially paid',
      AWAITING_SETTLEMENT: 'Delivered to the invoice address, not yet settled to the payee', PAID_LATE: 'Paid after the expiry',
      PAID_FROM_TRANSPARENT: "Paid from transparent funds (the payer's address is visible)", PAID_ON_TIME_SHIELDED_ONE_SOURCE: 'Paid on time; shielded funding seen by one Zcash source only',
      PAID_ON_TIME_SHIELDED: 'Paid on time from shielded funds',
    });
  });
});

describe('review 4 regression (SIMULATED sources): one fact changed at a time reaches every verdict code of SPEC section 7', () => {
  const lateBlock = B_TRANSFER + 1300n; // 3900 s after the honest transfer: 300 s after the expiry
  const cases: Array<[string, (w: World) => void, string, string[], Record<string, string>]> = [
    ['REFUNDED: the route refunded and lists the transaction', (w) => void (w.route.body = routeBody({ status: 'REFUNDED', dest: [] })), 'REFUNDED', [], { route: 'fail' }],
    ['IN_PROGRESS: the route is still processing', (w) => void (w.route.body = routeBody({ status: 'PROCESSING', dest: [] })), 'IN_PROGRESS', [], { route: 'pending', 'bnb-transfer': 'pending' }],
    ['IN_PROGRESS: SUCCESS, the destination transaction is not on the RPC yet', (w) => void (w.chain.txs[DEST]!.status = 'unknown'), 'IN_PROGRESS', [], { route: 'pass', 'bnb-transfer': 'pending' }],
    ['PARTIALLY_PAID: one base unit short, and what arrived was settled', (w) => { w.chain.txs[DEST]!.transfers = [{ value: A - 1n }]; settledLater(w, A - 1n); }, 'PARTIALLY_PAID', [], { 'bnb-transfer': 'fail', settlement: 'fail' }],
    ['AWAITING_SETTLEMENT: delivered, nobody called settle', (w) => void (w.chain.settles = []), 'AWAITING_SETTLEMENT', [], { 'bnb-transfer': 'pass', settlement: 'pending' }],
    ['AWAITING_SETTLEMENT: the record is full from an earlier payer, the last settle is older than this transfer', (w) => void (w.chain.settles = [{ block: B_TRANSFER - 1n, swept: A }]), 'AWAITING_SETTLEMENT', [], { 'bnb-transfer': 'pass', settlement: 'pending' }],
    ['PAID_LATE: the transfer lands 300 s after the expiry', (w) => { w.chain.txs[DEST]!.block = lateBlock; settledLater(w, A); }, 'PAID_LATE', ['LATE'], { 'bnb-transfer': 'fail', settlement: 'pass' }],
    ['PAID_FROM_TRANSPARENT: the Zcash transaction spends one transparent input', (w) => zfacts(w, { transparentInputs: 1 }), 'PAID_FROM_TRANSPARENT', ['FUNDED_FROM_TRANSPARENT'], { 'zcash-a': 'fail', 'zcash-b': 'fail' }],
    ['PAID_ON_TIME_SHIELDED_ONE_SOURCE: the second service answers HTTP 430', (w) => void (w.blockchair = { http: 430, body: {} }), 'PAID_ON_TIME_SHIELDED_ONE_SOURCE', ['SINGLE_ZCASH_SOURCE'], { 'zcash-a': 'pass', 'zcash-b': 'unavailable' }],
    ['PAID_ON_TIME_SHIELDED + OVERPAID: twice the amount delivered and settled', (w) => { w.chain.txs[DEST]!.transfers = [{ value: 2n * A }]; settledLater(w, 2n * A); }, 'PAID_ON_TIME_SHIELDED', ['OVERPAID'], {}],
    ['PAID_ON_TIME_SHIELDED + HISTORY_INCOMPLETE: the RPC serves no block receipts and no logs', (w) => void (w.chain.serveHistory = false), 'PAID_ON_TIME_SHIELDED', ['HISTORY_INCOMPLETE'], { settlement: 'pass' }],
    ['NOT_VERIFIABLE: the route reports FAILED', (w) => void (w.route.body = routeBody({ status: 'FAILED', dest: [] })), 'NOT_VERIFIABLE', [], { route: 'fail' }],
    ['NOT_VERIFIABLE: the route has no record (HTTP 404)', (w) => void (w.route = { http: 404, body: { message: 'not found' } }), 'NOT_VERIFIABLE', [], { route: 'unavailable' }],
    ['NOT_VERIFIABLE: the record is for another recipient', (w) => void (w.route.body = routeBody({ request: { recipient: '0x1111111111111111111111111111111111111111' } })), 'NOT_VERIFIABLE', [], { route: 'fail' }],
    ['NOT_VERIFIABLE: the record is for another deposit address', (w) => void (w.route.body = routeBody({ quote: { depositAddress: CHANGE_T } })), 'NOT_VERIFIABLE', [], { route: 'fail' }],
    ['NOT_VERIFIABLE: the record does not list the transaction (SUCCESS)', (w) => void (w.route.body = routeBody({ origin: [{ hash: 'ee'.repeat(32) }] })), 'NOT_VERIFIABLE', [], { route: 'fail' }],
    ['NOT_VERIFIABLE: REFUNDED, and the record does not list the transaction', (w) => void (w.route.body = routeBody({ status: 'REFUNDED', dest: [], origin: [{ hash: 'ee'.repeat(32) }] })), 'NOT_VERIFIABLE', [], { route: 'fail' }],
    ['NOT_VERIFIABLE: the second service reports one zatoshi less', (w) => void (w.blockchair.body = blockchairBody(TXID, { ...honestFacts(), outputs: [{ address: DEPOSIT, value: QUOTED - 1n }, { address: CHANGE_T, value: 12_345n }] })), 'NOT_VERIFIABLE', ['SINGLE_ZCASH_SOURCE'], { 'zcash-b': 'fail' }],
    ['NOT_VERIFIABLE: the second service does not know the transaction', (w) => void (w.blockchair.body = { data: [], context: { code: 200 } }), 'NOT_VERIFIABLE', ['SINGLE_ZCASH_SOURCE'], { 'zcash-b': 'pending' }],
    ['NOT_VERIFIABLE: the transaction pays one zatoshi less than quoted', (w) => zfacts(w, { outputs: [{ address: DEPOSIT, value: QUOTED - 1n }] }), 'NOT_VERIFIABLE', [], { 'zcash-a': 'fail' }],
    ['NOT_VERIFIABLE: the transaction is not mined', (w) => zfacts(w, { height: null }), 'NOT_VERIFIABLE', [], { 'zcash-a': 'pending' }],
    ['NOT_VERIFIABLE: the Zcash block is two hours and one second after the transfer', (w) => zfacts(w, { blockTime: T_TRANSFER + 7201 }), 'NOT_VERIFIABLE', [], { 'bnb-transfer': 'fail' }],
    ['NOT_VERIFIABLE: the reader is a reader of chain 97', (w) => void (w.chain.chainId = 97), 'NOT_VERIFIABLE', [], { 'bnb-transfer': 'unavailable', settlement: 'unavailable' }],
    ['NOT_VERIFIABLE: the destination transaction reverted', (w) => void (w.chain.txs[DEST]!.status = 'reverted'), 'NOT_VERIFIABLE', [], { 'bnb-transfer': 'fail' }],
    ['NOT_VERIFIABLE: the destination transaction pays another address', (w) => void (w.chain.txs[DEST]!.transfers = [{ to: '0x2222222222222222222222222222222222222222', value: A }]), 'NOT_VERIFIABLE', [], { 'bnb-transfer': 'fail' }],
    ['NOT_VERIFIABLE: the destination transaction moves another token', (w) => void (w.chain.txs[DEST]!.transfers = [{ token: '0x3333333333333333333333333333333333333333', value: A }]), 'NOT_VERIFIABLE', [], { 'bnb-transfer': 'fail' }],
    ['NOT_VERIFIABLE: the settlement record cannot be read', (w) => void (w.chain.record = 'throw'), 'NOT_VERIFIABLE', [], { settlement: 'unavailable' }],
  ];
  it.each(cases)('%s', async (_name, change, code, flags, statuses) => {
    const r = await verifyWorld(world(change));
    expect(r.verdict.code, line(r)).toBe(code);
    expect(r.verdict.flags, line(r)).toEqual(flags);
    expect(r.verdict.label).toBe(VERDICT_HEADLINES[r.verdict.code]);
    for (const [id, status] of Object.entries(statuses)) expect(statusOf(r, id), `${id}: ${line(r)}`).toBe(status);
    // a reason is given exactly for the two codes that need one
    if (code === 'NOT_VERIFIABLE' || code === 'IN_PROGRESS') expect(r.verdict.reason, line(r)).toBeTruthy();
    else expect(r.verdict.reason).toBeNull();
  });
  it('the cases above reach all nine codes and all five flags', async () => {
    const codes = new Set<string>(['PAID_ON_TIME_SHIELDED']);
    const flags = new Set<string>();
    for (const [, change] of cases) {
      const r = await verifyWorld(world(change));
      codes.add(r.verdict.code);
      r.verdict.flags.forEach((f) => flags.add(f));
    }
    expect([...codes].sort()).toEqual([...VERDICT_CODES].sort());
    expect([...flags].sort()).toEqual([...FLAGS_WITH_TWO_NODES].sort());
  });
});

describe('review 4 regression (SIMULATED sources): changes that must NOT cost an honest payer the paid verdict', () => {
  const paid = async (change: (w: World) => void, flags: string[] = []): Promise<void> => {
    const r = await verifyWorld(world(change));
    expect(r.verdict.code, line(r)).toBe('PAID_ON_TIME_SHIELDED');
    expect(r.verdict.flags, line(r)).toEqual(flags);
  };
  it('the transfer lands in the very second of the expiry (on time)', async () => {
    await paid((w) => { w.chain.timeOf = (b) => (b === B_TRANSFER ? EXPIRY : EXPIRY + 3); });
  });
  it('the Zcash block is exactly two hours after the BNB Chain block (allowed), or one day before it', async () => {
    await paid((w) => zfacts(w, { blockTime: T_TRANSFER + 7200 }));
    await paid((w) => zfacts(w, { blockTime: T_TRANSFER - 86_400 }));
  });
  it('the settle is in the block of the transfer', async () => {
    await paid((w) => void (w.chain.settles = [{ block: B_TRANSFER, swept: A }]));
  });
  it('the payer sends more ZEC than quoted; the transaction has further outputs', async () => {
    await paid((w) => zfacts(w, { outputs: [{ address: CHANGE_T, value: 5n }, { address: DEPOSIT, value: QUOTED + 1n }, { address: CHANGE_T, value: 7n }] }));
  });
  it('the route writes its hashes in upper case, with spaces, without 0x, and lists the destination twice', async () => {
    await paid((w) => void (w.route.body = routeBody({ origin: [{ hash: `0x${TXID.toUpperCase()}` }], dest: [{ hash: ` ${DEST.toUpperCase().replace('0X', '0x')}\n` }, { hash: DEST.slice(2) }] })));
  });
  it('the route writes the recipient in lower case', async () => {
    await paid((w) => void (w.route.body = routeBody({ request: { recipient: VAULT.toLowerCase() } })));
  });
  it('the amount arrives in two transfers, settled after the second', async () => {
    const second = `0x${'e8'.repeat(32)}` as const;
    await paid((w) => {
      w.chain.txs[DEST]!.transfers = [{ value: A / 5n }];
      w.chain.txs[second] = { status: 'success', block: B_TRANSFER + 2n, transfers: [{ value: A - A / 5n }] };
      w.route.body = routeBody({ dest: [{ hash: second }, { hash: DEST }] });
      w.chain.settles = [{ block: B_TRANSFER + 1n, swept: A / 5n }, { block: B_TRANSFER + 9n, swept: A - A / 5n }];
    });
  });
  it('a third party settled dust twenty times afterwards: paid, with the history marked incomplete only past 25 blocks', async () => {
    await paid((w) => { for (let i = 1; i <= 20; i++) w.chain.settles.push({ block: B_SETTLE + BigInt(i), swept: 1n }); }, ['OVERPAID']);
    await paid((w) => { for (let i = 1; i <= 30; i++) w.chain.settles.push({ block: B_SETTLE + BigInt(i), swept: 1n }); }, ['OVERPAID', 'HISTORY_INCOMPLETE']);
  });
  it('ZecBlock carries no decoded cross-check fields at all (bytes only)', async () => {
    await paid((w) => {
      const b = zecblockBody(TXID, honestFacts());
      for (const k of ['hex', 'vin', 'vout', 'version']) delete b.data.decoded[k];
      w.zecblock.body = b;
    });
  });
});
