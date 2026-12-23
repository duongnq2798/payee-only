// Review 6 (round 3b): OPT-IN differential check, "did anything break?". Skipped unless R6_OLD_SRC names a directory
// that holds the source of the library as it was BEFORE this round (packages/core/src of the last commit before round
// 3b; at the time of the review that was git HEAD), extracted to the OS temp directory by the reviewer:
//   git archive <that commit> packages/core/src | tar -x -C <temp dir>      (and a node_modules link next to src)
//   R6_OLD_SRC=<temp dir>/packages/core/src pnpm --filter @zecpay/core exec vitest run test/review6/r6-differential.test.ts
// The same SIMULATED worlds are verified by the old and by the new code. Every difference is printed, grouped, and
// must be one of the changes SPEC draft 5 asks for. Nothing is stored. No network.
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as nowVerify from '../../src/verify.js';
import * as nowRoute from '../../src/route.js';
import * as nowSources from '../../src/zcash/sources.js';
import * as nowLink from '../../src/linkability.js';
import { DEPOSIT, FACTORY, TERMS, TXID, VAULT_IMPL, honestWorld, jsonFetch, routeBody, simFetch, simReader, type World } from '../review4/sim.js';
import { hostileValues, pathsOf, showPath, withAt } from './r6-kit.js';

