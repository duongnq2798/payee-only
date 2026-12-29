// Checks the record of a run again, with public data only: no key, no wallet, nothing of ours in between.
//   pnpm run check                      the committed record, against a public node
//   pnpm run check -- --rpc <url>       against a node of your choice
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createPublicClient, http, parseEventLogs, type Hex, type TransactionReceipt } from 'viem';
import { makeBill, onChain, same, STATUS, type Bill, type RunRecord } from './bench.ts';
import { CHAIN_ID, FACTORY, FACTORY_ABI, VAULT } from './chain.ts';

const { values: arg } = parseArgs({ args: process.argv.slice(2).filter((a) => a !== '--'), options: { file: { type: 'string', default: new URL('../../../evidence/testnet/run.json', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') }, rpc: { type: 'string', default: 'https://data-seed-prebsc-1-s1.bnbchain.org:8545' } } });
const run = JSON.parse(readFileSync(arg.file, 'utf8')) as RunRecord;
const node = createPublicClient({ transport: http(arg.rpc, { batch: { batchSize: 20 }, retryCount: 5, timeout: 30_000 }) });
const mainnet = createPublicClient({ transport: http('https://bsc-dataseed.bnbchain.org', { retryCount: 4 }) });

const faults: string[] = [];
let checks = 0;
const must = (ok: boolean, what: string): void => { checks += 1; if (!ok) faults.push(what); };
async function each<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: 20 }, async () => { for (let x = queue.shift(); x !== undefined; x = queue.shift()) await work(x); }));
}

must((await node.getChainId()) === CHAIN_ID && run.chainId === CHAIN_ID, 'chain id 97');
must(same(run.factory, FACTORY) && same(run.vaultImplementation, VAULT), 'the factory of the record is the one on mainnet');
for (const address of [FACTORY, VAULT]) must((await node.getCode({ address })) === (await mainnet.getCode({ address })), `the code at ${address} equals the code on mainnet`);

// Every transaction: is it there, and did it end as the case expected?
const receipts = new Map<Hex, TransactionReceipt>();
const sent = [
  ...run.cases.flatMap((c) => c.steps.map((s) => ({ tx: s.tx, done: s.expected === 'done', label: `${c.id}, ${s.what}` }))),
  ...(run.volume?.bills ?? []).flatMap((b) => [{ tx: b.payTx, done: true, label: `${b.reference}, pay` }, { tx: b.settleTx, done: true, label: `${b.reference}, settle` }]),
];
await each(sent, async ({ tx, done, label }) => {
  const r = await node.getTransactionReceipt({ hash: tx }).catch(() => null);
  if (r) receipts.set(tx, r);
  must(r !== null && (r.status === 'success') === done, `${label}: ${tx} should ${done ? 'succeed' : 'be refused'}, and is ${r?.status ?? 'not found'}`);
});

// Every contract of the run: did the transaction of the record make it at this address?
await each(Object.entries(run.contracts).filter(([name]) => name !== 'InvoiceFactory'), async ([name, c]) => {
  const r = c.tx ? await node.getTransactionReceipt({ hash: c.tx }).catch(() => null) : null;
  must(r?.status === 'success' && !!r.contractAddress && same(r.contractAddress, c.address), `${name}: ${c.tx} did not make a contract at ${c.address}`);
});

// Every bill: the address follows from the words, the contract's record says what the case says, and the events add up to it.
const settled = parseEventLogs({ abi: FACTORY_ABI, eventName: 'InvoiceSettled', logs: [...receipts.values()].flatMap((r) => r.logs) }).filter((l) => same(l.address, FACTORY));
async function bill(b: Bill, total: bigint, count: bigint, status: (typeof STATUS)[number], label: string): Promise<void> {
  const [paid, , , n] = await node.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: 'invoices', args: [b.invoiceId] });
  must(paid === total && n === count, `${label}: the contract says ${paid} in ${n}, the record says ${total} in ${count}`);
  const due = BigInt(b.amount);
  must(STATUS[total === 0n ? 0 : total < due ? 1 : total === due ? 2 : 3] === status, `${label}: status ${status}`);
  const mine = settled.filter((l) => l.args.invoiceId === b.invoiceId);
  must(BigInt(mine.length) === count && mine.reduce((s, l) => s + l.args.amountSwept, 0n) === total && mine.every((l) => same(l.args.payee, b.payee) && same(l.args.vault, b.address)), `${label}: the events do not add up`);
}
const all = [...run.cases.flatMap((c) => c.bills.map((b) => ({ b, label: c.id }))), ...(run.volume?.bills ?? []).map((b) => ({ b, label: b.reference }))];
await each(all, async ({ b, label }) => {
  const again = makeBill({ token: b.token, payee: b.payee, amount: BigInt(b.amount), expiry: BigInt(b.expiry), reference: b.reference, salt: b.salt });
  must(again.invoiceId === b.invoiceId && same(again.address, b.address), `${label}: the address does not follow from the terms`);
  must(same(await node.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: 'vaultOf', args: [onChain(b)] }), b.address), `${label}: the contract computes another address`);
});
// A case can settle a bill more than once; its last outcome is what the chain says today.
const last = run.cases.flatMap((c) => [...new Map(c.outcomes.map((o) => [o.bill, o])).values()].map((o) => ({ c, o })));
await each(last, ({ c, o }) => bill(c.bills[o.bill] as Bill, BigInt(o.totalPaid), BigInt(o.settlements), o.status, `${c.id}, bill ${o.bill + 1}`));
await each(run.volume?.bills ?? [], (b) => bill(b, BigInt(b.paid), 1n, b.status, b.reference));

console.log(`${run.network}, ${run.startedAt.slice(0, 10)}`);
console.log(`${run.cases.length} cases and ${run.volume?.bills.length ?? 0} drawn bills: ${sent.length} transactions, ${sent.filter((s) => !s.done).length} of them refused by the contracts, ${all.length} bills`);
console.log(faults.length ? `${faults.length} of ${checks} checks FAILED:\n  ${faults.slice(0, 20).join('\n  ')}` : `${checks} checks, all well`);
process.exitCode = faults.length ? 1 : 0;
