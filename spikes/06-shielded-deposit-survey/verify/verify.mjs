// Independent check of ../survey.mjs. It shares no code with it and reads other sources:
//   list of registrations  nearblocks        (survey.mjs: FastNEAR)
//   receipts, state        dRPC              (survey.mjs: FastNEAR)
//   raw Zcash bytes        own reader below  (survey.mjs: packages/core)
//   second Zcash view      ZecBlock
// Public chain data only, never the 1Click API. Raw answers stay in memory; only totals are printed.
//
//   node verify.mjs                a random sample of 60 registrations, about five minutes (nearblocks answers 429 above ~2 pages a minute)
//   node verify.mjs --sample=all   every registration of the window, about ten minutes
//
// dRPC held NEAR history back to block 230140345 on 2026-12-23, so this window can be read there for a short time only.
import { fileURLToPath } from 'node:url';

export const FROM = 230155274, TO = 230306274; // the window of the survey, TO not included
const CONNECTOR = 'zcash-connector.bridge.near', INTENTS = 'intents.near', TOKEN = 'zec.omft.near';
const RPC = 'https://near.drpc.org', LIST = 'https://api.nearblocks.io', ZCASH = 'https://api.zecblock.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text64 = (s) => Buffer.from(s, 'base64').toString('utf8');
export const count = (list, key = (x) => x) => { const m = {}; for (const x of list) { const k = key(x); m[k] = (m[k] ?? 0) + 1; } return Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1])); };
/** Nearest-rank percentile. */
export const rank = (list, p) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.max(0, Math.ceil(p * s.length) - 1)] : null; };

// ---------------------------------------------------------------- pure functions

/** Reads a whole Zcash transaction of version 5 or 6 (ZIP 225 layout; version 6 adds one more bundle shaped like Orchard). */
export function readZcash(b) {
  let p = 0;
  const take = (n) => { if (p + n > b.length) throw new Error('short'); p += n; return b.subarray(p - n, p); };
  const u32 = () => take(4).readUInt32LE(0), i64 = () => take(8).readBigInt64LE(0);
  const size = () => { const f = take(1)[0]; return f < 253 ? f : f === 253 ? take(2).readUInt16LE(0) : u32(); };
  const version = u32() & 0x7fffffff; take(4);
  if (version < 5) throw new Error('version ' + version);
  take(12);
  const inputs = Array.from({ length: size() }, () => { const from = take(32); take(4); take(size()); take(4); return { coinbase: from.every((x) => x === 0) }; });
  const outputs = Array.from({ length: size() }, () => { const value = i64(); take(size()); return value; });
  const spends = size(); take(96 * spends); const outs = size(); take(756 * outs);
  const sapling = spends + outs ? i64() : 0n;
  if (spends) take(32); take(192 * spends + 64 * spends + 192 * outs); if (spends + outs) take(64);
  const bundle = () => { const n = size(); if (!n) return 0n; take(820 * n + 1); const balance = i64(); take(32); take(size()); take(64 * n + 64); return balance; };
  const orchard = bundle(), ironwood = version >= 6 ? bundle() : 0n;
  if (p !== b.length) throw new Error('bytes left over');
  return { version, inputs, outputs, pools: { sapling, orchard, ironwood } }; // positive: the pool pays, negative: it receives
}

