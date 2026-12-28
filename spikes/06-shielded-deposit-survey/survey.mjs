// Survey of ZEC deposits on NEAR: are deposits that come out of a shielded pool credited by the NEAR Intents route?
//
// Public chain data only: FastNEAR transaction API, a NEAR RPC, ZecBlock. It never calls the 1Click API.
// Raw answers stay in memory. The evidence file holds totals only, and a guard refuses to write anything that
// looks like an address, an account or a transaction id.
//
//   node survey.mjs                                  about 24 hours of NEAR blocks that ended about two hours ago
//   node survey.mjs --from=<block> --to=<block>      the same block range again ("to" is not included)
//   node survey.mjs ... --compare=evidence/<file>    also compare the totals with an earlier run
//   node survey.mjs ... --points                     only the picture of apps/web /live: a rounded amount and the seconds of
//                                                    every shielded-funded deposit, into evidence/points-<first day>.json
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const READER = join(HERE, '..', '..', 'packages', 'core', 'dist', 'index.js');

const TX_API = 'https://tx.main.fastnear.com';
const RPC = 'https://free.rpc.fastnear.com';
const ZCASH_API = 'https://api.zecblock.com';

const CONNECTOR = 'zcash-connector.bridge.near'; // registers Zcash deposits on NEAR
const LIGHT_CLIENT = 'zcash-client.bridge.near'; // knows the Zcash block headers
const RELAYER = 'omni-relayer.bridge.near'; // on the connector's white list, so no extra confirmations
const TOKEN = 'zec.omft.near';
const INTENTS = 'intents.near';
const ZEC = `nep141:${TOKEN}`;
const WRAPPED_NEAR = 'nep141:wrap.near'; // also used to pay storage fees, see onward()
const USDT_ON_BNB = 'nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near';

const DAY = 151_000; // NEAR blocks in about 24 hours
const TWO_HOURS = 12_600; // NEAR blocks: how long every followed deposit is watched
const FOLLOWED = 120; // sample sizes
const TIMED = 150;
const CROSS_CHECKED = 20;
const FEWEST = 30; // with fewer deposits a median or a minimum describes single payments, so nothing is written

const fail = (message) => { throw new Error(message); };
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const note = (message) => console.error(`${new Date().toISOString().slice(11, 19)}  ${message}`);
const json = (text) => { try { return JSON.parse(text); } catch { return undefined; } };
const text64 = (base64) => Buffer.from(base64 ?? '', 'base64').toString();
const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const count = (list, key) => { const out = {}; for (const x of list) { const k = key(x); out[k] = (out[k] ?? 0) + 1; } return Object.fromEntries(Object.entries(out).sort()); };
const percent = (part, all) => (all ? Math.round((1000 * part) / all) / 10 : null);
const zec = (zat) => (Number(zat) / 1e8).toFixed(4);
const utc = (ns) => new Date(Number(BigInt(ns) / 1_000_000n)).toISOString().slice(0, 19) + 'Z';
/** Nearest-rank percentile of a sorted list. */
const rank = (sorted, share) => sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)];
/** `size` items, evenly spaced over the list. The same list always gives the same sample. */
const spaced = (list, size) => (list.length <= size ? list : Array.from({ length: size }, (_, i) => list[Math.floor((i * list.length) / size)]));

// ---------------------------------------------------------------- requests

// Pause between two request starts, per host. FastNEAR answered HTTP 429 at about 60 requests a minute without a key;
// ZecBlock documents 600 a minute. At most 4 requests are open at the same time over all hosts.
const gap = { [new URL(TX_API).host]: 1080, [new URL(RPC).host]: 500, [new URL(ZCASH_API).host]: 250 };
const http = { requests: {}, retries: 0, answers_429: 0, transactions_read_again: 0, transactions_still_incomplete: 0 };
const nextStart = {};
const queue = [];
let open = 0;
let pausedUntil = 0;
let stopped = null;

async function turn(host) {
  for (;;) {
    if (stopped) throw new Error(stopped);
    const now = Date.now();
    const at = Math.max(nextStart[host] ?? 0, pausedUntil);
    if (now >= at) { nextStart[host] = now + gap[host]; return; }
    await sleep(at - now + 5);
  }
}

