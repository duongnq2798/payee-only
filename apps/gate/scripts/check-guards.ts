// Checks of the pure rules (src/guards.ts, src/wallets.ts, src/store.ts) and of the read transport (src/rpc.ts).
// No browser and no outside network: the one server it starts listens on 127.0.0.1 and is closed again.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { UserRejectedError } from '@rhea-finance/zcash-wallet-adapter/core';
import { NoirZcashWalletAdapter } from '@rhea-finance/zcash-wallet-adapter/noir-wallet';
import { FIRST_PAYMENT_BY_ONE_SOURCE, QuoteValidationError, REMOTE_TEXT_MAX, ROUTE_LISTS_NO_ZCASH_TX, RouteError, invoiceAddress, invoiceId, parseStatusResponse, refHash, remoteText, type Terms, type VerifyResult } from '@zecpay/core';
import { createPublicClient, createWalletClient, custom, type Address, type Hex } from 'viem';
import { bsc } from 'viem/chains';
import {
  MAX_ZAT_PER_RUN,
  PageError,
  TxFailed,
  addressKind,
  browserName,
  clock,
  clockSkewMs,
  confirmTx,
  ensureChain,
  errorKind,
  errorText,
  evmAskedText,
  evmHashFromAnswer,
  evmWalletCode,
  destinationLink,
  forEvidence,
  openOutcomeText,
  overCap,
  preflightSufficient,
  readPreflight,
  realQuoteProblem,
  releasesSendLock,
  remoteJson,
  remoteValue,
  requestMatchesDeployment,
  requestTimeProblem,
  routeCriterion,
  routeHashColumn,
  sendTimeLeft,
  shieldedCriterion,
  txidFromAnswer,
  zatoshiFromString,
  type ReceiptLike,
} from '../src/guards';
import { EvidenceLog, WRITE_LIMIT_MS } from '../src/evidence';
import { RPC_URLS, readTransport } from '../src/rpc';
import { deploySentKey, dropDiscarded, fingerprint, invoiceLockKey, isLocked, loadDeploySent, loadRun, peekDiscarded, readLocks, saveDeploySent, saveDiscarded, setLocks } from '../src/store';
import { chooseWallet, type Announced } from '../src/wallets';

assert.equal(overCap(MAX_ZAT_PER_RUN), false);
assert.equal(overCap(MAX_ZAT_PER_RUN + 1n), true);
assert.equal(overCap(0n), true);
assert.equal(zatoshiFromString('0.00204321'), 204321n);
for (const bad of ['', 'abc', '1e3', '-1', '.5', '0.000000001', 'NaN', 'Infinity', undefined, 1]) assert.equal(zatoshiFromString(bad), null, String(bad));
assert.equal(preflightSufficient('0.00204321', 204321n), true);
assert.equal(preflightSufficient('0.0020432', 204321n), false);
assert.equal(preflightSufficient('not a number', 1n), false);
assert.equal(sendTimeLeft('2026-01-01T01:00:00Z', null, Date.parse('2026-01-01T00:31:00Z')), 29 * 60_000);
assert.equal(sendTimeLeft('2026-01-01T02:00:00Z', '2026-01-01T01:00:00Z', Date.parse('2026-01-01T00:00:00Z')), 60 * 60_000);
assert.equal(sendTimeLeft('nonsense', null, 0), 0);
assert.equal(browserName('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36'), 'Chrome 159');

// Pre-flight: an answer of an unknown shape or unit is "unreadable", never a pass, and only its type is kept.
assert.equal(readPreflight({ maxAmount: '0.0499', fee: '0.0001' }, 204321n).state, 'sufficient');
assert.equal(readPreflight({ maxAmount: '0.001', fee: '0.0001' }, 204321n).state, 'insufficient');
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