const OLD = process.env.R6_OLD_SRC;
const load = async (file: string): Promise<any> => import(/* @vite-ignore */ pathToFileURL(`${OLD}/${file}`).href);
const lineOf = (r: any): string => `${r.verdict.code} [${r.checks.map((c: any) => `${c.id}:${c.status}`).join(' ')}] {${r.verdict.flags.join(',')}}`;
const read = (p: string): any => JSON.parse(readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8'));

describe.skipIf(!OLD)('review 6, OPT-IN (R6_OLD_SRC): the code before this round and the code now, on the same SIMULATED worlds', () => {
  const verifyBoth = async (w: World): Promise<{ before: any; now: any }> => {
    const [v, r, s] = await Promise.all([load('verify.ts'), load('route.ts'), load('zcash/sources.ts')]);
    const run = (verify: any, route: any, src: any): Promise<any> => {
      const f = simFetch(w);
      return verify.verifyReceipt({ terms: w.terms, depositAddress: DEPOSIT, zcashTxid: TXID }, { route: new route.RouteClient({ fetch: f }), zcash: [src.zecblockSource(f), src.blockchairSource(f)], bnb: simReader(w.chain, w.terms), factory: FACTORY, vaultImplementation: VAULT_IMPL });
    };
    return { before: await run(v, r, s), now: await run(nowVerify, nowRoute, nowSources) };
  };

  it('the old source is really another module than the new one', async () => {
    const r = await load('route.ts');
    expect(r.readRouteHashes).not.toBe(nowRoute.readRouteHashes);
    // the old reader handed out any text hash
    expect(r.readRouteHashes([{ hash: 'x' }], 'origin').hashes).toEqual(['x']);
    expect(nowRoute.readRouteHashes([{ hash: 'x' }], 'origin').hashes).toEqual([]);
  });

  it('the honest world and every single change of a FACT (state, amounts, heights, settles, sources): the same verdict, statuses, flags and texts', async () => {
    const worlds: Array<[string, (w: World) => void]> = [
      ['honest', () => undefined],
      ...(['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'INCOMPLETE_DEPOSIT', 'PROCESSING', 'REFUNDED', 'FAILED'] as const).map((s): [string, (w: World) => void] => [`state ${s}`, (w) => { (w.route.body as any).status = s; }]),
      ['no destination hash yet', (w) => { (w.route.body as any).swapDetails.destinationChainTxHashes = []; }],
      ['no origin hash', (w) => { (w.route.body as any).swapDetails.originChainTxHashes = []; }],
      ['swapDetails null', (w) => { (w.route.body as any).swapDetails = null; }],
      ['swapDetails absent', (w) => { delete (w.route.body as any).swapDetails; }],
      ['route 404', (w) => { w.route = { http: 404, body: { message: 'not found' } }; }],
      ['route 500', (w) => { w.route = { http: 500, body: { message: 'SIMULATED failure' } }; }],
      ['half paid', (w) => { w.chain.txs[Object.keys(w.chain.txs)[0] as string]!.transfers = [{ value: TERMS.amount / 2n }]; w.chain.settles = [{ block: w.chain.settles[0]!.block, swept: TERMS.amount / 2n }]; }],
      ['overpaid', (w) => { w.chain.txs[Object.keys(w.chain.txs)[0] as string]!.transfers = [{ value: TERMS.amount + 1n }]; w.chain.settles = [{ block: w.chain.settles[0]!.block, swept: TERMS.amount + 1n }]; }],
      ['not settled', (w) => { w.chain.settles = []; w.chain.pending = TERMS.amount; }],
      ['late', (w) => { const t = w.chain.timeOf; w.chain.timeOf = (b) => t(b) + 7200; }],
      ['destination reverted', (w) => { w.chain.txs[Object.keys(w.chain.txs)[0] as string]!.status = 'reverted'; }],
      ['destination unknown', (w) => { w.chain.txs[Object.keys(w.chain.txs)[0] as string]!.status = 'unknown'; }],
      ['another chain', (w) => { w.chain.chainId = 97; }],
      ['chain id fails', (w) => { w.chain.chainId = 'throw'; }],
      ['record fails', (w) => { w.chain.record = 'throw'; }],
      ['no history served', (w) => { w.chain.serveHistory = false; }],
      ['zecblock 500', (w) => { w.zecblock = { http: 500, body: {} }; }],
      ['blockchair 430', (w) => { w.blockchair = { http: 430, body: {} }; }],
      ['both zcash down', (w) => { w.zecblock = { http: 500, body: {} }; w.blockchair = { http: 430, body: {} }; }],
      ['zecblock 404', (w) => { w.zecblock = { http: 404, body: {} }; }],
      ['a hash in upper case with spaces and no 0x', (w) => { const sd = (w.route.body as any).swapDetails; sd.destinationChainTxHashes = [{ hash: `  ${String(sd.destinationChainTxHashes[0].hash).slice(2).toUpperCase()}\n` }]; }],
      ['a hash listed twice', (w) => { const sd = (w.route.body as any).swapDetails; sd.destinationChainTxHashes = [sd.destinationChainTxHashes[0], sd.destinationChainTxHashes[0]]; }],
      ['wrong recipient', (w) => { (w.route.body as any).quoteResponse.quoteRequest.recipient = FACTORY; }],
      ['wrong amount', (w) => { (w.route.body as any).quoteResponse.quoteRequest.amount = '1'; }],
      ['another deposit address', (w) => { (w.route.body as any).quoteResponse.quote.depositAddress = 't1SmWZNNQBAAKCz45GwLbwhboGYNrHVpVJv'; }],
    ];
    const differences: string[] = [];
    for (const [name, change] of worlds) {
      const w = honestWorld();
      change(w);
      const { before, now } = await verifyBoth(w);
      const strip = (r: any): string => JSON.stringify({ checks: r.checks, verdict: r.verdict, trust: r.trust }, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
      if (strip(before) !== strip(now)) differences.push(`${name}:\n   before ${lineOf(before)} ${before.verdict.reason ?? ''}\n   now    ${lineOf(now)} ${now.verdict.reason ?? ''}`);
    }
    console.log(`R6 differential, ${worlds.length} worlds of facts: ${differences.length} differ${differences.length ? `\n${differences.join('\n')}` : ''}`);
    expect(differences).toEqual([]);
  }, 120_000);

  it('a hostile value at every place of the route record: verdicts and statuses differ only where draft 5 says so', async () => {
    const base = routeBody();
    const groups = new Map<string, string[]>();
    let same = 0;
    let total = 0;
    for (const p of pathsOf(base)) {
      for (const [kind, v] of hostileValues(false, true)) {
        const w = honestWorld();
        w.route.body = withAt(base, p, v);
        const { before, now } = await verifyBoth(w);
        total++;
        if (lineOf(before) === lineOf(now)) same++;
        else {
          const key = `${lineOf(before)}\n      -> ${lineOf(now)}`;
          groups.set(key, [...(groups.get(key) ?? []), `${showPath(p)} = ${kind}`]);
        }
      }
    }
    const shown = [...groups.entries()].map(([k, v]) => `   ${k}\n      at ${v.length} place(s): ${v.slice(0, 6).join(' | ')}${v.length > 6 ? ' | ...' : ''}`).join('\n');
    console.log(`R6 differential, hostile route record: ${total} runs, ${same} with the same verdict line, ${total - same} differ in ${groups.size} group(s)\n${shown}`);
    // Draft 5 changes exactly this: a swapDetails that is not an object (route unavailable), an origin entry whose
    // hash is a text but no transaction hash (route unavailable instead of fail), and the route check of a SUCCESS
    // record none of whose destination entries can be read (pending instead of pass: it no longer says "a destination
    // hash exists" of entries it could not read). Every difference must sit at one of those places, and must START and
    // END at NOT_VERIFIABLE: no hostile value moved a verdict.
    for (const [k, places] of groups) {
      expect(k.split('\n')[0], k).toMatch(/^NOT_VERIFIABLE /);
      expect(k.split('-> ')[1], k).toMatch(/^NOT_VERIFIABLE /);
      for (const place of places) expect(place, k).toMatch(/^swapDetails( =|\.originChainTxHashes\.0\.hash =|\.destinationChainTxHashes(\.0(\.hash)?)? =)/);
    }
    expect(groups.size).toBe(3);
  }, 300_000);

  it('a hostile value at every place of the two Zcash answers: the same verdict line as before, at every place', async () => {
    const differ: string[] = [];
    let total = 0;
    for (const which of ['zecblock', 'blockchair'] as const) {
      const base = honestWorld()[which].body;
      for (const p of pathsOf(base)) {
        for (const [kind, v] of hostileValues(false, true)) {
          const w = honestWorld();
          w[which].body = withAt(base, p, v);
          const { before, now } = await verifyBoth(w);
          total++;
          if (lineOf(before) !== lineOf(now)) differ.push(`${which}.${showPath(p)} = ${kind}: ${lineOf(before)} -> ${lineOf(now)}`);
        }
      }
    }
    console.log(`R6 differential, hostile Zcash answers: ${total} runs, ${differ.length} differ${differ.length ? `\n${differ.slice(0, 20).join('\n')}` : ''}`);
    expect(differ).toEqual([]);
  }, 300_000);

  it('validateQuoteResponse on the SYNTHETIC quote with a hostile value at every place: accepted or refused as before, with the same problem codes', async () => {
    const r = await load('route.ts');
    const { SYN_NOW, SYN_TERMS, SYN_AMOUNT_IN, PIN } = await import('../helpers.js');
    const fixture = read('../fixtures/route-quote-synthetic.json');
    const ctx = { terms: SYN_TERMS, ...PIN, now: SYN_NOW, indicativeAmountIn: SYN_AMOUNT_IN };
    const outcome = (mod: any, request: any, response: any): string => {
      try {
        const v = mod.validateQuoteResponse(request, response, ctx);
        return `accepted ${v.depositAddress} ${v.amountInZat} ${v.amountInFormatted} ${v.quoteDeadline}`;
      } catch (e: any) {
        return `refused ${Array.isArray(e.problems) ? e.problems.map((x: any) => x.code).join(',') : e.message}`;
      }
    };
    expect(outcome(nowRoute, fixture.request, fixture.response)).toMatch(/^accepted t1/);
    const differ: string[] = [];
    let total = 0;
    for (const p of pathsOf(fixture.response)) {
      for (const [kind, v] of hostileValues(false, true)) {
        const resp = withAt(fixture.response, p, v);
        total++;
        const a = outcome(r, fixture.request, resp);
        const b = outcome(nowRoute, fixture.request, resp);
        if (a !== b) differ.push(`${showPath(p)} = ${kind}: ${a} -> ${b}`);
      }
    }
    for (const k of Object.keys(fixture.request)) {
      for (const [kind, v] of hostileValues(false, true)) {
        total++;
        const a = outcome(r, { ...fixture.request, [k]: v }, fixture.response);
        const b = outcome(nowRoute, { ...fixture.request, [k]: v }, fixture.response);
        if (a !== b) differ.push(`request.${k} = ${kind}: ${a} -> ${b}`);
      }
    }
    console.log(`R6 differential, quote validation: ${total} runs, ${differ.length} differ${differ.length ? `\n${differ.slice(0, 20).join('\n')}` : ''}`);
    expect(differ).toEqual([]);
  });

  it('the address lookups with a hostile value at every place of the recorded answers: the outcome differs only at the stale marks of draft 5', async () => {
    const l = await load('linkability.ts');
    const unused = read('../fixtures/spike05-cipherscan-address-unused.json');
    const used = read('../fixtures/spike05-cipherscan-address-used.json');
    const bc = read('../review/fixtures/blockchair-address-real.json');
    // SIMULATED: the recorded Blockchair answer of a used address, emptied, with the cache part the live service sends.
    const bcAddress = Object.keys(bc.response.data)[0] as string;
    const bcUnused = JSON.parse(JSON.stringify(bc.response));
    Object.assign(bcUnused.data[bcAddress].address, { balance: 0, received: 0, spent: 0, output_count: 0, unspent_output_count: 0, first_seen_receiving: null, last_seen_receiving: null, first_seen_spending: null, last_seen_spending: null, transaction_count: 0 });
    bcUnused.context.cache = { live: true, duration: 60, since: '2026-12-22 06:00:00', until: '2026-12-22 06:01:00', time: null };
    const addrOf = (url: string): string => url.split('/').pop() as string;
    const cases: Array<[string, any, string, 'zecblockAddressSource' | 'blockchairAddressSource']> = [
      ['zecblock unused (recorded)', unused.body, addrOf(unused.url), 'zecblockAddressSource'],
      ['zecblock used (recorded)', used.body, addrOf(used.url), 'zecblockAddressSource'],
      ['blockchair used (recorded)', bc.response, bcAddress, 'blockchairAddressSource'],
      ['blockchair unused (SIMULATED from the recorded one)', bcUnused, bcAddress, 'blockchairAddressSource'],
    ];
    const groups = new Map<string, string[]>();
    let total = 0;
    for (const [name, body, address, make] of cases) {
      const o = { minIndexedHeight: 1 };
      expect((await (nowLink as any)[make](jsonFetch(body), o).lookup(address)).outcome, name).toBe(name.includes('unused') ? 'NO_HISTORY_SEEN' : 'HAS_HISTORY');
      for (const p of pathsOf(body)) {
        for (const [kind, v] of hostileValues(false, true)) {
          total++;
          const a = (await l[make](jsonFetch(withAt(body, p, v)), o).lookup(address)).outcome;
          const b = (await (nowLink as any)[make](jsonFetch(withAt(body, p, v)), o).lookup(address)).outcome;
          if (a !== b) {
            const key = `${name}: ${a} -> ${b} at ${showPath(p)}`;
            groups.set(key, [...(groups.get(key) ?? []), kind]);
          }
        }
      }
    }
    const shown = [...groups.entries()].map(([k, v]) => `   ${k} = ${v.join(' | ')}`).join('\n');
    console.log(`R6 differential, address lookups: ${total} runs, ${groups.size} place(s) differ\n${shown}`);
    for (const k of groups.keys()) {
      // only "no history seen" turning into "could not check", and only at the three places of draft 5
      expect(k).toMatch(/: NO_HISTORY_SEEN -> COULD_NOT_CHECK at (meta\.stale|meta\.freshness|meta\.cache|context\.cache|context\.cache\.live)$/);
    }
    expect(groups.size).toBeGreaterThan(0);
  }, 120_000);

  it('the recorded real answers of the Zcash sources and of the address lookups: read exactly as before', async () => {
    const [s, l] = await Promise.all([load('zcash/sources.ts'), load('linkability.ts')]);
    const show = (v: unknown): string => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));
    const rows: string[] = [];
    for (const v of ['v4', 'v5', 'v6']) {
      const fx = read(`../fixtures/spike05-cipherscan-tx-${v}.json`);
      const txid = String(fx.url).split('/').slice(-2)[0] as string;
      const before = await s.zecblockSource(jsonFetch(fx.body)).getTx(txid).then(show, (e: Error) => `error ${e.message}`);
      const now = await nowSources.zecblockSource(jsonFetch(fx.body)).getTx(txid).then(show, (e: Error) => `error ${e.message}`);
      expect(now, `zecblock ${v}`).toBe(before);
      expect(now.startsWith('error'), now).toBe(false);
      rows.push(`zecblock tx ${v}: ${now.slice(0, 110)}`);
    }
    for (const name of ['unused', 'used']) {
      const fx = read(`../fixtures/spike05-cipherscan-address-${name}.json`);
      const address = String(fx.url).split('/').pop() as string;
      const before = show(await l.zecblockAddressSource(jsonFetch(fx.body)).lookup(address));
      const now = show(await nowLink.zecblockAddressSource(jsonFetch(fx.body)).lookup(address));
      expect(now, `zecblock address ${name}`).toBe(before);
      rows.push(`zecblock address ${name}: ${now.slice(0, 140)}`);
    }
    const bc = read('../review/fixtures/blockchair-address-real.json');
    const address = Object.keys(bc.response.data)[0] as string;
    const before = show(await l.blockchairAddressSource(jsonFetch(bc.response)).lookup(address));
    const now = show(await nowLink.blockchairAddressSource(jsonFetch(bc.response)).lookup(address));
    expect(now).toBe(before);
    rows.push(`blockchair address: ${now.slice(0, 140)}`);
    console.log(`R6 differential, recorded answers:\n${rows.join('\n')}`);
  });
});
