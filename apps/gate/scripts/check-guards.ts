// Checks of the pure rules (src/guards.ts, src/wallets.ts, src/store.ts) and of the read transport (src/rpc.ts).
// No browser and no outside network: the one server it starts listens on 127.0.0.1 and is closed again.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { UserRejectedError } from '@rhea-finance/zcash-wallet-adapter/core';
import { NoirZcashWalletAdapter } from '@rhea-finance/zcash-wallet-adapter/noir-wallet';
import type { VerifyResult } from '@zecpay/core';
import { createPublicClient, type Address, type Hex } from 'viem';
import { bsc } from 'viem/chains';
import {
  MAX_ZAT_PER_RUN,
  addressKind,
  browserName,
  clockSkewMs,
  confirmTx,
  ensureChain,
  errorKind,
  forEvidence,
  overCap,
  preflightSufficient,
  readPreflight,
  realQuoteProblem,
  releasesSendLock,
  sendTimeLeft,
  txidFromAnswer,
  zatoshiFromString,
  type ReceiptLike,
} from '../src/guards';
import { RPC_URLS, readTransport } from '../src/rpc';
import { fingerprint, invoiceLockKey, isLocked, loadRun, readLocks, setLocks } from '../src/store';
import { chooseWallet, type Announced } from '../src/wallets';

assert.equal(overCap(MAX_ZAT_PER_RUN), false);
assert.equal(overCap(MAX_ZAT_PER_RUN + 1n), true);
assert.equal(overCap(0n), true);
assert.equal(zatoshiFromString('0.04321005'), 4321005n);
for (const bad of ['', 'abc', '1e3', '-1', '.5', '0.000000001', 'NaN', 'Infinity', undefined, 1]) assert.equal(zatoshiFromString(bad), null, String(bad));
assert.equal(preflightSufficient('0.04321005', 4321005n), true);
assert.equal(preflightSufficient('0.04321004', 4321005n), false);
assert.equal(preflightSufficient('not a number', 1n), false);
assert.equal(sendTimeLeft('2026-01-01T01:00:00Z', null, Date.parse('2026-01-01T00:31:00Z')), 29 * 60_000);
assert.equal(sendTimeLeft('2026-01-01T02:00:00Z', '2026-01-01T01:00:00Z', Date.parse('2026-01-01T00:00:00Z')), 60 * 60_000);
assert.equal(sendTimeLeft('nonsense', null, 0), 0);
assert.equal(browserName('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36'), 'Chrome 159');

// Pre-flight: an answer of an unknown shape or unit is "unreadable", never a pass, and only its type is kept.
assert.equal(readPreflight({ maxAmount: '0.0499', fee: '0.0001' }, 4321005n).state, 'sufficient');
assert.equal(readPreflight({ maxAmount: '0.001', fee: '0.0001' }, 4321005n).state, 'insufficient');
for (const answer of [undefined, null, 'x', {}, { maxAmount: 123 }, { maxAmount: null }, { maxAmount: { zec: '1' } }, { maxAmount: '4990000' }, { maxAmount: '0.000000001' }]) {
  assert.equal(readPreflight(answer, 1n).state, 'unreadable', JSON.stringify(answer));
}
assert.equal(readPreflight({ maxAmount: 123 }, 1n).answerType, 'number');
assert.equal(readPreflight({ maxAmount: '0.05', fee: { z: 1 } }, 1n).fee, null);
assert.equal(readPreflight({ maxAmount: '0.05', fee: '0.0001' }, 1n).fee, '0.0001');

assert.equal(clockSkewMs('2026-01-01T00:00:00Z', Date.parse('2026-01-01T00:06:00Z')), 6 * 60_000);
assert.equal(clockSkewMs(undefined, 0), null);

// Send lock: the shipped adapter maps provider codes 4001 and 5000 to the same class; only 4001 releases.
const thrownBy = async (provider: unknown) => {
  const wallet = new NoirZcashWalletAdapter({
    network: 'mainnet',
    provider: { on: () => {}, request: async () => { throw provider; } } as never,
  });
  try {
    await wallet.signAndSendTransaction({ to: 't1FAKE', amount: '0.001', fundingSource: 'shielded' });
  } catch (e) {
    return e;
  }
  throw new Error('no throw');
};
for (const [code, released] of [[4001, true], [5000, false], [-32002, false], [-32603, false], [undefined, false]] as const) {
  const e = await thrownBy(Object.assign(new Error('x'), code === undefined ? {} : { code }));
  assert.equal(releasesSendLock(e, e instanceof UserRejectedError), released, `provider code ${code}`);
  assert.equal(errorKind(e).providerCode, code ?? null, `recorded provider code ${code}`);
}
assert.equal(releasesSendLock(new UserRejectedError('no cause'), true), false);