async function call(url, body) {
  const { host } = new URL(url);
  if (open < 4) open++;
  else await new Promise((go) => queue.push(go));
  try {
    for (let attempt = 1; ; attempt++) {
      await turn(host);
      http.requests[host] = (http.requests[host] ?? 0) + 1;
      let problem;
      try {
        const post = body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
        const answer = await fetch(url, { ...post, signal: AbortSignal.timeout(60_000) });
        if (answer.ok) return await answer.json();
        problem = `HTTP ${answer.status}`;
        if (answer.status === 429) {
          // Everything stops and waits, then goes on more slowly. The third 429 ends the run.
          if (++http.answers_429 >= 3) stopped = `${host} answered 429 three times`;
          pausedUntil = Math.max(pausedUntil, Date.now() + Math.max(60_000, 1000 * (Number(answer.headers.get('retry-after')) || 0)));
          gap[host] = Math.round(gap[host] * 1.3);
          note(`${host} answered 429: waiting a minute`);
        } else if (answer.status < 500) attempt = 4;
      } catch (error) {
        problem = error.message;
      }
      if (attempt >= 4) throw new Error(`${host}: ${problem}`);
      http.retries++;
      await sleep(1500 * attempt);
    }
  } finally {
    const go = queue.shift();
    if (go) go();
    else open--;
  }
}

async function view(account_id, method_name, args = {}) {
  const params = { request_type: 'call_function', finality: 'final', account_id, method_name, args_base64: Buffer.from(JSON.stringify(args)).toString('base64') };
  const answer = await call(RPC, { jsonrpc: '2.0', id: 'survey', method: 'query', params });
  if (!answer.result?.result) throw new Error(`${account_id} ${method_name}: ${JSON.stringify(answer.error ?? answer.result?.error).slice(0, 200)}`);
  return JSON.parse(Buffer.from(answer.result.result).toString());
}

/** All transactions in which an account takes part, oldest first. */
async function accountRows(query, label) {
  const rows = [];
  let token;
  let said;
  do {
    const page = await call(`${TX_API}/v0/account`, { desc: false, limit: 200, ...query, ...(token && { resume_token: token }) });
    said ??= page.txs_count;
    rows.push(...page.account_txs);
    token = page.account_txs.length ? page.resume_token : null;
    if (label) note(`${label}: listed ${rows.length} of ${said}`);
  } while (token);
  return { rows, said };
}

/** True when every receipt that an outcome names is in the answer. */
function isWhole(t) {
  const ids = new Set(t.receipts.map((x) => x.receipt.receipt_id));
  return [t.execution_outcome, ...t.receipts.map((x) => x.execution_outcome)].every((o) => o?.outcome.receipt_ids.every((id) => ids.has(id)));
}

/**
 * Reads transactions by hash, 20 at a time, and keeps only what `reduce` returns. The API sometimes returns a
 * transaction twice or without its last receipts, so the fullest copy is used, and where `needsAll` says that the
 * receipts matter, an incomplete one is asked for again (up to three times).
 */
async function readTransactions(hashes, needsAll, reduce, label) {
  const out = new Map();
  let left = [...new Set(hashes)];
  for (let round = 1; left.length; round++) {
    const again = [];
    let done = 0;
    await Promise.all(chunks(left, 20).map(async (batch) => {
      const fullest = new Map();
      for (const t of (await call(`${TX_API}/v0/transactions`, { tx_hashes: batch })).transactions) {
        const known = fullest.get(t.transaction.hash);
        if (!known || known.receipts.length < t.receipts.length) fullest.set(t.transaction.hash, t);
      }
      for (const hash of batch) {
        const t = fullest.get(hash);
        const whole = t && (!needsAll(t) || isWhole(t));
        if (!whole && round <= 3) again.push(hash);
        else if (!t) throw new Error('the API does not return one of the listed transactions');
        else {
          if (!whole) http.transactions_still_incomplete++;
          out.set(hash, reduce(t, whole));
        }
      }
      done += batch.length;
      if (label && done % 500 < batch.length) note(`${label}: read ${done} of ${left.length}`);
    }));
    http.transactions_read_again += again.length;
    left = again;
  }
  return out;
}

// ---------------------------------------------------------------- reading a transaction

/** Texts of failures are kept, but nothing in them that names somebody. */
const anonymous = (text) => text
  .replace(/0x[0-9a-f]{40}|[0-9a-f]{64}|[1-9A-HJ-NP-Za-km-z]{32,}/gi, '<id>')
  .replace(/[a-z0-9_-]+(\.[a-z0-9_-]+)*\.(near|tg)\b/g, '<account>');

function failureText(failure) {
  const error = failure?.ActionError?.kind?.FunctionCallError?.ExecutionError ?? JSON.stringify(failure);
  return anonymous(String(error)).slice(0, 200);
}

