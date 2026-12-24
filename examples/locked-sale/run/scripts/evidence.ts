// Reads a finished sale back from public data and writes one file. Signs nothing, sends nothing.
//
//   pnpm --filter @payeeonly/example-locked-sale evidence --receipt '<link>' --open <hash> --hand-over <hash>
//        [--deploy-sale <hash>] [--deploy-item <hash>]
//
// Real: BNB Chain, the public record of the route and three Zcash sources; writes evidence/sale/sale-<zcash txid>.json.
// Rehearsal: --rehearsal <port of the local anvil> --arrival <hash>; the Zcash side is simulated and NOT checked, and the
// file goes to run/rehearsal/. When a check fails nothing is written and the exit code is 1.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { SIMULATION_PREFIX } from '@payeeonly/session';
import { ROUTE_LISTS_NO_ZCASH_TX, RouteClient, blockchairSource, chainIdProblem, decodeReceiptLink, readRouteHashes, verifyReceipt, zecblockSource } from '@zecpay/core';
import { lightwalletdSource } from '@zecpay/core/node';
import { createPublicClient, http, type Hex, type PublicClient } from 'viem';
import { bsc } from 'viem/chains';
import { DEVELOPMENT_NODES } from '../../../../apps/gate/server/endpoints.ts';
import { errorText, forEvidence } from '../../../../apps/gate/src/guards.ts';
import { readTransport } from '../../../../apps/gate/src/rpc.ts';
import { DEPLOYMENT } from '../src/chain.ts';
import { EvidenceError, readSaleEvidence } from '../src/evidence.ts';

const run = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(run, '../../..');
const text = { type: 'string' } as const;

