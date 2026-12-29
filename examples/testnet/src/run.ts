// Sends every case to BNB Smart Chain testnet and writes the record. A run that was cut off goes on where it stopped.
//   pnpm run run -- --out ../../evidence/testnet/run.json            the real testnet
//   pnpm run run -- --out <file> --rpc http://127.0.0.1:8545         a local copy of it, for rehearsal
import { parseArgs } from 'node:util';
import { createPublicClient, encodeAbiParameters, formatEther, http, keccak256, toBytes, type Address, type Hex } from 'viem';
import { CREATE2_DEPLOYER } from '@zecpay/core';
import { Bench, factoryInit, makeBill, onChain, STATUS, Store, UNIT, type RunRecord, type Volume } from './bench.ts';
import { CASES } from './cases.ts';
import { call, Chain, CHAIN_ID, FACTORY, FACTORY_ABI, retry, RPCS, TOKEN_ABI, VAULT } from './chain.ts';
import { openWallets } from './wallet.ts';

const { values: arg } = parseArgs({ args: process.argv.slice(2).filter((a) => a !== '--'), options: { out: { type: 'string' }, rpc: { type: 'string' }, only: { type: 'string' }, volume: { type: 'string', default: '100' } } });
if (!arg.out) throw new Error('--out is missing');
const chain = new Chain(arg.rpc ? [arg.rpc] : RPCS);
const w = openWallets();
if ((await chain.main.getChainId()) !== CHAIN_ID) throw new Error('This is not BNB Smart Chain testnet.');
const start = await chain.main.getBalance({ address: w.payer.address });
console.log(`payer ${w.payer.address} has ${formatEther(start)} test BNB`);

const network = arg.rpc ? 'REHEARSAL on a local copy of BNB Smart Chain testnet' : 'BNB Smart Chain testnet';
const store = new Store(arg.out, (): RunRecord => ({
  chainId: CHAIN_ID, network, startedAt: new Date().toISOString(), finishedAt: null, factory: FACTORY, vaultImplementation: VAULT,
  wallets: { payer: w.payer.address, stranger: w.stranger.address, payee: w.payee.address }, contracts: {}, cases: [], volume: null,
}));
const rec = store.record;
if (rec.network !== network) throw new Error(`The file holds another run: ${rec.network}`);
if (rec.wallets.payer !== w.payer.address) throw new Error('The file was made with other wallets.');

// 1. The factory, through the same deterministic deployer as on mainnet, so it has the same address.
if (!rec.contracts['InvoiceFactory']) {
  let tx: Hex | null = null;
  if (!(await chain.main.getCode({ address: FACTORY }))) {
    const sent = await chain.send(w.payer, { to: CREATE2_DEPLOYER, data: factoryInit(), gas: 4_000_000n });
    if (sent.got !== 'done') throw new Error(`factory: ${sent.got}`);
    tx = sent.hash;
  }
  rec.contracts['InvoiceFactory'] = { address: FACTORY, tx };
  store.save();
}
const mainnet = createPublicClient({ transport: http('https://bsc-dataseed.bnbchain.org', { retryCount: 4 }) });
for (const address of [FACTORY, VAULT]) {
  const real = await mainnet.getCode({ address });
  const here = await retry(() => chain.main.getCode({ address }), (c) => c === real);
  if (!real || real !== here) throw new Error(`The code at ${address} is not the code on mainnet.`);
}
console.log(`factory ${FACTORY}: same address and same code as on mainnet`);

// 2. The tokens, the example sale, and what the wallets need.
for (const name of ['TestToken', 'OtherToken', 'LockedSale']) {
  if (rec.contracts[name]) continue;
  const { address, hash } = name === 'LockedSale'
    ? await chain.deploy(w.payer, name, [FACTORY, (rec.contracts['TestToken'] as { address: Address }).address]) : await chain.deploy(w.payer, 'MockToken');
  rec.contracts[name] = { address, tx: hash };
  store.save();
}
const token = (rec.contracts['TestToken'] as { address: Address }).address;
for (const t of [token, (rec.contracts['OtherToken'] as { address: Address }).address]) {
  if ((await chain.main.readContract({ address: t, abi: TOKEN_ABI, functionName: 'balanceOf', args: [w.payer.address] })) < 1_000_000n * UNIT) {
    await chain.send(w.payer, { to: t, data: call(TOKEN_ABI, 'mint', [w.payer.address, 10_000_000n * UNIT]) });
  }
}
if ((await chain.main.getBalance({ address: w.stranger.address })) < 10n ** 16n) await chain.send(w.payer, { to: w.stranger.address, value: 2n * 10n ** 16n });