assert.equal(txidFromAnswer('AB'.repeat(32)), 'ab'.repeat(32));
assert.equal(txidFromAnswer({ txid: 'ab'.repeat(32) }), 'ab'.repeat(32));
for (const bad of [undefined, null, 1, {}, { txid: 5 }, 'ab', `0x${'ab'.repeat(32)}`]) assert.equal(txidFromAnswer(bad), null, String(bad));
assert.deepEqual(addressKind(`u1${'q'.repeat(100)}`), { shieldedKind: 'unified', shieldedLength: 102 });

// A quote at the moment of sending.
const inv = '0x1111111111111111111111111111111111111111' as Address;
const terms = { invoice: inv, amount: 10n, expiry: 2_000_000_000n, token: '0x55d398326f99059fF775485246999027B3197955' as Address };
const goodReq = {
  dry: false, recipient: inv, amount: '10', swapType: 'EXACT_OUTPUT' as const, originAsset: 'nep141:zec.omft.near',
  destinationAsset: 'nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near', deadline: new Date(1_900_000_000_000).toISOString(),
};
const q = (req: object, depositAddress = 't1LFZPC9XRNnLjsSnGaW56SNdf4iGzhi4wr') => ({ req: { ...goodReq, ...req } as never, depositAddress });
assert.equal(realQuoteProblem(q({}), terms), null);
assert.match(realQuoteProblem(q({}, 't1notAnAddress'), terms) ?? '', /deposit address/);
assert.match(realQuoteProblem(q({ recipient: '0x2222222222222222222222222222222222222222' }), terms) ?? '', /recipient/);
assert.match(realQuoteProblem(q({ amount: '11' }), terms) ?? '', /amount/);
assert.match(realQuoteProblem(q({ dry: true }), terms) ?? '', /not a real one/);
assert.match(realQuoteProblem(q({ deadline: new Date(2_100_000_000_000).toISOString() }), terms) ?? '', /expiry/);

// The stored verify result carries no text the route chose.
const MARK = 'TEXT-SENT-BY-THE-ROUTE';
const result = (route: string, routeActual: string, bnb: string, reason: string | null) =>
  ({
    checks: [{ id: 'route', status: route, actual: routeActual }, { id: 'bnb-transfer', status: 'unavailable', actual: bnb }],
    verdict: { code: 'NOT_VERIFIABLE', label: '', reason, flags: [] },
  }) as unknown as VerifyResult;
for (const r of [
  result('unavailable', `HTTP 500: ${MARK}`, 'no route record', `route record unavailable: HTTP 500: ${MARK}`),
  result('fail', `status SUCCESS; recipient ${MARK} is not the invoice address`, '-', `route record does not match: ${MARK}`),
  result('pass', 'status SUCCESS', `1 destination entry that cannot be read as a transaction hash (entry 1: "${MARK}")`, `BNB Chain transfer not checkable: ${MARK}`),
]) {
  const out = forEvidence(r);
  assert.ok(!JSON.stringify(out).includes(MARK), JSON.stringify(out));
  assert.equal(out.verdict.code, 'NOT_VERIFIABLE');
}
assert.equal(forEvidence(result('pass', 'status SUCCESS', 'ok', 'a reason of the page')).verdict.reason, 'a reason of the page');

// A sent transaction: a price change is followed; cancelled, replaced, reverted and not yet mined are told apart.
const H = `0x${'aa'.repeat(32)}` as Hex;
const H2 = `0x${'bb'.repeat(32)}` as Hex;
const rcpt = (transactionHash: Hex, status = 'success'): ReceiptLike => ({ status, transactionHash, blockNumber: 1n, logs: [] });
const waits = (reason: string | null, rc: ReceiptLike) => async (a: { onReplaced: (r: { reason: string }) => void }) => {
  if (reason) a.onReplaced({ reason });
  return rc;
};
assert.equal((await confirmTx(waits('repriced', rcpt(H2)), H)).transactionHash, H2);
for (const reason of ['cancelled', 'replaced']) await assert.rejects(confirmTx(waits(reason, rcpt(H2)), H), (e: Error & { over?: boolean }) => e.over === true && e.message.includes(reason));
await assert.rejects(confirmTx(waits(null, rcpt(H, 'reverted')), H), /reverted/);
await assert.rejects(confirmTx(async () => { throw new Error('timed out'); }, H), (e: Error & { over?: boolean }) => e.over === false && e.message.startsWith(`sent, not yet confirmed: ${H}`));