// R2: the wallet's own decline. Every case goes through the shipped adapter, as at Pay; the last three do not.
const SAID = 'User rejected the transaction';
const rpc = (message: unknown, code?: unknown) => Object.assign(new Error(message as string), code === undefined ? {} : { code });
const declines: Array<[what: string, thrown: unknown, released: boolean]> = [
  ['code 4001', rpc('declined', 4001), true],
  ['code 4001 with the text', rpc(SAID, 4001), true],
  ['code -32603 with exactly the text', rpc(SAID, -32603), true],
  ['the text, code 5000', rpc(SAID, 5000), false],
  ['the text, code 4900', rpc(SAID, 4900), false],
  ['the text, code 4100', rpc(SAID, 4100), false],
  ['the text, code -32000', rpc(SAID, -32000), false],
  ['the text, code "-32603" as a string', rpc(SAID, '-32603'), false],
  ['the text, no code', rpc(SAID), false],
  ['-32603, lower case', rpc('user rejected the transaction', -32603), false],
  ['-32603, a full stop behind', rpc(`${SAID}.`, -32603), false],
  ['-32603, a word behind', rpc(`${SAID} request`, -32603), false],
  ['-32603, a word before', rpc(`Error: ${SAID}`, -32603), false],
  ['-32603, a space behind', rpc(`${SAID} `, -32603), false],
  ['-32603, a space before', rpc(` ${SAID}`, -32603), false],
  ['-32603, two spaces inside', rpc('User rejected  the transaction', -32603), false],
  ['-32603, a line break behind', rpc(`${SAID}\n`, -32603), false],
  ['-32603, empty text', rpc('', -32603), false],
  ['-32603, the decline of a connection', rpc('User rejected the request', -32603), false],
  ['-32603, the decline of a hardware wallet', rpc('User cancelled the transaction', -32603), false],
  ['-32603, uncertain broadcast', rpc('Transaction status is not available yet. Check Activity before trying again.', -32603), false],
  ['4900, no answer in time', rpc('Noir Wallet request timed out.', 4900), false],
  ['a text instead of an error', SAID, false],
  ['nothing', undefined, false],
];
for (const [what, thrown, released] of declines) {
  const e = await thrownBy(thrown);
  assert.equal(releasesSendLock(e, e instanceof UserRejectedError), released, `R2, ${what}`);
}
for (const e of [{ code: -32603, message: SAID }, { providerCode: -32603, message: SAID }, null]) assert.equal(releasesSendLock(e, false), false, `R2, not an error: ${JSON.stringify(e)}`);

// R3: the text for an outcome that stays open.
const openText = async (thrown: unknown) => openOutcomeText(await thrownBy(thrown));
assert.match(await openText(rpc('x', 4900)), /^The wallet gave no answer within 5 minutes\. /);
assert.match(await openText(rpc('Noir Wallet request timed out.', -32603)), /^The wallet gave no answer within 5 minutes\. /);
assert.match(await openText(rpc('Transaction status is not available yet. Check Activity before trying again.', -32603)), /^The wallet reports that this payment may have been sent /);
assert.equal(await openText(rpc('Could not connect to Zcash. Try again in a moment.', -32603)), 'The wallet reported an error: Could not connect to Zcash. Try again in a moment. Do not send again before you have followed the steps below.');
// An id at the end of a long text of the wallet is named, although the text itself is cut before it.
const PARTLY = `Transfer was partially submitted (1/2). Wait for wallet sync before retrying. Submitted transaction IDs: ${'ab'.repeat(32)}`;
assert.match(await openText(rpc(PARTLY, -32603)), new RegExp(`^The wallet reported an error: Transfer was partially .*\\. It names this transaction id: ${'ab'.repeat(32)}\\. Do not discard this run\\. Do not send again before you have followed the steps below\\.$`));
assert.deepEqual([0, 59_999, 60_000, 361_000, -5].map(clock), ['0:00', '0:59', '1:00', '6:01', '0:00']);