/** One receipt: who called what, how it ended, what it returned and which events it logged. */
function step({ receipt, execution_outcome }) {
  const { status, logs, receipt_ids } = execution_outcome.outcome;
  const returned = status.SuccessValue === undefined ? undefined : text64(status.SuccessValue);
  return {
    id: receipt.receipt_id,
    to: receipt.receiver_id,
    calls: (receipt.receipt?.Action?.actions ?? []).filter((a) => a.FunctionCall).map((a) => ({ method: a.FunctionCall.method_name, args: a.FunctionCall.args })),
    failure: status.Failure ? failureText(status.Failure) : status.SuccessValue === undefined && !status.SuccessReceiptId ? 'the receipt has no result' : null,
    value: returned === undefined ? undefined : (json(returned) ?? returned),
    events: logs.filter((l) => l.startsWith('EVENT_JSON:')).map((l) => json(l.slice(11))).filter(Boolean).map((e) => ({ ...e, data: [e.data].flat() })),
    next: receipt_ids,
    ns: execution_outcome.block_timestamp,
  };
}
const stepsOf = (t) => new Map(t.receipts.map((x) => [x.receipt.receipt_id, step(x)]));

const isRegistration = (method) => /^(safe_)?verify_deposit(_v\d+)?$/.test(method);
const hasRegistration = (t) => t.receipts.some((x) => x.receipt.receiver_id === CONNECTOR && (x.receipt.receipt?.Action?.actions ?? []).some((a) => isRegistration(a.FunctionCall?.method_name)));

/**
 * Version, inputs and value of the Zcash transaction. "shielded" means: no transparent input at all, so the money can
 * only come from a shielded pool. That conclusion does not hold for version 7, which can also spend post-quantum
 * transparent coins, nor can it be read from a compact proof, so those stay "not classified".
 */
function readZcash(txBytes, vout, parse) {
  if (typeof txBytes !== 'string') return { version: txBytes.version_header & 0x7fffffff, funding: 'not classified', bytes: null };
  const bytes = Buffer.from(txBytes, 'base64');
  const version = bytes.readUInt32LE(0) & 0x7fffffff;
  if (version < 4 || version > 6) return { version, funding: 'not classified', bytes };
  const { transparentInputs, outputs } = parse(bytes.toString('hex'));
  return { version, funding: transparentInputs === 0 ? 'shielded' : 'transparent', value: outputs[vout].valueZat, bytes };
}

/** One call of verify_deposit_v2 and everything that followed from it. */
function readRegistration(first, { args }, all, whole, height, hash, parse) {
  const { deposit_msg: message, tx_bytes, vout, proof } = json(text64(args));
  const chain = [];
  const walk = (s) => { if (s && !chain.includes(s)) { chain.push(s); for (const id of s.next) walk(all.get(id)); } };
  walk(first);
  const returned = (method) => chain.findLast((s) => s.calls.some((c) => c.method === method))?.value;
  const data = (to, name) => chain.filter((s) => s.to === to).flatMap((s) => s.events.filter((e) => e.event === name).flatMap((e) => e.data.map((d) => ({ ...d, ns: s.ns }))));

  const viaIntents = message.recipient_id === INTENTS;
  const account = viaIntents ? json(message.safe_deposit?.msg)?.receiver_id : message.recipient_id;
  const zcash = readZcash(tx_bytes, vout, parse);

  // Credited: the token contract minted, the receiver kept everything, and the balance event names the account
  // of the deposit message with exactly the value of the Zcash output. safe_mint_callback alone is not enough:
  // the contract also returns true there when the mint itself broke.
  const mints = viaIntents ? data(INTENTS, 'mt_mint') : data(TOKEN, 'ft_transfer').concat(data(TOKEN, 'ft_mint'));
  const credit = mints.find((m) => (viaIntents ? m.owner_id === account && String(m.token_ids) === ZEC : (m.new_owner_id ?? m.owner_id) === account));
  const amount = credit && String(viaIntents ? credit.amounts : credit.amount);
  const kept = !viaIntents || (returned('ft_on_transfer') === '0' && returned('ft_resolve_transfer') === amount);
  const credited = Boolean(credit) && kept && returned('safe_mint_callback') === true && amount === String(zcash.value ?? amount);
  const failure = chain.find((s) => s.failure)?.failure ?? null;

  let outcome = 'refused';
  if (!whole) outcome = 'incomplete';
  else if (credited) outcome = failure ? 'unclear' : 'credited';
  else if (/Already deposit utxo/.test(failure)) outcome = 'repeat';

  return {
    key: `${proof.tx_block_blockhash}:${proof.tx_index}:${vout}`, // the Zcash output, however often it is registered
    hash, height, account, outcome, zcash, vout,
    reason: outcome === 'credited' ? null : (failure ?? 'no failed receipt, but no credit either'),
    recipient: !viaIntents ? 'direct' : /^[0-9a-f]{64}$/.test(account) ? 'one_click_style' : 'other_account',
    refundAddress: message.refund_address ?? null,
    coinbase: proof.tx_index === 0,
    blockHash: proof.tx_block_blockhash,
    inclusion: chain.find((s) => s.to === LIGHT_CLIENT)?.value ?? null,
    fee: data(CONNECTOR, 'verify_deposit_details').reduce((sum, d) => sum + BigInt(d.protocol_fee) + BigInt(d.relayer_fee), 0n),
    creditNs: credit?.ns ?? null,
    txid: data(CONNECTOR, 'utxo_added')[0]?.utxo_storage_keys[0].split('@')[0] ?? null,
  };
}

