// Writes the readable page of a run from its record, so that no number in it is typed by hand.
//   pnpm run report                     evidence/testnet/run.json -> evidence/testnet/README.md
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { formatEther } from 'viem';
import type { RunRecord, Step } from './bench.ts';

const dir = new URL('../../../evidence/testnet/', import.meta.url);
const run = JSON.parse(readFileSync(new URL('run.json', dir), 'utf8')) as RunRecord;
if (!run.finishedAt || !run.volume) throw new Error('The run is not finished.');
const site = 'https://testnet.bscscan.com';
const time = (s: string): string => `${s.slice(0, 10)} ${s.slice(11, 16)}`;
const num = (n: number): string => n.toLocaleString('en-US');
const steps = run.cases.flatMap((c) => c.steps);
const refused = steps.filter((s) => s.expected !== 'done');
const bills = run.volume.bills;
const link = (s: Step): string => `[${s.what}](${site}/tx/${s.tx})${s.expected === 'done' ? '' : ` ✗ \`${s.got}\``}`;
const groups = [...new Set(run.cases.map((c) => c.group))];
const sum = (l: typeof bills, k: 'amount' | 'paid'): string => Number(formatEther(l.reduce((s, b) => s + BigInt(b[k]), 0n))).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const out: string[] = [
  '# The run on BNB Smart Chain testnet', '',
  `${time(run.startedAt)} to ${time(run.finishedAt)} UTC, chain id ${run.chainId}. **${run.cases.filter((c) => c.ok).length} of ${run.cases.length} cases ended as expected, and ${bills.filter((b) => b.ok).length} of ${bills.length} drawn bills were recorded to the last unit.** ${num(steps.length + 2 * bills.length)} transactions, ${refused.length} of them refused by the contracts, as they should be.`, '',
  'Test tokens without value, our own throwaway wallets, and no ZEC: the route from Zcash has no testnet. The payments from shielded ZEC are on mainnet, in [evidence/g1](../g1/README.md), [evidence/sale](../sale) and [evidence/app](../app/README.md).', '',
  'This page is written from [run.json](run.json) by [a script](../../examples/testnet/src/report.ts). To check every transaction, contract address and bill against the chain, without a wallet or a key:', '', '```sh', 'pnpm install', 'pnpm --filter @zecpay/core build', 'pnpm --filter @payeeonly/testnet run check', '```', '', '[How it works](../../examples/testnet/README.md)', '',
  '| Contract | Address |', '|---|---|',
  ...Object.entries(run.contracts).map(([name, c]) => `| ${name}${name === 'InvoiceFactory' ? ', same address and code as on mainnet' : ''} | [\`${c.address}\`](${site}/address/${c.address}) |`), '',
  '## The cases', '', '✗ marks a call that the contracts refused, with their reason. In the cases of the sale one wallet is both seller and payer: the contract does not look at who pays.', '',
];
for (const g of groups) {
  out.push(`### ${g}`, '', '| | Case | Transactions, in order |', '|---|---|---|');
  for (const c of run.cases.filter((x) => x.group === g)) out.push(`| ${c.id} | ${c.title} | ${c.steps.map(link).join(' · ')} |`);
  out.push('');
}
out.push('## The drawn bills', '', `Amounts, due dates and payments come from the seed \`${run.volume.seed}\`. One wallet pays, another one settles, and all the money ends at the payee.`, '', '| Paid | Bills | Asked for | Paid and recorded |', '|---|---:|---:|---:|');
for (const [status, label] of [['Paid', 'the exact amount'], ['Partial', 'too little'], ['Overpaid', 'too much']] as const) {
  const l = bills.filter((b) => b.status === status);
  out.push(`| ${label} | ${l.length} | ${sum(l, 'amount')} | ${sum(l, 'paid')} |`);
}
out.push(`| **all** | **${bills.length}** | **${sum(bills, 'amount')}** | **${sum(bills, 'paid')}** |`, '', '<details><summary>Every drawn bill</summary>', '', '| Bill | Asked for | Paid | Record | Transactions |', '|---|---:|---:|---|---|');
for (const b of bills) out.push(`| ${b.reference} | ${sum([b], 'amount')} | ${sum([b], 'paid')} | ${b.status} | [pay](${site}/tx/${b.payTx}) · [settle](${site}/tx/${b.settleTx}) |`);
out.push('', '</details>', '');
writeFileSync(new URL('README.md', dir), out.join('\n'));
console.log(`written: ${fileURLToPath(new URL('README.md', dir))}`);