/** One registration, judged from the answer of EXPERIMENTAL_tx_status alone. */
export function readRegistration(res) {
  const args = JSON.parse(text64(res.transaction.actions[0].FunctionCall.args));
  const raw = Buffer.from(args.tx_bytes, 'base64'), z = readZcash(raw), value = z.outputs[args.vout];
  let account = null; try { account = JSON.parse(args.deposit_msg.safe_deposit.msg).receiver_id; } catch { /* straight to a NEAR account */ }
  const direct = args.deposit_msg.recipient_id !== INTENTS;
  let credit = 0n, others = 0n, token = 0n, failure = null, mintBlock = null, incl = null, fee = 0n;
  // Every outcome counts, not only the expected ones, so money that is minted and then returned would show.
  for (const { outcome, block_hash } of res.receipts_outcome) {
    if (outcome.status.Failure) failure ??= outcome.status.Failure.ActionError?.kind?.FunctionCallError?.ExecutionError ?? 'other failure';
    if (outcome.executor_id === 'zcash-client.bridge.near' && outcome.status.SuccessValue) { try { incl = JSON.parse(text64(outcome.status.SuccessValue)); } catch { /* a transfer */ } }
    for (const line of outcome.logs.filter((l) => l.startsWith('EVENT_JSON:'))) {
      const e = JSON.parse(line.slice(11));
      for (const d of [e.data].flat()) {
        if (e.event === 'verify_deposit_details') fee += BigInt(d.protocol_fee) + BigInt(d.relayer_fee);
        const sum = (who, sign, amounts) => { for (const a of amounts) if (who === account) credit += sign * BigInt(a); else others += sign * BigInt(a); };
        if (outcome.executor_id === INTENTS) {
          if (e.event === 'mt_mint') { sum(d.owner_id, 1n, d.amounts); mintBlock = block_hash; }
          if (e.event === 'mt_burn') sum(d.owner_id, -1n, d.amounts);
          if (e.event === 'mt_transfer') { sum(d.new_owner_id, 1n, d.amounts); sum(d.old_owner_id, -1n, d.amounts); }
        }
        if (outcome.executor_id === TOKEN) {
          if ((d.new_owner_id ?? (e.event === 'ft_mint' && d.owner_id)) === args.deposit_msg.recipient_id) token += BigInt(d.amount);
          if ((d.old_owner_id ?? (e.event === 'ft_burn' && d.owner_id)) === args.deposit_msg.recipient_id) token -= BigInt(d.amount);
        }
      }
    }
  }
  const credited = !failure && token === value && (direct || (credit === value && others === 0n));
  const pays = Object.entries(z.pools).filter(([, v]) => v > 0n).map(([k]) => k).join('+') || 'none';
  const refund = args.deposit_msg.refund_address;
  return {
    key: `${args.proof.tx_block_blockhash}:${args.proof.tx_index}:${args.vout}`, raw, account, value, credited, failure, mintBlock, fee, incl, pays, version: z.version,
    recipient: direct ? 'direct' : /^[0-9a-f]{64}$/.test(account ?? '') ? 'hex64' : 'named', noInput: z.inputs.length === 0, inputs: z.inputs.length, coinbase: z.inputs.some((i) => i.coinbase),
    covered: z.pools.sapling + z.pools.orchard + z.pools.ironwood >= z.outputs.reduce((a, b) => a + b, 0n), blockHash: args.proof.tx_block_blockhash, refundKind: refund ? refund.slice(0, 2) : 'none',
  };
}

export function totals(registrations) {
  // "Already deposit utxo" is a repeat: the contract had accepted this output before. In a sample its first registration may be missing.
  const repeat = (r) => /Already deposit utxo/.test(r.failure ?? '');
  const byKey = new Map(); for (const r of registrations.filter((x) => !repeat(x))) { const known = byKey.get(r.key); if (!known || (!known.credited && r.credited)) byKey.set(r.key, r); }
  const D = [...byKey.values()], S = D.filter((d) => d.recipient === 'hex64' && d.noInput), zec = (v) => Number(v) / 1e8, of = (L) => `${L.filter((d) => d.credited).length} of ${L.length}`;
  const band = (lo, hi) => of(S.filter((d) => zec(d.value) >= lo && zec(d.value) <= hi));
  return {
    registrations: registrations.length, repeats_of_an_accepted_deposit: registrations.filter(repeat).length, deposits: D.length,
    credited_in_full: Object.fromEntries([...new Set(D.map((d) => `${d.recipient}, ${d.noInput ? 'no transparent input' : 'transparent input'}`))].sort().map((g) => [g, of(D.filter((d) => `${d.recipient}, ${d.noInput ? 'no transparent input' : 'transparent input'}` === g))])),
    failures: count(registrations.filter((r) => r.failure).map((r) => r.failure)),
    no_transparent_input: `${D.filter((d) => d.noInput).length} of ${D.length}`, share_percent: Math.round((1000 * D.filter((d) => d.noInput).length) / D.length) / 10,
    credited_with_a_fee: D.filter((d) => d.credited && d.fee !== 0n).length, coinbase: D.filter((d) => d.coinbase).length, versions: count(D, (d) => 'v' + d.version),
    paying_pools_without_transparent_input: count(D.filter((d) => d.noInput), (d) => d.pays), pools_cover_all_outputs: `${D.filter((d) => d.noInput && d.covered).length} of ${D.filter((d) => d.noInput).length}`,
    transparent_input_and_a_paying_pool: D.filter((d) => !d.noInput && d.pays !== 'none').length,
    shielded_hex64: { from_0_0015_to_0_0025_zec: band(0.0015, 0.0025), at_or_below_0_005_zec: band(0, 0.005), median_zec: rank(S.map((d) => zec(d.value)), 0.5)?.toFixed(4), refund_address: count(S, (d) => d.refundKind), different_accounts: new Set(S.map((d) => d.account)).size },
  };
}

/** Longest stretch without a registration, the end of the window included. */
export function silence(heights, from, to) {
  const s = [from, ...heights.filter((h) => h >= from && h < to).sort((a, b) => a - b), to]; let best = [0, 0, 0];
  for (let i = 1; i < s.length; i++) if (s[i] - s[i - 1] > best[0]) best = [s[i] - s[i - 1], s[i - 1], s[i]];
  return { blocks: best[0], after_block: best[1], before_block: best[2] };
}