/** Registrations of the same Zcash output are one deposit. It counts as credited when one of them was. */
function mergeRegistrations(registrations) {
  const byOutput = Map.groupBy(registrations, (r) => r.key);
  return [...byOutput.values()].map((all) => {
    const best = all.find((r) => r.outcome === 'credited') ?? all.find((r) => r.outcome !== 'repeat') ?? all[0];
    // Only repeats in the window: the contract already held this output, so it was credited before the window.
    return { ...best, outcome: best.outcome === 'repeat' ? 'credited_before_the_window' : best.outcome, registrations: all.length };
  }).sort((a, b) => a.height - b.height || (a.key < b.key ? -1 : 1));
}

// ---------------------------------------------------------------- what happened after the credit

/** What the credited account did within two hours, from the event logs of intents.near. */
function onward(deposit, transactions) {
  const me = deposit.account;
  const r = { zecTo: new Set(), got: new Set(), withdrawals: [], returnedZat: 0n };
  for (const steps of transactions) {
    const mine = [];
    for (const s of steps) {
      if (s.to !== INTENTS) continue;
      for (const e of s.events) for (const d of e.data) {
        if (e.event === 'mt_transfer' && d.new_owner_id === me) for (const token of d.token_ids) if (token !== ZEC) r.got.add(token);
        if (e.event === 'mt_transfer' && d.old_owner_id === me && d.token_ids.includes(ZEC)) r.zecTo.add(d.new_owner_id);
        if (e.standard === 'dip4' && /withdraw$/.test(e.event) && d.account_id === me) {
          const token = e.event === 'native_withdraw' ? WRAPPED_NEAR : e.event === 'mt_withdraw' ? `nep245:${d.token}:${d.token_ids}` : `nep141:${d.token}`;
          mine.push({ token, amount: String(d.amount ?? d.amounts), ns: s.ns, target: json(d.msg)?.recipient ?? d.memo ?? d.receiver_id });
        }
      }
    }
    if (!mine.length) continue;
    // Completed on NEAR: nothing in this transaction failed, and the contract reports the full amount as withdrawn.
    const broken = steps.some((s) => s.failure);
    const resolved = steps.filter((s) => s.calls.some((c) => c.method === 'ft_resolve_withdraw')).map((s) => String(s.value));
    for (const w of mine) r.withdrawals.push({ ...w, completed: !broken && (!w.token.startsWith('nep141:') || w.token === WRAPPED_NEAR || resolved.includes(w.amount)) });
  }
  for (const w of r.withdrawals.filter((w) => w.token === ZEC)) {
    if (deposit.refundAddress && String(w.target).endsWith(deposit.refundAddress)) r.returnedZat += BigInt(w.amount);
  }
  // Wrapped NEAR is what the route uses to pay storage fees, so it is an output only when the account withdraws it.
  if (!r.withdrawals.some((w) => w.token === WRAPPED_NEAR)) r.got.delete(WRAPPED_NEAR);
  const other = r.withdrawals.filter((w) => w.token !== ZEC);
  if (r.zecTo.size && r.got.size) r.result = other.length ? 'swapped_and_withdrawn' : 'swapped_and_kept_inside_near_intents';
  // A small rest goes back to the refund address beside other results too, so only 90% or more counts as a refund.
  else if (r.returnedZat * 10n >= deposit.zcash.value * 9n) r.result = 'zec_returned_to_the_refund_address';
  else if (r.withdrawals.length) r.result = 'zec_withdrawn_to_another_recipient';
  else r.result = r.zecTo.size ? 'zec_passed_on_no_output_seen_here' : 'not_moved';
  return r;
}

