#!/usr/bin/env node
// Wiring only: the real public sources and the real terminal. Everything that decides is in run.ts.
import { BNB_NODES, RouteClient, blockchairSource, bnbTransport, remoteText, zecblockSource } from '@zecpay/core';
import { lightwalletdSource } from '@zecpay/core/node';
import { createPublicClient } from 'viem';
import { bsc } from 'viem/chains';
import { CRASHED, run } from './run.js';

/** A question without an answer ends after 20 seconds, like the ones to lightwalletd: a connection that stands still must not hold the command for ever. */
const ask: typeof fetch = (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(20_000) });

let close = (): void => {};
try {
  const lwd = lightwalletdSource();
  close = () => lwd.close();
  // One reader for each operator: the library compares two, and takes the next one for a node that gives no answer.
  const bnb = BNB_NODES.map(({ operator, urls }) => ({ operator, read: createPublicClient({ chain: bsc, transport: bnbTransport(urls) }) }));
  process.exitCode = await run(
    process.argv.slice(2),
    // The ChainSafe proxy is left out: it forwards to zec.rocks, so it never counts next to lightwalletd.
    { route: new RouteClient({ fetch: ask }), zcash: [zecblockSource(ask), blockchairSource(ask), lwd], bnb },
    (text) => process.stdout.write(`${text}\n`),
    (text) => process.stderr.write(`${text}\n`),
  );
} catch (e) {
  process.stderr.write(`This program stopped with an error, and no verdict was reached: ${remoteText(e instanceof Error ? e.message : e)}\n`);
  process.exitCode = CRASHED;
} finally {
  close();
}
