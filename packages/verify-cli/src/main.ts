#!/usr/bin/env node
// Wiring only: the real public sources and the real terminal. Everything that decides is in run.ts.
import { BNB_RPC_ALTERNATES, BNB_RPC_URL, RouteClient, blockchairSource, remoteText, zecblockSource } from '@zecpay/core';
import { lightwalletdSource } from '@zecpay/core/node';
import { createPublicClient, fallback, http } from 'viem';
import { bsc } from 'viem/chains';
import { CRASHED, run } from './run.js';

let close = (): void => {};
try {
  const lwd = lightwalletdSource();
  close = () => lwd.close();
  // A read that fails on one endpoint is retried on the next, in the order given.
  const bnb = createPublicClient({ chain: bsc, transport: fallback([BNB_RPC_URL, ...BNB_RPC_ALTERNATES].map((u) => http(u)), { rank: false }) });
  process.exitCode = await run(
    process.argv.slice(2),
    // The ChainSafe proxy is left out: it forwards to zec.rocks, so it never counts next to lightwalletd.
    { route: new RouteClient(), zcash: [zecblockSource(), blockchairSource(), lwd], bnb },
    (text) => process.stdout.write(`${text}\n`),
    (text) => process.stderr.write(`${text}\n`),
  );
} catch (e) {
  process.stderr.write(`This program stopped with an error, and no verdict was reached: ${remoteText(e instanceof Error ? e.message : e)}\n`);
  process.exitCode = CRASHED;
} finally {
  close();
}