// R6: the EVM wallet's own code decides, not the one viem makes of it (viem reports 5000 as 4001).
const evmThrown = async (error: unknown) => {
  const c = createWalletClient({ chain: bsc, transport: custom({ request: async ({ method }: { method: string }) => { if (method === 'eth_chainId') return '0x38'; throw error; } }) });
  return c.sendTransaction({ account: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', to: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', value: 0n }).then(() => null, (e: unknown) => e);
};
for (const [code, final] of [[4001, true], [5000, false], [4900, false], [-32603, false], [-32000, false], [undefined, false]] as const) {
  const e = await evmThrown(rpc('SIMULATED text', code));
  assert.equal(evmWalletCode(e), code ?? null, `EVM code ${code}`);
  assert.match(evmAskedText(e), final ? /^You declined in the EVM wallet\. Nothing was sent\.$/ : /^The EVM wallet reported an error: SIMULATED text\. It may have sent the transaction all the same: look at its history before you try again\.$/, `EVM code ${code}`);
}

// R8: the rule of Pay (30 minutes), asked before the quote.
const EXP = 1_800_000_000n;
const left = (ms: number) => requestTimeProblem(EXP, Number(EXP) * 1000 - ms);
assert.deepEqual([left(120 * 60_000), left(30 * 60_000), left(30 * 60_000 - 1), left(1), left(0), left(-1)], [null, null, 'short', 'short', 'passed', 'passed']);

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
const q = (req: object, depositAddress = 't1QB647tKsHkF5Y3L4eJyYuNz3TrSFmxPsM') => ({ req: { ...goodReq, ...req } as never, depositAddress });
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