/** Nothing that looks like an address, an account or a transaction id may be printed. */
export function guard(text) {
  const bad = text.match(/\b0x[0-9a-f]{40}\b|\b[0-9a-f]{64}\b|\b(?:t[13]|u1|zs1|tex1|bc1|T)[a-z0-9]{25,}\b|\b[1-9A-HJ-NP-Za-km-z]{43,44}\b/gi);
  if (bad) throw new Error(`${bad.length} identifier(s) in the output; nothing printed`);
  return text;
}

// ---------------------------------------------------------------- reading

const gap = { [new URL(LIST).host]: 31_000, [new URL(RPC).host]: 260, [new URL(ZCASH).host]: 260 }, next = {}; let hold = 0, refused = 0;
async function call(url, body) {
  const { host } = new URL(url);
  for (let attempt = 1; ; attempt++) {
    const at = Math.max(Date.now(), next[host] ?? 0, hold); next[host] = at + gap[host]; await sleep(at - Date.now());
    const r = await fetch(url, { ...(body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), signal: AbortSignal.timeout(60_000) }).catch(() => null);
    if (r?.ok) return r.json();
    if (r?.status === 429) { if (++refused >= 3) throw new Error(`${host} answered 429 three times`); hold = Date.now() + 60_000; }
    if (attempt >= 4 || (r && r.status < 500 && r.status !== 429)) throw new Error(`${host}: HTTP ${r?.status ?? 'none'}`);
  }
}
const rpc = async (method, params) => { const a = await call(RPC, { jsonrpc: '2.0', id: 1, method, params }); if (a.result == null) throw new Error(`${method}: ${a.error?.cause?.name ?? 'no result'}`); return a.result; };
const view = async (method_name, block_id) => JSON.parse(Buffer.from((await rpc('query', { request_type: 'call_function', account_id: CONNECTOR, method_name, args_base64: 'e30=', ...(block_id ? { block_id } : { finality: 'final' }) })).result).toString());
const parallel = async (list, fn) => { let i = 0; await Promise.all(Array.from({ length: 4 }, async () => { while (i < list.length) await fn(list[i++]); })); };

async function main() {
  const wanted = /^--sample=(\d+|all)$/.exec(process.argv[2] ?? '--sample=60')?.[1]; if (!wanted) throw new Error('use --sample=<number> or --sample=all');
  const started = new Date().toISOString().slice(0, 19) + 'Z', rows = new Map(); let cursor = null, low = Infinity;
  do {
    const page = await call(`${LIST}/v1/account/${CONNECTOR}/txns?per_page=100&order=desc&method=verify_deposit_v2${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`);
    for (const x of page.txns) { const h = Number(x.receipt_block.block_height); rows.set(x.transaction_hash, { hash: x.transaction_hash, signer: x.predecessor_account_id, h }); low = Math.min(low, h); }
    cursor = page.txns.length ? page.cursor : null; console.error(`listed ${rows.size}, back to block ${low}`);
  } while (cursor && low >= FROM);
  const heights = [...rows.values()].map((r) => r.h), inside = [...rows.values()].filter((r) => r.h > FROM && r.h <= TO);
  const chosen = wanted === 'all' ? inside : inside.sort(() => Math.random() - 0.5).slice(0, Number(wanted)), registrations = [];
  await parallel(chosen, async (r) => registrations.push(readRegistration(await rpc('EXPERIMENTAL_tx_status', { tx_hash: r.hash, sender_account_id: r.signer, wait_until: 'EXECUTED' }))));
  const hole = silence(heights, FROM, Math.max(...heights)), [a, b] = await Promise.all([hole.after_block + 60, TO].map((h) => view('get_metadata', h)));
  const result = {
    started, finished: new Date().toISOString().slice(0, 19) + 'Z', window: { from: FROM, to_not_included: TO }, registrations_in_the_window: inside.length, read: registrations.length, totals: totals(registrations),
    longest_silence_since_the_window_began: hole, connector_state_unchanged_from_the_silence_to_the_window_end: JSON.stringify(a) === JSON.stringify(b),
    refund_requests_and_unfinished_deposits: { window_start: [Object.keys(await view('get_refund_requests_paged', FROM)).length, Object.keys(await view('get_utxos_in_progress_paged', FROM)).length], window_end: [Object.keys(await view('get_refund_requests_paged', TO)).length, Object.keys(await view('get_utxos_in_progress_paged', TO)).length] },
  };
  console.log(guard(JSON.stringify(result, null, 2)));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error('verify: ' + e.message); process.exitCode = 1; });