async function followOnward(deposits) {
  const firstPerAccount = [...new Map(deposits.toReversed().map((d) => [d.account, d])).values()].sort((a, b) => a.height - b.height || (a.key < b.key ? -1 : 1));
  const sample = spaced(firstPerAccount, FOLLOWED);
  let listed = 0;
  const watched = await Promise.all(sample.map(async (deposit) => {
    const until = { account_id: deposit.account, to_tx_block_height: deposit.height + TWO_HOURS };
    const first = await call(`${TX_API}/v0/account`, { ...until, desc: false, limit: 200 });
    const isNew = first.account_txs[0]?.transaction_hash === deposit.hash;
    // An older account: its first page may be history only, so its two hours are listed on their own.
    const rows = isNew && !first.resume_token ? first.account_txs : (await accountRows({ ...until, from_tx_block_height: deposit.height })).rows;
    if (++listed % 40 === 0) note(`onward: listed ${listed} of ${sample.length} accounts`);
    return { deposit, isNew, hashes: rows.map((r) => r.transaction_hash).filter((h) => h !== deposit.hash) };
  }));
  const steps = await readTransactions(watched.flatMap((w) => w.hashes), () => true, (t) => [...stepsOf(t).values()], 'onward');
  const all = watched.map((w) => ({ ...w, ...onward(w.deposit, w.hashes.map((h) => steps.get(h))) }));

  const swapped = all.filter((w) => w.result.startsWith('swapped'));
  const usdt = swapped.filter((w) => w.got.has(USDT_ON_BNB));
  const small = all.filter((w) => w.deposit.zcash.value <= 500_000n);
  const partly = swapped.filter((w) => w.returnedZat > 0n);
  const withdrawals = all.flatMap((w) => w.withdrawals);
  const seconds = all.filter((w) => w.withdrawals.length).map((w) => Math.min(...w.withdrawals.map((x) => Number((BigInt(x.ns) - BigInt(w.deposit.creditNs)) / 1_000_000n) / 1000))).sort((a, b) => a - b);
  const zecTargets = Object.values(count(all.flatMap((w) => [...w.zecTo]), (x) => x));
  return {
    accounts_to_choose_from: firstPerAccount.length,
    followed: all.length,
    first_seen_on_near_with_this_deposit: all.filter((w) => w.isNew).length,
    zec_went_to_one_common_account: Math.max(0, ...zecTargets),
    result: count(all, (w) => w.result),
    result_when_the_deposit_message_has_a_refund_address: count(all.filter((w) => w.deposit.refundAddress), (w) => w.result),
    swapped: swapped.length,
    swapped_into_usdt_on_bnb_chain: usdt.length,
    usdt_withdrawn_to_bnb_chain: usdt.filter((w) => w.withdrawals.some((x) => x.token === USDT_ON_BNB && x.completed)).length,
    swapped_into_another_bnb_chain_token: swapped.filter((w) => [...w.got].some((t) => t !== USDT_ON_BNB && /^nep141:bnb[-.]|^nep245:v2_1\.omni\.hot\.tg:56_/.test(t))).length,
    part_of_the_zec_returned_beside_a_swap: { accounts: partly.length, largest_share_percent: Math.max(0, ...partly.map((w) => percent(Number(w.returnedZat), Number(w.deposit.zcash.value)))) },
    withdrawals: { all: withdrawals.length, completed_on_near: withdrawals.filter((w) => w.completed).length },
    at_or_below_0_005_zec: { followed: small.length, swapped: small.filter((w) => swapped.includes(w)).length, into_usdt_on_bnb_chain: small.filter((w) => usdt.includes(w)).length },
    seconds_from_credit_to_first_withdrawal: { sample: seconds.length, median: Math.round(rank(seconds, 0.5)), p90: Math.round(rank(seconds, 0.9)) },
  };
}

// ---------------------------------------------------------------- Zcash side

/** Seconds from the Zcash block to the credit on NEAR, for those deposits whose block is the one that was proven on NEAR. */
async function secondsToCredit(sample) {
  const blocks = new Map(await Promise.all([...new Set(sample.map((d) => d.inclusion.tx_block_height))].map(async (h) => [h, (await call(`${ZCASH_API}/v1/blocks/${h}?summary=1`)).data])));
  const block = (d) => blocks.get(d.inclusion.tx_block_height);
  return new Map(sample.filter((d) => block(d).hash === d.blockHash).map((d) => [d, Number(BigInt(d.creditNs) / 1_000_000n) / 1000 - Number(block(d).timestamp)]));
}

async function timeToCredit(deposits) {
  const sample = spaced(deposits, TIMED);
  const seconds = [...(await secondsToCredit(sample)).values()].sort((a, b) => a - b);
  return { sample: seconds.length, block_hash_differs_from_the_proof: sample.length - seconds.length, median: Math.round(rank(seconds, 0.5)), p90: Math.round(rank(seconds, 0.9)), shortest: Math.round(seconds[0]), longest: Math.round(seconds.at(-1)) };
}