// W7: texts of errors and remote values (SPEC section 7, "Values of a remote answer in a text").
{
  const LONG = 'x'.repeat(200);
  const HOSTILE = `safe\u202Etxet-desrever\u0007\u200B`;
  // An error of a wallet, a node or the browser: first line only, cut to 80 characters, control and direction characters written out.
  assert.equal(errorText(new Error(`first line\nsecond line ${LONG}`)), 'first line');
  assert.equal(errorText(new Error(LONG)), `${'x'.repeat(REMOTE_TEXT_MAX)}… (200 characters)`);
  assert.equal(errorText(new Error(HOSTILE)), 'safe\\u202Etxet-desrever\\u0007\\u200B');
  assert.equal(errorText({ message: HOSTILE, code: -32000 }), 'safe\\u202Etxet-desrever\\u0007\\u200B');
  assert.equal(errorText(LONG), `${'x'.repeat(REMOTE_TEXT_MAX)}… (200 characters)`);
  assert.equal(errorText(undefined), 'undefined');
  assert.equal(errorText(Object.create({ get message(): string { throw new Error('no'); } })), 'an error whose text cannot be read');
  // The page's own words and the library's own words are shown whole.
  assert.equal(errorText(new PageError(LONG)), LONG);
  assert.equal(errorText(new TxFailed(LONG, false)), LONG);
  const routeErr = new RouteError('HTTP', LONG, 500);
  assert.equal(errorText(routeErr), routeErr.message);
  const quoteErr = new QuoteValidationError([{ code: 'AMOUNT', expected: LONG, actual: LONG }]);
  assert.equal(errorText(quoteErr), quoteErr.message);
  // A wallet's error text inside a sentence of the page: cut where it is placed, the page's sentence stays whole.
  const rejected = await ensureChain({ switchChain: async () => { throw new Error(`${HOSTILE}${LONG}`); }, addChain: async () => {} }).catch((e: unknown) => e);
  assert.ok(rejected instanceof PageError);
  assert.match((rejected as Error).message, /^the wallet did not switch to BNB Chain: safe\\u202Etxet.+… \(\d+ characters\)\. Add BNB Smart Chain in your wallet by hand .+then try again\.$/);
  assert.doesNotMatch(errorText(rejected), /[\u202E\u0007\u200B]/);
  const late: unknown = await confirmTx(async () => { throw new Error(`${HOSTILE}\nmore`); }, `0x${'aa'.repeat(32)}`).catch((e: unknown) => e);
  assert.ok(late instanceof TxFailed);
  assert.equal(late.message, `sent, not yet confirmed: 0x${'aa'.repeat(32)} (safe\\u202Etxet-desrever\\u0007\\u200B)`);
  // The name and a text code of an error, for the evidence file.
  assert.deepEqual(errorKind(Object.assign(new Error('x'), { name: HOSTILE, code: LONG })), { name: 'safe\\u202Etxet-desrever\\u0007\\u200B', code: `${'x'.repeat(REMOTE_TEXT_MAX)}… (200 characters)`, providerCode: null });
  assert.deepEqual(errorKind(Object.assign(new Error('x'), { code: 4001 })), { name: 'Error', code: 4001, providerCode: null });
  // A remote value for the evidence log: numbers stay numbers, everything else is cut and written out.
  assert.deepEqual([remoteValue(460), remoteValue('204321'), remoteValue(undefined), remoteValue(null), remoteValue(Number.NaN), remoteValue(HOSTILE)], [460, '204321', undefined, null, 'NaN', 'safe\\u202Etxet-desrever\\u0007\\u200B']);
  assert.equal(remoteValue(LONG), remoteText(LONG));
  // A raw panel of a remote answer: every key and every text, the structure kept.
  assert.deepEqual(remoteJson({ [HOSTILE]: [HOSTILE, 1, null, true, { deep: LONG }], n: 2n }), { 'safe\\u202Etxet-desrever\\u0007\\u200B': ['safe\\u202Etxet-desrever\\u0007\\u200B', 1, null, true, { deep: remoteText(LONG) }], n: '2' });
  // The wallet's maximum on the screen.
  assert.equal(readPreflight({ maxAmount: HOSTILE, fee: { z: LONG } }, 1n).maxShown, 'safe\\u202Etxet-desrever\\u0007\\u200B');
  assert.match(readPreflight({ maxAmount: '1', fee: { z: LONG } }, 1n).feeShown, /^\{"z":"x+… \(208 characters\)$/);
  assert.equal(readPreflight({ maxAmount: '0.0499', fee: '0.0001' }, 1n).maxShown, '0.0499');
}

// W3: the stored request is recomputed from its terms and the pinned factory: address, invoice id and reference hash.
{
  const pinned = { factory: '0x1111111111111111111111111111111111111111' as Address, vaultImplementation: '0x2222222222222222222222222222222222222222' as Address };
  const t: Terms = { chainId: 56, token: '0x55d398326f99059fF775485246999027B3197955', payee: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', amount: 10n ** 18n, expiry: 2_000_000_000n, reference: 'G1 run 1', salt: `0x${'07'.repeat(32)}` };
  const good = { terms: t, id: invoiceId(t, pinned.factory), refHash: refHash(t), invoice: invoiceAddress(t, pinned) };
  assert.equal(requestMatchesDeployment(good, pinned), true);
  assert.equal(requestMatchesDeployment({ ...good, id: `0x${'ab'.repeat(32)}` }, pinned), false, 'another invoice id');
  assert.equal(requestMatchesDeployment({ ...good, refHash: `0x${'ab'.repeat(32)}` }, pinned), false, 'another reference hash');
  assert.equal(requestMatchesDeployment({ ...good, invoice: pinned.factory }, pinned), false, 'another invoice address');
  assert.equal(requestMatchesDeployment({ ...good, terms: { ...t, amount: t.amount + 1n } }, pinned), false, 'other terms');
  assert.equal(requestMatchesDeployment(good, { ...pinned, factory: pinned.vaultImplementation }), false, 'another factory');
  assert.equal(requestMatchesDeployment({ ...good, terms: { ...t, salt: '0x12' as Hex } }, pinned), false, 'terms that cannot be hashed');
}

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
// X3: the announced name is the wallet's own text: cut and written out in the one label the page uses.
const loud = { ...w('a'), name: `A\u202E${'n'.repeat(200)}`, rdns: 'x\u0007' };
assert.equal(chooseWallet([loud], null, undefined).label, `A\\u202E${'n'.repeat(78)}… (202 characters) (x\\u0007)`);
assert.equal(chooseWallet([w('a')], null, undefined).label, 'Wallet a (test.a)');

// X3: the EVM wallet's answer to a transaction is a transaction hash or an error of the page.
assert.equal(evmHashFromAnswer(`0x${'aB'.repeat(32)}`), `0x${'ab'.repeat(32)}`);
for (const bad of [undefined, null, 5, {}, '', '0x', 'ab'.repeat(32), `0X${'ab'.repeat(32)}`, `0x${'ab'.repeat(33)}`, ` 0x${'ab'.repeat(32)}`, `0x${'ab'.repeat(32)}\n`, [`0x${'ab'.repeat(32)}`], { hash: `0x${'ab'.repeat(32)}` }]) {
  assert.throws(() => evmHashFromAnswer(bad), (e: unknown) => e instanceof PageError && errorKind(e).code === 'NOT_A_TRANSACTION_HASH' && e.message.startsWith('the wallet answered with something that is not a transaction hash ('), String(bad));
}
assert.throws(() => evmHashFromAnswer(`\u202E${'x'.repeat(200)}`), (e: unknown) => errorText(e) === `the wallet answered with something that is not a transaction hash (\\u202E${'x'.repeat(79)}… (201 characters))`);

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
// A sent deployment transaction is kept under its own key, apart for the simulation; anything else stored there is "unreadable".
const DEPLOY = `0x${'d4'.repeat(32)}` as Hex;
assert.deepEqual(loadDeploySent(false), { hash: null, unreadable: null });
saveDeploySent(false, DEPLOY, 0);
assert.deepEqual(loadDeploySent(false), { hash: DEPLOY, unreadable: null });
assert.deepEqual(loadDeploySent(true), { hash: null, unreadable: null }, 'the simulation has its own key');
assert.notEqual(deploySentKey(true), deploySentKey(false));
saveDeploySent(false, null, 0);
assert.equal(mem.has(deploySentKey(false)), false);
for (const bad of ['{oops', '"x"', '{}', '{"hash":"0x12"}', `{"hash":"${DEPLOY.toUpperCase()}"}`]) {
  mem.set(deploySentKey(false), bad);
  const got = loadDeploySent(false);
  assert.ok(got.hash === null && got.unreadable !== null, bad);
}
mem.delete(deploySentKey(false));

// The note of a discarded run stays stored until it is in an evidence file; a newer note is not removed by an older one.
const note = (at: string) => ({ depositAddress: null, invoiceId: null, zcashTxid: null, walletWasAsked: true, evidenceFiles: [], at });
saveDiscarded(true, note('first'));
assert.equal(peekDiscarded(true)?.at, 'first');
assert.equal(peekDiscarded(true)?.at, 'first', 'reading the note does not remove it');
saveDiscarded(true, note('second'));
dropDiscarded(true, note('first'));
assert.equal(peekDiscarded(true)?.at, 'second');
dropDiscarded(true, note('second'));
assert.equal(peekDiscarded(true), null);

(globalThis as { localStorage?: unknown }).localStorage = { getItem: () => { throw new Error('denied'); } };
assert.ok(loadDeploySent(false).unreadable !== null);
assert.equal(loadRun(true).state, 'unreadable');
assert.equal(isLocked(true, null, null), true);
assert.equal(fingerprint('{"savedAt":"a","evidenceFiles":["x"],"txid":""}'), fingerprint('{"savedAt":"b","evidenceFiles":[],"txid":""}'));
assert.notEqual(fingerprint('{"txid":""}'), fingerprint('{"txid":"a"}'));

// Hash lists of the route (SPEC section 7, row route): as sent; an unreadable entry is named by position and kind, never by value.
const ZEC = 'a1'.repeat(32);
const BSC = `0x${'B2'.repeat(32)}`;
const TEXT = 'TEXT-SENT-BY-THE-ROUTE';
assert.deepEqual(routeHashColumn(undefined, 'origin'), { hashes: [], unreadable: [] });
assert.deepEqual(routeHashColumn(null, 'destination'), { hashes: [], unreadable: [] });
assert.deepEqual(routeHashColumn([{ hash: ZEC }, { hash: ` ${BSC} ` }], 'origin'), { hashes: [ZEC, BSC], unreadable: [] });
const mixed = routeHashColumn([{ hash: ZEC }, 7, { hash: TEXT }, { hash: 5 }, null, [TEXT], TEXT], 'origin');
assert.deepEqual(mixed.hashes, [ZEC]);
// Draft 5 (W7): a text that is not a transaction hash is a problem of the library's own reader, in the order of the list.
assert.deepEqual(mixed.unreadable, [
  'entry 2: a number in the origin hash list',
  `entry 3: a text of ${TEXT.length} characters that is not a transaction hash in the origin hash list`,
  'entry 4: an object without a text hash in the origin hash list',
  'entry 5: null in the origin hash list',
  'entry 6: a list in the origin hash list',
  `entry 7: a text of ${TEXT.length} characters in the origin hash list`,
]);
// The page adds no rule of its own: what the column shows is what the library read, for every kind of "almost a hash".
for (const almost of ['pending', '', `0x${'ab'.repeat(31)}`, `${'ab'.repeat(32)}0`, `https://example.invalid/tx/${'ab'.repeat(32)}`, `0x${'ab'.repeat(31)}zz`]) {
  const got = routeHashColumn([{ hash: almost }], 'destination');
  assert.deepEqual(got, { hashes: [], unreadable: [`entry 1: a text of ${almost.length} characters that is not a transaction hash in the destination hash list`] }, almost);
}
// W7: a swapDetails that is no object is refused by the library's reader of a status record (the mock world uses the same reader).
for (const details of [TEXT, 7, true, [{ hash: ZEC }]]) {
  assert.throws(() => parseStatusResponse({ status: 'PROCESSING', swapDetails: details }), (e: unknown) => e instanceof RouteError && e.code === 'BAD_RESPONSE' && !e.message.includes(TEXT), JSON.stringify(details));
}
assert.deepEqual(parseStatusResponse({ status: 'PROCESSING' }).swapDetails, {});
assert.deepEqual(parseStatusResponse({ status: 'PROCESSING', swapDetails: null }).swapDetails, {});
for (const notAList of [TEXT, { hash: ZEC }, 7, true]) {
  const got = routeHashColumn(notAList, 'destination');
  assert.deepEqual([got.hashes.length, got.unreadable.length], [0, 1], JSON.stringify(notAList));
  assert.match(got.unreadable[0] as string, /^the list itself: .+ in place of the destination hash list$/);
}
assert.ok(!JSON.stringify([mixed, routeHashColumn(TEXT, 'destination')]).includes(TEXT), 'no text of the route is passed on');

// Criterion 3. A finished record of the route can list no Zcash transaction for good. It passes then only when two Zcash
// sources together tie the payment to it; the library's route check has compared the address and the amount.
{
  /** `agree`: how many Zcash sources report the same transaction. `zcash-b` alone does not tell that: see the cases below. */
  const seen = (route: string, agree: number, actual = 'status SUCCESS', a = 'pass', b = agree > 1 ? 'pass' : 'pending', bText = '') =>
    ({ checks: [{ id: 'route', status: route, actual }, { id: 'zcash-a', status: a, actual: '' }, { id: 'zcash-b', status: b, actual: bText }], trust: { zcashTxMapping: ['one', 'two', 'three'].slice(0, agree) } }) as unknown as VerifyResult;
  const EMPTY = `status SUCCESS; ${ROUTE_LISTS_NO_ZCASH_TX}; this one is tied to the record`;
  const TIED = { s: 'pass', note: 'route check pass; the route lists no Zcash transaction: this one is tied to its record by the one-time deposit address and the exact amount, on two Zcash sources' };
  // The id is listed: as before, whatever the second Zcash source says.
  for (const n of [2, 1]) assert.deepEqual(routeCriterion(seen('pass', n), true), { s: 'pass', note: 'route check pass' });
  assert.deepEqual(routeCriterion(seen('pass', 2, EMPTY), true), TIED);
  for (const b of ['pending', 'unavailable']) {
    assert.deepEqual(routeCriterion(seen('pass', 1, EMPTY, 'pass', b), true), { s: 'pending', note: 'route check pass; the route lists no Zcash transaction, and only one Zcash source shows this one: a second one is needed' });
  }
  // Two sources agree on a transaction with transparent inputs: that is a matter of criterion 2, and no source is missing.
  const open = seen('pass', 2, EMPTY, 'fail', 'fail');
  assert.deepEqual(routeCriterion(open, true), TIED);
  assert.deepEqual(shieldedCriterion(open), { s: 'fail', note: 'zcash-a fail, zcash-b fail' });
  // Two sources show the payment, and one alone says that it was the first: the criterion holds, and the note names it.
  const sole = seen('pass', 2, EMPTY, 'pass', 'unavailable', `height 5; the same as one; that ${FIRST_PAYMENT_BY_ONE_SOURCE} two alone`);
  assert.deepEqual(routeCriterion(sole, true), { ...TIED, note: `${TIED.note}; that ${FIRST_PAYMENT_BY_ONE_SOURCE} two alone` });
  assert.deepEqual(shieldedCriterion(sole), { s: 'pass', note: 'zcash-a pass, zcash-b unavailable for the first payment only: two sources report no transparent input' });
  // Criterion 2 in every other case: as before.
  assert.deepEqual(shieldedCriterion(seen('pass', 2)), { s: 'pass', note: 'zcash-a pass, zcash-b pass' });
  for (const b of ['pending', 'unavailable']) assert.deepEqual(shieldedCriterion(seen('pass', 1, 'x', 'pass', b)), { s: 'pending', note: `zcash-a pass, zcash-b ${b}` });
  assert.equal(shieldedCriterion(seen('pass', 1, 'x', 'pass', 'fail')).s, 'fail');
  assert.deepEqual(shieldedCriterion(null), { s: 'pending', note: 'zcash-a not run, zcash-b not run' });
  // Too late, not measured, and a record that does not fit.
  assert.equal(routeCriterion(seen('pass', 2, EMPTY), false).s, 'fail');
  assert.equal(routeCriterion(seen('pass', 2, EMPTY), null).s, 'pending');
  assert.equal(routeCriterion(seen('fail', 2, `status SUCCESS; ${ROUTE_LISTS_NO_ZCASH_TX}, and it names 5 zatoshi as deposited`), true).s, 'fail');
  for (const s of ['pending', 'unavailable']) assert.equal(routeCriterion(seen(s, 2, `status SUCCESS; ${ROUTE_LISTS_NO_ZCASH_TX}, and more`), true).s, 'pending');
  assert.deepEqual(routeCriterion(null, true), { s: 'pending', note: 'route check not run' });
  // What passed is kept in the evidence file with the words that say how it was tied.
  assert.equal(forEvidence(result('pass', EMPTY, 'ok', null)).checks[0]?.actual, EMPTY);
}
// A destination hash without 0x can be the Zcash id of a surplus that was paid back: no link to BNB Chain is made of it.
assert.equal(destinationLink(BSC), `https://bscscan.com/tx/${BSC}`);
assert.equal(destinationLink(BSC.replace('0x', '0X')), `https://bscscan.com/tx/${BSC}`);
assert.equal(destinationLink('ab'.repeat(32)), null);

// Evidence log: nothing is posted before the operator's first click; the first entry after it carries the earlier ones.
{
  const posted: Array<{ entries: Array<{ event: string }> }> = [];
  const realFetch = globalThis.fetch;
  let fail = false;
  globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
    posted.push((JSON.parse(init.body) as { log: { entries: Array<{ event: string }> } }).log);
    return { ok: !fail, status: fail ? 500 : 200, json: async () => (fail ? { error: 'simulated disk failure' } : { file: 'evidence/g1/sim-run-x.json' }) };
  }) as unknown as typeof fetch;
  try {
    const log = new EvidenceLog(true, () => null);
    log.add(0, 'run.restored');
    log.add(1, 'deployment.check');
    await log.written();
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual([posted.length, log.held, log.file], [0, 2, null], 'a page that is only looked at posts nothing');
    log.arm();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(posted.length, 0, 'the click alone posts nothing');
    log.add(2, 'request.created');
    await log.written();
    assert.deepEqual(posted.map((x) => x.entries.map((e) => e.event)), [['run.restored', 'deployment.check', 'request.created']]);
    assert.deepEqual([log.held, log.file, log.lastError], [0, 'evidence/g1/sim-run-x.json', null]);
    assert.equal(log.inFile, true);
    // A failed write is still reported, as the Pay blocker needs it.
    fail = true;
    log.add(6, 'pay.send');
    await log.written();
    assert.equal(log.lastError, 'simulated disk failure');
    assert.equal(log.inFile, false, 'W1: after a failed write the newest entry is in no file');
    fail = false;
    log.add(0, 'evidence.retry');
    await log.written();
    assert.deepEqual([log.inFile, posted.at(-1)?.entries.map((e) => e.event).slice(-2)], [true, ['pay.send', 'evidence.retry']], 'the next write carries the entry that failed');

    // W2: the page load of a run in which the wallet was asked writes at once what it has, and every entry after it.
    posted.length = 0;
    const paid = new EvidenceLog(true, () => null);
    assert.equal(paid.inFile, false, 'nothing written yet: no file');
    paid.add(0, 'run.restored');
    paid.arm(true);
    await paid.written();
    assert.deepEqual(posted.map((x) => x.entries.map((e) => e.event)), [['run.restored']]);
    paid.add(7, 'status.change');
    await paid.written();
    assert.deepEqual(posted.at(-1)?.entries.map((e) => e.event), ['run.restored', 'status.change']);
    paid.arm(true);
    await paid.written();
    assert.equal(posted.length, 2, 'arming again posts nothing');
    // W1: an action that arms a log with nothing in it posts nothing, and there is no file.
    posted.length = 0;
    const empty = new EvidenceLog(true, () => null);
    empty.arm(true);
    await empty.written();
    assert.deepEqual([posted.length, empty.inFile], [0, false]);

    // X6: a post without an answer ends by its own time limit (10 s; shortened here) and is a failed write like any other.
    const realTimeout = AbortSignal.timeout;
    const limits: number[] = [];
    AbortSignal.timeout = (ms) => {
      limits.push(ms);
      return realTimeout.call(AbortSignal, 30);
    };
    const answering = globalThis.fetch;
    try {
      const slow = new EvidenceLog(true, () => null);
      globalThis.fetch = ((_url: unknown, init: { signal?: AbortSignal }) => new Promise((_ok, no) => init.signal?.addEventListener('abort', () => no(init.signal?.reason)))) as unknown as typeof fetch;
      slow.arm();
      slow.add(6, 'pay.send');
      const ended = await Promise.race([slow.written().then(() => 'ended'), new Promise((r) => setTimeout(() => r('still waiting'), 3000))]);
      assert.deepEqual([ended, slow.lastError, slow.inFile, limits], ['ended', 'no answer within 10 s', false, [10_000]]);
      assert.equal(WRITE_LIMIT_MS, 10_000);
      globalThis.fetch = answering;
      slow.add(0, 'evidence.retry');
      await slow.written();
      assert.deepEqual([slow.inFile, posted.at(-1)?.entries.map((e) => e.event)], [true, ['pay.send', 'evidence.retry']], 'the next entry posts the whole log again');
    } finally {
      AbortSignal.timeout = realTimeout;
    }
  } finally {
    globalThis.fetch = realFetch;
  }
}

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