// 3. The cases, one after the other.
let bad = 0;
for (const c of CASES) {
  if (arg.only && !c.id.startsWith(arg.only)) continue;
  if (rec.cases.some((r) => r.id === c.id && r.ok)) continue;
  const b = new Bench(chain, w, rec.contracts, c.id, c.group, c.title, BigInt(Math.floor(Date.now() / 1000)));
  let broken = '';
  try {
    await c.run(b);
  } catch (e) {
    broken = (e as Error).message.split('\n')[0] ?? 'failed';
    b.check('the case ran to its end', true, broken);
  }
  b.rec.ok = b.rec.steps.every((s) => s.ok) && b.rec.checks.every((k) => k.ok);
  rec.cases = [...rec.cases.filter((r) => r.id !== c.id), b.rec];
  store.save();
  if (!b.rec.ok) bad += 1;
  console.log(`${b.rec.ok ? 'ok  ' : 'BAD '} ${c.id} ${c.title}`);
  if (!b.rec.ok) for (const x of [...b.rec.steps, ...b.rec.checks]) if (!x.ok) console.log(`       ${x.what}: expected ${x.expected}, got ${x.got}`);
}

// 4. Many bills with amounts, dates and payments drawn from a seed, ten at a time.
const wanted = arg.only ? 0 : Number(arg.volume);
rec.volume ??= wanted ? { seed: `payee-only testnet ${rec.startedAt}`, bills: [] } : null;
if (rec.volume) {
  const v: Volume = rec.volume;
  const draw = (i: number, what: string, max: bigint): bigint => BigInt(keccak256(toBytes(`${v.seed}/${i}/${what}`))) % max;
  const begun = BigInt(Math.floor(Date.parse(rec.startedAt) / 1000));
  while (v.bills.length < wanted) {
    const from = v.bills.length;
    const lot = Array.from({ length: Math.min(10, wanted - from) }, (_, k) => {
      const i = from + k + 1;
      const amount = (1n + draw(i, 'cents', 500_000n)) * (UNIT / 100n);
      const kind = draw(i, 'kind', 10n);
      const paid = kind < 6n ? amount : kind < 8n ? 1n + draw(i, 'short', amount - 1n) : amount + 1n + draw(i, 'over', amount);
      const bill = makeBill({ token, payee: w.payee.address, amount, expiry: begun + draw(i, 'days', 60n) * 86_400n, reference: `Bill ${i}`, salt: keccak256(encodeAbiParameters([{ type: 'string' }], [`${v.seed}/${i}/${Date.now()}`])) });
      return { bill, paid };
    });
    const pays: Hex[] = [];
    for (const { bill, paid } of lot) pays.push(await chain.broadcast(w.payer, { to: token, data: call(TOKEN_ABI, 'transfer', [bill.address, paid]) }));
    const paidOk = await Promise.all(pays.map((h) => chain.receipt(h)));
    const settles: Hex[] = [];
    for (const { bill } of lot) settles.push(await chain.broadcast(w.stranger, { to: FACTORY, data: call(FACTORY_ABI, 'settle', [onChain(bill)]) }));
    const settledOk = await Promise.all(settles.map((h) => chain.receipt(h)));
    for (const [k, { bill, paid }] of lot.entries()) {
      const [total, , , n] = await retry(() => chain.main.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: 'invoices', args: [bill.invoiceId] }), (r) => r[0] === paid);
      const due = BigInt(bill.amount);
      const status = STATUS[paid < due ? 1 : paid === due ? 2 : 3] as (typeof STATUS)[number];
      const ok = paidOk[k]?.status === 'success' && settledOk[k]?.status === 'success' && total === paid && n === 1n;
      if (!ok) { bad += 1; console.log(`BAD  bill ${from + k + 1}: ${total} recorded, ${paid} paid`); }
      v.bills.push({ ...bill, paid: String(paid), status, payTx: pays[k] as Hex, settleTx: settles[k] as Hex, ok });
    }
    store.save();
    console.log(`${v.bills.length} of ${wanted} drawn bills`);
  }
}
if (!arg.only && !bad) { rec.finishedAt ??= new Date().toISOString(); store.save(); }

const end = (await chain.main.getBalance({ address: w.payer.address })) + (await chain.main.getBalance({ address: w.stranger.address }));
const steps = rec.cases.flatMap((c) => c.steps);
console.log(`${rec.cases.filter((c) => c.ok).length} of ${rec.cases.length} cases, ${steps.length} transactions, ${steps.filter((s) => s.expected !== 'done').length} of them refused as they should be; ${rec.volume?.bills.filter((b) => b.ok).length ?? 0} drawn bills`);
console.log(`test BNB left in payer and stranger: ${formatEther(end)}`);
process.exitCode = bad ? 1 : 0;