/** Does a second reader (the node behind ZecBlock) see the same transaction, and do shielded pools pay for all of it? */
async function secondReader(deposits) {
  const checks = await Promise.all(spaced(deposits, CROSS_CHECKED).map(async (d) => {
    const { decoded: x } = (await call(`${ZCASH_API}/v1/transactions/${d.txid}/verbose`)).data;
    const pools = { sapling: x.valueBalanceZat ?? 0, orchard: x.orchard?.valueBalanceZat ?? 0, ironwood: x.ironwood?.valueBalanceZat ?? 0 };
    const outputs = x.vout.reduce((sum, o) => sum + Math.round(o.value * 1e8), 0);
    return {
      same_bytes: x.hex === d.zcash.bytes.toString('hex'),
      no_transparent_input: x.vin.length === 0,
      shielded_pools_pay_all_outputs: pools.sapling + pools.orchard + pools.ironwood >= outputs,
      pools: Object.keys(pools).filter((p) => pools[p] > 0).join('+'),
    };
  }));
  const yes = (name) => checks.filter((c) => c[name]).length;
  return { sample: checks.length, same_bytes: yes('same_bytes'), no_transparent_input: yes('no_transparent_input'), shielded_pools_pay_all_outputs: yes('shielded_pools_pay_all_outputs'), paying_pool: count(checks, (c) => c.pools || 'none') };
}

async function connectorConfig() {
  const config = await view(CONNECTOR, 'get_config');
  const { version, link } = await view(CONNECTOR, 'contract_source_metadata');
  const tip = await view(LIGHT_CLIENT, 'get_last_block_height');
  const fee = config.deposit_bridge_fee;
  return {
    contract_version: version,
    source: link,
    min_deposit_zec: zec(config.min_deposit_amount),
    confirmations_while_recent_deposits_stay_below_zec: Object.entries(config.confirmations_strategy).map(([zat, confirmations]) => ({ below_zec: Number(zat) / 1e8, confirmations })).sort((a, b) => a.below_zec - b.below_zec),
    extra_confirmations_for_relayers_not_on_the_white_list: config.confirmations_delta,
    confirmations_asked_now_for_0_002_zec: await view(CONNECTOR, 'get_required_confirmations', { block_height: tip, amount: '200000', relayer_account_id: RELAYER }),
    configured_deposit_fee: { minimum_zec: zec(fee.fee_min), rate: fee.fee_rate },
    refund_wait_hours: config.refund_timelock_sec / 3600,
  };
}

// ---------------------------------------------------------------- the picture

/**
 * What a picture of the single deposits needs, and no more: the amount with two digits that count, and whole seconds. No
 * time of day, no id, sorted by amount, so the order says nothing either.
 */
async function writePoints(window, mine, credited) {
  if (mine.length < FEWEST) fail(`only ${mine.length} shielded-funded deposits in this window: nothing was written`);
  const seconds = await secondsToCredit(credited);
  const sorted = [...seconds.values()].sort((a, b) => a - b);
  const points = mine
    .map((d) => [Number((Number(d.zcash.value) / 1e8).toPrecision(2)), seconds.has(d) ? Math.round(seconds.get(d)) : null])
    .sort((a, b) => a[0] - b[0] || (a[1] ?? 0) - (b[1] ?? 0));
  const text = `${JSON.stringify({
    what: 'ZEC deposits of other people into the route, paid from a shielded pool: [ZEC with two digits that count, seconds from the Zcash block to the credit on NEAR]. null: not credited, or its block could not be compared',
    window,
    deposits: mine.length,
    credited: credited.length,
    timed: sorted.length,
    seconds: { median: Math.round(rank(sorted, 0.5)), p90: Math.round(rank(sorted, 0.9)), shortest: Math.round(sorted[0]), longest: Math.round(sorted.at(-1)) },
    points: 'POINTS',
  }, null, 2).replace('"POINTS"', JSON.stringify(points))}\n`;
  assertTotalsOnly(text);
  const file = join(HERE, 'evidence', `points-${window.from_utc.slice(0, 10)}.json`);
  writeFileSync(file, text);
  console.log(`written: evidence/${basename(file)}`);
}

// ---------------------------------------------------------------- totals