// EVM wallet choice: none, one, two announced.
const w = (n: string): Announced => ({ uuid: n, name: `Wallet ${n}`, rdns: `test.${n}`, provider: { request: async () => null } });
const injected = w('injected').provider;
assert.deepEqual([chooseWallet([], null, injected).state, chooseWallet([], null, injected).provider === injected], ['fallback', true]);
assert.match(chooseWallet([], null, injected).label, /window\.ethereum/);
assert.equal(chooseWallet([], null, undefined).state, 'none');
const one = w('a');
assert.deepEqual([chooseWallet([one], null, injected).state, chooseWallet([one], null, injected).provider === one.provider], ['one', true]);
const two = [w('a'), w('b')];
assert.deepEqual([chooseWallet(two, null, injected).state, chooseWallet(two, null, injected).provider], ['choose', null]);
assert.equal(chooseWallet(two, 'gone', injected).provider, null);
assert.equal(chooseWallet(two, 'b', injected).provider, two[1]?.provider);

// Reads: the first endpoint fails, the second answers.
const hits: string[] = [];
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (c: Buffer) => (body += c.toString()));
  req.on('end', () => {
    hits.push(req.url ?? '');
    const { id } = JSON.parse(body) as { id: number };
    res.setHeader('content-type', 'application/json');
    if (req.url === '/first') res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32005, message: 'limit exceeded' } }));
    else res.end(JSON.stringify({ jsonrpc: '2.0', id, result: '0x38' }));
  });
});
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
try {
  const client = createPublicClient({ chain: bsc, transport: readTransport([`${base}/first`, `${base}/second`]) });
  assert.equal(await client.getChainId(), 56);
  assert.ok(hits[0] === '/first' && hits.at(-1) === '/second', hits.join(','));
} finally {
  server.closeAllConnections();
  server.close();
}
assert.deepEqual(RPC_URLS, ['https://bsc-dataseed.bnbchain.org', 'https://bsc-dataseed1.defibit.io', 'https://bsc-dataseed1.ninicoin.io', 'https://bsc-rpc.publicnode.com']);

// Storage: locks keep their first time; an unreadable lock map is "locked"; an unreadable run is reported, not thrown.
const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
};
setLocks(true, ['dep', invoiceLockKey('0x1')], true, 1000);
setLocks(true, ['dep'], true, 2000);
assert.equal(readLocks(true).locks.dep, new Date(1000).toISOString());
assert.equal(isLocked(true, '0x1', null), true);
assert.equal(isLocked(true, '0x2', 'other'), false);
for (const bad of ['{oops', 'null', '[]', '{"a":1}']) {
  mem.set('gate.sendlocks.v1.mock', bad);
  assert.equal(isLocked(true, null, null), true, bad);
  assert.throws(() => setLocks(true, ['dep'], false, 0), /unreadable/);
}
for (const bad of ['{"savedAt":1', '{}', '"x"']) {
  mem.set('gate.run.v1.mock', bad);
  assert.equal(loadRun(true).state, 'unreadable', bad);
}
(globalThis as { localStorage?: unknown }).localStorage = { getItem: () => { throw new Error('denied'); } };
assert.equal(loadRun(true).state, 'unreadable');
assert.equal(isLocked(true, null, null), true);
assert.equal(fingerprint('{"savedAt":"a","evidenceFiles":["x"],"txid":""}'), fingerprint('{"savedAt":"b","evidenceFiles":[],"txid":""}'));
assert.notEqual(fingerprint('{"txid":""}'), fingerprint('{"txid":"a"}'));

// SPEC section 2: forbidden words appear in no user-facing text or README.
const files = [...readdirSync(new URL('../src/', import.meta.url)).map((f) => `../src/${f}`), '../README.md', '../index.html', '../../../evidence/g1/README.md'];
for (const f of files) assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), /anonymous|untraceable|private payment|zero risk|production secure|guaranteed/i, f);

// Chain not configured in the wallet: add it, switch once more; any other failure is reported with the manual steps.
const calls: string[] = [];
let known = false;
await ensureChain({
  switchChain: async () => {
    calls.push('switch');
    if (!known) throw Object.assign(new Error('unrecognized chain'), { cause: { code: 4902 } });
  },
  addChain: async () => {
    calls.push('add');
    known = true;
  },
});
assert.deepEqual(calls, ['switch', 'add', 'switch']);
let added = false;
await assert.rejects(
  ensureChain({
    switchChain: async () => {
      throw Object.assign(new Error('user said no'), { code: 4001 });
    },
    addChain: async () => {
      added = true;
    },
  }),
  /user said no.*chain id 56/s,
);
assert.equal(added, false);
console.log('guards: all checks passed');
