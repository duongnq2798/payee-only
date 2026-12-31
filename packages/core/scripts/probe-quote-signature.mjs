// By hand or by a schedule, after `pnpm --filter @zecpay/core build`: `node packages/core/scripts/probe-quote-signature.mjs` asks the route for ONE dry quote and exits with 0 when a pinned key still signs it, 1 when none does (no payment can start until a release), 2 when nothing could be asked.
// A dry quote creates no deposit. The answer stays in memory: only the result is printed.
import { readFileSync } from 'node:fs';
import { ROUTE_QUOTE_KEYS, RouteClient, USDT_BNB, buildQuoteRequest, checkQuoteSignature, scriptToAddress } from '../dist/index.js';

const { factory, vaultImplementation } = JSON.parse(readFileSync(new URL('../../../contracts/deployments/predicted.json', import.meta.url), 'utf8'));
const now = Date.now();
const terms = { chainId: 56, token: USDT_BNB, payee: '0x1111111111111111111111111111111111111111', amount: 25n * 10n ** 18n, expiry: BigInt(Math.floor(now / 1000) + 86_400), reference: 'signature check', salt: `0x${'07'.repeat(32)}` };
// An address with no key behind it (a fixed hash160).
const refundTo = scriptToAddress(`76a914${'42'.repeat(20)}88ac`);
const request = buildQuoteRequest({ terms, factory, vaultImplementation, refundTo, dry: true, now });
const route = new RouteClient({ fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(30_000) }) });

let answer;
try {
  answer = await route.quote(request);
} catch (e) {
  console.error(`not asked: ${e.message}`);
}
if (answer === undefined) process.exitCode = 2;
else {
  const result = await checkQuoteSignature(answer);
  // The same answer with another amount must fail, or the check says nothing.
  const changed = await checkQuoteSignature({ ...answer, quote: { ...answer.quote, amountIn: `${answer.quote.amountIn}0` } });
  const ok = result === 'valid' && changed === 'invalid';
  console.log(`${new Date(now).toISOString()} signature of a dry quote: ${result}; with a changed amount: ${changed}; pinned keys: ${ROUTE_QUOTE_KEYS.join(', ')}`);
  process.exitCode = ok ? 0 : result === 'unsupported' ? 2 : 1;
}