function sizes(deposits) {
  const sorted = deposits.map((d) => d.zcash.value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const credited = deposits.filter((d) => d.outcome === 'credited');
  const band = (low, high) => { const inside = (d) => d.zcash.value > low && d.zcash.value <= high; return { deposits: deposits.filter(inside).length, credited: credited.filter(inside).length }; };
  const smallest = credited.reduce((least, d) => (d.zcash.value < least ? d.zcash.value : least), credited[0].zcash.value);
  return {
    median_zec: zec(rank(sorted, 0.5)), p10_zec: zec(rank(sorted, 0.1)), p90_zec: zec(rank(sorted, 0.9)),
    at_or_below_0_002_zec: band(0n, 200_000n),
    at_or_below_0_005_zec: band(0n, 500_000n),
    from_0_0015_to_0_0025_zec: band(149_999n, 250_000n),
    smallest_credited_zec_rounded: zec(smallest),
  };
}

function depositTotals(registrations, deposits) {
  const groups = Object.entries(Object.groupBy(deposits, (d) => `${d.recipient}|${d.zcash.funding}`)).sort().map(([name, list]) => {
    const [recipient, funding] = name.split('|');
    return { recipient, funding, deposits: list.length, ...count(list, (d) => d.outcome) };
  });
  const refused = deposits.filter((d) => d.outcome !== 'credited');
  const shielded = deposits.filter((d) => d.zcash.funding === 'shielded');
  const versions = count(deposits, (d) => (d.zcash.version >= 4 && d.zcash.version <= 7 ? `v${d.zcash.version}` : 'other'));
  return {
    registrations: { all: registrations.length, ...count(registrations, (r) => r.outcome) },
    distinct_deposits: deposits.length,
    registered_more_than_once: deposits.filter((d) => d.registrations > 1).length,
    no_transparent_input: { deposits: shielded.length, share_percent: percent(shielded.length, deposits.length) },
    groups,
    not_credited: Object.entries(count(refused, (d) => `${d.recipient}|${d.zcash.funding}|${d.reason}`)).map(([name, n]) => { const [recipient, funding, reason] = name.split('|'); return { recipient, funding, reason, deposits: n }; }),
    credited_with_a_fee: deposits.filter((d) => d.outcome === 'credited' && d.fee !== 0n).length,
    versions: { v4: 0, v5: 0, v6: 0, v7: 0, other: 0, ...versions },
    versions_without_transparent_input: count(shielded, (d) => `v${d.zcash.version}`),
    coinbase: deposits.filter((d) => d.coinbase).length,
    zcash_confirmations_when_registered: count(deposits.filter((d) => d.inclusion), (d) => d.inclusion.mainchain_tip_height - d.inclusion.tx_block_height + 1),
  };
}

function refundAddressKinds(deposits) {
  return { with_refund_address: deposits.filter((d) => d.refundAddress).length, ...count(deposits, (d) => (!d.refundAddress ? 'none' : /^u1/.test(d.refundAddress) ? 'unified_u1' : /^t[13]/.test(d.refundAddress) ? 'transparent_t' : 'other')) };
}

/** The longest stretches without any call of the connector, the end of the window included: the route can stand still. */
async function longestPauses(heights, from, to, time) {
  const at = [from, ...[...heights].sort((a, b) => a - b), to];
  const pauses = at.slice(1).map((end, i) => ({ start: at[i], end })).sort((a, b) => (b.end - b.start) - (a.end - a.start)).slice(0, 3);
  return Promise.all(pauses.map(async ({ start, end }) => {
    const [from_utc, to_utc] = [await time(start), await time(end)];
    return { blocks: end - start, minutes: Math.round((Date.parse(to_utc) - Date.parse(from_utc)) / 60_000), from_utc, to_utc, still_going_on_at_the_end_of_the_window: end === to };
  }));
}

/** Last line of defence: totals only, or nothing is written. */
function assertTotalsOnly(text) {
  const allowed = new Set([CONNECTOR, INTENTS]);
  const names = (text.match(/[a-z0-9_-]+(\.[a-z0-9_-]+)*\.(near|tg)\b/g) ?? []).filter((n) => !allowed.has(n));
  const ids = text.match(/\b[0-9a-f]{64}\b|\b0x[0-9a-f]{40}\b|\b(?:t[13]|u1|zs1|tex1)[a-z0-9]{20,}|\b(?:bc1)?[1-9A-HJ-NP-Za-km-z]{32,44}\b/gi) ?? [];
  if (names.length || ids.length) fail(`the result still names ${names.length + ids.length} account(s) or id(s); nothing was written`);
}

function differences(before, after, path = '') {
  if (before !== null && after !== null && typeof before === 'object' && typeof after === 'object') {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((k) => differences(before[k], after[k], path ? `${path}.${k}` : k));
  }
  return before === after ? [] : [`${path}: ${before} before, ${after} now`];
}

// ---------------------------------------------------------------- run

async function main() {
  const onlyPoints = process.argv.includes('--points');
  const options = Object.fromEntries(process.argv.slice(2).filter((a) => a !== '--points').map((a) => /^--(from|to|compare)=(.+)$/.exec(a) ?? fail(`unknown option ${a}`)).map(([, name, value]) => [name, value]));
  if (!existsSync(READER)) fail('packages/core/dist is missing: build packages/core first');
  const { parseTransparentPrefix } = await import(pathToFileURL(READER).href);
  const earlier = options.compare && JSON.parse(readFileSync(resolve(options.compare), 'utf8'));
  const started = new Date();

  const newest = (await call(`${TX_API}/v0/blocks`, { limit: 1, desc: true })).blocks[0].block_height;
  const to = Number(options.to ?? newest - TWO_HOURS);
  const from = Number(options.from ?? to - DAY);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from >= to) fail('--from and --to must be block heights, --from the lower one');
  if (to > newest - TWO_HOURS) fail(`--to must be at least ${TWO_HOURS} blocks (about two hours) behind the newest block ${newest}, so that every deposit can be followed for two hours`);
  const time = async (height) => utc((await call(`${TX_API}/v0/block`, { block_id: height })).block.block_timestamp);
  const window = { near_from_block: from, near_to_block_not_included: to, from_utc: await time(from), to_utc: await time(to) };
  note(`window: NEAR blocks ${from} to ${to}, ${window.from_utc} to ${window.to_utc}`);

  // 1 and 2: every transaction of the connector in the window, whatever it calls and however it ended.
  const { rows, said } = await accountRows({ account_id: CONNECTOR, from_tx_block_height: from, to_tx_block_height: to }, 'connector');
  const heights = new Map(rows.map((r) => [r.transaction_hash, r.tx_block_height]));
  if (heights.size !== said) throw new Error(`the API announced ${said} transactions and listed ${heights.size}`);
  const known = /^(verify_deposit_v2|verify_withdraw_v2|sign_btc_transaction|submit_transfer_to_utxo_chain_connector)$/;
  const read = await readTransactions([...heights.keys()], hasRegistration, (t, whole) => {
    const method = t.transaction.actions[0]?.FunctionCall?.method_name;
    const steps = stepsOf(t);
    const found = [...steps.values()].filter((s) => s.to === CONNECTOR).flatMap((s) => s.calls.filter((c) => isRegistration(c.method)).map((c) => [s, c]));
    return { method: known.test(method) ? method : 'other', registrations: found.map(([s, c]) => readRegistration(s, c, steps, whole, heights.get(t.transaction.hash), t.transaction.hash, parseTransparentPrefix)) };
  }, 'connector');
  const registrations = [...read.values()].flatMap((r) => r.registrations);
  const deposits = mergeRegistrations(registrations);
  const mine = deposits.filter((d) => d.recipient === 'one_click_style' && d.zcash.funding === 'shielded');
  const credited = mine.filter((d) => d.outcome === 'credited');
  if (!credited.length) fail('no credited shielded-funded deposit in this window: choose a longer one');
  note(`${registrations.length} registrations, ${deposits.length} deposits, ${mine.length} shielded-funded to a 64-hex account, ${credited.length} of them credited`);

  if (onlyPoints) return writePoints(window, mine, credited);

  // 3 to 7, on different hosts, so side by side.
  const [time_to_credit_seconds, second_reader, connector_config, onwardTotals] = await Promise.all([timeToCredit(credited), secondReader(credited), connectorConfig(), followOnward(credited)]);

  const totals = {
    connector_transactions: { read: read.size, by_call: count([...read.values()], (r) => r.method), longest_pauses: await longestPauses(heights.values(), from, to, time) },
    ...depositTotals(registrations, deposits),
    shielded_one_click_style: { deposits: mine.length, credited: credited.length, refund_address_in_the_deposit_message: refundAddressKinds(mine), sizes: sizes(mine), time_to_credit_seconds, second_reader },
    onward: onwardTotals,
  };
  const result = {
    survey: `ZEC deposits registered on NEAR by ${CONNECTOR}`,
    run: { started_utc: started.toISOString().slice(0, 19) + 'Z', finished_utc: new Date().toISOString().slice(0, 19) + 'Z', ...http },
    window,
    totals,
    connector_config,
  };
  if (totals.connector_transactions.longest_pauses.some((p) => p.still_going_on_at_the_end_of_the_window)) note('the connector stood still when the window ended: look at what came after it, too');
  if (earlier) {
    const sameWindow = earlier.window.near_from_block === from && earlier.window.near_to_block_not_included === to;
    result.compared_with = { file: basename(options.compare), same_window: sameWindow, differences_in_totals: differences(earlier.totals, totals) };
  }
  const text = JSON.stringify(result, null, 2) + '\n';
  assertTotalsOnly(text);
  console.log(text);
  if (mine.length < FEWEST) { console.log(`not written: only ${mine.length} shielded-funded deposits in this window`); return; }
  const file = join(HERE, 'evidence', `survey-${started.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z.json`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  console.log(`written: evidence/${basename(file)}`);
}

main().catch((error) => {
  stopped ??= 'the run has ended'; // requests that still wait for their turn must not start any more
  console.error(`survey: ${error.message}`);
  process.exitCode = 1;
});