async function main(): Promise<string> {
  const { values: v } = parseArgs({ args: process.argv.slice(2).filter((a) => a !== '--'), options: { receipt: text, open: text, 'hand-over': text, 'deploy-sale': text, 'deploy-item': text, rehearsal: text, arrival: text } });
  const hash = (name: 'open' | 'hand-over' | 'deploy-sale' | 'deploy-item' | 'arrival'): Hex | null => {
    const h = v[name]?.toLowerCase();
    if (h === undefined) return null;
    if (!/^0x[0-9a-f]{64}$/.test(h)) throw new EvidenceError(`--${name} is not a transaction hash`);
    return h as Hex;
  };
  const [openTx, handOverTx] = [hash('open'), hash('hand-over')];
  if (!v.receipt || !openTx || !handOverTx) throw new EvidenceError("usage: evidence --receipt '<link>' --open <hash> --hand-over <hash> [--deploy-sale <hash>] [--deploy-item <hash>]");
  const receipt = decodeReceiptLink(v.receipt, DEPLOYMENT);
  const simulated = v.rehearsal !== undefined;
  if (simulated && !/^\d{4,5}$/.test(v.rehearsal as string)) throw new EvidenceError('--rehearsal takes the port of the local node');
  if (receipt.terms.reference.startsWith(SIMULATION_PREFIX) !== simulated) throw new EvidenceError(simulated ? 'this is no request of a rehearsal' : 'this is the request of a rehearsal: it is no evidence of anything real');
  if (!simulated && v.arrival) throw new EvidenceError('--arrival belongs to a rehearsal: for a real sale the route names the transaction');

  const client = createPublicClient({ chain: bsc, transport: simulated ? http(`http://127.0.0.1:${v.rehearsal}`) : readTransport() }) as PublicClient;
  const version: unknown = await client.request({ method: 'web3_clientVersion' });
  if (typeof version !== 'string' || version.trim() === '') throw new EvidenceError('the node gave no client version, so a development node cannot be ruled out');
  if (simulated ? !version.startsWith('anvil/') : DEVELOPMENT_NODES.some((n) => version.toLowerCase().includes(n))) throw new EvidenceError(simulated ? 'the node of a rehearsal has to be anvil' : 'the node is a development node, not BNB Chain');
  const wrong = await chainIdProblem(client);
  if (wrong) throw new EvidenceError(wrong);

  const hashes = { openTx, handOverTx, deploySaleTx: hash('deploy-sale'), deployItemTx: hash('deploy-item') };
  let arrivals: Hex[];
  let payment: unknown;
  if (simulated) {
    arrivals = [hash('arrival')].filter((h) => h !== null);
    payment = { simulated: true, note: 'No ZEC was paid. The wallet, the route and the Zcash transaction were simulated, and the USDT were created on the local chain by a storage write. Nothing on the Zcash side was checked.' };
  } else {
    const route = new RouteClient();
    const lwd = lightwalletdSource();
    try {
      const named = readRouteHashes((await route.status(receipt.depositAddress)).swapDetails.destinationChainTxHashes, 'destination');
      if (named.problems.length > 0) throw new EvidenceError('the route names a delivery that cannot be read as a transaction hash');
      arrivals = [...new Set(named.hashes.map((h): Hex => `0x${h.toLowerCase().replace(/^0x/, '')}`))];
      const result = forEvidence(await verifyReceipt(receipt, { route, zcash: [zecblockSource(), blockchairSource(), lwd], bnb: client, ...DEPLOYMENT }));
      for (const c of result.checks) console.log(`[${c.status}] ${c.id}: ${c.actual}`);
      console.log(`verdict: ${result.verdict.code}: ${result.verdict.label}`);
      if (result.verdict.code !== 'PAID_ON_TIME_SHIELDED') throw new EvidenceError(`the payment is not verified as paid on time from shielded funds (${result.verdict.code}${result.verdict.reason ? `: ${result.verdict.reason}` : ''})`);
      payment = {
        simulated: false,
        zcashTransaction: receipt.zcashTxid,
        depositAddress: receipt.depositAddress,
        verdict: result.verdict,
        // The words of the route check can hold numbers of its quote: its result is enough. Only when the route lists no Zcash transaction they are kept: they say by what the payment was tied, without a number.
        checks: result.checks.map((c) => ({ id: c.id, status: c.status, ...(c.id === 'route' ? (c.actual.includes(ROUTE_LISTS_NO_ZCASH_TX) ? { found: c.actual } : {}) : { found: c.actual, source: c.source, url: c.url }) })),
        sources: result.trust.statement,
      };
    } finally {
      lwd.close();
    }
  }
  const sale = await readSaleEvidence(client, { terms: receipt.terms, arrivals, ...hashes });
  const body = {
    ...(simulated ? { SIMULATED: 'A rehearsal on a local copy of BNB Chain. No transaction in this file exists on a public chain.' } : {}),
    simulated,
    whatIsReal: simulated
      ? 'Nothing. The contracts are the real code, run on a local chain. The payment was simulated.'
      : 'Everything named here happened on public chains: the payment from shielded ZEC, the USDT on BNB Chain, and the handover of the item by the contract.',
    declaredByTheOwner: 'Seller, payer and buyer are the same person, the owner of this project. The 1.5 USDT went to an address of the owner. The item was made for this run and has no value.',
    readAt: new Date().toISOString(),
    chainId: 56,
    receiptLink: v.receipt,
    payment,
    ...sale,
  };
  const name = `${simulated ? 'SIMULATED-' : ''}sale-${receipt.zcashTxid}`;
  const dir = simulated ? resolve(run, 'rehearsal') : resolve(root, 'evidence/sale');
  mkdirSync(dir, { recursive: true });
  // An earlier file is never replaced.
  const file = existsSync(resolve(dir, `${name}.json`)) ? `${name}-${body.readAt.replace(/[-:.]/g, '')}.json` : `${name}.json`;
  writeFileSync(resolve(dir, file), `${JSON.stringify(body, (_k, x: unknown) => (typeof x === 'bigint' ? x.toString() : x), 2)}\n`, { flag: 'wx' });
  return `${simulated ? 'examples/locked-sale/run/rehearsal' : 'evidence/sale'}/${file}`;
}

main().then(
  (file) => console.log(`every check passed; wrote ${file}`),
  (e: unknown) => {
    console.error(`REFUSED, nothing was written: ${e instanceof EvidenceError ? e.message : errorText(e)}`);
    process.exitCode = 1;
  },
);
