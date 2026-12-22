// Node verification of a receipt link with every Zcash source (ZecBlock, Blockchair, lightwalletd) and BNB Chain.
// Usage: pnpm --filter gate verify -- "<receipt link>" [--no-write]
// Exit code 0 only for the verdict "paid on time from shielded funds".
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RouteClient, blockchairSource, decodeReceiptLink, verifyReceipt, zecblockSource } from '@zecpay/core';
import { lightwalletdSource } from '@zecpay/core/node';
import { createPublicClient, getAddress } from 'viem';
import { bsc } from 'viem/chains';
import { forEvidence } from '../src/guards';
import { readTransport } from '../src/rpc';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2).filter((a) => a !== '--');
const noWrite = args.includes('--no-write');
const linkArg = args.find((a) => !a.startsWith('--'));
if (!linkArg) {
  console.error('usage: pnpm --filter gate verify -- "<receipt link>" [--no-write]');
  process.exit(2);
}

const dir = resolve(root, 'contracts/deployments');
const pinned = resolve(dir, '56.json');
const file = existsSync(pinned) ? pinned : resolve(dir, 'predicted.json');
const dep = JSON.parse(readFileSync(file, 'utf8')) as { factory: string; vaultImplementation: string };
console.log(`deployment file: contracts/deployments/${existsSync(pinned) ? '56.json' : 'predicted.json (not pinned; address verified only if the chain has code there)'}`);

const pinnedAddresses = { factory: getAddress(dep.factory), vaultImplementation: getAddress(dep.vaultImplementation) };
const receipt = decodeReceiptLink(linkArg, pinnedAddresses);
const lwd = lightwalletdSource();
const client = createPublicClient({ chain: bsc, transport: readTransport() });
try {
  const result = await verifyReceipt(receipt, {
    route: new RouteClient(),
    // The ChainSafe proxy is left out: it forwards to zec.rocks, so it never counts next to lightwalletd.
    zcash: [zecblockSource(), blockchairSource(), lwd],
    bnb: client,
    ...pinnedAddresses,
  });
  for (const c of result.checks) {
    console.log(`[${c.status.toUpperCase().padEnd(11)}] ${c.id.padEnd(12)} ${c.actual}${c.url ? `\n               ${c.url}` : ''}`);
  }
  console.log(`\nverdict: ${result.verdict.code}: ${result.verdict.label}${result.verdict.reason ? ` (${result.verdict.reason})` : ''}`);
  console.log(`flags: ${result.verdict.flags.join(', ') || 'none'}`);
  console.log(result.trust.statement);
  const { record, history } = result.settlement;
  console.log(record ? `settlement record: totalPaid ${record.totalPaid}, ${record.settlements} settlement(s); event history ${history?.status ?? 'not read'}` : 'settlement record: not read');
  console.log(`zcash id-to-bytes mapping rests on: ${result.trust.zcashTxMapping.join(', ') || 'no source'}`);
  const ok = result.verdict.code === 'PAID_ON_TIME_SHIELDED';
  if (!noWrite) {
    // An earlier result is never replaced: a second run of the same transaction gets the time in its name.
    let name = `verify-${receipt.zcashTxid}.json`;
    if (existsSync(resolve(root, 'evidence/g1', name))) name = `verify-${receipt.zcashTxid}-${new Date().toISOString().replace(/[-:.]/g, '')}.json`;
    const out = resolve(root, 'evidence/g1', name);
    mkdirSync(dirname(out), { recursive: true });
    // The stored copy holds no text that the route chose (src/guards.ts).
    const body = { verifiedAt: new Date().toISOString(), receiptLink: linkArg, deploymentFile: file.endsWith('56.json') ? '56.json' : 'predicted.json', result: forEvidence(result) };
    writeFileSync(out, `${JSON.stringify(body, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2)}\n`, { flag: 'wx' });
    console.log(`wrote evidence/g1/${name}`);
  }
  process.exitCode = ok ? 0 : 1;
} finally {
  lwd.close();
}
